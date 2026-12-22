import {
  fetchLyricsApi,
  fetchSponsorBlockApi,
  findYouTubeFallbackVideoId,
  resolveNativeStreamApi,
  resolveOfficialVideoApi,
  searchTracksApi,
  type ResolvedOfficialVideoInfo,
  type ResolvedStreamInfo,
} from "./api";
import { audioDsp } from "./audio-dsp";
import { BRAND } from "./brand";
import { getLocalAudioUrl } from "./local-library";
import { sessionArtwork } from "./media";
import {
  disposeIncomingAudio,
  isCrossfadeActive,
  isNativeAudioPaused,
  loadAndPlayNativeAudio,
  pauseNativeAudio,
  pauseNativeAudioWithFade,
  playNativeAudio,
  preloadNativeAudioStream,
  prepareCrossfadeTrack,
  primeNativeAudio,
  promoteIncomingAudio,
  readNativeAudioTimes,
  seekNativeAudio,
  setNativeAudioHooks,
  setNativeAudioOutputDevice,
  setNativeAudioPace,
  setNativeAudioVolume,
  startBgKeepalive,
  startCrossfade,
  stopBgKeepalive,
  tryAttachAudioDspIfSafe,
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
import {
  buildPlaybackSnapshot,
  readStoredPlaybackSnapshot,
  resolveResumeSeekSeconds,
  writeStoredPlaybackSnapshot,
} from "./playback-resume";
import { usePlayer } from "./player";
import { usePrefs } from "./prefs";
import { usePrivacyStore } from "./privacy-analytics";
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
let crossfadeWatchdogTimer = 0;
let prefetchTimer = 0;
let prefetchSecondTimer = 0;
let activeEngine: "native" | "youtube" = "native";
let loadedNativeTrackId: string | null = null;
let isArming = false;
let armSerial = 0;
let sleepCheckTimer = 0;
let wakeLockSentinel: { release: () => Promise<void> } | null = null;
let lastSkippedSponsorKey = "";
let pendingResumeSeek: { trackId: string; seconds: number } | null = null;
let lastSavedPlaybackAt = 0;
let ytSeekHoldUntil = 0;
let lastHistoryPlayToken = "";
let lyricsFetchedForDuration = 0;
let lyricsAutoRefreshedKey: string | null = null;
/**
 * Crossfade / Automix bookkeeping.
 * `crossfadeNextTrackId` identifies the track pre-buffered in the secondary
 * audio element. `crossfadeNextIndex` is its queue position.
 */
let crossfadeNextTrackId: string | null = null;
let crossfadeNextIndex: number | null = null;
let crossfadeArmed = false;
let crossfadePendingTrackId: string | null = null;
let crossfadePreparing = false;
/** How far before the end of a track the next one should start fading in. */
const CROSSFADE_LOOKAHEAD_SEC = 12;
/** Minimum remaining time for a crossfade to be worth attempting. */
const CROSSFADE_MIN_REMAINING_SEC = 2.5;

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

function recordPlayedTrackInHistory(track: Track | null, tokenSuffix = String(armSerial)) {
  if (!track?.id) return;
  const token = `${tokenSuffix}::${track.id}`;
  if (lastHistoryPlayToken === token) return;
  lastHistoryPlayToken = token;
  usePrefs.getState().pushRecentTrack(track);
}

export function getLivePlaybackProgress(): number {
  const st = usePlayer.getState();
  const track = st.queue[st.index] ?? null;
  if (!track) return st.progress;
  if (activeEngine === "native" && loadedNativeTrackId === track.id) {
    const live = readNativeAudioTimes();
    if (live.progress > 0 || st.progress < 0.5) return live.progress;
  } else if (activeEngine === "youtube" && loadedYoutubeVideoIds.get(track.id) === getLoadedId()) {
    const live = readTimes();
    if (live.progress > 0 || (Date.now() > ytSeekHoldUntil && st.progress < 0.5)) {
      return live.progress;
    }
  }
  return st.progress;
}

function persistPlaybackSnapshot(force = false) {
  if (typeof window === "undefined") return;
  const now = Date.now();
  if (!force && now - lastSavedPlaybackAt < 1500) return;

  const st = usePlayer.getState();
  const track = st.queue[st.index];
  if (!track) return;

  let exactProgress = st.progress;
  let exactDuration = st.duration || track.duration;
  if (activeEngine === "native" && loadedNativeTrackId === track.id) {
    const live = readNativeAudioTimes();
    if (live.progress > 0 || exactProgress < 0.5) exactProgress = live.progress;
    if (live.duration > 0) exactDuration = live.duration;
  } else if (
    activeEngine === "youtube" &&
    loadedYoutubeVideoIds.get(track.id) === getLoadedId()
  ) {
    const live = readTimes();
    if (live.progress > 0 || (Date.now() > ytSeekHoldUntil && exactProgress < 0.5)) {
      exactProgress = live.progress;
    }
    if (live.duration > 0) exactDuration = live.duration;
  }

  const snap = buildPlaybackSnapshot({
    queue: st.queue,
    index: st.index,
    progress: exactProgress,
    duration: exactDuration,
    repeat: st.repeat,
    shuffle: st.shuffle,
    now,
  });
  if (!snap) return;
  lastSavedPlaybackAt = now;
  writeStoredPlaybackSnapshot(snap);
}

export function restoreLastPlayback(): boolean {
  if (typeof window === "undefined") return false;
  if (usePlayer.getState().queue.length > 0) return false;
  const snap = readStoredPlaybackSnapshot();
  if (!snap) return false;
  const track = snap.queue[snap.index];
  if (!track) return false;

  usePrefs.getState().remember(snap.queue);
  const resumeAt = resolveResumeSeekSeconds(snap.progress, snap.duration || track.duration);
  pendingResumeSeek = resumeAt > 0.5 ? { trackId: track.id, seconds: resumeAt } : null;
  usePlayer.setState({
    queue: snap.queue,
    index: snap.index,
    playing: false,
    progress: resumeAt,
    duration: snap.duration || track.duration || 0,
    repeat: snap.repeat,
    shuffle: snap.shuffle,
    error: null,
  });
  installMediaSession();
  syncSession(track, false, true);
  void loadLyricsForCurrentTrack();
  return true;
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
  if (crossfadeWatchdogTimer) {
    window.clearInterval(crossfadeWatchdogTimer);
    crossfadeWatchdogTimer = 0;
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

export function warmTrackStream(track: Track | null | undefined) {
  if (!track || typeof window === "undefined") return;
  if (track.engine === "local" || track.id.startsWith("local:")) return;
  if (usePrefs.getState().offlineTrackIds.includes(track.id)) return;
  if (track.streamUrl && track.streamUrl.startsWith("https://")) {
    preloadNativeAudioStream(track.streamUrl, "stream");
    return;
  }
  const cached = getCachedResolvedStream(track);
  if (cached?.url) {
    preloadNativeAudioStream(cached.url, cached.kind);
    return;
  }
  void resolveAndCacheStream(track).then((info) => {
    if (info?.url) preloadNativeAudioStream(info.url, info.kind);
  });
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
    if (!targetTrack || targetTrack.engine === "local" || targetTrack.id.startsWith("local:")) return;
    if (usePrefs.getState().offlineTrackIds.includes(targetTrack.id)) return;
    if (targetTrack.streamUrl && targetTrack.streamUrl.startsWith("https://")) {
      if (offsetSteps === 1) preloadNativeAudioStream(targetTrack.streamUrl, "stream");
      return;
    }
    if (!needsNativeStreamResolution(targetTrack)) return;
    const cached = getCachedResolvedStream(targetTrack);
    if (cached) {
      if (offsetSteps === 1) preloadNativeAudioStream(cached.url, cached.kind);
      return;
    }
    void resolveAndCacheStream(targetTrack).then((info) => {
      if (offsetSteps === 1 && info?.url) {
        preloadNativeAudioStream(info.url, info.kind);
      }
    });
  };

  prefetchTimer = window.setTimeout(() => enqueuePrefetch(1), 0);
  prefetchSecondTimer = window.setTimeout(() => enqueuePrefetch(2), 350);
}

/**
 * Returns the queue item that will play after the current one, honouring
 * repeat / autoplay rules. Returns null when there is nothing to transition to.
 */
function resolveNextQueueItem(): { track: Track; index: number } | null {
  const { queue, index, repeat } = usePlayer.getState();
  if (queue.length <= 0) return null;
  const decision = computeNextIndex(index, queue.length, repeat);
  if (decision.action !== "play") return null;
  const track = queue[decision.nextIndex];
  if (!track) return null;
  return { track, index: decision.nextIndex };
}

function crossfadeEnabled(): boolean {
  const prefs = usePrefs.getState();
  if (!prefs.crossfade) return false;
  // YouTube fallback cannot overlap (it is an iframe) — only direct audio can.
  if (activeEngine !== "native") return false;
  return true;
}

/**
 * Pre-buffers the next track into the secondary audio element so a crossfade
 * can start without waiting for a network round-trip.
 */
async function armCrossfade(next: { track: Track; index: number } | null) {
  if (!next) {
    crossfadeNextTrackId = null;
    crossfadeNextIndex = null;
    crossfadeArmed = false;
    crossfadePendingTrackId = null;
    return;
  }
  if (crossfadePreparing) return;
  if (crossfadeNextTrackId === next.track.id && crossfadeArmed) return;
  if (crossfadePendingTrackId === next.track.id) return;

  const currentId = currentTrack()?.id ?? null;
  const resolved = await resolveDirectLocalOrExternal(next.track).catch(() => null);
  const stream = resolved ?? (await resolveAndCacheStream(next.track).catch(() => null));
  if (!stream?.url) return;
  if (currentTrack()?.id !== currentId) {
    // The queue changed while resolving — discard the prepared transition.
    return;
  }
  if (currentTrack()?.id === next.track.id) return;

  crossfadePreparing = true;
  crossfadePendingTrackId = next.track.id;
  try {
    const ok = await prepareCrossfadeTrack(stream.url, stream.kind, 0);
    if (!ok) return;
    crossfadeNextTrackId = next.track.id;
    crossfadeNextIndex = next.index;
    crossfadeArmed = true;
  } catch {
    /* fall back to a normal transition */
  } finally {
    crossfadePreparing = false;
    crossfadePendingTrackId = null;
  }
}

/**
 * Starts the crossfade from the current track to the pre-buffered next one.
 * Returns true when the transition was handled.
 */
async function runCrossfade(): Promise<boolean> {
  if (!crossfadeArmed || !crossfadeNextTrackId || crossfadeNextIndex === null) return false;
  const prefs = usePrefs.getState();
  const { queue, index } = usePlayer.getState();
  const nextIndex = crossfadeNextIndex;
  const nextTrack = queue[nextIndex];
  if (!nextTrack || nextTrack.id !== crossfadeNextTrackId) {
    crossfadeArmed = false;
    crossfadeNextTrackId = null;
    crossfadeNextIndex = null;
    return false;
  }

  const current = queue[index];
  if (!current) return false;

  const masterVolume = prefs.muted ? 0 : prefs.volume;
  crossfadeArmed = false;
  crossfadeNextTrackId = null;
  crossfadeNextIndex = null;

  const fadeSecs = Math.max(1, Math.min(12, prefs.crossfadeSecs));
  const swapped = await startCrossfade(fadeSecs, applyVolumeScale(masterVolume), () => {
    // The incoming track is now the logical current track.
    usePlayer.setState({
      index: nextIndex,
      playing: true,
      error: null,
      progress: 0,
      duration: nextTrack.duration || 0,
    });
  });
  if (!swapped) return false;

  // Promote the secondary element so the transition continues without a new
  // network request and without breaking the background audio session.
  promoteIncomingAudio();
  loadedNativeTrackId = nextTrack.id;
  activeEngine = "native";
  recordPlayedTrackInHistory(nextTrack, String(armSerial));
  usePlayer.setState({
    index: nextIndex,
    playing: true,
    error: null,
    progress: 0,
    duration: nextTrack.duration || 0,
  });
  syncSession(nextTrack, true, true);
  tryAttachAudioDspIfSafe();
  syncAudioPrefsToEngines();
  ensureNativeBgWatchdog();
  lyricsAutoRefreshedKey = null;
  void loadLyricsForCurrentTrack();
  void loadSponsorSegmentsIfVideo(nextTrack);
  prefetchNextStream();
  return true;
}

function applyVolumeScale(volume: number): number {
  const prefs = usePrefs.getState();
  const normalized = Math.min(1, Math.max(0, volume / 100));
  return prefs.logVolume ? (normalized <= 0 ? 0 : normalized ** 2.2) : normalized;
}

/**
 * Watchdog that starts the crossfade when the current track approaches its
 * end. Falls back to the normal `onEnded` transition if the fade cannot run.
 */
function ensureCrossfadeWatchdog() {
  if (typeof window === "undefined") return;
  if (crossfadeWatchdogTimer) return;
  crossfadeWatchdogTimer = window.setInterval(() => {
    if (!crossfadeEnabled() || !usePlayer.getState().playing || userPaused) {
      if (crossfadeWatchdogTimer) {
        window.clearInterval(crossfadeWatchdogTimer);
        crossfadeWatchdogTimer = 0;
      }
      return;
    }
    const track = currentTrack();
    if (!track || loadedNativeTrackId !== track.id) return;
    const times = readNativeAudioTimes();
    const duration = times.duration || usePlayer.getState().duration || track.duration;
    if (!duration) return;
    const remaining = duration - times.progress;
    if (!Number.isFinite(remaining)) return;

    if (typeof document !== "undefined" && document.hidden) return;
    if (remaining <= CROSSFADE_LOOKAHEAD_SEC && remaining > CROSSFADE_MIN_REMAINING_SEC) {
      if (!crossfadeArmed && !crossfadePreparing) {
        void armCrossfade(resolveNextQueueItem());
      }
    }

    if (remaining <= CROSSFADE_MIN_REMAINING_SEC && crossfadeArmed) {
      void runCrossfade();
    }
  }, 400);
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
    if (Date.now() < ytSeekHoldUntil && times.progress < 1) {
      return;
    }
    handlePlaybackTimeTick(times.progress, times.duration || usePlayer.getState().duration);
    const prevState = usePlayer.getState();
    const duration = times.duration || prevState.duration;
    const durationJustResolved = times.duration > 0 && Math.abs(times.duration - prevState.duration) >= 1;
    persistPlaybackSnapshot(false);
    if (durationJustResolved) {
      maybeRefreshLyricsForResolvedDuration(currentTrack(), duration);
    }
    if (Math.abs(times.progress - prevState.progress) < 0.25 && !durationJustResolved) return;
    usePlayer.setState({ progress: times.progress, duration });
    publishPosition(times.progress, duration);
  }, 500);
}

async function resolveDirectLocalOrExternal(track: Track): Promise<ResolvedStreamInfo | null> {
  const isLocal = track.engine === "local" || track.id.startsWith("local:");
  const isOffline = usePrefs.getState().offlineTrackIds.includes(track.id);
  if (isLocal || isOffline) {
    const offlineUrl = await getLocalAudioUrl(track.id);
    if (offlineUrl) {
      return { url: offlineUrl, kind: "stream", source: "local" };
    }
    if (isLocal) {
      throw new Error("Este archivo local ya no está en el dispositivo.");
    }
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

const officialVideoCache = new Map<string, ResolvedOfficialVideoInfo>();
const inflightVideoResolves = new Map<string, Promise<ResolvedOfficialVideoInfo>>();

export async function resolveTrackBackgroundVideo(
  track: Track | null,
  signal?: AbortSignal,
): Promise<ResolvedOfficialVideoInfo> {
  if (!track || !canFallbackToYoutube(track)) {
    return { videoId: null, streamUrl: null };
  }
  const cached = officialVideoCache.get(track.id);
  if (cached) return cached;
  if (!signal) {
    const existing = inflightVideoResolves.get(track.id);
    if (existing) return existing;
  }
  const storeDur = Math.round(usePlayer.getState().duration || track.duration || 0);
  const trackWithDur = storeDur > 0 && track.duration !== storeDur ? { ...track, duration: storeDur } : track;
  const promise = resolveOfficialVideoApi(trackWithDur, signal)
    .then((resolved) => {
      if (!signal?.aborted && (resolved.videoId || resolved.streamUrl)) {
        officialVideoCache.set(track.id, resolved);
      }
      return resolved;
    })
    .finally(() => {
      inflightVideoResolves.delete(track.id);
    });
  if (!signal) {
    inflightVideoResolves.set(track.id, promise);
  }
  return promise;
}

export async function resolveTrackBackgroundVideoId(track: Track | null): Promise<string | null> {
  const res = await resolveTrackBackgroundVideo(track);
  return res.videoId;
}

export function syncAudioPrefsToEngines() {
  const prefs = usePrefs.getState();
  const effectiveVol = prefs.muted ? 0 : prefs.volume;
  setNativeAudioVolume(effectiveVol, prefs.logVolume);
  applyYoutubeVolume(effectiveVol);
  setNativeAudioPace(prefs.speed, prefs.keepPitch, prefs.transpose);
  void setNativeAudioOutputDevice(prefs.outputDeviceId);
  audioDsp.applySettings({
    eqOn: prefs.eqOn,
    eqGains: prefs.eqGains,
    eqNoClip: prefs.eqNoClip,
    reverb: prefs.reverb,
    reverbRoom: prefs.reverbRoom,
    normalize: prefs.normalize,
    crossfeed: prefs.crossfeed,
    mono: prefs.mono,
    balance: prefs.balance,
  });
  void syncWakeLock(prefs.keepScreenOn && usePlayer.getState().playing);
}

async function syncWakeLock(wantActive: boolean) {
  if (typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
  try {
    if (wantActive && !wakeLockSentinel) {
      wakeLockSentinel = await (navigator as unknown as {
        wakeLock: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
      }).wakeLock.request("screen");
    } else if (!wantActive && wakeLockSentinel) {
      await wakeLockSentinel.release().catch(() => undefined);
      wakeLockSentinel = null;
    }
  } catch {
    /* wakeLock unsupported or page hidden */
  }
}

export async function loadLyricsForCurrentTrack(force = false) {
  const track = currentTrack();
  if (!track) return;
  const st = usePlayer.getState();
  if (!force && st.lyricsTrackId === track.id && st.lyricsData) return;
  const liveDur =
    activeEngine === "native" && loadedNativeTrackId === track.id
      ? readNativeAudioTimes().duration
      : activeEngine === "youtube"
        ? readTimes().duration
        : 0;
  const lookupDuration = Math.round(liveDur || st.duration || track.duration || 0);
  lyricsFetchedForDuration = lookupDuration;
  const prefs = usePrefs.getState();
  usePlayer.setState({ lyricsTrackId: track.id, lyricsLoading: true });
  try {
    const data = await fetchLyricsApi(
      track.title,
      track.artist,
      lookupDuration > 0 ? lookupDuration : undefined,
      undefined,
      {
        sourcesOrder: prefs.lyricSourcesOrder,
        disabledSources: prefs.disabledLyricSources,
      },
    );
    if (currentTrack()?.id === track.id) {
      usePlayer.setState({ lyricsTrackId: track.id, lyricsData: data, lyricsLoading: false });
    }
  } catch {
    if (currentTrack()?.id === track.id) {
      usePlayer.setState({ lyricsLoading: false });
    }
  }
}

function maybeRefreshLyricsForResolvedDuration(track: Track | null, resolvedDuration: number) {
  if (!track || resolvedDuration <= 0) return;
  const rounded = Math.round(resolvedDuration);
  const refreshKey = `${track.id}::${rounded}`;
  if (lyricsAutoRefreshedKey === refreshKey) return;
  const st = usePlayer.getState();
  if (st.lyricsLoading) return;
  const needsSyncUpgrade = !st.lyricsData || st.lyricsData.synced.length === 0;
  const durationShifted = Math.abs(rounded - lyricsFetchedForDuration) >= 2;
  const sourceDurMismatch =
    Boolean(st.lyricsData?.durationSec) && Math.abs(rounded - (st.lyricsData?.durationSec ?? rounded)) >= 4;
  if (needsSyncUpgrade || durationShifted || sourceDurMismatch) {
    lyricsAutoRefreshedKey = refreshKey;
    void loadLyricsForCurrentTrack(true);
  }
}

async function loadSponsorSegmentsIfVideo(track: Track) {
  lastSkippedSponsorKey = "";
  if (!usePrefs.getState().sponsorblock || !isDirectYoutubeTrackId(track.id)) {
    usePlayer.setState({ sponsorSegments: [] });
    return;
  }
  const segments = await fetchSponsorBlockApi(track.id);
  if (currentTrack()?.id === track.id) {
    usePlayer.setState({ sponsorSegments: segments });
  }
}

function handlePlaybackTimeTick(progress: number, duration: number) {
  const st = usePlayer.getState();
  const prefs = usePrefs.getState();

  // Enforce A-B Loop
  if (st.abLoop.enabled && st.abLoop.a !== null && st.abLoop.b !== null && st.abLoop.b > st.abLoop.a) {
    if (progress >= st.abLoop.b || progress < st.abLoop.a - 0.5) {
      seek(st.abLoop.a);
      return;
    }
  }

  // Enforce SponsorBlock skip segments
  if (prefs.sponsorblock && st.sponsorSegments.length > 0 && st.playing) {
    for (const seg of st.sponsorSegments) {
      const key = `${seg.startTime}-${seg.endTime}`;
      if (progress >= seg.startTime && progress < seg.endTime - 0.5 && lastSkippedSponsorKey !== key) {
        lastSkippedSponsorKey = key;
        seek(seg.endTime);
        st.showToast({ message: "Segmento saltado (SponsorBlock)", kind: "info" });
        return;
      }
    }
  }

  // Check Sleep Timer expiry
  if (st.sleepTimer.mode === "minutes" && st.sleepTimer.endsAt && Date.now() >= st.sleepTimer.endsAt) {
    usePlayer.setState({ sleepTimer: { mode: "off", endsAt: null, minutes: 0 } });
    if (st.playing) {
      void togglePlay();
      st.showToast({ message: "Temporizador de apagado finalizado.", kind: "info" });
    }
  }
  void duration;
}

async function arm(track: Track, initialSeekSec = 0) {
  armSerial += 1;
  const serial = armSerial;
  isArming = true;

  userPaused = false;
  bgResumeAttempts = 0;
  clearBgResumeTimers();
  // A manual/explicit transition cancels any pending crossfade.
  crossfadeArmed = false;
  crossfadeNextTrackId = null;
  crossfadeNextIndex = null;
  crossfadePendingTrackId = null;
  disposeIncomingAudio();
  holdPause(3500);
  const hasDirectHttps = Boolean(track.streamUrl && track.streamUrl.startsWith("https://"));
  if (!hasDirectHttps) {
    syncKeepaliveForPhase("resolving", "native");
  }
  lyricsAutoRefreshedKey = null;
  if (typeof window !== "undefined") {
    window.setTimeout(() => {
      if (serial !== armSerial) return;
      recordPlayedTrackInHistory(track, String(serial));
      usePlayer.setState({
        abLoop: { a: null, b: null, enabled: false },
        sponsorSegments: [],
        lyricsData: usePlayer.getState().lyricsTrackId === track.id ? usePlayer.getState().lyricsData : null,
      });
      installMediaSession();
      void loadLyricsForCurrentTrack();
      void loadSponsorSegmentsIfVideo(track);
      void resolveTrackBackgroundVideo(track).catch(() => undefined);
    }, 0);
  } else {
    recordPlayedTrackInHistory(track, String(serial));
    installMediaSession();
  }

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
      await loadAndPlayNativeAudio(direct.url, direct.kind, initialSeekSec);
      if (serial !== armSerial) return;
      tryAttachAudioDspIfSafe(direct.url);
      syncAudioPrefsToEngines();
      ensureNativeBgWatchdog();
      ensureCrossfadeWatchdog();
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
      if (typeof document === "undefined" || !document.hidden) {
        pauseNativeAudio();
        pauseVideo();
      }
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
      try {
        await loadAndPlayNativeAudio(resolved.url, resolved.kind, initialSeekSec);
        if (serial !== armSerial) return;
        tryAttachAudioDspIfSafe(resolved.url);
        syncAudioPrefsToEngines();
        ensureNativeBgWatchdog();
        ensureCrossfadeWatchdog();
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
            await loadAndPlayNativeAudio(freshResolved.url, freshResolved.kind, initialSeekSec);
            if (serial !== armSerial) return;
            tryAttachAudioDspIfSafe(freshResolved.url);
            syncAudioPrefsToEngines();
            ensureNativeBgWatchdog();
            ensureCrossfadeWatchdog();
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
    if (initialSeekSec > 0.5) ytSeekHoldUntil = Date.now() + 2800;
    loadAndPlay(ytId, initialSeekSec);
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
  pendingResumeSeek = null;
  usePlayer.setState({
    queue: list,
    index,
    playing: true,
    error: null,
    progress: 0,
    duration: track.duration || 0,
  });
  if (!track.streamUrl?.startsWith("https://")) {
    syncKeepaliveForPhase("resolving", "native");
  }
  if (typeof window !== "undefined") {
    window.setTimeout(() => {
      usePrefs.getState().remember(list);
      usePrivacyStore.getState().trackEvent("track_play", track.id);
      persistPlaybackSnapshot(true);
    }, 0);
  } else {
    usePrefs.getState().remember(list);
    persistPlaybackSnapshot(true);
  }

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
  pendingResumeSeek = null;
  usePrivacyStore.getState().trackEvent("track_play", track.id);
  usePlayer.setState({
    index,
    playing: true,
    error: null,
    progress: 0,
    duration: track.duration || 0,
  });
  persistPlaybackSnapshot(true);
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
  const prefs = usePrefs.getState();
  if (usePlayer.getState().playing) {
    userPaused = true;
    clearBgResumeTimers();
    stopBgKeepalive();
    void syncWakeLock(false);
    if (activeEngine === "native") {
      await pauseNativeAudioWithFade(prefs.pauseFade, prefs.muted ? 0 : prefs.volume, prefs.logVolume);
    } else {
      pauseVideo();
    }
    stopTicker();
    usePlayer.setState({ playing: false });
    syncSession(track, false);
    persistPlaybackSnapshot(true);
    return;
  }

  primeIfNeeded(track);
  userPaused = false;
  bgResumeAttempts = 0;
  usePlayer.setState({ playing: true, error: null });
  try {
    holdPause();
    installMediaSession();
    syncAudioPrefsToEngines();
    if (activeEngine === "native" && loadedNativeTrackId === track.id) {
      pendingResumeSeek = null;
      recordPlayedTrackInHistory(track, String(armSerial));
      syncSession(track, true);
      await playNativeAudio();
      persistPlaybackSnapshot(true);
      return;
    }
    const loadedYtId = loadedYoutubeVideoIds.get(track.id) ?? track.id;
    if (activeEngine === "youtube" && getLoadedId() === loadedYtId) {
      pendingResumeSeek = null;
      recordPlayedTrackInHistory(track, String(armSerial));
      syncSession(track, true);
      maybeStartKeepalive();
      await ensurePlayer();
      playVideo();
      persistPlaybackSnapshot(true);
      return;
    }
    const st = usePlayer.getState();
    const resumeAt =
      pendingResumeSeek?.trackId === track.id
        ? pendingResumeSeek.seconds
        : resolveResumeSeekSeconds(st.progress, st.duration || track.duration);
    pendingResumeSeek = null;
    await arm(track, resumeAt);
    persistPlaybackSnapshot(true);
  } catch {
    stopBgKeepalive();
    usePlayer.setState({ playing: false, error: "Pulsa reproducir otra vez para activar el audio." });
    syncSession(track, false);
  }
}

export async function next() {
  const { queue, index, repeat } = usePlayer.getState();
  const prefs = usePrefs.getState();

  // Manual skip: if the target track is already buffered and the user opted
  // into crossfading on skips, reuse the armed transition instead of
  // re-requesting the stream.
  if (
    prefs.crossfade &&
    prefs.crossfadeSkips &&
    crossfadeArmed &&
    crossfadeNextTrackId &&
    crossfadeNextIndex !== null &&
    queue[crossfadeNextIndex]?.id === crossfadeNextTrackId
  ) {
    const handled = await runCrossfade();
    if (handled) return;
  }

  // Any explicit skip cancels a pending crossfade.
  crossfadeArmed = false;
  crossfadeNextTrackId = null;
  crossfadeNextIndex = null;
  crossfadePendingTrackId = null;
  disposeIncomingAudio();

  let cursor = index;
  let attempts = 0;
  while (attempts < queue.length) {
    const decision = computeNextIndex(cursor, queue.length, repeat);
    if (decision.action !== "play") break;
    const candidate = queue[decision.nextIndex];
    if (
      prefs.ratingPrefs.skipDisliked &&
      candidate &&
      prefs.disliked.includes(candidate.id) &&
      queue.length > 1
    ) {
      cursor = decision.nextIndex;
      attempts += 1;
      continue;
    }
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
  crossfadeArmed = false;
  crossfadeNextTrackId = null;
  crossfadeNextIndex = null;
  crossfadePendingTrackId = null;
  disposeIncomingAudio();
  await playIndex(decision.prevIndex);
}

export function seek(seconds: number) {
  const st = usePlayer.getState();
  const track = st.queue[st.index] ?? null;
  const duration = st.duration || track?.duration || 0;
  const nextTime = clampSeekPosition(seconds, duration);
  usePlayer.setState({ progress: nextTime });
  const loadedInEngine =
    Boolean(track) &&
    ((activeEngine === "native" && loadedNativeTrackId === track!.id) ||
      (activeEngine === "youtube" && loadedYoutubeVideoIds.get(track!.id) === getLoadedId()));
  if (loadedInEngine) {
    pendingResumeSeek = null;
    if (activeEngine === "native") seekNativeAudio(nextTime);
    else seekTo(nextTime);
  } else if (track) {
    pendingResumeSeek = { trackId: track.id, seconds: nextTime };
  }
  publishPosition(nextTime, duration);
  syncBodyPlaybackState(usePlayer.getState().playing, track);
  persistPlaybackSnapshot(true);
}

export function setVolume(volume: number) {
  const nextVol = Math.min(100, Math.max(0, Math.round(volume)));
  const prefs = usePrefs.getState();
  prefs.setVolume(nextVol);
  if (nextVol > 0) prefs.setMuted(false);
  setNativeAudioVolume(nextVol, prefs.logVolume);
  applyYoutubeVolume(nextVol);
}

export function toggleMute() {
  const prefs = usePrefs.getState();
  const nextMuted = !prefs.muted;
  prefs.setMuted(nextMuted);
  const effective = nextMuted ? 0 : prefs.volume;
  setNativeAudioVolume(effective, prefs.logVolume);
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
    persistPlaybackSnapshot(true);
    return;
  }
  usePlayer.setState({ shuffle: !shuffle });
  persistPlaybackSnapshot(true);
}

export function cycleRepeat() {
  const order = ["off", "all", "one"] as const;
  const { repeat } = usePlayer.getState();
  const nextMode = order[(order.indexOf(repeat) + 1) % order.length] ?? "off";
  usePlayer.setState({ repeat: nextMode });
  persistPlaybackSnapshot(true);
}

export function addToQueueNext(track: Track) {
  usePrefs.getState().remember([track]);
  const st = usePlayer.getState();
  if (st.queue.length === 0) {
    void playTrack(track, [track]);
    return;
  }
  const nextQueue = [...st.queue];
  const existingIdx = nextQueue.findIndex((t) => t.id === track.id);
  let targetIdx = st.index + 1;
  if (existingIdx !== -1 && existingIdx !== st.index) {
    nextQueue.splice(existingIdx, 1);
    if (existingIdx < st.index) targetIdx -= 1;
  }
  if (existingIdx !== st.index) {
    nextQueue.splice(targetIdx, 0, track);
    usePlayer.setState({ queue: nextQueue });
    persistPlaybackSnapshot(true);
  }
  st.showToast({ message: `A continuación: ${track.title}`, kind: "success" });
}

export function addToQueueEnd(track: Track) {
  usePrefs.getState().remember([track]);
  const st = usePlayer.getState();
  if (st.queue.length === 0) {
    void playTrack(track, [track]);
    return;
  }
  if (!st.queue.some((t) => t.id === track.id)) {
    usePlayer.setState({ queue: [...st.queue, track] });
    persistPlaybackSnapshot(true);
  }
  st.showToast({ message: `Añadida a la cola: ${track.title}`, kind: "success" });
}

export function removeFromQueue(idx: number) {
  const st = usePlayer.getState();
  if (idx < 0 || idx >= st.queue.length || idx === st.index) return;
  const nextQueue = st.queue.filter((_, i) => i !== idx);
  const nextIndex = idx < st.index ? st.index - 1 : st.index;
  usePlayer.setState({ queue: nextQueue, index: nextIndex });
  persistPlaybackSnapshot(true);
}

export function moveQueueItem(fromIdx: number, toIdx: number) {
  const st = usePlayer.getState();
  if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= st.queue.length || toIdx >= st.queue.length) return;
  const activeId = st.queue[st.index]?.id;
  const nextQueue = [...st.queue];
  const [moved] = nextQueue.splice(fromIdx, 1);
  if (!moved) return;
  nextQueue.splice(toIdx, 0, moved);
  const nextIndex = activeId ? Math.max(0, nextQueue.findIndex((t) => t.id === activeId)) : st.index;
  usePlayer.setState({ queue: nextQueue, index: nextIndex });
  persistPlaybackSnapshot(true);
}

export function clearUpcomingQueue() {
  const st = usePlayer.getState();
  const current = st.queue[st.index];
  if (!current) return;
  usePlayer.setState({ queue: [current], index: 0 });
  persistPlaybackSnapshot(true);
}

export function shuffleUpcomingQueue() {
  const { queue, index } = usePlayer.getState();
  if (queue.length <= 1) return;
  const shuffled = shuffleQueuePreservingCurrent(queue, index);
  usePlayer.setState({ shuffle: true, queue: shuffled.queue, index: shuffled.index });
  persistPlaybackSnapshot(true);
}

export function startSleepTimer(mode: "off" | "minutes" | "end_of_song", minutes = 30) {
  if (sleepCheckTimer && typeof window !== "undefined") {
    window.clearInterval(sleepCheckTimer);
    sleepCheckTimer = 0;
  }
  if (mode === "off") {
    usePlayer.setState({ sleepTimer: { mode: "off", endsAt: null, minutes: 0 } });
    return;
  }
  if (mode === "end_of_song") {
    usePlayer.setState({ sleepTimer: { mode: "end_of_song", endsAt: null, minutes: 0 } });
    return;
  }
  const endsAt = Date.now() + minutes * 60_000;
  usePlayer.setState({ sleepTimer: { mode: "minutes", endsAt, minutes } });
  if (typeof window !== "undefined") {
    sleepCheckTimer = window.setInterval(() => {
      const st = usePlayer.getState();
      if (st.sleepTimer.mode !== "minutes" || !st.sleepTimer.endsAt) {
        window.clearInterval(sleepCheckTimer);
        sleepCheckTimer = 0;
        return;
      }
      if (Date.now() >= st.sleepTimer.endsAt) {
        window.clearInterval(sleepCheckTimer);
        sleepCheckTimer = 0;
        usePlayer.setState({ sleepTimer: { mode: "off", endsAt: null, minutes: 0 } });
        if (st.playing) {
          void togglePlay();
          st.showToast({ message: "Temporizador finalizado. Música pausada.", kind: "info" });
        }
      }
    }, 1000);
  }
}

export function setAbPoint(point: "a" | "b" | "clear" | "toggle") {
  const st = usePlayer.getState();
  if (point === "clear") {
    st.clearAbLoop();
    return;
  }
  if (point === "toggle") {
    st.setAbLoop({ enabled: !st.abLoop.enabled });
    return;
  }
  if (point === "a") {
    const a = st.progress;
    const b = st.abLoop.b !== null && st.abLoop.b > a + 0.5 ? st.abLoop.b : null;
    st.setAbLoop({ a, b, enabled: Boolean(b !== null) });
    return;
  }
  const b = st.progress;
  const a = st.abLoop.a !== null && st.abLoop.a < b - 0.5 ? st.abLoop.a : 0;
  st.setAbLoop({ a, b, enabled: b > a + 0.5 });
}

function onEnded() {
  const st = usePlayer.getState();
  // During a foreground crossfade the outgoing element ending is expected;
  // in background tabs never drop onEnded so track auto-advance cannot stall.
  if (isCrossfadeActive() && (typeof document === "undefined" || !document.hidden)) return;
  if (st.sleepTimer.mode === "end_of_song") {
    usePlayer.setState({ sleepTimer: { mode: "off", endsAt: null, minutes: 0 }, playing: false, progress: 0 });
    userPaused = true;
    clearBgResumeTimers();
    stopTicker();
    stopBgKeepalive();
    syncSession(currentTrack(), false);
    st.showToast({ message: "Temporizador: detenido al finalizar la canción.", kind: "info" });
    return;
  }

  const { repeat, index, queue } = st;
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

  // Respect Autoplay toggle when reaching the end of a non-repeating queue
  if (repeat === "off" && index >= queue.length - 1 && !usePrefs.getState().autoplay) {
    userPaused = true;
    clearBgResumeTimers();
    stopTicker();
    stopBgKeepalive();
    usePlayer.setState({ playing: false, progress: 0 });
    syncSession(currentTrack(), false);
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
    persistPlaybackSnapshot(true);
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
  window.addEventListener("beforeunload", () => persistPlaybackSnapshot(true));
  window.addEventListener("blur", () => {
    persistPlaybackSnapshot(true);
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
    recordPlayedTrackInHistory(track, String(armSerial));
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
    handlePlaybackTimeTick(progress, duration);
    const prevState = usePlayer.getState();
    const resolvedDuration = duration > 0 ? duration : prevState.duration;
    const durationJustResolved = duration > 0 && Math.abs(duration - prevState.duration) >= 1;
    persistPlaybackSnapshot(false);
    if (durationJustResolved) {
      maybeRefreshLyricsForResolvedDuration(currentTrack(), resolvedDuration);
    }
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
      const resumeAt = usePlayer.getState().progress;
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
                await loadAndPlayNativeAudio(nativeYt.url, nativeYt.kind, resumeAt);
                if (currentTrack()?.id === track.id) {
                  syncAudioPrefsToEngines();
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
            if (resumeAt > 0.5) ytSeekHoldUntil = Date.now() + 2800;
            loadAndPlay(ytId, resumeAt);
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
      recordPlayedTrackInHistory(track, String(armSerial));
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
        void (async () => {
          try {
            // Try direct native audio stream (Metrolist / Android native / SoundCloud / Audius) first
            resolvedStreamCache.delete(track.id);
            const directStream = await resolveNativeStreamApi(
              activeYtId && activeYtId !== track.id ? { ...track, id: activeYtId } : track,
            ).catch(() => null);
            if (currentTrack()?.id !== track.id) return;
            if (directStream?.url) {
              activeEngine = "native";
              loadedNativeTrackId = track.id;
              pauseVideo();
              holdPause(3200);
              syncKeepaliveForPhase("loading", "native");
              await loadAndPlayNativeAudio(directStream.url, directStream.kind, usePlayer.getState().progress);
              if (currentTrack()?.id === track.id) {
                tryAttachAudioDspIfSafe(directStream.url);
                syncAudioPrefsToEngines();
                ensureNativeBgWatchdog();
                syncKeepaliveForPhase("playing", "native");
                syncSession(track, true, true);
              }
              return;
            }

            // Otherwise look for an embeddable YouTube alternative match
            const q = attempts === 0 ? `${track.title} ${track.artist}` : `${track.title} ${track.artist} audio`;
            const res = await searchTracksApi(q);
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
          } catch {
            if (currentTrack()?.id !== track.id) return;
            clearBgResumeTimers();
            stopTicker();
            stopBgKeepalive();
            usePlayer.setState({
              playing: false,
              error: "Este vídeo no permite reproducirse embebido. Prueba otro resultado.",
            });
            syncSession(currentTrack(), false);
          }
        })();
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
