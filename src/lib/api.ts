import { buildApiUrl, resolveApiBase } from "./api-url";
import { searchCatalog, TRACKS } from "./catalog";
import { parseAppleMusicTtml, parseLrcTimestampLines } from "./lyrics-parser";
import {
  detectPreferredAudioSource,
  isStrictClientTrackMatch,
  type PreferredAudioSource,
} from "./playback-logic";
import { usePrefs } from "./prefs";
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

const CORS_PIPED = [
  "https://api.piped.private.coffee",
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.tokhmi.xyz",
  "https://pipedapi.syncpundit.io",
];
const CORS_INVIDIOUS = [
  "https://invidious.materialio.us",
  "https://inv.nadeko.net",
  "https://iv.datura.network",
];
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

export function getClientPreferredAudioSource(): PreferredAudioSource {
  try {
    const preferred = usePrefs.getState().preferredMusicSource;
    if (preferred === "soundcloud") return "soundcloud";
    if (preferred === "youtube_music") return "youtube";
  } catch {
    /* ignore outside browser */
  }
  if (typeof window === "undefined") return "youtube";
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  const coarsePointer =
    typeof window.matchMedia === "function" ? window.matchMedia("(pointer: coarse)").matches : false;
  return detectPreferredAudioSource({
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
    maxTouchPoints: typeof navigator !== "undefined" ? navigator.maxTouchPoints : 0,
    hasCapacitorNative: Boolean(cap?.isNativePlatform?.()),
    coarsePointer,
    viewportWidth: window.innerWidth,
  });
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

async function clientDirectSearchFallback(
  q: string,
  signal?: AbortSignal,
  prefer: PreferredAudioSource = getClientPreferredAudioSource(),
): Promise<SearchResponse> {
  const results: Track[] = [];
  const seen = new Set<string>();
  const add = (list: Track[]) => {
    for (const item of list) {
      if (!item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      results.push(item);
    }
  };

  let audiusCount = 0;
  let pipedCount = 0;

  const fetchPipedHits = async () => {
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
        pipedCount += mapped.length;
        if (mapped.length > 0) break;
      } catch {
        /* next */
      }
    }
  };

  if (prefer === "youtube") {
    await fetchPipedHits();
    const audiusHits = await searchAudiusClientTracks(q, signal);
    audiusCount = audiusHits.length;
    add(audiusHits);
  } else {
    const audiusHits = await searchAudiusClientTracks(q, signal);
    audiusCount = audiusHits.length;
    add(audiusHits);
    await fetchPipedHits();
  }

  if (results.length > 0) {
    return { results: results.slice(0, 24), source: audiusCount && pipedCount ? "mixed" : pipedCount ? "piped" : "audius" };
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
  const prefer = getClientPreferredAudioSource();
  try {
    const response = await fetch(
      apiUrl(`/api/search?q=${encodeURIComponent(q)}&prefer=${encodeURIComponent(prefer)}`),
      { signal },
    );
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok) {
      if (contentType.includes("json")) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        if (response.status === 400 && body.error) {
          throw new Error(body.error);
        }
      }
      return await clientDirectSearchFallback(q, signal, prefer);
    }
    if (!contentType.includes("json")) {
      return await clientDirectSearchFallback(q, signal, prefer);
    }
    return (await response.json()) as SearchResponse;
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof Error && error.message.includes("caracteres")) throw error;
    return await clientDirectSearchFallback(q, signal, prefer);
  }
}

export async function fetchDiscoverTracks(signal?: AbortSignal): Promise<Track[]> {
  const prefer = getClientPreferredAudioSource();
  try {
    const response = await fetch(apiUrl(`/api/discover?prefer=${encodeURIComponent(prefer)}`), { signal });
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

const CLIENT_SAAVN_SEARCH_ENDPOINTS = [
  "https://jiosaavn-api-privatecvc2.vercel.app/search/songs",
  "https://saavn.sumit.co/api/search/songs",
];
const CLIENT_SAAVN_HOST_RE = /(?:^|\.)(?:saavncdn\.com|jiosaavn\.com)$/i;

async function resolveJioSaavnClientFallback(
  track: Track,
  signal?: AbortSignal,
): Promise<ResolvedStreamInfo | null> {
  const q = `${track.title} ${track.artist}`.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!q) return null;

  for (const endpoint of CLIENT_SAAVN_SEARCH_ENDPOINTS) {
    if (signal?.aborted) return null;
    const controller = new AbortController();
    const timer = typeof window !== "undefined" ? window.setTimeout(() => controller.abort(), 3500) : 0;
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const res = await fetch(`${endpoint}?query=${encodeURIComponent(q)}&limit=8`, {
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const body = (await res.json()) as {
        data?: {
          results?: Array<{
            id?: unknown;
            name?: unknown;
            title?: unknown;
            duration?: unknown;
            primaryArtists?: unknown;
            artists?: { primary?: Array<{ name?: unknown }> };
            downloadUrl?: Array<{ quality?: unknown; link?: unknown; url?: unknown }>;
          }>;
        };
      };
      const rows = Array.isArray(body.data?.results) ? body.data.results : [];
      for (const row of rows) {
        const id = typeof row.id === "string" ? row.id.trim() : "";
        const title = String(row.name ?? row.title ?? "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").trim();
        const artist =
          (Array.isArray(row.artists?.primary)
            ? row.artists.primary.map((a) => String(a?.name ?? "")).filter(Boolean).join(", ")
            : "") ||
          String(row.primaryArtists ?? "").trim();
        const duration = Math.round(Number(row.duration ?? 0)) || 0;
        if (!id || !title || !Array.isArray(row.downloadUrl) || row.downloadUrl.length === 0) continue;
        const cand: Track = { id: `saavn:${id}`, title, artist, duration, engine: "stream" };
        if (!isStrictClientTrackMatch(track, cand)) continue;
        const urls = [...row.downloadUrl].sort(
          (a, b) => (Number.parseInt(String(b?.quality ?? ""), 10) || 0) - (Number.parseInt(String(a?.quality ?? ""), 10) || 0),
        );
        for (const item of urls) {
          const rawUrl = typeof item?.link === "string" ? item.link : typeof item?.url === "string" ? item.url : "";
          const upgraded = rawUrl
            .trim()
            .replace(/^http:\/\//i, "https://")
            .replace(/_96(\.[a-z0-9]+)$/i, "_320$1")
            .replace(/_160(\.[a-z0-9]+)$/i, "_320$1");
          try {
            const parsed = new URL(upgraded);
            if (parsed.protocol === "https:" && CLIENT_SAAVN_HOST_RE.test(parsed.hostname)) {
              return { url: upgraded, kind: "mp4", source: "jiosaavn_client" };
            }
          } catch {
            /* skip invalid url */
          }
        }
      }
    } catch {
      if (signal?.aborted) return null;
    } finally {
      signal?.removeEventListener("abort", onAbort);
      if (timer) window.clearTimeout(timer);
    }
  }
  return null;
}

export async function resolveNativeStreamApi(
  track: Track,
  signal?: AbortSignal,
): Promise<ResolvedStreamInfo | null> {
  const prefer = getClientPreferredAudioSource();
  let fallbackYtId = YT_ID_RE.test(track.id) ? track.id : undefined;

  const controller = new AbortController();
  const timer = typeof window !== "undefined" ? window.setTimeout(() => controller.abort(), 8500) : 0;
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const params = new URLSearchParams({
      id: track.id,
      title: track.title,
      artist: track.artist,
      duration: String(Math.max(0, Math.round(track.duration || 0))),
      prefer,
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

  // Fallback 2 (All browsers): direct CORS JioSaavn 320kbps AAC (native <audio>, reliable background play)
  if (!signal?.aborted) {
    const saavnClient = await resolveJioSaavnClientFallback(track, signal);
    if (saavnClient) return { ...saavnClient, ...(fallbackYtId ? { fallbackYtId } : {}) };
  }

  // Fallback 3: Audius direct stream before ever touching YouTube IFrame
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

export type ResolvedOfficialVideoInfo = {
  videoId: string | null;
  streamUrl: string | null;
};

const CLIENT_LYRIC_REJECT_RE = /\b(lyrics?|letra|karaoke|instrumental|sped[\s_-]?up|slowed|nightcore|topic|live|en\s+vivo|cover|remix)\b/i;
const CLIENT_OFFICIAL_MV_RE = /\b(official\s+music\s+video|official\s+video|video\s+oficial|videoclip|music\s+video|official\s+mv)\b/i;
const CLIENT_STOPWORDS = new Set([
  "el", "la", "los", "las", "de", "del", "en", "y", "a", "o", "con", "the", "of", "in", "on", "to", "and", "ft", "feat",
]);

function clientFold(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function isStrictClientVideoMatch(
  track: Track,
  rawTitle: string,
  uploader: string,
  durationSec: number,
): boolean {
  const titleFold = clientFold(rawTitle);
  const uploaderFold = clientFold(uploader);
  const trackTitleFold = clientFold(track.title);
  if (!trackTitleFold.includes("remix") && /\bremix\b/i.test(titleFold)) return false;
  if (!trackTitleFold.includes("live") && /\b(live|en\s+vivo|concierto)\b/i.test(titleFold)) return false;
  if (CLIENT_LYRIC_REJECT_RE.test(rawTitle) && !CLIENT_LYRIC_REJECT_RE.test(track.title)) return false;
  if (/\btopic$/i.test(uploaderFold)) return false;

  const titleTokens = clientFold(track.title)
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const core = titleTokens.filter((w) => !CLIENT_STOPWORDS.has(w));
  const required = core.length > 0 ? core : titleTokens;
  const candTokenSet = new Set(titleFold.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean));
  const matched = required.filter((t) => candTokenSet.has(t) || (t.length >= 4 && titleFold.includes(t))).length;
  if (required.length > 0 && (required.length <= 3 ? matched < required.length : matched / required.length < 0.75)) {
    return false;
  }

  const artistPrimary = clientFold(track.artist.split(/[,/&]|\b(?:ft\.?|feat\.?|con|x)\b/i)[0] ?? "");
  const artistTokens = artistPrimary.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 2);
  if (artistTokens.length > 0 && !/youtube|audius|soundcloud|desconocido/.test(artistPrimary)) {
    const artistOk =
      artistTokens.every((t) => titleFold.includes(t)) || artistTokens.every((t) => uploaderFold.includes(t));
    if (!artistOk) return false;
  }

  if (track.duration > 0 && durationSec > 0) {
    const diff = durationSec - track.duration;
    if (diff < -25 || diff > 110) return false;
  }
  return true;
}

async function resolveClientVideoStreamUrl(videoId: string, signal?: AbortSignal): Promise<string | null> {
  if (!YT_ID_RE.test(videoId)) return null;
  for (const base of CORS_PIPED) {
    try {
      const r = await fetch(`${base}/streams/${encodeURIComponent(videoId)}`, { signal });
      if (!r.ok) continue;
      const data = (await r.json()) as {
        hls?: string | null;
        videoStreams?: Array<{ url?: string; mimeType?: string; quality?: string; videoOnly?: boolean }>;
      };
      const mp4s = (Array.isArray(data.videoStreams) ? data.videoStreams : [])
        .filter((s) => typeof s.url === "string" && s.url.startsWith("http") && String(s.mimeType ?? "").includes("mp4"))
        .sort((a, b) => {
          const score = (q?: string, vo?: boolean) => {
            const p = Number.parseInt(String(q ?? ""), 10) || 0;
            const res = p === 480 ? 50 : p === 720 ? 45 : p === 360 ? 35 : p === 1080 ? 25 : 10;
            return res + (vo ? 4 : 0);
          };
          return score(b.quality, b.videoOnly) - score(a.quality, a.videoOnly);
        });
      if (mp4s[0]?.url) return mp4s[0].url;
      if (typeof data.hls === "string" && data.hls.startsWith("http")) return data.hls;
    } catch {
      if (signal?.aborted) return null;
    }
  }
  for (const base of CORS_INVIDIOUS) {
    try {
      const r = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, { signal });
      if (!r.ok) continue;
      const data = (await r.json()) as {
        adaptiveFormats?: Array<{ url?: string; type?: string }>;
        formatStreams?: Array<{ url?: string; type?: string }>;
        hlsUrl?: string;
      };
      const all = [...(data.adaptiveFormats ?? []), ...(data.formatStreams ?? [])];
      const mp4 = all.find(
        (f) => typeof f.url === "string" && f.url.startsWith("http") && String(f.type ?? "").includes("video/mp4"),
      );
      if (mp4?.url) return mp4.url;
      if (typeof data.hlsUrl === "string" && data.hlsUrl.startsWith("http")) return data.hlsUrl;
    } catch {
      if (signal?.aborted) return null;
    }
  }
  return null;
}

export async function resolveOfficialVideoApi(
  track: Track,
  signal?: AbortSignal,
): Promise<ResolvedOfficialVideoInfo> {
  try {
    const params = new URLSearchParams({
      id: track.id,
      title: track.title,
      artist: track.artist,
      duration: String(Math.max(0, Math.round(track.duration || 0))),
      ...(track.isVideo ? { isVideo: "1" } : {}),
    });
    const res = await fetch(apiUrl(`/api/video/resolve?${params.toString()}`), { signal });
    const ct = res.headers.get("content-type") ?? "";
    if (res.ok && ct.includes("json")) {
      const body = (await res.json()) as { videoId?: string | null; streamUrl?: string | null };
      const videoId = body.videoId && YT_ID_RE.test(body.videoId) ? body.videoId : null;
      let streamUrl = body.streamUrl ? apiUrl(body.streamUrl) : null;
      if (videoId && !streamUrl && !signal?.aborted) {
        streamUrl = await Promise.race([
          resolveClientVideoStreamUrl(videoId, signal).catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 2800)),
        ]);
      }
      if (videoId || streamUrl) {
        return { videoId, streamUrl };
      }
      return { videoId: null, streamUrl: null };
    }
  } catch {
    if (signal?.aborted) return { videoId: null, streamUrl: null };
  }

  // Client CORS Piped fallback strictly verifying the exact song title & artist
  const cleanQ = `${track.artist} ${track.title} official music video`.replace(/\s+/g, " ").trim().slice(0, 120);
  if (cleanQ) {
    for (const base of CORS_PIPED) {
      try {
        const r = await fetch(`${base}/search?q=${encodeURIComponent(cleanQ)}&filter=videos`, { signal });
        if (!r.ok) continue;
        const data = (await r.json()) as { items?: unknown };
        const items = Array.isArray(data.items) ? data.items : [];
        let bestId: string | null = null;
        let bestRank = -Infinity;
        for (const row of items) {
          if (!row || typeof row !== "object") continue;
          const item = row as Record<string, unknown>;
          if (item.type !== "stream" || typeof item.url !== "string" || typeof item.title !== "string") continue;
          const id = new URL(item.url, "https://piped.video").searchParams.get("v");
          if (!id || !YT_ID_RE.test(id)) continue;
          const rawTitle = item.title;
          const uploader = typeof item.uploaderName === "string" ? item.uploaderName : "";
          const dur = typeof item.duration === "number" ? item.duration : 0;
          if (!isStrictClientVideoMatch(track, rawTitle, uploader, dur)) continue;
          let rank = 10;
          if (CLIENT_OFFICIAL_MV_RE.test(rawTitle)) rank += 100;
          if (item.uploaderVerified === true || /vevo/i.test(uploader)) rank += 40;
          if (rank > bestRank) {
            bestRank = rank;
            bestId = id;
          }
        }
        if (bestId) {
          const directClientStream = await resolveClientVideoStreamUrl(bestId, signal).catch(() => null);
          return { videoId: bestId, streamUrl: directClientStream };
        }
      } catch {
        if (signal?.aborted) return { videoId: null, streamUrl: null };
      }
    }
  }

  if (track.isVideo && YT_ID_RE.test(track.id)) {
    const directClientStream = await resolveClientVideoStreamUrl(track.id, signal).catch(() => null);
    return { videoId: track.id, streamUrl: directClientStream };
  }
  return { videoId: null, streamUrl: null };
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
  const prefer = getClientPreferredAudioSource();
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
          body: JSON.stringify({ items: batch, prefer }),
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
            const fallback = await clientDirectSearchFallback(`${item.title} ${item.artist}`, undefined, prefer);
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
  const response = await fetch(apiUrl(`/api/spotify?url=${encodeURIComponent(url)}&stream=1&prefer=${encodeURIComponent(prefer)}`));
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
  honeypot = "",
): Promise<{ platform: TransferPlatform; name: string; items: TransferSourceItem[] }> {
  const res = await fetch(apiUrl("/api/transfer/extract"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      input,
      ...(fileName ? { fileName } : {}),
      ...(honeypot ? { website_url: honeypot } : {}),
    }),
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
  const prefer = getClientPreferredAudioSource();
  try {
    const res = await fetch(apiUrl("/api/transfer/match"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items, offset, prefer }),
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
    const fallback = await clientDirectSearchFallback(`${item.title} ${item.artist}`, undefined, prefer);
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
  const prefer = getClientPreferredAudioSource();
  try {
    const params = new URLSearchParams({ title, artist, prefer });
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
  options?: { sourcesOrder?: string[]; disabledSources?: string[] },
): Promise<LyricsPayload> {
  const params = new URLSearchParams({ title, artist });
  if (durationSec && durationSec > 0) params.set("duration", String(Math.round(durationSec)));
  if (options?.sourcesOrder && options.sourcesOrder.length > 0) {
    params.set("sources", options.sourcesOrder.join(","));
  }
  if (options?.disabledSources && options.disabledSources.length > 0) {
    params.set("disabled", options.disabledSources.join(","));
  }

  try {
    const res = await fetch(apiUrl(`/api/lyrics?${params.toString()}`), { signal });
    if (res.ok && (res.headers.get("content-type") ?? "").includes("json")) {
      return (await res.json()) as LyricsPayload;
    }
  } catch {
    if (signal?.aborted) return { source: "none", synced: [], plain: null, title, artist };
  }

  const disabled = new Set(options?.disabledSources ?? []);
  const order = options?.sourcesOrder?.length ? options.sourcesOrder : ["better_lyrics", "lrclib"];

  for (const srcId of order) {
    if (disabled.has(srcId)) continue;
    if (srcId === "better_lyrics") {
      try {
        const ttmlParams = new URLSearchParams({ s: title, a: artist });
        if (durationSec && durationSec > 0) ttmlParams.set("d", String(Math.round(durationSec)));
        const ttmlRes = await fetch(`https://lyrics-api.boidu.dev/getLyrics?${ttmlParams.toString()}`, { signal });
        if (ttmlRes.ok) {
          const body = (await ttmlRes.json()) as { ttml?: unknown };
          if (typeof body.ttml === "string") {
            const parsed = parseAppleMusicTtml(body.ttml);
            if (parsed.lines.length >= 3) {
              return {
                source: "better_lyrics",
                synced: parsed.lines,
                plain: parsed.plain,
                title,
                artist,
                ...(parsed.durationSec ? { durationSec: parsed.durationSec } : {}),
                timingMode: parsed.timingMode,
              };
            }
          }
        }
      } catch {
        if (signal?.aborted) return { source: "none", synced: [], plain: null, title, artist };
      }
    } else if (srcId === "lrclib") {
      try {
        const lrcRes = await fetch(
          `https://lrclib.net/api/search?q=${encodeURIComponent(`${title} ${artist}`.trim())}`,
          { signal },
        );
        if (lrcRes.ok) {
          const list = (await lrcRes.json()) as Array<{
            duration?: number | null;
            syncedLyrics?: string | null;
            plainLyrics?: string | null;
          }>;
          const roundedDur = durationSec && durationSec > 0 ? Math.round(durationSec) : 0;
          const syncedList = list.filter((r) => Boolean(r.syncedLyrics));
          let row = syncedList[0] ?? list[0];
          if (syncedList.length > 0 && roundedDur > 0) {
            row = [...syncedList].sort((a, b) => {
              const da = typeof a.duration === "number" && a.duration > 0 ? Math.abs(a.duration - roundedDur) : 999;
              const db = typeof b.duration === "number" && b.duration > 0 ? Math.abs(b.duration - roundedDur) : 999;
              return da - db;
            })[0];
          }
          if (row) {
            const synced = row.syncedLyrics ? parseLrcTimestampLines(row.syncedLyrics) : [];
            const hasWords = synced.some((l) => Array.isArray(l.words) && l.words.length >= 2);
            return {
              source: "lrclib",
              synced,
              plain: row.plainLyrics ?? null,
              title,
              artist,
              ...(typeof row.duration === "number" && row.duration > 0 ? { durationSec: Math.round(row.duration) } : {}),
              ...(synced.length > 0 ? { timingMode: hasWords ? "word" : "line" } : {}),
            };
          }
        }
      } catch {
        if (signal?.aborted) return { source: "none", synced: [], plain: null, title, artist };
      }
    }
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
  website_url?: string;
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

export async function joinJamRoomApi(code: string, name: string, honeypot = ""): Promise<JamRoom> {
  const res = await fetch(apiUrl(`/api/jam/${encodeURIComponent(code.toUpperCase())}/join`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, ...(honeypot ? { website_url: honeypot } : {}) }),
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

