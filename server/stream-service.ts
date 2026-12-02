import type { Track } from "../src/lib/types.ts";
import {
  cleanTitle,
  foldText,
  isStrictTrackMatch,
  scoreTrackCandidate,
  stripFeatTag,
  takeUniqueTracks,
} from "./music-parsers.ts";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const OCULUS_VR_UA =
  "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";

const YT_ID_RE = /^[A-Za-z0-9_-]{10,12}$/;
const SC_ID_RE = /^\d{3,20}$/;
const RANGE_HEADER_RE = /^bytes=\d*-\d*$/i;

export type NativeStreamKind = "mp4" | "mp3" | "hls" | "stream";

export type ResolvedNativeStream = {
  url: string | null;
  kind: NativeStreamKind | null;
  source: "youtube_vr" | "soundcloud" | "audius" | "none";
};

type ScTranscoding = {
  url?: string;
  preset?: string;
  format?: { protocol?: string; mime_type?: string };
};

type ScTrackRaw = {
  id?: unknown;
  title?: unknown;
  duration?: unknown;
  full_duration?: unknown;
  policy?: unknown;
  artwork_url?: unknown;
  user?: { name?: unknown; username?: unknown; avatar_url?: unknown };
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
const ytDirectCache = new Map<string, { at: number; url: string; mimeType: string; contentLength?: string }>();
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
    }, 4500);
    if (!htmlRes.ok) return scClientIdCache?.value ?? null;
    const html = await htmlRes.text();
    const scriptUrls = [...html.matchAll(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js/g)].map((m) => m[0]);
    for (const scriptUrl of scriptUrls.slice(-6).reverse()) {
      try {
        const jsRes = await fetchWithTimeout(scriptUrl, { headers: { "user-agent": BROWSER_UA } }, 3500);
        if (!jsRes.ok) continue;
        const js = await jsRes.text();
        const match = js.match(/client_id\s*:\s*"([a-zA-Z0-9]{20,40})"/);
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

  const firstHls = list.find((t) => t.format?.protocol === "hls");
  if (firstHls) return { transcoding: firstHls, kind: "hls" };

  return null;
}

function mapScRawToTrack(raw: ScTrackRaw): Track | null {
  const idNum = typeof raw.id === "number" || typeof raw.id === "string" ? String(raw.id).trim() : "";
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!SC_ID_RE.test(idNum) || !title) return null;
  const artist =
    (typeof raw.user?.username === "string" && raw.user.username.trim()) ||
    (typeof raw.user?.name === "string" && raw.user.name.trim()) ||
    "SoundCloud";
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

async function fetchScSearchRaw(query: string, limit = 12): Promise<ScTrackRaw[]> {
  let clientId = await getSoundCloudClientId(false);
  if (!clientId) return [];
  const run = async (cid: string) =>
    fetchWithTimeout(
      `https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&client_id=${encodeURIComponent(cid)}&limit=${limit}`,
      { headers: { "user-agent": BROWSER_UA, accept: "application/json" } },
      4500,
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

export async function searchSoundCloudTracks(query: string, limit = 8): Promise<Track[]> {
  try {
    const rawRows = await fetchScSearchRaw(query, Math.min(25, Math.max(limit * 2, 12)));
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
): Promise<{ url: string; mimeType: string; contentLength?: string } | null> {
  if (!YT_ID_RE.test(videoId)) return null;
  const cached = ytDirectCache.get(videoId);
  if (cached && Date.now() - cached.at < STREAM_TTL_MS) {
    return { url: cached.url, mimeType: cached.mimeType, contentLength: cached.contentLength };
  }

  try {
    const res = await fetchWithTimeout(
      "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": OCULUS_VR_UA,
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: "ANDROID_VR",
              clientVersion: "1.60.19",
              deviceMake: "Oculus",
              deviceModel: "Quest 3",
              osName: "Android",
              osVersion: "12L",
              androidSdkVersion: 32,
              hl: "es",
              gl: "ES",
            },
          },
          videoId,
        }),
      },
      2600,
    );

    if (!res.ok) return null;
    const payload = (await res.json()) as {
      playabilityStatus?: { status?: string };
      streamingData?: {
        adaptiveFormats?: Array<{
          itag?: number;
          url?: string;
          mimeType?: string;
          bitrate?: number;
          contentLength?: string;
        }>;
      };
    };

    if (payload.playabilityStatus?.status !== "OK") return null;
    const formats = payload.streamingData?.adaptiveFormats ?? [];
    const mp4Formats = formats
      .filter((f) => typeof f.url === "string" && String(f.mimeType ?? "").startsWith("audio/mp4"))
      .sort((a, b) => {
        if (a.itag === 140) return -1;
        if (b.itag === 140) return 1;
        return (b.bitrate ?? 0) - (a.bitrate ?? 0);
      });

    const chosen = mp4Formats[0];
    if (!chosen?.url) return null;

    // Verify stream responds cleanly to Range requests before committing to it
    const probe = await fetchWithTimeout(
      chosen.url,
      { headers: { Range: "bytes=0-1", "user-agent": OCULUS_VR_UA } },
      2500,
    );
    if (!probe.ok && probe.status !== 206) return null;

    const entry = {
      at: Date.now(),
      url: chosen.url,
      mimeType: "audio/mp4",
      contentLength: chosen.contentLength,
    };
    ytDirectCache.set(videoId, entry);
    return { url: entry.url, mimeType: entry.mimeType, contentLength: entry.contentLength };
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

async function findSoundCloudMatchStream(
  title: string,
  artist: string,
  durationSec?: number,
): Promise<{ url: string; kind: "mp3" | "hls" } | null> {
  const { cleaned, baseTitle, cleanArtist, primaryArtist, isKnownArtist } = buildSearchTextVariants(title, artist);
  if (!cleaned && !baseTitle) return null;

  const queries: string[] = [];
  const pushQuery = (q: string) => {
    const trimmed = q.replace(/\s+/g, " ").trim().slice(0, 120);
    if (trimmed && !queries.includes(trimmed)) queries.push(trimmed);
  };

  if (isKnownArtist) {
    pushQuery(`${baseTitle} ${cleanArtist}`);
    if (primaryArtist) pushQuery(`${baseTitle} ${primaryArtist}`);
    if (cleaned !== baseTitle) pushQuery(`${cleaned} ${cleanArtist}`);
    pushQuery(baseTitle);
  } else {
    pushQuery(baseTitle);
  }

  const seenScIds = new Set<string>();
  const strictTarget = {
    title,
    artist: isKnownArtist ? cleanArtist : "",
    durationSec,
  };
  const artistFold = foldText(cleanArtist);

  for (const q of queries) {
    const rawRows = await fetchScSearchRaw(q, 25);
    const candidates: Array<{ raw: ScTrackRaw; track: Track; score: number }> = [];

    for (const row of rawRows) {
      if (!isPlayableScTrack(row)) continue;
      const track = mapScRawToTrack(row);
      if (!track || seenScIds.has(track.id)) continue;
      seenScIds.add(track.id);

      // Ironclad exact-song gate: NEVER play a different song, remix, speed-up, or cover
      if (!isStrictTrackMatch(strictTarget, track)) continue;

      let score = scoreTrackCandidate(
        { title: baseTitle, artist: cleanArtist, durationSec },
        track,
      );
      const uploaderFold = foldText(track.artist);
      if (isKnownArtist && artistFold && (uploaderFold.includes(artistFold) || artistFold.includes(uploaderFold))) {
        score += 45;
      }
      if (durationSec && track.duration > 0) {
        score -= Math.abs(durationSec - track.duration) * 2;
      }
      candidates.push({ raw: row, track, score });
    }

    candidates.sort((a, b) => b.score - a.score);
    for (const match of candidates.slice(0, 3)) {
      const picked = pickBestScTranscoding(extractPlayableScTranscodings(match.raw));
      if (!picked?.transcoding.url) continue;
      const url = await resolveScTranscodingUrl(picked.transcoding.url);
      if (url) {
        return { url, kind: picked.kind };
      }
    }
  }
  return null;
}

async function findAudiusMatchStream(
  title: string,
  artist: string,
  durationSec?: number,
): Promise<{ url: string; kind: "mp3" } | null> {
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
      let score = scoreTrackCandidate({ title: baseTitle, artist: cleanArtist, durationSec }, track);
      if (durationSec && track.duration > 0) {
        score -= Math.abs(durationSec - track.duration) * 2;
      }
      candidates.push({ track, score });
    }
    if (candidates.length > 0) break;
  }

  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0]?.track;
  if (!top?.streamUrl) return null;
  return { url: top.streamUrl, kind: "mp3" };
}

export async function resolveBestNativeStream(input: {
  id: string;
  title?: string;
  artist?: string;
  duration?: number;
}): Promise<ResolvedNativeStream> {
  const id = input.id.trim();
  const title = (input.title ?? "").trim();
  const artist = (input.artist ?? "").trim();
  const duration = input.duration;

  if (id.startsWith("sc:")) {
    const scId = id.slice(3);
    const sc = await resolveSoundCloudStreamById(scId);
    if (sc) {
      return { url: sc.url, kind: sc.kind, source: "soundcloud" };
    }
    return { url: null, kind: null, source: "none" };
  }

  if (id.startsWith("audius:")) {
    const audId = id.slice(7);
    if (AUDIUS_ID_RE.test(audId)) {
      return { url: buildAudiusStreamUrl(audId), kind: "mp3", source: "audius" };
    }
    return { url: null, kind: null, source: "none" };
  }

  const cacheKey = `${id}::${title.toLowerCase()}::${artist.toLowerCase()}::${duration ?? 0}`;
  const cached = resolvedStreamCache.get(cacheKey);
  if (cached && Date.now() - cached.at < STREAM_TTL_MS) {
    return cached.value;
  }

  if (YT_ID_RE.test(id)) {
    const ytDirect = await resolveYouTubeDirectAudio(id);
    if (ytDirect) {
      const hit: ResolvedNativeStream = {
        url: `/api/stream?yt=${encodeURIComponent(id)}`,
        kind: "mp4",
        source: "youtube_vr",
      };
      resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
      return hit;
    }
  }

  if (title) {
    const [scRes, audRes] = await Promise.allSettled([
      findSoundCloudMatchStream(title, artist, duration),
      findAudiusMatchStream(title, artist, duration),
    ]);
    const sc = scRes.status === "fulfilled" ? scRes.value : null;
    if (sc) {
      const hit: ResolvedNativeStream = {
        url: sc.url,
        kind: sc.kind,
        source: "soundcloud",
      };
      resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
      return hit;
    }
    const aud = audRes.status === "fulfilled" ? audRes.value : null;
    if (aud) {
      const hit: ResolvedNativeStream = {
        url: aud.url,
        kind: aud.kind,
        source: "audius",
      };
      resolvedStreamCache.set(cacheKey, { at: Date.now(), value: hit });
      return hit;
    }
  }

  return { url: null, kind: null, source: "none" };
}

export async function proxyYouTubeAudioResponse(videoId: string, rangeHeader: string | null): Promise<Response> {
  if (!YT_ID_RE.test(videoId)) {
    return new Response("Invalid track id", { status: 400 });
  }
  const resolved = await resolveYouTubeDirectAudio(videoId);
  if (!resolved) {
    return new Response("Stream unavailable", { status: 404 });
  }

  const headers: Record<string, string> = {
    "user-agent": OCULUS_VR_UA,
  };
  if (rangeHeader && RANGE_HEADER_RE.test(rangeHeader.trim())) {
    headers.Range = rangeHeader.trim();
  }

  const upstream = await fetch(resolved.url, { headers });
  if (!upstream.ok && upstream.status !== 206) {
    ytDirectCache.delete(videoId);
    return new Response("Upstream stream error", { status: 502 });
  }

  const outHeaders = new Headers();
  outHeaders.set("Content-Type", upstream.headers.get("content-type") ?? "audio/mp4");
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
