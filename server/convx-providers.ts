import type { StreamQualityMeta, Track } from "../src/lib/types.ts";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";

// Open-source Convx / Monochrome Hi-Fi Tidal API community nodes
export const TIDAL_HIFI_NODES = [
  "https://tidal-api.binimum.org",
  "https://triton.squid.wtf",
  "https://hifi.geeked.wtf",
  "https://wolf.qqdl.site",
];

// JioSaavn Single-DES ECB key used by official web/mobile clients (8 ASCII bytes)
const SAAVN_DES_KEY = new Uint8Array([0x33, 0x38, 0x33, 0x34, 0x36, 0x35, 0x39, 0x31]); // "38346591"

// ==== Pure TypeScript FIPS 46-3 Single-DES ECB (compatible with Node 22 OpenSSL 3 & Cloudflare Workers) ====
const IP = [
  58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4,
  62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8,
  57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3,
  61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7,
];

const FP = [
  40, 8, 48, 16, 56, 24, 64, 32, 39, 7, 47, 15, 55, 23, 63, 31,
  38, 6, 46, 14, 54, 22, 62, 30, 37, 5, 45, 13, 53, 21, 61, 29,
  36, 4, 44, 12, 52, 20, 60, 28, 35, 3, 43, 11, 51, 19, 59, 27,
  34, 2, 42, 10, 50, 18, 58, 26, 33, 1, 41, 9, 49, 17, 57, 25,
];

const E_TABLE = [
  32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9,
  8, 9, 10, 11, 12, 13, 12, 13, 14, 15, 16, 17,
  16, 17, 18, 19, 20, 21, 20, 21, 22, 23, 24, 25,
  24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1,
];

const P_TABLE = [
  16, 7, 20, 21, 29, 12, 28, 17,
  1, 15, 23, 26, 5, 18, 31, 10,
  2, 8, 24, 14, 32, 27, 3, 9,
  19, 13, 30, 6, 22, 11, 4, 25,
];

const PC1 = [
  57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18,
  10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36,
  63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22,
  14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4,
];

const PC2 = [
  14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10,
  23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2,
  41, 52, 31, 37, 47, 55, 30, 40, 51, 45, 33, 48,
  44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32,
];

const KEY_SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];

const SBOX = [
  [
    14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7,
    0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8,
    4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0,
    15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13,
  ],
  [
    15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10,
    3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5,
    0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15,
    13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9,
  ],
  [
    10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8,
    13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1,
    13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7,
    1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12,
  ],
  [
    7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15,
    13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9,
    10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4,
    3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14,
  ],
  [
    2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9,
    14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6,
    4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14,
    11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3,
  ],
  [
    12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11,
    10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8,
    9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6,
    4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13,
  ],
  [
    4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1,
    13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6,
    1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2,
    6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12,
  ],
  [
    13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7,
    1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2,
    7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8,
    2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11,
  ],
];

function getBit(bytes: Uint8Array, pos1: number): number {
  const idx = pos1 - 1;
  return (bytes[idx >> 3]! >> (7 - (idx & 7))) & 1;
}

function setBit(bytes: Uint8Array, pos1: number, bit: number): void {
  const idx = pos1 - 1;
  if (bit) bytes[idx >> 3]! |= 1 << (7 - (idx & 7));
  else bytes[idx >> 3]! &= ~(1 << (7 - (idx & 7)));
}

function permute(src: Uint8Array, table: number[], outLenBytes: number): Uint8Array {
  const out = new Uint8Array(outLenBytes);
  for (let i = 0; i < table.length; i += 1) {
    if (getBit(src, table[i]!)) setBit(out, i + 1, 1);
  }
  return out;
}

function leftRotate28(val: number, shift: number): number {
  return ((val << shift) | (val >>> (28 - shift))) & 0x0fffffff;
}

function buildDesSubkeys(key8: Uint8Array): Uint8Array[] {
  const pc1 = permute(key8, PC1, 7);
  let c = 0;
  let d = 0;
  for (let i = 1; i <= 28; i += 1) c = (c << 1) | getBit(pc1, i);
  for (let i = 29; i <= 56; i += 1) d = (d << 1) | getBit(pc1, i);

  const subkeys: Uint8Array[] = [];
  for (let round = 0; round < 16; round += 1) {
    c = leftRotate28(c, KEY_SHIFTS[round]!);
    d = leftRotate28(d, KEY_SHIFTS[round]!);
    const cd = new Uint8Array(7);
    for (let i = 0; i < 28; i += 1) setBit(cd, i + 1, (c >>> (27 - i)) & 1);
    for (let i = 0; i < 28; i += 1) setBit(cd, 29 + i, (d >>> (27 - i)) & 1);
    subkeys.push(permute(cd, PC2, 6));
  }
  return subkeys;
}

function desFeistel(rBytes: Uint8Array, subkey: Uint8Array): Uint8Array {
  const expanded = permute(rBytes, E_TABLE, 6);
  const xored = new Uint8Array(6);
  for (let i = 0; i < 6; i += 1) xored[i] = expanded[i]! ^ subkey[i]!;

  const sOut = new Uint8Array(4);
  for (let box = 0; box < 8; box += 1) {
    const bitOff = box * 6;
    const b0 = getBit(xored, bitOff + 1);
    const b1 = getBit(xored, bitOff + 2);
    const b2 = getBit(xored, bitOff + 3);
    const b3 = getBit(xored, bitOff + 4);
    const b4 = getBit(xored, bitOff + 5);
    const b5 = getBit(xored, bitOff + 6);
    const row = (b0 << 1) | b5;
    const col = (b1 << 3) | (b2 << 2) | (b3 << 1) | b4;
    const val = SBOX[box]![row * 16 + col]!;
    for (let k = 0; k < 4; k += 1) {
      setBit(sOut, box * 4 + k + 1, (val >>> (3 - k)) & 1);
    }
  }
  return permute(sOut, P_TABLE, 4);
}

export function desBlock(block8: Uint8Array, key8: Uint8Array, decrypt: boolean): Uint8Array {
  const subkeys = buildDesSubkeys(key8);
  const ip = permute(block8, IP, 8);
  let left: Uint8Array = ip.slice(0, 4);
  let right: Uint8Array = ip.slice(4, 8);

  for (let round = 0; round < 16; round += 1) {
    const keyIdx = decrypt ? 15 - round : round;
    const f = desFeistel(right, subkeys[keyIdx]!);
    const nextRight = new Uint8Array(4);
    for (let i = 0; i < 4; i += 1) nextRight[i] = left[i]! ^ f[i]!;
    left = right;
    right = nextRight;
  }

  const preFp = new Uint8Array(8);
  preFp.set(right, 0);
  preFp.set(left, 4);
  return permute(preFp, FP, 8);
}

export function encryptDesEcbPkcs5(plain: Uint8Array, key8: Uint8Array = SAAVN_DES_KEY): Uint8Array {
  const pad = 8 - (plain.length % 8);
  const padded = new Uint8Array(plain.length + pad);
  padded.set(plain, 0);
  padded.fill(pad, plain.length);
  const out = new Uint8Array(padded.length);
  for (let off = 0; off < padded.length; off += 8) {
    out.set(desBlock(padded.subarray(off, off + 8), key8, false), off);
  }
  return out;
}

export function decryptDesEcbPkcs5(cipher: Uint8Array, key8: Uint8Array = SAAVN_DES_KEY): Uint8Array {
  if (cipher.length === 0 || cipher.length % 8 !== 0) {
    throw new Error("Invalid DES ECB ciphertext length");
  }
  const out = new Uint8Array(cipher.length);
  for (let off = 0; off < cipher.length; off += 8) {
    out.set(desBlock(cipher.subarray(off, off + 8), key8, true), off);
  }
  const pad = out[out.length - 1]!;
  if (pad < 1 || pad > 8) return out;
  for (let i = out.length - pad; i < out.length; i += 1) {
    if (out[i] !== pad) return out;
  }
  return out.subarray(0, out.length - pad);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function decryptJioSaavnMediaUrl(encryptedBase64: string): string | null {
  try {
    if (!encryptedBase64 || typeof encryptedBase64 !== "string") return null;
    const cipher = base64ToBytes(encryptedBase64.trim());
    const plainBytes = decryptDesEcbPkcs5(cipher, SAAVN_DES_KEY);
    const decoded = new TextDecoder().decode(plainBytes).trim();
    if (!/^https?:\/\//i.test(decoded)) return null;
    return decoded
      .replace(/^http:\/\//i, "https://")
      .replace(/_96(\.[a-z0-9]+)$/i, "_320$1")
      .replace(/_160(\.[a-z0-9]+)$/i, "_320$1");
  } catch {
    return null;
  }
}

// ==== Tidal Lossless / Hi-Res API Helpers ====
export function buildTidalArtworkUrl(coverUuid: string | undefined, size = 640): string | undefined {
  if (!coverUuid || !/^[a-z0-9-]+$/i.test(coverUuid)) return undefined;
  return `https://resources.tidal.com/images/${coverUuid.replace(/-/g, "/")}/${size}x${size}.jpg`;
}

export function parseTidalManifest(payload: {
  manifestMimeType?: string;
  manifest?: string;
  audioQuality?: string;
  bitDepth?: number;
  sampleRate?: number;
}): {
  url: string;
  mimeType: string;
  quality: StreamQualityMeta;
} | null {
  const mime = String(payload.manifestMimeType ?? "").toLowerCase();
  const rawManifest = typeof payload.manifest === "string" ? payload.manifest.trim() : "";
  if (!rawManifest) return null;

  let decodedText = "";
  try {
    decodedText = new TextDecoder().decode(base64ToBytes(rawManifest));
  } catch {
    return null;
  }

  const audioQuality = String(payload.audioQuality ?? "LOSSLESS").toUpperCase();
  const bitDepth = typeof payload.bitDepth === "number" ? payload.bitDepth : audioQuality.includes("HI_RES") ? 24 : 16;
  const sampleRate = typeof payload.sampleRate === "number" ? payload.sampleRate : audioQuality.includes("HI_RES") ? 48000 : 44100;

  if (mime.includes("bts") || decodedText.trim().startsWith("{")) {
    try {
      const bts = JSON.parse(decodedText) as { mimeType?: string; codecs?: string; urls?: string[] };
      const url = Array.isArray(bts.urls) ? bts.urls.find((u) => typeof u === "string" && u.startsWith("http")) : undefined;
      if (!url) return null;
      const resolvedMime = bts.mimeType || (bts.codecs?.includes("flac") ? "audio/flac" : "audio/mp4");
      const isFlac = resolvedMime.includes("flac") || String(bts.codecs ?? "").includes("flac");
      const isHiRes = audioQuality.includes("HI_RES") || bitDepth >= 24 || sampleRate > 48000;
      const badge = isHiRes ? "Hi-Res" : isFlac ? "Lossless" : "AAC HD";
      const khz = (sampleRate / 1000).toFixed(sampleRate % 1000 === 0 ? 0 : 1);
      return {
        url,
        mimeType: resolvedMime,
        quality: {
          badge,
          codec: isFlac ? "FLAC" : "AAC",
          bitDepth,
          sampleRateHz: sampleRate,
          bitrateKbps: isHiRes ? 2116 : isFlac ? 1411 : 320,
          detail: isFlac ? `${bitDepth}-bit / ${khz} kHz · FLAC` : `320 kbps · ${khz} kHz · AAC`,
          provider: "Tidal Hi-Res",
        },
      };
    } catch {
      return null;
    }
  }

  const mpdUrl = decodedText.match(/<BaseURL>(https?:\/\/[^<]+)<\/BaseURL>/i)?.[1];
  if (mpdUrl) {
    const khz = (sampleRate / 1000).toFixed(sampleRate % 1000 === 0 ? 0 : 1);
    return {
      url: mpdUrl,
      mimeType: "audio/mp4",
      quality: {
        badge: "Lossless",
        codec: "FLAC",
        bitDepth,
        sampleRateHz: sampleRate,
        bitrateKbps: 1411,
        detail: `${bitDepth}-bit / ${khz} kHz · FLAC`,
        provider: "Tidal Hi-Res",
      },
    };
  }
  return null;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 2600): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

type TidalTrackRow = {
  id?: unknown;
  title?: unknown;
  duration?: unknown;
  explicit?: unknown;
  audioQuality?: unknown;
  artist?: { name?: unknown };
  artists?: Array<{ name?: unknown }>;
  album?: { title?: unknown; cover?: unknown };
};

let tidalNodesDownUntil = 0;
const TIDAL_COOLDOWN_MS = 5 * 60 * 1000;

export async function searchTidalTracks(query: string, limit = 10): Promise<Track[]> {
  const q = query.trim();
  if (!q || Date.now() < tidalNodesDownUntil) return [];
  let reachable = false;
  for (const node of TIDAL_HIFI_NODES) {
    try {
      const res = await fetchWithTimeout(
        `${node}/search/?s=${encodeURIComponent(q)}`,
        { headers: { accept: "application/json", "user-agent": BROWSER_UA } },
        1400,
      );
      reachable = true;
      if (!res.ok) continue;
      const body = (await res.json()) as { data?: { items?: TidalTrackRow[] }; items?: TidalTrackRow[] };
      const rows = Array.isArray(body.data?.items)
        ? body.data.items
        : Array.isArray(body.items)
          ? body.items
          : [];
      if (!rows.length) continue;

      const tracks: Track[] = [];
      for (const row of rows) {
        const idNum = typeof row.id === "number" || typeof row.id === "string" ? String(row.id).trim() : "";
        const title = typeof row.title === "string" ? row.title.trim() : "";
        const duration = typeof row.duration === "number" ? Math.round(row.duration) : 0;
        if (!/^\d{4,15}$/.test(idNum) || !title || (duration > 0 && (duration < 30 || duration > 900))) continue;
        const artist =
          (Array.isArray(row.artists) && row.artists.map((a) => (typeof a?.name === "string" ? a.name.trim() : "")).filter(Boolean).join(", ")) ||
          (typeof row.artist?.name === "string" ? row.artist.name.trim() : "") ||
          "Tidal";
        const art = buildTidalArtworkUrl(typeof row.album?.cover === "string" ? row.album.cover : undefined);
        tracks.push({
          id: `tidal:${idNum}`,
          title,
          artist,
          duration,
          engine: "stream",
          streamUrl: `/api/stream?tidal=${idNum}`,
          ...(typeof row.album?.title === "string" && row.album.title.trim() ? { album: row.album.title.trim() } : {}),
          ...(row.explicit === true ? { explicit: true } : {}),
          ...(art ? { artworkUrl: art } : {}),
        });
        if (tracks.length >= limit) break;
      }
      if (tracks.length > 0) return tracks;
    } catch {
      /* try next Tidal node */
    }
  }
  if (!reachable) {
    tidalNodesDownUntil = Date.now() + TIDAL_COOLDOWN_MS;
  }
  return [];
}

export async function resolveTidalStream(tidalTrackId: string): Promise<{
  url: string;
  mimeType: string;
  quality: StreamQualityMeta;
} | null> {
  if (!/^\d{4,15}$/.test(tidalTrackId)) return null;
  for (const qualityParam of ["HI_RES_LOSSLESS", "LOSSLESS", "HIGH"]) {
    for (const node of TIDAL_HIFI_NODES) {
      try {
        const res = await fetchWithTimeout(
          `${node}/track/?id=${encodeURIComponent(tidalTrackId)}&quality=${qualityParam}`,
          { headers: { accept: "application/json", "user-agent": BROWSER_UA } },
          2400,
        );
        if (!res.ok) continue;
        const body = (await res.json()) as {
          data?: {
            manifestMimeType?: string;
            manifest?: string;
            audioQuality?: string;
            bitDepth?: number;
            sampleRate?: number;
          };
          manifestMimeType?: string;
          manifest?: string;
          audioQuality?: string;
          bitDepth?: number;
          sampleRate?: number;
        };
        const payload = body.data ?? body;
        const parsed = parseTidalManifest(payload);
        if (parsed) return parsed;
      } catch {
        /* next node */
      }
    }
  }
  return null;
}

// ==== JioSaavn 320 kbps AAC Helpers ====
type SaavnSongRow = {
  id?: unknown;
  title?: unknown;
  song?: unknown;
  image?: unknown;
  explicit_content?: unknown;
  more_info?: {
    duration?: unknown;
    album?: unknown;
    encrypted_media_url?: unknown;
    "320kbps"?: unknown;
    artistMap?: { primary_artists?: Array<{ name?: unknown }>; artists?: Array<{ name?: unknown }> };
  };
  duration?: unknown;
  album?: unknown;
  primary_artists?: unknown;
  encrypted_media_url?: unknown;
};

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

// Verified global JioSaavn 320 kbps AAC proxy APIs (return full international + Spanish catalog with cors=*)
const SAAVN_PROXY_SEARCH_ENDPOINTS = [
  "https://saavn.sumit.co/api/search/songs",
];
const SAAVN_PROXY_SONG_ENDPOINTS = [
  (id: string) => `https://saavn.sumit.co/api/songs/${encodeURIComponent(id)}`,
];
const SAAVN_CDN_HOST_RE = /(?:^|\.)(?:saavncdn\.com|jiosaavn\.com)$/i;
const SAAVN_STREAM_CACHE_TTL_MS = 15 * 60 * 1000;
const saavnStreamCache = new Map<string, { at: number; url: string; quality: StreamQualityMeta }>();

const SAAVN_320_QUALITY: StreamQualityMeta = {
  badge: "320 kbps",
  codec: "AAC",
  bitrateKbps: 320,
  sampleRateHz: 44100,
  detail: "320 kbps · 44.1 kHz · M4A AAC",
  provider: "JioSaavn 320",
};

function isSafeSaavnMediaUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && SAAVN_CDN_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

function upgradeSaavnUrl(raw: string): string {
  return raw
    .trim()
    .replace(/^http:\/\//i, "https://")
    .replace(/_96(\.[a-z0-9]+)$/i, "_320$1")
    .replace(/_160(\.[a-z0-9]+)$/i, "_320$1");
}

function pickBestSaavnDownloadUrl(downloadUrl: unknown): string | null {
  if (!Array.isArray(downloadUrl) || downloadUrl.length === 0) return null;
  let bestUrl: string | null = null;
  let bestKbps = -1;
  for (const item of downloadUrl) {
    if (!item || typeof item !== "object") continue;
    const entry = item as { quality?: unknown; link?: unknown; url?: unknown };
    const candidate =
      typeof entry.link === "string"
        ? entry.link
        : typeof entry.url === "string"
          ? entry.url
          : "";
    if (!candidate) continue;
    const upgraded = upgradeSaavnUrl(candidate);
    if (!isSafeSaavnMediaUrl(upgraded)) continue;
    const kbps = Number.parseInt(String(entry.quality ?? ""), 10) || 0;
    if (kbps >= bestKbps) {
      bestKbps = kbps;
      bestUrl = upgraded;
    }
  }
  return bestUrl;
}

function extractSaavnImageUrl(image: unknown): string | undefined {
  if (typeof image === "string") {
    return image.replace(/-150x150(\.[a-z]+)$/i, "-500x500$1");
  }
  if (Array.isArray(image) && image.length > 0) {
    const last = image[image.length - 1] as { link?: unknown; url?: unknown } | undefined;
    const link = typeof last?.link === "string" ? last.link : typeof last?.url === "string" ? last.url : undefined;
    return link || undefined;
  }
  return undefined;
}

type SaavnProxySongRow = {
  id?: unknown;
  name?: unknown;
  title?: unknown;
  duration?: unknown;
  explicitContent?: unknown;
  primaryArtists?: unknown;
  artists?: { primary?: Array<{ name?: unknown }> };
  album?: { name?: unknown } | unknown;
  image?: unknown;
  downloadUrl?: unknown;
};

function mapSaavnProxyRow(row: SaavnProxySongRow): (Track & { decryptedUrl: string }) | null {
  const id = typeof row.id === "string" ? row.id.trim() : "";
  const rawTitle = typeof row.name === "string" ? row.name : typeof row.title === "string" ? row.title : "";
  const title = decodeHtmlEntities(rawTitle);
  if (!/^[A-Za-z0-9_-]{4,24}$/.test(id) || !title) return null;

  const rawDur = Number(row.duration ?? 0);
  const duration = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : 0;
  if (duration > 0 && (duration < 30 || duration > 900)) return null;

  const mediaUrl = pickBestSaavnDownloadUrl(row.downloadUrl);
  if (!mediaUrl) return null;

  const primaryFromObj =
    Array.isArray(row.artists?.primary)
      ? row.artists.primary
          .map((a) => (typeof a?.name === "string" ? decodeHtmlEntities(a.name) : ""))
          .filter(Boolean)
          .join(", ")
      : "";
  const artist =
    primaryFromObj ||
    (typeof row.primaryArtists === "string" ? decodeHtmlEntities(row.primaryArtists) : "") ||
    "JioSaavn";
  const rawAlbum =
    row.album && typeof row.album === "object" && typeof (row.album as { name?: unknown }).name === "string"
      ? decodeHtmlEntities((row.album as { name: string }).name)
      : typeof row.album === "string"
        ? decodeHtmlEntities(row.album)
        : undefined;
  const rawImg = extractSaavnImageUrl(row.image);

  saavnStreamCache.set(id, { at: Date.now(), url: mediaUrl, quality: SAAVN_320_QUALITY });

  return {
    id: `saavn:${id}`,
    title,
    artist,
    duration,
    engine: "stream",
    streamUrl: mediaUrl,
    ...(rawAlbum ? { album: rawAlbum } : {}),
    ...(rawImg ? { artworkUrl: rawImg } : {}),
    ...(row.explicitContent === true || row.explicitContent === 1 || row.explicitContent === "1"
      ? { explicit: true }
      : {}),
    decryptedUrl: mediaUrl,
  };
}

export async function searchJioSaavnTracks(query: string, limit = 10): Promise<Array<Track & { decryptedUrl?: string }>> {
  const q = query.trim();
  if (!q) return [];
  const count = Math.min(20, Math.max(limit + 4, 8));

  const searchDirect = async (): Promise<Array<Track & { decryptedUrl?: string }>> => {
    try {
      const res = await fetchWithTimeout(
        `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&api_version=4&ctx=web6dot0&p=1&n=${count}&q=${encodeURIComponent(q)}`,
        { headers: { accept: "application/json", "user-agent": BROWSER_UA } },
        1800,
      );
      if (!res.ok) return [];
      const data = (await res.json()) as { results?: SaavnSongRow[] };
      const rows = Array.isArray(data.results) ? data.results : [];
      const out: Array<Track & { decryptedUrl?: string }> = [];

      for (const row of rows) {
        const id = typeof row.id === "string" ? row.id.trim() : "";
        const rawTitle = typeof row.title === "string" ? row.title : typeof row.song === "string" ? row.song : "";
        const title = decodeHtmlEntities(rawTitle);
        if (!/^[A-Za-z0-9_-]{4,24}$/.test(id) || !title) continue;

        const rawDur = Number(row.more_info?.duration ?? row.duration ?? 0);
        const duration = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : 0;
        if (duration > 0 && (duration < 30 || duration > 900)) continue;

        const primaryFromMap =
          row.more_info?.artistMap?.primary_artists
            ?.map((a) => (typeof a?.name === "string" ? decodeHtmlEntities(a.name) : ""))
            .filter(Boolean)
            .join(", ") || "";
        const rawArtist =
          primaryFromMap ||
          (typeof row.primary_artists === "string" ? decodeHtmlEntities(row.primary_artists) : "") ||
          "JioSaavn";

        const encrypted =
          (typeof row.more_info?.encrypted_media_url === "string" && row.more_info.encrypted_media_url) ||
          (typeof row.encrypted_media_url === "string" && row.encrypted_media_url) ||
          "";
        const decryptedUrl = encrypted ? decryptJioSaavnMediaUrl(encrypted) : null;
        if (!decryptedUrl || !isSafeSaavnMediaUrl(decryptedUrl)) continue;

        saavnStreamCache.set(id, { at: Date.now(), url: decryptedUrl, quality: SAAVN_320_QUALITY });

        const rawImg = extractSaavnImageUrl(row.image);
        const rawAlbum =
          (typeof row.more_info?.album === "string" && decodeHtmlEntities(row.more_info.album)) ||
          (typeof row.album === "string" && decodeHtmlEntities(row.album)) ||
          undefined;

        out.push({
          id: `saavn:${id}`,
          title,
          artist: rawArtist,
          duration,
          engine: "stream",
          streamUrl: decryptedUrl,
          ...(rawAlbum ? { album: rawAlbum } : {}),
          ...(rawImg ? { artworkUrl: rawImg } : {}),
          ...(row.explicit_content === "1" ? { explicit: true } : {}),
          decryptedUrl,
        });
        if (out.length >= limit) break;
      }
      return out;
    } catch {
      return [];
    }
  };

  const searchProxy = async (endpoint: string): Promise<Array<Track & { decryptedUrl?: string }>> => {
    try {
      const res = await fetchWithTimeout(
        `${endpoint}?query=${encodeURIComponent(q)}&limit=${count}`,
        { headers: { accept: "application/json", "user-agent": BROWSER_UA } },
        2000,
      );
      if (!res.ok) return [];
      const body = (await res.json()) as { data?: { results?: SaavnProxySongRow[] } };
      const rows = Array.isArray(body.data?.results) ? body.data.results : [];
      const mapped: Array<Track & { decryptedUrl?: string }> = [];
      for (const row of rows) {
        const track = mapSaavnProxyRow(row);
        if (track) mapped.push(track);
        if (mapped.length >= limit) break;
      }
      return mapped;
    } catch {
      return [];
    }
  };

  // Race direct www.jiosaavn.com (~300ms) and live proxy mirror (~650ms) in parallel
  const tasks = [searchDirect(), ...SAAVN_PROXY_SEARCH_ENDPOINTS.map((ep) => searchProxy(ep))];
  return new Promise((resolve) => {
    let pending = tasks.length;
    let settled = false;
    const onDone = (rows: Array<Track & { decryptedUrl?: string }>) => {
      if (settled) return;
      if (rows.length > 0) {
        settled = true;
        resolve(rows);
        return;
      }
      pending -= 1;
      if (pending <= 0) {
        settled = true;
        resolve([]);
      }
    };
    for (const task of tasks) {
      task.then(onDone, () => onDone([]));
    }
  });
}

export async function resolveJioSaavnStream(saavnId: string): Promise<{
  url: string;
  mimeType: string;
  quality: StreamQualityMeta;
} | null> {
  const cleanId = saavnId.startsWith("saavn:") ? saavnId.slice(6) : saavnId;
  if (!/^[A-Za-z0-9_-]{4,24}$/.test(cleanId)) return null;

  const cached = saavnStreamCache.get(cleanId);
  if (cached && Date.now() - cached.at < SAAVN_STREAM_CACHE_TTL_MS) {
    return { url: cached.url, mimeType: "audio/mp4", quality: cached.quality };
  }

  // 1. Direct official song.getDetails + FIPS 46-3 DES-ECB decrypt (fast, returns global track IDs)
  try {
    const res = await fetchWithTimeout(
      `https://www.jiosaavn.com/api.php?__call=song.getDetails&_format=json&_marker=0&api_version=4&ctx=web6dot0&pids=${encodeURIComponent(cleanId)}`,
      { headers: { accept: "application/json", "user-agent": BROWSER_UA } },
      2400,
    );
    if (res.ok) {
      const data = (await res.json()) as { songs?: SaavnSongRow[] } & Record<string, SaavnSongRow>;
      const row = Array.isArray(data.songs) ? data.songs[0] : data[cleanId];
      const encrypted =
        (typeof row?.more_info?.encrypted_media_url === "string" && row.more_info.encrypted_media_url) ||
        (typeof row?.encrypted_media_url === "string" && row.encrypted_media_url) ||
        "";
      const url = encrypted ? decryptJioSaavnMediaUrl(encrypted) : null;
      if (url && isSafeSaavnMediaUrl(url)) {
        saavnStreamCache.set(cleanId, { at: Date.now(), url, quality: SAAVN_320_QUALITY });
        return { url, mimeType: "audio/mp4", quality: SAAVN_320_QUALITY };
      }
    }
  } catch {
    /* fall through to proxy endpoints */
  }

  // 2. Proxy song detail fallbacks
  for (const buildUrl of SAAVN_PROXY_SONG_ENDPOINTS) {
    try {
      const res = await fetchWithTimeout(
        buildUrl(cleanId),
        { headers: { accept: "application/json", "user-agent": BROWSER_UA } },
        2800,
      );
      if (!res.ok) continue;
      const body = (await res.json()) as { data?: SaavnProxySongRow[] | SaavnProxySongRow };
      const row = Array.isArray(body.data) ? body.data[0] : body.data;
      const url = row ? pickBestSaavnDownloadUrl(row.downloadUrl) : null;
      if (url) {
        saavnStreamCache.set(cleanId, { at: Date.now(), url, quality: SAAVN_320_QUALITY });
        return { url, mimeType: "audio/mp4", quality: SAAVN_320_QUALITY };
      }
    } catch {
      /* next fallback */
    }
  }

  return null;
}

export async function proxyDirectAudioResponse(
  targetUrl: string,
  fallbackMime: string,
  rangeHeader: string | null,
): Promise<Response> {
  if (!/^https:\/\//i.test(targetUrl)) {
    return new Response("Invalid upstream URL", { status: 400 });
  }
  const headers: Record<string, string> = { "user-agent": BROWSER_UA };
  if (rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader.trim())) {
    headers.Range = rangeHeader.trim();
  }
  const upstream = await fetch(targetUrl, { headers });
  if (!upstream.ok && upstream.status !== 206) {
    return new Response("Upstream stream error", { status: 502 });
  }
  const outHeaders = new Headers();
  outHeaders.set("Content-Type", upstream.headers.get("content-type") ?? fallbackMime);
  outHeaders.set("Accept-Ranges", upstream.headers.get("accept-ranges") ?? "bytes");
  outHeaders.set("Cache-Control", "no-store");
  const len = upstream.headers.get("content-length");
  if (len) outHeaders.set("Content-Length", len);
  const range = upstream.headers.get("content-range");
  if (range) outHeaders.set("Content-Range", range);
  return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
}
