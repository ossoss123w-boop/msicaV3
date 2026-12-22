import Hls from "hls.js";
import type { ResolvedStreamKind } from "./api";
import { applyLogVolumeCurve, audioDsp, canAttachWebAudioForUrl } from "./audio-dsp";
import { buildSilentWavBytes, shouldUseNativeHls } from "./playback-logic";

type NativeAudioHooks = {
  onPlay: () => void;
  onPlaying?: () => void;
  onPause: () => void;
  onEnded: () => void;
  onTimeUpdate: (currentTime: number, duration: number) => void;
  onError: (message: string) => void;
  onStall?: () => void;
};

let audioEl: HTMLAudioElement | null = null;
let keepaliveEl: HTMLAudioElement | null = null;
let keepaliveUrl: string | null = null;
let primeUrl: string | null = null;
let hlsInstance: Hls | null = null;
let loadedUrl: string | null = null;
let loadedKind: ResolvedStreamKind | null = null;
let isPriming = false;
let isSwitchingSource = false;
let audioUnlocked = false;
let dspAttached = false;
let loadSerial = 0;
let stallTimer = 0;
let fadeTimer = 0;
let pendingStartSeek: number | null = null;

/**
 * Crossfade / Automix state.
 *
 * `incomingEl` is a secondary HTMLAudioElement used only while a crossfade is
 * running. It lets the next track start before the current one ends so the
 * transition can overlap instead of producing a hard gap. The Media Session
 * still tracks a single logical track (the incoming one wins as soon as the
 * fade starts), which mirrors how Media3 handles seamless transitions.
 */
let incomingEl: HTMLAudioElement | null = null;
let incomingHls: Hls | null = null;
let incomingUrl: string | null = null;
let incomingKind: ResolvedStreamKind | null = null;
let incomingSerial = 0;
let incomingProgress = 0;
let incomingDuration = 0;
let incomingPlaying = false;
let crossfadeTimer = 0;
let crossfadeFrame = 0;
let crossfadeActive = false;
let crossfadeMasterVolume = 1;
let crossfadeOutgoingVolume = 1;

const hooks: NativeAudioHooks = {
  onPlay: () => undefined,
  onPause: () => undefined,
  onEnded: () => undefined,
  onTimeUpdate: () => undefined,
  onError: () => undefined,
};

export function setNativeAudioHooks(next: NativeAudioHooks) {
  hooks.onPlay = next.onPlay;
  hooks.onPlaying = next.onPlaying;
  hooks.onPause = next.onPause;
  hooks.onEnded = next.onEnded;
  hooks.onTimeUpdate = next.onTimeUpdate;
  hooks.onError = next.onError;
  hooks.onStall = next.onStall;
}

function clearStallTimer() {
  if (typeof window !== "undefined" && stallTimer) {
    window.clearTimeout(stallTimer);
    stallTimer = 0;
  }
}

function destroyHls() {
  if (!hlsInstance) return;
  try {
    hlsInstance.destroy();
  } catch {
    /* ignore */
  }
  hlsInstance = null;
}

function destroyIncomingHls() {
  if (!incomingHls) return;
  try {
    incomingHls.destroy();
  } catch {
    /* ignore */
  }
  incomingHls = null;
}

function clearCrossfadeTimers() {
  if (typeof window === "undefined") return;
  if (crossfadeTimer) {
    window.clearInterval(crossfadeTimer);
    crossfadeTimer = 0;
  }
  if (crossfadeFrame) {
    window.cancelAnimationFrame(crossfadeFrame);
    crossfadeFrame = 0;
  }
}

/** Removes the secondary crossfade element and releases its network resources. */
export function disposeIncomingAudio() {
  incomingSerial += 1;
  clearCrossfadeTimers();
  crossfadeActive = false;
  incomingPlaying = false;
  incomingProgress = 0;
  incomingDuration = 0;
  incomingUrl = null;
  incomingKind = null;
  destroyIncomingHls();
  if (incomingEl) {
    try {
      incomingEl.pause();
      incomingEl.removeAttribute("src");
      incomingEl.load();
    } catch {
      /* ignore */
    }
  }
}

/** True while a crossfade/automix overlap is in progress. */
export function isCrossfadeActive(): boolean {
  return crossfadeActive;
}

function getPrimeWavUrl(): string {
  if (primeUrl) return primeUrl;
  const bytes = buildSilentWavBytes(0.2);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const blob = new Blob([buffer], { type: "audio/wav" });
  primeUrl = URL.createObjectURL(blob);
  return primeUrl;
}

const boundPrimaryEls = new WeakSet<HTMLAudioElement>();

function bindPrimaryListeners(el: HTMLAudioElement) {
  if (boundPrimaryEls.has(el)) return;
  boundPrimaryEls.add(el);

  el.addEventListener("play", () => {
    if (audioEl !== el) return;
    audioUnlocked = true;
    clearStallTimer();
    if (isPriming) return;
    hooks.onPlay();
  });
  el.addEventListener("playing", () => {
    if (audioEl !== el) return;
    clearStallTimer();
    if (isPriming) return;
    hooks.onPlaying?.();
  });
  el.addEventListener("pause", () => {
    if (audioEl !== el) return;
    clearStallTimer();
    if (isPriming || isSwitchingSource) return;
    if (!el.ended) hooks.onPause();
  });
  el.addEventListener("ended", () => {
    if (audioEl !== el) return;
    clearStallTimer();
    if (isPriming) return;
    hooks.onEnded();
  });
  el.addEventListener("seeked", () => {
    if (audioEl !== el) return;
    if (isPriming || pendingStartSeek === null) return;
    if (Math.abs((el.currentTime || 0) - pendingStartSeek) <= 1.5) {
      pendingStartSeek = null;
    }
  });
  el.addEventListener("timeupdate", () => {
    if (audioEl !== el) return;
    clearStallTimer();
    if (isPriming) return;
    if (pendingStartSeek !== null) {
      const target = pendingStartSeek;
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      const clamped = dur > 1 ? Math.min(target, Math.max(0, dur - 0.5)) : target;
      if (Math.abs((el.currentTime || 0) - clamped) > 0.75 && el.readyState >= 1) {
        try {
          el.currentTime = clamped;
          return;
        } catch {
          /* wait until seekable */
        }
      } else {
        pendingStartSeek = null;
      }
    }
    hooks.onTimeUpdate(el.currentTime || 0, Number.isFinite(el.duration) ? el.duration : 0);
  });
  el.addEventListener("loadedmetadata", () => {
    if (audioEl !== el) return;
    if (isPriming) return;
    if (pendingStartSeek !== null) {
      const target = pendingStartSeek;
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      const clamped = dur > 1 ? Math.min(target, Math.max(0, dur - 0.5)) : target;
      try {
        el.currentTime = clamped;
        pendingStartSeek = null;
        hooks.onTimeUpdate(clamped, dur);
        return;
      } catch {
        /* fallback to timeupdate/canplay */
      }
    }
    hooks.onTimeUpdate(el.currentTime || 0, Number.isFinite(el.duration) ? el.duration : 0);
  });
  const scheduleStallKick = () => {
    if (audioEl !== el) return;
    if (isPriming || typeof window === "undefined") return;
    clearStallTimer();
    stallTimer = window.setTimeout(() => {
      if (audioEl !== el || isPriming) return;
      if (hlsInstance) {
        try {
          hlsInstance.startLoad();
        } catch {
          /* ignore */
        }
      }
      hooks.onStall?.();
    }, 2800);
  };
  el.addEventListener("stalled", scheduleStallKick);
  el.addEventListener("waiting", scheduleStallKick);
  el.addEventListener("error", () => {
    if (audioEl !== el) return;
    clearStallTimer();
    isSwitchingSource = false;
    if (isPriming) return;
    hooks.onError("No se pudo reproducir esta pista de audio.");
  });
}

export function ensureNativeAudio(): HTMLAudioElement {
  ensureAudioCdnPreconnect();
  if (audioEl) return audioEl;
  const el = document.createElement("audio");
  el.id = "bymonta-native-audio";
  el.preload = "auto";
  el.setAttribute("playsinline", "true");
  el.setAttribute("webkit-playsinline", "true");
  el.style.display = "none";
  document.body.appendChild(el);
  audioEl = el;
  bindPrimaryListeners(el);
  return el;
}

/**
 * Creates the secondary audio element used for crossfade / Automix.
 * It is completely separate from the main element so the current track can
 * keep playing while the next one is buffered and started.
 */
function ensureIncomingAudio(): HTMLAudioElement {
  if (incomingEl) return incomingEl;
  const el = document.createElement("audio");
  el.id = "bymonta-crossfade-audio";
  el.preload = "auto";
  el.setAttribute("playsinline", "true");
  el.setAttribute("webkit-playsinline", "true");
  el.style.display = "none";
  document.body.appendChild(el);

  el.addEventListener("timeupdate", () => {
    if (!crossfadeActive) return;
    incomingProgress = el.currentTime || 0;
    incomingDuration = Number.isFinite(el.duration) ? el.duration : 0;
  });
  el.addEventListener("ended", () => {
    // The outgoing track already ended; let the orchestrator advance normally.
    incomingPlaying = false;
  });
  el.addEventListener("error", () => {
    incomingPlaying = false;
  });

  incomingEl = el;
  return el;
}

/**
 * Unlocks the single HTMLAudioElement synchronously inside a user tap gesture on iOS
 * before any async fetch runs, without triggering player state transitions.
 */
export function primeNativeAudio() {
  if (typeof document === "undefined" || audioUnlocked) return;
  try {
    const el = ensureNativeAudio();
    if (!el.paused) {
      audioUnlocked = true;
      return;
    }
    destroyHls();
    isPriming = true;
    loadedUrl = null;
    loadedKind = null;
    el.src = getPrimeWavUrl();
    void el.play().then(
      () => {
        audioUnlocked = true;
      },
      () => undefined,
    );
  } catch {
    /* ignore */
  }
}

function ensureKeepaliveAudio(): HTMLAudioElement {
  if (keepaliveEl) return keepaliveEl;
  const el = document.createElement("audio");
  el.id = "bymonta-bg-keepalive";
  el.loop = true;
  el.preload = "auto";
  el.volume = 0.01;
  el.muted = false;
  el.setAttribute("playsinline", "true");
  el.setAttribute("webkit-playsinline", "true");
  el.style.display = "none";
  if (!keepaliveUrl) {
    const bytes = buildSilentWavBytes(1);
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const blob = new Blob([buffer], { type: "audio/wav" });
    keepaliveUrl = URL.createObjectURL(blob);
  }
  el.src = keepaliveUrl;
  document.body.appendChild(el);
  keepaliveEl = el;
  return el;
}

export function startBgKeepalive() {
  if (typeof document === "undefined") return;
  try {
    const el = ensureKeepaliveAudio();
    if (el.paused) {
      void el.play().catch(() => undefined);
    }
  } catch {
    /* ignore */
  }
}

export function stopBgKeepalive() {
  if (!keepaliveEl) return;
  try {
    if (!keepaliveEl.paused) keepaliveEl.pause();
  } catch {
    /* ignore */
  }
}

function isHlsStream(url: string, kind?: ResolvedStreamKind | null): boolean {
  if (kind === "hls") return true;
  return /\.m3u8(\?|$)/i.test(url);
}

export async function loadAndPlayNativeAudio(
  url: string,
  kind: ResolvedStreamKind = "stream",
  startAtSeconds = 0,
) {
  const el = ensureNativeAudio();
  isPriming = false;
  loadSerial += 1;
  const serial = loadSerial;
  el.defaultPlaybackRate = 1;
  el.playbackRate = 1;
  pendingStartSeek = startAtSeconds > 0.5 ? startAtSeconds : null;

  if (loadedUrl === url && loadedKind === kind && el.readyState >= 2) {
    isSwitchingSource = false;
    if (pendingStartSeek !== null) {
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      const clamped = dur > 1 ? Math.min(pendingStartSeek, Math.max(0, dur - 0.5)) : pendingStartSeek;
      try {
        el.currentTime = clamped;
      } catch {
        /* ignore */
      }
      pendingStartSeek = null;
    }
    await el.play();
    return;
  }

  // Dual-element ping-pong swap: promote already-buffered preloadEl for 0ms start
  const isIOSDevice = typeof navigator !== "undefined" && /iP(hone|ad|od)/i.test(navigator.userAgent);
  if (
    !dspAttached &&
    !isIOSDevice &&
    !(typeof document !== "undefined" && document.hidden) &&
    !isHlsStream(url, kind) &&
    preloadEl &&
    preloadedUrl === url &&
    preloadEl.readyState >= 2
  ) {
    const oldEl = el;
    const nextEl = preloadEl;
    const savedVol = oldEl.volume;
    const savedMuted = oldEl.muted;
    const savedRate = oldEl.playbackRate || 1;
    destroyHls();
    isSwitchingSource = true;
    nextEl.muted = savedMuted;
    nextEl.volume = savedVol;
    nextEl.defaultPlaybackRate = savedRate;
    nextEl.playbackRate = savedRate;
    if (pendingStartSeek !== null) {
      const dur = Number.isFinite(nextEl.duration) && nextEl.duration > 0 ? nextEl.duration : 0;
      const clamped = dur > 1 ? Math.min(pendingStartSeek, Math.max(0, dur - 0.5)) : pendingStartSeek;
      try {
        nextEl.currentTime = clamped;
      } catch {
        /* wait for seekable */
      }
      pendingStartSeek = null;
    }
    audioEl = nextEl;
    nextEl.id = "bymonta-native-audio";
    bindPrimaryListeners(nextEl);
    oldEl.id = "bymonta-preload-audio";
    preloadEl = oldEl;
    preloadedUrl = null;
    loadedUrl = url;
    loadedKind = kind;
    isSwitchingSource = false;
    const playPromise = nextEl.play();
    try {
      oldEl.pause();
      oldEl.muted = true;
      oldEl.removeAttribute("src");
      oldEl.load();
    } catch {
      /* ignore */
    }
    await playPromise;
    audioUnlocked = true;
    return;
  }

  const hadHls = Boolean(hlsInstance);
  isSwitchingSource = true;
  try {
    destroyHls();
    loadedUrl = url;
    loadedKind = kind;

    const hlsNeeded = isHlsStream(url, kind);
    const useNativeHls =
      hlsNeeded &&
      shouldUseNativeHls({
        userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
        maxTouchPoints: typeof navigator !== "undefined" ? navigator.maxTouchPoints : 0,
        canPlayNativeHls: el.canPlayType("application/vnd.apple.mpegurl") !== "",
        hlsJsSupported: Hls.isSupported(),
      });

    if (hlsNeeded && !useNativeHls && Hls.isSupported()) {
      el.removeAttribute("src");
      const hls = new Hls({
        enableWorker: false,
        lowLatencyMode: false,
        startLevel: -1,
        ...(pendingStartSeek !== null ? { startPosition: pendingStartSeek } : {}),
      });
      hlsInstance = hls;
      let recoveredNetwork = false;
      let recoveredMedia = false;

      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const manifestTimer =
          typeof window !== "undefined"
            ? window.setTimeout(() => {
                if (settled) return;
                settled = true;
                cleanup();
                reject(new Error("Tiempo de espera agotado al cargar el stream de audio."));
              }, 12000)
            : 0;
        const cleanup = () => {
          if (manifestTimer && typeof window !== "undefined") window.clearTimeout(manifestTimer);
          hls.off(Hls.Events.MANIFEST_PARSED, onManifest);
          hls.off(Hls.Events.ERROR, onErr);
        };
        const onManifest = () => {
          if (settled || serial !== loadSerial) {
            cleanup();
            resolve();
            return;
          }
          settled = true;
          cleanup();
          // Attach runtime fatal recovery after playback starts
          hls.on(Hls.Events.ERROR, (_evt, data) => {
            if (!data?.fatal || hlsInstance !== hls) return;
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !recoveredNetwork) {
              recoveredNetwork = true;
              try {
                hls.startLoad();
                return;
              } catch {
                /* fall through */
              }
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredMedia) {
              recoveredMedia = true;
              try {
                hls.recoverMediaError();
                return;
              } catch {
                /* fall through */
              }
            }
          });
          isSwitchingSource = false;
          el.play()
            .then(() => {
              audioUnlocked = true;
              resolve();
            })
            .catch(reject);
        };
        const onErr = (_evt: unknown, data: { fatal?: boolean }) => {
          if (!data?.fatal || settled) return;
          settled = true;
          cleanup();
          reject(new Error("No se pudo cargar el stream de audio."));
        };
        hls.on(Hls.Events.MANIFEST_PARSED, onManifest);
        hls.on(Hls.Events.ERROR, onErr);
        hls.loadSource(url);
        hls.attachMedia(el);
      });
      return;
    }

    // Only enable crossOrigin="anonymous" for verified CORS-open or local/blob URLs (never 302 SoundCloud redirects)
    const allowCors = !url.includes("sc=") && canAttachWebAudioForUrl(url);
    if (!dspAttached) {
      if (allowCors) el.crossOrigin = "anonymous";
      else el.removeAttribute("crossorigin");
    }

    // Assign src without unnecessary el.load() when already unlocked so iOS/Android
    // keep the active background OS audio session across track transitions,
    // except when clearing a prior MediaSource/HLS attachment.
    el.src = url;
    if (!audioUnlocked || hadHls) {
      el.load();
    }
    isSwitchingSource = false;
    try {
      await el.play();
    } catch (err) {
      if (serial !== loadSerial) return;
      // Retry once after media buffers enough to play (common on mobile lock screen transitions)
      if (el.readyState < 2) {
        await new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            el.removeEventListener("canplay", finish);
            el.removeEventListener("loadeddata", finish);
            window.clearTimeout(t);
            resolve();
          };
          const t = window.setTimeout(finish, 4500);
          el.addEventListener("canplay", finish, { once: true });
          el.addEventListener("loadeddata", finish, { once: true });
        });
      }
      if (serial !== loadSerial) return;
      await el.play().catch(() => {
        throw err;
      });
    }
    audioUnlocked = true;
  } finally {
    if (serial === loadSerial) {
      isSwitchingSource = false;
    }
  }
}

export function tryAttachAudioDspIfSafe(url?: string): boolean {
  if (!audioEl) return false;
  if (dspAttached) return true;
  const activeSrc = url ?? loadedUrl ?? "";
  if (!activeSrc || activeSrc.includes("sc=") || !canAttachWebAudioForUrl(activeSrc)) {
    return false;
  }
  dspAttached = audioDsp.attach(audioEl);
  return dspAttached;
}

let preloadEl: HTMLAudioElement | null = null;
let preloadedUrl: string | null = null;
let preconnectAdded = false;

export function ensureAudioCdnPreconnect() {
  if (preconnectAdded || typeof document === "undefined") return;
  preconnectAdded = true;
  for (const href of ["https://aac.saavncdn.com", "https://www.jiosaavn.com", "https://saavn.sumit.co"]) {
    try {
      const link = document.createElement("link");
      link.rel = "preconnect";
      link.href = href;
      link.crossOrigin = "anonymous";
      document.head.appendChild(link);
    } catch {
      /* ignore */
    }
  }
}

/**
 * Warms the browser HTTP cache and decoder with the opening bytes of the next
 * direct MP4/MP3 track without disturbing the active background audio element.
 */
export function preloadNativeAudioStream(url: string, kind: ResolvedStreamKind = "stream") {
  if (typeof document === "undefined" || !url || isHlsStream(url, kind)) return;
  if (url === loadedUrl || url === preloadedUrl) return;
  ensureAudioCdnPreconnect();
  try {
    if (!preloadEl) {
      preloadEl = document.createElement("audio");
      preloadEl.id = "bymonta-preload-audio";
      preloadEl.preload = "auto";
      preloadEl.muted = true;
      preloadEl.setAttribute("playsinline", "true");
      preloadEl.setAttribute("webkit-playsinline", "true");
      preloadEl.style.display = "none";
      document.body.appendChild(preloadEl);
    }
    const allowCors = !url.includes("sc=") && canAttachWebAudioForUrl(url);
    if (allowCors) preloadEl.crossOrigin = "anonymous";
    else preloadEl.removeAttribute("crossorigin");
    preloadedUrl = url;
    preloadEl.muted = true;
    preloadEl.src = url;
    preloadEl.load();
  } catch {
    /* ignore preload failures */
  }
}

/**
 * Pre-buffers the next track into the secondary element without playing it.
 * Called well before the end of the current track so the transition is smooth
 * even on slow mobile networks.
 */
export async function prepareCrossfadeTrack(
  url: string,
  kind: ResolvedStreamKind = "stream",
  startAtSeconds = 0,
): Promise<boolean> {
  if (typeof document === "undefined" || !url) return false;
  try {
    const el = ensureIncomingAudio();
    incomingSerial += 1;
    const serial = incomingSerial;
    destroyIncomingHls();
    incomingUrl = url;
    incomingKind = kind;
    incomingProgress = startAtSeconds;
    incomingDuration = 0;
    incomingPlaying = false;

    const hlsNeeded = isHlsStream(url, kind);
    if (hlsNeeded && Hls.isSupported()) {
      el.removeAttribute("src");
      const hls = new Hls({
        enableWorker: false,
        lowLatencyMode: false,
        startLevel: -1,
        ...(startAtSeconds > 0.5 ? { startPosition: startAtSeconds } : {}),
      });
      incomingHls = hls;
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          hls.off(Hls.Events.MANIFEST_PARSED, onManifest);
          hls.off(Hls.Events.ERROR, onErr);
          reject(new Error("crossfade-timeout"));
        }, 12000);
        const cleanup = () => {
          window.clearTimeout(timer);
          hls.off(Hls.Events.MANIFEST_PARSED, onManifest);
          hls.off(Hls.Events.ERROR, onErr);
        };
        const onManifest = () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve();
        };
        const onErr = (_evt: unknown, data: { fatal?: boolean }) => {
          if (!data?.fatal || settled) return;
          settled = true;
          cleanup();
          reject(new Error("crossfade-load-failed"));
        };
        hls.on(Hls.Events.MANIFEST_PARSED, onManifest);
        hls.on(Hls.Events.ERROR, onErr);
        hls.loadSource(url);
        hls.attachMedia(el);
      });
      if (serial !== incomingSerial) return false;
      el.currentTime = startAtSeconds > 0.5 ? startAtSeconds : 0;
      return true;
    }

    el.src = url;
    el.load();
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        el.removeEventListener("canplay", finish);
        el.removeEventListener("loadeddata", finish);
        el.removeEventListener("error", onErr);
        window.clearTimeout(timer);
        resolve();
      };
      const onErr = () => finish();
      const timer = window.setTimeout(finish, 10000);
      el.addEventListener("canplay", finish, { once: true });
      el.addEventListener("loadeddata", finish, { once: true });
      el.addEventListener("error", onErr, { once: true });
    });
    if (serial !== incomingSerial) return false;
    if (startAtSeconds > 0.5) {
      try {
        el.currentTime = startAtSeconds;
      } catch {
        /* ignore */
      }
    }
    return true;
  } catch {
    disposeIncomingAudio();
    return false;
  }
}

/**
 * Starts the pre-buffered incoming track and cross-fades it over the outgoing
 * one. `onSwap` is invoked right when the incoming track becomes the visible
 * logical track, so the orchestrator can update the Media Session metadata.
 */
export async function startCrossfade(
  durationSec: number,
  masterVolume: number,
  onSwap: () => void,
): Promise<boolean> {
  if (typeof window === "undefined" || !incomingEl || !incomingUrl) return false;
  if (typeof document !== "undefined" && document.hidden) return false;
  const el = incomingEl;
  const seconds = Math.max(0.5, Math.min(20, durationSec));
  crossfadeMasterVolume = Math.max(0, Math.min(1, masterVolume));
  crossfadeOutgoingVolume = audioEl?.volume ?? 1;

  try {
    await el.play();
  } catch {
    disposeIncomingAudio();
    return false;
  }
  incomingPlaying = true;
  crossfadeActive = true;
  onSwap();

  const startedAt = Date.now();
  el.volume = 0;

  const stepFade = () => {
    if (!crossfadeActive) return;
    const progress = Math.min(1, (Date.now() - startedAt) / (seconds * 1000));
    const incomingGain = Math.sin((progress * Math.PI) / 2);
    const outgoingGain = Math.cos((progress * Math.PI) / 2);
    el.volume = crossfadeMasterVolume * incomingGain;
    if (audioEl) audioEl.volume = crossfadeOutgoingVolume * outgoingGain;
    if (progress >= 1) {
      clearCrossfadeTimers();
      crossfadeActive = false;
      if (audioEl) {
        audioEl.pause();
        audioEl.volume = crossfadeMasterVolume;
      }
      el.volume = crossfadeMasterVolume;
      incomingPlaying = true;
    }
  };
  crossfadeTimer = window.setInterval(stepFade, 80);
  stepFade();
  return true;
}

/**
 * Promotes the already-playing incoming element to be the main audio element.
 * Used when a crossfade finished: the secondary element becomes primary so
 * playback continues without an extra network request.
 */
export function promoteIncomingAudio(): boolean {
  if (!incomingEl) return false;
  const el = incomingEl;
  const url = incomingUrl;
  const kind = incomingKind;
  const progress = incomingProgress;
  const duration = incomingDuration;

  clearCrossfadeTimers();
  crossfadeActive = false;
  destroyIncomingHls();
  destroyHls();

  if (audioEl) {
    try {
      audioEl.pause();
      audioEl.removeAttribute("src");
      audioEl.load?.();
      audioEl.remove();
    } catch {
      /* ignore */
    }
  }
  audioEl = el;
  el.id = "bymonta-native-audio";
  bindPrimaryListeners(el);
  incomingEl = null;
  incomingUrl = null;
  incomingKind = null;
  incomingHls = null;
  incomingSerial += 1;
  incomingPlaying = false;

  loadedUrl = url;
  loadedKind = kind;
  pendingStartSeek = null;
  el.volume = crossfadeMasterVolume;
  try {
    el.defaultPlaybackRate = 1;
    el.playbackRate = 1;
  } catch {
    /* ignore */
  }
  void progress;
  void duration;
  return true;
}

/** Reads the progress of the incoming (crossfade) element when relevant. */
export function readIncomingAudioTimes() {
  return { progress: incomingProgress, duration: incomingDuration };
}

/** Pauses both elements (used by the user pause action). */
export function pauseIncomingAudio() {
  incomingPlaying = false;
  if (!incomingEl) return;
  try {
    incomingEl.pause();
  } catch {
    /* ignore */
  }
}

/** Resumes both elements after a user pause during a crossfade. */
export async function resumeIncomingAudio() {
  if (!incomingEl || !incomingPlaying) return;
  try {
    await incomingEl.play();
  } catch {
    /* ignore */
  }
}

export async function playNativeAudio() {
  isPriming = false;
  isSwitchingSource = false;
  const el = ensureNativeAudio();
  if (hlsInstance) {
    try {
      hlsInstance.startLoad();
    } catch {
      /* ignore */
    }
  }
  await el.play();
  audioUnlocked = true;
  await resumeIncomingAudio();
}

export function pauseNativeAudio() {
  isPriming = false;
  pauseIncomingAudio();
  if (!audioEl) return;
  audioEl.pause();
}

export function pauseNativeAudioWithFade(fadeEnabled: boolean, targetVolume: number, useLogCurve: boolean): Promise<void> {
  isPriming = false;
  if (!audioEl) {
    pauseIncomingAudio();
    return Promise.resolve();
  }
  if (fadeTimer && typeof window !== "undefined") {
    window.clearInterval(fadeTimer);
    fadeTimer = 0;
  }
  if (!fadeEnabled || typeof window === "undefined" || audioEl.paused) {
    audioEl.pause();
    pauseIncomingAudio();
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const startVol = audioEl?.volume ?? 0;
    const incomingStartVol = incomingEl?.volume ?? 0;
    const steps = 8;
    let step = 0;
    fadeTimer = window.setInterval(() => {
      step += 1;
      if (!audioEl) {
        window.clearInterval(fadeTimer);
        fadeTimer = 0;
        resolve();
        return;
      }
      const ratio = Math.max(0, 1 - step / steps);
      audioEl.volume = startVol * ratio;
      if (incomingEl) incomingEl.volume = incomingStartVol * ratio;
      if (step >= steps) {
        window.clearInterval(fadeTimer);
        fadeTimer = 0;
        audioEl.pause();
        audioEl.volume = applyLogVolumeCurve(targetVolume, useLogCurve);
        pauseIncomingAudio();
        resolve();
      }
    }, 22);
  });
}

export function stopNativeAudio() {
  isPriming = false;
  pendingStartSeek = null;
  destroyHls();
  loadedUrl = null;
  loadedKind = null;
  disposeIncomingAudio();
  if (!audioEl) return;
  audioEl.pause();
}

export function seekNativeAudio(seconds: number) {
  pendingStartSeek = null;
  if (crossfadeActive && incomingEl && incomingPlaying) {
    try {
      incomingEl.currentTime = Math.max(0, seconds);
      incomingProgress = incomingEl.currentTime || 0;
    } catch {
      /* ignore */
    }
    return;
  }
  if (!audioEl) return;
  try {
    audioEl.currentTime = Math.max(0, seconds);
  } catch {
    /* ignore */
  }
}

export function setNativeAudioVolume(volume: number, useLogCurve = false) {
  const normalized = applyLogVolumeCurve(volume, useLogCurve);
  crossfadeMasterVolume = normalized;
  if (audioEl) {
    audioEl.volume = crossfadeActive ? crossfadeOutgoingVolume : normalized;
    audioEl.muted = normalized <= 0;
  }
  if (incomingEl) {
    incomingEl.volume = normalized;
    incomingEl.muted = normalized <= 0;
  }
}

export function setNativeAudioPace(speed: number, keepPitch: boolean, transposeSemitones = 0) {
  const pitchFactor = Math.pow(2, Math.max(-12, Math.min(12, transposeSemitones)) / 12);
  const rawRate = keepPitch ? speed : speed * pitchFactor;
  const clamped = Math.max(0.5, Math.min(2.0, rawRate));
  const normalized = Math.abs(clamped - 1) < 0.001 ? 1 : clamped;
  const preserve = normalized === 1 ? true : keepPitch;
  for (const el of [audioEl, incomingEl]) {
    if (!el) continue;
    el.defaultPlaybackRate = normalized;
    el.playbackRate = normalized;
    const anyEl = el as HTMLAudioElement & {
      preservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
      mozPreservesPitch?: boolean;
    };
    if ("preservesPitch" in anyEl) anyEl.preservesPitch = preserve;
    if ("webkitPreservesPitch" in anyEl) anyEl.webkitPreservesPitch = preserve;
    if ("mozPreservesPitch" in anyEl) anyEl.mozPreservesPitch = preserve;
  }
}

export async function setNativeAudioOutputDevice(deviceId: string) {
  if (!audioEl) return;
  const anyEl = audioEl as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
  if (typeof anyEl.setSinkId === "function") {
    try {
      await anyEl.setSinkId(deviceId || "");
    } catch {
      /* browser rejected sinkId */
    }
  }
}

export function isNativeAudioPaused(): boolean {
  if (!audioEl || isPriming) return true;
  return audioEl.paused;
}

export function readNativeAudioTimes() {
  if (!audioEl || isPriming) return { progress: 0, duration: 0 };
  if (crossfadeActive && incomingEl && incomingPlaying) {
    return {
      progress: incomingEl.currentTime || incomingProgress || 0,
      duration: Number.isFinite(incomingEl.duration) ? incomingEl.duration : incomingDuration,
    };
  }
  const current = audioEl.currentTime || 0;
  return {
    progress: pendingStartSeek !== null && current < 0.5 ? pendingStartSeek : current,
    duration: Number.isFinite(audioEl.duration) ? audioEl.duration : 0,
  };
}

