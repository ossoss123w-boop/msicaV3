import {
  findYouTubeFallbackVideoId,
  resolveNativeStreamApi,
  searchTracksApi,
  type ResolvedStreamInfo,
} from "./api";
import { BRAND } from "./brand";
import { getLocalAudioUrl } from "./local-library";
import { sessionArtwork } from "./media";
import {
  isNativeAudioPaused,
  loadAndPlayNativeAudio,
  pauseNativeAudio,
  playNativeAudio,
  primeNativeAudio,
  readNativeAudioTimes,
  seekNativeAudio,
  setNativeAudioHooks,
  setNativeAudioVolume,
  startBgKeepalive,
  stopBgKeepalive,
} from "./native-audio";
import {
  buildMediaPositionState,
  clampSeekPosition,
  computeNextIndex,
  computePrevAction,
  isIOSUserAgent,
  isStrictClientTrackMatch,
  needsNativeStreamResolution,
  shouldIgnoreBackgroundPause,
  shouldResumeNativeTrackOnForeground,
  shouldRunKeepaliveDuringTransition,
  shuffleQueuePreservingCurrent,
} from "./playback-logic";
import { usePlayer } from "./player";
import { usePrefs } from "./prefs";
import type { Track } from "./types";
import {
  applyVolume as applyYoutubeVolume,
  ensurePlayer,
  getLoadedId,
  getPlayerState,
  loadAndPlay,
  pauseVideo,
  playVideo,
  readTimes,
  seekTo,
  setPlayerHooks,
} from "./youtube";

let ticker = 0;
let ytTickCount = 0;
let sessionReady = false;
let lastMetadataKey = "";
let holdPauseUntil = 0;
let lastHiddenAt = 0;
let userPaused = false;
let bgResumeAttempts = 0;
let bgResumeTimers: number[] = [];
let nativeBgResumeTimers: number[] = [];
let nativePauseCheckTimer = 0;
let nativeBgWatchdogTimer = 0;
let ytBgWatchdogTimer = 0;
let prefetchTimer = 0;
let prefetchSecondTimer = 0;
let activeEngine: "native" | "youtube" = "native";
let loadedNativeTrackId: string | null = null;
let isArming = false;
let armSerial = 0;

const unembeddableIds = new Set<string>();
const recoveryCounts = new Map<string, number>();

const STREAM_CACHE_TTL_MS = 10 * 60 * 1000;
const resolvedStreamCache = new Map<string, { at: number; info: ResolvedStreamInfo }>();
const inflightResolves = new Map<string, Promise<ResolvedStreamInfo | null>>();

function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return isIOSUserAgent(navigator.userAgent ?? "", navigator.maxTouchPoints ?? 0);
}

function isNativeBackground(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const bridge = (
      window as unknown as {
        ByMontaNative?: { isAppInBackground?: () => boolean };
      }
    ).ByMontaNative;
    return Boolean(bridge?.isAppInBackground?.());
  } catch {
    return false;
  }
}

function maybeStartKeepalive() {
  if (!isIOS()) startBgKeepalive();
}

function syncKeepaliveForPhase(
  phase: "resolving" | "loading" | "playing" | "stalled" | "stopped",
  engine: "native" | "youtube" = activeEngine,
) {
  const shouldRun = shouldRunKeepaliveDuringTransition({
    isIOS: isIOS(),
    userPaused,
    playing: usePlayer.getState().playing,
    engine,
    phase,
  });
  if (shouldRun) {
    startBgKeepalive();
  } else {
    stopBgKeepalive();
  }
}

function currentTrack() {
  const { queue, index } = usePlayer.getState();
  return queue[index] ?? null;
}

function holdPause(ms = 3200) {
  holdPauseUntil = Math.max(holdPauseUntil, Date.now() + ms);
}

function clearBgResumeTimers() {
  for (const timer of bgResumeTimers) {
    window.clearTimeout(timer);
  }
  bgResumeTimers = [];
  for (const timer of nativeBgResumeTimers) {
    window.clearTimeout(timer);
  }
  nativeBgResumeTimers = [];
  if (nativePauseCheckTimer) {
    window.clearTimeout(nativePauseCheckTimer);
    nativePauseCheckTimer = 0;
  }
  if (nativeBgWatchdogTimer) {
    window.clearInterval(nativeBgWatchdogTimer);
    nativeBgWatchdogTimer = 0;
  }
  if (ytBgWatchdogTimer) {
    window.clearInterval(ytBgWatchdogTimer);
    ytBgWatchdogTimer = 0;
  }
}

const fallbackYtIds = new Map<string, string>();
const loadedYoutubeVideoIds = new Map<string, string>();

function getCachedResolvedStream(track: Track): ResolvedStreamInfo | null {
  const hit = resolvedStreamCache.get(track.id);
  if (!hit) return null;
  if (Date.now() - hit.at > STREAM_CACHE_TTL_MS) {
    resolvedStreamCache.delete(track.id);
    return null;
  }
  return hit.info;
}

async function resolveAndCacheStream(track: Track): Promise<ResolvedStreamInfo | null> {
  const cached = getCachedResolvedStream(track);
  if (cached) return cached;

  const existing = inflightResolves.get(track.id);
  if (existing) return existing;

  const task = resolveNativeStreamApi(track)
    .then((info) => {
      if (info) {
        if (info.fallbackYtId) {
          fallbackYtIds.set(track.id, info.fallbackYtId);
        }
        resolvedStreamCache.set(track.id, { at: Date.now(), info });
      }
      return info;
    })
    .finally(() => {
      inflightResolves.delete(track.id);
    });

  inflightResolves.set(track.id, task);
  return task;
}

function primeIfNeeded(track: Track | null) {
  if (!track || !isIOS()) return;
  if (!needsNativeStreamResolution(track) || getCachedResolvedStream(track)) return;
  primeNativeAudio();
}

function prefetchNextStream() {
  if (typeof window === "undefined") return;
  window.clearTimeout(prefetchTimer);
  window.clearTimeout(prefetchSecondTimer);

  const enqueuePrefetch = (offsetSteps: number) => {
    const { queue, index, repeat } = usePlayer.getState();
    let cursor = index;
    for (let step = 0; step < offsetSteps; step += 1) {
      const decision = computeNextIndex(cursor, queue.length, repeat);
      if (decision.action !== "play") return;
      cursor = decision.nextIndex;
    }
    const targetTrack = queue[cursor];
    if (!targetTrack || !needsNativeStreamResolution(targetTrack)) return;
    if (usePrefs.getState().offlineTrackIds.includes(targetTrack.id)) return;
    if (getCachedResolvedStream(targetTrack)) return;
    void resolveAndCacheStream(targetTrack);
  };

  prefetchTimer = window.setTimeout(() => enqueuePrefetch(1), 250);
  prefetchSecondTimer = window.setTimeout(() => enqueuePrefetch(2), 1200);
}

function scheduleNativeBgResume(trackId: string) {
  if (typeof window === "undefined") return;
  for (const timer of nativeBgResumeTimers) {
    window.clearTimeout(timer);
  }
  nativeBgResumeTimers = [];

  const attemptResume = () => {
    if (activeEngine !== "native" || userPaused || !usePlayer.getState().playing) return;
    if (currentTrack()?.id !== trackId || loadedNativeTrackId !== trackId) return;
    void playNativeAudio().catch(() => undefined);
  };

  attemptResume();
  for (const delay of [150, 600, 1500, 3500]) {
    const id = window.setTimeout(attemptResume, delay);
    nativeBgResumeTimers.push(id);
  }
}

function ensureNativeBgWatchdog() {
  if (typeof window === "undefined") return;
  if (nativeBgWatchdogTimer) return;
  nativeBgWatchdogTimer = window.setInterval(() => {
    const { playing, progress, duration } = usePlayer.getState();
    const track = currentTrack();
    if (activeEngine !== "native" || userPaused || !playing || !track) {
      if (nativeBgWatchdogTimer) {
        window.clearInterval(nativeBgWatchdogTimer);
        nativeBgWatchdogTimer = 0;
      }
      return;
    }
    if (loadedNativeTrackId === track.id && isNativeAudioPaused()) {
      syncKeepaliveForPhase("stalled", "native");
      void playNativeAudio().catch(() => undefined);
    } else if (!isArming && loadedNativeTrackId !== track.id && Date.now() > holdPauseUntil + 2500) {
      syncKeepaliveForPhase("resolving", "native");
      void arm(track).catch(() => undefined);
    }
    const times = readNativeAudioTimes();
    publishPosition(times.progress || progress, times.duration || duration || track.duration);
  }, 2500);
}

function ensureYtBgWatchdog() {
  if (typeof window === "undefined" || isIOS()) return;
  if (ytBgWatchdogTimer) return;
  ytBgWatchdogTimer = window.setInterval(() => {
    if (activeEngine !== "youtube" || userPaused || !usePlayer.getState().playing) {
      if (ytBgWatchdogTimer) {
        window.clearInterval(ytBgWatchdogTimer);
        ytBgWatchdogTimer = 0;
      }
      return;
    }
    if (typeof document !== "undefined" && document.hidden) {
      const state = getPlayerState();
      if (state !== 1 && state !== 3) {
        playVideo();
        maybeStartKeepalive();
      }
      syncSession(currentTrack(), true, true);
    }
  }, 2500);
}

function scheduleYoutubeBgResume() {
  if (typeof window === "undefined") return;
  clearBgResumeTimers();
  playVideo();
  maybeStartKeepalive();
  ensureYtBgWatchdog();
  const delays = isIOS() ? [120, 450] : [100, 300, 700, 1400];
  for (const delay of delays) {
    const id = window.setTimeout(() => {
      if (activeEngine !== "youtube" || userPaused || !usePlayer.getState().playing) return;
      if (getPlayerState() !== 1) {
        playVideo();
        maybeStartKeepalive();
      }
    }, delay);
    bgResumeTimers.push(id);
  }
}

function syncBodyPlaybackState(playing: boolean, track: Track | null) {
  if (typeof document === "undefined") return;
  document.body.dataset.playing = playing ? "true" : "false";
  document.body.dataset.audioEngine = !track ? "idle" : activeEngine;
  document.body.dataset.backgroundAudio = track ? "active" : "idle";
  if (typeof window !== "undefined") {
    try {
      const bridge = (
        window as unknown as {
          ByMontaNative?: {
            notifyPlayback?: (playing: boolean, title: string, artist: string) => void;
            notifyPlaybackState?: (
              playing: boolean,
              title: string,
              artist: string,
              artworkUrl: string,
              positionSec: number,
              durationSec: number,
            ) => void;
          };
        }
      ).ByMontaNative;
      const { progress, duration } = usePlayer.getState();
      const isPlaying = Boolean(playing && track);
      if (bridge?.notifyPlaybackState) {
        const artUrl = track ? (sessionArtwork(track)[0]?.src ?? "") : "";
        bridge.notifyPlaybackState(
          isPlaying,
          track?.title ?? "",
          track?.artist ?? "",
          artUrl,
          Number.isFinite(progress) ? progress : 0,
          Number.isFinite(duration) && duration > 0 ? duration : (track?.duration ?? 0),
        );
      } else {
        bridge?.notifyPlayback?.(isPlaying, track?.title ?? "", track?.artist ?? "");
      }
    } catch {
      /* ignore native bridge unavailability */
    }
  }
}

function syncSession(track: Track | null, playing: boolean, forceMetadata = false) {
  syncBodyPlaybackState(playing, track);
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  if (!track) {
    lastMetadataKey = "";
    navigator.mediaSession.playbackState = "none";
    return;
  }
  const metadataKey = `${track.id}::${track.title}::${track.artist}::${track.artworkUrl ?? ""}`;
  if (forceMetadata || metadataKey !== lastMetadataKey) {
    lastMetadataKey = metadataKey;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: BRAND.name,
      artwork: sessionArtwork(track),
    });
  }
  navigator.mediaSession.playbackState = playing ? "playing" : "paused";
  const { progress, duration } = usePlayer.getState();
  publishPosition(progress, duration || track.duration);
}

function publishPosition(progress: number, duration: number) {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  const state = buildMediaPositionState(progress, duration);
  if (!state) return;
  try {
    navigator.mediaSession.setPositionState(state);
  } catch {
    /* algunos navegadores rechazan el estado si aún no hay metadata */
  }
}

function stopTicker() {
  window.clearInterval(ticker);
  ticker = 0;
}

function startYoutubeTicker() {
  stopTicker();
  ytTickCount = 0;
  ticker = window.setInterval(() => {
    if (activeEngine !== "youtube") return;
    if (getPlayerState() !== 1) return;
    ytTickCount += 1;
    if (ytTickCount % 5 === 0) {
      syncSession(currentTrack(), true, true);
    }
    const times = readTimes();
    const prevState = usePlayer.getState();
    const duration = times.duration || prevState.duration;
    if (Math.abs(times.progress - prevState.progress) < 0.25 && duration === prevState.duration) return;
    usePlayer.setState({ progress: times.progress, duration });
    publishPosition(times.progress, duration);
  }, 500);
}

async function resolveDirectLocalOrExternal(track: Track): Promise<ResolvedStreamInfo | null> {
  const offlineUrl = await getLocalAudioUrl(track.id);
  if (offlineUrl) {
    return { url: offlineUrl, kind: "stream", source: "local" };
  }
  if (track.engine === "local" || track.id.startsWith("local:")) {
    throw new Error("Este archivo local ya no está en el dispositivo.");
  }
  if (track.streamUrl && track.streamUrl.startsWith("https://")) {
    return { url: track.streamUrl, kind: "stream", source: "stream" };
  }
  return null;
}

function canFallbackToYoutube(track: Track): boolean {
  return track.engine !== "local" && !track.id.startsWith("local:");
}

function isDirectYoutubeTrackId(id: string): boolean {
  return /^[A-Za-z0-9_-]{10,12}$/.test(id);
}

async function resolveYoutubeFallbackId(track: Track): Promise<string | null> {
  if (isDirectYoutubeTrackId(track.id)) return track.id;
  const cached = fallbackYtIds.get(track.id);
  if (cached) return cached;
  const found = await findYouTubeFallbackVideoId(track);
  if (found) fallbackYtIds.set(track.id, found);
  return found;
}

async function arm(track: Track) {
  armSerial += 1;
  const serial = armSerial;
  isArming = true;

  userPaused = false;
  bgResumeAttempts = 0;
  clearBgResumeTimers();
  holdPause(3500);
  syncKeepaliveForPhase("resolving", "native");
  usePrefs.getState().remember([track]);
  usePrefs.getState().pushRecent(track.id);
  installMediaSession();

  try {
    const direct = await resolveDirectLocalOrExternal(track);
    if (serial !== armSerial) return;

    if (direct) {
      activeEngine = "native";
      loadedNativeTrackId = track.id;
      loadedYoutubeVideoIds.delete(track.id);
      stopTicker();
      pauseVideo();
      holdPause(3200);
      syncKeepaliveForPhase("loading", "native");
      syncSession(track, true, true);
      const { volume, muted } = usePrefs.getState();
      await loadAndPlayNativeAudio(direct.url, direct.kind);
      if (serial !== armSerial) return;
      setNativeAudioVolume(muted ? 0 : volume);
      ensureNativeBgWatchdog();
      if (isNativeAudioPaused()) {
        scheduleNativeBgResume(track.id);
      } else {
        syncKeepaliveForPhase("playing", "native");
      }
      syncSession(track, true, true);
      if (typeof window !== "undefined") {
        window.setTimeout(() => {
          if (serial === armSerial && !userPaused && currentTrack()?.id === track.id) {
            syncSession(track, true, true);
          }
        }, 350);
      }
      prefetchNextStream();
      return;
    }

    let resolved = getCachedResolvedStream(track);
    if (!resolved) {
      resolved = await resolveAndCacheStream(track);
      if (serial !== armSerial) return;
    }

    if (resolved) {
      activeEngine = "native";
      loadedNativeTrackId = track.id;
      loadedYoutubeVideoIds.delete(track.id);
      stopTicker();
      pauseVideo();
      holdPause(3200);
      syncKeepaliveForPhase("loading", "native");
      syncSession(track, true, true);
      const { volume, muted } = usePrefs.getState();
      try {
        await loadAndPlayNativeAudio(resolved.url, resolved.kind);
        if (serial !== armSerial) return;
        setNativeAudioVolume(muted ? 0 : volume);
        ensureNativeBgWatchdog();
        if (isNativeAudioPaused()) {
          scheduleNativeBgResume(track.id);
        } else {
          syncKeepaliveForPhase("playing", "native");
        }
        syncSession(track, true, true);
        if (typeof window !== "undefined") {
          window.setTimeout(() => {
            if (serial === armSerial && !userPaused && currentTrack()?.id === track.id) {
              syncSession(track, true, true);
            }
          }, 350);
        }
        prefetchNextStream();
        return;
      } catch {
        if (serial !== armSerial) return;
        resolvedStreamCache.delete(track.id);
        holdPause(3200);
        syncKeepaliveForPhase("resolving", "native");
        const freshResolved = await resolveAndCacheStream(track).catch(() => null);
        if (serial !== armSerial) return;
        if (freshResolved && freshResolved.url !== resolved.url) {
          try {
            holdPause(3200);
            syncKeepaliveForPhase("loading", "native");
            await loadAndPlayNativeAudio(freshResolved.url, freshResolved.kind);
            if (serial !== armSerial) return;
            setNativeAudioVolume(muted ? 0 : volume);
            ensureNativeBgWatchdog();
            if (isNativeAudioPaused()) {
              scheduleNativeBgResume(track.id);
            } else {
              syncKeepaliveForPhase("playing", "native");
            }
            syncSession(track, true, true);
            prefetchNextStream();
            return;
          } catch {
            resolvedStreamCache.delete(track.id);
          }
        }
        loadedNativeTrackId = null;
        if (!canFallbackToYoutube(track)) {
          throw new Error("No se pudo iniciar el audio de esta pista.");
        }
      }
    }

    if (!canFallbackToYoutube(track)) {
      throw new Error("Esta pista no tiene fuente de audio disponible ahora.");
    }

    const ytId = await resolveYoutubeFallbackId(track);
    if (serial !== armSerial) return;
    if (!ytId) {
      throw new Error("Esta pista no tiene fuente de audio disponible ahora.");
    }

    activeEngine = "youtube";
    loadedNativeTrackId = null;
    loadedYoutubeVideoIds.set(track.id, ytId);
    pauseNativeAudio();
    syncSession(track, true, true);
    maybeStartKeepalive();
    await ensurePlayer();
    if (serial !== armSerial) return;
    loadAndPlay(ytId);
    ensureYtBgWatchdog();
    prefetchNextStream();
  } finally {
    if (serial === armSerial) {
      isArming = false;
    }
  }
}

export async function playTrack(track: Track, queue?: Track[]) {
  primeIfNeeded(track);
  const list = queue && queue.length > 0 ? queue : [track];
  const index = Math.max(0, list.findIndex((item) => item.id === track.id));
  userPaused = false;
  usePrefs.getState().remember(list);
  usePlayer.setState({
    queue: list,
    index,
    playing: true,
    error: null,
    progress: 0,
    duration: track.duration || 0,
  });
  syncKeepaliveForPhase("resolving", "native");

  try {
    await arm(track);
  } catch (err) {
    if (currentTrack()?.id !== track.id) return;
    clearBgResumeTimers();
    stopBgKeepalive();
    usePlayer.setState({
      playing: false,
      error:
        err instanceof Error && err.message
          ? err.message
          : "No se pudo iniciar la reproducción. Inténtalo de nuevo.",
    });
    syncSession(track, false);
  }
}

export async function playIndex(index: number) {
  const track = usePlayer.getState().queue[index];
  if (!track) return;
  primeIfNeeded(track);
  userPaused = false;
  usePlayer.setState({
    index,
    playing: true,
    error: null,
    progress: 0,
    duration: track.duration || 0,
  });
  syncKeepaliveForPhase("resolving", "native");
  try {
    await arm(track);
  } catch (err) {
    if (currentTrack()?.id !== track.id) return;
    clearBgResumeTimers();
    stopBgKeepalive();
    usePlayer.setState({
      playing: false,
      error: err instanceof Error && err.message ? err.message : "No se pudo cambiar de pista.",
    });
    syncSession(track, false);
  }
}

export async function togglePlay() {
  const track = currentTrack();
  if (!track) return;
  if (usePlayer.getState().playing) {
    userPaused = true;
    clearBgResumeTimers();
    stopBgKeepalive();
    if (activeEngine === "native") pauseNativeAudio();
    else pauseVideo();
    stopTicker();
    usePlayer.setState({ playing: false });
    syncSession(track, false);
    return;
  }

  primeIfNeeded(track);
  userPaused = false;
  bgResumeAttempts = 0;
  usePlayer.setState({ playing: true, error: null });
  try {
    holdPause();
    installMediaSession();
    if (activeEngine === "native" && loadedNativeTrackId === track.id) {
      syncSession(track, true);
      await playNativeAudio();
      return;
    }
    const loadedYtId = loadedYoutubeVideoIds.get(track.id) ?? track.id;
    if (activeEngine === "youtube" && getLoadedId() === loadedYtId) {
      syncSession(track, true);
      maybeStartKeepalive();
      await ensurePlayer();
      playVideo();
      return;
    }
    await arm(track);
  } catch {
    stopBgKeepalive();
    usePlayer.setState({ playing: false, error: "Pulsa reproducir otra vez para activar el audio." });
    syncSession(track, false);
  }
}

export async function next() {
  const { queue, index, repeat } = usePlayer.getState();
  const decision = computeNextIndex(index, queue.length, repeat);
  if (decision.action === "play") {
    await playIndex(decision.nextIndex);
    return;
  }
  userPaused = true;
  clearBgResumeTimers();
  stopTicker();
  stopBgKeepalive();
  pauseNativeAudio();
  pauseVideo();
  usePlayer.setState({ playing: false, progress: 0 });
  syncSession(currentTrack(), false);
}

export async function prev() {
  const { queue, index, progress } = usePlayer.getState();
  const decision = computePrevAction(progress, index, queue.length);
  if (decision.action === "none") return;
  if (decision.action === "restart") {
    seek(0);
    return;
  }
  await playIndex(decision.prevIndex);
}

export function seek(seconds: number) {
  const duration = usePlayer.getState().duration;
  const nextTime = clampSeekPosition(seconds, duration);
  usePlayer.setState({ progress: nextTime });
  if (activeEngine === "native") seekNativeAudio(nextTime);
  else seekTo(nextTime);
  publishPosition(nextTime, duration);
  syncBodyPlaybackState(usePlayer.getState().playing, currentTrack());
}

export function setVolume(volume: number) {
  const nextVol = Math.min(100, Math.max(0, Math.round(volume)));
  usePrefs.getState().setVolume(nextVol);
  if (nextVol > 0) usePrefs.getState().setMuted(false);
  setNativeAudioVolume(nextVol);
  applyYoutubeVolume(nextVol);
}

export function toggleMute() {
  const { muted, volume } = usePrefs.getState();
  const nextMuted = !muted;
  usePrefs.getState().setMuted(nextMuted);
  const effective = nextMuted ? 0 : volume;
  setNativeAudioVolume(effective);
  applyYoutubeVolume(effective);
}

export function toggleShuffle() {
  const { shuffle, queue, index } = usePlayer.getState();
  if (!shuffle && queue.length > 1) {
    const shuffled = shuffleQueuePreservingCurrent(queue, index);
    usePlayer.setState({
      shuffle: true,
      queue: shuffled.queue,
      index: shuffled.index,
    });
    return;
  }
  usePlayer.setState({ shuffle: !shuffle });
}

export function cycleRepeat() {
  const order = ["off", "all", "one"] as const;
  const { repeat } = usePlayer.getState();
  const nextMode = order[(order.indexOf(repeat) + 1) % order.length] ?? "off";
  usePlayer.setState({ repeat: nextMode });
}

function onEnded() {
  const { repeat, index, queue } = usePlayer.getState();
  if (repeat === "one") {
    const track = queue[index];
    if (!track) return;
    userPaused = false;
    holdPause(3200);
    usePlayer.setState({ playing: true, progress: 0, error: null });
    syncKeepaliveForPhase("loading", activeEngine);
    if (activeEngine === "native") {
      if (loadedNativeTrackId === track.id) {
        seekNativeAudio(0);
        void playNativeAudio().catch(() => void arm(track));
      } else {
        void arm(track);
      }
      syncSession(track, true);
    } else {
      maybeStartKeepalive();
      loadAndPlay(loadedYoutubeVideoIds.get(track.id) ?? track.id);
      syncSession(track, true);
    }
    return;
  }
  const decision = computeNextIndex(index, queue.length, repeat);
  if (decision.action === "play") {
    holdPause(3500);
    syncKeepaliveForPhase("resolving", "native");
    void playIndex(decision.nextIndex);
    return;
  }
  userPaused = true;
  clearBgResumeTimers();
  stopTicker();
  stopBgKeepalive();
  usePlayer.setState({ playing: false });
  syncSession(currentTrack(), false);
}

export function installMediaSession() {
  if (sessionReady || typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  sessionReady = true;
  const bind = (action: MediaSessionAction, run: MediaSessionActionHandler | null) => {
    try {
      navigator.mediaSession.setActionHandler(action, run);
    } catch {
      /* el navegador no expone esta acción */
    }
  };
  bind("play", () => {
    if (!usePlayer.getState().playing) void togglePlay();
  });
  bind("pause", () => {
    if (usePlayer.getState().playing) void togglePlay();
  });
  bind("stop", () => {
    if (usePlayer.getState().playing) void togglePlay();
  });
  bind("previoustrack", () => void prev());
  bind("nexttrack", () => void next());
  bind("seekto", (details) => {
    if (typeof details.seekTime === "number") seek(details.seekTime);
  });
  // Clear 10s jump handlers so iOS/Android lock screens always show Previous / Next track buttons
  bind("seekbackward", null);
  bind("seekforward", null);
}

if (typeof window !== "undefined") {
  (window as unknown as { __bymontaControl?: (cmd: string) => void }).__bymontaControl = (cmd: string) => {
    if (!cmd) return;
    if (cmd === "play") {
      if (!usePlayer.getState().playing) void togglePlay();
      return;
    }
    if (cmd === "pause") {
      if (usePlayer.getState().playing) void togglePlay();
      return;
    }
    if (cmd === "toggle") {
      void togglePlay();
      return;
    }
    if (cmd === "next") {
      void next();
      return;
    }
    if (cmd === "prev") {
      void prev();
      return;
    }
    if (cmd.startsWith("seek:")) {
      const targetSec = Number(cmd.slice(5));
      if (Number.isFinite(targetSec)) {
        seek(targetSec);
      }
    }
  };
}

if (typeof document !== "undefined") {
  const keepAliveOnHide = () => {
    lastHiddenAt = Date.now();
    const track = currentTrack();
    if (!usePlayer.getState().playing || userPaused || !track) return;
    syncSession(track, true, true);
    if (activeEngine === "native") {
      if (loadedNativeTrackId === track.id) {
        scheduleNativeBgResume(track.id);
      }
    } else {
      scheduleYoutubeBgResume();
    }
  };

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      keepAliveOnHide();
      return;
    }
    const track = currentTrack();
    const { playing } = usePlayer.getState();
    if (!playing || userPaused || !track) return;
    syncSession(track, true, true);
    if (activeEngine === "native") {
      const action = shouldResumeNativeTrackOnForeground({
        engine: activeEngine,
        playing,
        userPaused,
        loadedTrackId: loadedNativeTrackId,
        currentTrackId: track.id,
        audioPaused: isNativeAudioPaused(),
      });
      if (action === "arm" && !isArming) {
        void arm(track).catch(() => undefined);
      } else if (action === "play") {
        void playNativeAudio().catch(() => void arm(track).catch(() => undefined));
      }
      return;
    }
    if (activeEngine === "youtube" && getPlayerState() !== 1) {
      playVideo();
      maybeStartKeepalive();
    }
  });

  window.addEventListener("pagehide", keepAliveOnHide);
  window.addEventListener("blur", () => {
    if (usePlayer.getState().playing && !userPaused) {
      lastHiddenAt = Date.now();
    }
  });
}

setNativeAudioHooks({
  onPlay: () => {
    if (activeEngine !== "native") return;
    userPaused = false;
    clearBgResumeTimers();
    ensureNativeBgWatchdog();
    const track = currentTrack();
    usePlayer.setState({ playing: true, error: null });
    syncSession(track, true);
  },
  onPlaying: () => {
    if (activeEngine !== "native") return;
    userPaused = false;
    clearBgResumeTimers();
    if (nativePauseCheckTimer) {
      window.clearTimeout(nativePauseCheckTimer);
      nativePauseCheckTimer = 0;
    }
    ensureNativeBgWatchdog();
    syncKeepaliveForPhase("playing", "native");
    const track = currentTrack();
    usePlayer.setState({ playing: true, error: null });
    syncSession(track, true);
  },
  onPause: () => {
    if (activeEngine !== "native") return;
    if (userPaused) {
      stopBgKeepalive();
      usePlayer.setState({ playing: false });
      syncSession(currentTrack(), false);
      return;
    }
    const trackAtPause = currentTrack();
    if (nativePauseCheckTimer) {
      window.clearTimeout(nativePauseCheckTimer);
    }
    nativePauseCheckTimer = window.setTimeout(() => {
      nativePauseCheckTimer = 0;
      if (activeEngine !== "native") return;
      const track = currentTrack();
      if (!track || !trackAtPause || track.id !== trackAtPause.id || loadedNativeTrackId !== track.id) return;
      if (
        shouldIgnoreBackgroundPause({
          userPaused,
          isHidden: typeof document !== "undefined" && document.hidden,
          isNativeBackground: isNativeBackground(),
          holdActive: Date.now() < holdPauseUntil,
          recentlyHidden: Date.now() - lastHiddenAt < 2500,
        })
      ) {
        syncKeepaliveForPhase("stalled", "native");
        scheduleNativeBgResume(track.id);
        syncSession(track, true, true);
        return;
      }
      stopBgKeepalive();
      usePlayer.setState({ playing: false });
      syncSession(track, false);
    }, 120);
  },
  onEnded: () => {
    if (activeEngine !== "native") return;
    onEnded();
  },
  onTimeUpdate: (progress, duration) => {
    if (activeEngine !== "native") return;
    const prevState = usePlayer.getState();
    const resolvedDuration = duration > 0 ? duration : prevState.duration;
    const durationJustResolved = duration > 0 && Math.abs(duration - prevState.duration) >= 1;
    if (Math.abs(progress - prevState.progress) < 0.25 && !durationJustResolved) return;
    usePlayer.setState({ progress, duration: resolvedDuration });
    publishPosition(progress, resolvedDuration);
    if (durationJustResolved) {
      syncBodyPlaybackState(prevState.playing, currentTrack());
    }
  },
  onStall: () => {
    if (activeEngine !== "native" || userPaused || !usePlayer.getState().playing) return;
    syncKeepaliveForPhase("stalled", "native");
    void playNativeAudio().catch(() => undefined);
  },
  onError: (message) => {
    if (activeEngine !== "native") return;
    const track = currentTrack();
    if (track && loadedNativeTrackId === track.id && canFallbackToYoutube(track)) {
      resolvedStreamCache.delete(track.id);
      loadedNativeTrackId = null;
      syncKeepaliveForPhase("resolving", "native");
      void (async () => {
        const ytId = await resolveYoutubeFallbackId(track);
        if (currentTrack()?.id !== track.id || userPaused) return;
        if (ytId) {
          // Try native YouTube stream first (Android / proxy) if track wasn't already YT
          if (track.id !== ytId) {
            const nativeYt = await resolveNativeStreamApi({ ...track, id: ytId }).catch(() => null);
            if (currentTrack()?.id !== track.id || userPaused) return;
            if (nativeYt?.url) {
              try {
                loadedNativeTrackId = track.id;
                holdPause(3200);
                syncKeepaliveForPhase("loading", "native");
                await loadAndPlayNativeAudio(nativeYt.url, nativeYt.kind);
                if (currentTrack()?.id === track.id) {
                  const { volume, muted } = usePrefs.getState();
                  setNativeAudioVolume(muted ? 0 : volume);
                  ensureNativeBgWatchdog();
                  syncSession(track, true, true);
                }
                return;
              } catch {
                loadedNativeTrackId = null;
              }
            }
          }

          activeEngine = "youtube";
          loadedYoutubeVideoIds.set(track.id, ytId);
          syncSession(track, true, true);
          maybeStartKeepalive();
          await ensurePlayer();
          if (activeEngine === "youtube" && currentTrack()?.id === track.id && !userPaused) {
            loadAndPlay(ytId);
            ensureYtBgWatchdog();
          }
          return;
        }
        stopBgKeepalive();
        usePlayer.setState({ playing: false, error: message });
        syncSession(track, false);
      })();
      return;
    }
    stopBgKeepalive();
    usePlayer.setState({ playing: false, error: message });
    syncSession(track, false);
  },
});

setPlayerHooks({
  onState: (code) => {
    if (activeEngine !== "youtube") {
      if (code === 1) pauseVideo();
      return;
    }
    const track = currentTrack();
    if (code === 1) {
      userPaused = false;
      bgResumeAttempts = 0;
      clearBgResumeTimers();
      usePlayer.setState({ playing: true, error: null });
      startYoutubeTicker();
      maybeStartKeepalive();
      ensureYtBgWatchdog();
      syncSession(track, true, true);
      return;
    }
    if (code === 2) {
      const ignore =
        !isIOS() &&
        shouldIgnoreBackgroundPause({
          userPaused,
          isHidden: typeof document !== "undefined" && document.hidden,
          holdActive: Date.now() < holdPauseUntil,
          recentlyHidden: Date.now() - lastHiddenAt < 2500,
        });
      if (ignore) {
        if (bgResumeAttempts < 6) {
          bgResumeAttempts += 1;
          scheduleYoutubeBgResume();
        } else {
          playVideo();
          maybeStartKeepalive();
          ensureYtBgWatchdog();
        }
        syncSession(track, true, true);
        return;
      }
      clearBgResumeTimers();
      stopTicker();
      stopBgKeepalive();
      usePlayer.setState({ playing: false });
      syncSession(track, false);
      return;
    }
    if (code === 0) onEnded();
  },
  onError: (code) => {
    if (activeEngine !== "youtube") return;
    const track = currentTrack();
    if (track && (code === 101 || code === 150 || code === 153)) {
      unembeddableIds.add(track.id);
      const activeYtId = loadedYoutubeVideoIds.get(track.id);
      if (activeYtId) unembeddableIds.add(activeYtId);
      const slotKey = `${track.title.toLowerCase()}::${track.artist.toLowerCase()}`;
      const attempts = recoveryCounts.get(slotKey) ?? 0;
      if (attempts < 3) {
        recoveryCounts.set(slotKey, attempts + 1);
        const q = attempts === 0 ? `${track.title} ${track.artist}` : `${track.title} ${track.artist} audio`;
        void searchTracksApi(q)
          .then((res) => {
            if (currentTrack()?.id !== track.id) return;
            const strictMatches = res.results.filter(
              (item) => !unembeddableIds.has(item.id) && isStrictClientTrackMatch(track, item),
            );
            const alt =
              (track.id.startsWith("sc:")
                ? strictMatches.find((item) => !item.id.startsWith("sc:"))
                : undefined) ?? strictMatches[0];
            if (!alt) throw new Error("no-alt");
            const { queue, index } = usePlayer.getState();
            const nextQueue = [...queue];
            nextQueue[index] = {
              ...alt,
              title: track.title,
              artist: track.artist,
              artworkUrl: alt.artworkUrl ?? track.artworkUrl,
            };
            void playTrack(nextQueue[index] as Track, nextQueue);
          })
          .catch(() => {
            if (currentTrack()?.id !== track.id) return;
            clearBgResumeTimers();
            stopTicker();
            stopBgKeepalive();
            usePlayer.setState({
              playing: false,
              error: "Este vídeo no permite reproducirse embebido. Prueba otro resultado.",
            });
            syncSession(currentTrack(), false);
          });
        return;
      }
    }
    clearBgResumeTimers();
    stopTicker();
    stopBgKeepalive();
    usePlayer.setState({
      playing: false,
      error:
        code === 101 || code === 150 || code === 153
          ? "Este vídeo no permite reproducirse embebido. Prueba otro resultado."
          : "No se pudo reproducir esta pista.",
    });
    syncSession(currentTrack(), false);
  },
});
