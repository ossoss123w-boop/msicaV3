import { searchTracksApi } from "./api";
import { BRAND } from "./brand";
import { CATALOG_BY_ID, TRACKS } from "./catalog";
import { getLocalAudioUrl } from "./local-library";
import { sessionArtwork } from "./media";
import {
  loadAndPlayNativeAudio,
  pauseNativeAudio,
  playNativeAudio,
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
  isNativeAudioTrack,
  shouldIgnoreBackgroundPause,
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
let sessionReady = false;
let holdPauseUntil = 0;
let lastHiddenAt = 0;
let userPaused = false;
let bgResumeAttempts = 0;
let bgResumeTimers: number[] = [];
let activeEngine: "native" | "youtube" = "native";
const unembeddableIds = new Set<string>();
const recoveryCounts = new Map<string, number>();

function currentTrack() {
  const { queue, index } = usePlayer.getState();
  return queue[index] ?? null;
}

function holdPause() {
  holdPauseUntil = Date.now() + 900;
}

function clearBgResumeTimers() {
  for (const timer of bgResumeTimers) {
    window.clearTimeout(timer);
  }
  bgResumeTimers = [];
}

function scheduleYoutubeBgResume() {
  if (typeof window === "undefined") return;
  clearBgResumeTimers();
  playVideo();
  startBgKeepalive();
  const delays = [100, 300, 700, 1400];
  for (const delay of delays) {
    const id = window.setTimeout(() => {
      if (activeEngine !== "youtube" || userPaused || !usePlayer.getState().playing) return;
      if (getPlayerState() !== 1) {
        playVideo();
        startBgKeepalive();
      }
    }, delay);
    bgResumeTimers.push(id);
  }
}

function syncBodyPlaybackState(playing: boolean, track: Track | null) {
  if (typeof document === "undefined") return;
  document.body.dataset.playing = playing ? "true" : "false";
  document.body.dataset.audioEngine = !track ? "idle" : isNativeAudioTrack(track) ? "native" : "youtube";
  document.body.dataset.backgroundAudio = track ? "active" : "idle";
}

function syncSession(track: Track | null, playing: boolean) {
  syncBodyPlaybackState(playing, track);
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  if (!track) {
    navigator.mediaSession.playbackState = "none";
    return;
  }
  navigator.mediaSession.metadata = new MediaMetadata({
    title: track.title,
    artist: track.artist,
    album: BRAND.name,
    artwork: sessionArtwork(track),
  });
  navigator.mediaSession.playbackState = playing ? "playing" : "paused";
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
  ticker = window.setInterval(() => {
    if (activeEngine !== "youtube") return;
    const times = readTimes();
    const prevState = usePlayer.getState();
    const duration = times.duration || prevState.duration;
    if (Math.abs(times.progress - prevState.progress) < 0.25 && duration === prevState.duration) return;
    usePlayer.setState({ progress: times.progress, duration });
    publishPosition(times.progress, duration);
  }, 500);
}

async function resolveNativeSource(track: Track): Promise<string> {
  if (track.engine === "local" || track.id.startsWith("local:")) {
    const url = await getLocalAudioUrl(track.id);
    if (!url) throw new Error("Este archivo local ya no está en el dispositivo.");
    return url;
  }
  if (track.streamUrl) return track.streamUrl;
  throw new Error("Esta pista no tiene URL de audio directo.");
}

async function arm(track: Track) {
  userPaused = false;
  bgResumeAttempts = 0;
  clearBgResumeTimers();
  holdPause();
  usePrefs.getState().remember([track]);
  usePrefs.getState().pushRecent(track.id);
  installMediaSession();
  syncSession(track, true);

  if (isNativeAudioTrack(track)) {
    activeEngine = "native";
    stopTicker();
    stopBgKeepalive();
    pauseVideo();
    const { volume, muted } = usePrefs.getState();
    const url = await resolveNativeSource(track);
    await loadAndPlayNativeAudio(url);
    setNativeAudioVolume(muted ? 0 : volume);
    return;
  }

  activeEngine = "youtube";
  pauseNativeAudio();
  startBgKeepalive();
  await ensurePlayer();
  loadAndPlay(track.id);
}

export async function playTrack(track: Track, queue?: Track[], options?: { dj?: boolean }) {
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
    dj: options?.dj ?? false,
  });

  try {
    await arm(track);
  } catch (err) {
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
  userPaused = false;
  usePlayer.setState({
    index,
    playing: true,
    error: null,
    progress: 0,
    duration: track.duration || 0,
  });
  try {
    await arm(track);
  } catch (err) {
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
    if (isNativeAudioTrack(track)) pauseNativeAudio();
    else pauseVideo();
    stopTicker();
    usePlayer.setState({ playing: false });
    syncSession(track, false);
    return;
  }

  userPaused = false;
  bgResumeAttempts = 0;
  usePlayer.setState({ playing: true, error: null });
  try {
    holdPause();
    installMediaSession();
    syncSession(track, true);
    if (isNativeAudioTrack(track)) {
      activeEngine = "native";
      stopBgKeepalive();
      pauseVideo();
      const url = await resolveNativeSource(track);
      await loadAndPlayNativeAudio(url).catch(() => playNativeAudio());
    } else {
      activeEngine = "youtube";
      pauseNativeAudio();
      startBgKeepalive();
      await ensurePlayer();
      if (getLoadedId() === track.id) playVideo();
      else loadAndPlay(track.id);
    }
  } catch {
    stopBgKeepalive();
    usePlayer.setState({ playing: false, error: "Pulsa reproducir otra vez para activar el audio." });
    syncSession(track, false);
  }
}

export async function next() {
  extendDjQueue();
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
  const track = currentTrack();
  if (isNativeAudioTrack(track)) seekNativeAudio(nextTime);
  else seekTo(nextTime);
  publishPosition(nextTime, duration);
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

function shuffleTracks(list: Track[]) {
  const copy = [...list];
  for (let cursor = copy.length - 1; cursor > 0; cursor -= 1) {
    const swap = Math.floor(Math.random() * (cursor + 1));
    const left = copy[cursor];
    const right = copy[swap];
    if (left && right) {
      copy[cursor] = right;
      copy[swap] = left;
    }
  }
  return copy;
}

function extendDjQueue() {
  const { dj, queue, index } = usePlayer.getState();
  if (!dj || queue.length - index > 3) return;
  const have = new Set(queue.map((item) => item.id));
  const { known, localTrackIds } = usePrefs.getState();
  const extraPool = [
    ...localTrackIds.map((id) => known[id]).filter((item): item is Track => Boolean(item)),
    ...Object.values(known).filter((item) => isNativeAudioTrack(item)),
    ...TRACKS,
  ];
  const extra = shuffleTracks(extraPool.filter((item) => !have.has(item.id))).slice(0, 10);
  if (!extra.length) return;
  usePrefs.getState().remember(extra);
  usePlayer.setState({ queue: [...usePlayer.getState().queue, ...extra] });
}

export async function startDj(seedExtras: Track[] = []) {
  const { recents, liked, known, localTrackIds } = usePrefs.getState();
  const seen = new Set<string>();
  const seeds: Track[] = [];
  for (const id of [...localTrackIds, ...recents, ...liked]) {
    const item = known[id] ?? CATALOG_BY_ID[id];
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    seeds.push(item);
  }
  const combinedPool = [...seedExtras, ...TRACKS].filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  const queue = [...seeds, ...shuffleTracks(combinedPool)].slice(0, 36);
  const first = queue[0];
  if (!first) return;
  usePlayer.getState().setView("dj");
  await playTrack(first, queue, { dj: true });
}

export function stopDj() {
  usePlayer.setState({ dj: false });
}

function onEnded() {
  extendDjQueue();
  const { repeat, index, queue } = usePlayer.getState();
  if (repeat === "one") {
    const track = queue[index];
    if (!track) return;
    userPaused = false;
    holdPause();
    usePlayer.setState({ playing: true, progress: 0, error: null });
    if (isNativeAudioTrack(track)) {
      void arm(track);
    } else {
      startBgKeepalive();
      loadAndPlay(track.id);
      syncSession(track, true);
    }
    return;
  }
  const decision = computeNextIndex(index, queue.length, repeat);
  if (decision.action === "play") {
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
  const bind = (action: MediaSessionAction, run: MediaSessionActionHandler) => {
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
  bind("seekbackward", (details) => {
    const offset = typeof details.seekOffset === "number" ? details.seekOffset : 10;
    seek(usePlayer.getState().progress - offset);
  });
  bind("seekforward", (details) => {
    const offset = typeof details.seekOffset === "number" ? details.seekOffset : 10;
    seek(usePlayer.getState().progress + offset);
  });
  bind("seekto", (details) => {
    if (typeof details.seekTime === "number") seek(details.seekTime);
  });
}

if (typeof document !== "undefined") {
  const keepAliveOnHide = () => {
    lastHiddenAt = Date.now();
    const track = currentTrack();
    if (!usePlayer.getState().playing || userPaused || !track) return;
    syncSession(track, true);
    if (isNativeAudioTrack(track)) {
      void playNativeAudio().catch(() => undefined);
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
    if (!usePlayer.getState().playing || userPaused || !track) return;
    syncSession(track, true);
    if (!isNativeAudioTrack(track) && getPlayerState() !== 1) {
      playVideo();
      startBgKeepalive();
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
    const track = currentTrack();
    usePlayer.setState({ playing: true, error: null });
    syncSession(track, true);
  },
  onPause: () => {
    if (activeEngine !== "native") return;
    if (
      shouldIgnoreBackgroundPause({
        userPaused,
        isHidden: typeof document !== "undefined" && document.hidden,
        holdActive: Date.now() < holdPauseUntil,
        recentlyHidden: Date.now() - lastHiddenAt < 2500,
      })
    ) {
      void playNativeAudio().catch(() => undefined);
      return;
    }
    usePlayer.setState({ playing: false });
    syncSession(currentTrack(), false);
  },
  onEnded: () => {
    if (activeEngine !== "native") return;
    onEnded();
  },
  onTimeUpdate: (progress, duration) => {
    if (activeEngine !== "native") return;
    const prevState = usePlayer.getState();
    const resolvedDuration = duration > 0 ? duration : prevState.duration;
    if (Math.abs(progress - prevState.progress) < 0.25 && resolvedDuration === prevState.duration) return;
    usePlayer.setState({ progress, duration: resolvedDuration });
    publishPosition(progress, resolvedDuration);
  },
  onError: (message) => {
    if (activeEngine !== "native") return;
    usePlayer.setState({ playing: false, error: message });
    syncSession(currentTrack(), false);
  },
});

setPlayerHooks({
  onState: (code) => {
    if (activeEngine !== "youtube") return;
    const track = currentTrack();
    if (code === 1) {
      userPaused = false;
      bgResumeAttempts = 0;
      clearBgResumeTimers();
      usePlayer.setState({ playing: true, error: null });
      startYoutubeTicker();
      startBgKeepalive();
      syncSession(track, true);
      return;
    }
    if (code === 2) {
      const ignore = shouldIgnoreBackgroundPause({
        userPaused,
        isHidden: typeof document !== "undefined" && document.hidden,
        holdActive: Date.now() < holdPauseUntil,
        recentlyHidden: Date.now() - lastHiddenAt < 2500,
      });
      if (ignore && bgResumeAttempts < 6) {
        bgResumeAttempts += 1;
        scheduleYoutubeBgResume();
        syncSession(track, true);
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
      const slotKey = `${track.title.toLowerCase()}::${track.artist.toLowerCase()}`;
      const attempts = recoveryCounts.get(slotKey) ?? 0;
      if (attempts < 3) {
        recoveryCounts.set(slotKey, attempts + 1);
        const q = attempts === 0 ? `${track.title} ${track.artist} lyrics` : `${track.title} ${track.artist} audio`;
        void searchTracksApi(q)
          .then((res) => {
            const alt = res.results.find((item) => !unembeddableIds.has(item.id));
            if (!alt) throw new Error("no-alt");
            const { queue, index, dj } = usePlayer.getState();
            const nextQueue = [...queue];
            nextQueue[index] = { ...alt, title: track.title, artist: track.artist };
            void playTrack(nextQueue[index] as Track, nextQueue, { dj });
          })
          .catch(() => {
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
