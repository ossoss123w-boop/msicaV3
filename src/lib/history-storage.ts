import type { AudioEngine, Track } from "./types.ts";

export const MAX_RECENT_HISTORY = 35;
export const RECENTS_BACKUP_STORAGE_KEY = "bymonta-recents-v1";
export const CUSTOM_BG_IDB_KEY = "idb:custom-bg";
export const CUSTOM_FS_BG_IDB_KEY = "idb:custom-fs-bg";

function sanitizeArtworkUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith("data:") || trimmed.startsWith("blob:")) return undefined;
  return trimmed.slice(0, 500);
}

function inferEngine(track: Track): AudioEngine {
  if (track.engine === "local" || track.id.startsWith("local:")) return "local";
  if (track.engine === "stream" || Boolean(track.streamUrl)) return "stream";
  return "youtube";
}

export function compactHistoryTrack(track: Track): Track {
  const artworkUrl = sanitizeArtworkUrl(track.artworkUrl);
  const streamUrl =
    track.streamUrl && !track.streamUrl.startsWith("blob:") && !track.streamUrl.startsWith("data:")
      ? track.streamUrl.slice(0, 500)
      : undefined;

  return {
    id: track.id,
    title: (track.title || "Pista").slice(0, 180),
    artist: (track.artist || "BY MONTA").slice(0, 180),
    duration: Number.isFinite(track.duration) && track.duration > 0 ? Math.round(track.duration) : 0,
    engine: inferEngine(track),
    ...(track.album ? { album: track.album.slice(0, 140) } : {}),
    ...(artworkUrl ? { artworkUrl } : {}),
    ...(streamUrl ? { streamUrl } : {}),
  };
}

export function appendRecentTrackId(recents: string[], trackId: string, max = MAX_RECENT_HISTORY): string[] {
  if (!trackId) return recents.slice(0, max);
  return [trackId, ...recents.filter((id) => id !== trackId)].slice(0, max);
}

export function readRecentsBackup(
  storage: Pick<Storage, "getItem"> | null = typeof window !== "undefined" ? window.localStorage : null,
): Track[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(RECENTS_BACKUP_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const tracks: Track[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const row = item as Partial<Track>;
      if (typeof row.id !== "string" || !row.id || typeof row.title !== "string" || !row.title) continue;
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      tracks.push(
        compactHistoryTrack({
          id: row.id,
          title: row.title,
          artist: typeof row.artist === "string" ? row.artist : "BY MONTA",
          duration: typeof row.duration === "number" ? row.duration : 0,
          engine: row.engine,
          album: row.album,
          artworkUrl: row.artworkUrl,
          streamUrl: row.streamUrl,
        }),
      );
      if (tracks.length >= MAX_RECENT_HISTORY) break;
    }
    return tracks;
  } catch {
    return [];
  }
}

export function writeRecentsBackup(
  tracks: Track[],
  storage: Pick<Storage, "setItem" | "removeItem"> | null = typeof window !== "undefined" ? window.localStorage : null,
): void {
  if (!storage) return;
  try {
    if (tracks.length === 0) {
      storage.removeItem(RECENTS_BACKUP_STORAGE_KEY);
      return;
    }
    const compact: Track[] = [];
    const seen = new Set<string>();
    for (const track of tracks) {
      if (!track?.id || seen.has(track.id)) continue;
      seen.add(track.id);
      compact.push(compactHistoryTrack(track));
      if (compact.length >= MAX_RECENT_HISTORY) break;
    }
    storage.setItem(RECENTS_BACKUP_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    /* ignore storage quota failures */
  }
}

export function hydrateRecentsFromBackup(
  recents: string[],
  known: Record<string, Track>,
  backup: Track[],
): { recents: string[]; known: Record<string, Track> } {
  const nextKnown = { ...known };
  const mergedIds: string[] = [];
  const seen = new Set<string>();

  for (const id of recents) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    mergedIds.push(id);
    if (mergedIds.length >= MAX_RECENT_HISTORY) break;
  }

  for (const track of backup) {
    if (!track?.id) continue;
    if (!nextKnown[track.id]) {
      nextKnown[track.id] = track;
    }
    if (!seen.has(track.id) && mergedIds.length < MAX_RECENT_HISTORY) {
      seen.add(track.id);
      mergedIds.push(track.id);
    }
  }

  return { recents: mergedIds, known: nextKnown };
}
