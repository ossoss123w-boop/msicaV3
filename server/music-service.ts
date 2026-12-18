import type { PreferredAudioSource } from "../src/lib/playback-logic.ts";
import { searchCatalog, TRACKS } from "../src/lib/catalog.ts";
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
} from "../src/lib/types.ts";
import {
  cleanTitle,
  detectTransferInput,
  foldText,
  isStrictTrackMatch,
  isUnwantedVariant,
  parseAppleMusicHtml,
  parseM3uOrTextTracklist,
  parseSoundCloudPlaylistHtml,
  parseSpotifyEmbed,
  parseSpotifyPathfinderPage,
  parseSpotifyUrl,
  parseYouTubeHtmlSearch,
  parseYouTubeMusicSearch,
  parseYouTubePlaylistHtml,
  pickBestMatch,
  rankSearchResults,
  scoreTrackCandidate,
  splitCredit,
  stripFeatTag,
  takeUniqueTracks,
  type SpotifyTrackInput,
} from "./music-parsers.ts";
import {
  resolveBestNativeStream,
  searchAudiusTracks,
  searchSoundCloudTracks,
  resolveYouTubeDirectVideo,
} from "./stream-service.ts";
import { searchJioSaavnTracks, searchTidalTracks } from "./convx-providers.ts";
import {
  buildBroadVideoFallbackQuery,
  buildOfficialVideoQueries,
  parseRawYouTubeVideoSearch,
  pickBestOfficialMusicVideo,
  type RawYouTubeVideoCandidate,
} from "./video-resolver.ts";
import { resolveBestLyricsAcrossProviders } from "./lyrics-providers.ts";
import { getInnerTubeVisitorData, WEB_REMIX_PROFILE } from "./innertube.ts";

const YT_MUSIC_API = "https://music.youtube.com/youtubei/v1/search?prettyPrint=false";
const SPOTIFY_PATHFINDER = "https://api-partner.spotify.com/pathfinder/v1/query";
const SPOTIFY_PLAYLIST_HASH = "b39f62e9b566aa849b1780927de1450f47e02c54abf1e66e513f96e849591e41";
const PIPED_FALLBACKS = ["https://api.piped.private.coffee"];
const INVIDIOUS_FALLBACKS = ["https://invidious.materialio.us"];

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";
const YT_CONSENT_COOKIE =
  "SOCS=CAISNQgDEitib3FfaWRlbnRpdHlmcm9udGVuZHVpc2VydmVyXzIwMjMxMTE0LjA3X3AwGgJlbiADGgYIgJnPqwY; CONSENT=YES+cb";

const MAX_SPOTIFY_TRACKS = 500;
const CACHE_TTL_MS = 10 * 60 * 1000;

const searchCache = new Map<string, { at: number; body: SearchResponse }>();
const trackMatchCache = new Map<string, { at: number; track: Track | null }>();
const trendingCacheBySource = new Map<PreferredAudioSource, { at: number; tracks: Track[] }>();

async function readJson(url: string, signal: AbortSignal, init?: RequestInit) {
  const response = await fetch(url, {
    ...init,
    signal,
    headers: {
      accept: "application/json",
      "user-agent": BROWSER_UA,
      ...(init?.headers ?? {}),
    },
  });
  if (!response.ok) throw new Error(String(response.status));
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("json")) throw new Error("not-json");
  return response.json();
}

const warmedTrackIds = new Set<string>();

function warmTracksInBackground(tracks: Track[], preferSource: PreferredAudioSource = "youtube") {
  const pending = tracks
    .filter((t) => !t.streamUrl?.startsWith("https://") && !warmedTrackIds.has(t.id))
    .slice(0, 10);
  if (pending.length === 0) return;
  for (const t of pending) warmedTrackIds.add(t.id);
  if (warmedTrackIds.size > 500) warmedTrackIds.clear();
  let cursor = 0;
  const workers = Array.from({ length: Math.min(3, pending.length) }, async () => {
    while (cursor < pending.length) {
      const track = pending[cursor++];
      if (!track) continue;
      await resolveBestNativeStream({
        id: track.id,
        title: track.title,
        artist: track.artist,
        duration: track.duration || undefined,
        prefer: preferSource,
      }).catch(() => undefined);
    }
  });
  void Promise.all(workers);
}

const softRace = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([p, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);

async function attachDirectStreams(
  tracks: Track[],
  preferSource: PreferredAudioSource = "youtube",
  maxCount = 6,
  timeoutMs = 1600,
): Promise<Track[]> {
  const head = tracks.slice(0, maxCount);
  const resolved = await Promise.all(
    head.map(async (track) => {
      if (track.streamUrl?.startsWith("https://")) return track;
      const hit = await softRace(
        resolveBestNativeStream({
          id: track.id,
          title: track.title,
          artist: track.artist,
          duration: track.duration || undefined,
          prefer: preferSource,
        }).catch(() => null),
        timeoutMs,
        null,
      );
      if (hit?.url && hit.url.startsWith("https://") && hit.kind !== "hls") {
        warmedTrackIds.add(track.id);
        return { ...track, streamUrl: hit.url };
      }
      return track;
    }),
  );
  return [...resolved, ...tracks.slice(maxCount)];
}

export async function fetchDiscoverTracks(preferSource: PreferredAudioSource = "youtube"): Promise<Track[]> {
  const cached = trendingCacheBySource.get(preferSource);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.tracks;
  }
  try {
    const [scEs, scHits, ytEs, ytGlobal] = await Promise.all([
      searchSoundCloudTracks("Quevedo Beny Jr Morad", 12),
      searchSoundCloudTracks("Saiko Myke Towers Bad Bunny", 12),
      searchYouTubeMusic("Quevedo Bad Bunny Feid Myke Towers", true),
      searchYouTubeMusic("The Weeknd Dua Lipa Billie Eilish Travis Scott", true),
    ]);
    const cleanSc = (list: Track[]) =>
      list.filter((item) => !isUnwantedVariant("", item.title, item.artist));
    const scPool1 = cleanSc(scEs);
    const scPool2 = cleanSc(scHits);

    const mixed: Track[] = [];
    const maxLen = Math.max(scPool1.length, scPool2.length, ytEs.length, ytGlobal.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (preferSource === "soundcloud") {
        if (scPool1[i]) mixed.push(scPool1[i]!);
        if (scPool2[i]) mixed.push(scPool2[i]!);
        if (ytEs[i]) mixed.push(ytEs[i]!);
        if (ytGlobal[i]) mixed.push(ytGlobal[i]!);
      } else {
        if (ytEs[i]) mixed.push(ytEs[i]!);
        if (ytGlobal[i]) mixed.push(ytGlobal[i]!);
        if (scPool1[i]) mixed.push(scPool1[i]!);
        if (scPool2[i]) mixed.push(scPool2[i]!);
      }
    }
    const rawTracks = takeUniqueTracks(mixed, 18);
    if (rawTracks.length > 0) {
      const tracks = await attachDirectStreams(rawTracks, preferSource, 8, 1600);
      trendingCacheBySource.set(preferSource, { at: Date.now(), tracks });
      warmTracksInBackground(tracks, preferSource);
      return tracks;
    }
  } catch {
    /* fallback below */
  }
  return cached?.tracks ?? TRACKS.slice(0, 18);
}

export const fetchAudiusTrending = fetchDiscoverTracks;

async function searchYouTubeMusic(query: string, songsOnly = true): Promise<Track[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const visitorData = await getInnerTubeVisitorData(false).catch(() => null);
    const body: Record<string, unknown> = {
      context: {
        client: {
          ...WEB_REMIX_PROFILE.client,
          ...(visitorData ? { visitorData } : {}),
        },
      },
      query,
    };
    if (songsOnly) {
      body.params = "EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D";
    }
    const payload = await readJson(YT_MUSIC_API, controller.signal, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": WEB_REMIX_PROFILE.userAgent,
        "x-youtube-client-name": WEB_REMIX_PROFILE.xClientName,
        "x-youtube-client-version": WEB_REMIX_PROFILE.xClientVersion,
        ...(visitorData ? { "x-goog-visitor-id": visitorData } : {}),
        origin: "https://music.youtube.com",
        referer: "https://music.youtube.com/",
        cookie: YT_CONSENT_COOKIE,
      },
      body: JSON.stringify(body),
    });
    const parsed = parseYouTubeMusicSearch(payload);
    if (parsed.length > 0 || !songsOnly) return parsed;
    return await searchYouTubeMusic(query, false);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function searchYouTubeHtml(query: string): Promise<Track[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const response = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, {
      signal: controller.signal,
      headers: {
        "user-agent": BROWSER_UA,
        "accept-language": "es-ES,es;q=0.9,en;q=0.8",
        cookie: YT_CONSENT_COOKIE,
      },
    });
    if (!response.ok) return [];
    const html = await response.text();
    return parseYouTubeHtmlSearch(html);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function searchPipedOrInvidiousFallback(query: string): Promise<Track[]> {
  for (const base of PIPED_FALLBACKS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const data = (await readJson(
        `${base}/search?q=${encodeURIComponent(query)}&filter=videos`,
        controller.signal,
      )) as { items?: unknown };
      const items = Array.isArray(data.items) ? data.items : [];
      const tracks: Track[] = [];
      for (const row of items) {
        if (!row || typeof row !== "object") continue;
        const item = row as Record<string, unknown>;
        if (item.type !== "stream" || typeof item.url !== "string" || typeof item.title !== "string") continue;
        const id = new URL(item.url, "https://piped.video").searchParams.get("v");
        if (!id) continue;
        const author = typeof item.uploaderName === "string" ? item.uploaderName : "YouTube";
        const credit = splitCredit(item.title, author);
        const duration = typeof item.duration === "number" ? item.duration : 0;
        tracks.push({ id, title: credit.title, artist: credit.artist, duration, engine: "youtube" });
      }
      const taken = takeUniqueTracks(tracks, 20);
      if (taken.length > 0) return taken;
    } catch {
      /* continue */
    } finally {
      clearTimeout(timer);
    }
  }

  for (const base of INVIDIOUS_FALLBACKS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const data = await readJson(`${base}/api/v1/search?q=${encodeURIComponent(query)}&type=video`, controller.signal);
      if (!Array.isArray(data)) continue;
      const tracks: Track[] = [];
      for (const row of data) {
        if (!row || typeof row !== "object") continue;
        const item = row as Record<string, unknown>;
        if (item.type !== "video" || item.liveNow === true) continue;
        if (typeof item.videoId !== "string" || typeof item.title !== "string") continue;
        const author = typeof item.author === "string" ? item.author : "YouTube";
        const credit = splitCredit(item.title, author);
        const duration = typeof item.lengthSeconds === "number" ? item.lengthSeconds : 0;
        tracks.push({ id: item.videoId, title: credit.title, artist: credit.artist, duration, engine: "youtube" });
      }
      const taken = takeUniqueTracks(tracks, 20);
      if (taken.length > 0) return taken;
    } catch {
      /* continue */
    } finally {
      clearTimeout(timer);
    }
  }

  return [];
}

export async function runSearch(
  query: string,
  preferSource: PreferredAudioSource = "youtube",
): Promise<SearchResponse> {
  const key = `${preferSource}::${query.trim().toLowerCase()}`;
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.body;

  const withTimeout = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
    Promise.race([p, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);

  const [scTracks, ytMusicTracks, ytHtmlTracks, audiusTracks, tidalTracks, saavnTracks] = await Promise.all([
    searchSoundCloudTracks(query, 20),
    searchYouTubeMusic(query, true),
    searchYouTubeHtml(query),
    searchAudiusTracks(query, 8),
    withTimeout(searchTidalTracks(query, 8), 2600, []),
    withTimeout(searchJioSaavnTracks(query, 8), 2400, []),
  ]);

  let combined = rankSearchResults(
    query,
    {
      sc: scTracks,
      ytMusic: ytMusicTracks,
      ytHtml: ytHtmlTracks,
      audius: audiusTracks,
      tidal: tidalTracks,
      saavn: saavnTracks,
    },
    24,
    preferSource,
  );
  let source: SearchResponse["source"] =
    preferSource === "soundcloud"
      ? scTracks.length
        ? "soundcloud"
        : tidalTracks.length
          ? "tidal"
          : ytMusicTracks.length
            ? "youtube_music"
            : saavnTracks.length
              ? "saavn"
              : ytHtmlTracks.length
                ? "youtube"
                : audiusTracks.length
                  ? "audius"
                  : "local"
      : ytMusicTracks.length
        ? "youtube_music"
        : tidalTracks.length
          ? "tidal"
          : ytHtmlTracks.length
            ? "youtube"
            : scTracks.length
              ? "soundcloud"
              : saavnTracks.length
                ? "saavn"
                : audiusTracks.length
                  ? "audius"
                  : "local";

  if (combined.length === 0) {
    const fallback = await searchPipedOrInvidiousFallback(query);
    if (fallback.length > 0) {
      combined = rankSearchResults(query, { ytMusic: [], ytHtml: fallback, sc: [], audius: [] }, 24, preferSource);
      source = "piped";
    }
  }

  if (combined.length > 0) {
    const activeSources = [
      scTracks.length,
      ytMusicTracks.length,
      ytHtmlTracks.length,
      audiusTracks.length,
      tidalTracks.length,
      saavnTracks.length,
    ].filter((n) => n > 0).length;
    const body: SearchResponse = {
      results: combined,
      source: activeSources > 1 ? "mixed" : source,
    };
    searchCache.set(key, { at: Date.now(), body });
    return body;
  }

  const local = searchCatalog(query);
  return {
    results: local,
    source: "local",
    warning: local.length
      ? "Mostrando coincidencias del catálogo local."
      : "No se encontraron resultados para esa búsqueda.",
  };
}

async function resolveSpotifyTrack(
  target: SpotifyTrackInput,
  preferSource: PreferredAudioSource = "youtube",
): Promise<Track | null> {
  const baseTitle = stripFeatTag(target.title) || target.title.trim();
  const primaryArtist =
    target.artist.split(/[,/&]|\b(?:ft\.?|feat\.?|featuring|with|con|x)\b/i)[0]?.trim() ?? target.artist.trim();
  const query = `${target.title} ${target.artist}`.replace(/\s+/g, " ").trim().slice(0, 120);
  const cleanQuery = `${baseTitle} ${primaryArtist}`.replace(/\s+/g, " ").trim().slice(0, 120) || query;
  if (!query) return null;

  const cacheKey = `${preferSource}::${query.toLowerCase()}::${target.durationSec ?? 0}`;
  const cached = trackMatchCache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.track;

  const local = searchCatalog(query);
  const needleTitle = target.title.trim().toLowerCase();
  const exactLocal = local.find(
    (item) =>
      item.title.length > 2 &&
      item.title.toLowerCase() === needleTitle &&
      (!target.artist || item.artist.toLowerCase().includes(target.artist.toLowerCase().split(" ")[0] ?? "")),
  );
  if (exactLocal) {
    trackMatchCache.set(cacheKey, { at: Date.now(), track: exactLocal });
    return exactLocal;
  }

  const [scHits, ytMusicHits, audHits] = await Promise.all([
    searchSoundCloudTracks(cleanQuery, 12),
    searchYouTubeMusic(query, true),
    searchAudiusTracks(cleanQuery, 6),
  ]);

  let ytCandidates = ytMusicHits;
  if (ytCandidates.length === 0) {
    ytCandidates = await searchYouTubeHtml(query);
  }
  if (ytCandidates.length === 0 && scHits.length === 0 && audHits.length === 0) {
    ytCandidates = await searchPipedOrInvidiousFallback(query);
  }

  const strictYt = ytCandidates.filter((cand) => isStrictTrackMatch(target, cand));
  const bestYt =
    (strictYt.length > 0 ? pickBestMatch(target, strictYt) : pickBestMatch(target, ytCandidates)) ?? null;

  const strictNative = [...scHits, ...audHits].filter((cand) => isStrictTrackMatch(target, cand));
  const bestNative = strictNative.length > 0 ? pickBestMatch(target, strictNative) : null;

  if (preferSource === "youtube") {
    if (bestYt && (strictYt.length > 0 || !bestNative)) {
      const upgradedYt: Track = {
        ...bestYt,
        title: target.title.trim() || bestYt.title,
        artist: target.artist.trim() || bestYt.artist,
      };
      trackMatchCache.set(cacheKey, { at: Date.now(), track: upgradedYt });
      return upgradedYt;
    }
  }

  if (bestNative) {
    const upgraded: Track = {
      ...bestNative,
      title: target.title.trim(),
      artist: target.artist.trim() || bestNative.artist,
      artworkUrl: bestYt?.artworkUrl ?? bestNative.artworkUrl,
    };
    trackMatchCache.set(cacheKey, { at: Date.now(), track: upgraded });
    return upgraded;
  }

  const best = bestYt
    ? {
        ...bestYt,
        title: target.title.trim() || bestYt.title,
        artist: target.artist.trim() || bestYt.artist,
      }
    : (local[0] ?? null);
  trackMatchCache.set(cacheKey, { at: Date.now(), track: best });
  return best;
}

async function resolveSpotifyShortlink(shortUrl: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(shortUrl, {
      method: "GET",
      redirect: "manual",
      signal: controller.signal,
      headers: { "user-agent": BROWSER_UA },
    });
    const location = response.headers.get("location");
    if (location && /^https:\/\/(?:open|play)\.spotify\.com\//i.test(location)) {
      return location;
    }
    return shortUrl;
  } catch {
    return shortUrl;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSpotifyPathfinderBatch(
  playlistId: string,
  accessToken: string,
  offset: number,
  limit = 100,
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const variables = JSON.stringify({
      uri: `spotify:playlist:${playlistId}`,
      offset,
      limit,
      enableWatchFeedEntrypoint: false,
    });
    const extensions = JSON.stringify({
      persistedQuery: {
        version: 1,
        sha256Hash: SPOTIFY_PLAYLIST_HASH,
      },
    });
    const url = `${SPOTIFY_PATHFINDER}?operationName=fetchPlaylist&variables=${encodeURIComponent(variables)}&extensions=${encodeURIComponent(extensions)}`;
    const payload = await readJson(url, controller.signal, {
      headers: {
        authorization: `Bearer ${accessToken}`,
        origin: "https://open.spotify.com",
        referer: "https://open.spotify.com/",
      },
    });
    return parseSpotifyPathfinderPage(payload);
  } finally {
    clearTimeout(timer);
  }
}

export async function extractAllSpotifyTracks(rawUrl: string): Promise<{ name: string; items: SpotifyTrackInput[] }> {
  let parsedRef = parseSpotifyUrl(rawUrl);
  if (parsedRef?.kind === "shortlink") {
    const expanded = await resolveSpotifyShortlink(parsedRef.url);
    parsedRef = parseSpotifyUrl(expanded);
  }
  if (!parsedRef || parsedRef.kind === "shortlink") {
    throw new Error("Pega un enlace válido de playlist, álbum o canción de Spotify.");
  }

  const embedUrl = `https://open.spotify.com/embed/${parsedRef.kind}/${parsedRef.id}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let html = "";
  try {
    const response = await fetch(embedUrl, {
      signal: controller.signal,
      headers: { accept: "text/html", "user-agent": BROWSER_UA },
    });
    if (!response.ok) {
      throw new Error("Spotify no respondió. Prueba de nuevo en un momento.");
    }
    html = await response.text();
  } finally {
    clearTimeout(timer);
  }

  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!match?.[1]) {
    throw new Error("No se pudo leer esa lista de Spotify.");
  }

  const payload: unknown = JSON.parse(match[1]);
  const embed = parseSpotifyEmbed(payload, parsedRef.kind);
  const allItems = [...embed.tracks];

  if (embed.hasMore && embed.accessToken) {
    let offset = allItems.length;
    while (offset < MAX_SPOTIFY_TRACKS) {
      try {
        const page = await fetchSpotifyPathfinderBatch(parsedRef.id, embed.accessToken, offset, 100);
        if (!page.tracks.length) break;
        allItems.push(...page.tracks);
        offset += page.tracks.length;
        if (page.totalCount > 0 && offset >= Math.min(page.totalCount, MAX_SPOTIFY_TRACKS)) break;
        if (page.tracks.length < 100) break;
      } catch {
        break;
      }
    }
  }

  return {
    name: embed.name,
    items: allItems.slice(0, MAX_SPOTIFY_TRACKS),
  };
}

export async function mapSpotifyTracks(
  items: SpotifyTrackInput[],
  onProgress?: (done: number, total: number) => void,
  preferSource: PreferredAudioSource = "youtube",
): Promise<Track[]> {
  const ordered: (Track | null)[] = new Array(items.length).fill(null);
  let cursor = 0;
  let completed = 0;
  const concurrency = Math.min(10, Math.max(1, items.length));

  async function worker() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      const item = items[idx];
      if (!item) continue;
      ordered[idx] = await resolveSpotifyTrack(item, preferSource);
      completed += 1;
      if (onProgress && (completed % 5 === 0 || completed === items.length)) {
        onProgress(completed, items.length);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const found: Track[] = [];
  const seen = new Set<string>();
  for (const hit of ordered) {
    if (hit && !seen.has(hit.id)) {
      seen.add(hit.id);
      found.push(hit);
    }
  }
  return found;
}

export async function extractTransferSource(
  rawInput: string,
  fallbackName?: string,
): Promise<{ platform: TransferPlatform; name: string; items: SpotifyTrackInput[] }> {
  const detected = detectTransferInput(rawInput);

  if (detected.platform === "spotify") {
    const spot = await extractAllSpotifyTracks(detected.url);
    return { platform: "spotify", name: spot.name, items: spot.items };
  }

  if (detected.platform === "youtube") {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8500);
    try {
      const res = await fetch(`https://www.youtube.com/playlist?list=${encodeURIComponent(detected.listId)}`, {
        signal: controller.signal,
        headers: {
          "user-agent": BROWSER_UA,
          "accept-language": "es-ES,es;q=0.9,en;q=0.8",
          cookie: YT_CONSENT_COOKIE,
        },
      });
      if (!res.ok) throw new Error("No se pudo leer esa playlist de YouTube.");
      const html = await res.text();
      const parsed = parseYouTubePlaylistHtml(html);
      if (!parsed.items.length) throw new Error("Esa playlist de YouTube no tiene canciones públicas visibles.");
      return { platform: "youtube", name: parsed.name, items: parsed.items };
    } finally {
      clearTimeout(timer);
    }
  }

  if (detected.platform === "deezer") {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const apiEndpoint = `https://api.deezer.com/${detected.kind}/${encodeURIComponent(detected.id)}`;
      const data = (await readJson(apiEndpoint, controller.signal)) as {
        title?: string;
        name?: string;
        artist?: { name?: string };
        duration?: number;
        tracks?: {
          data?: Array<{ title?: string; artist?: { name?: string }; duration?: number }>;
        };
      };
      if (detected.kind === "track" && data.title) {
        return {
          platform: "deezer",
          name: data.title.slice(0, 60),
          items: [
            {
              title: data.title.trim(),
              artist: data.artist?.name?.trim() ?? "",
              ...(data.duration ? { durationSec: Math.round(data.duration) } : {}),
            },
          ],
        };
      }
      const list = Array.isArray(data.tracks?.data) ? data.tracks.data : [];
      const items: SpotifyTrackInput[] = list
        .filter((t) => typeof t?.title === "string" && t.title.trim().length > 0)
        .map((t) => ({
          title: t.title!.trim(),
          artist: t.artist?.name?.trim() ?? "",
          ...(typeof t.duration === "number" && t.duration > 0 ? { durationSec: Math.round(t.duration) } : {}),
        }));
      if (!items.length) throw new Error("Esa playlist o álbum de Deezer no tiene canciones visibles.");
      return {
        platform: "deezer",
        name: (data.title || data.name || "Deezer").trim().slice(0, 60),
        items: items.slice(0, 500),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  if (detected.platform === "apple_music") {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8500);
    try {
      const res = await fetch(detected.url, {
        signal: controller.signal,
        headers: {
          "user-agent": BROWSER_UA,
          "accept-language": "es-ES,es;q=0.9,en;q=0.8",
        },
      });
      if (!res.ok) throw new Error("Apple Music no respondió.");
      const html = await res.text();
      const parsed = parseAppleMusicHtml(html);
      if (!parsed.items.length) throw new Error("No se pudieron extraer canciones de ese enlace de Apple Music.");
      return { platform: "apple_music", name: parsed.name, items: parsed.items };
    } finally {
      clearTimeout(timer);
    }
  }

  if (detected.platform === "soundcloud") {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8500);
    try {
      const res = await fetch(detected.url, {
        signal: controller.signal,
        headers: { "user-agent": BROWSER_UA },
      });
      if (!res.ok) throw new Error("SoundCloud no devolvió esa lista.");
      const html = await res.text();
      const parsed = parseSoundCloudPlaylistHtml(html);
      if (!parsed.items.length) throw new Error("No se encontraron canciones públicas en esa lista de SoundCloud.");
      return { platform: "soundcloud", name: parsed.name, items: parsed.items };
    } finally {
      clearTimeout(timer);
    }
  }

  if (detected.platform === "tidal") {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7500);
    try {
      const res = await fetch(detected.url, { signal: controller.signal, headers: { "user-agent": BROWSER_UA } });
      if (res.ok) {
        const html = await res.text();
        const parsed = parseAppleMusicHtml(html);
        if (parsed.items.length > 0) {
          return { platform: "tidal", name: parsed.name || "Tidal", items: parsed.items };
        }
      }
    } catch {
      /* fallback error */
    } finally {
      clearTimeout(timer);
    }
    throw new Error("Tidal bloqueó la lectura directa de esa lista. Exporta la lista en TXT/CSV/M3U e impórtala aquí.");
  }

  const parsedText = parseM3uOrTextTracklist(detected.text, fallbackName || "Lista importada");
  if (!parsedText.items.length) {
    throw new Error("Pega un enlace de Spotify, YouTube, SoundCloud, Apple Music o Deezer, o una lista en formato Artista - Canción.");
  }
  return {
    platform: fallbackName ? "file" : "text",
    name: parsedText.name,
    items: parsedText.items,
  };
}

export async function searchCandidatesForItem(
  target: SpotifyTrackInput,
  preferSource: PreferredAudioSource = "youtube",
): Promise<{
  match: Track | null;
  candidates: Track[];
  strict: boolean;
  confidence: number;
}> {
  const baseTitle = stripFeatTag(target.title) || target.title.trim();
  const primaryArtist =
    target.artist.split(/[,/&]|\b(?:ft\.?|feat\.?|featuring|with|con|x)\b/i)[0]?.trim() ?? target.artist.trim();
  const query = `${target.title} ${target.artist}`.replace(/\s+/g, " ").trim().slice(0, 120);
  const cleanQuery = `${baseTitle} ${primaryArtist}`.replace(/\s+/g, " ").trim().slice(0, 120) || query;
  if (!query) return { match: null, candidates: [], strict: false, confidence: 0 };

  const [scHits, ytMusicHits, audHits] = await Promise.all([
    searchSoundCloudTracks(cleanQuery, 8),
    searchYouTubeMusic(query, true),
    searchAudiusTracks(cleanQuery, 4),
  ]);

  let ytPool = ytMusicHits;
  if (ytPool.length === 0) {
    ytPool = await searchYouTubeHtml(query);
  }

  const pool = takeUniqueTracks(
    preferSource === "soundcloud" ? [...scHits, ...ytPool, ...audHits] : [...ytPool, ...scHits, ...audHits],
    10,
  );
  const strictHits = pool.filter((cand) => isStrictTrackMatch(target, cand));
  const best = (strictHits.length > 0 ? pickBestMatch(target, strictHits) : pickBestMatch(target, pool)) ?? null;
  const bestScore = best ? scoreTrackCandidate(target, best) : 0;
  const confidence = best ? Math.max(0.15, Math.min(0.99, Math.round((bestScore / 115) * 100) / 100)) : 0;

  return {
    match: best
      ? {
          ...best,
          title: target.title.trim() || best.title,
          artist: target.artist.trim() || best.artist,
        }
      : null,
    candidates: pool.slice(0, 6),
    strict: strictHits.length > 0,
    confidence,
  };
}

export async function matchTransferBatchDetailed(
  items: SpotifyTrackInput[],
  startIndex = 0,
  preferSource: PreferredAudioSource = "youtube",
): Promise<TransferRowResult[]> {
  const results: TransferRowResult[] = new Array(items.length);
  let cursor = 0;
  const concurrency = Math.min(8, Math.max(1, items.length));

  async function worker() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      const item = items[idx];
      if (!item) continue;
      const res = await searchCandidatesForItem(item, preferSource);
      const status = !res.match ? "unmatched" : res.strict && res.confidence >= 0.55 ? "matched" : "review";
      results[idx] = {
        index: startIndex + idx,
        item,
        status,
        match: res.match,
        candidates: res.candidates,
        confidence: res.confidence,
      };
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return results;
}

const lyricsCache = new Map<string, { at: number; payload: LyricsPayload }>();

export async function fetchSyncedLyrics(
  title: string,
  artist: string,
  durationSec?: number,
  options?: { sourcesOrder?: string[]; disabledSources?: string[] },
): Promise<LyricsPayload> {
  const split = splitCredit(title, artist);
  const cleanTitleStr = stripFeatTag(cleanTitle(split.title)) || title.trim();
  const cleanArtistStr = (
    (split.artist || artist).split(/[,/&]|\b(?:ft\.?|feat\.?|featuring|with|con|x)\b/i)[0]?.trim() ||
    artist.trim()
  );

  const roundedDur = durationSec && durationSec > 0 ? Math.round(durationSec) : 0;
  const orderKey = options?.sourcesOrder?.join(",") ?? "";
  const disabledKey = options?.disabledSources?.join(",") ?? "";
  const cacheKey = `${cleanTitleStr.toLowerCase()}::${cleanArtistStr.toLowerCase()}::${roundedDur}::${orderKey}::${disabledKey}`;
  const cached = lyricsCache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.payload;

  try {
    const payload = await resolveBestLyricsAcrossProviders({
      title,
      artist,
      durationSec,
      sourcesOrder: options?.sourcesOrder,
      disabledSources: options?.disabledSources,
    });
    lyricsCache.set(cacheKey, { at: Date.now(), payload });
    return payload;
  } catch {
    return { source: "none", synced: [], plain: null, title, artist };
  }
}

let exploreCache: { at: number; data: ExploreData } | null = null;

export async function fetchExploreCatalog(): Promise<ExploreData> {
  if (exploreCache && Date.now() - exploreCache.at < CACHE_TTL_MS) return exploreCache.data;
  try {
    const [newReleasesRaw, topSpainRaw, topGlobalRaw] = await Promise.all([
      searchYouTubeMusic("Novedades música urbana pop 2025", true),
      searchSoundCloudTracks("Quevedo Morad Saiko Bad Bunny Beny Jr", 14),
      searchYouTubeMusic("Global top hits Billie Eilish The Weeknd Sabrina Carpenter", true),
    ]);
    const nrList = takeUniqueTracks(newReleasesRaw, 14);
    const tsList = takeUniqueTracks(topSpainRaw, 14);
    const tgList = takeUniqueTracks(topGlobalRaw, 14);
    const [newReleases, topSpain, topGlobal] = await Promise.all([
      nrList.length ? attachDirectStreams(nrList, "youtube", 4, 1600) : Promise.resolve(TRACKS.slice(0, 12)),
      tsList.length ? attachDirectStreams(tsList, "soundcloud", 4, 1600) : Promise.resolve(TRACKS.slice(32, 42)),
      tgList.length ? attachDirectStreams(tgList, "youtube", 4, 1600) : Promise.resolve(TRACKS.slice(12, 24)),
    ]);
    const data: ExploreData = { newReleases, topSpain, topGlobal };
    exploreCache = { at: Date.now(), data };
    warmTracksInBackground([...data.newReleases.slice(4, 8), ...data.topSpain.slice(4, 8), ...data.topGlobal.slice(4, 8)]);
    return data;
  } catch {
    return {
      newReleases: TRACKS.slice(0, 12),
      topSpain: TRACKS.slice(32, 42),
      topGlobal: TRACKS.slice(12, 24),
    };
  }
}

export async function fetchSponsorBlockSegments(videoId: string): Promise<SponsorSegment[]> {
  if (!/^[A-Za-z0-9_-]{10,12}$/.test(videoId)) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const categories = encodeURIComponent(JSON.stringify(["music_offtopic", "sponsor", "intro", "outro"]));
    const data = (await readJson(
      `https://sponsor.ajay.app/api/skipSegments?videoID=${encodeURIComponent(videoId)}&categories=${categories}`,
      controller.signal,
    )) as Array<{ category?: string; segment?: [number, number] }>;
    if (!Array.isArray(data)) return [];
    return data
      .filter((row) => Array.isArray(row.segment) && typeof row.segment[0] === "number" && typeof row.segment[1] === "number")
      .map((row) => ({
        category: row.category ?? "music_offtopic",
        startTime: row.segment![0],
        endTime: row.segment![1],
      }));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

const jamRooms = new Map<string, JamRoom>();

function generateJamCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i += 1) {
    code += chars[Math.floor(Math.random() * chars.length)] ?? "A";
  }
  return code;
}

export function createJamRoom(input: {
  hostName?: string;
  queueOrder?: JamQueueOrder;
  allowGuestAdd?: boolean;
  allowGuestControl?: boolean;
  currentTrack?: Track | null;
  queue?: Track[];
  playing?: boolean;
  positionSec?: number;
}): JamRoom {
  let code = generateJamCode();
  while (jamRooms.has(code)) code = generateJamCode();
  const hostName = (input.hostName ?? "Anfitrión").trim().slice(0, 32) || "Anfitrión";
  const room: JamRoom = {
    code,
    hostName,
    queueOrder: input.queueOrder === "round_robin" ? "round_robin" : "fifo",
    allowGuestAdd: input.allowGuestAdd !== false,
    allowGuestControl: input.allowGuestControl === true,
    listeners: [hostName],
    currentTrack: input.currentTrack ?? null,
    queue: Array.isArray(input.queue) ? input.queue.slice(0, 100) : [],
    playing: Boolean(input.playing),
    positionSec: Number.isFinite(input.positionSec) ? Number(input.positionSec) : 0,
    updatedAt: Date.now(),
  };
  jamRooms.set(code, room);
  return room;
}

export function getJamRoom(code: string): JamRoom | null {
  return jamRooms.get(code.trim().toUpperCase()) ?? null;
}

export function joinJamRoom(code: string, name: string): JamRoom | null {
  const room = getJamRoom(code);
  if (!room) return null;
  const cleanName = name.trim().slice(0, 32) || "Invitado";
  if (!room.listeners.includes(cleanName)) {
    room.listeners = [...room.listeners.slice(0, 24), cleanName];
  }
  room.updatedAt = Date.now();
  return room;
}

export function syncJamRoom(
  code: string,
  patch: Partial<Pick<JamRoom, "currentTrack" | "queue" | "playing" | "positionSec" | "queueOrder" | "allowGuestAdd" | "allowGuestControl">>,
): JamRoom | null {
  const room = getJamRoom(code);
  if (!room) return null;
  if (patch.currentTrack !== undefined) room.currentTrack = patch.currentTrack;
  if (Array.isArray(patch.queue)) room.queue = patch.queue.slice(0, 100);
  if (typeof patch.playing === "boolean") room.playing = patch.playing;
  if (typeof patch.positionSec === "number" && Number.isFinite(patch.positionSec)) room.positionSec = patch.positionSec;
  if (patch.queueOrder) room.queueOrder = patch.queueOrder;
  if (typeof patch.allowGuestAdd === "boolean") room.allowGuestAdd = patch.allowGuestAdd;
  if (typeof patch.allowGuestControl === "boolean") room.allowGuestControl = patch.allowGuestControl;
  room.updatedAt = Date.now();
  return room;
}

export type ResolvedOfficialVideo = {
  videoId: string | null;
  streamUrl: string | null;
  title?: string;
  channel?: string;
};

const OFFICIAL_VIDEO_TTL_MS = 30 * 60 * 1000;
const officialVideoCache = new Map<string, { at: number; value: ResolvedOfficialVideo }>();

async function searchRawYouTubeVideoHtml(query: string): Promise<RawYouTubeVideoCandidate[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5200);
  try {
    const response = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, {
      signal: controller.signal,
      headers: {
        "user-agent": BROWSER_UA,
        "accept-language": "es-ES,es;q=0.9,en;q=0.8",
        cookie: YT_CONSENT_COOKIE,
      },
    });
    if (!response.ok) return [];
    const html = await response.text();
    return parseRawYouTubeVideoSearch(html);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function searchRawYouTubeVideoFallback(query: string): Promise<RawYouTubeVideoCandidate[]> {
  for (const base of PIPED_FALLBACKS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const data = (await readJson(
        `${base}/search?q=${encodeURIComponent(query)}&filter=videos`,
        controller.signal,
      )) as { items?: unknown };
      const items = Array.isArray(data.items) ? data.items : [];
      const candidates: RawYouTubeVideoCandidate[] = [];
      for (const row of items) {
        if (!row || typeof row !== "object") continue;
        const item = row as Record<string, unknown>;
        if (item.type !== "stream" || typeof item.url !== "string" || typeof item.title !== "string") continue;
        const id = new URL(item.url, "https://piped.video").searchParams.get("v");
        if (!id || !/^[A-Za-z0-9_-]{10,12}$/.test(id)) continue;
        const channel = typeof item.uploaderName === "string" ? item.uploaderName : "YouTube";
        const durationSec = typeof item.duration === "number" ? item.duration : 0;
        if (durationSec <= 0) continue;
        candidates.push({
          videoId: id,
          rawTitle: item.title,
          channel,
          durationSec,
          isVerifiedChannel: item.uploaderVerified === true,
        });
      }
      if (candidates.length > 0) return candidates;
    } catch {
      /* continue */
    } finally {
      clearTimeout(timer);
    }
  }
  return [];
}

export async function resolveOfficialMusicVideo(input: {
  title: string;
  artist: string;
  duration?: number;
  trackId?: string;
  isVideo?: boolean;
}): Promise<ResolvedOfficialVideo> {
  const title = input.title.trim();
  const artist = input.artist.trim();
  const durationSec = input.duration && input.duration > 0 ? Math.round(input.duration) : undefined;
  if (!title) return { videoId: null, streamUrl: null };

  const cacheKey = `${foldText(title)}::${foldText(artist)}::${durationSec ?? 0}::${input.isVideo ? "1" : "0"}`;
  const cached = officialVideoCache.get(cacheKey);
  if (cached && Date.now() - cached.at < OFFICIAL_VIDEO_TTL_MS) {
    return cached.value;
  }

  const queries = buildOfficialVideoQueries(title, artist);
  const batches = await Promise.allSettled(queries.map((q) => searchRawYouTubeVideoHtml(q)));

  const seen = new Set<string>();
  const pool: RawYouTubeVideoCandidate[] = [];
  const pushBatch = (list: RawYouTubeVideoCandidate[]) => {
    for (const cand of list) {
      if (seen.has(cand.videoId)) continue;
      seen.add(cand.videoId);
      pool.push(cand);
    }
  };

  for (const res of batches) {
    if (res.status === "fulfilled") pushBatch(res.value);
  }

  if (pool.length === 0 && queries[0]) {
    pushBatch(await searchRawYouTubeVideoFallback(queries[0]));
  }

  let picked = pickBestOfficialMusicVideo({ title, artist, durationSec }, pool);

  // Broad fallback query catches official MVs without literal "official music video" phrasing
  // while still rejecting - Topic, lyrics, audio-only, sped-up, and live clips
  if (!picked) {
    const broadQuery = buildBroadVideoFallbackQuery(title, artist);
    if (broadQuery) {
      const [ytBroad, pipedBroad] = await Promise.all([
        searchRawYouTubeVideoHtml(broadQuery),
        pool.length === 0 ? searchRawYouTubeVideoFallback(broadQuery) : Promise.resolve([]),
      ]);
      pushBatch(ytBroad);
      pushBatch(pipedBroad);
      picked = pickBestOfficialMusicVideo({ title, artist, durationSec }, pool);
    }
  }

  let resolvedVideoId = picked?.videoId ?? null;
  if (!resolvedVideoId && input.isVideo && input.trackId && /^[A-Za-z0-9_-]{10,12}$/.test(input.trackId)) {
    resolvedVideoId = input.trackId;
  }

  if (!resolvedVideoId) {
    const emptyRes: ResolvedOfficialVideo = { videoId: null, streamUrl: null };
    officialVideoCache.set(cacheKey, { at: Date.now(), value: emptyRes });
    return emptyRes;
  }

  // Probe lightweight H.264 MP4 or HLS stream so the background plays inside custom HTML5 <video>
  const directVideo = await Promise.race([
    resolveYouTubeDirectVideo(resolvedVideoId).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 2600)),
  ]);

  const result: ResolvedOfficialVideo = {
    videoId: resolvedVideoId,
    streamUrl: directVideo
      ? directVideo.isHls
        ? directVideo.url
        : `/api/stream?ytv=${encodeURIComponent(resolvedVideoId)}`
      : null,
    ...(picked ? { title: picked.rawTitle, channel: picked.channel } : {}),
  };

  officialVideoCache.set(cacheKey, { at: Date.now(), value: result });
  return result;
}

