import type { RepeatMode, Track } from "./types.ts";

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = hours > 0 ? String(minutes).padStart(2, "0") : String(minutes);
  const ss = String(secs).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function isNativeAudioTrack(track: Track | null | undefined): boolean {
  if (!track) return false;
  return track.engine === "stream" || track.engine === "local" || Boolean(track.streamUrl);
}

export function clampSeekPosition(seconds: number, duration: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  if (Number.isFinite(duration) && duration > 0) {
    return Math.min(seconds, duration);
  }
  return seconds;
}

export function computeNextIndex(
  index: number,
  queueLength: number,
  repeat: RepeatMode,
): { action: "play"; nextIndex: number } | { action: "stop" } {
  if (queueLength <= 0) return { action: "stop" };
  if (index + 1 < queueLength) {
    return { action: "play", nextIndex: index + 1 };
  }
  if (repeat === "all") {
    return { action: "play", nextIndex: 0 };
  }
  return { action: "stop" };
}

export function computePrevAction(
  progress: number,
  index: number,
  queueLength: number,
): { action: "restart" } | { action: "play"; prevIndex: number } | { action: "none" } {
  if (queueLength <= 0) return { action: "none" };
  if (progress > 3) return { action: "restart" };
  const prevIndex = index <= 0 ? queueLength - 1 : index - 1;
  return { action: "play", prevIndex };
}

export function shuffleQueuePreservingCurrent(
  queue: Track[],
  index: number,
  randomFn: () => number = Math.random,
): { queue: Track[]; index: number } {
  if (queue.length <= 1) return { queue: [...queue], index: 0 };
  const current = queue[index];
  const rest = queue.filter((_, i) => i !== index);
  for (let cursor = rest.length - 1; cursor > 0; cursor -= 1) {
    const swap = Math.floor(randomFn() * (cursor + 1));
    const left = rest[cursor];
    const right = rest[swap];
    if (left && right) {
      rest[cursor] = right;
      rest[swap] = left;
    }
  }
  return {
    queue: current ? [current, ...rest] : rest,
    index: 0,
  };
}

export function buildMediaPositionState(
  progress: number,
  duration: number,
): { duration: number; playbackRate: number; position: number } | null {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const safeProgress = Number.isFinite(progress) ? progress : 0;
  const position = Math.min(Math.max(safeProgress, 0), Math.max(duration - 0.05, 0));
  return {
    duration,
    playbackRate: 1,
    position,
  };
}

export function buildSilentWavBytes(durationSeconds = 1): Uint8Array {
  const sampleRate = 8000;
  const numSamples = Math.max(800, Math.round(sampleRate * durationSeconds));
  const dataSize = numSamples;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // RIFF header
  bytes.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  view.setUint32(4, 36 + dataSize, true);
  bytes.set([0x57, 0x41, 0x56, 0x45], 8); // "WAVE"

  // fmt chunk
  bytes.set([0x66, 0x6d, 0x74, 0x20], 12); // "fmt "
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true); // ByteRate = sampleRate * 1 * 1
  view.setUint16(32, 1, true); // BlockAlign
  view.setUint16(34, 8, true); // BitsPerSample = 8

  // data chunk
  bytes.set([0x64, 0x61, 0x74, 0x61], 36); // "data"
  view.setUint32(40, dataSize, true);
  bytes.fill(0x80, 44); // 8-bit unsigned PCM silence = 128

  return bytes;
}

export function shouldIgnoreBackgroundPause(params: {
  userPaused: boolean;
  isHidden: boolean;
  holdActive: boolean;
  recentlyHidden: boolean;
}): boolean {
  if (params.holdActive) return true;
  if (params.userPaused) return false;
  return params.isHidden || params.recentlyHidden;
}

export function isIOSUserAgent(ua: string, maxTouchPoints = 0): boolean {
  const lower = ua.toLowerCase();
  if (/iphone|ipad|ipod/.test(lower)) return true;
  return /macintosh/.test(lower) && maxTouchPoints > 1;
}

export function shouldUseNativeHls(params: {
  userAgent: string;
  maxTouchPoints?: number;
  canPlayNativeHls: boolean;
  hlsJsSupported: boolean;
}): boolean {
  if (isIOSUserAgent(params.userAgent, params.maxTouchPoints ?? 0)) {
    return true;
  }
  const lower = params.userAgent.toLowerCase();
  const isSafari = /safari/.test(lower) && !/chrome|chromium|crios|edg|android|firefox|fxios/.test(lower);
  if (isSafari && params.canPlayNativeHls) {
    return true;
  }
  if (params.hlsJsSupported) {
    return false;
  }
  return params.canPlayNativeHls;
}

export function needsNativeStreamResolution(track: Track | null | undefined): boolean {
  if (!track) return false;
  if (track.engine === "local" || track.id.startsWith("local:")) return false;
  if (track.streamUrl && track.streamUrl.startsWith("https://")) return false;
  return true;
}


