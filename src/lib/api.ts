import { buildApiUrl, resolveApiBase } from "./api-url";
import { searchCatalog, TRACKS } from "./catalog";
import { isStrictClientTrackMatch } from "./playback-logic";
import type {
  ExploreData,
  JamQueueOrder,
  JamRoom,
  LyricsPayload,
  SearchResponse,
  SponsorSegment,
  Track,
  TransferPlatform,
  TransferRowResult,
  TransferSourceItem,
} from "./types";

const CORS_PIPED = ["https://api.piped.private.coffee"];
const YT_ID_RE = /^[A-Za-z0-9_-]{10,12}$/;

type AudiusClientRow = {
  id?: unknown;
  title?: unknown;
  duration?: unknown;
  is_streamable?: unknown;
  user?: { name?: unknown; handle?: unknown };
  artwork?: { "480x480"?: unknown; "150x150"?: unknown };
};

function getByMontaNativeBridge():
  | {
      notifyPlayback?: (playing: boolean, title: string, artist: string) => void;
      notifyPlaybackState?: (
        playing: boolean,
        title: string,
        artist: string,
        artworkUrl: string,
        positionSec: number,
        durationSec: number,
      ) => void;
      resolveYouTubeAudio?: (videoId: string) => string;
    }
  | undefined {
  if (typeof window === "undefined") return undefined;
  return (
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
        resolveYouTubeAudio?: (videoId: string) => string;
      };
    }
  ).ByMontaNative;
}

function getRuntimeApiBase(): string {
  const envBase = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE;
  const protocol = typeof window !== "undefined" ? window.location?.protocol : undefined;
  const cap =
    typeof window !== "undefined"
      ? (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
      : undefined;
  return resolveApiBase({
    envBase,
    protocol,
    hasCapacitorNative: Boolean(cap?.isNativePlatform?.()),
  });
}

export function apiUrl(pathOrUrl: string): string {
  return buildApiUrl(pathOrUrl, getRuntimeApiBase());
}

async function searchAudiusClientTracks(query: string, signal?: AbortSignal): Promise<Track[]> {
  const controller = new AbortController();
  const timer = typeof window !== "undefined" ? window.setTimeout(() => controller.abort(), 2800) : 0;
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const res = await fetch(
      `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=BYMONTA`,
      { signal: controller.signal },
    );
    if (!res.ok) return [];
    const body = (await res.json()) as { data?: unknown };
    const rows = Array.isArray(body.data) ? (body.data as AudiusClientRow[]) : [];
    const mapped: Track[] = [];
    for (const row of rows) {
      if (!row || row.is_streamable === false) continue;
      const id = typeof row.id === "string" ? row.id.trim() : "";
      const title = typeof row.title === "string" ? row.title.trim() : "";
      const duration = typeof row.duration === "number" ? Math.round(row.duration) : 0;
      if (!id || !title || duration < 30 || duration > 900) continue;
      const artist =
        (typeof row.user?.name === "string" && row.user.name.trim()) ||
        (typeof row.user?.handle === "string" && row.user.handle.trim()) ||
        "Audius";
      const art =
        (typeof row.artwork?.["480x480"] === "string" && row.artwork["480x480"]) ||
        (typeof row.artwork?.["150x150"] === "string" && row.artwork["150x150"]) ||
        undefined;
      mapped.push({
        id: `audius:${id}`,
        title,
        artist,
        duration,
        engine: "stream",
        streamUrl: `https://api.audius.co/v1/tracks/${encodeURIComponent(id)}/stream?app_name=BYMONTA`,
        ...(art ? { artworkUrl: art } : {}),
      });
    }
    return mapped.slice(0, 12);
  } catch {
    return [];
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (timer) window.clearTimeout(timer);
  }
}

async function clientDirectSearchFallback(q: string, signal?: AbortSignal): Promise<SearchResponse> {
  const results: Track[] = [];
  const seen = new Set<string>();
  const add = (list: Track[]) => {
    for (const item of list) {
      if (!item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      results.push(item);
    }
  };

  const audiusHits = await searchAudiusClientTracks(q, signal);
  add(audiusHits);

  for (const base of CORS_PIPED) {
    try {
      const r = await fetch(`${base}/search?q=${encodeURIComponent(q)}&filter=videos`, { signal });
      if (!r.ok) continue;
      const data = (await r.json()) as { items?: unknown };
      const items = Array.isArray(data.items) ? data.items : [];
      const mapped: Track[] = [];
      for (const row of items) {
        if (!row || typeof row !== "object") continue;
        const item = row as Record<string, unknown>;
        if (item.type !== "stream" || typeof item.url !== "string" || typeof item.title !== "string") continue;
        const id = new URL(item.url, "https://piped.video").searchParams.get("v");
        if (!id) continue;
        mapped.push({
          id,
          title: item.title,
          artist: typeof item.uploaderName === "string" ? item.uploaderName : "YouTube",
          duration: typeof item.duration === "number" ? item.duration : 0,
          engine: "youtube",
        });
      }
      add(mapped);
      if (mapped.length > 0) break;
    } catch {
      /* next */
    }
  }

  if (results.length > 0) {
    return { results: results.slice(0, 24), source: audiusHits.length ? "mixed" : "piped" };
  }

  const local = searchCatalog(q);
  return {
    results: local,
    source: "local",
    warning: local.length
      ? "Mostrando coincidencias del catálogo local."
      : "No se encontraron resultados para esa búsqueda.",
  };
}

export async function searchTracksApi(q: string, signal?: AbortSignal): Promise<SearchResponse> {
  try {
    const response = await fetch(apiUrl(`/api/search?q=${encodeURIComponent(q)}`), { signal });
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok) {
      if (contentType.includes("json")) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        if (response.status === 400 && body.error) {
          throw new Error(body.error);
        }
      }
      return await clientDirectSearchFallback(q, signal);
    }
    if (!contentType.includes("json")) {
      return await clientDirectSearchFallback(q, signal);
    }
    return (await response.json()) as SearchResponse;
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof Error && error.message.includes("caracteres")) throw error;
    return await clientDirectSearchFallback(q, signal);
  }
}

export async function fetchDiscoverTracks(signal?: AbortSignal): Promise<Track[]> {
  try {
    const response = await fetch(apiUrl("/api/discover"), { signal });
    const contentType = response.headers.get("content-type") ?? "";
    if (response.ok && contentType.includes("json")) {
      const data = (await response.json()) as { tracks?: Track[] };
      if (Array.isArray(data.tracks) && data.tracks.length > 0) return data.tracks;
    }
  } catch {
    if (signal?.aborted) return [];
  }
  return TRACKS.slice(0, 18);
}

export type ResolvedStreamKind = "mp4" | "mp3" | "hls" | "stream";

export type ResolvedStreamInfo = {
  url: string;
  kind: ResolvedStreamKind;
  source?: string;
  fallbackYtId?: string;
};

async function resolveAudiusClientFallback(track: Track, signal?: AbortSignal): Promise<ResolvedStreamInfo | null> {
  if (track.id.startsWith("audius:")) {
    const rawId = track.id.slice(7);
    if (!rawId) return null;
    return {
      url: `https://api.audius.co/v1/tracks/${encodeURIComponent(rawId)}/stream?app_name=BYMONTA`,
      kind: "mp3",
      source: "audius_client",
    };
  }
  const q = `${track.title} ${track.artist}`.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!q) return null;
  const hits = await searchAudiusClientTracks(q, signal);
  const match = hits.find((cand) => cand.streamUrl && isStrictClientTrackMatch(track, cand));
  if (!match?.streamUrl) return null;
  return { url: match.streamUrl, kind: "mp3", source: "audius_client" };
}

async function resolveAndroidNativeYouTube(
  ytVideoId: string,
  signal?: AbortSignal,
): Promise<ResolvedStreamInfo | null> {
  if (!YT_ID_RE.test(ytVideoId)) return null;
  const resolver = getByMontaNativeBridge()?.resolveYouTubeAudio;
  if (!resolver) return null;
  try {
    const res = await fetch(`/__bymonta_yt_resolve__?id=${encodeURIComponent(ytVideoId)}`, { signal });
    if (res.ok) {
      const parsed = (await res.json().catch(() => null)) as {
        url?: string | null;
        kind?: ResolvedStreamKind | null;
        source?: string;
      } | null;
      if (parsed?.url && parsed?.kind) {
        return {
          url: parsed.url,
          kind: parsed.kind,
          source: parsed.source ?? "android_native_yt",
          fallbackYtId: ytVideoId,
        };
      }
    }
  } catch {
    if (signal?.aborted) return null;
  }
  try {
    const raw = resolver(ytVideoId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { url?: string; kind?: ResolvedStreamKind; source?: string };
    if (parsed?.url && parsed?.kind) {
      return {
        url: parsed.url,
        kind: parsed.kind,
        source: parsed.source ?? "android_native_yt",
        fallbackYtId: ytVideoId,
      };
    }
  } catch {
    /* ignore native resolver failure */
  }
  return null;
}

export async function resolveNativeStreamApi(
  track: Track,
  signal?: AbortSignal,
): Promise<ResolvedStreamInfo | null> {
  let fallbackYtId = YT_ID_RE.test(track.id) ? track.id : undefined;

  const controller = new AbortController();
  const timer = typeof window !== "undefined" ? window.setTimeout(() => controller.abort(), 5200) : 0;
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const params = new URLSearchParams({
      id: track.id,
      title: track.title,
      artist: track.artist,
      duration: String(Math.max(0, Math.round(track.duration || 0))),
    });
    const res = await fetch(apiUrl(`/api/stream/resolve?${params.toString()}`), { signal: controller.signal });
    const ct = res.headers.get("content-type") ?? "";
    if (res.ok && ct.includes("json")) {
      const body = (await res.json()) as {
        url?: string | null;
        kind?: ResolvedStreamKind | null;
        source?: string;
        fallbackYtId?: string;
      };
      if (body?.fallbackYtId && YT_ID_RE.test(body.fallbackYtId)) {
        fallbackYtId = body.fallbackYtId;
      }
      if (body?.url && body?.kind) {
        return {
          url: apiUrl(body.url),
          kind: body.kind,
          source: body.source,
          ...(fallbackYtId ? { fallbackYtId } : {}),
        };
      }
    }
  } catch {
    if (signal?.aborted) return null;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (timer) window.clearTimeout(timer);
  }

  // Fallback 1 (Android APK): resolve YouTube audio directly from the user's phone IP
  if (fallbackYtId && !signal?.aborted) {
    const androidNative = await resolveAndroidNativeYouTube(fallbackYtId, signal);
    if (androidNative) return androidNative;
  }

  // Fallback 2 (Web + Mobile): CORS-open Audius track match
  if (!signal?.aborted) {
    const audius = await resolveAudiusClientFallback(track, signal);
    if (audius) return { ...audius, ...(fallbackYtId ? { fallbackYtId } : {}) };
  }

  return null;
}

export async function findYouTubeFallbackVideoId(track: Track): Promise<string | null> {
  if (YT_ID_RE.test(track.id)) return track.id;
  const q = `${track.title} ${track.artist}`.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!q) return null;
  try {
    const res = await searchTracksApi(q);
    const ytHits = res.results.filter((item) => YT_ID_RE.test(item.id));
    if (!ytHits.length) return null;
    const strict = ytHits.find((item) => isStrictClientTrackMatch(track, item));
    return (strict ?? ytHits[0])?.id ?? null;
  } catch {
    return null;
  }
}

export type SpotifyImportProgress = {
  done: number;
  total: number;
  name?: string;
};

type SpotifyStreamEvent =
  | { type: "meta"; name: string; total: number }
  | { type: "progress"; done: number; total: number; name?: string }
  | { type: "done"; name: string; tracks: Track[]; requested: number }
  | { type: "error"; error: string };

export async function importSpotifyPlaylistApi(
  url: string,
  onProgress?: (progress: SpotifyImportProgress) => void,
): Promise<{ name: string; tracks: Track[]; requested: number }> {
  const extractRes = await fetch(apiUrl(`/api/spotify?url=${encodeURIComponent(url)}&mode=extract`));
  const extractType = extractRes.headers.get("content-type") ?? "";

  if (extractType.includes("text/html")) {
    throw new Error(
      "La API /api/spotify no está desplegada en este entorno estático. Sube también wrangler.jsonc y server/worker.ts en Cloudflare Workers.",
    );
  }

  if (extractRes.ok && extractType.includes("application/json")) {
    const extracted = (await extractRes.json().catch(() => ({}))) as {
      name?: string;
      items?: Array<{ title: string; artist: string; durationSec?: number }>;
      total?: number;
      error?: string;
    };

    if (extracted.name && Array.isArray(extracted.items)) {
      const items = extracted.items;
      const total = items.length;
      if (total === 0) {
        throw new Error("Esa lista de Spotify no tiene canciones visibles.");
      }

      onProgress?.({ done: 0, total, name: extracted.name });

      const BATCH_SIZE = 12;
      const collected: Track[] = [];
      const seen = new Set<string>();
      let done = 0;

      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        const batch = items.slice(i, i + BATCH_SIZE);
        const batchRes = await fetch(apiUrl("/api/spotify"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: batch }),
        });

        if (batchRes.ok && (batchRes.headers.get("content-type") ?? "").includes("json")) {
          const batchBody = (await batchRes.json().catch(() => ({}))) as { tracks?: Track[] };
          for (const track of batchBody.tracks ?? []) {
            if (track?.id && !seen.has(track.id)) {
              seen.add(track.id);
              collected.push(track);
            }
          }
        } else {
          // Fallback directo desde el cliente si una petición concreta fallase
          for (const item of batch) {
            const fallback = await clientDirectSearchFallback(`${item.title} ${item.artist}`);
            const strictHit = fallback.results.find((cand) =>
              isStrictClientTrackMatch(
                { id: "", title: item.title, artist: item.artist, duration: item.durationSec ?? 0 },
                cand,
              ),
            );
            const hit = strictHit ?? fallback.results[0];
            if (hit && !seen.has(hit.id)) {
              seen.add(hit.id);
              collected.push(hit);
            }
          }
        }

        done = Math.min(total, i + batch.length);
        onProgress?.({ done, total, name: extracted.name });
      }

      if (!collected.length) {
        throw new Error("No encontré esas canciones para reproducirlas aquí.");
      }

      return {
        name: extracted.name,
        tracks: collected,
        requested: total,
      };
    }
  } else if (!extractRes.ok && extractType.includes("application/json")) {
    const body = (await extractRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "No se pudo importar esa playlist.");
  }

  // Fallback al endpoint en streaming (Node / Pages)
  const response = await fetch(apiUrl(`/api/spotify?url=${encodeURIComponent(url)}&stream=1`));
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const body = (await response.json().catch(() => ({}))) as {
      name?: string;
      tracks?: Track[];
      requested?: number;
      error?: string;
    };
    if (!response.ok || !body.name || !Array.isArray(body.tracks)) {
      throw new Error(body.error ?? "No se pudo importar esa playlist.");
    }
    return {
      name: body.name,
      tracks: body.tracks,
      requested: body.requested ?? body.tracks.length,
    };
  }

  if (contentType.includes("text/html")) {
    throw new Error(
      "La API /api/spotify no está desplegada en este entorno estático. Sube también wrangler.jsonc y server/worker.ts en Cloudflare Workers.",
    );
  }

  if (!response.ok || !response.body) {
    throw new Error("No se pudo importar esa playlist.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult: { name: string; tracks: Track[]; requested: number } | null = null;

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const event = JSON.parse(trimmed) as SpotifyStreamEvent;
    if (event.type === "meta") {
      onProgress?.({ done: 0, total: event.total, name: event.name });
    } else if (event.type === "progress") {
      onProgress?.({ done: event.done, total: event.total, name: event.name });
    } else if (event.type === "error") {
      throw new Error(event.error);
    } else if (event.type === "done") {
      finalResult = {
        name: event.name,
        tracks: event.tracks,
        requested: event.requested ?? event.tracks.length,
      };
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      processLine(line);
      newlineIndex = buffer.indexOf("\n");
    }
  }
  if (buffer.trim()) {
    processLine(buffer);
  }

  if (!finalResult) {
    throw new Error("No se recibió el resultado de la playlist.");
  }
  return finalResult;
}

export async function extractTransferApi(
  input: string,
  fileName?: string,
): Promise<{ platform: TransferPlatform; name: string; items: TransferSourceItem[] }> {
  const res = await fetch(apiUrl("/api/transfer/extract"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ input, ...(fileName ? { fileName } : {}) }),
  });
  const ct = res.headers.get("content-type") ?? "";
  if (ct.includes("json")) {
    const data = (await res.json()) as {
      platform?: TransferPlatform;
      name?: string;
      items?: TransferSourceItem[];
      error?: string;
    };
    if (!res.ok || !data.name || !Array.isArray(data.items)) {
      throw new Error(data.error ?? "No se pudo leer esa lista.");
    }
    return {
      platform: data.platform ?? "text",
      name: data.name,
      items: data.items,
    };
  }
  throw new Error("No se pudo leer la lista desde el servidor.");
}

export async function matchTransferBatchApi(
  items: TransferSourceItem[],
  offset = 0,
): Promise<TransferRowResult[]> {
  try {
    const res = await fetch(apiUrl("/api/transfer/match"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items, offset }),
    });
    if (res.ok && (res.headers.get("content-type") ?? "").includes("json")) {
      const data = (await res.json()) as { rows?: TransferRowResult[] };
      if (Array.isArray(data.rows)) return data.rows;
    }
  } catch {
    /* client fallback below */
  }
  const rows: TransferRowResult[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    const fallback = await clientDirectSearchFallback(`${item.title} ${item.artist}`);
    const strict = fallback.results.find((cand) =>
      isStrictClientTrackMatch({ id: "", title: item.title, artist: item.artist, duration: item.durationSec ?? 0 }, cand),
    );
    const hit = strict ?? fallback.results[0] ?? null;
    rows.push({
      index: offset + i,
      item,
      status: !hit ? "unmatched" : strict ? "matched" : "review",
      match: hit,
      candidates: fallback.results.slice(0, 6),
      confidence: strict ? 0.85 : hit ? 0.42 : 0,
    });
  }
  return rows;
}

export async function findTrackCandidatesApi(
  title: string,
  artist: string,
  durationSec?: number,
): Promise<Track[]> {
  try {
    const params = new URLSearchParams({ title, artist });
    if (durationSec && durationSec > 0) params.set("duration", String(Math.round(durationSec)));
    const res = await fetch(apiUrl(`/api/transfer/candidates?${params.toString()}`));
    if (res.ok && (res.headers.get("content-type") ?? "").includes("json")) {
      const data = (await res.json()) as { candidates?: Track[] };
      if (Array.isArray(data.candidates) && data.candidates.length > 0) return data.candidates;
    }
  } catch {
    /* fallback below */
  }
  const fallback = await searchTracksApi(`${title} ${artist}`.trim());
  return fallback.results.slice(0, 8);
}

export async function fetchLyricsApi(
  title: string,
  artist: string,
  durationSec?: number,
  signal?: AbortSignal,
): Promise<LyricsPayload> {
  const params = new URLSearchParams({ title, artist });
  if (durationSec && durationSec > 0) params.set("duration", String(Math.round(durationSec)));
  try {
    const res = await fetch(apiUrl(`/api/lyrics?${params.toString()}`), { signal });
    if (res.ok && (res.headers.get("content-type") ?? "").includes("json")) {
      return (await res.json()) as LyricsPayload;
    }
  } catch {
    if (signal?.aborted) return { source: "none", synced: [], plain: null, title, artist };
  }
  // Direct CORS fallback to LRCLIB
  try {
    const lrcRes = await fetch(
      `https://lrclib.net/api/search?q=${encodeURIComponent(`${title} ${artist}`.trim())}`,
      { signal },
    );
    if (lrcRes.ok) {
      const list = (await lrcRes.json()) as Array<{ syncedLyrics?: string | null; plainLyrics?: string | null }>;
      const row = list.find((r) => Boolean(r.syncedLyrics)) ?? list[0];
      if (row) {
        const synced: Array<{ timeMs: number; text: string }> = [];
        if (row.syncedLyrics) {
          for (const line of row.syncedLyrics.split(/\r?\n/)) {
            const tags = Array.from(line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g));
            const text = line.replace(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g, "").trim();
            if (!text || !tags.length) continue;
            for (const m of tags) {
              const frac = m[3] ?? "0";
              const ms = Number(m[1]) * 60_000 + Number(m[2]) * 1000 + (frac.length === 3 ? Number(frac) : frac.length === 2 ? Number(frac) * 10 : Number(frac) * 100);
              synced.push({ timeMs: ms, text });
            }
          }
          synced.sort((a, b) => a.timeMs - b.timeMs);
        }
        return { source: "lrclib", synced, plain: row.plainLyrics ?? null, title, artist };
      }
    }
  } catch {
    /* ignore */
  }
  return { source: "none", synced: [], plain: null, title, artist };
}

export async function fetchExploreApi(signal?: AbortSignal): Promise<ExploreData> {
  try {
    const res = await fetch(apiUrl("/api/explore"), { signal });
    if (res.ok && (res.headers.get("content-type") ?? "").includes("json")) {
      return (await res.json()) as ExploreData;
    }
  } catch {
    /* fallback below */
  }
  return {
    newReleases: TRACKS.slice(0, 12),
    topSpain: TRACKS.slice(32, 42),
    topGlobal: TRACKS.slice(12, 24),
  };
}

export async function fetchSponsorBlockApi(videoId: string): Promise<SponsorSegment[]> {
  if (!YT_ID_RE.test(videoId)) return [];
  try {
    const res = await fetch(apiUrl(`/api/segments?v=${encodeURIComponent(videoId)}`));
    if (res.ok && (res.headers.get("content-type") ?? "").includes("json")) {
      const body = (await res.json()) as { segments?: SponsorSegment[] };
      return Array.isArray(body.segments) ? body.segments : [];
    }
  } catch {
    /* ignore */
  }
  return [];
}

export async function createJamRoomApi(payload: {
  hostName: string;
  queueOrder: JamQueueOrder;
  allowGuestAdd: boolean;
  allowGuestControl: boolean;
  currentTrack: Track | null;
  queue: Track[];
  playing: boolean;
  positionSec: number;
}): Promise<JamRoom> {
  const res = await fetch(apiUrl("/api/jam/create"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("No se pudo crear la sala Jam.");
  const data = (await res.json()) as { room: JamRoom };
  return data.room;
}

export async function getJamRoomApi(code: string): Promise<JamRoom | null> {
  try {
    const res = await fetch(apiUrl(`/api/jam/${encodeURIComponent(code.toUpperCase())}`));
    if (!res.ok) return null;
    const data = (await res.json()) as { room?: JamRoom };
    return data.room ?? null;
  } catch {
    return null;
  }
}

export async function joinJamRoomApi(code: string, name: string): Promise<JamRoom> {
  const res = await fetch(apiUrl(`/api/jam/${encodeURIComponent(code.toUpperCase())}/join`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw new Error("Sala no encontrada o cerrada.");
  const data = (await res.json()) as { room: JamRoom };
  return data.room;
}

export async function syncJamRoomApi(
  code: string,
  patch: Partial<Pick<JamRoom, "currentTrack" | "queue" | "playing" | "positionSec" | "queueOrder" | "allowGuestAdd" | "allowGuestControl">>,
): Promise<JamRoom | null> {
  try {
    const res = await fetch(apiUrl(`/api/jam/${encodeURIComponent(code.toUpperCase())}/sync`), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { room?: JamRoom };
    return data.room ?? null;
  } catch {
    return null;
  }
}

