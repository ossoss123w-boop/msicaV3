import { cleanTitle, foldText, stripFeatTag } from "./music-parsers.ts";

export type RawYouTubeVideoCandidate = {
  videoId: string;
  rawTitle: string;
  channel: string;
  durationSec: number;
  isOfficialArtistChannel?: boolean;
  isVerifiedChannel?: boolean;
};

const YT_ID_RE = /^[A-Za-z0-9_-]{10,12}$/;

const LYRIC_OR_KARAOKE_RE =
  /\b(lyrics?|letra|letras|sub[\s._-]?espanol|subtitulad[oa]s?|traducid[oa]s?|traduccion|karaoke|instrumental|acapella|sing[\s._-]?along|lyric[\s._-]?video|video[\s._-]?lyric)\b/i;

const AUDIO_STATIC_RE =
  /\b(official\s+audio|audio\s+oficial|audio\s+only|solo\s+audio|full\s+album)\b/i;

const UNWANTED_FAN_MOD_RE =
  /\b(sped[\s._-]?up|speed[\s._-]?up|slowed|reverb|nightcore|bass[\s._-]?boosted|8d|mashup|parody|parodia|cover|reaction|reaccion|tutorial|choreography|coreografia|dance[\s._-]?practice|tiktok|shorts|teaser|trailer|behind[\s._-]?the[\s._-]?scenes|making[\s._-]?of|interview|entrevista|podcast|1\s*hour|1\s*hora|loop|live|en\s+vivo|concierto|en\s+directo|acoustic|acustic[oa]|unplugged)\b/i;

const OFFICIAL_MV_RE =
  /\b(official\s+music\s+video|official\s+video|video\s+oficial|videoclip\s+oficial|videoclip|music\s+video|official\s+mv|m\/v|video\s+clip)\b/i;

const VISUALIZER_RE = /\b(visualizer|visualizador|canvas)\b/i;

function readRunsText(runs: unknown): string {
  if (!Array.isArray(runs)) return "";
  return runs
    .map((r) => (r && typeof r === "object" && typeof (r as { text?: unknown }).text === "string" ? (r as { text: string }).text : ""))
    .join("");
}

function parseDurationText(raw: string): number {
  const parts = raw
    .trim()
    .split(":")
    .map((p) => Number(p))
    .filter((n) => Number.isFinite(n));
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  return 0;
}

export function parseRawYouTubeVideoSearch(html: string): RawYouTubeVideoCandidate[] {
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

  const sections =
    root?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents ?? [];
  const results: RawYouTubeVideoCandidate[] = [];
  const seen = new Set<string>();

  for (const section of sections) {
    for (const entry of section?.itemSectionRenderer?.contents ?? []) {
      const video = entry?.videoRenderer as
        | {
            videoId?: string;
            title?: { runs?: unknown; simpleText?: string };
            ownerText?: { runs?: unknown };
            longBylineText?: { runs?: unknown };
            lengthText?: { simpleText?: string };
            badges?: Array<{ metadataBadgeRenderer?: { style?: string } }>;
            ownerBadges?: Array<{ metadataBadgeRenderer?: { style?: string; tooltip?: string } }>;
          }
        | undefined;
      if (!video?.videoId || !YT_ID_RE.test(video.videoId) || seen.has(video.videoId)) continue;
      const isLive = video.badges?.some((b) => b.metadataBadgeRenderer?.style === "BADGE_STYLE_TYPE_LIVE_NOW");
      if (isLive) continue;

      const rawTitle = (readRunsText(video.title?.runs) || video.title?.simpleText || "").trim();
      if (!rawTitle) continue;
      const durationSec = parseDurationText(video.lengthText?.simpleText ?? "");
      if (durationSec <= 0) continue;

      const channel = (
        readRunsText(video.ownerText?.runs) ||
        readRunsText(video.longBylineText?.runs) ||
        "YouTube"
      ).trim();

      const ownerBadges = Array.isArray(video.ownerBadges) ? video.ownerBadges : [];
      const isOfficialArtistChannel = ownerBadges.some(
        (b) => b.metadataBadgeRenderer?.style === "BADGE_STYLE_TYPE_VERIFIED_ARTIST",
      );
      const isVerifiedChannel =
        isOfficialArtistChannel ||
        ownerBadges.some((b) => b.metadataBadgeRenderer?.style === "BADGE_STYLE_TYPE_VERIFIED");

      seen.add(video.videoId);
      results.push({
        videoId: video.videoId,
        rawTitle,
        channel,
        durationSec,
        isOfficialArtistChannel,
        isVerifiedChannel,
      });
      if (results.length >= 24) return results;
    }
  }

  return results;
}

const TITLE_STOPWORDS = new Set([
  "el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "en", "y", "a", "o",
  "con", "por", "para", "mi", "tu", "su", "te", "me", "se", "no", "si", "que",
  "the", "an", "of", "in", "on", "at", "to", "for", "and", "or", "with", "my", "your", "it", "is", "be",
]);

const MV_NOISE_TOKENS = new Set([
  "official", "music", "video", "oficial", "videoclip", "clip", "mv", "hd", "4k", "uhd", "hq",
  "audio", "explicit", "clean", "version", "edit", "feat", "featuring", "ft", "prod", "by", "dir",
  "directed", "youtube", "vevo",
]);

function significantWords(text: string): string[] {
  return foldText(text)
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function coreTitleWords(text: string): string[] {
  const all = significantWords(text);
  const core = all.filter((w) => !TITLE_STOPWORDS.has(w));
  return core.length > 0 ? core : all;
}

function extractCandidateSongTitleFold(rawTitle: string, targetArtistPrimary: string): string {
  let s = rawTitle
    .replace(/\([^)]*(?:official|video|oficial|videoclip|mv|hd|4k|audio|explicit|prod|dir|visualizer)[^)]*\)/gi, " ")
    .replace(/\[[^\]]*(?:official|video|oficial|videoclip|mv|hd|4k|audio|explicit|prod|dir|visualizer)[^\]]*\]/gi, " ")
    .replace(/\b(?:official\s+music\s+video|official\s+video|video\s+oficial|videoclip\s+oficial|videoclip|music\s+video|official\s+mv)\b/gi, " ");
  s = stripFeatTag(cleanTitle(s));
  const dashSplit = s.split(/\s+[-–—|:]\s+/);
  if (dashSplit.length >= 2 && targetArtistPrimary) {
    const leftFold = foldText(dashSplit[0] ?? "");
    const artistTokens = significantWords(targetArtistPrimary);
    if (artistTokens.some((t) => leftFold.includes(t))) {
      s = dashSplit.slice(1).join(" - ");
    }
  }
  return foldText(s.replace(/\s+/g, " ").trim());
}

export function buildOfficialVideoQueries(title: string, artist: string): string[] {
  const baseTitle = (stripFeatTag(cleanTitle(title)) || cleanTitle(title) || title)
    .replace(/[^\p{L}\p{N}\s'&-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const primaryArtist = artist
    .split(/[,/&]|\b(?:ft\.?|feat\.?|featuring|with|con|x)\b/i)[0]
    ?.replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim() ?? "";
  const isKnownArtist =
    Boolean(primaryArtist) && !/^(youtube|youtube music|audius|soundcloud|desconocido)$/i.test(primaryArtist);

  if (!baseTitle) return [];
  const queries: string[] = [];
  if (isKnownArtist) {
    queries.push(`${primaryArtist} ${baseTitle} official music video`);
    queries.push(`${primaryArtist} ${baseTitle} video oficial`);
  } else {
    queries.push(`${baseTitle} official music video`);
    queries.push(`${baseTitle} video oficial`);
  }
  return queries;
}

export function buildBroadVideoFallbackQuery(title: string, artist: string): string | null {
  const baseTitle = (stripFeatTag(cleanTitle(title)) || cleanTitle(title) || title)
    .replace(/[^\p{L}\p{N}\s'&-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const primaryArtist = artist
    .split(/[,/&]|\b(?:ft\.?|feat\.?|featuring|with|con|x)\b/i)[0]
    ?.replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim() ?? "";
  const isKnownArtist =
    Boolean(primaryArtist) && !/^(youtube|youtube music|audius|soundcloud|desconocido)$/i.test(primaryArtist);

  if (!baseTitle) return null;
  return isKnownArtist ? `${primaryArtist} ${baseTitle}` : baseTitle;
}

export function scoreOfficialMusicVideoCandidate(
  target: { title: string; artist: string; durationSec?: number },
  cand: RawYouTubeVideoCandidate,
): number {
  const titleRawFold = foldText(cand.rawTitle);
  const channelFold = foldText(cand.channel);
  const targetTitleBase = stripFeatTag(cleanTitle(target.title)) || cleanTitle(target.title) || target.title;
  const targetTitleFold = foldText(targetTitleBase);
  const targetFullTitleFold = foldText(target.title);
  const targetArtistPrimary =
    target.artist.split(/[,/&]|\b(?:ft\.?|feat\.?|featuring|with|con|x)\b/i)[0]?.trim() ?? target.artist;
  const targetArtistFold = foldText(targetArtistPrimary);
  const isKnownArtist =
    Boolean(targetArtistFold) && !/^(youtube|youtube music|audius|soundcloud|desconocido)$/i.test(targetArtistFold);

  // 1. Strict song title verification (never allow a different song by the same artist)
  const candTitleWords = significantWords(cand.rawTitle);
  const candTitleWordSet = new Set(candTitleWords);
  const coreWords = coreTitleWords(targetTitleBase);
  if (coreWords.length > 0) {
    let matchedCore = 0;
    for (const token of coreWords) {
      if (candTitleWordSet.has(token) || (token.length >= 4 && titleRawFold.includes(token))) {
        matchedCore += 1;
      }
    }
    const coreRatio = matchedCore / coreWords.length;
    if (coreWords.length <= 3 ? matchedCore < coreWords.length : coreRatio < 0.75) {
      return -9999;
    }
  }

  let score = 0;

  // 2. Duration sanity
  if (cand.durationSec < 45 || cand.durationSec > 720) {
    score -= 420;
  }

  // 3. Exact clean song-title match & extra unrelated word penalty
  const extractedSongTitleFold = extractCandidateSongTitleFold(cand.rawTitle, targetArtistPrimary);
  if (extractedSongTitleFold && targetTitleFold) {
    if (extractedSongTitleFold === targetTitleFold) {
      score += 220;
    } else {
      const targetTokenSet = new Set(significantWords(target.title));
      const artistTokenSet = new Set(significantWords(target.artist));
      const candSongCore = coreTitleWords(extractedSongTitleFold);
      let extraWords = 0;
      for (const word of candSongCore) {
        if (!targetTokenSet.has(word) && !artistTokenSet.has(word) && !MV_NOISE_TOKENS.has(word)) {
          extraWords += 1;
        }
      }
      if (extraWords > 0) {
        score -= extraWords * 160;
      }
    }
  }

  // 4. Artist match (title or channel)
  if (isKnownArtist) {
    const artistTokens = significantWords(targetArtistPrimary);
    const artistMatchedInTitle = artistTokens.length > 0 && artistTokens.every((t) => titleRawFold.includes(t));
    const artistMatchedInChannel =
      channelFold.includes(targetArtistFold) ||
      (artistTokens.length > 0 && artistTokens.every((t) => channelFold.includes(t)));
    if (artistMatchedInChannel) score += 115;
    if (artistMatchedInTitle) score += 75;
    if (!artistMatchedInChannel && !artistMatchedInTitle) {
      score -= 450;
    }
  }

  // 5. Strong penalties against lyric videos, static audio/topic, speed mods, live, covers, sequels
  const isTopicChannel = /\btopic$/.test(channelFold) || channelFold.endsWith(" - topic");
  if (isTopicChannel) {
    score -= 280;
  }

  if (!targetFullTitleFold.includes("lyric") && !targetFullTitleFold.includes("letra")) {
    if (LYRIC_OR_KARAOKE_RE.test(titleRawFold) || LYRIC_OR_KARAOKE_RE.test(channelFold)) {
      score -= 520;
    }
  }

  if (AUDIO_STATIC_RE.test(titleRawFold) || /\(audio\)|\[audio\]/i.test(cand.rawTitle)) {
    score -= 260;
  }

  const fanMatch = cand.rawTitle.match(UNWANTED_FAN_MOD_RE);
  if (fanMatch) {
    const matchedWord = foldText(fanMatch[0]);
    if (!targetFullTitleFold.includes(matchedWord)) {
      score -= 340;
    }
  }

  if (!targetFullTitleFold.includes("remix") && /\bremix\b/i.test(titleRawFold)) {
    score -= 280;
  }

  if (!/\b(part|parte|pt)\s*2\b|\bii\b/i.test(targetFullTitleFold) && /\b(part|parte|pt)\s*2\b|\bii\b/i.test(titleRawFold)) {
    score -= 320;
  }

  // 6. Strong boosts for genuine official music videos
  if (OFFICIAL_MV_RE.test(titleRawFold)) {
    score += 270;
  } else if (VISUALIZER_RE.test(titleRawFold)) {
    score -= 70;
  }

  if (cand.isOfficialArtistChannel) {
    score += 130;
  } else if (cand.isVerifiedChannel) {
    score += 55;
  }

  if (channelFold.includes("vevo")) {
    score += 115;
  }

  if (/\b(hd|4k|uhd)\b/i.test(titleRawFold) && OFFICIAL_MV_RE.test(titleRawFold)) {
    score += 25;
  }

  // 7. Duration proximity (allow intros/outros on official MVs: -15s to +55s)
  if (target.durationSec && target.durationSec > 0 && cand.durationSec > 0) {
    const diff = cand.durationSec - target.durationSec;
    if (Math.abs(diff) <= 15) {
      score += 65;
    } else if (diff >= -15 && diff <= 55) {
      score += 30;
    } else if (diff < -25 || diff > 130) {
      score -= 190;
    }
  }

  return score;
}

export function pickBestOfficialMusicVideo(
  target: { title: string; artist: string; durationSec?: number },
  candidates: RawYouTubeVideoCandidate[],
): RawYouTubeVideoCandidate | null {
  if (!candidates.length) return null;
  let best: RawYouTubeVideoCandidate | null = null;
  let bestScore = -Infinity;

  for (const cand of candidates) {
    const score = scoreOfficialMusicVideoCandidate(target, cand);
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  if (!best || bestScore <= 20) return null;
  return best;
}
