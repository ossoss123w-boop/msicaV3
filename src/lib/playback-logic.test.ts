import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMediaPositionState,
  buildSessionArtworkImages,
  buildSilentWavBytes,
  clampSeekPosition,
  computeNextIndex,
  computePrevAction,
  detectPreferredAudioSource,
  formatTime,
  isIOSUserAgent,
  isNativeAudioTrack,
  isStrictClientTrackMatch,
  needsNativeStreamResolution,
  normalizePreferredAudioSource,
  resolveRequestPreferSource,
  shouldIgnoreBackgroundPause,
  shouldResumeNativeTrackOnForeground,
  shouldRunKeepaliveDuringTransition,
  shouldUseNativeHls,
  shuffleQueuePreservingCurrent,
} from "./playback-logic.ts";
import type { Track } from "./types.ts";

const track = (id: string, engine: Track["engine"] = "stream"): Track => ({
  id,
  title: `Song ${id}`,
  artist: "Artist",
  duration: 180,
  engine,
});

test("formatTime handles seconds, minutes, hours, and invalid inputs", () => {
  assert.equal(formatTime(0), "0:00");
  assert.equal(formatTime(65), "1:05");
  assert.equal(formatTime(3661), "1:01:01");
  assert.equal(formatTime(-5), "0:00");
  assert.equal(formatTime(Number.NaN), "0:00");
});

test("isNativeAudioTrack identifies background-capable audio tracks", () => {
  assert.equal(isNativeAudioTrack(track("1", "stream")), true);
  assert.equal(isNativeAudioTrack(track("2", "local")), true);
  assert.equal(isNativeAudioTrack({ id: "3", title: "X", artist: "Y", duration: 100, streamUrl: "https://a/b.mp3" }), true);
  assert.equal(isNativeAudioTrack(track("4", "youtube")), false);
  assert.equal(isNativeAudioTrack(null), false);
});

test("clampSeekPosition bounds within [0, duration]", () => {
  assert.equal(clampSeekPosition(-10, 120), 0);
  assert.equal(clampSeekPosition(45, 120), 45);
  assert.equal(clampSeekPosition(200, 120), 120);
  assert.equal(clampSeekPosition(50, 0), 50);
});

test("computeNextIndex respects repeat modes", () => {
  assert.deepEqual(computeNextIndex(0, 3, "off"), { action: "play", nextIndex: 1 });
  assert.deepEqual(computeNextIndex(2, 3, "off"), { action: "stop" });
  assert.deepEqual(computeNextIndex(2, 3, "all"), { action: "play", nextIndex: 0 });
  assert.deepEqual(computeNextIndex(0, 0, "all"), { action: "stop" });
});

test("computePrevAction restarts after 3s and wraps to last track at index 0", () => {
  assert.deepEqual(computePrevAction(4.2, 1, 3), { action: "restart" });
  assert.deepEqual(computePrevAction(2.5, 1, 3), { action: "play", prevIndex: 0 });
  assert.deepEqual(computePrevAction(1.0, 0, 3), { action: "play", prevIndex: 2 });
  assert.deepEqual(computePrevAction(0, 0, 0), { action: "none" });
});

test("shuffleQueuePreservingCurrent keeps active track at index 0", () => {
  const q = [track("a"), track("b"), track("c"), track("d")];
  const shuffled = shuffleQueuePreservingCurrent(q, 2, () => 0.25);
  assert.equal(shuffled.index, 0);
  assert.equal(shuffled.queue[0]?.id, "c");
  assert.equal(shuffled.queue.length, 4);
});

test("buildMediaPositionState clamps position safely below duration", () => {
  assert.equal(buildMediaPositionState(10, 0), null);
  assert.deepEqual(buildMediaPositionState(200, 180), {
    duration: 180,
    playbackRate: 1,
    position: 179.95,
  });
  assert.deepEqual(buildMediaPositionState(-2, 180), {
    duration: 180,
    playbackRate: 1,
    position: 0,
  });
});

test("buildSilentWavBytes generates valid RIFF WAVE silence", () => {
  const wav = buildSilentWavBytes(1);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), "RIFF");
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), "WAVE");
  assert.equal(wav.length, 8044);
  assert.equal(wav[44], 0x80);
});

test("shouldIgnoreBackgroundPause protects playback during backgrounding unless user paused", () => {
  assert.equal(
    shouldIgnoreBackgroundPause({ userPaused: false, isHidden: true, holdActive: false, recentlyHidden: false }),
    true,
  );
  assert.equal(
    shouldIgnoreBackgroundPause({ userPaused: false, isHidden: false, holdActive: false, recentlyHidden: true }),
    true,
  );
  assert.equal(
    shouldIgnoreBackgroundPause({ userPaused: true, isHidden: true, holdActive: false, recentlyHidden: true }),
    false,
  );
  assert.equal(
    shouldIgnoreBackgroundPause({ userPaused: false, isHidden: false, holdActive: true, recentlyHidden: false }),
    true,
  );
  assert.equal(
    shouldIgnoreBackgroundPause({
      userPaused: false,
      isHidden: false,
      isNativeBackground: true,
      holdActive: false,
      recentlyHidden: false,
    }),
    true,
  );
  assert.equal(
    shouldIgnoreBackgroundPause({
      userPaused: true,
      isHidden: false,
      isNativeBackground: true,
      holdActive: false,
      recentlyHidden: false,
    }),
    false,
  );
});

test("shouldRunKeepaliveDuringTransition keeps silent bridge active across native resolving/loading/stalls on non-iOS", () => {
  assert.equal(
    shouldRunKeepaliveDuringTransition({
      isIOS: false,
      userPaused: false,
      playing: true,
      engine: "native",
      phase: "resolving",
    }),
    true,
  );
  assert.equal(
    shouldRunKeepaliveDuringTransition({
      isIOS: false,
      userPaused: false,
      playing: true,
      engine: "native",
      phase: "loading",
    }),
    true,
  );
  assert.equal(
    shouldRunKeepaliveDuringTransition({
      isIOS: false,
      userPaused: false,
      playing: true,
      engine: "native",
      phase: "stalled",
    }),
    true,
  );
  assert.equal(
    shouldRunKeepaliveDuringTransition({
      isIOS: false,
      userPaused: false,
      playing: true,
      engine: "native",
      phase: "playing",
    }),
    false,
  );
  assert.equal(
    shouldRunKeepaliveDuringTransition({
      isIOS: true,
      userPaused: false,
      playing: true,
      engine: "native",
      phase: "loading",
    }),
    false,
  );
  assert.equal(
    shouldRunKeepaliveDuringTransition({
      isIOS: false,
      userPaused: true,
      playing: false,
      engine: "youtube",
      phase: "playing",
    }),
    false,
  );
});

test("shouldResumeNativeTrackOnForeground distinguishes play vs re-arm vs none", () => {
  assert.equal(
    shouldResumeNativeTrackOnForeground({
      engine: "native",
      playing: true,
      userPaused: false,
      loadedTrackId: "t2",
      currentTrackId: "t2",
      audioPaused: true,
    }),
    "play",
  );
  assert.equal(
    shouldResumeNativeTrackOnForeground({
      engine: "native",
      playing: true,
      userPaused: false,
      loadedTrackId: "t1",
      currentTrackId: "t2",
      audioPaused: true,
    }),
    "arm",
  );
  assert.equal(
    shouldResumeNativeTrackOnForeground({
      engine: "native",
      playing: true,
      userPaused: false,
      loadedTrackId: "t2",
      currentTrackId: "t2",
      audioPaused: false,
    }),
    "none",
  );
  assert.equal(
    shouldResumeNativeTrackOnForeground({
      engine: "native",
      playing: true,
      userPaused: true,
      loadedTrackId: "t2",
      currentTrackId: "t2",
      audioPaused: true,
    }),
    "none",
  );
});

test("isIOSUserAgent detects iPhone, iPad, and iPadOS desktop-mode touch devices", () => {
  assert.equal(isIOSUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"), true);
  assert.equal(isIOSUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5), true);
  assert.equal(isIOSUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8)"), false);
  assert.equal(isIOSUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0), false);
});

test("shouldUseNativeHls forces native AVPlayer on iOS/Safari and hls.js on Chrome", () => {
  assert.equal(
    shouldUseNativeHls({
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1",
      maxTouchPoints: 5,
      canPlayNativeHls: true,
      hlsJsSupported: true,
    }),
    true,
  );
  assert.equal(
    shouldUseNativeHls({
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128.0.0.0 Safari/537.36",
      canPlayNativeHls: false,
      hlsJsSupported: true,
    }),
    false,
  );
  assert.equal(
    shouldUseNativeHls({
      userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/128.0.0.0 Mobile Safari/537.36",
      canPlayNativeHls: true,
      hlsJsSupported: true,
    }),
    false,
  );
});

test("needsNativeStreamResolution skips local files and direct HTTPS Audius streams", () => {
  assert.equal(needsNativeStreamResolution({ id: "local:1", title: "A", artist: "B", duration: 100, engine: "local" }), false);
  assert.equal(
    needsNativeStreamResolution({
      id: "audius:1",
      title: "A",
      artist: "B",
      duration: 100,
      engine: "stream",
      streamUrl: "https://discoveryprovider.audius.co/v1/tracks/1/stream",
    }),
    false,
  );
  assert.equal(
    needsNativeStreamResolution({
      id: "sc:12345",
      title: "Fotos",
      artist: "Beny Jr",
      duration: 173,
      engine: "stream",
      streamUrl: "/api/stream?sc=12345",
    }),
    true,
  );
  assert.equal(needsNativeStreamResolution({ id: "4NRXx6U8ABQ", title: "Blinding Lights", artist: "The Weeknd", duration: 200, engine: "youtube" }), true);
});

test("isStrictClientTrackMatch rejects unrelated tracks and speed-up remixes", () => {
  const target: Track = { id: "2ekNVkzG3q4", title: "Freestyle", artist: "Beny Jr", duration: 162, engine: "youtube" };
  assert.equal(
    isStrictClientTrackMatch(target, { id: "other1", title: "Mariachi", artist: "Beny Jr", duration: 160, engine: "youtube" }),
    false,
  );
  assert.equal(
    isStrictClientTrackMatch(target, { id: "other2", title: "Freestyle speed up", artist: "Beny Jr", duration: 138, engine: "youtube" }),
    false,
  );
  assert.equal(
    isStrictClientTrackMatch(target, { id: "other3", title: "Freestyle", artist: "Beny Jr", duration: 160, engine: "youtube" }),
    true,
  );
  assert.equal(
    isStrictClientTrackMatch(
      { id: "yt1", title: "Que Dirá?", artist: "Benny Junior", duration: 292, engine: "youtube" },
      { id: "audius:1", title: "Que Dirá? - Beny Jr Morad K y B", artist: "Hombremasfeliz", duration: 265, engine: "stream" },
    ),
    true,
  );
});

test("buildSessionArtworkImages skips blob URLs and includes HTTPS cover plus app icon fallback", () => {
  const ytImages = buildSessionArtworkImages(
    { id: "4NRXx6U8ABQ", title: "Blinding Lights", artist: "The Weeknd", duration: 200, engine: "youtube" },
    "https://msicav3.ossoss123w.workers.dev",
  );
  assert.equal(ytImages[0]?.src, "https://i.ytimg.com/vi/4NRXx6U8ABQ/hqdefault.jpg");
  assert.equal(ytImages.some((img) => img.src === "https://msicav3.ossoss123w.workers.dev/pwa-512x512.png?v=3"), true);

  const offlineWithBlob = buildSessionArtworkImages(
    {
      id: "4NRXx6U8ABQ",
      title: "Blinding Lights",
      artist: "The Weeknd",
      duration: 200,
      artworkUrl: "blob:https://localhost/abc-123",
    },
    "https://localhost",
  );
  assert.equal(offlineWithBlob.some((img) => img.src.startsWith("blob:")), false);
  assert.equal(offlineWithBlob[0]?.src, "https://i.ytimg.com/vi/4NRXx6U8ABQ/hqdefault.jpg");
});

test("detectPreferredAudioSource picks SoundCloud on mobile/Capacitor and YouTube on PC/laptop or fallback", () => {
  assert.equal(detectPreferredAudioSource({ hasCapacitorNative: true }), "soundcloud");
  assert.equal(
    detectPreferredAudioSource({
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
    }),
    "soundcloud",
  );
  assert.equal(
    detectPreferredAudioSource({
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/128.0.0.0 Mobile Safari/537.36",
    }),
    "soundcloud",
  );
  assert.equal(
    detectPreferredAudioSource({
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
      maxTouchPoints: 5,
    }),
    "soundcloud",
  );
  assert.equal(
    detectPreferredAudioSource({
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/128.0.0.0 Safari/537.36",
    }),
    "youtube",
  );
  assert.equal(
    detectPreferredAudioSource({
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/128.0.0.0 Safari/537.36",
      maxTouchPoints: 0,
    }),
    "youtube",
  );
  assert.equal(detectPreferredAudioSource({}), "youtube");
  assert.equal(normalizePreferredAudioSource("soundcloud"), "soundcloud");
  assert.equal(normalizePreferredAudioSource("anything"), "youtube");
  assert.equal(resolveRequestPreferSource("soundcloud", "Mozilla/5.0 (Windows NT 10.0)"), "soundcloud");
  assert.equal(resolveRequestPreferSource("youtube", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1)"), "youtube");
  assert.equal(resolveRequestPreferSource(undefined, "Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile"), "soundcloud");
  assert.equal(resolveRequestPreferSource(undefined, "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), "youtube");
  assert.equal(resolveRequestPreferSource(undefined, undefined), "youtube");
});



