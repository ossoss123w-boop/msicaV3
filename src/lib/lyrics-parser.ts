import type { SyncedLyricLine, SyncedLyricWord } from "./types";

export type { SyncedLyricLine, SyncedLyricWord };

const OFFSET_TAG_RE = /^\s*\[offset:\s*([+-]?\d+)\s*\]\s*$/i;
const TIME_TAG_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const ENHANCED_WORD_TAG_RE = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;

export function decodeBasicEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ");
}

function parseLrcPartsToMs(minsRaw: string, secsRaw: string, fracRaw = "0"): number {
  const mins = Number(minsRaw);
  const secs = Number(secsRaw);
  const fracMs =
    fracRaw.length === 3
      ? Number(fracRaw)
      : fracRaw.length === 2
        ? Number(fracRaw) * 10
        : Number(fracRaw) * 100;
  return mins * 60_000 + secs * 1000 + fracMs;
}

export function parseTimeExprMs(raw: string): number | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.endsWith("ms")) {
    const ms = Number(value.slice(0, -2));
    return Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : null;
  }
  const clean = value.endsWith("s") ? value.slice(0, -1) : value;
  const parts = clean.split(":");
  if (parts.length === 1) {
    const sec = Number(parts[0]);
    return Number.isFinite(sec) ? Math.max(0, Math.round(sec * 1000)) : null;
  }
  if (parts.length === 2) {
    const mins = Number(parts[0]);
    const secs = Number(parts[1]);
    if (!Number.isFinite(mins) || !Number.isFinite(secs)) return null;
    return Math.max(0, Math.round((mins * 60 + secs) * 1000));
  }
  if (parts.length === 3) {
    const hrs = Number(parts[0]);
    const mins = Number(parts[1]);
    const secs = Number(parts[2]);
    if (!Number.isFinite(hrs) || !Number.isFinite(mins) || !Number.isFinite(secs)) return null;
    return Math.max(0, Math.round((hrs * 3600 + mins * 60 + secs) * 1000));
  }
  return null;
}

function parseEnhancedLrcWords(
  body: string,
  baseLineMs: number,
  targetLineMs: number,
  headerOffsetMs: number,
): SyncedLyricWord[] | undefined {
  const tags = Array.from(body.matchAll(ENHANCED_WORD_TAG_RE));
  if (tags.length < 2) return undefined;

  const shiftDelta = targetLineMs - baseLineMs;
  const words: SyncedLyricWord[] = [];

  // Leading text before the first <mm:ss.xx> tag
  const leading = decodeBasicEntities(body.slice(0, tags[0]!.index ?? 0))
    .replace(/\s+/g, " ")
    .trim();
  if (leading) {
    for (const part of leading.split(/\s+/)) {
      if (part) {
        words.push({
          timeMs: Math.max(0, targetLineMs - headerOffsetMs),
          text: part,
        });
      }
    }
  }

  for (let i = 0; i < tags.length; i += 1) {
    const tag = tags[i]!;
    const startIdx = (tag.index ?? 0) + tag[0].length;
    const endIdx = i + 1 < tags.length ? (tags[i + 1]!.index ?? body.length) : body.length;
    const rawSegment = decodeBasicEntities(body.slice(startIdx, endIdx))
      .replace(/\s+/g, " ")
      .trim();
    if (!rawSegment) continue;

    const rawWordMs = parseLrcPartsToMs(tag[1] ?? "0", tag[2] ?? "0", tag[3] ?? "0");
    if (!Number.isFinite(rawWordMs)) continue;
    const adjustedMs = Math.max(0, rawWordMs + shiftDelta - headerOffsetMs);

    const nextTag = tags[i + 1];
    const nextWordMs = nextTag
      ? Math.max(
          adjustedMs,
          parseLrcPartsToMs(nextTag[1] ?? "0", nextTag[2] ?? "0", nextTag[3] ?? "0") +
            shiftDelta -
            headerOffsetMs,
        )
      : undefined;

    const tokens = rawSegment.split(/\s+/).filter(Boolean);
    for (let t = 0; t < tokens.length; t += 1) {
      const tokenTimeMs =
        tokens.length === 1 || nextWordMs === undefined
          ? adjustedMs
          : Math.round(adjustedMs + ((nextWordMs - adjustedMs) * t) / tokens.length);
      words.push({
        timeMs: tokenTimeMs,
        ...(tokens.length === 1 && nextWordMs !== undefined ? { endTimeMs: nextWordMs } : {}),
        text: tokens[t]!,
      });
    }
  }

  return words.length >= 2 ? words : undefined;
}

export function parseLrcTimestampLines(lrcText: string): SyncedLyricLine[] {
  if (!lrcText) return [];
  const lines = lrcText.split(/\r?\n/);

  // Standard LRC [offset:+/-ms]: positive shifts lyrics earlier (subtracts from timestamp)
  let headerOffsetMs = 0;
  for (const rawLine of lines) {
    const offsetMatch = rawLine.match(OFFSET_TAG_RE);
    if (offsetMatch?.[1]) {
      const val = Number(offsetMatch[1]);
      if (Number.isFinite(val)) headerOffsetMs = val;
      break;
    }
  }

  const parsed: SyncedLyricLine[] = [];
  for (const rawLine of lines) {
    const matches = Array.from(rawLine.matchAll(TIME_TAG_RE));
    if (matches.length === 0) continue;

    const bodyWithoutLineTags = rawLine.replace(TIME_TAG_RE, "");
    const cleanText = decodeBasicEntities(
      bodyWithoutLineTags
        .replace(ENHANCED_WORD_TAG_RE, "")
        .replace(/\s{2,}/g, " ")
        .trim(),
    );
    if (!cleanText) continue;

    const firstRawTimeMs = parseLrcPartsToMs(
      matches[0]![1] ?? "0",
      matches[0]![2] ?? "0",
      matches[0]![3] ?? "0",
    );

    for (const m of matches) {
      const rawTimeMs = parseLrcPartsToMs(m[1] ?? "0", m[2] ?? "0", m[3] ?? "0");
      if (!Number.isFinite(rawTimeMs)) continue;
      const words = parseEnhancedLrcWords(
        bodyWithoutLineTags,
        Number.isFinite(firstRawTimeMs) ? firstRawTimeMs : rawTimeMs,
        rawTimeMs,
        headerOffsetMs,
      );
      const lastWordEnd = words?.[words.length - 1]?.endTimeMs;
      parsed.push({
        timeMs: Math.max(0, rawTimeMs - headerOffsetMs),
        ...(lastWordEnd ? { endTimeMs: lastWordEnd } : {}),
        text: cleanText,
        ...(words ? { words } : {}),
      });
    }
  }

  parsed.sort((a, b) => a.timeMs - b.timeMs);
  return parsed;
}

function readAttr(attrs: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = attrs.match(re);
  return match ? (match[1] ?? match[2] ?? "") : null;
}

function stripTagsAndDecode(raw: string): string {
  return decodeBasicEntities(raw.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function parseTtmlWordSpans(innerXml: string): SyncedLyricWord[] {
  const spanRe = /<span\b([^>]*)>([\s\S]*?)<\/span>/gi;
  const segments: Array<{
    beginMs: number;
    endMs?: number;
    text: string;
    gapBefore: boolean;
  }> = [];

  let lastEnd = 0;
  let m: RegExpExecArray | null;
  while ((m = spanRe.exec(innerXml)) !== null) {
    const attrs = m[1] ?? "";
    const content = m[2] ?? "";
    // Skip container wrapper spans (like x-bg) that wrap nested timed spans; inspect their inside instead
    if (/<span\b/i.test(content)) {
      spanRe.lastIndex = (m.index ?? 0) + m[0].indexOf(">") + 1;
      continue;
    }

    const beginMs = parseTimeExprMs(readAttr(attrs, "begin") ?? "");
    if (beginMs === null) continue;
    const endMs = parseTimeExprMs(readAttr(attrs, "end") ?? "") ?? undefined;

    const between = innerXml.slice(lastEnd, m.index);
    const hasWhitespaceBetween = /\s/.test(between.replace(/<[^>]+>/g, ""));
    const rawDecoded = decodeBasicEntities(content.replace(/<[^>]+>/g, ""));
    const startsWithSpace = /^\s/.test(rawDecoded);
    const cleanWordText = rawDecoded.replace(/\s+/g, " ").trim();
    lastEnd = m.index + m[0].length;
    if (!cleanWordText) continue;

    segments.push({
      beginMs,
      endMs,
      text: cleanWordText,
      gapBefore: segments.length === 0 || hasWhitespaceBetween || startsWithSpace,
    });
  }

  if (segments.length === 0) return [];

  // Merge adjacent syllable spans (no space between </span><span>) into a single visual word
  // while keeping the earliest syllable start as the word's begin time.
  const words: SyncedLyricWord[] = [];
  for (const seg of segments) {
    const splitParts = seg.text.split(/\s+/).filter(Boolean);
    if (splitParts.length > 1) {
      for (let i = 0; i < splitParts.length; i += 1) {
        const interpMs =
          seg.endMs !== undefined && seg.endMs > seg.beginMs
            ? Math.round(seg.beginMs + ((seg.endMs - seg.beginMs) * i) / splitParts.length)
            : seg.beginMs;
        words.push({
          timeMs: interpMs,
          ...(i === splitParts.length - 1 && seg.endMs !== undefined ? { endTimeMs: seg.endMs } : {}),
          text: splitParts[i]!,
        });
      }
      continue;
    }

    const prev = words[words.length - 1];
    if (!seg.gapBefore && prev) {
      prev.text = `${prev.text}${seg.text}`;
      if (seg.endMs !== undefined) {
        prev.endTimeMs = Math.max(prev.endTimeMs ?? seg.endMs, seg.endMs);
      }
    } else {
      words.push({
        timeMs: seg.beginMs,
        ...(seg.endMs !== undefined ? { endTimeMs: seg.endMs } : {}),
        text: seg.text,
      });
    }
  }

  return words;
}

function extractTtmlTranslations(ttml: string): Map<string, string> {
  const translations = new Map<string, string>();
  const blockMatches = Array.from(ttml.matchAll(/<translation\b([^>]*)>([\s\S]*?)<\/translation>/gi));
  if (blockMatches.length === 0) return translations;

  // Prefer Spanish translation if available, otherwise use the first translation block
  const preferredBlock =
    blockMatches.find((b) => /\bxml:lang\s*=\s*["']es/i.test(b[1] ?? "")) ?? blockMatches[0]!;
  const textRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let m: RegExpExecArray | null;
  while ((m = textRe.exec(preferredBlock[2] ?? "")) !== null) {
    const key = readAttr(m[1] ?? "", "for");
    const val = stripTagsAndDecode(m[2] ?? "");
    if (key && val) {
      translations.set(key.trim(), val);
    }
  }
  return translations;
}

export function parseAppleMusicTtml(ttml: string): {
  lines: SyncedLyricLine[];
  plain: string | null;
  durationSec?: number;
  timingMode: "word" | "line";
} {
  if (!ttml || !/<tt[\s>]/i.test(ttml)) {
    return { lines: [], plain: null, timingMode: "line" };
  }

  const bodyMatch = ttml.match(/<body\b([^>]*)>([\s\S]*?)<\/body>/i);
  const bodyAttrs = bodyMatch?.[1] ?? "";
  const bodyContent = bodyMatch?.[2] ?? ttml;
  const durMs = parseTimeExprMs(readAttr(bodyAttrs, "dur") ?? "");
  const durationSec = durMs && durMs > 0 ? Math.round(durMs / 1000) : undefined;

  const translationMap = extractTtmlTranslations(ttml);
  const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  const lines: SyncedLyricLine[] = [];
  let hasWordTimings = false;

  let m: RegExpExecArray | null;
  while ((m = pRe.exec(bodyContent)) !== null) {
    const attrs = m[1] ?? "";
    const inner = m[2] ?? "";
    const beginMs = parseTimeExprMs(readAttr(attrs, "begin") ?? "");
    if (beginMs === null) continue;
    const endMs = parseTimeExprMs(readAttr(attrs, "end") ?? "") ?? undefined;
    const key = readAttr(attrs, "itunes:key") ?? readAttr(attrs, "key") ?? "";

    const words = parseTtmlWordSpans(inner);
    const text = words.length > 0 ? words.map((w) => w.text).join(" ") : stripTagsAndDecode(inner);
    if (!text) continue;

    if (words.length >= 2) hasWordTimings = true;
    const translation = key ? translationMap.get(key.trim()) : undefined;

    lines.push({
      timeMs: beginMs,
      ...(endMs !== undefined && endMs > beginMs ? { endTimeMs: endMs } : {}),
      text,
      ...(words.length > 0 ? { words } : {}),
      ...(translation ? { translation } : {}),
    });
  }

  lines.sort((a, b) => a.timeMs - b.timeMs);
  const plain = lines.length > 0 ? lines.map((l) => l.text).join("\n") : null;
  return {
    lines,
    plain,
    ...(durationSec ? { durationSec } : {}),
    timingMode: hasWordTimings ? "word" : "line",
  };
}
