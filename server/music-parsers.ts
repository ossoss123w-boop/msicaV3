import type { Track } from "../src/lib/types.ts";

export type SpotifyTrackInput = {
  title: string;
  artist: string;
  durationSec?: number;
};

export type ParsedSpotifyRef =
  | { kind: "playlist" | "album" | "track"; id: string }
  | { kind: "shortlink"; url: string };

const SPOTIFY_RESOURCE_RE =
  /(?:https?:\/\/(?:open|play)\.spotify\.com\/(?:intl-[a-z-]+\/)?(playlist|album|track)\/|spotify:(playlist|album|track):)([A-Za-z0-9]{10,})/;

const SPOTIFY_SHORTLINK_RE = /^https:\/\/(?:spotify\.link|spoti\.fi|spotify\.app\.link)\/[A-Za-z0-9_-]+/i;

export function cleanTitle(raw: string): string {
  return raw
    .replace(/\s*[([].*?(official|oficial|video|audio|lyric|lyrics|hd|4k|remaster|visualizer).*?[)\]]/gi, "")
    .replace(/\s*[-–|]?\s*(official\s+(music\s+)?(video|audio)|video oficial|audio oficial|lyric video)\s*$/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function splitCredit(title: string, author: string): { title: string; artist: string } {
  let artist = author
    .replace(/\s*-\s*Topic$/i, "")
    .replace(/VEVO$/i, "")
    .replace(/\s+Official$/i, "")
    .trim();
  let name = cleanTitle(title);
  const parts = name.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    const left = parts[0]?.trim() ?? "";
    const right = parts.slice(1).join(" - ").trim();
    const loose = artist.toLowerCase();
    const head = left.toLowerCase();
    if (head && loose && (loose.includes(head.slice(0, 8)) || head.includes(loose.slice(0, 8)))) {
      artist = left;
      name = right;
    }
  }
  return {
    title: name || title,
    artist: artist || "YouTube",
  };
}

export function parseDurationText(raw: string): number {
  const cleaned = raw.trim();
  if (!/^\d+(?::\d{2}){1,2}$/.test(cleaned)) return 0;
  const parts = cleaned.split(":").map((part) => Number(part));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return (parts[0] ?? 0) * 60 + (parts[1] ?? 0);
  if (parts.length === 3) return (parts[0] ?? 0) * 3600 + (parts[1] ?? 0) * 60 + (parts[2] ?? 0);
  return 0;
}

export function upgradeYtMusicThumb(url: string | undefined): string | undefined {
  if (!url) return undefined;
  if (url.includes("googleusercontent.com") && /=w\d+-h\d+/.test(url)) {
    return url.replace(/=w\d+-h\d+[^&\s]*/, "=w544-h544-l90-rj");
  }
  return url;
}

export function takeUniqueTracks(tracks: Track[], limit = 24): Track[] {
  const seen = new Set<string>();
  const next: Track[] = [];
  for (const item of tracks) {
    if (!item.id || seen.has(item.id)) continue;
    if (item.duration > 0 && (item.duration < 30 || item.duration > 900)) continue;
    if (/#shorts/i.test(item.title)) continue;
    seen.add(item.id);
    next.push(item);
    if (next.length >= limit) break;
  }
  return next;
}

type RunNode = { text?: unknown };

function readRunText(node: unknown): string {
  if (!node || typeof node !== "object") return "";
  const text = (node as RunNode).text;
  return typeof text === "string" ? text : "";
}

function readRunsText(runs: unknown): string {
  if (!Array.isArray(runs)) return "";
  return runs.map(readRunText).join("");
}

function extractYtMusicArtistAndDuration(runs: unknown): { artist: string; duration: number } {
  if (!Array.isArray(runs)) return { artist: "YouTube Music", duration: 0 };
  const tokens = runs
    .map((node) => readRunText(node).trim())
    .filter((token) => token.length > 0 && token !== "•" && token !== "·");

  let duration = 0;
  const filtered: string[] = [];
  for (const token of tokens) {
    const parsedDur = parseDurationText(token);
    if (parsedDur > 0 && duration === 0) {
      duration = parsedDur;
      continue;
    }
    if (/^(canción|song|video|vídeo|ep|álbum|album|single|sencillo)$/i.test(token)) continue;
    if (/^\d+(?:[.,]\d+)?\s*[kmb]?\s*(reproducciones|vistas|plays|views)/i.test(token)) continue;
    filtered.push(token);
  }
  return {
    artist: filtered[0] || "YouTube Music",
    duration,
  };
}

export function parseYouTubeMusicSearch(payload: unknown): Track[] {
  const root = payload as {
    contents?: {
      tabbedSearchResultsRenderer?: {
        tabs?: Array<{
          tabRenderer?: {
            content?: {
              sectionListRenderer?: {
                contents?: Array<{
                  musicCardShelfRenderer?: Record<string, unknown>;
                  musicShelfRenderer?: { contents?: Array<{ musicResponsiveListItemRenderer?: Record<string, unknown> }> };
                }>;
              };
            };
          };
        }>;
      };
    };
  };

  const tabs = root?.contents?.tabbedSearchResultsRenderer?.tabs ?? [];
  const sections = tabs[0]?.tabRenderer?.content?.sectionListRenderer?.contents ?? [];
  const tracks: Track[] = [];

  for (const section of sections) {
    const card = section?.musicCardShelfRenderer as
      | {
          title?: { runs?: Array<{ text?: string; navigationEndpoint?: { watchEndpoint?: { videoId?: string } } }> };
          subtitle?: { runs?: unknown };
          thumbnail?: { musicThumbnailRenderer?: { thumbnail?: { thumbnails?: Array<{ url?: string }> } } };
          buttons?: Array<{ buttonRenderer?: { command?: { watchEndpoint?: { videoId?: string } } } }>;
        }
      | undefined;

    if (card) {
      const title = readRunsText(card.title?.runs).trim();
      const videoId =
        card.title?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId ??
        card.buttons?.[0]?.buttonRenderer?.command?.watchEndpoint?.videoId;
      const thumbList = card.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails;
      const rawThumb = Array.isArray(thumbList) ? thumbList[thumbList.length - 1]?.url : undefined;
      if (videoId && title) {
        const meta = extractYtMusicArtistAndDuration(card.subtitle?.runs);
        tracks.push({
          id: videoId,
          title,
          artist: meta.artist,
          duration: meta.duration,
          engine: "youtube",
          ...(rawThumb ? { artworkUrl: upgradeYtMusicThumb(rawThumb) } : {}),
        });
      }
    }

    const items = section?.musicShelfRenderer?.contents ?? [];
    for (const row of items) {
      const mrl = row?.musicResponsiveListItemRenderer as
        | {
            playlistItemData?: { videoId?: string };
            thumbnail?: { musicThumbnailRenderer?: { thumbnail?: { thumbnails?: Array<{ url?: string }> } } };
            overlay?: {
              musicItemThumbnailOverlayRenderer?: {
                content?: {
                  musicPlayButtonRenderer?: {
                    playNavigationEndpoint?: { watchEndpoint?: { videoId?: string } };
                  };
                };
              };
            };
            flexColumns?: Array<{
              musicResponsiveListItemFlexColumnRenderer?: {
                text?: {
                  runs?: Array<{ text?: string; navigationEndpoint?: { watchEndpoint?: { videoId?: string } } }>;
                };
              };
            }>;
          }
        | undefined;
      if (!mrl) continue;

      const col0Runs = mrl.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
      const col1Runs = mrl.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs;
      const videoId =
        mrl.playlistItemData?.videoId ??
        mrl.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ??
        col0Runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId;
      const title = readRunsText(col0Runs).trim();
      if (!videoId || !title) continue;

      const meta = extractYtMusicArtistAndDuration(col1Runs);
      const thumbList = mrl.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails;
      const rawThumb = Array.isArray(thumbList) ? thumbList[thumbList.length - 1]?.url : undefined;

      tracks.push({
        id: videoId,
        title,
        artist: meta.artist,
        duration: meta.duration,
        engine: "youtube",
        ...(rawThumb ? { artworkUrl: upgradeYtMusicThumb(rawThumb) } : {}),
      });
    }
  }

  return takeUniqueTracks(tracks, 24);
}

export function parseYouTubeHtmlSearch(html: string): Track[] {
  const match = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (!match?.[1]) return [];
  let data: unknown;
  try {
    data = JSON.parse(match[1]);
  } catch {
    return [];
  }

  const root = data as {
    contents?: {
      twoColumnSearchResultsRenderer?: {
        primaryContents?: {
          sectionListRenderer?: {
            contents?: Array<{
              itemSectionRenderer?: {
                contents?: Array<{ videoRenderer?: Record<string, unknown> }>;
              };
            }>;
          };
        };
      };
    };
  };

  const sections = root?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents ?? [];
  const tracks: Track[] = [];
  for (const section of sections) {
    for (const entry of section?.itemSectionRenderer?.contents ?? []) {
      const video = entry?.videoRenderer as
        | {
            videoId?: string;
            title?: { runs?: unknown; simpleText?: string };
            ownerText?: { runs?: unknown };
            longBylineText?: { runs?: unknown };
            lengthText?: { simpleText?: string };
            badges?: Array<{ metadataBadgeRenderer?: { style?: string; label?: string } }>;
          }
        | undefined;
      if (!video?.videoId) continue;
      const isLive = video.badges?.some((b) => b.metadataBadgeRenderer?.style === "BADGE_STYLE_TYPE_LIVE_NOW");
      if (isLive) continue;

      const rawTitle = (readRunsText(video.title?.runs) || video.title?.simpleText || "").trim();
      if (!rawTitle) continue;
      const author = (readRunsText(video.ownerText?.runs) || readRunsText(video.longBylineText?.runs) || "YouTube").trim();
      const duration = parseDurationText(video.lengthText?.simpleText ?? "");
      if (duration === 0) continue; // skip live streams / premieres with no duration
      const credit = splitCredit(rawTitle, author);
      tracks.push({
        id: video.videoId,
        title: credit.title,
        artist: credit.artist,
        duration,
        engine: "youtube",
      });
    }
  }

  return takeUniqueTracks(tracks, 24);
}

export function parseSpotifyUrl(rawUrl: string): ParsedSpotifyRef | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (SPOTIFY_SHORTLINK_RE.test(trimmed)) {
    return { kind: "shortlink", url: trimmed };
  }
  const match = trimmed.match(SPOTIFY_RESOURCE_RE);
  if (!match) return null;
  const kind = (match[1] ?? match[2]) as "playlist" | "album" | "track" | undefined;
  const id = match[3];
  if (!kind || !id) return null;
  return { kind, id };
}

export function parseSpotifyEmbed(
  payload: unknown,
  kind: "playlist" | "album" | "track",
): { name: string; tracks: SpotifyTrackInput[]; accessToken: string | null; hasMore: boolean } {
  const root = payload as {
    props?: {
      pageProps?: {
        state?: {
          data?: {
            entity?: {
              name?: unknown;
              title?: unknown;
              subtitle?: unknown;
              artists?: Array<{ name?: unknown }>;
              duration?: unknown;
              trackList?: unknown;
            };
          };
          settings?: {
            session?: {
              accessToken?: unknown;
            };
          };
        };
      };
    };
  };

  const entity = root?.props?.pageProps?.state?.data?.entity;
  const accessTokenRaw = root?.props?.pageProps?.state?.settings?.session?.accessToken;
  const accessToken = typeof accessTokenRaw === "string" && accessTokenRaw.trim() ? accessTokenRaw.trim() : null;

  if (!entity) {
    throw new Error("No se pudo leer ese enlace. Si la playlist es privada, hazla pública en Spotify.");
  }

  const rawName = typeof entity.name === "string" && entity.name.trim() ? entity.name : entity.title;
  const name = (typeof rawName === "string" && rawName.trim() ? rawName : "Playlist de Spotify").trim().slice(0, 60);

  if (kind === "track") {
    const artistFromList = Array.isArray(entity.artists)
      ? entity.artists
          .map((a) => (typeof a?.name === "string" ? a.name.trim() : ""))
          .filter(Boolean)
          .join(", ")
      : "";
    const artistFromSub = typeof entity.subtitle === "string" ? entity.subtitle.replace(/\u00a0/g, " ").trim() : "";
    const artist = artistFromList || artistFromSub;
    const durationSec = typeof entity.duration === "number" ? Math.round(entity.duration / 1000) : undefined;
    if (!name) throw new Error("No se pudo leer esa canción de Spotify.");
    return {
      name,
      tracks: [{ title: name, artist, durationSec }],
      accessToken,
      hasMore: false,
    };
  }

  if (!Array.isArray(entity.trackList)) {
    throw new Error("No se pudo leer esa playlist. Si es privada, hazla pública en Spotify.");
  }

  const tracks: SpotifyTrackInput[] = [];
  for (const row of entity.trackList) {
    if (!row || typeof row !== "object") continue;
    const item = row as { title?: unknown; subtitle?: unknown; duration?: unknown };
    if (typeof item.title !== "string" || !item.title.trim()) continue;
    const artist =
      typeof item.subtitle === "string" ? (item.subtitle.replace(/\u00a0/g, " ").split(",")[0]?.trim() ?? "") : "";
    const durationSec = typeof item.duration === "number" ? Math.round(item.duration / 1000) : undefined;
    tracks.push({ title: item.title.trim(), artist, durationSec });
  }

  if (!tracks.length) throw new Error("Esa lista no tiene canciones visibles.");

  return {
    name,
    tracks,
    accessToken,
    hasMore: kind === "playlist" && tracks.length >= 100 && Boolean(accessToken),
  };
}

export function parseSpotifyPathfinderPage(payload: unknown): {
  tracks: SpotifyTrackInput[];
  totalCount: number;
} {
  const root = payload as {
    data?: {
      playlistV2?: {
        content?: {
          totalCount?: unknown;
          items?: Array<{
            itemV2?: {
              data?: {
                __typename?: unknown;
                name?: unknown;
                trackDuration?: { totalMilliseconds?: unknown };
                artists?: { items?: Array<{ profile?: { name?: unknown } }> };
                albumOfTrack?: { artists?: { items?: Array<{ profile?: { name?: unknown } }> } };
              };
            };
          }>;
        };
      };
    };
  };

  const content = root?.data?.playlistV2?.content;
  const totalCount = typeof content?.totalCount === "number" ? content.totalCount : 0;
  const items = Array.isArray(content?.items) ? content.items : [];
  const tracks: SpotifyTrackInput[] = [];

  for (const row of items) {
    const data = row?.itemV2?.data;
    if (!data || typeof data.name !== "string" || !data.name.trim()) continue;
    const artistNodes = data.artists?.items ?? data.albumOfTrack?.artists?.items ?? [];
    const artist =
      artistNodes
        .map((a) => (typeof a?.profile?.name === "string" ? a.profile.name.trim() : ""))
        .find((value) => value.length > 0) ?? "";
    const ms = data.trackDuration?.totalMilliseconds;
    const durationSec = typeof ms === "number" ? Math.round(ms / 1000) : undefined;
    tracks.push({
      title: data.name.trim(),
      artist,
      durationSec,
    });
  }

  return { tracks, totalCount };
}

const SMALL_CAPS_MAP: Record<string, string> = {
  ᴀ: "a",
  ʙ: "b",
  ᴄ: "c",
  ᴅ: "d",
  ᴇ: "e",
  ꜰ: "f",
  ɢ: "g",
  ʜ: "h",
  ɪ: "i",
  ᴊ: "j",
  ᴋ: "k",
  ʟ: "l",
  ᴍ: "m",
  ɴ: "n",
  ᴏ: "o",
  ᴘ: "p",
  ǫ: "q",
  ʀ: "r",
  ꜱ: "s",
  ᴛ: "t",
  ᴜ: "u",
  ᴠ: "v",
  ᴡ: "w",
  ʏ: "y",
  ᴢ: "z",
};

const VARIANT_RE =
  /\b(karaoke|instrumental|cover|slowed|reverb|8d|nightcore|sped up|speed up|remix|live|edit|flip|mashup|bootleg|remake|intro|outro|bpm|acapella|extended|rework|8 bit|8bit|lofi|lo fi|type beat|snippet|teaser|adelanto|previo)\b/i;

const QUERY_STOPWORDS = new Set(["ft", "feat", "featuring", "con", "by", "vs"]);
const TITLE_NOISE_ALLOWED = new Set(["jr", "el", "la", "los", "las", "de", "del", "y", "a", "en", "the"]);
const EMOJI_OR_SPAM_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]|\.(mp3|wav|m4a|flac)\b|@\w+|\bprod\.?\b/iu;

export function foldText(value: string): string {
  const mapped = Array.from(value, (ch) => SMALL_CAPS_MAP[ch] ?? ch).join("");
  return mapped
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isUnwantedVariant(targetTitle: string, candidateTitle: string, candidateArtist = ""): boolean {
  const foldedTarget = foldText(targetTitle);
  if (VARIANT_RE.test(foldedTarget)) return false;
  const foldedCand = foldText(candidateTitle);
  const foldedArtist = foldText(candidateArtist);
  if (VARIANT_RE.test(foldedCand) || VARIANT_RE.test(foldedArtist)) return true;
  if (!/\bx\b/.test(foldedTarget) && /\bx\b/.test(foldedCand)) return true;
  return false;
}

export function scoreTrackCandidate(target: SpotifyTrackInput, candidate: Track): number {
  const wantedTitle = foldText(target.title);
  const wantedArtist = foldText(target.artist);
  const candTitle = foldText(candidate.title);
  const candArtist = foldText(candidate.artist);
  let score = 0;

  if (candTitle === wantedTitle) score += 55;
  else if (candTitle.includes(wantedTitle) || wantedTitle.includes(candTitle)) score += 32;
  else {
    const words = wantedTitle.split(" ").filter((w) => w.length > 2);
    const hits = words.filter((w) => candTitle.includes(w)).length;
    score += hits * 8;
  }

  if (wantedArtist && (candArtist.includes(wantedArtist) || wantedArtist.includes(candArtist) || candTitle.includes(wantedArtist))) {
    score += 35;
  } else if (wantedArtist) {
    const artistWords = wantedArtist.split(" ").filter((w) => w.length > 2);
    if (artistWords.some((w) => candArtist.includes(w) || candTitle.includes(w))) score += 18;
  }

  if (target.durationSec && candidate.duration > 0) {
    const diff = Math.abs(target.durationSec - candidate.duration);
    if (diff <= 5) score += 28;
    else if (diff <= 15) score += 15;
    else if (diff > 45) score -= 40;
  }

  if (isUnwantedVariant(target.title, candidate.title, candidate.artist)) {
    score -= 60;
  }

  return score;
}

export function pickBestMatch(target: SpotifyTrackInput, candidates: Track[]): Track | null {
  if (!candidates.length) return null;
  let best: Track | null = null;
  let bestScore = -Infinity;

  for (const candidate of candidates) {
    const score = scoreTrackCandidate(target, candidate);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return best ?? candidates[0] ?? null;
}

export type SearchPoolSource = "ytMusic" | "ytHtml" | "sc";

function tokenizeSearchQuery(query: string): string[] {
  const all = foldText(query).split(" ").filter(Boolean);
  const meaningful = all.filter((token) => !QUERY_STOPWORDS.has(token) && token.length >= 2);
  if (meaningful.length > 0) return Array.from(new Set(meaningful));
  return Array.from(new Set(all));
}

export function scoreSearchCandidate(
  query: string,
  track: Track,
  source: SearchPoolSource,
  posInSource: number,
): number {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return 0;

  const foldedQuery = foldText(query);
  const titleFold = foldText(track.title);
  const artistFold = foldText(track.artist);
  const combinedFold = `${titleFold} ${artistFold}`.trim();

  const titleWords = titleFold.split(" ").filter(Boolean);
  const artistWords = artistFold.split(" ").filter(Boolean);
  const titleWordSet = new Set(titleWords);
  const combinedWordSet = new Set([...titleWords, ...artistWords]);
  const combinedWordList = Array.from(combinedWordSet);
  const tokenSet = new Set(tokens);
  const artistWordSet = new Set(artistWords);

  let tokenMatchSum = 0;
  let exactWordHits = 0;
  let titleWordHits = 0;

  for (const token of tokens) {
    if (titleWordSet.has(token)) {
      titleWordHits += 1;
    } else if (token.length >= 3 && titleWords.some((w) => w.startsWith(token) || token.startsWith(w))) {
      titleWordHits += 0.75;
    }

    if (combinedWordSet.has(token)) {
      exactWordHits += 1;
      tokenMatchSum += 1;
    } else if (
      combinedFold.includes(token) ||
      (token.length >= 3 && combinedWordList.some((w) => w.startsWith(token) || token.startsWith(w)))
    ) {
      tokenMatchSum += 0.75;
    }
  }

  const coverage = tokenMatchSum / tokens.length;
  let score = 0;

  if (coverage >= 0.99) {
    score += 260;
    if (exactWordHits === tokens.length) score += 40;
  } else if (coverage > 0) {
    score += Math.round(coverage * 110);
  } else {
    score -= 120;
  }

  // When query has multiple tokens and none match the title while coverage < 1 (e.g. "beny fotos" vs "Mafioso - Beny Jr"),
  // strongly demote artist-only partial matches so real song matches always stay on top.
  if (tokens.length >= 2 && coverage < 0.99 && titleWordHits === 0) {
    score -= 90;
  }

  // Exact or near-exact title / artist alignment
  if (
    titleFold === foldedQuery ||
    combinedFold === foldedQuery ||
    `${artistFold} ${titleFold}`.trim() === foldedQuery
  ) {
    score += 85;
  } else if (artistFold === foldedQuery) {
    score += source === "ytMusic" ? 65 : 30;
  }

  if (titleWordHits > 0) {
    const extraTitleWords = titleWords.filter(
      (w) => !tokenSet.has(w) && !artistWordSet.has(w) && !TITLE_NOISE_ALLOWED.has(w),
    );
    if (extraTitleWords.length === 0) {
      score += 75;
    } else {
      score += Math.max(8, 46 - extraTitleWords.length * 10);
    }
  }

  // Source quality & ordering tie-breaker within equivalent relevance tiers
  if (source === "ytMusic") {
    score += 32 + Math.max(0, 18 - posInSource);
  } else if (source === "ytHtml") {
    score += 18 + Math.max(0, 14 - posInSource * 1.5);
  } else {
    score += 16 + Math.max(0, 10 - posInSource);
  }

  if (isUnwantedVariant(query, track.title, track.artist)) {
    score -= 115;
  }

  if (EMOJI_OR_SPAM_RE.test(track.title)) {
    score -= 35;
  }

  if (track.duration > 0 && track.duration < 50) {
    score -= 45;
  }

  return score;
}

export function rankSearchResults(
  query: string,
  pools: {
    ytMusic: Track[];
    ytHtml: Track[];
    sc: Track[];
  },
  limit = 24,
): Track[] {
  const seen = new Set<string>();
  const scored: Array<{ track: Track; score: number; order: number }> = [];
  let order = 0;

  const pushPool = (list: Track[], source: SearchPoolSource) => {
    for (let i = 0; i < list.length; i += 1) {
      const track = list[i];
      if (!track?.id || seen.has(track.id)) continue;
      if (track.duration > 0 && (track.duration < 30 || track.duration > 900)) continue;
      if (/#shorts/i.test(track.title)) continue;
      seen.add(track.id);
      scored.push({
        track,
        score: scoreSearchCandidate(query, track, source, i),
        order: order++,
      });
    }
  };

  // Deduplicate ytMusic first so square album artwork & cleaner metadata win on matching IDs.
  pushPool(pools.ytMusic, "ytMusic");
  pushPool(pools.ytHtml, "ytHtml");
  pushPool(pools.sc, "sc");

  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, limit).map((item) => item.track);
}


