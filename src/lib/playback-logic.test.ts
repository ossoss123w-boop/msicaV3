import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMediaPositionState,
  buildSilentWavBytes,
  clampSeekPosition,
  computeNextIndex,
  computePrevAction,
  formatTime,
  isNativeAudioTrack,
  shouldIgnoreBackgroundPause,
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
});

