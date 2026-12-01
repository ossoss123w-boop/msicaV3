import test from "node:test";
import assert from "node:assert/strict";
import { buildApiUrl, DEFAULT_MOBILE_API_BASE, isCapacitorNativeRuntime, resolveApiBase } from "./api-url.ts";

test("resolveApiBase uses relative paths on web and workers.dev inside native Capacitor", () => {
  assert.equal(resolveApiBase({ protocol: "https:", hasCapacitorNative: false }), "");
  assert.equal(resolveApiBase({ protocol: "http:", hasCapacitorNative: false }), "");
  assert.equal(resolveApiBase({ protocol: "capacitor:", hasCapacitorNative: false }), DEFAULT_MOBILE_API_BASE);
  assert.equal(resolveApiBase({ protocol: "https:", hasCapacitorNative: true }), DEFAULT_MOBILE_API_BASE);
  assert.equal(
    resolveApiBase({ envBase: "https://custom.example.com/", protocol: "https:", hasCapacitorNative: false }),
    "https://custom.example.com",
  );
});

test("isCapacitorNativeRuntime detects capacitor/ionic schemes and Capacitor bridge", () => {
  assert.equal(isCapacitorNativeRuntime({ protocol: "capacitor:" }), true);
  assert.equal(isCapacitorNativeRuntime({ protocol: "ionic:" }), true);
  assert.equal(isCapacitorNativeRuntime({ protocol: "https:", hasCapacitorNative: true }), true);
  assert.equal(isCapacitorNativeRuntime({ protocol: "https:", hasCapacitorNative: false }), false);
});

test("buildApiUrl preserves absolute URLs and prefixes relative paths when apiBase is set", () => {
  assert.equal(buildApiUrl("/api/search?q=beny", ""), "/api/search?q=beny");
  assert.equal(
    buildApiUrl("/api/stream?yt=abc", DEFAULT_MOBILE_API_BASE),
    `${DEFAULT_MOBILE_API_BASE}/api/stream?yt=abc`,
  );
  assert.equal(
    buildApiUrl("https://playback.soundcloud.cloud/track.m3u8", DEFAULT_MOBILE_API_BASE),
    "https://playback.soundcloud.cloud/track.m3u8",
  );
});
