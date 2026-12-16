import type { AudioEngine, Track, UserPlaylist } from "./types.ts";

// Verbatim limits synchronized with firebase-blueprint.json & firestore.rules
export const MAX_ID_LENGTH = 128;
export const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
export const MAX_DISPLAY_NAME = 80;
export const MAX_EMAIL_LENGTH = 160;
export const MAX_ACCOUNT_NAME = 40;
export const MAX_PLAYLIST_NAME = 60;
export const MAX_PLAYLIST_TRACKS = 200;
export const MAX_TRACK_TEXT = 180;
export const MAX_URL_LENGTH = 500;
export const MAX_DURATION_SEC = 36000;
export const MAX_HISTORY_ENTRIES = 35;

export type CompactCloudTrack = {
  id: string;
  title: string;
  artist: string;
  duration: number;
  engine: AudioEngine;
  artworkUrl: string;
  streamUrl: string;
};

export type CloudPlaylistDoc = {
  id: string;
  ownerId: string;
  name: string;
  pinned: boolean;
  trackIds: string[];
  tracks: CompactCloudTrack[];
};

export type CloudHistoryDoc = {
  docId: string;
  ownerId: string;
  trackId: string;
  title: string;
  artist: string;
  duration: number;
  engine: AudioEngine;
  artworkUrl: string;
  streamUrl: string;
  playedAtMs: number;
};

export function toSafeDocId(raw: string, prefix = "doc"): string {
  const cleaned = raw
    .trim()
    .replace(/:/g, "__")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, MAX_ID_LENGTH);
  if (SAFE_ID_PATTERN.test(cleaned)) return cleaned;
  return `${prefix}_${Date.now().toString(36)}`.slice(0, MAX_ID_LENGTH);
}

function safeRemoteUrl(url: string | undefined): string {
  if (!url) return "";
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith("blob:") || trimmed.startsWith("data:")) return "";
  return trimmed.slice(0, MAX_URL_LENGTH);
}

function normalizeEngine(track: Track): AudioEngine {
  if (track.engine === "local" || track.id.startsWith("local:")) return "local";
  if (track.engine === "stream" || Boolean(track.streamUrl)) return "stream";
  return "youtube";
}

export function compactTrackForCloud(track: Track): CompactCloudTrack | null {
  const id = (track.id ?? "").trim().slice(0, MAX_ID_LENGTH);
  const title = (track.title ?? "").trim().slice(0, MAX_TRACK_TEXT);
  if (!id || !title) return null;
  const artist = ((track.artist ?? "").trim() || "BY MONTA").slice(0, MAX_TRACK_TEXT);
  const rawDuration = Number.isFinite(track.duration) && track.duration >= 0 ? Math.round(track.duration) : 0;
  const duration = Math.min(MAX_DURATION_SEC, Math.max(0, rawDuration));

  return {
    id,
    title,
    artist,
    duration,
    engine: normalizeEngine(track),
    artworkUrl: safeRemoteUrl(track.artworkUrl),
    streamUrl: safeRemoteUrl(track.streamUrl),
  };
}

export function cloudTrackToTrack(t: CompactCloudTrack): Track {
  return {
    id: t.id,
    title: t.title,
    artist: t.artist,
    duration: t.duration,
    engine: t.engine,
    ...(t.artworkUrl ? { artworkUrl: t.artworkUrl } : {}),
    ...(t.streamUrl ? { streamUrl: t.streamUrl } : {}),
  };
}

export function buildUserProfilePayload(params: {
  uid: string;
  displayName?: string | null;
  email?: string | null;
  photoURL?: string | null;
  accountName?: string | null;
}) {
  const uid = toSafeDocId(params.uid, "u");
  const displayName = (params.displayName ?? "").trim().slice(0, MAX_DISPLAY_NAME);
  const email = (params.email ?? "").trim().slice(0, MAX_EMAIL_LENGTH);
  const photoURL = safeRemoteUrl(params.photoURL ?? undefined);
  const fallbackName = displayName || "BY MONTA";
  const accountName = ((params.accountName ?? "").trim() || fallbackName).slice(0, MAX_ACCOUNT_NAME);
  return {
    uid,
    displayName,
    email,
    photoURL,
    accountName,
  };
}

export function buildCloudPlaylistPayload(params: {
  ownerId: string;
  playlist: UserPlaylist;
  pinned: boolean;
  known: Record<string, Track>;
}): CloudPlaylistDoc {
  const ownerId = toSafeDocId(params.ownerId, "u");
  const id = toSafeDocId(params.playlist.id, "p");
  const name = (params.playlist.name.trim() || "Mi lista").slice(0, MAX_PLAYLIST_NAME);
  const compactTracks: CompactCloudTrack[] = [];
  const seen = new Set<string>();

  for (const rawTrackId of params.playlist.trackIds) {
    if (compactTracks.length >= MAX_PLAYLIST_TRACKS) break;
    const tid = rawTrackId.trim().slice(0, MAX_ID_LENGTH);
    if (!tid || seen.has(tid)) continue;
    const sourceTrack: Track = params.known[tid] ?? {
      id: tid,
      title: "Pista guardada",
      artist: "BY MONTA",
      duration: 0,
      engine: tid.startsWith("local:") ? "local" : tid.startsWith("sc:") || tid.startsWith("audius:") ? "stream" : "youtube",
    };
    const compact = compactTrackForCloud(sourceTrack);
    if (!compact) continue;
    seen.add(compact.id);
    compactTracks.push(compact);
  }

  return {
    id,
    ownerId,
    name,
    pinned: Boolean(params.pinned),
    trackIds: compactTracks.map((t) => t.id),
    tracks: compactTracks,
  };
}

export function buildCloudHistoryPayload(params: {
  ownerId: string;
  track: Track;
  playedAtMs?: number;
}): CloudHistoryDoc | null {
  const compact = compactTrackForCloud(params.track);
  if (!compact) return null;
  const ownerId = toSafeDocId(params.ownerId, "u");
  const playedAtMs =
    typeof params.playedAtMs === "number" && Number.isFinite(params.playedAtMs) && params.playedAtMs > 0
      ? Math.round(params.playedAtMs)
      : Date.now();

  return {
    docId: toSafeDocId(compact.id, "trk"),
    ownerId,
    trackId: compact.id,
    title: compact.title,
    artist: compact.artist,
    duration: compact.duration,
    engine: compact.engine,
    artworkUrl: compact.artworkUrl,
    streamUrl: compact.streamUrl,
    playedAtMs,
  };
}

export function mergePlaylistsLocalAndCloud(params: {
  localPlaylists: UserPlaylist[];
  localPinnedIds: string[];
  cloudPlaylists: CloudPlaylistDoc[];
  localKnown: Record<string, Track>;
}): {
  playlists: UserPlaylist[];
  pinnedIds: string[];
  knownTracks: Track[];
  localOnlyToPush: UserPlaylist[];
} {
  const cloudById = new Map<string, CloudPlaylistDoc>();
  for (const cp of params.cloudPlaylists) {
    if (cp?.id) cloudById.set(cp.id, cp);
  }

  const localById = new Map<string, UserPlaylist>();
  for (const lp of params.localPlaylists) {
    if (lp?.id) localById.set(lp.id, lp);
  }

  const mergedById = new Map<string, UserPlaylist>();
  const pinnedSet = new Set<string>(params.localPinnedIds);
  const knownTracks: Track[] = [];
  const localOnlyToPush: UserPlaylist[] = [];

  for (const cp of params.cloudPlaylists) {
    const localMatch = localById.get(cp.id);
    for (const ct of cp.tracks) {
      knownTracks.push(cloudTrackToTrack(ct));
    }
    // Union track IDs when the same playlist exists on both sides without losing tracks
    const trackIds = localMatch
      ? Array.from(new Set([...cp.trackIds, ...localMatch.trackIds])).slice(0, MAX_PLAYLIST_TRACKS)
      : cp.trackIds.slice(0, MAX_PLAYLIST_TRACKS);
    mergedById.set(cp.id, {
      id: cp.id,
      name: (localMatch?.name || cp.name).slice(0, MAX_PLAYLIST_NAME),
      trackIds,
      pinned: cp.pinned || pinnedSet.has(cp.id),
    });
    if (cp.pinned) pinnedSet.add(cp.id);
  }

  for (const lp of params.localPlaylists) {
    if (!cloudById.has(lp.id)) {
      const safeId = toSafeDocId(lp.id, "p");
      const normalized: UserPlaylist = {
        id: safeId,
        name: lp.name.slice(0, MAX_PLAYLIST_NAME),
        trackIds: lp.trackIds.slice(0, MAX_PLAYLIST_TRACKS),
        pinned: pinnedSet.has(lp.id) || Boolean(lp.pinned),
      };
      mergedById.set(safeId, normalized);
      localOnlyToPush.push(normalized);
      for (const tid of normalized.trackIds) {
        if (params.localKnown[tid]) knownTracks.push(params.localKnown[tid]!);
      }
    }
  }

  return {
    playlists: Array.from(mergedById.values()),
    pinnedIds: Array.from(pinnedSet),
    knownTracks,
    localOnlyToPush,
  };
}

export function mergeHistoryLocalAndCloud(params: {
  localRecents: string[];
  localKnown: Record<string, Track>;
  cloudHistory: CloudHistoryDoc[];
}): {
  recents: string[];
  knownTracks: Track[];
  entriesToPush: Array<{ track: Track; playedAtMs: number }>;
  docIdsToDelete: string[];
} {
  const cloudSorted = [...params.cloudHistory].sort((a, b) => b.playedAtMs - a.playedAtMs);
  const cloudByTrackId = new Map<string, CloudHistoryDoc>();
  for (const item of cloudSorted) {
    if (!cloudByTrackId.has(item.trackId)) {
      cloudByTrackId.set(item.trackId, item);
    }
  }

  const orderedTrackIds: string[] = [];
  const seen = new Set<string>();
  const knownTracks: Track[] = [];
  const entriesToPush: Array<{ track: Track; playedAtMs: number }> = [];
  const baseNow = Date.now();

  // Keep local newest recents first, then cloud newest entries
  params.localRecents.forEach((tid, idx) => {
    if (!tid || seen.has(tid)) return;
    seen.add(tid);
    orderedTrackIds.push(tid);
    const localTrack = params.localKnown[tid];
    const cloudEntry = cloudByTrackId.get(tid);
    if (localTrack) {
      knownTracks.push(localTrack);
      if (!cloudEntry) {
        entriesToPush.push({ track: localTrack, playedAtMs: baseNow - idx * 1000 });
      }
    } else if (cloudEntry) {
      knownTracks.push(
        cloudTrackToTrack({
          id: cloudEntry.trackId,
          title: cloudEntry.title,
          artist: cloudEntry.artist,
          duration: cloudEntry.duration,
          engine: cloudEntry.engine,
          artworkUrl: cloudEntry.artworkUrl,
          streamUrl: cloudEntry.streamUrl,
        }),
      );
    }
  });

  for (const item of cloudSorted) {
    if (!item.trackId || seen.has(item.trackId)) continue;
    seen.add(item.trackId);
    orderedTrackIds.push(item.trackId);
    knownTracks.push(
      cloudTrackToTrack({
        id: item.trackId,
        title: item.title,
        artist: item.artist,
        duration: item.duration,
        engine: item.engine,
        artworkUrl: item.artworkUrl,
        streamUrl: item.streamUrl,
      }),
    );
  }

  const cappedRecents = orderedTrackIds.slice(0, MAX_HISTORY_ENTRIES);
  const keepSet = new Set(cappedRecents);
  const docIdsToDelete = cloudSorted
    .filter((entry) => !keepSet.has(entry.trackId))
    .map((entry) => entry.docId);

  return {
    recents: cappedRecents,
    knownTracks,
    entriesToPush: entriesToPush.filter((e) => keepSet.has(e.track.id)),
    docIdsToDelete,
  };
}
