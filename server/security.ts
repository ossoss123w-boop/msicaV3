export type RateLimitDecision = {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
};

type Bucket = {
  timestamps: number[];
};

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private calls = 0;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = Math.max(1, maxRequests);
    this.windowMs = Math.max(1000, windowMs);
  }

  check(key: string, now = Date.now()): RateLimitDecision {
    const cleanKey = key.trim().slice(0, 120) || "unknown";
    const cutoff = now - this.windowMs;
    const bucket = this.buckets.get(cleanKey) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    if (bucket.timestamps.length >= this.maxRequests) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.buckets.set(cleanKey, bucket);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec,
      };
    }

    bucket.timestamps.push(now);
    this.buckets.set(cleanKey, bucket);

    this.calls += 1;
    if (this.calls % 200 === 0 && this.buckets.size > 500) {
      for (const [k, b] of this.buckets.entries()) {
        if (b.timestamps.every((ts) => ts <= cutoff)) {
          this.buckets.delete(k);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - bucket.timestamps.length),
      retryAfterSec: 0,
    };
  }
}

export function isLocalOrPrivateHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").split(":")[0] ?? "";
  if (!host) return true;
  if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0" || host === "::1" || host.endsWith(".local")) {
    return true;
  }
  if (/^10\.\d+\.\d+\.\d+$/.test(host)) return true;
  if (/^192\.168\.\d+\.\d+$/.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(host)) return true;
  return false;
}

export function shouldRedirectToHttps(
  requestUrl: string,
  headers?: { forwardedProto?: string | null; host?: string | null },
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(requestUrl);
  } catch {
    return null;
  }

  const effectiveHost = headers?.host?.trim() || parsed.host;
  if (isLocalOrPrivateHost(effectiveHost)) return null;

  const protoHeader = headers?.forwardedProto?.split(",")[0]?.trim().toLowerCase();
  const isHttp = protoHeader ? protoHeader === "http" : parsed.protocol === "http:";
  if (!isHttp) return null;

  const target = new URL(parsed.toString());
  target.protocol = "https:";
  if (headers?.host?.trim()) {
    target.host = headers.host.trim();
  }
  return target.toString();
}

export function isHoneypotTripped(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const obj = payload as Record<string, unknown>;
  const candidates = ["website_url", "website", "_hp", "hp_field"];
  return candidates.some((key) => typeof obj[key] === "string" && obj[key].trim().length > 0);
}

export function extractClientIp(getHeader: (name: string) => string | null | undefined, fallback = "anonymous"): string {
  const cf = getHeader("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const forwarded = getHeader("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;
  const realIp = getHeader("x-real-ip")?.trim();
  if (realIp) return realIp;
  return fallback;
}

export const SECURITY_RESPONSE_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
};

export function buildRobotsTxt(origin: string): string {
  const base = origin.replace(/\/+$/, "");
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "",
    `Sitemap: ${base}/sitemap.xml`,
    "",
  ].join("\n");
}

export function buildSitemapXml(origin: string, lastModDate = new Date().toISOString().slice(0, 10)): string {
  const base = origin.replace(/\/+$/, "");
  const entries: Array<{ path: string; changefreq: string; priority: string }> = [
    { path: "/", changefreq: "daily", priority: "1.0" },
    { path: "/explorar", changefreq: "daily", priority: "0.9" },
    { path: "/biblioteca", changefreq: "weekly", priority: "0.8" },
    { path: "/offline", changefreq: "weekly", priority: "0.7" },
    { path: "/transferir", changefreq: "monthly", priority: "0.8" },
    { path: "/jam", changefreq: "weekly", priority: "0.7" },
    { path: "/privacidad", changefreq: "yearly", priority: "0.4" },
    { path: "/terminos", changefreq: "yearly", priority: "0.4" },
  ];

  const urls = entries
    .map(
      (item) =>
        `  <url>\n    <loc>${base}${item.path}</loc>\n    <lastmod>${lastModDate}</lastmod>\n    <changefreq>${item.changefreq}</changefreq>\n    <priority>${item.priority}</priority>\n  </url>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
