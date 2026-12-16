import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  SlidingWindowRateLimiter,
  buildRobotsTxt,
  buildSitemapXml,
  isHoneypotTripped,
  isLocalOrPrivateHost,
  shouldRedirectToHttps,
} from "./security.ts";

test("SlidingWindowRateLimiter enforces request quotas per IP and resets after window", () => {
  const limiter = new SlidingWindowRateLimiter(3, 10_000);
  assert.equal(limiter.check("203.0.113.10", 1000).allowed, true);
  assert.equal(limiter.check("203.0.113.10", 2000).allowed, true);
  assert.equal(limiter.check("203.0.113.10", 3000).allowed, true);
  const blocked = limiter.check("203.0.113.10", 4000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  assert.equal(limiter.check("203.0.113.11", 4000).allowed, true);
  assert.equal(limiter.check("203.0.113.10", 12_000).allowed, true);
});

test("shouldRedirectToHttps redirects public HTTP hosts while sparing localhost and private LAN", () => {
  assert.equal(shouldRedirectToHttps("http://localhost:3000/"), null);
  assert.equal(shouldRedirectToHttps("http://127.0.0.1:3000/privacidad"), null);
  assert.equal(shouldRedirectToHttps("http://192.168.1.40:3000/"), null);
  assert.equal(isLocalOrPrivateHost("msicav3.ossoss123w.workers.dev"), false);

  assert.equal(
    shouldRedirectToHttps("http://msicav3.ossoss123w.workers.dev/explorar?q=1"),
    "https://msicav3.ossoss123w.workers.dev/explorar?q=1",
  );
  assert.equal(
    shouldRedirectToHttps("https://msicav3.ossoss123w.workers.dev/", {
      forwardedProto: "http",
      host: "msicav3.ossoss123w.workers.dev",
    }),
    "https://msicav3.ossoss123w.workers.dev/",
  );
  assert.equal(
    shouldRedirectToHttps("https://msicav3.ossoss123w.workers.dev/", {
      forwardedProto: "https",
      host: "msicav3.ossoss123w.workers.dev",
    }),
    null,
  );
});

test("isHoneypotTripped flags hidden bot fields cleanly", () => {
  assert.equal(isHoneypotTripped({ hostName: "Ana" }), false);
  assert.equal(isHoneypotTripped({ hostName: "Ana", website_url: "http://spam.example" }), true);
});

test("buildRobotsTxt and buildSitemapXml output valid SEO documents", () => {
  const robots = buildRobotsTxt("https://msicav3.ossoss123w.workers.dev");
  assert.match(robots, /Disallow: \/api\//);
  assert.match(robots, /Sitemap: https:\/\/msicav3\.ossoss123w\.workers\.dev\/sitemap\.xml/);

  const xml = buildSitemapXml("https://msicav3.ossoss123w.workers.dev", "2026-12-11");
  assert.match(xml, /<loc>https:\/\/msicav3\.ossoss123w\.workers\.dev\/privacidad<\/loc>/);
  assert.match(xml, /<loc>https:\/\/msicav3\.ossoss123w\.workers\.dev\/terminos<\/loc>/);
});

test("frontend src directory contains zero API keys or private tokens", () => {
  const srcRoot = path.resolve(process.cwd(), "src");
  const secretPattern = /(AIza[0-9A-Za-z_-]{30,}|sk-[0-9A-Za-z]{20,}|ghp_[0-9A-Za-z]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
  function walk(dir: string): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(full));
      else if (/\.(ts|tsx|js|jsx|css)$/.test(entry.name)) out.push(full);
    }
    return out;
  }
  for (const file of walk(srcRoot)) {
    const text = fs.readFileSync(file, "utf8");
    assert.equal(secretPattern.test(text), false, `Secret pattern matched in ${file}`);
  }
});
