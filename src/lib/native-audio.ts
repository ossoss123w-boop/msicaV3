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
  el.addEventListener("seeked", () => {
    if (isPriming || pendingStartSeek === null) return;
    if (Math.abs((el.currentTime || 0) - pendingStartSeek) <= 1.5) {
      pendingStartSeek = null;
    }
  });
  el.addEventListener("timeupdate", () => {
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

export function pauseNativeAudioWithFade(fadeEnabled: boolean, targetVolume: number, useLogCurve: boolean): Promise<void> {
  isPriming = false;
  if (!audioEl) return Promise.resolve();
  if (fadeTimer && typeof window !== "undefined") {
    window.clearInterval(fadeTimer);
    fadeTimer = 0;
  }
  if (!fadeEnabled || typeof window === "undefined" || audioEl.paused) {
    audioEl.pause();
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const startVol = audioEl?.volume ?? 0;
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
      if (step >= steps) {
        window.clearInterval(fadeTimer);
        fadeTimer = 0;
        audioEl.pause();
        audioEl.volume = applyLogVolumeCurve(targetVolume, useLogCurve);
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
  if (!audioEl) return;
  audioEl.pause();
}

export function seekNativeAudio(seconds: number) {
  pendingStartSeek = null;
  if (!audioEl) return;
  try {
    audioEl.currentTime = Math.max(0, seconds);
  } catch {
    /* ignore */
  }
}

export function setNativeAudioVolume(volume: number, useLogCurve = false) {
  if (!audioEl) return;
  const normalized = applyLogVolumeCurve(volume, useLogCurve);
  audioEl.volume = normalized;
  audioEl.muted = normalized <= 0;
}

export function setNativeAudioPace(speed: number, keepPitch: boolean, transposeSemitones = 0) {
  if (!audioEl) return;
  const pitchFactor = Math.pow(2, Math.max(-12, Math.min(12, transposeSemitones)) / 12);
  const rawRate = keepPitch ? speed : speed * pitchFactor;
  const clamped = Math.max(0.5, Math.min(2.0, rawRate));
  const normalized = Math.abs(clamped - 1) < 0.001 ? 1 : clamped;
  audioEl.defaultPlaybackRate = normalized;
  audioEl.playbackRate = normalized;
  const preserve = normalized === 1 ? true : keepPitch;
  const anyEl = audioEl as HTMLAudioElement & {
    preservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
    mozPreservesPitch?: boolean;
  };
  if ("preservesPitch" in anyEl) anyEl.preservesPitch = preserve;
  if ("webkitPreservesPitch" in anyEl) anyEl.webkitPreservesPitch = preserve;
  if ("mozPreservesPitch" in anyEl) anyEl.mozPreservesPitch = preserve;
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
  const current = audioEl.currentTime || 0;
  return {
    progress: pendingStartSeek !== null && current < 0.5 ? pendingStartSeek : current,
    duration: Number.isFinite(audioEl.duration) ? audioEl.duration : 0,
  };
}

