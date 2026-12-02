import Hls from "hls.js";
import type { ResolvedStreamKind } from "./api";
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
let loadSerial = 0;
let stallTimer = 0;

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

function getPrimeWavUrl(): string {
  if (primeUrl) return primeUrl;
  const bytes = buildSilentWavBytes(0.2);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const blob = new Blob([buffer], { type: "audio/wav" });
  primeUrl = URL.createObjectURL(blob);
  return primeUrl;
}

export function ensureNativeAudio(): HTMLAudioElement {
  if (audioEl) return audioEl;
  const el = document.createElement("audio");
  el.id = "bymonta-native-audio";
  el.preload = "auto";
  el.setAttribute("playsinline", "true");
  el.setAttribute("webkit-playsinline", "true");
  el.style.display = "none";
  document.body.appendChild(el);

  el.addEventListener("play", () => {
    audioUnlocked = true;
    clearStallTimer();
    if (isPriming) return;
    hooks.onPlay();
  });
  el.addEventListener("playing", () => {
    clearStallTimer();
    if (isPriming) return;
    hooks.onPlaying?.();
  });
  el.addEventListener("pause", () => {
    clearStallTimer();
    if (isPriming || isSwitchingSource) return;
    if (!el.ended) hooks.onPause();
  });
  el.addEventListener("ended", () => {
    clearStallTimer();
    if (isPriming) return;
    hooks.onEnded();
  });
  el.addEventListener("timeupdate", () => {
    clearStallTimer();
    if (isPriming) return;
    hooks.onTimeUpdate(el.currentTime || 0, Number.isFinite(el.duration) ? el.duration : 0);
  });
  el.addEventListener("loadedmetadata", () => {
    if (isPriming) return;
    hooks.onTimeUpdate(el.currentTime || 0, Number.isFinite(el.duration) ? el.duration : 0);
  });
  const scheduleStallKick = () => {
    if (isPriming || typeof window === "undefined") return;
    clearStallTimer();
    stallTimer = window.setTimeout(() => {
      if (isPriming) return;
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
    clearStallTimer();
    isSwitchingSource = false;
    if (isPriming) return;
    hooks.onError("No se pudo reproducir esta pista de audio.");
  });

  audioEl = el;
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

export async function loadAndPlayNativeAudio(url: string, kind: ResolvedStreamKind = "stream") {
  const el = ensureNativeAudio();
  isPriming = false;
  loadSerial += 1;
  const serial = loadSerial;

  if (loadedUrl === url && loadedKind === kind && el.readyState >= 2) {
    isSwitchingSource = false;
    await el.play();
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
}

export function pauseNativeAudio() {
  isPriming = false;
  if (!audioEl) return;
  audioEl.pause();
}

export function stopNativeAudio() {
  isPriming = false;
  destroyHls();
  loadedUrl = null;
  loadedKind = null;
  if (!audioEl) return;
  audioEl.pause();
}

export function seekNativeAudio(seconds: number) {
  if (!audioEl) return;
  try {
    audioEl.currentTime = Math.max(0, seconds);
  } catch {
    /* ignore */
  }
}

export function setNativeAudioVolume(volume: number) {
  if (!audioEl) return;
  const normalized = Math.min(1, Math.max(0, volume / 100));
  audioEl.volume = normalized;
  audioEl.muted = normalized <= 0;
}

export function isNativeAudioPaused(): boolean {
  if (!audioEl || isPriming) return true;
  return audioEl.paused;
}

export function readNativeAudioTimes() {
  if (!audioEl || isPriming) return { progress: 0, duration: 0 };
  return {
    progress: audioEl.currentTime || 0,
    duration: Number.isFinite(audioEl.duration) ? audioEl.duration : 0,
  };
}
