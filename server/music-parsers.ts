import type { PreferredAudioSource } from "../src/lib/playback-logic.ts";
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
  /\b(karaoke|instrumental|cover|slowed|reverb|8d|nightcore|sped up|spedup|speed up|speedup|spedd up|spped up|acelerada|acelerado|mas rapida|tik tok|tiktok|chipmunk|pitched|pitch up|bass boosted|dj mix|remix|rmx|live|edit|flip|mashup|mash|blend|bootleg|remake|intro|outro|bpm|acapella|extended|rework|8 bit|8bit|lofi|lo fi|type beat|snippet|teaser|adelanto|previo)\b|\b(?:x?(?:1\.[0-9]+|0\.[0-9]+)x?|(?:1|0)\s+[0-9]{1,2}x)\b/i;

const QUERY_STOPWORDS = new Set(["de", "del", "el", "la", "los", "las", "con", "ft", "feat", "featuring", "by", "vs", "por", "y", "a", "en"]);
const TITLE_NOISE_ALLOWED = new Set([
  "jr",
  "junior",
  "el",
  "la",
  "los",
  "las",
  "de",
  "del",
  "y",
  "a",
  "en",
  "the",
  "ft",
  "feat",
  "con",
  "official",
  "oficial",
  "audio",
  "video",
  "letra",
  "lyrics",
  "hd",
  "4k",
  "explicit",
  "prod",
]);
const EMOJI_OR_SPAM_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]|\.(mp3|wav|m4a|flac)\b|@\w+|\bprod\.?\b/iu;

const TOKEN_ALIASES: Record<string, string> = {
  junior: "jr",
  benny: "beny",
};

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

function normalizeWord(word: string): string {
  return TOKEN_ALIASES[word] ?? word;
}

function tokenizeFoldedWords(value: string): string[] {
  return foldText(value)
    .split(" ")
    .filter(Boolean)
    .map(normalizeWord);
}

export function stripFeatTag(value: string): string {
  return cleanTitle(value)
    .replace(/\s*[([][^)\]]*\b(ft\.?|feat\.?|featuring|con|prod\.?)(?=\s|[^a-zA-Z0-9])[^)\]]*[)\]]/gi, "")
    .replace(/\s+\b(?:ft\.?|feat\.?|featuring)(?=\s)\s+[^-–—]+(?=\s+[-–—]\s+)/gi, "")
    .replace(/\s+\b(?:ft\.?|feat\.?|featuring)(?=\s)\s+.*$/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function isUnwantedVariant(targetTitle: string, candidateTitle: string, candidateArtist = ""): boolean {
  const foldedTarget = foldText(targetTitle);
  if (VARIANT_RE.test(foldedTarget) || VARIANT_RE.test(targetTitle)) return false;
  const foldedCand = foldText(candidateTitle);
  const foldedArtist = foldText(candidateArtist);
  if (VARIANT_RE.test(foldedCand) || VARIANT_RE.test(candidateTitle) || VARIANT_RE.test(foldedArtist) || VARIANT_RE.test(candidateArtist)) {
    return true;
  }
  if (!/\bx\b/.test(foldedTarget) && /\bx\b/.test(foldedCand)) return true;
  return false;
}

const GENERIC_UPLOADER_RE = /^(youtube|youtube music|soundcloud|audius|desconocido|various artists|topic)$/i;

function stripNonVariantParens(value: string): string {
  return value.replace(/\s*[([][^)\]]*[)\]]/g, " ").replace(/\s{2,}/g, " ").trim();
}

/**
 * Strict studio-timing check used when substituting an audio stream for an official track.
 * Rejects 5%-15% sped-up/slowed copyright-evasion uploads that break playback speed and lyrics sync.
 */
export function hasExactTimingMatch(
  targetDurationSec: number | undefined,
  candidateDurationSec: number | undefined,
): boolean {
  if (!targetDurationSec || targetDurationSec <= 0 || !candidateDurationSec || candidateDurationSec <= 0) {
    return true;
  }
  const tolerance = Math.min(6, Math.max(4, Math.round(targetDurationSec * 0.03)));
  return Math.abs(targetDurationSec - candidateDurationSec) <= tolerance;
}

/**
 * Verifies with high confidence that a candidate audio stream (e.g. SoundCloud / Audius)
 * is genuinely the exact same song & artist as the target track — never a different
 * song, mashup, speed-up, or unrelated cover.
 */
export function isStrictTrackMatch(
  target: SpotifyTrackInput,
  candidate: Track,
  options?: { requireArtist?: boolean },
): boolean {
  if (isUnwantedVariant(target.title, candidate.title, candidate.artist)) {
    return false;
  }

  if (target.durationSec && target.durationSec > 0 && candidate.duration > 0) {
    const maxDiff = Math.min(30, Math.max(12, Math.round(target.durationSec * 0.12)));
    if (Math.abs(target.durationSec - candidate.duration) > maxDiff) {
      return false;
    }
  }

  const strippedTarget = stripFeatTag(target.title);
  const strippedCand = stripFeatTag(candidate.title);
  const targetTitleWords = tokenizeFoldedWords(strippedTarget);
  const candTitleWords = tokenizeFoldedWords(strippedCand);
  const candArtistWords = tokenizeFoldedWords(candidate.artist);
  const targetArtistWords = tokenizeFoldedWords(target.artist);

  if (targetTitleWords.length === 0 || candTitleWords.length === 0) return false;

  const candCombinedSet = new Set([...candTitleWords, ...candArtistWords]);
  const candTitleSet = new Set(candTitleWords);
  const targetArtistSet = new Set(targetArtistWords);

  // Separate distinctive title words from artist words (in case target.title already includes "Beny Jr - Fotos")
  const coreTitleWords = targetTitleWords.filter(
    (w) => !QUERY_STOPWORDS.has(w) && (!targetArtistSet.has(w) || w.length >= 3),
  );
  const titleWordsToCheck = coreTitleWords.length > 0 ? coreTitleWords : targetTitleWords;

  const significantArtistWords = targetArtistWords.filter((w) => w.length >= 2 && !QUERY_STOPWORDS.has(w));
  const checkWordsInList = (needles: string[], haystack: string[]): boolean => {
    const haySet = new Set(haystack);
    return needles.every(
      (w) => haySet.has(w) || (w.length >= 4 && haystack.some((cw) => cw.startsWith(w) || w.startsWith(cw))),
    );
  };
  const hasAnyArtistToken = (haystack: string[]): boolean => {
    if (significantArtistWords.length === 0) return false;
    const haySet = new Set(haystack);
    return significantArtistWords.some(
      (w) => haySet.has(w) || (w.length >= 4 && haystack.some((cw) => cw.includes(w) || w.includes(cw))),
    );
  };

  // Every meaningful word of the song title MUST exist in the candidate title
  let titleWordHits = 0;
  for (const w of titleWordsToCheck) {
    const inTitle = candTitleSet.has(w) || (w.length >= 4 && candTitleWords.some((cw) => cw.startsWith(w) || w.startsWith(cw)));
    if (inTitle) {
      titleWordHits += 1;
    } else {
      return false;
    }
  }
  if (titleWordHits === 0) return false;

  // Detect "Artist1, Artist2 - Song (Album/Chapter)" OR "Song - Artist1, Artist2"
  // so collaborator names in the artist segment do not trigger a false foreign-word rejection.
  let songWordsForForeignCheck = candTitleWords;
  const dashParts = strippedCand.split(/\s+[-–—]\s+/);
  if (dashParts.length >= 2) {
    const leftWords = tokenizeFoldedWords(stripNonVariantParens(dashParts[0] ?? ""));
    const rightWords = tokenizeFoldedWords(stripNonVariantParens(dashParts.slice(1).join(" - ")));
    if (checkWordsInList(titleWordsToCheck, rightWords) && (hasAnyArtistToken(leftWords) || leftWords.length >= 1)) {
      songWordsForForeignCheck = rightWords;
    } else if (checkWordsInList(titleWordsToCheck, leftWords) && (hasAnyArtistToken(rightWords) || rightWords.length >= 1)) {
      songWordsForForeignCheck = leftWords;
    }
  }

  // Reject candidates whose song title introduces extra unrelated song words (e.g. "Revolver Freestyle" when target is "Freestyle",
  // or "Mariachi Freestyle" / "Freestyle X" / different song mashups).
  const targetTitleAndArtist = new Set([...targetTitleWords, ...targetArtistWords, ...TITLE_NOISE_ALLOWED]);
  const foreignCandWords = songWordsForForeignCheck.filter((w) => w.length >= 2 && !targetTitleAndArtist.has(w));
  if (foreignCandWords.length > 0) {
    // Allow at most 1 short extra word ONLY if candidate title clearly contains the full target title and target had >= 2 words
    if (titleWordsToCheck.length < 2 || foreignCandWords.length > 1) {
      return false;
    }
  }

  // Artist check: when target.artist is a real artist name, require artist alignment
  const needArtist = options?.requireArtist !== false && target.artist.trim().length > 0 && !GENERIC_UPLOADER_RE.test(target.artist.trim());
  if (needArtist && significantArtistWords.length > 0) {
    const artistMatches = significantArtistWords.some(
      (w) =>
        candCombinedSet.has(w) ||
        (w.length >= 4 && [...candCombinedSet].some((cw) => cw.includes(w) || w.includes(cw))),
    );
    if (!artistMatches) {
      // Fallback for fan-uploaded YouTube videos titled "Song - RealArtist" or "Song RealArtist" where target.artist is a fan channel name:
      // require all meaningful tokens in candidate, close duration (<=12s), and either explicit " - " split or >= 3 tokens.
      const hasTitleSplit = /\s+[-–—]\s+/.test(target.title);
      const allTargetTitleInCand = targetTitleWords
        .filter((w) => !QUERY_STOPWORDS.has(w))
        .every((w) => candCombinedSet.has(w));
      const tightDurationMatch =
        Boolean(target.durationSec) &&
        candidate.duration > 0 &&
        Math.abs((target.durationSec ?? 0) - candidate.duration) <= 12;
      if (
        !(
          allTargetTitleInCand &&
          tightDurationMatch &&
          ((hasTitleSplit && targetTitleWords.length >= 2) || targetTitleWords.length >= 3)
        )
      ) {
        return false;
      }
    }
  }

  return true;
}

export function scoreTrackCandidate(target: SpotifyTrackInput, candidate: Track): number {
  const wantedTitle = tokenizeFoldedWords(target.title).join(" ");
  const wantedArtist = tokenizeFoldedWords(target.artist).join(" ");
  const candTitle = tokenizeFoldedWords(candidate.title).join(" ");
  const candArtist = tokenizeFoldedWords(candidate.artist).join(" ");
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

export type SearchPoolSource = "ytMusic" | "ytHtml" | "sc" | "audius" | "tidal" | "saavn";

function tokenizeSearchQuery(query: string): string[] {
  const all = tokenizeFoldedWords(query);
  const meaningful = all.filter((token) => !QUERY_STOPWORDS.has(token) && token.length >= 2);
  if (meaningful.length > 0) return Array.from(new Set(meaningful));
  return Array.from(new Set(all));
}

export function scoreSearchCandidate(
  query: string,
  track: Track,
  source: SearchPoolSource,
  posInSource: number,
  preferSource: PreferredAudioSource = "youtube",
): number {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return 0;

  const foldedQuery = tokens.join(" ");
  const titleWords = tokenizeFoldedWords(track.title);
  const artistWords = tokenizeFoldedWords(track.artist);
  const titleFold = titleWords.join(" ");
  const artistFold = artistWords.join(" ");
  const combinedFold = `${titleFold} ${artistFold}`.trim();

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

  if (tokens.length >= 2 && coverage < 0.99 && titleWordHits === 0) {
    score -= 90;
  }

  if (
    titleFold === foldedQuery ||
    combinedFold === foldedQuery ||
    `${artistFold} ${titleFold}`.trim() === foldedQuery
  ) {
    score += 85;
  } else if (artistFold === foldedQuery) {
    if (preferSource === "soundcloud") {
      score += source === "sc" ? 68 : source === "ytMusic" ? 52 : 30;
    } else {
      score += source === "ytMusic" ? 68 : source === "sc" ? 52 : source === "ytHtml" ? 44 : 30;
    }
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

  if (preferSource === "soundcloud") {
    if (source === "sc") {
      score += 42 + Math.max(0, 18 - posInSource);
    } else if (source === "ytMusic") {
      score += 28 + Math.max(0, 14 - posInSource);
    } else if (source === "tidal") {
      score += 26 + Math.max(0, 12 - posInSource);
    } else if (source === "saavn") {
      score += 22 + Math.max(0, 10 - posInSource);
    } else if (source === "audius") {
      score += 20 + Math.max(0, 10 - posInSource);
    } else {
      score += 18 + Math.max(0, 12 - posInSource * 1.5);
    }
  } else {
    if (source === "ytMusic") {
      score += 46 + Math.max(0, 18 - posInSource);
    } else if (source === "ytHtml") {
      score += 32 + Math.max(0, 14 - posInSource * 1.5);
    } else if (source === "tidal") {
      score += 30 + Math.max(0, 12 - posInSource);
    } else if (source === "sc") {
      score += 26 + Math.max(0, 12 - posInSource);
    } else if (source === "saavn") {
      score += 24 + Math.max(0, 10 - posInSource);
    } else {
      score += 18 + Math.max(0, 10 - posInSource);
    }
  }

  const unwantedVariant = isUnwantedVariant(query, track.title, track.artist);
  if (unwantedVariant) {
    score -= 420;
  } else if (exactWordHits === tokens.length && titleWordHits > 0) {
    if (preferSource === "soundcloud") {
      if (source === "sc") score += 24;
      else if (source === "audius") score += 10;
    } else {
      if (source === "ytMusic") score += 24;
      else if (source === "ytHtml") score += 14;
      else if (source === "sc") score += 10;
    }
  }

  if (source === "ytHtml" && /\b(lyrics|letra|posting|sub\s*espanol|traducida)\b/i.test(`${track.title} ${track.artist}`)) {
    score -= 28;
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
    audius?: Track[];
    tidal?: Track[];
    saavn?: Track[];
  },
  limit = 24,
  preferSource: PreferredAudioSource = "youtube",
): Track[] {
  const seen = new Set<string>();
  const scored: Array<{ track: Track; score: number; order: number }> = [];
  let order = 0;

  // Build reference durations from official YouTube Music tracks so sped-up/slowed fan uploads are demoted
  const officialDurations: Array<{ titleWords: string[]; duration: number }> = [];
  for (const yt of pools.ytMusic) {
    if (yt.duration >= 50 && !isUnwantedVariant(query, yt.title, yt.artist)) {
      const titleWords = tokenizeFoldedWords(stripFeatTag(yt.title)).filter((w) => !QUERY_STOPWORDS.has(w));
      if (titleWords.length > 0) officialDurations.push({ titleWords, duration: yt.duration });
    }
  }

  const pushPool = (list: Track[], source: SearchPoolSource) => {
    for (let i = 0; i < list.length; i += 1) {
      const track = list[i];
      if (!track?.id || seen.has(track.id)) continue;
      if (track.duration > 0 && (track.duration < 30 || track.duration > 900)) continue;
      if (/#shorts/i.test(track.title)) continue;
      seen.add(track.id);
      let score = scoreSearchCandidate(query, track, source, i, preferSource);

      if ((source === "sc" || source === "audius" || source === "tidal" || source === "saavn") && track.duration > 0 && officialDurations.length > 0) {
        const candWords = new Set(tokenizeFoldedWords(stripFeatTag(track.title)));
        const matchedRef = officialDurations.find((ref) =>
          ref.titleWords.every((w) => candWords.has(w)),
        );
        if (matchedRef) {
          const tol = Math.max(7, Math.round(matchedRef.duration * 0.045));
          if (Math.abs(matchedRef.duration - track.duration) > tol) {
            score -= 280;
          }
        }
      }

      scored.push({
        track,
        score,
        order: order++,
      });
    }
  };

  if (preferSource === "soundcloud") {
    pushPool(pools.sc, "sc");
    pushPool(pools.tidal ?? [], "tidal");
    pushPool(pools.ytMusic, "ytMusic");
    pushPool(pools.saavn ?? [], "saavn");
    pushPool(pools.ytHtml, "ytHtml");
    pushPool(pools.audius ?? [], "audius");
  } else {
    pushPool(pools.ytMusic, "ytMusic");
    pushPool(pools.tidal ?? [], "tidal");
    pushPool(pools.ytHtml, "ytHtml");
    pushPool(pools.sc, "sc");
    pushPool(pools.saavn ?? [], "saavn");
    pushPool(pools.audius ?? [], "audius");
  }

  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, limit).map((item) => item.track);
}

export type MultiPlatformSource =
  | { platform: "spotify"; url: string }
  | { platform: "youtube"; listId: string; url: string }
  | { platform: "soundcloud"; url: string }
  | { platform: "apple_music"; country: string; kind: "playlist" | "album"; id: string; url: string }
  | { platform: "deezer"; kind: "playlist" | "album" | "track"; id: string; url: string }
  | { platform: "tidal"; kind: "playlist" | "album" | "track"; id: string; url: string }
  | { platform: "text"; text: string };

const YT_LIST_RE = /(?:youtube\.com|music\.youtube\.com)\/(?:playlist|watch)\?[^#\s]*\blist=([A-Za-z0-9_-]{8,})/i;
const SOUNDCLOUD_SET_RE = /https?:\/\/(?:m\.|on\.)?soundcloud\.com\/[A-Za-z0-9_.-]+(?:\/sets\/[A-Za-z0-9_.-]+|\/likes)?/i;
const APPLE_MUSIC_RE = /https?:\/\/music\.apple\.com\/([a-z]{2})\/(playlist|album)\/[^/]+\/(pl\.[A-Za-z0-9._-]+|\d+)/i;
const DEEZER_RE = /https?:\/\/(?:www\.)?deezer\.com\/(?:[a-z]{2}\/)?(playlist|album|track)\/(\d+)/i;
const TIDAL_RE = /https?:\/\/(?:listen\.)?tidal\.com\/(?:browse\/)?(playlist|album|track)\/([A-Za-z0-9-]+)/i;

export function detectTransferInput(raw: string): MultiPlatformSource {
  const trimmed = raw.trim();
  if (parseSpotifyUrl(trimmed)) {
    return { platform: "spotify", url: trimmed };
  }
  const ytMatch = trimmed.match(YT_LIST_RE);
  if (ytMatch?.[1]) {
    return { platform: "youtube", listId: ytMatch[1], url: trimmed };
  }
  const appleMatch = trimmed.match(APPLE_MUSIC_RE);
  if (appleMatch?.[1] && appleMatch[2] && appleMatch[3]) {
    return {
      platform: "apple_music",
      country: appleMatch[1].toLowerCase(),
      kind: appleMatch[2].toLowerCase() as "playlist" | "album",
      id: appleMatch[3],
      url: trimmed,
    };
  }
  const deezerMatch = trimmed.match(DEEZER_RE);
  if (deezerMatch?.[1] && deezerMatch[2]) {
    return {
      platform: "deezer",
      kind: deezerMatch[1].toLowerCase() as "playlist" | "album" | "track",
      id: deezerMatch[2],
      url: trimmed,
    };
  }
  const tidalMatch = trimmed.match(TIDAL_RE);
  if (tidalMatch?.[1] && tidalMatch[2]) {
    return {
      platform: "tidal",
      kind: tidalMatch[1].toLowerCase() as "playlist" | "album" | "track",
      id: tidalMatch[2],
      url: trimmed,
    };
  }
  if (SOUNDCLOUD_SET_RE.test(trimmed)) {
    return { platform: "soundcloud", url: trimmed };
  }
  return { platform: "text", text: trimmed };
}

export function parseM3uOrTextTracklist(rawText: string, fallbackName = "Lista importada"): {
  name: string;
  items: SpotifyTrackInput[];
} {
  const trimmed = rawText.trim();
  if (!trimmed) return { name: fallbackName, items: [] };

  // JSON array support (e.g. Soundiiz/TuneMyMusic JSON export)
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const rows = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object" && Array.isArray((parsed as { tracks?: unknown }).tracks)
          ? (parsed as { tracks: unknown[] }).tracks
          : [];
      const jsonItems: SpotifyTrackInput[] = [];
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const r = row as Record<string, unknown>;
        const title = String(r.title ?? r.name ?? r.track ?? "").trim();
        const artist = String(r.artist ?? r.artists ?? r.author ?? "").trim();
        const dur = Number(r.durationSec ?? r.duration ?? 0);
        if (title) {
          jsonItems.push({
            title: title.slice(0, 180),
            artist: artist.slice(0, 180),
            ...(Number.isFinite(dur) && dur > 0 ? { durationSec: Math.round(dur > 2000 ? dur / 1000 : dur) } : {}),
          });
        }
      }
      if (jsonItems.length > 0) {
        const listName =
          !Array.isArray(parsed) && parsed && typeof parsed === "object" && typeof (parsed as { name?: unknown }).name === "string"
            ? (parsed as { name: string }).name.trim().slice(0, 60)
            : fallbackName;
        return { name: listName || fallbackName, items: jsonItems.slice(0, 500) };
      }
    } catch {
      /* fall through to text/CSV/M3U parser */
    }
  }

  const lines = trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const items: SpotifyTrackInput[] = [];
  let playlistName = fallbackName;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.startsWith("#PLAYLIST:")) {
      const candidateName = line.slice(10).trim().slice(0, 60);
      if (candidateName) playlistName = candidateName;
      continue;
    }
    if (line.startsWith("#EXTINF:")) {
      const commaIdx = line.indexOf(",");
      const rawMeta = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : "";
      const durPart = Number(line.slice(8, commaIdx >= 0 ? commaIdx : undefined).trim());
      if (rawMeta) {
        const dashSplit = rawMeta.split(/\s+[-–—]\s+/);
        if (dashSplit.length >= 2) {
          items.push({
            artist: dashSplit[0]!.trim().slice(0, 180),
            title: dashSplit.slice(1).join(" - ").trim().slice(0, 180),
            ...(Number.isFinite(durPart) && durPart > 0 ? { durationSec: Math.round(durPart) } : {}),
          });
        } else {
          items.push({
            title: rawMeta.slice(0, 180),
            artist: "",
            ...(Number.isFinite(durPart) && durPart > 0 ? { durationSec: Math.round(durPart) } : {}),
          });
        }
      }
      continue;
    }
    if (line.startsWith("#")) continue;
    // Skip file paths immediately following #EXTINF when we already added it
    if (/\.(mp3|m4a|flac|wav|ogg|aac|opus)$/i.test(line) || /^[A-Za-z]:\\/.test(line) || line.startsWith("/")) {
      continue;
    }

    // CSV header detection
    if (i === 0 && /^(title|track|nombre|cancion)[,;]\s*(artist|artista)/i.test(line)) {
      continue;
    }

    // CSV "Title, Artist" or "Title;Artist"
    const csvSep = line.includes(";") ? ";" : line.includes("\t") ? "\t" : null;
    if (csvSep) {
      const cols = line.split(csvSep).map((c) => c.replace(/^["']|["']$/g, "").trim());
      if (cols[0]) {
        items.push({ title: cols[0].slice(0, 180), artist: (cols[1] ?? "").slice(0, 180) });
        continue;
      }
    }

    const cleaned = line.replace(/^\d+[.)]\s+/, "").trim();
    const dashParts = cleaned.split(/\s+[-–—]\s+/);
    if (dashParts.length >= 2) {
      items.push({
        artist: dashParts[0]!.trim().slice(0, 180),
        title: dashParts.slice(1).join(" - ").trim().slice(0, 180),
      });
      continue;
    }

    const byParts = cleaned.split(/\s+(?:by|de)\s+/i);
    if (byParts.length === 2 && byParts[0] && byParts[1]) {
      items.push({
        title: byParts[0].trim().slice(0, 180),
        artist: byParts[1].trim().slice(0, 180),
      });
      continue;
    }

    if (cleaned.length >= 2 && !/^https?:\/\//i.test(cleaned)) {
      items.push({ title: cleaned.slice(0, 180), artist: "" });
    }
  }

  return { name: playlistName, items: items.slice(0, 500) };
}

export function parseYouTubePlaylistHtml(html: string): { name: string; items: SpotifyTrackInput[] } {
  const match = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (!match?.[1]) return { name: "Playlist de YouTube", items: [] };
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(match[1]) as Record<string, unknown>;
  } catch {
    return { name: "Playlist de YouTube", items: [] };
  }

  const metadata = data.metadata as { playlistMetadataRenderer?: { title?: string } } | undefined;
  const header = data.header as { playlistHeaderRenderer?: { title?: { simpleText?: string; runs?: unknown } } } | undefined;
  const name =
    metadata?.playlistMetadataRenderer?.title ||
    header?.playlistHeaderRenderer?.title?.simpleText ||
    readRunsText(header?.playlistHeaderRenderer?.title?.runs) ||
    "Playlist de YouTube";

  const items: SpotifyTrackInput[] = [];
  const stack: unknown[] = [data];
  while (stack.length > 0 && items.length < 500) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i -= 1) stack.push(node[i]);
      continue;
    }
    const obj = node as Record<string, unknown>;
    const pvr = obj.playlistVideoRenderer as
      | {
          title?: { runs?: unknown; simpleText?: string };
          shortBylineText?: { runs?: unknown };
          lengthSeconds?: string;
        }
      | undefined;
    if (pvr) {
      const rawTitle = (readRunsText(pvr.title?.runs) || pvr.title?.simpleText || "").trim();
      const rawAuthor = readRunsText(pvr.shortBylineText?.runs).trim();
      const dur = Number(pvr.lengthSeconds ?? 0);
      if (rawTitle && !/^(deleted|private)\s+video$/i.test(rawTitle)) {
        const credit = splitCredit(rawTitle, rawAuthor);
        items.push({
          title: credit.title,
          artist: credit.artist === "YouTube" ? "" : credit.artist,
          ...(Number.isFinite(dur) && dur > 0 ? { durationSec: Math.round(dur) } : {}),
        });
      }
      continue;
    }
    for (const val of Object.values(obj)) {
      if (val && typeof val === "object") stack.push(val);
    }
  }

  return { name: name.trim().slice(0, 60) || "Playlist de YouTube", items };
}

export function parseAppleMusicHtml(html: string): { name: string; items: SpotifyTrackInput[] } {
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  let name = (titleMatch?.[1] ?? "Apple Music").replace(/\s+[-–—]\s+Apple Music.*$/i, "").trim().slice(0, 60);
  const items: SpotifyTrackInput[] = [];

  const jsonLdMatches = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const m of jsonLdMatches) {
    try {
      const doc = JSON.parse(m[1] ?? "{}") as {
        name?: string;
        tracks?: Array<{ name?: string; byArtist?: { name?: string } | Array<{ name?: string }>; duration?: string }>;
        track?: Array<{ name?: string; byArtist?: { name?: string } | Array<{ name?: string }>; duration?: string }>;
      };
      if (typeof doc.name === "string" && doc.name.trim()) {
        name = doc.name.trim().slice(0, 60);
      }
      const tracks = doc.tracks ?? doc.track ?? [];
      for (const t of tracks) {
        if (!t?.name) continue;
        const artistRaw = Array.isArray(t.byArtist) ? t.byArtist[0]?.name : t.byArtist?.name;
        let durationSec: number | undefined;
        const isoDur = typeof t.duration === "string" ? t.duration.match(/PT(?:(\d+)M)?(?:(\d+)S)?/i) : null;
        if (isoDur) {
          durationSec = Number(isoDur[1] ?? 0) * 60 + Number(isoDur[2] ?? 0);
        }
        items.push({
          title: t.name.trim(),
          artist: (artistRaw ?? "").trim(),
          ...(durationSec && durationSec > 0 ? { durationSec } : {}),
        });
      }
    } catch {
      /* ignore malformed json-ld */
    }
  }

  if (items.length === 0) {
    const serialized = html.match(/<script[^>]*id=["']serialized-server-data["'][^>]*>([\s\S]*?)<\/script>/i);
    if (serialized?.[1]) {
      try {
        const parsed = JSON.parse(serialized[1]) as unknown;
        const stack: unknown[] = [parsed];
        while (stack.length > 0 && items.length < 300) {
          const node = stack.pop();
          if (!node || typeof node !== "object") continue;
          if (Array.isArray(node)) {
            for (let i = node.length - 1; i >= 0; i -= 1) stack.push(node[i]);
            continue;
          }
          const obj = node as Record<string, unknown>;
          if (typeof obj.title === "string" && typeof obj.artistName === "string") {
            const ms = typeof obj.duration === "number" ? obj.duration : 0;
            items.push({
              title: obj.title.trim(),
              artist: obj.artistName.trim(),
              ...(ms > 1000 ? { durationSec: Math.round(ms / 1000) } : {}),
            });
            continue;
          }
          for (const val of Object.values(obj)) {
            if (val && typeof val === "object") stack.push(val);
          }
        }
      } catch {
        /* ignore */
      }
    }
  }

  return { name: name || "Apple Music", items };
}

export function parseSoundCloudPlaylistHtml(html: string): { name: string; items: SpotifyTrackInput[] } {
  const hydrationMatch = html.match(/window\.__sc_hydration\s*=\s*(\[[\s\S]*?\]);<\/script>/);
  let name = "Playlist de SoundCloud";
  const items: SpotifyTrackInput[] = [];
  if (!hydrationMatch?.[1]) return { name, items };
  try {
    const entries = JSON.parse(hydrationMatch[1]) as Array<{ hydratable?: string; data?: Record<string, unknown> }>;
    for (const entry of entries) {
      if (entry.hydratable === "playlist" && entry.data) {
        if (typeof entry.data.title === "string" && entry.data.title.trim()) {
          name = entry.data.title.trim().slice(0, 60);
        }
        const tracks = Array.isArray(entry.data.tracks) ? entry.data.tracks : [];
        for (const t of tracks) {
          if (!t || typeof t !== "object") continue;
          const row = t as { title?: string; duration?: number; user?: { username?: string } };
          if (!row.title) continue;
          const credit = splitCredit(row.title, row.user?.username ?? "");
          items.push({
            title: credit.title,
            artist: credit.artist === "YouTube" ? "" : credit.artist,
            ...(typeof row.duration === "number" && row.duration > 1000
              ? { durationSec: Math.round(row.duration / 1000) }
              : {}),
          });
        }
      }
    }
  } catch {
    /* ignore */
  }
  return { name, items };
}

export { parseLrcTimestampLines } from "../src/lib/lyrics-parser.ts";
