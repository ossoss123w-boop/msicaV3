import { clampSeekPosition } from "./playback-logic";
import type { RepeatMode, Track } from "./types";

export const PLAYBACK_RESUME_STORAGE_KEY = "bymonta-last-playback-v1";
export const MAX_SAVED_QUEUE = 50;

export type PersistedPlaybackSnapshot = {
  version: 1;
  queue: Track[];
  index: number;
  progress: number;
  duration: number;
  repeat: RepeatMode;
  shuffle: boolean;
  updatedAt: number;
};

export function sanitizeSavedTrack(raw: unknown): Track | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Record<string, unknown>;
  const id = typeof candidate.id === "string" ? candidate.id.trim() : "";
  const title = typeof candidate.title === "string" ? candidate.title.trim() : "";
  const artist = typeof candidate.artist === "string" ? candidate.artist.trim() : "";
  if (!id || !title) return null;

  const duration =
    typeof candidate.duration === "number" && Number.isFinite(candidate.duration) && candidate.duration > 0
      ? candidate.duration
      : 0;
  const track: Track = {
    id,
    title,
    artist: artist || "BY MONTA",
    duration,
  };
  if (typeof candidate.artworkUrl === "string" && candidate.artworkUrl.trim()) {
    track.artworkUrl = candidate.artworkUrl.trim();
  }
  if (typeof candidate.streamUrl === "string" && candidate.streamUrl.trim()) {
    track.streamUrl = candidate.streamUrl.trim();
  }
  if (candidate.engine === "local" || candidate.engine === "youtube") {
    track.engine = candidate.engine;
  }
  return track;
}

export function buildPlaybackSnapshot(params: {
  queue: Track[];
  index: number;
  progress: number;
  duration: number;
  repeat: RepeatMode;
  shuffle: boolean;
  now?: number;
}): PersistedPlaybackSnapshot | null {
  if (!Array.isArray(params.queue) || params.queue.length === 0) return null;

  const clampedIndex = Math.min(params.queue.length - 1, Math.max(0, Math.floor(params.index)));
  let start = 0;
  let end = params.queue.length;
  if (params.queue.length > MAX_SAVED_QUEUE) {
    const half = Math.floor(MAX_SAVED_QUEUE / 2);
    start = Math.max(0, Math.min(params.queue.length - MAX_SAVED_QUEUE, clampedIndex - half));
    end = start + MAX_SAVED_QUEUE;
  }

  const slicedQueue: Track[] = [];
  let nextIndex = 0;
  for (let i = start; i < end; i += 1) {
    const clean = sanitizeSavedTrack(params.queue[i]);
    if (!clean) continue;
    if (i === clampedIndex) {
      nextIndex = slicedQueue.length;
    }
    slicedQueue.push(clean);
  }
  if (slicedQueue.length === 0) return null;

  const activeTrack = slicedQueue[nextIndex] ?? slicedQueue[0]!;
  const safeDuration =
    Number.isFinite(params.duration) && params.duration > 0
      ? Math.round(params.duration * 10) / 10
      : activeTrack.duration;
  const rawProgress = Number.isFinite(params.progress) && params.progress > 0 ? params.progress : 0;
  const boundedProgress =
    safeDuration > 0 ? Math.min(rawProgress, Math.max(0, safeDuration - 1)) : rawProgress;

  return {
    version: 1,
    queue: slicedQueue,
    index: nextIndex,
    progress: Math.round(boundedProgress * 10) / 10,
    duration: safeDuration,
    repeat: params.repeat === "all" || params.repeat === "one" ? params.repeat : "off",
    shuffle: Boolean(params.shuffle),
    updatedAt: params.now ?? Date.now(),
  };
}

export function parsePlaybackSnapshot(rawJson: string | null | undefined): PersistedPlaybackSnapshot | null {
  if (!rawJson || typeof rawJson !== "string") return null;
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || parsed.version !== 1 || !Array.isArray(parsed.queue)) {
      return null;
    }
    const cleanQueue = parsed.queue.map(sanitizeSavedTrack).filter((t): t is Track => t !== null);
    if (cleanQueue.length === 0) return null;

    const rawIndex = typeof parsed.index === "number" && Number.isFinite(parsed.index) ? parsed.index : 0;
    const safeIndex = Math.min(cleanQueue.length - 1, Math.max(0, Math.floor(rawIndex)));
    const active = cleanQueue[safeIndex]!;
    const rawDuration =
      typeof parsed.duration === "number" && Number.isFinite(parsed.duration) && parsed.duration > 0
        ? parsed.duration
        : active.duration;
    const rawProgress =
      typeof parsed.progress === "number" && Number.isFinite(parsed.progress) && parsed.progress > 0
        ? parsed.progress
        : 0;
    const safeProgress =
      rawDuration > 0 ? Math.min(rawProgress, Math.max(0, rawDuration - 1)) : rawProgress;

    return {
      version: 1,
      queue: cleanQueue,
      index: safeIndex,
      progress: Math.round(safeProgress * 10) / 10,
      duration: Math.round(rawDuration * 10) / 10,
      repeat: parsed.repeat === "all" || parsed.repeat === "one" ? parsed.repeat : "off",
      shuffle: Boolean(parsed.shuffle),
      updatedAt:
        typeof parsed.updatedAt === "number" && Number.isFinite(parsed.updatedAt) ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function resolveResumeSeekSeconds(savedProgress: number, duration: number): number {
  if (!Number.isFinite(savedProgress) || savedProgress <= 0.5) return 0;
  const cap = Number.isFinite(duration) && duration > 2 ? duration - 1 : savedProgress;
  return clampSeekPosition(savedProgress, Math.max(savedProgress, cap));
}

export function readStoredPlaybackSnapshot(): PersistedPlaybackSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    return parsePlaybackSnapshot(window.localStorage.getItem(PLAYBACK_RESUME_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeStoredPlaybackSnapshot(snapshot: PersistedPlaybackSnapshot): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PLAYBACK_RESUME_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    /* ignore quota errors */
  }
}

export function clearStoredPlaybackSnapshot(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(PLAYBACK_RESUME_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}
