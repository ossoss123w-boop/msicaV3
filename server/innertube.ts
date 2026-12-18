const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";

export const YT_ID_RE = /^[A-Za-z0-9_-]{10,12}$/;

export type InnerTubeClientId =
  | "VISIONOS_0_1"
  | "VISIONOS"
  | "WEB_EMBEDDED_PLAYER"
  | "TVHTML5"
  | "TVHTML5_SAMSUNG"
  | "WEB_REMIX"
  | "ANDROID_VR"
  | "ANDROID_VR_1_65_10"
  | "ANDROID_VR_1_43_32"
  | "IOS"
  | "IOS_PRODUCER"
  | "ANDROID_MUSIC"
  | "ANDROID";

export type InnerTubeClientProfile = {
  id: InnerTubeClientId;
  host: string;
  userAgent: string;
  xClientName: string;
  xClientVersion: string;
  client: Record<string, unknown>;
  requiresEmbed?: boolean;
  useSignatureTimestamp?: boolean;
  includeUserAgentInContext?: boolean;
  requiresVisitorData?: boolean;
  validateMidRange?: boolean;
};

export type InnerTubeAudioFormat = {
  itag?: number;
  url?: string;
  signatureCipher?: string;
  cipher?: string;
  mimeType?: string;
  bitrate?: number;
  audioQuality?: string;
  contentLength?: string;
};

export type InnerTubeVideoFormat = {
  itag?: number;
  url?: string;
  signatureCipher?: string;
  cipher?: string;
  mimeType?: string;
  bitrate?: number;
  height?: number;
  contentLength?: string;
};

/**
 * Client inventory aligned with MetrolistGroup/innertubex `YouTubeClient.kt` & `PlaybackClientCatalog.kt`:
 * - VISIONOS_0_1 (with visitorData): fastest tokenless direct audio on normal + explicit tracks
 * - VISIONOS 1.02: fast direct audio fallback
 * - WEB_EMBEDDED_PLAYER / TVHTML5 / TVHTML5_SAMSUNG / WEB_REMIX: signatureTimestamp + cipher-capable web/TV clients
 * - IOS_PRODUCER (92): tokenless progressive media fallback
 * - ANDROID_VR 1.61.48 & IOS: secondary direct probes (mid-range validated against 512 KiB 403 throttling)
 */
export const INNERTUBE_AUDIO_PROFILES: InnerTubeClientProfile[] = [
  {
    id: "VISIONOS_0_1",
    host: "https://music.youtube.com",
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
    xClientName: "101",
    xClientVersion: "0.1",
    requiresVisitorData: true,
    client: {
      clientName: "VISIONOS",
      clientVersion: "0.1",
      deviceMake: "Apple",
      deviceModel: "RealityDevice14,1",
      osName: "VISION_OS",
      osVersion: "1.3",
      platform: "MOBILE",
      hl: "es",
      gl: "ES",
    },
  },
  {
    id: "VISIONOS",
    host: "https://music.youtube.com",
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
    xClientName: "101",
    xClientVersion: "1.02",
    client: {
      clientName: "VISIONOS",
      clientVersion: "1.02",
      deviceMake: "Apple",
      deviceModel: "RealityDevice17,1",
      osName: "visionOS",
      osVersion: "26.5.23O471",
      hl: "es",
      gl: "ES",
    },
  },
  {
    id: "WEB_EMBEDDED_PLAYER",
    host: "https://www.youtube.com",
    userAgent: BROWSER_UA,
    xClientName: "56",
    xClientVersion: "2.20260708.00.00",
    requiresEmbed: true,
    useSignatureTimestamp: true,
    client: {
      clientName: "WEB_EMBEDDED_PLAYER",
      clientVersion: "2.20260708.00.00",
      hl: "es",
      gl: "ES",
    },
  },
  {
    id: "TVHTML5",
    host: "https://www.youtube.com",
    userAgent:
      "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/25.lts.30.1034943-gold (unlike Gecko), Unknown_TV_Unknown_0/Unknown (Unknown, Unknown)",
    xClientName: "7",
    xClientVersion: "7.20260707.07.00",
    useSignatureTimestamp: true,
    includeUserAgentInContext: true,
    client: {
      clientName: "TVHTML5",
      clientVersion: "7.20260707.07.00",
      hl: "es",
      gl: "ES",
    },
  },
  {
    id: "TVHTML5_SAMSUNG",
    host: "https://www.youtube.com",
    userAgent:
      "Mozilla/5.0 (SMART-TV; Linux; Tizen 2.4.0) AppleWebKit/538.1 (KHTML, like Gecko) Version/2.4.0 TV Safari/538.1",
    xClientName: "7",
    xClientVersion: "5.20260707",
    useSignatureTimestamp: true,
    includeUserAgentInContext: true,
    client: {
      clientName: "TVHTML5",
      clientVersion: "5.20260707",
      osName: "Tizen",
      osVersion: "2.4.0",
      deviceMake: "Samsung",
      deviceModel: "UKS9800",
      hl: "es",
      gl: "ES",
    },
  },
  {
    id: "WEB_REMIX",
    host: "https://music.youtube.com",
    userAgent: BROWSER_UA,
    xClientName: "67",
    xClientVersion: "1.20260707.12.00",
    useSignatureTimestamp: true,
    client: {
      clientName: "WEB_REMIX",
      clientVersion: "1.20260707.12.00",
      hl: "es",
      gl: "ES",
    },
  },
  {
    id: "ANDROID_VR",
    host: "https://music.youtube.com",
    userAgent:
      "com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12; en_US; Oculus Quest 3; Build/SQ3A.220605.009.A1; Cronet/132.0.6808.3)",
    xClientName: "28",
    xClientVersion: "1.61.48",
    includeUserAgentInContext: true,
    validateMidRange: true,
    client: {
      clientName: "ANDROID_VR",
      clientVersion: "1.61.48",
      deviceMake: "Oculus",
      deviceModel: "Quest 3",
      osName: "Android",
      osVersion: "12",
      androidSdkVersion: 32,
      hl: "es",
      gl: "ES",
    },
  },
  {
    id: "ANDROID_VR_1_65_10",
    host: "https://music.youtube.com",
    userAgent:
      "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12; en_US; Oculus Quest 3; Build/SQ3A.220605.009.A1; Cronet/132.0.6808.3)",
    xClientName: "28",
    xClientVersion: "1.65.10",
    includeUserAgentInContext: true,
    validateMidRange: true,
    client: {
      clientName: "ANDROID_VR",
      clientVersion: "1.65.10",
      deviceMake: "Oculus",
      deviceModel: "Quest 3",
      osName: "Android",
      osVersion: "12",
      androidSdkVersion: 32,
      hl: "es",
      gl: "ES",
    },
  },
  {
    id: "ANDROID_VR_1_43_32",
    host: "https://www.youtube.com",
    userAgent:
      "com.google.android.apps.youtube.vr.oculus/1.43.32 (Linux; U; Android 12; en_US; Oculus Quest 3; Build/SQ3A.220605.009.A1; Cronet/107.0.5284.2)",
    xClientName: "28",
    xClientVersion: "1.43.32",
    includeUserAgentInContext: true,
    validateMidRange: true,
    client: {
      clientName: "ANDROID_VR",
      clientVersion: "1.43.32",
      deviceMake: "Oculus",
      deviceModel: "Quest 3",
      osName: "Android",
      osVersion: "12",
      androidSdkVersion: 32,
      hl: "es",
      gl: "ES",
    },
  },
  {
    id: "IOS_PRODUCER",
    host: "https://www.youtube.com",
    userAgent: "com.google.ios.youtubeproducer/0.10 (iPhone16,2; U; CPU iOS 18_6_2 like Mac OS X;)",
    xClientName: "92",
    xClientVersion: "0.10",
    client: {
      clientName: "IOS_PRODUCER",
      clientVersion: "0.10",
      deviceMake: "Apple",
      deviceModel: "iPhone16,2",
      osName: "iPhone",
      osVersion: "18.6.2.22G100",
      hl: "es",
      gl: "ES",
    },
  },
  {
    id: "IOS",
    host: "https://www.youtube.com",
    userAgent: "com.google.ios.youtube/20.11.6 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)",
    xClientName: "5",
    xClientVersion: "20.11.6",
    client: {
      clientName: "IOS",
      clientVersion: "20.11.6",
      deviceMake: "Apple",
      deviceModel: "iPhone16,2",
      osName: "iPhone",
      osVersion: "18.3.2.22D82",
      hl: "es",
      gl: "ES",
    },
  },
  {
    id: "ANDROID_MUSIC",
    host: "https://music.youtube.com",
    userAgent: "com.google.android.apps.youtube.music/5.34.51 (Linux; U; Android 11) gzip",
    xClientName: "21",
    xClientVersion: "5.34.51",
    includeUserAgentInContext: true,
    client: {
      clientName: "ANDROID_MUSIC",
      clientVersion: "5.34.51",
      osName: "Android",
      osVersion: "11",
      androidSdkVersion: 30,
      hl: "es",
      gl: "ES",
    },
  },
];

const pickProfile = (id: InnerTubeClientId) => INNERTUBE_AUDIO_PROFILES.find((p) => p.id === id)!;

export const INNERTUBE_VIDEO_PROFILES: InnerTubeClientProfile[] = [
  pickProfile("VISIONOS_0_1"),
  pickProfile("VISIONOS"),
  pickProfile("WEB_EMBEDDED_PLAYER"),
  pickProfile("ANDROID_VR_1_65_10"),
  pickProfile("ANDROID_VR"),
  pickProfile("IOS"),
];

export const WEB_REMIX_PROFILE: InnerTubeClientProfile = INNERTUBE_AUDIO_PROFILES.find(
  (p) => p.id === "WEB_REMIX",
)!;

export const AUDIO_PIPED_INSTANCES = [
  "https://api.piped.private.coffee",
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.tokhmi.xyz",
  "https://pipedapi.syncpundit.io",
];

export const AUDIO_INVIDIOUS_INSTANCES = [
  "https://invidious.materialio.us",
  "https://inv.nadeko.net",
  "https://iv.datura.network",
];

const VISITOR_TTL_MS = 25 * 60 * 1000;
const PLAYER_CONFIG_TTL_MS = 3 * 60 * 60 * 1000;
const COOLDOWN_TTL_MS = 90 * 1000;

export type CipherOp =
  | { op: "reverse" }
  | { op: "splice"; n: number }
  | { op: "swap"; idx: number };

export type PlayerConfigBootstrap = {
  sts: number;
  playerUrl: string | null;
  cipherOps: CipherOp[] | null;
  visitorData: string | null;
  at: number;
};

let visitorCache: { value: string; at: number } | null = null;
let playerBootstrapCache: PlayerConfigBootstrap | null = null;
const clientCooldowns = new Map<string, number>();

export function resetInnerTubeStateForTests(): void {
  visitorCache = null;
  playerBootstrapCache = null;
  clientCooldowns.clear();
}

export function extractVisitorDataFromText(raw: string): string | null {
  if (!raw) return null;
  const direct = raw.match(/"VISITOR_DATA"\s*:\s*"([A-Za-z0-9%_-]{12,80})"/);
  if (direct?.[1]) return decodeURIComponent(direct[1]);
  const swMatch = raw.match(/"visitorData"\s*:\s*"([A-Za-z0-9%_-]{12,80})"/);
  if (swMatch?.[1]) return decodeURIComponent(swMatch[1]);
  const cgtMatch = raw.match(/\b(Cg[st][A-Za-z0-9_-]{10,72})\b/);
  if (cgtMatch?.[1]) return cgtMatch[1];
  return null;
}

export function extractSignatureTimestampFromText(raw: string): number | null {
  if (!raw) return null;
  const m1 = raw.match(/"STS"\s*:\s*(\d{5,6})/);
  if (m1?.[1]) return Number.parseInt(m1[1], 10);
  const m2 = raw.match(/"signatureTimestamp"\s*:\s*(\d{5,6})/);
  if (m2?.[1]) return Number.parseInt(m2[1], 10);
  const m3 = raw.match(/\bsts\s*:\s*(\d{5,6})\b/);
  if (m3?.[1]) return Number.parseInt(m3[1], 10);
  return null;
}

export function extractPlayerScriptUrlFromText(raw: string): string | null {
  if (!raw) return null;
  const m = raw.match(/(\/s\/player\/[A-Za-z0-9_-]+\/[^"'\s\\]+\/base\.js)/);
  if (!m?.[1]) return null;
  return `https://www.youtube.com${m[1]}`;
}

/**
 * Pure AST-safe parser for YouTube player.js signature deciphering functions (no eval/new Function).
 */
export function parseSignatureOpsFromPlayerJs(playerJs: string): CipherOp[] | null {
  if (!playerJs || playerJs.length < 500) return null;
  const fnMatch =
    playerJs.match(/([A-Za-z0-9_$]+)=function\(a\)\{a=a\.split\(""\);([\s\S]{10,600}?)return a\.join\(""\)\}/) ??
    playerJs.match(/function\s+([A-Za-z0-9_$]+)\(a\)\{a=a\.split\(""\);([\s\S]{10,600}?)return a\.join\(""\)\}/);
  const body = fnMatch?.[2];
  if (!body) return null;

  const helperCalls = [...body.matchAll(/([A-Za-z0-9_$]+)\.(?:([A-Za-z0-9_$]+)|\[["']([A-Za-z0-9_$]+)["']\])\(a,(\d+)\)/g)];
  if (!helperCalls.length) return null;

  const helperVarName = helperCalls[0]![1]!;
  const escapedVar = helperVarName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const helperBlockMatch = playerJs.match(new RegExp(`(?:var|let|const)\\s+${escapedVar}=\\{([\\s\\S]{10,800}?)\\};`));
  const helperBlock = helperBlockMatch?.[1];
  if (!helperBlock) return null;

  const methodKind = new Map<string, "reverse" | "splice" | "swap">();
  for (const def of helperBlock.matchAll(/([A-Za-z0-9_$]+)\s*:\s*function\(([^)]*)\)\{([^}]*)\}/g)) {
    const methodName = def[1]!;
    const methodBody = def[3]!;
    if (methodBody.includes("reverse()")) {
      methodKind.set(methodName, "reverse");
    } else if (methodBody.includes("splice(0,")) {
      methodKind.set(methodName, "splice");
    } else if (methodBody.includes("length")) {
      methodKind.set(methodName, "swap");
    }
  }

  const ops: CipherOp[] = [];
  for (const call of helperCalls) {
    const methodName = call[2] || call[3];
    const arg = Number.parseInt(call[4] ?? "0", 10);
    if (!methodName || !Number.isFinite(arg)) continue;
    const kind = methodKind.get(methodName);
    if (!kind) return null;
    if (kind === "reverse") ops.push({ op: "reverse" });
    else if (kind === "splice") ops.push({ op: "splice", n: arg });
    else if (kind === "swap") ops.push({ op: "swap", idx: arg });
  }
  return ops.length > 0 ? ops : null;
}

export function applyCipherOps(sig: string, ops: CipherOp[]): string {
  const chars = sig.split("");
  for (const step of ops) {
    if (step.op === "reverse") {
      chars.reverse();
    } else if (step.op === "splice") {
      chars.splice(0, step.n);
    } else if (step.op === "swap" && chars.length > 0) {
      const c = chars[0]!;
      const target = step.idx % chars.length;
      chars[0] = chars[target]!;
      chars[target] = c;
    }
  }
  return chars.join("");
}

export function resolveCipheredFormatUrl(
  format: { url?: string; signatureCipher?: string; cipher?: string },
  cipherOps: CipherOp[] | null,
): string | null {
  if (typeof format.url === "string" && format.url.startsWith("http")) {
    return format.url;
  }
  const rawCipher = format.signatureCipher || format.cipher;
  if (!rawCipher || !cipherOps || cipherOps.length === 0) return null;
  const params = new URLSearchParams(rawCipher);
  const baseUrl = params.get("url");
  const s = params.get("s");
  const sp = params.get("sp") || "sig";
  if (!baseUrl || !baseUrl.startsWith("http") || !s) return null;
  const deciphered = applyCipherOps(s, cipherOps);
  try {
    const parsed = new URL(baseUrl);
    parsed.searchParams.set(sp, deciphered);
    return parsed.toString();
  } catch {
    return null;
  }
}

export function markInnerTubeClientCooldown(
  clientId: InnerTubeClientId,
  scopeKey = "global",
  ttlMs = COOLDOWN_TTL_MS,
  now = Date.now(),
): void {
  clientCooldowns.set(`${clientId}::${scopeKey}`, now + ttlMs);
}

export function isInnerTubeClientAvailable(
  clientId: InnerTubeClientId,
  scopeKey = "global",
  now = Date.now(),
): boolean {
  const globalUntil = clientCooldowns.get(`${clientId}::global`) ?? 0;
  if (globalUntil > now) return false;
  const scopedUntil = clientCooldowns.get(`${clientId}::${scopeKey}`) ?? 0;
  return scopedUntil <= now;
}

export function getOrderedProfiles(
  profiles: InnerTubeClientProfile[],
  scopeKey = "global",
  now = Date.now(),
): InnerTubeClientProfile[] {
  const available = profiles.filter((p) => isInnerTubeClientAvailable(p.id, scopeKey, now));
  if (available.length > 0) return available;
  return [...profiles].sort((a, b) => {
    const ta = Math.max(clientCooldowns.get(`${a.id}::global`) ?? 0, clientCooldowns.get(`${a.id}::${scopeKey}`) ?? 0);
    const tb = Math.max(clientCooldowns.get(`${b.id}::global`) ?? 0, clientCooldowns.get(`${b.id}::${scopeKey}`) ?? 0);
    return ta - tb;
  });
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 3500): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function getInnerTubeVisitorData(forceRefresh = false): Promise<string | null> {
  if (!forceRefresh && visitorCache && Date.now() - visitorCache.at < VISITOR_TTL_MS) {
    return visitorCache.value;
  }

  const endpoints = [
    "https://www.youtube.com/sw.js_data",
    "https://music.youtube.com/",
  ];

  for (const endpoint of endpoints) {
    try {
      const res = await fetchWithTimeout(
        endpoint,
        {
          headers: {
            "user-agent": BROWSER_UA,
            "accept-language": "es-ES,es;q=0.9,en;q=0.8",
          },
        },
        2400,
      );
      if (!res.ok) continue;
      const text = await res.text();
      const extracted = extractVisitorDataFromText(text);
      if (extracted) {
        visitorCache = { value: extracted, at: Date.now() };
        return extracted;
      }
    } catch {
      /* try next visitor endpoint */
    }
  }

  return visitorCache?.value ?? null;
}

async function getPlayerBootstrap(videoId: string, forceRefresh = false): Promise<PlayerConfigBootstrap> {
  if (!forceRefresh && playerBootstrapCache && Date.now() - playerBootstrapCache.at < PLAYER_CONFIG_TTL_MS) {
    return playerBootstrapCache;
  }

  let sts: number | null = null;
  let playerUrl: string | null = null;
  let visitorData: string | null = visitorCache?.value ?? null;

  for (const pageUrl of [
    `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?html5=1`,
    `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&bpctr=9999999999&has_verified=1`,
  ]) {
    try {
      const res = await fetchWithTimeout(
        pageUrl,
        {
          headers: {
            "user-agent": BROWSER_UA,
            "accept-language": "es-ES,es;q=0.9,en;q=0.8",
          },
        },
        2800,
      );
      if (!res.ok) continue;
      const html = await res.text();
      if (!sts) sts = extractSignatureTimestampFromText(html);
      if (!playerUrl) playerUrl = extractPlayerScriptUrlFromText(html);
      if (!visitorData) visitorData = extractVisitorDataFromText(html);
      if (sts && playerUrl) break;
    } catch {
      /* try next page */
    }
  }

  let cipherOps: CipherOp[] | null = null;
  if (playerUrl) {
    try {
      const jsRes = await fetchWithTimeout(playerUrl, { headers: { "user-agent": BROWSER_UA } }, 3200);
      if (jsRes.ok) {
        const js = await jsRes.text();
        if (!sts) sts = extractSignatureTimestampFromText(js);
        cipherOps = parseSignatureOpsFromPlayerJs(js);
      }
    } catch {
      /* ignore player.js fetch error */
    }
  }

  if (visitorData) {
    visitorCache = { value: visitorData, at: Date.now() };
  }

  playerBootstrapCache = {
    sts: sts ?? 20200,
    playerUrl,
    cipherOps,
    visitorData,
    at: Date.now(),
  };
  return playerBootstrapCache;
}

export function buildInnerTubePlayerBody(
  profile: InnerTubeClientProfile,
  videoId: string,
  visitorData?: string | null,
  signatureTimestamp?: number | null,
): Record<string, unknown> {
  const clientPayload: Record<string, unknown> = {
    ...profile.client,
    ...(profile.includeUserAgentInContext ? { userAgent: profile.userAgent } : {}),
    ...(visitorData ? { visitorData } : {}),
  };

  const body: Record<string, unknown> = {
    context: {
      client: clientPayload,
    },
    videoId,
    contentCheckOk: true,
    racyCheckOk: true,
  };

  if (profile.requiresEmbed) {
    body.thirdParty = { embedUrl: "https://www.youtube.com/" };
  }

  if (profile.useSignatureTimestamp && typeof signatureTimestamp === "number" && signatureTimestamp > 0) {
    body.playbackContext = {
      contentPlaybackContext: {
        html5Preference: "HTML5_PREF_WANTS",
        signatureTimestamp,
      },
    };
  }

  return body;
}

export function scoreAudioFormat(format: InnerTubeAudioFormat): number {
  if (typeof format.url !== "string" || !format.url.startsWith("http")) return -1;
  const mime = String(format.mimeType ?? "").toLowerCase();
  const isAudioOnly = mime.startsWith("audio/");
  const isMuxedMp4 = mime.startsWith("video/mp4") && (format.itag === 18 || format.itag === 22 || mime.includes("mp4a"));
  if (!isAudioOnly && !isMuxedMp4) return -1;

  // Favor audio/mp4 (universal Apple + Android + Chrome + Edge native audio decode)
  const isMp4 = mime.includes("audio/mp4");
  const isOpus = mime.includes("opus") || mime.includes("audio/webm");

  let score = isMp4 ? 10_000 : isOpus ? 4_000 : isMuxedMp4 ? 1_200 : 1_000;
  if (format.itag === 140) score += 2_500; // canonical 128kbps AAC-LC M4A
  if (format.itag === 141) score += 2_600; // 256kbps AAC-LC M4A
  if (format.itag === 251) score += 1_200; // 160kbps Opus
  if (format.itag === 139) score += 600; // 48kbps AAC low fallback

  const kbps = Math.min(512, Math.round((format.bitrate ?? 0) / 1000));
  score += kbps;
  return score;
}

export function pickBestAudioFormat(
  formats: InnerTubeAudioFormat[],
  preferMp4Only = false,
  cipherOps: CipherOp[] | null = null,
): { url: string; mimeType: string; contentLength?: string } | null {
  const normalized: InnerTubeAudioFormat[] = formats.map((f) => {
    const resolvedUrl = resolveCipheredFormatUrl(f, cipherOps);
    return resolvedUrl && resolvedUrl !== f.url ? { ...f, url: resolvedUrl } : f;
  });

  const candidates = normalized
    .filter((f) => {
      if (typeof f.url !== "string" || !f.url.startsWith("http")) return false;
      const mime = String(f.mimeType ?? "").toLowerCase();
      const isAudioOnly = mime.startsWith("audio/");
      const isMuxedMp4 = mime.startsWith("video/mp4") && (f.itag === 18 || f.itag === 22 || mime.includes("mp4a"));
      if (!isAudioOnly && !isMuxedMp4) return false;
      if (preferMp4Only && !mime.includes("audio/mp4")) return false;
      return true;
    })
    .sort((a, b) => scoreAudioFormat(b) - scoreAudioFormat(a));

  const chosen = candidates[0];
  if (!chosen?.url) return null;
  const rawMime = String(chosen.mimeType ?? "audio/mp4").split(";")[0]?.trim() || "audio/mp4";
  const mimeType = rawMime.startsWith("video/mp4") ? "video/mp4" : rawMime;
  return {
    url: chosen.url,
    mimeType,
    contentLength: chosen.contentLength,
  };
}

export function pickBestVideoFormat(
  formats: InnerTubeVideoFormat[],
  cipherOps: CipherOp[] | null = null,
): InnerTubeVideoFormat | undefined {
  const candidates = formats
    .map((f) => {
      const resolvedUrl = resolveCipheredFormatUrl(f, cipherOps);
      return resolvedUrl && resolvedUrl !== f.url ? { ...f, url: resolvedUrl } : f;
    })
    .filter((f) => {
      if (typeof f.url !== "string" || !f.url.startsWith("http")) return false;
      const mime = String(f.mimeType ?? "").toLowerCase();
      return mime.startsWith("video/mp4") && (mime.includes("avc1") || !mime.includes("av01"));
    });
  candidates.sort((a, b) => {
    const rank = (itag?: number, h?: number, mime?: string) => {
      const avcBonus = mime?.includes("avc1") ? 10 : 0;
      if (itag === 135 || h === 480) return 50 + avcBonus;
      if (itag === 136 || itag === 22 || h === 720) return 45 + avcBonus;
      if (itag === 134 || itag === 18 || h === 360) return 35 + avcBonus;
      if (itag === 137 || h === 1080) return 25 + avcBonus;
      return 10 + avcBonus;
    };
    return rank(b.itag, b.height, b.mimeType) - rank(a.itag, a.height, a.mimeType);
  });
  return candidates[0];
}

export type ResolvedInnerTubeMedia = {
  url: string;
  mimeType: string;
  contentLength?: string;
  userAgent: string;
  clientId: InnerTubeClientId | "PIPED" | "INVIDIOUS";
  isHls?: boolean;
};

async function probeMediaRange(
  url: string,
  userAgent: string,
  validateMidRange = false,
  timeoutMs = 2000,
): Promise<boolean> {
  try {
    const first = await fetchWithTimeout(
      url,
      { headers: { Range: "bytes=0-1", "user-agent": userAgent } },
      timeoutMs,
    );
    if (!first.ok && first.status !== 206) return false;
    if (validateMidRange) {
      // Matches innertubex note: ANDROID_VR may pass bytes=0-1 and return 403 at 512 KiB
      const second = await fetchWithTimeout(
        url,
        { headers: { Range: "bytes=524288-524289", "user-agent": userAgent } },
        timeoutMs,
      );
      if (second.status === 403 || second.status === 410) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function resolveMetrolistAudio(videoId: string): Promise<ResolvedInnerTubeMedia | null> {
  if (!YT_ID_RE.test(videoId)) return null;
  let visitorData = await getInnerTubeVisitorData(false).catch(() => null);
  let bootstrap: PlayerConfigBootstrap | null = null;
  const profiles = getOrderedProfiles(INNERTUBE_AUDIO_PROFILES, videoId);

  for (const profile of profiles) {
    if (profile.requiresVisitorData && !visitorData) {
      visitorData = await getInnerTubeVisitorData(true).catch(() => null);
      if (!visitorData) continue;
    }
    if (profile.useSignatureTimestamp && !bootstrap) {
      bootstrap = await getPlayerBootstrap(videoId).catch(() => null);
      if (bootstrap?.visitorData && !visitorData) visitorData = bootstrap.visitorData;
    }

    try {
      const res = await fetchWithTimeout(
        `${profile.host}/youtubei/v1/player?prettyPrint=false`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "user-agent": profile.userAgent,
            "x-youtube-client-name": profile.xClientName,
            "x-youtube-client-version": profile.xClientVersion,
            ...(visitorData ? { "x-goog-visitor-id": visitorData } : {}),
            ...(profile.host.includes("music.youtube.com")
              ? { origin: "https://music.youtube.com", referer: "https://music.youtube.com/" }
              : profile.requiresEmbed
                ? { origin: "https://www.youtube.com", referer: "https://www.youtube.com/" }
                : {}),
          },
          body: JSON.stringify(buildInnerTubePlayerBody(profile, videoId, visitorData, bootstrap?.sts)),
        },
        2600,
      );

      if (res.status === 403 || res.status === 429) {
        markInnerTubeClientCooldown(profile.id, "global");
        continue;
      }
      if (!res.ok) continue;

      const payload = (await res.json()) as {
        playabilityStatus?: { status?: string };
        streamingData?: {
          adaptiveFormats?: InnerTubeAudioFormat[];
          formats?: InnerTubeAudioFormat[];
          hlsManifestUrl?: string;
        };
      };

      const status = payload.playabilityStatus?.status;
      if (status !== "OK") {
        if (status === "LOGIN_REQUIRED" || status === "UNPLAYABLE") {
          markInnerTubeClientCooldown(profile.id, videoId, 60_000);
        }
        continue;
      }

      const adaptive = payload.streamingData?.adaptiveFormats ?? [];
      const progressive = payload.streamingData?.formats ?? [];
      const needsCipher = [...adaptive, ...progressive].some((f) => !f.url && (f.signatureCipher || f.cipher));
      if (needsCipher && (!bootstrap || !bootstrap.cipherOps)) {
        bootstrap = await getPlayerBootstrap(videoId, false).catch(() => null);
      }
      const ops = bootstrap?.cipherOps ?? null;

      const chosen =
        pickBestAudioFormat(adaptive, true, ops) ??
        pickBestAudioFormat(adaptive, false, ops) ??
        pickBestAudioFormat(progressive, false, ops);

      if (chosen?.url) {
        const ok = await probeMediaRange(chosen.url, profile.userAgent, Boolean(profile.validateMidRange), 2100);
        if (ok) {
          return {
            url: chosen.url,
            mimeType: chosen.mimeType,
            contentLength: chosen.contentLength,
            userAgent: profile.userAgent,
            clientId: profile.id,
            isHls: false,
          };
        }
        markInnerTubeClientCooldown(profile.id, videoId, 60_000);
      }

      const hls = payload.streamingData?.hlsManifestUrl;
      if (typeof hls === "string" && hls.startsWith("http")) {
        return {
          url: hls,
          mimeType: "application/vnd.apple.mpegurl",
          userAgent: profile.userAgent,
          clientId: profile.id,
          isHls: true,
        };
      }
    } catch {
      /* move to next client */
    }
  }

  for (const base of AUDIO_PIPED_INSTANCES) {
    try {
      const res = await fetchWithTimeout(
        `${base}/streams/${encodeURIComponent(videoId)}`,
        { headers: { accept: "application/json", "user-agent": BROWSER_UA } },
        2300,
      );
      if (!res.ok) continue;
      const data = (await res.json()) as {
        audioStreams?: Array<{ url?: string; mimeType?: string; bitrate?: number; itag?: number }>;
        hls?: string | null;
      };
      const picked = pickBestAudioFormat(data.audioStreams ?? [], false);
      if (picked?.url) {
        return {
          url: picked.url,
          mimeType: picked.mimeType,
          userAgent: BROWSER_UA,
          clientId: "PIPED",
          isHls: false,
        };
      }
      if (typeof data.hls === "string" && data.hls.startsWith("http")) {
        return {
          url: data.hls,
          mimeType: "application/vnd.apple.mpegurl",
          userAgent: BROWSER_UA,
          clientId: "PIPED",
          isHls: true,
        };
      }
    } catch {
      /* next piped instance */
    }
  }

  for (const base of AUDIO_INVIDIOUS_INSTANCES) {
    try {
      const res = await fetchWithTimeout(
        `${base}/api/v1/videos/${encodeURIComponent(videoId)}`,
        { headers: { accept: "application/json", "user-agent": BROWSER_UA } },
        2300,
      );
      if (!res.ok) continue;
      const data = (await res.json()) as {
        adaptiveFormats?: Array<{ url?: string; type?: string; bitrate?: string | number; itag?: string | number }>;
        hlsUrl?: string;
      };
      const normalized: InnerTubeAudioFormat[] = (data.adaptiveFormats ?? []).map((f) => ({
        url: f.url,
        mimeType: f.type,
        bitrate: typeof f.bitrate === "string" ? Number.parseInt(f.bitrate, 10) : f.bitrate,
        itag: typeof f.itag === "string" ? Number.parseInt(f.itag, 10) : f.itag,
      }));
      const picked = pickBestAudioFormat(normalized, false);
      if (picked?.url) {
        return {
          url: picked.url,
          mimeType: picked.mimeType,
          userAgent: BROWSER_UA,
          clientId: "INVIDIOUS",
          isHls: false,
        };
      }
      if (typeof data.hlsUrl === "string" && data.hlsUrl.startsWith("http")) {
        return {
          url: data.hlsUrl,
          mimeType: "application/vnd.apple.mpegurl",
          userAgent: BROWSER_UA,
          clientId: "INVIDIOUS",
          isHls: true,
        };
      }
    } catch {
      /* next invidious instance */
    }
  }

  return null;
}

export async function resolveMetrolistVideo(videoId: string): Promise<ResolvedInnerTubeMedia | null> {
  if (!YT_ID_RE.test(videoId)) return null;
  let visitorData = await getInnerTubeVisitorData(false).catch(() => null);
  let bootstrap: PlayerConfigBootstrap | null = null;
  const profiles = getOrderedProfiles(INNERTUBE_VIDEO_PROFILES, videoId);

  for (const profile of profiles) {
    if (profile.requiresVisitorData && !visitorData) continue;
    if (profile.useSignatureTimestamp && !bootstrap) {
      bootstrap = await getPlayerBootstrap(videoId).catch(() => null);
    }

    try {
      const res = await fetchWithTimeout(
        `${profile.host}/youtubei/v1/player?prettyPrint=false`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "user-agent": profile.userAgent,
            "x-youtube-client-name": profile.xClientName,
            "x-youtube-client-version": profile.xClientVersion,
            ...(visitorData ? { "x-goog-visitor-id": visitorData } : {}),
            ...(profile.host.includes("music.youtube.com")
              ? { origin: "https://music.youtube.com", referer: "https://music.youtube.com/" }
              : {}),
          },
          body: JSON.stringify(buildInnerTubePlayerBody(profile, videoId, visitorData, bootstrap?.sts)),
        },
        2400,
      );

      if (res.status === 403 || res.status === 429) {
        markInnerTubeClientCooldown(profile.id, "global");
        continue;
      }
      if (!res.ok) continue;

      const payload = (await res.json()) as {
        playabilityStatus?: { status?: string };
        streamingData?: {
          formats?: InnerTubeVideoFormat[];
          adaptiveFormats?: InnerTubeVideoFormat[];
          hlsManifestUrl?: string;
        };
      };

      if (payload.playabilityStatus?.status !== "OK") continue;
      const ops = bootstrap?.cipherOps ?? null;
      const chosen =
        pickBestVideoFormat(payload.streamingData?.adaptiveFormats ?? [], ops) ??
        pickBestVideoFormat(payload.streamingData?.formats ?? [], ops);

      if (chosen?.url) {
        const ok = await probeMediaRange(chosen.url, profile.userAgent, Boolean(profile.validateMidRange), 2000);
        if (ok) {
          return {
            url: chosen.url,
            mimeType: "video/mp4",
            contentLength: chosen.contentLength,
            userAgent: profile.userAgent,
            clientId: profile.id,
            isHls: false,
          };
        }
      }

      if (typeof payload.streamingData?.hlsManifestUrl === "string" && payload.streamingData.hlsManifestUrl.startsWith("http")) {
        return {
          url: payload.streamingData.hlsManifestUrl,
          mimeType: "application/vnd.apple.mpegurl",
          userAgent: profile.userAgent,
          clientId: profile.id,
          isHls: true,
        };
      }
    } catch {
      /* next client */
    }
  }

  for (const base of AUDIO_PIPED_INSTANCES) {
    try {
      const res = await fetchWithTimeout(
        `${base}/streams/${encodeURIComponent(videoId)}`,
        { headers: { accept: "application/json", "user-agent": BROWSER_UA } },
        2400,
      );
      if (!res.ok) continue;
      const data = (await res.json()) as {
        hls?: string | null;
        videoStreams?: Array<{ url?: string; mimeType?: string; quality?: string; videoOnly?: boolean }>;
      };
      const mp4s = (Array.isArray(data.videoStreams) ? data.videoStreams : [])
        .filter((s) => typeof s.url === "string" && s.url.startsWith("http") && String(s.mimeType ?? "").includes("mp4"))
        .sort((a, b) => {
          const qScore = (q?: string, vo?: boolean) => {
            const p = Number.parseInt(String(q ?? ""), 10) || 0;
            const resScore = p === 480 ? 50 : p === 720 ? 45 : p === 360 ? 35 : p === 1080 ? 25 : 10;
            return resScore + (vo ? 4 : 0);
          };
          return qScore(b.quality, b.videoOnly) - qScore(a.quality, a.videoOnly);
        });
      const picked = mp4s[0];
      if (picked?.url) {
        return {
          url: picked.url,
          mimeType: "video/mp4",
          userAgent: BROWSER_UA,
          clientId: "PIPED",
          isHls: false,
        };
      }
      if (typeof data.hls === "string" && data.hls.startsWith("http")) {
        return {
          url: data.hls,
          mimeType: "application/vnd.apple.mpegurl",
          userAgent: BROWSER_UA,
          clientId: "PIPED",
          isHls: true,
        };
      }
    } catch {
      /* next Piped */
    }
  }

  for (const base of AUDIO_INVIDIOUS_INSTANCES) {
    try {
      const res = await fetchWithTimeout(
        `${base}/api/v1/videos/${encodeURIComponent(videoId)}`,
        { headers: { accept: "application/json", "user-agent": BROWSER_UA } },
        2400,
      );
      if (!res.ok) continue;
      const data = (await res.json()) as {
        adaptiveFormats?: Array<{ url?: string; type?: string; qualityLabel?: string }>;
        formatStreams?: Array<{ url?: string; type?: string; qualityLabel?: string }>;
        hlsUrl?: string;
      };
      const all = [...(data.adaptiveFormats ?? []), ...(data.formatStreams ?? [])];
      const picked = all.find(
        (f) => typeof f.url === "string" && f.url.startsWith("http") && String(f.type ?? "").includes("video/mp4"),
      );
      if (picked?.url) {
        return {
          url: picked.url,
          mimeType: "video/mp4",
          userAgent: BROWSER_UA,
          clientId: "INVIDIOUS",
          isHls: false,
        };
      }
      if (typeof data.hlsUrl === "string" && data.hlsUrl.startsWith("http")) {
        return {
          url: data.hlsUrl,
          mimeType: "application/vnd.apple.mpegurl",
          userAgent: BROWSER_UA,
          clientId: "INVIDIOUS",
          isHls: true,
        };
      }
    } catch {
      /* next Invidious */
    }
  }

  return null;
}
