import { parseAppleMusicTtml, parseLrcTimestampLines } from "../src/lib/lyrics-parser.ts";
import type { LyricsPayload, SyncedLyricLine } from "../src/lib/types.ts";
import { cleanTitle, foldText, isUnwantedVariant, splitCredit, stripFeatTag } from "./music-parsers.ts";

export type LyricProviderId = "better_lyrics" | "lrclib" | "kugou" | "netease";

export type LyricCandidateRecord = {
  source: LyricProviderId;
  synced: SyncedLyricLine[];
  plain: string | null;
  candTitle: string;
  candArtist: string;
  albumName?: string;
  durationSec?: number;
  timingMode: "word" | "line";
  trustedMatch?: boolean;
};

type LrcLibRow = {
  id?: number;
  trackName?: string | null;
  artistName?: string | null;
  albumName?: string | null;
  duration?: number | null;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
};

type KuGouSearchSong = {
  songname?: string;
  singername?: string;
  duration?: number;
  hash?: string;
};

type KuGouLyricsCandidate = {
  id?: string | number;
  accesskey?: string;
  score?: number;
  duration?: number;
};

const STOPWORDS = new Set([
  "el", "la", "los", "las", "un", "una", "de", "del", "en", "y", "a", "o", "con", "por", "para", "mi", "tu", "su", "te", "me", "se", "no", "si", "que",
  "the", "an", "of", "in", "on", "at", "to", "for", "and", "or", "with", "my", "your", "it", "is", "be",
]);

function splitDisplayArtist(raw: string): string {
  return (
    raw
      .split(/[,/&]|\b(?:ft\.?|feat\.?|featuring|with|con|x)\b/i)[0]
      ?.trim() || raw.trim()
  );
}

function titleCoreTokens(text: string): string[] {
  const tokens = foldText(text)
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const core = tokens.filter((t) => !STOPWORDS.has(t));
  return core.length > 0 ? core : tokens;
}

async function fetchJsonWithTimeout(
  url: string,
  signal?: AbortSignal,
  timeoutMs = 3400,
  extraHeaders?: Record<string, string>,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "BY-MONTA/2.0 (LyricsSync)",
        Accept: "application/json",
        ...(extraHeaders ?? {}),
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export function scoreLyricCandidateRecord(
  cand: LyricCandidateRecord,
  targetTitle: string,
  targetArtist: string,
  targetDurationSec?: number,
  sourcesOrder: string[] = ["better_lyrics", "lrclib", "kugou", "netease"],
): number {
  const hasSynced = cand.synced.length >= 3;
  const hasPlain = Boolean(cand.plain && cand.plain.trim().length > 20);
  if (!hasSynced && !hasPlain) return -9999;

  const titleAndAlbum = `${cand.candTitle} ${cand.albumName ?? ""}`.trim();
  if (!cand.trustedMatch && titleAndAlbum && isUnwantedVariant(targetTitle, titleAndAlbum, cand.candArtist)) {
    return -700;
  }

  const wantedTitle = foldText(targetTitle);
  const gotTitle = foldText(cand.candTitle);
  const wantedArtist = foldText(targetArtist);
  const gotArtist = foldText(cand.candArtist);

  let score = hasSynced ? (cand.timingMode === "word" ? 275 : 155) : 15;

  const lastLineMs = hasSynced ? (cand.synced[cand.synced.length - 1]?.timeMs ?? 0) : 0;
  const durationDiff =
    targetDurationSec && targetDurationSec > 0 && cand.durationSec && cand.durationSec > 0
      ? Math.abs(cand.durationSec - targetDurationSec)
      : null;

  if (cand.trustedMatch) {
    // Only give full trustedMatch bonus when duration agrees (or is unknown)
    score += durationDiff !== null && durationDiff > 5 ? 15 : 95;
  } else if (wantedTitle && gotTitle) {
    if (gotTitle === wantedTitle) {
      score += 110;
    } else {
      const coreWanted = titleCoreTokens(targetTitle);
      const gotTokens = new Set(foldText(cand.candTitle).replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean));
      const coreHits = coreWanted.filter((t) => gotTokens.has(t) || gotTitle.includes(t)).length;
      if (coreWanted.length > 0 && coreHits === 0) {
        return -900;
      }
      if (coreWanted.length > 0 && coreHits < coreWanted.length && coreWanted.length <= 3) {
        score -= 220;
      } else if (gotTitle.includes(wantedTitle) || wantedTitle.includes(gotTitle)) {
        score += 65;
      } else if (coreWanted.length > 0) {
        score += Math.round((coreHits / coreWanted.length) * 60);
      }
    }
  }

  if (!cand.trustedMatch && wantedArtist && gotArtist) {
    if (gotArtist === wantedArtist || gotArtist.includes(wantedArtist) || wantedArtist.includes(gotArtist)) {
      score += 75;
    } else {
      const artistWords = wantedArtist.split(/\s+/).filter((w) => w.length >= 2);
      const hit = artistWords.some((w) => gotArtist.includes(w));
      score += hit ? 40 : -90;
    }
  }

  // Penalize corrupt rows whose timestamps run past their own declared duration
  if (hasSynced && cand.durationSec && cand.durationSec > 0 && lastLineMs > (cand.durationSec + 3) * 1000) {
    score -= 260;
  }

  // Duration closeness is crucial to prevent studio-audio vs music-video/edit drift
  if (targetDurationSec && targetDurationSec > 0) {
    if (durationDiff !== null) {
      if (durationDiff <= 1) score += 210;
      else if (durationDiff <= 2) score += 180;
      else if (durationDiff <= 4) score += 135;
      else if (durationDiff <= 7) score += 55;
      else if (durationDiff <= 11) score -= 25;
      else if (durationDiff <= 18) score -= 95;
      else if (durationDiff <= 26) score -= 155;
      else return -850;
    } else {
      // Missing candidate duration: lightly penalize and catch obvious overflow vs target
      score -= 40;
      if (hasSynced && lastLineMs > (targetDurationSec + 5) * 1000) {
        score -= 180;
      }
    }
  }

  // Slight density sanity for synced tracks (reject 1-2 line intros)
  if (hasSynced && cand.synced.length < 5) {
    score -= 95;
  }

  // Honor user's configured provider order gently without breaking duration/word quality
  const orderIdx = sourcesOrder.indexOf(cand.source);
  if (orderIdx >= 0) {
    score += Math.max(0, 14 - orderIdx * 5);
  }

  return score;
}

async function queryBetterLyricsProvider(
  variants: Array<{ title: string; artist: string }>,
  durationSec?: number,
  signal?: AbortSignal,
): Promise<LyricCandidateRecord[]> {
  const out: LyricCandidateRecord[] = [];
  const roundedDur = durationSec && durationSec > 0 ? Math.round(durationSec) : 0;

  for (const v of variants.slice(0, 2)) {
    if (!v.title || !v.artist) continue;
    const params = new URLSearchParams({ s: v.title, a: v.artist });
    if (roundedDur > 0) params.set("d", String(roundedDur));

    const data = (await fetchJsonWithTimeout(
      `https://lyrics-api.boidu.dev/getLyrics?${params.toString()}`,
      signal,
      3300,
    )) as { ttml?: unknown } | null;

    if (!data || typeof data.ttml !== "string") continue;
    const parsed = parseAppleMusicTtml(data.ttml);
    if (parsed.lines.length < 3) continue;

    out.push({
      source: "better_lyrics",
      synced: parsed.lines,
      plain: parsed.plain,
      candTitle: v.title,
      candArtist: v.artist,
      durationSec: parsed.durationSec,
      timingMode: parsed.timingMode,
      trustedMatch: true,
    });
    const durOk =
      !roundedDur ||
      !parsed.durationSec ||
      Math.abs(parsed.durationSec - roundedDur) <= 6;
    if (durOk) break;
  }
  return out;
}

async function queryLrcLibProvider(
  variants: Array<{ title: string; artist: string }>,
  durationSec?: number,
  signal?: AbortSignal,
): Promise<LyricCandidateRecord[]> {
  const roundedDur = durationSec && durationSec > 0 ? Math.round(durationSec) : 0;
  const primary = variants[0];
  if (!primary) return [];

  const urls: string[] = [];
  if (primary.title && primary.artist) {
    const getParams = new URLSearchParams({ track_name: primary.title, artist_name: primary.artist });
    if (roundedDur > 0) getParams.set("duration", String(roundedDur));
    urls.push(`https://lrclib.net/api/get?${getParams.toString()}`);
    urls.push(
      `https://lrclib.net/api/search?track_name=${encodeURIComponent(primary.title)}&artist_name=${encodeURIComponent(primary.artist)}`,
    );
  }
  urls.push(`https://lrclib.net/api/search?q=${encodeURIComponent(`${primary.title} ${primary.artist}`.trim())}`);

  const alt = variants[1];
  if (alt?.title && alt?.artist) {
    urls.push(
      `https://lrclib.net/api/search?track_name=${encodeURIComponent(alt.title)}&artist_name=${encodeURIComponent(alt.artist)}`,
    );
  }

  const responses = await Promise.all(
    Array.from(new Set(urls)).map((url) => fetchJsonWithTimeout(url, signal, 3600)),
  );

  const pool: LrcLibRow[] = [];
  const seen = new Set<string>();
  for (const res of responses) {
    if (!res) continue;
    const rows = Array.isArray(res) ? (res as LrcLibRow[]) : [res as LrcLibRow];
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      if (!row.syncedLyrics && !row.plainLyrics) continue;
      const key = String(row.id ?? `${row.trackName ?? ""}::${row.artistName ?? ""}::${row.duration ?? 0}`);
      if (seen.has(key)) continue;
      seen.add(key);
      pool.push(row);
    }
  }

  const records: LyricCandidateRecord[] = [];
  for (const row of pool) {
    const synced = row.syncedLyrics ? parseLrcTimestampLines(row.syncedLyrics) : [];
    const hasWords = synced.some((line) => Array.isArray(line.words) && line.words.length >= 2);
    records.push({
      source: "lrclib",
      synced,
      plain: row.plainLyrics ?? null,
      candTitle: row.trackName ?? "",
      candArtist: row.artistName ?? "",
      albumName: row.albumName ?? undefined,
      durationSec: typeof row.duration === "number" && row.duration > 0 ? Math.round(row.duration) : undefined,
      timingMode: hasWords ? "word" : "line",
    });
  }
  return records;
}

function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

async function queryKuGouProvider(
  variants: Array<{ title: string; artist: string }>,
  durationSec?: number,
  signal?: AbortSignal,
): Promise<LyricCandidateRecord[]> {
  const v = variants[0];
  if (!v?.title) return [];
  const keyword = `${v.title} ${v.artist}`.trim();
  const searchJson = (await fetchJsonWithTimeout(
    `https://mobileservice.kugou.com/api/v3/search/song?keyword=${encodeURIComponent(keyword)}&pagesize=5`,
    signal,
    3200,
  )) as { data?: { info?: KuGouSearchSong[] } } | null;

  const songs = Array.isArray(searchJson?.data?.info) ? searchJson.data.info : [];
  if (songs.length === 0) return [];

  const targetCore = titleCoreTokens(v.title);
  const matchingSongs = songs
    .filter((s) => {
      if (!s.hash || !s.songname) return false;
      const candFold = foldText(s.songname);
      if (targetCore.length > 0 && !targetCore.some((t) => candFold.includes(t))) return false;
      if (durationSec && durationSec > 0 && typeof s.duration === "number" && s.duration > 0) {
        if (Math.abs(s.duration - durationSec) > 25) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (!durationSec || durationSec <= 0) return 0;
      const da = typeof a.duration === "number" && a.duration > 0 ? Math.abs(a.duration - durationSec) : 999;
      const db = typeof b.duration === "number" && b.duration > 0 ? Math.abs(b.duration - durationSec) : 999;
      return da - db;
    })
    .slice(0, 2);

  const out: LyricCandidateRecord[] = [];
  for (const song of matchingSongs) {
    const durMs = Math.max(0, Math.round((song.duration ?? durationSec ?? 0) * 1000));
    const lyricSearch = (await fetchJsonWithTimeout(
      `https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&hash=${encodeURIComponent(song.hash!)}&duration=${durMs}`,
      signal,
      3000,
    )) as { candidates?: KuGouLyricsCandidate[] } | null;

    const top = Array.isArray(lyricSearch?.candidates) ? lyricSearch.candidates[0] : undefined;
    if (!top?.id || !top.accesskey) continue;

    const downloadJson = (await fetchJsonWithTimeout(
      `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(String(top.id))}&accesskey=${encodeURIComponent(top.accesskey)}&fmt=lrc&charset=utf8`,
      signal,
      3000,
    )) as { content?: string } | null;

    if (!downloadJson?.content) continue;
    let decoded = "";
    try {
      decoded = decodeBase64Utf8(downloadJson.content);
    } catch {
      continue;
    }

    const synced = parseLrcTimestampLines(decoded);
    if (synced.length < 3) continue;
    const hasWords = synced.some((line) => Array.isArray(line.words) && line.words.length >= 2);
    const candDur =
      typeof song.duration === "number" && song.duration > 0
        ? song.duration
        : typeof top.duration === "number" && top.duration > 1000
          ? Math.round(top.duration / 1000)
          : undefined;
    out.push({
      source: "kugou",
      synced,
      plain: synced.map((l) => l.text).join("\n"),
      candTitle: song.songname ?? v.title,
      candArtist: song.singername ?? v.artist,
      durationSec: candDur,
      timingMode: hasWords ? "word" : "line",
    });
    if (!durationSec || !candDur || Math.abs(candDur - durationSec) <= 4) break;
  }
  return out;
}

type NetEaseSong = {
  id?: number;
  name?: string;
  duration?: number;
  artists?: Array<{ name?: string }>;
  album?: { name?: string };
};

async function queryNetEaseProvider(
  variants: Array<{ title: string; artist: string }>,
  durationSec?: number,
  signal?: AbortSignal,
): Promise<LyricCandidateRecord[]> {
  const v = variants[0];
  if (!v?.title) return [];
  const keyword = `${v.title} ${v.artist}`.trim();
  const searchJson = (await fetchJsonWithTimeout(
    `https://music.163.com/api/search/get/web?s=${encodeURIComponent(keyword)}&type=1&limit=5&offset=0`,
    signal,
    3100,
    { Referer: "https://music.163.com/", Origin: "https://music.163.com" },
  )) as { result?: { songs?: NetEaseSong[] } } | null;

  const songs = Array.isArray(searchJson?.result?.songs) ? searchJson.result.songs : [];
  if (songs.length === 0) return [];

  const targetCore = titleCoreTokens(v.title);
  const matchingSongs = songs
    .filter((s) => {
      if (!s.id || !s.name) return false;
      const candFold = foldText(s.name);
      if (targetCore.length > 0 && !targetCore.some((t) => candFold.includes(t))) return false;
      const sDurSec = typeof s.duration === "number" && s.duration > 1000 ? Math.round(s.duration / 1000) : 0;
      if (durationSec && durationSec > 0 && sDurSec > 0 && Math.abs(sDurSec - durationSec) > 25) {
        return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (!durationSec || durationSec <= 0) return 0;
      const sa = typeof a.duration === "number" && a.duration > 1000 ? Math.round(a.duration / 1000) : 0;
      const sb = typeof b.duration === "number" && b.duration > 1000 ? Math.round(b.duration / 1000) : 0;
      return (sa > 0 ? Math.abs(sa - durationSec) : 999) - (sb > 0 ? Math.abs(sb - durationSec) : 999);
    })
    .slice(0, 2);

  const out: LyricCandidateRecord[] = [];
  for (const song of matchingSongs) {
    const lyricJson = (await fetchJsonWithTimeout(
      `https://music.163.com/api/song/lyric?id=${encodeURIComponent(String(song.id))}&lv=1&kv=1&tv=-1`,
      signal,
      3000,
      { Referer: "https://music.163.com/", Origin: "https://music.163.com" },
    )) as { lrc?: { lyric?: string }; klyric?: { lyric?: string } } | null;

    const rawLrc =
      (typeof lyricJson?.klyric?.lyric === "string" && lyricJson.klyric.lyric.includes("[")
        ? lyricJson.klyric.lyric
        : undefined) ?? lyricJson?.lrc?.lyric;
    if (!rawLrc) continue;

    const synced = parseLrcTimestampLines(rawLrc);
    const plain = synced.length > 0 ? synced.map((l) => l.text).join("\n") : rawLrc;
    if (synced.length < 3 && plain.trim().length < 25) continue;
    const hasWords = synced.some((line) => Array.isArray(line.words) && line.words.length >= 2);
    const artistNames = Array.isArray(song.artists)
      ? song.artists.map((a) => a.name).filter((n): n is string => Boolean(n)).join(", ")
      : v.artist;
    const candDur =
      typeof song.duration === "number" && song.duration > 1000
        ? Math.round(song.duration / 1000)
        : undefined;
    out.push({
      source: "netease",
      synced,
      plain,
      candTitle: song.name ?? v.title,
      candArtist: artistNames || v.artist,
      albumName: song.album?.name,
      durationSec: candDur,
      timingMode: hasWords ? "word" : "line",
    });
    if (!durationSec || !candDur || Math.abs(candDur - durationSec) <= 4) break;
  }
  return out;
}

export async function resolveBestLyricsAcrossProviders(params: {
  title: string;
  artist: string;
  durationSec?: number;
  sourcesOrder?: string[];
  disabledSources?: string[];
}): Promise<LyricsPayload> {
  const { title, artist, durationSec } = params;
  const split = splitCredit(title, artist);
  const cleanTitleStr = stripFeatTag(cleanTitle(split.title)) || title.trim();
  const cleanArtistStr = splitDisplayArtist(split.artist || artist);

  const dashParts = stripFeatTag(cleanTitle(title)).split(/\s+[-–—]\s+/);
  const altLookup =
    dashParts.length >= 2
      ? {
          title: stripFeatTag(dashParts.slice(1).join(" - ")).trim(),
          artist: splitDisplayArtist(dashParts[0] ?? ""),
        }
      : null;

  const variants: Array<{ title: string; artist: string }> = [{ title: cleanTitleStr, artist: cleanArtistStr }];
  if (altLookup?.title && altLookup.artist) {
    variants.push(altLookup);
  }

  const disabled = new Set(params.disabledSources ?? []);
  const order =
    params.sourcesOrder && params.sourcesOrder.length > 0
      ? params.sourcesOrder
      : ["better_lyrics", "lrclib", "kugou", "netease"];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5800);

  try {
    const tasks: Array<Promise<LyricCandidateRecord[]>> = [];
    if (!disabled.has("better_lyrics")) {
      tasks.push(queryBetterLyricsProvider(variants, durationSec, controller.signal));
    }
    if (!disabled.has("lrclib")) {
      tasks.push(queryLrcLibProvider(variants, durationSec, controller.signal));
    }
    if (!disabled.has("kugou")) {
      tasks.push(queryKuGouProvider(variants, durationSec, controller.signal));
    }
    if (!disabled.has("netease")) {
      tasks.push(queryNetEaseProvider(variants, durationSec, controller.signal));
    }

    const batches = await Promise.all(tasks);
    const allCandidates = batches.flat();

    let best: LyricCandidateRecord | null = null;
    let bestScore = -Infinity;

    for (const cand of allCandidates) {
      for (const variant of variants) {
        const sc = scoreLyricCandidateRecord(cand, variant.title, variant.artist, durationSec, order);
        if (sc > bestScore) {
          bestScore = sc;
          best = cand;
        }
      }
    }

    if (!best || bestScore < 45) {
      return { source: "none", synced: [], plain: null, title, artist };
    }

    return {
      source: best.source,
      synced: best.synced,
      plain: best.plain,
      title,
      artist,
      ...(best.durationSec ? { durationSec: best.durationSec } : {}),
      ...(best.synced.length > 0 ? { timingMode: best.timingMode } : {}),
    };
  } finally {
    clearTimeout(timer);
  }
}
