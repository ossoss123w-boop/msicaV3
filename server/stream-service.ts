import type { PreferredAudioSource } from "../src/lib/playback-logic.ts";
import type { StreamQualityMeta, Track } from "../src/lib/types.ts";
import {
  cleanTitle,
  foldText,
  hasExactTimingMatch,
  isStrictTrackMatch,
  parseYouTubeMusicSearch,
  pickBestMatch,
  scoreTrackCandidate,
  stripFeatTag,
  takeUniqueTracks,
} from "./music-parsers.ts";
import {
  proxyDirectAudioResponse,
  resolveJioSaavnStream,
  resolveTidalStream,
  searchJioSaavnTracks,
  searchTidalTracks,
} from "./convx-providers.ts";

import {
  getInnerTubeVisitorData,
  markInnerTubeClientCooldown,
  resolveMetrolistAudio,
  resolveMetrolistVideo,
  WEB_REMIX_PROFILE,
  YT_ID_RE,
  type InnerTubeClientId,
} from "./innertube.ts";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";
const VISIONOS_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";

const SC_ID_RE = /^\d{3,20}$/;
const RANGE_HEADER_RE = /^bytes=\d*-\d*$/i;

export type NativeStreamKind = "mp4" | "mp3" | "hls" | "stream";

export type ResolvedNativeStream = {
  url: string | null;
  kind: NativeStreamKind | null;
  source: "youtube_vr" | "soundcloud" | "audius" | "tidal" | "jiosaavn" | "none";
  fallbackYtId?: string;
  quality?: StreamQualityMeta;
};

type ScTranscoding = {
  url?: string;
  preset?: string;
  snipped?: boolean;
  format?: { protocol?: string; mime_type?: string };
};

type ScTrackRaw = {
  id?: unknown;
  title?: unknown;
  duration?: unknown;
  full_duration?: unknown;
  policy?: unknown;
  artwork_url?: unknown;
  publisher_metadata?: { artist?: unknown };
  user?: { name?: unknown; username?: unknown; avatar_url?: unknown; verified?: unknown };
  media?: { transcodings?: unknown };
};

type AudiusTrackRaw = {
  id?: unknown;
  title?: unknown;
  duration?: unknown;
  is_streamable?: unknown;
  user?: { name?: unknown; handle?: unknown };
  artwork?: { "480x480"?: unknown; "150x150"?: unknown };
};

const AUDIUS_ID_RE = /^[A-Za-z0-9]{4,32}$/;

let scClientIdCache: { value: string; at: number } | null = null;
const ytDirectCache = new Map<
  string,
  {
    at: number;
    url: string;
    mimeType: string;
    contentLength?: string;
    userAgent?: string;
    clientId?: InnerTubeClientId | "PIPED" | "INVIDIOUS";
    isHls?: boolean;
  }
>();
const scStreamCache = new Map<string, { at: number; url: string; kind: "mp3" | "hls" }>();
const resolvedStreamCache = new Map<string, { at: number; value: ResolvedNativeStream }>();

const SC_CLIENT_TTL_MS = 6 * 60 * 60 * 1000;
const STREAM_TTL_MS = 12 * 60 * 1000;

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 4500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function getSoundCloudClientId(forceRefresh = false): Promise<string | null> {
  if (!forceRefresh && scClientIdCache && Date.now() - scClientIdCache.at < SC_CLIENT_TTL_MS) {
    return scClientIdCache.value;
  }
  try {
    const htmlRes = await fetchWithTimeout("https://soundcloud.com", {
      headers: { "user-agent": BROWSER_UA, accept: "text/html" },
    }, 3500);
    if (!htmlRes.ok) return scClientIdCache?.value ?? null;
    const html = await htmlRes.text();
    const scriptUrls = [...html.matchAll(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js/g)].map((m) => m[0]);
    for (const scriptUrl of scriptUrls.slice(-10).reverse()) {
      try {
        const jsRes = await fetchWithTimeout(scriptUrl, { headers: { "user-agent": BROWSER_UA } }, 3000);
        if (!jsRes.ok) continue;
        const js = await jsRes.text();
        const match = js.match(/client_id\s*[:=]\s*["']([a-zA-Z0-9]{20,40})["']/);
        if (match?.[1]) {
          scClientIdCache = { value: match[1], at: Date.now() };
          return match[1];
        }
      } catch {
        /* try next bundle */
      }
    }
  } catch {
    /* ignore */
  }
  return scClientIdCache?.value ?? null;
}

function upgradeScArtwork(raw: ScTrackRaw): string | undefined {
  const art = typeof raw.artwork_url === "string" && raw.artwork_url ? raw.artwork_url : undefined;
  const avatar = typeof raw.user?.avatar_url === "string" && raw.user.avatar_url ? raw.user.avatar_url : undefined;
  const base = art ?? avatar;
  if (!base) return undefined;
  return base.replace("-large.", "-t500x500.");
}

function extractPlayableScTranscodings(raw: ScTrackRaw): ScTranscoding[] {
  const list = Array.isArray(raw.media?.transcodings) ? raw.media.transcodings : [];
  return list.filter((entry): entry is ScTranscoding => {
    if (!entry || typeof entry !== "object") return false;
    const t = entry as ScTranscoding;
    if (t.snipped === true) return false;
    const proto = t.format?.protocol;
    if (proto !== "progressive" && proto !== "hls") return false;
    return typeof t.url === "string" && t.url.startsWith("https://api-v2.soundcloud.com/");
  });
}

function isPlayableScTrack(raw: ScTrackRaw): boolean {
  if (raw.policy === "SNIP" || raw.policy === "BLOCK") return false;
  const durSec = typeof raw.duration === "number" ? Math.round(raw.duration / 1000) : 0;
  const fullSec = typeof raw.full_duration === "number" ? Math.round(raw.full_duration / 1000) : 0;
  if (durSec < 35) return false;
  if (fullSec > 0 && durSec < fullSec * 0.85) return false;
  return extractPlayableScTranscodings(raw).length > 0;
}

function pickBestScTranscoding(list: ScTranscoding[]): { transcoding: ScTranscoding; kind: "mp3" | "hls" } | null {
  const progressive = list.find((t) => t.format?.protocol === "progressive");
  if (progressive) return { transcoding: progressive, kind: "mp3" };

  const aac160 = list.find((t) => t.format?.protocol === "hls" && t.preset === "aac_160k");
  if (aac160) return { transcoding: aac160, kind: "hls" };

  const aac96 = list.find((t) => t.format?.protocol === "hls" && t.preset === "aac_96k");
  if (aac96) return { transcoding: aac96, kind: "hls" };

  const mp3Hls = list.find((t) => t.format?.protocol === "hls" && String(t.format?.mime_type ?? "").includes("mpeg"));
  if (mp3Hls) return { transcoding: mp3Hls, kind: "hls" };

  const nonOggHls = list.find(
    (t) => t.format?.protocol === "hls" && !String(t.format?.mime_type ?? "").includes("ogg"),
  );
  if (nonOggHls) return { transcoding: nonOggHls, kind: "hls" };

  const firstHls = list.find((t) => t.format?.protocol === "hls");
  if (firstHls) return { transcoding: firstHls, kind: "hls" };

  return null;
}

function mapScRawToTrack(raw: ScTrackRaw): Track | null {
  const idNum = typeof raw.id === "number" || typeof raw.id === "string" ? String(raw.id).trim() : "";
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!SC_ID_RE.test(idNum) || !title) return null;
  const pubArtist =
    typeof raw.publisher_metadata?.artist === "string" ? raw.publisher_metadata.artist.trim() : "";
  const userArtist =
    (typeof raw.user?.username === "string" && raw.user.username.trim()) ||
    (typeof raw.user?.name === "string" && raw.user.name.trim()) ||
    "";
  const artist = pubArtist || userArtist || "SoundCloud";
  const duration = typeof raw.duration === "number" ? Math.round(raw.duration / 1000) : 0;
  return {
    id: `sc:${idNum}`,
    title,
    artist,
    duration,
    engine: "stream",
    streamUrl: `/api/stream?sc=${idNum}`,
    artworkUrl: upgradeScArtwork(raw),
  };
}

async function fetchScSearchRaw(query: string, limit = 16, timeoutMs = 3000): Promise<ScTrackRaw[]> {
  let clientId = await getSoundCloudClientId(false);
  if (!clientId) return [];
  const run = async (cid: string) =>
    fetchWithTimeout(
      `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&client_id=${encodeURIComponent(cid)}&limit=${limit}&linked_partitioning=1`,
      { headers: { "user-agent": BROWSER_UA, accept: "application/json" } },
      timeoutMs,
    );
  let res = await run(clientId);
  if (res.status === 401 || res.status === 403) {
    clientId = await getSoundCloudClientId(true);
    if (!clientId) return [];
    res = await run(clientId);
  }
  if (!res.ok) return [];
  const data = (await res.json()) as { collection?: unknown };
  return Array.isArray(data.collection) ? (data.collection as ScTrackRaw[]) : [];
}

export async function searchSoundCloudTracks(query: string, limit = 16): Promise<Track[]> {
  try {
    const rawRows = await fetchScSearchRaw(query, Math.min(25, Math.max(limit + 6, 16)), 3500);
    const mapped: Track[] = [];
    for (const row of rawRows) {
      if (!isPlayableScTrack(row)) continue;
      const track = mapScRawToTrack(row);
      if (track) mapped.push(track);
    }
    return takeUniqueTracks(mapped, limit);
  } catch {
    return [];
  }
}

export function buildAudiusStreamUrl(audiusId: string): string {
  return `https://api.audius.co/v1/tracks/${encodeURIComponent(audiusId)}/stream?app_name=BYMONTA`;
}

export async function searchAudiusTracks(query: string, limit = 8): Promise<Track[]> {
  try {
    const res = await fetchWithTimeout(
      `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=BYMONTA`,
      { headers: { accept: "application/json", "user-agent": BROWSER_UA } },
      3500,
    );
    if (!res.ok) return [];
    const body = (await res.json()) as { data?: unknown };
    const rows = Array.isArray(body.data) ? (body.data as AudiusTrackRaw[]) : [];
    const mapped: Track[] = [];
    for (const row of rows) {
      if (!row || row.is_streamable === false) continue;
      const rawId = typeof row.id === "string" ? row.id.trim() : "";
      const title = typeof row.title === "string" ? row.title.trim() : "";
      const duration = typeof row.duration === "number" ? Math.round(row.duration) : 0;
      if (!AUDIUS_ID_RE.test(rawId) || !title || duration < 30 || duration > 900) continue;
      const artist =
        (typeof row.user?.name === "string" && row.user.name.trim()) ||
        (typeof row.user?.handle === "string" && row.user.handle.trim()) ||
        "Audius";
      const art480 = typeof row.artwork?.["480x480"] === "string" ? row.artwork["480x480"] : undefined;
      const art150 = typeof row.artwork?.["150x150"] === "string" ? row.artwork["150x150"] : undefined;
      mapped.push({
        id: `audius:${rawId}`,
        title,
        artist,
        duration,
        engine: "stream",
        streamUrl: buildAudiusStreamUrl(rawId),
        ...(art480 || art150 ? { artworkUrl: art480 || art150 } : {}),
      });
    }
    return takeUniqueTracks(mapped, limit);
  } catch {
    return [];
  }
}

async function resolveScTranscodingUrl(transcodingUrl: string): Promise<string | null> {
  let clientId = await getSoundCloudClientId(false);
  if (!clientId) return null;
  const run = async (cid: string) => {
    const sep = transcodingUrl.includes("?") ? "&" : "?";
    return fetchWithTimeout(`${transcodingUrl}${sep}client_id=${encodeURIComponent(cid)}`, {
      headers: { "user-agent": BROWSER_UA, accept: "application/json" },
    }, 4000);
  };
  let res = await run(clientId);
  if (res.status === 401 || res.status === 403) {
    clientId = await getSoundCloudClientId(true);
    if (!clientId) return null;
    res = await run(clientId);
  }
  if (!res.ok) return null;
  const json = (await res.json()) as { url?: unknown };
  return typeof json.url === "string" && json.url.startsWith("https://") ? json.url : null;
}

export async function resolveSoundCloudStreamById(scNumericId: string): Promise<{ url: string; kind: "mp3" | "hls" } | null> {
  if (!SC_ID_RE.test(scNumericId)) return null;
  const cached = scStreamCache.get(scNumericId);
  if (cached && Date.now() - cached.at < STREAM_TTL_MS) {
    return { url: cached.url, kind: cached.kind };
  }

  let clientId = await getSoundCloudClientId(false);
  if (!clientId) return null;

  const fetchTrack = async (cid: string) =>
    fetchWithTimeout(
      `https://api-v2.soundcloud.com/tracks/${encodeURIComponent(scNumericId)}?client_id=${encodeURIComponent(cid)}`,
      { headers: { "user-agent": BROWSER_UA, accept: "application/json" } },
      4000,
    );

  let res = await fetchTrack(clientId);
  if (res.status === 401 || res.status === 403) {
    clientId = await getSoundCloudClientId(true);
    if (!clientId) return null;
    res = await fetchTrack(clientId);
  }
  if (!res.ok) return null;

  const raw = (await res.json()) as ScTrackRaw;
  if (!isPlayableScTrack(raw)) return null;
  const picked = pickBestScTranscoding(extractPlayableScTranscodings(raw));
  if (!picked?.transcoding.url) return null;

  const url = await resolveScTranscodingUrl(picked.transcoding.url);
  if (!url) return null;

  scStreamCache.set(scNumericId, { at: Date.now(), url, kind: picked.kind });
  return { url, kind: picked.kind };
}

export async function resolveYouTubeDirectAudio(
  videoId: string,
  forceRefresh = false,
): Promise<{
  url: string;
  mimeType: string;
  contentLength?: string;
  userAgent?: string;
  clientId?: InnerTubeClientId | "PIPED" | "INVIDIOUS";
  isHls?: boolean;
} | null> {
  if (!YT_ID_RE.test(videoId)) return null;
  if (!forceRefresh) {
    const cached = ytDirectCache.get(videoId);
    if (cached && Date.now() - cached.at < STREAM_TTL_MS) {
      return {
        url: cached.url,
        mimeType: cached.mimeType,
        contentLength: cached.contentLength,
        userAgent: cached.userAgent,
        clientId: cached.clientId,
        isHls: cached.isHls,
      };
    }
  }

  try {
    const resolved = await resolveMetrolistAudio(videoId);
    if (!resolved) return null;
    const entry = {
      at: Date.now(),
      url: resolved.url,
      mimeType: resolved.mimeType,
      contentLength: resolved.contentLength,
      userAgent: resolved.userAgent,
      clientId: resolved.clientId,
      isHls: resolved.isHls,
    };
    ytDirectCache.set(videoId, entry);
    return {
      url: entry.url,
      mimeType: entry.mimeType,
      contentLength: entry.contentLength,
      userAgent: entry.userAgent,
      clientId: entry.clientId,
      isHls: entry.isHls,
    };
  } catch {
    return null;
  }
}

function buildSearchTextVariants(title: string, artist: string): {
  cleaned: string;
  stripped: string;
  baseTitle: string;
  cleanArtist: string;
  primaryArtist: string;
  isKnownArtist: boolean;
} {
  const cleaned = cleanTitle(title)
    .replace(/[^\p{L}\p{N}\s'&-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const stripped = stripFeatTag(title)
    .replace(/[^\p{L}\p{N}\s'&-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const cleanArtist = artist
    .replace(/[^\p{L}\p{N}\s'&-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const primaryArtist = artist
    .split(/[,/&]|\b(?:ft\.?|feat\.?|featuring|with|con|x)\b/i)[0]
    ?.replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim() ?? "";
  const isKnownArtist =
    Boolean(cleanArtist) && !/^(youtube|youtube music|audius|soundcloud|desconocido)$/i.test(cleanArtist);

  return {
    cleaned,
    stripped,
    baseTitle: stripped || cleaned,
    cleanArtist,
    primaryArtist: primaryArtist && primaryArtist !== cleanArtist ? primaryArtist : "",
    isKnownArtist,
  };
}

function withSoftTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

async function findYouTubeMusicMatchId(title: string, artist: string, durationSec?: number): Promise<string | null> {
  const { baseTitle, cleanArtist, isKnownArtist } = buildSearchTextVariants(title, artist);
  const query = isKnownArtist ? `${baseTitle} ${cleanArtist}` : baseTitle;
  if (!query) return null;
  try {
    const visitorData = await getInnerTubeVisitorData(false).catch(() => null);
    const res = await fetchWithTimeout(
      "https://music.youtube.com/youtubei/v1/search?prettyPrint=false",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": WEB_REMIX_PROFILE.userAgent,
          "x-youtube-client-name": WEB_REMIX_PROFILE.xClientName,
          "x-youtube-client-version": WEB_REMIX_PROFILE.xClientVersion,
          ...(visitorData ? { "x-goog-visitor-id": visitorData } : {}),
          origin: "https://music.youtube.com",
          referer: "https://music.youtube.com/",
        },
        body: JSON.stringify({
          context: {
            client: {
              ...WEB_REMIX_PROFILE.client,
              ...(visitorData ? { visitorData } : {}),
            },
          },
          query,
          params: "EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D",
        }),
      },
      2600,
    );
    if (!res.ok) return null;
    const payload = await res.json();
    const candidates = parseYouTubeMusicSearch(payload);
    if (!candidates.length) return null;
    const target = { title, artist: isKnownArtist ? cleanArtist : "", durationSec };
    const strict = candidates.filter((cand) => isStrictTrackMatch(target, cand));
    const best = strict.length > 0 ? pickBestMatch(target, strict) : pickBestMatch(target, candidates);
    return best?.id && YT_ID_RE.test(best.id) ? best.id : null;
  } catch {
    return null;
  }
}

async function findSoundCloudMatchStream(
  title: string,
  artist: string,
  durationSec?: number,
): Promise<{ url: string; kind: "mp3" | "hls"; duration: number } | null> {
  const { cleaned, baseTitle, cleanArtist, primaryArtist, isKnownArtist } = buildSearchTextVariants(title, artist);
  if (!cleaned && !baseTitle) return null;

  const primaryQueries: string[] = [];
  const pushPrimary = (q: string) => {
    const trimmed = q.replace(/\s+/g, " ").trim().slice(0, 120);
    if (trimmed && !primaryQueries.includes(trimmed)) primaryQueries.push(trimmed);
  };

  if (isKnownArtist) {
    pushPrimary(`${baseTitle} ${cleanArtist}`);
    if (primaryArtist) pushPrimary(`${baseTitle} ${primaryArtist}`);
  } else {
    pushPrimary(baseTitle);
  }

  const seenScIds = new Set<string>();
  const strictTarget = {
    title,
    artist: isKnownArtist ? cleanArtist : "",
    durationSec,
  };
  const artistFold = foldText(cleanArtist);

  const pickFromBatches = async (
    queries: string[],
  ): Promise<{ url: string; kind: "mp3" | "hls"; duration: number } | null> => {
    const settled = await Promise.allSettled(queries.map((q) => fetchScSearchRaw(q, 22, 2300)));
    const candidates: Array<{ raw: ScTrackRaw; track: Track; score: number }> = [];

    for (const entry of settled) {
      if (entry.status !== "fulfilled") continue;
      for (const row of entry.value) {
        if (!isPlayableScTrack(row)) continue;
        const track = mapScRawToTrack(row);
        if (!track || seenScIds.has(track.id)) continue;
        seenScIds.add(track.id);

        if (!isStrictTrackMatch(strictTarget, track)) continue;
        // Reject copyright-evading sped-up/slowed fan uploads when studio duration is known
        if (durationSec && durationSec > 0 && track.duration > 0 && !hasExactTimingMatch(durationSec, track.duration)) {
          continue;
        }

        let score = scoreTrackCandidate(
          { title: baseTitle, artist: cleanArtist, durationSec },
          track,
        );
        const uploaderFold = foldText(track.artist);
        if (isKnownArtist && artistFold && (uploaderFold.includes(artistFold) || artistFold.includes(uploaderFold))) {
          score += 45;
        }
        if (row.user?.verified === true) {
          score += 18;
        }
        if (durationSec && track.duration > 0) {
          score -= Math.abs(durationSec - track.duration) * 3;
        }
        candidates.push({ raw: row, track, score });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    for (const match of candidates.slice(0, 3)) {
      const picked = pickBestScTranscoding(extractPlayableScTranscodings(match.raw));
      if (!picked?.transcoding.url) continue;
      const url = await resolveScTranscodingUrl(picked.transcoding.url);
      if (url) {
        return { url, kind: picked.kind, duration: match.track.duration };
      }
    }
    return null;
  };

  const primaryHit = await pickFromBatches(primaryQueries.slice(0, 2));
  if (primaryHit) return primaryHit;

  if (isKnownArtist && baseTitle) {
    return pickFromBatches([baseTitle]);
  }
  return null;
}

async function findAudiusMatchStream(
  title: string,
  artist: string,
  durationSec?: number,
): Promise<{ url: string; kind: "mp3"; duration: number } | null> {
  const { baseTitle, cleanArtist, primaryArtist, isKnownArtist } = buildSearchTextVariants(title, artist);
  if (!baseTitle) return null;

  const queries: string[] = [];
  const pushQuery = (q: string) => {
    const trimmed = q.replace(/\s+/g, " ").trim().slice(0, 120);
    if (trimmed && !queries.includes(trimmed)) queries.push(trimmed);
  };
  if (isKnownArtist) {
    pushQuery(`${baseTitle} ${cleanArtist}`);
    if (primaryArtist) pushQuery(`${baseTitle} ${primaryArtist}`);
  }
  pushQuery(baseTitle);

  const strictTarget = {
    title,
    artist: isKnownArtist ? cleanArtist : "",
    durationSec,
  };
  const seenIds = new Set<string>();
  const candidates: Array<{ track: Track; score: number }> = [];

  for (const q of queries.slice(0, 2)) {
    const rows = await searchAudiusTracks(q, 12);
    for (const track of rows) {
      if (seenIds.has(track.id) || !track.streamUrl) continue;
      seenIds.add(track.id);
      if (!isStrictTrackMatch(strictTarget, track)) continue;
      if (durationSec && durationSec > 0 && track.duration > 0 && !hasExactTimingMatch(durationSec, track.duration)) {
        continue;
      }
      let score = scoreTrackCandidate({ title: baseTitle, artist: cleanArtist, durationSec }, track);
      if (durationSec && track.duration > 0) {
        score -= Math.abs(durationSec - track.duration) * 3;
      }
      candidates.push({ track, score });
    }
    if (candidates.length > 0) break;
  }

  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0]?.track;
  if (!top?.streamUrl) return null;
  return { url: top.streamUrl, kind: "mp3", duration: top.duration };
}

function buildYoutubeQuality(mimeType?: string): StreamQualityMeta {
  const lower = String(mimeType ?? "").toLowerCase();
  const isOpus = lower.includes("opus") || lower.includes("webm");
  return {
    badge: isOpus ? "Opus" : "AAC HD",
    codec: isOpus ? "Opus" : "AAC-LC",
    bitrateKbps: isOpus ? 160 : 256,
    sampleRateHz: 48000,
    detail: isOpus ? "160 kbps · 48 kHz · Opus" : "256 kbps · 48 kHz · AAC",
    provider: "Convx InnerTube",
  };
}

const SOUNDCLOUD_QUALITY: StreamQualityMeta = {
  badge: "Opus",
  codec: "AAC / MP3",
  bitrateKbps: 256,
  sampleRateHz: 48000,
  detail: "256 kbps · 48 kHz · Direct",
  provider: "SoundCloud",
};

const AUDIUS_QUALITY: StreamQualityMeta = {
  badge: "MP3 HD",
  codec: "MP3",
  bitrateKbps: 320,
  sampleRateHz: 44100,
  detail: "320 kbps · 44.1 kHz · Stereo",
  provider: "Audius",
};

async function findTidalMatchTrack(
  title: string,
  artist: string,
  durationSec?: number,
): Promise<{ idNum: string; quality: StreamQualityMeta } | null> {
  const { baseTitle, cleanArtist, isKnownArtist } = buildSearchTextVariants(title, artist);
  const query = isKnownArtist ? `${baseTitle} ${cleanArtist}` : baseTitle;
  if (!query) return null;
  const rows = await searchTidalTracks(query, 8);
  if (!rows.length) return null;
  const target = { title, artist: isKnownArtist ? cleanArtist : "", durationSec };
  const strict = rows.filter((cand) => isStrictTrackMatch(target, cand));
  const best = strict.length > 0 ? pickBestMatch(target, strict) : null;
  if (!best?.id.startsWith("tidal:")) return null;
  const idNum = best.id.slice(6);
  const resolved = await resolveTidalStream(idNum);
  if (!resolved) return null;
  return { idNum, quality: resolved.quality };
}

async function findJioSaavnMatchTrack(
  title: string,
  artist: string,
  durationSec?: number,
): Promise<{ id: string; directUrl?: string; quality: StreamQualityMeta } | null> {
  const { baseTitle, cleanArtist, isKnownArtist } = buildSearchTextVariants(title, artist);
  const query = isKnownArtist ? `${baseTitle} ${cleanArtist}` : baseTitle;
  if (!query) return null;
  const rows = await searchJioSaavnTracks(query, 10);
  if (!rows.length) return null;
  const target = { title, artist: isKnownArtist ? cleanArtist : "", durationSec };
  const strict = rows.filter((cand) => isStrictTrackMatch(target, cand));
  const best = (strict.length > 0 ? pickBestMatch(target, strict) : null) as
    | (Track & { decryptedUrl?: string })
    | null;
  if (!best?.id.startsWith("saavn:")) return null;
  return {
    id: best.id.slice(6),
    ...(best.decryptedUrl ? { directUrl: best.decryptedUrl } : {}),
    quality: {
      badge: "320 kbps",
      codec: "AAC",
      bitrateKbps: 320,
      sampleRateHz: 44100,
      detail: "320 kbps · 44.1 kHz · M4A AAC",
      provider: "JioSaavn 320",
    },
  };
}

export async function resolveBestNativeStream(input: {
  id: string;
  title?: string;
  artist?: string;
  duration?: number;
  prefer?: PreferredAudioSource;
}): Promise<ResolvedNativeStream> {
  const id = input.id.trim();
  const title = (input.title ?? "").trim();
  const artist = (input.artist ?? "").trim();
  const duration = input.duration;
  const prefer: PreferredAudioSource = input.prefer === "soundcloud" ? "soundcloud" : "youtube";

  const cacheKey = `${prefer}::${id}::${title.toLowerCase()}::${artist.toLowerCase()}::${duration ?? 0}`;
  const cached = resolvedStreamCache.get(cacheKey);
  if (cached && Date.now() - cached.at < STREAM_TTL_MS) {
    return cached.value;
  }

  if (id.startsWith("tidal:")) {
    const tidalId = id.slice(6);
    const resolved = await withSoftTimeout(resolveTidalStream(tidalId), 2800, null);
    if (resolved) {
      const hit: ResolvedNativeStream = {
        url: `/api/stream?tidal=${encodeURIComponent(tidalId)}`,
        kind: "stream",
        source: "tidal",
        quality: resolved.quality,
      };
      resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
      return hit;
    }
  }

  if (id.startsWith("saavn:")) {
    const saavnId = id.slice(6);
    const resolved = await withSoftTimeout(resolveJioSaavnStream(saavnId), 3200, null);
    if (resolved) {
      const hit: ResolvedNativeStream = {
        url: resolved.url || `/api/stream?saavn=${encodeURIComponent(saavnId)}`,
        kind: "mp4",
        source: "jiosaavn",
        quality: resolved.quality,
      };
      resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
      return hit;
    }
  }

  if (id.startsWith("sc:")) {
    const scId = id.slice(3);
    if (prefer === "youtube" && title) {
      const ytMatchId = await withSoftTimeout(findYouTubeMusicMatchId(title, artist, duration), 2200, null);
      if (ytMatchId) {
        const ytDirect = await withSoftTimeout(resolveYouTubeDirectAudio(ytMatchId), 2400, null);
        if (ytDirect) {
          const hit: ResolvedNativeStream = {
            url: `/api/stream?yt=${encodeURIComponent(ytMatchId)}`,
            kind: "mp4",
            source: "youtube_vr",
            fallbackYtId: ytMatchId,
            quality: buildYoutubeQuality(ytDirect.mimeType),
          };
          resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
          return hit;
        }
      }
      const scDirect = await withSoftTimeout(resolveSoundCloudStreamById(scId), 2400, null);
      if (scDirect) {
        const hit: ResolvedNativeStream = {
          url: scDirect.url,
          kind: scDirect.kind,
          source: "soundcloud",
          quality: SOUNDCLOUD_QUALITY,
          ...(ytMatchId ? { fallbackYtId: ytMatchId } : {}),
        };
        resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
        return hit;
      }
      if (ytMatchId) {
        return { url: null, kind: null, source: "none", fallbackYtId: ytMatchId };
      }
    }

    const sc = await withSoftTimeout(resolveSoundCloudStreamById(scId), 2600, null);
    if (sc) {
      const hit: ResolvedNativeStream = {
        url: sc.url,
        kind: sc.kind,
        source: "soundcloud",
        quality: SOUNDCLOUD_QUALITY,
      };
      resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
      return hit;
    }
    if (title) {
      const [scAlt, ytMatchId, tidalAlt, saavnAlt, audAlt] = await Promise.all([
        withSoftTimeout(findSoundCloudMatchStream(title, artist, duration), 2200, null),
        withSoftTimeout(findYouTubeMusicMatchId(title, artist, duration), 2400, null),
        withSoftTimeout(findTidalMatchTrack(title, artist, duration), 2300, null),
        withSoftTimeout(findJioSaavnMatchTrack(title, artist, duration), 2100, null),
        withSoftTimeout(findAudiusMatchStream(title, artist, duration), 2000, null),
      ]);
      if (tidalAlt) {
        const hit: ResolvedNativeStream = {
          url: `/api/stream?tidal=${encodeURIComponent(tidalAlt.idNum)}`,
          kind: "stream",
          source: "tidal",
          quality: tidalAlt.quality,
          ...(ytMatchId ? { fallbackYtId: ytMatchId } : {}),
        };
        resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
        return hit;
      }
      if (prefer === "soundcloud" && scAlt) {
        return {
          url: scAlt.url,
          kind: scAlt.kind,
          source: "soundcloud",
          quality: SOUNDCLOUD_QUALITY,
          ...(ytMatchId ? { fallbackYtId: ytMatchId } : {}),
        };
      }
      if (ytMatchId) {
        const ytDirect = await withSoftTimeout(resolveYouTubeDirectAudio(ytMatchId), 2200, null);
        if (ytDirect) {
          return {
            url: `/api/stream?yt=${encodeURIComponent(ytMatchId)}`,
            kind: "mp4",
            source: "youtube_vr",
            fallbackYtId: ytMatchId,
            quality: buildYoutubeQuality(ytDirect.mimeType),
          };
        }
        if (scAlt) {
          return { url: scAlt.url, kind: scAlt.kind, source: "soundcloud", quality: SOUNDCLOUD_QUALITY, fallbackYtId: ytMatchId };
        }
        if (saavnAlt) {
          return {
            url: saavnAlt.directUrl ?? `/api/stream?saavn=${encodeURIComponent(saavnAlt.id)}`,
            kind: "mp4",
            source: "jiosaavn",
            quality: saavnAlt.quality,
            fallbackYtId: ytMatchId,
          };
        }
        if (audAlt) {
          return { url: audAlt.url, kind: audAlt.kind, source: "audius", quality: AUDIUS_QUALITY, fallbackYtId: ytMatchId };
        }
        return { url: null, kind: null, source: "none", fallbackYtId: ytMatchId };
      }
      if (scAlt) {
        return { url: scAlt.url, kind: scAlt.kind, source: "soundcloud", quality: SOUNDCLOUD_QUALITY };
      }
      if (saavnAlt) {
        return {
          url: saavnAlt.directUrl ?? `/api/stream?saavn=${encodeURIComponent(saavnAlt.id)}`,
          kind: "mp4",
          source: "jiosaavn",
          quality: saavnAlt.quality,
        };
      }
      if (audAlt) {
        return { url: audAlt.url, kind: audAlt.kind, source: "audius", quality: AUDIUS_QUALITY };
      }
    }
    return { url: null, kind: null, source: "none" };
  }

  if (id.startsWith("audius:")) {
    const audId = id.slice(7);
    if (AUDIUS_ID_RE.test(audId)) {
      return { url: buildAudiusStreamUrl(audId), kind: "mp3", source: "audius", quality: AUDIUS_QUALITY };
    }
    return { url: null, kind: null, source: "none" };
  }

  const ytLookupPromise = YT_ID_RE.test(id)
    ? Promise.resolve(id)
    : prefer === "youtube" && title
      ? withSoftTimeout(findYouTubeMusicMatchId(title, artist, duration), 2200, null)
      : Promise.resolve(null);

  const ytDirectPromise = ytLookupPromise.then((candId) =>
    candId ? withSoftTimeout(resolveYouTubeDirectAudio(candId), 2600, null) : null,
  );

  // Run all native providers in parallel from t=0 (do not block on YouTube search)
  const [ytCandidateId, ytRes, saavnRes, tidalRes, scRes, audRes] = await Promise.all([
    ytLookupPromise,
    ytDirectPromise,
    title ? withSoftTimeout(findJioSaavnMatchTrack(title, artist, duration), 3800, null) : Promise.resolve(null),
    title ? withSoftTimeout(findTidalMatchTrack(title, artist, duration), 2400, null) : Promise.resolve(null),
    title ? withSoftTimeout(findSoundCloudMatchStream(title, artist, duration), 2500, null) : Promise.resolve(null),
    title ? withSoftTimeout(findAudiusMatchStream(title, artist, duration), 2400, null) : Promise.resolve(null),
  ]);

  if (prefer === "youtube") {
    if (ytRes && ytCandidateId) {
      const hit: ResolvedNativeStream = {
        url: `/api/stream?yt=${encodeURIComponent(ytCandidateId)}`,
        kind: "mp4",
        source: "youtube_vr",
        fallbackYtId: ytCandidateId,
        quality: buildYoutubeQuality(ytRes.mimeType),
      };
      resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
      return hit;
    }
    if (tidalRes) {
      const hit: ResolvedNativeStream = {
        url: `/api/stream?tidal=${encodeURIComponent(tidalRes.idNum)}`,
        kind: "stream",
        source: "tidal",
        quality: tidalRes.quality,
        ...(ytCandidateId ? { fallbackYtId: ytCandidateId } : {}),
      };
      resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
      return hit;
    }
    if (saavnRes) {
      const hit: ResolvedNativeStream = {
        url: saavnRes.directUrl ?? `/api/stream?saavn=${encodeURIComponent(saavnRes.id)}`,
        kind: "mp4",
        source: "jiosaavn",
        quality: saavnRes.quality,
        ...(ytCandidateId ? { fallbackYtId: ytCandidateId } : {}),
      };
      resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
      return hit;
    }
    if (scRes) {
      const hit: ResolvedNativeStream = {
        url: scRes.url,
        kind: scRes.kind,
        source: "soundcloud",
        quality: SOUNDCLOUD_QUALITY,
        ...(ytCandidateId ? { fallbackYtId: ytCandidateId } : {}),
      };
      resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
      return hit;
    }
  } else {
    if (tidalRes) {
      const hit: ResolvedNativeStream = {
        url: `/api/stream?tidal=${encodeURIComponent(tidalRes.idNum)}`,
        kind: "stream",
        source: "tidal",
        quality: tidalRes.quality,
        ...(ytCandidateId ? { fallbackYtId: ytCandidateId } : {}),
      };
      resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
      return hit;
    }
    if (saavnRes) {
      const hit: ResolvedNativeStream = {
        url: saavnRes.directUrl ?? `/api/stream?saavn=${encodeURIComponent(saavnRes.id)}`,
        kind: "mp4",
        source: "jiosaavn",
        quality: saavnRes.quality,
        ...(ytCandidateId ? { fallbackYtId: ytCandidateId } : {}),
      };
      resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
      return hit;
    }
    if (scRes) {
      const hit: ResolvedNativeStream = {
        url: scRes.url,
        kind: scRes.kind,
        source: "soundcloud",
        quality: SOUNDCLOUD_QUALITY,
        ...(ytCandidateId ? { fallbackYtId: ytCandidateId } : {}),
      };
      resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
      return hit;
    }
    if (ytRes && ytCandidateId) {
      const hit: ResolvedNativeStream = {
        url: `/api/stream?yt=${encodeURIComponent(ytCandidateId)}`,
        kind: "mp4",
        source: "youtube_vr",
        fallbackYtId: ytCandidateId,
        quality: buildYoutubeQuality(ytRes.mimeType),
      };
      resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
      return hit;
    }
  }

  if (audRes) {
    const hit: ResolvedNativeStream = {
      url: audRes.url,
      kind: audRes.kind,
      source: "audius",
      quality: AUDIUS_QUALITY,
      ...(ytCandidateId ? { fallbackYtId: ytCandidateId } : {}),
    };
    resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
    return hit;
  }

  return {
    url: null,
    kind: null,
    source: "none",
    ...(ytCandidateId ? { fallbackYtId: ytCandidateId } : {}),
  };
}

export async function proxyTidalAudioResponse(tidalId: string, rangeHeader: string | null): Promise<Response> {
  const resolved = await resolveTidalStream(tidalId);
  if (!resolved) {
    return new Response("Tidal stream unavailable", { status: 404 });
  }
  return proxyDirectAudioResponse(resolved.url, resolved.mimeType, rangeHeader);
}

export async function proxyJioSaavnAudioResponse(saavnId: string, rangeHeader: string | null): Promise<Response> {
  const resolved = await resolveJioSaavnStream(saavnId);
  if (!resolved) {
    return new Response("JioSaavn stream unavailable", { status: 404 });
  }
  return proxyDirectAudioResponse(resolved.url, resolved.mimeType, rangeHeader);
}

export async function proxyYouTubeAudioResponse(videoId: string, rangeHeader: string | null): Promise<Response> {
  if (!YT_ID_RE.test(videoId)) {
    return new Response("Invalid track id", { status: 400 });
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const resolved = await resolveYouTubeDirectAudio(videoId, attempt > 0);
    if (!resolved) {
      return new Response("Stream unavailable", { status: 404 });
    }

    const headers: Record<string, string> = {
      "user-agent": resolved.userAgent ?? VISIONOS_UA,
    };
    if (rangeHeader && RANGE_HEADER_RE.test(rangeHeader.trim())) {
      headers.Range = rangeHeader.trim();
    }

    const upstream = await fetch(resolved.url, { headers });
    if (!upstream.ok && upstream.status !== 206) {
      ytDirectCache.delete(videoId);
      if (resolved.clientId && resolved.clientId !== "PIPED" && resolved.clientId !== "INVIDIOUS") {
        markInnerTubeClientCooldown(resolved.clientId, videoId, 90_000);
      }
      if (attempt === 0) continue;
      return new Response("Upstream stream error", { status: 502 });
    }

    const outHeaders = new Headers();
    outHeaders.set("Content-Type", upstream.headers.get("content-type") ?? resolved.mimeType ?? "audio/mp4");
    outHeaders.set("Accept-Ranges", upstream.headers.get("accept-ranges") ?? "bytes");
    outHeaders.set("Cache-Control", "no-store");
    const contentLength = upstream.headers.get("content-length") ?? resolved.contentLength;
    if (contentLength) outHeaders.set("Content-Length", contentLength);
    const contentRange = upstream.headers.get("content-range");
    if (contentRange) outHeaders.set("Content-Range", contentRange);

    return new Response(upstream.body, {
      status: upstream.status,
      headers: outHeaders,
    });
  }

  return new Response("Stream unavailable", { status: 404 });
}

const ytDirectVideoCache = new Map<
  string,
  {
    at: number;
    url: string;
    mimeType: string;
    contentLength?: string;
    userAgent?: string;
    clientId?: InnerTubeClientId | "PIPED" | "INVIDIOUS";
    isHls?: boolean;
  }
>();

export async function resolveYouTubeDirectVideo(
  videoId: string,
  forceRefresh = false,
): Promise<{
  url: string;
  mimeType: string;
  contentLength?: string;
  userAgent?: string;
  clientId?: InnerTubeClientId | "PIPED" | "INVIDIOUS";
  isHls?: boolean;
} | null> {
  if (!YT_ID_RE.test(videoId)) return null;
  if (!forceRefresh) {
    const cached = ytDirectVideoCache.get(videoId);
    if (cached && Date.now() - cached.at < STREAM_TTL_MS) {
      return {
        url: cached.url,
        mimeType: cached.mimeType,
        contentLength: cached.contentLength,
        userAgent: cached.userAgent,
        clientId: cached.clientId,
        isHls: cached.isHls,
      };
    }
  }

  const resolved = await resolveMetrolistVideo(videoId);
  if (!resolved) return null;
  const entry = {
    at: Date.now(),
    url: resolved.url,
    mimeType: resolved.mimeType,
    contentLength: resolved.contentLength,
    userAgent: resolved.userAgent,
    clientId: resolved.clientId,
    isHls: resolved.isHls,
  };
  ytDirectVideoCache.set(videoId, entry);
  return entry;
}

export async function proxyYouTubeVideoResponse(videoId: string, rangeHeader: string | null): Promise<Response> {
  if (!YT_ID_RE.test(videoId)) {
    return new Response("Invalid video id", { status: 400 });
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const resolved = await resolveYouTubeDirectVideo(videoId, attempt > 0);
    if (!resolved) {
      return new Response("Video stream unavailable", { status: 404 });
    }

    const headers: Record<string, string> = {
      "user-agent": resolved.userAgent ?? VISIONOS_UA,
    };
    if (rangeHeader && RANGE_HEADER_RE.test(rangeHeader.trim())) {
      headers.Range = rangeHeader.trim();
    }

    const upstream = await fetch(resolved.url, { headers });
    if (!upstream.ok && upstream.status !== 206) {
      ytDirectVideoCache.delete(videoId);
      if (resolved.clientId && resolved.clientId !== "PIPED" && resolved.clientId !== "INVIDIOUS") {
        markInnerTubeClientCooldown(resolved.clientId, videoId, 90_000);
      }
      if (attempt === 0) continue;
      return new Response("Upstream video error", { status: 502 });
    }

    const outHeaders = new Headers();
    outHeaders.set("Content-Type", upstream.headers.get("content-type") ?? resolved.mimeType ?? "video/mp4");
    outHeaders.set("Accept-Ranges", upstream.headers.get("accept-ranges") ?? "bytes");
    outHeaders.set("Cache-Control", "no-store");
    const contentLength = upstream.headers.get("content-length") ?? resolved.contentLength;
    if (contentLength) outHeaders.set("Content-Length", contentLength);
    const contentRange = upstream.headers.get("content-range");
    if (contentRange) outHeaders.set("Content-Range", contentRange);

    return new Response(upstream.body, {
      status: upstream.status,
      headers: outHeaders,
    });
  }

  return new Response("Video stream unavailable", { status: 404 });
}
