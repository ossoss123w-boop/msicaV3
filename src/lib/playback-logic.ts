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
  isNativeBackground?: boolean;
  holdActive: boolean;
  recentlyHidden: boolean;
}): boolean {
  if (params.holdActive) return true;
  if (params.userPaused) return false;
  return params.isHidden || Boolean(params.isNativeBackground) || params.recentlyHidden;
}

export function shouldRunKeepaliveDuringTransition(params: {
  isIOS: boolean;
  userPaused: boolean;
  playing: boolean;
  engine: "native" | "youtube";
  phase: "resolving" | "loading" | "playing" | "stalled" | "stopped";
}): boolean {
  if (params.isIOS || params.userPaused || !params.playing) return false;
  if (params.engine === "youtube") {
    return params.phase !== "stopped";
  }
  return params.phase === "resolving" || params.phase === "loading" || params.phase === "stalled";
}

export function shouldResumeNativeTrackOnForeground(params: {
  engine: "native" | "youtube";
  playing: boolean;
  userPaused: boolean;
  loadedTrackId: string | null;
  currentTrackId: string | null;
  audioPaused: boolean;
}): "play" | "arm" | "none" {
  if (params.engine !== "native" || !params.playing || params.userPaused || !params.currentTrackId) {
    return "none";
  }
  if (params.loadedTrackId !== params.currentTrackId) {
    return "arm";
  }
  return params.audioPaused ? "play" : "none";
}

export function isIOSUserAgent(ua: string, maxTouchPoints = 0): boolean {
  const lower = ua.toLowerCase();
  if (/iphone|ipad|ipod/.test(lower)) return true;
  return /macintosh/.test(lower) && maxTouchPoints > 1;
}

export type PreferredAudioSource = "youtube" | "soundcloud";

export function normalizePreferredAudioSource(raw?: string | null): PreferredAudioSource {
  return raw === "soundcloud" ? "soundcloud" : "youtube";
}

export function detectPreferredAudioSource(params: {
  userAgent?: string;
  maxTouchPoints?: number;
  hasCapacitorNative?: boolean;
  coarsePointer?: boolean;
  viewportWidth?: number;
}): PreferredAudioSource {
  if (params.hasCapacitorNative) return "soundcloud";
  const ua = (params.userAgent ?? "").toLowerCase();
  if (/android|iphone|ipad|ipod|mobile|blackberry|iemobile|opera mini|webos/.test(ua)) {
    return "soundcloud";
  }
  if (isIOSUserAgent(ua, params.maxTouchPoints ?? 0)) {
    return "soundcloud";
  }
  if (
    params.coarsePointer &&
    typeof params.viewportWidth === "number" &&
    params.viewportWidth > 0 &&
    params.viewportWidth <= 900
  ) {
    return "soundcloud";
  }
  return "youtube";
}

export function resolveRequestPreferSource(
  explicitPrefer?: string | null,
  userAgent?: string | null,
): PreferredAudioSource {
  if (explicitPrefer === "soundcloud") return "soundcloud";
  if (explicitPrefer === "youtube") return "youtube";
  if (userAgent) {
    return detectPreferredAudioSource({ userAgent });
  }
  return "youtube";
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

const CLIENT_VARIANT_RE =
  /\b(karaoke|instrumental|cover|slowed|reverb|8d|nightcore|sped up|speed up|remix|rmx|live|edit|flip|mashup|mash|blend|bootleg|remake|intro|outro|bpm|acapella|extended|rework|8 bit|8bit|lofi|lo fi|type beat|snippet|teaser|adelanto|previo|pitched|chipmunk|bass boosted|dj mix)\b/i;

const CLIENT_TOKEN_ALIASES: Record<string, string> = {
  junior: "jr",
  benny: "beny",
};

function foldClientText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeClientWords(value: string): string[] {
  return foldClientText(value)
    .split(" ")
    .filter(Boolean)
    .map((w) => CLIENT_TOKEN_ALIASES[w] ?? w);
}

export function isStrictClientTrackMatch(target: Track, candidate: Track): boolean {
  if (!candidate.id || candidate.id === target.id) return false;
  const targetFold = foldClientText(target.title);
  const candTitleFold = foldClientText(candidate.title);
  const candArtistFold = foldClientText(candidate.artist);

  if (!CLIENT_VARIANT_RE.test(targetFold)) {
    if (CLIENT_VARIANT_RE.test(candTitleFold) || CLIENT_VARIANT_RE.test(candArtistFold)) {
      return false;
    }
  }

  if (target.duration > 0 && candidate.duration > 0) {
    const maxDiff = Math.min(30, Math.max(12, Math.round(target.duration * 0.12)));
    if (Math.abs(target.duration - candidate.duration) > maxDiff) {
      return false;
    }
  }

  const stop = new Set(["de", "del", "el", "la", "los", "las", "con", "ft", "feat", "featuring", "by", "vs", "y", "a", "en"]);
  const targetWords = tokenizeClientWords(target.title);
  const titleWords = targetWords.filter((w) => w.length >= 2 && !stop.has(w));
  const wordsToCheck = titleWords.length > 0 ? titleWords : targetWords;
  if (wordsToCheck.length === 0) return false;

  const candTitleWords = tokenizeClientWords(candidate.title);
  const candTitleSet = new Set(candTitleWords);
  if (!wordsToCheck.every((w) => candTitleSet.has(w) || (w.length >= 4 && candTitleWords.some((cw) => cw.startsWith(w) || w.startsWith(cw))))) {
    return false;
  }

  const targetArtistFold = foldClientText(target.artist);
  if (targetArtistFold && !/^(youtube|youtube music|soundcloud|audius|desconocido)$/.test(targetArtistFold)) {
    const artistWords = tokenizeClientWords(target.artist).filter((w) => w.length >= 2 && !stop.has(w));
    const combinedWords = [...candTitleWords, ...tokenizeClientWords(candidate.artist)];
    const combinedStr = combinedWords.join(" ");
    if (artistWords.length > 0 && !artistWords.some((w) => combinedStr.includes(w))) {
      return false;
    }
  }

  return true;
}

export function buildSessionArtworkImages(
  track: Track,
  origin = "",
): Array<{ src: string; sizes: string; type?: string }> {
  const toAbs = (url: string) => {
    if (/^https?:/i.test(url) || !origin) return url;
    try {
      return new URL(url, origin).href;
    } catch {
      return url;
    }
  };

  const images: Array<{ src: string; sizes: string; type?: string }> = [];
  const art = track.artworkUrl?.trim() ?? "";

  if (art && !art.startsWith("blob:") && !art.startsWith("data:")) {
    const abs = toAbs(art);
    images.push({ src: abs, sizes: "512x512" });
    images.push({ src: abs, sizes: "256x256" });
  } else if (
    track.engine !== "local" &&
    !track.id.startsWith("local:") &&
    !track.id.startsWith("audius:") &&
    !track.id.startsWith("sc:")
  ) {
    images.push({
      src: `https://i.ytimg.com/vi/${encodeURIComponent(track.id)}/hqdefault.jpg`,
      sizes: "480x360",
      type: "image/jpeg",
    });
    images.push({
      src: `https://i.ytimg.com/vi/${encodeURIComponent(track.id)}/mqdefault.jpg`,
      sizes: "320x180",
      type: "image/jpeg",
    });
  }

  images.push(
    { src: toAbs("/pwa-512x512.png?v=3"), sizes: "512x512", type: "image/png" },
    { src: toAbs("/pwa-192x192.png?v=3"), sizes: "192x192", type: "image/png" },
  );

  return images;
}



