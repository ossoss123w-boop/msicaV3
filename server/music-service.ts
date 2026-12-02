import { searchCatalog, TRACKS } from "../src/lib/catalog.ts";
import type { SearchResponse, Track } from "../src/lib/types.ts";
import {
  isStrictTrackMatch,
  isUnwantedVariant,
  parseSpotifyEmbed,
  parseSpotifyPathfinderPage,
  parseSpotifyUrl,
  parseYouTubeHtmlSearch,
  parseYouTubeMusicSearch,
  pickBestMatch,
  rankSearchResults,
  splitCredit,
  stripFeatTag,
  takeUniqueTracks,
  type SpotifyTrackInput,
} from "./music-parsers.ts";
import { searchAudiusTracks, searchSoundCloudTracks } from "./stream-service.ts";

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
let trendingCache: { at: number; tracks: Track[] } | null = null;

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

export async function fetchDiscoverTracks(): Promise<Track[]> {
  if (trendingCache && Date.now() - trendingCache.at < CACHE_TTL_MS) {
    return trendingCache.tracks;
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
      if (scPool1[i]) mixed.push(scPool1[i]!);
      if (scPool2[i]) mixed.push(scPool2[i]!);
      if (ytEs[i]) mixed.push(ytEs[i]!);
      if (ytGlobal[i]) mixed.push(ytGlobal[i]!);
    }
    const tracks = takeUniqueTracks(mixed, 18);
    if (tracks.length > 0) {
      trendingCache = { at: Date.now(), tracks };
      return tracks;
    }
  } catch {
    /* fallback below */
  }
  return trendingCache?.tracks ?? TRACKS.slice(0, 18);
}

export const fetchAudiusTrending = fetchDiscoverTracks;

async function searchYouTubeMusic(query: string, songsOnly = true): Promise<Track[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const body: Record<string, unknown> = {
      context: {
        client: {
          clientName: "WEB_REMIX",
          clientVersion: "1.20240724.01.00",
          hl: "es",
          gl: "ES",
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

export async function runSearch(query: string): Promise<SearchResponse> {
  const key = query.trim().toLowerCase();
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.body;

  const [scTracks, ytMusicTracks, ytHtmlTracks, audiusTracks] = await Promise.all([
    searchSoundCloudTracks(query, 20),
    searchYouTubeMusic(query, true),
    searchYouTubeHtml(query),
    searchAudiusTracks(query, 8),
  ]);

  let combined = rankSearchResults(
    query,
    {
      sc: scTracks,
      ytMusic: ytMusicTracks,
      ytHtml: ytHtmlTracks,
      audius: audiusTracks,
    },
    24,
  );
  let source: SearchResponse["source"] = scTracks.length
    ? "soundcloud"
    : ytMusicTracks.length
      ? "youtube_music"
      : ytHtmlTracks.length
        ? "youtube"
        : audiusTracks.length
          ? "audius"
          : "local";

  if (combined.length === 0) {
    const fallback = await searchPipedOrInvidiousFallback(query);
    if (fallback.length > 0) {
      combined = rankSearchResults(query, { ytMusic: [], ytHtml: fallback, sc: [], audius: [] }, 24);
      source = "piped";
    }
  }

  if (combined.length > 0) {
    const activeSources = [scTracks.length, ytMusicTracks.length, ytHtmlTracks.length, audiusTracks.length].filter(
      (n) => n > 0,
    ).length;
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

async function resolveSpotifyTrack(target: SpotifyTrackInput): Promise<Track | null> {
  const baseTitle = stripFeatTag(target.title) || target.title.trim();
  const primaryArtist =
    target.artist.split(/[,/&]|\b(?:ft\.?|feat\.?|featuring|with|con|x)\b/i)[0]?.trim() ?? target.artist.trim();
  const query = `${target.title} ${target.artist}`.replace(/\s+/g, " ").trim().slice(0, 120);
  const cleanQuery = `${baseTitle} ${primaryArtist}`.replace(/\s+/g, " ").trim().slice(0, 120) || query;
  if (!query) return null;

  const cacheKey = `${query.toLowerCase()}::${target.durationSec ?? 0}`;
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
  if (strictNative.length > 0) {
    const bestNative = pickBestMatch(target, strictNative);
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
      ordered[idx] = await resolveSpotifyTrack(item);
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
