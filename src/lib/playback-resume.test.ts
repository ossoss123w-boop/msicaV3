import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPlaybackSnapshot,
  MAX_SAVED_QUEUE,
  parsePlaybackSnapshot,
  resolveResumeSeekSeconds,
} from "./playback-resume";
import type { Track } from "./types";

function makeTrack(n: number): Track {
  return {
    id: `sc:track-${n}`,
    title: `Junior H - Track ${n}`,
    artist: "Junior H",
    duration: 215,
    artworkUrl: `https://example.com/${n}.jpg`,
  };
}

test("buildPlaybackSnapshot preserves track, queue, and exact second", () => {
  const queue = [makeTrack(1), makeTrack(2), makeTrack(3)];
  const snap = buildPlaybackSnapshot({
    queue,
    index: 1,
    progress: 102.44,
    duration: 215,
    repeat: "all",
    shuffle: true,
    now: 1700000000000,
  });
  assert.ok(snap);
  assert.equal(snap.index, 1);
  assert.equal(snap.queue[1]?.title, "Junior H - Track 2");
  assert.equal(snap.progress, 102.4);
  assert.equal(snap.duration, 215);
  assert.equal(snap.repeat, "all");
  assert.equal(snap.shuffle, true);
});

test("buildPlaybackSnapshot slices long queues around current index", () => {
  const queue = Array.from({ length: 85 }, (_, i) => makeTrack(i));
  const snap = buildPlaybackSnapshot({
    queue,
    index: 60,
    progress: 48.2,
    duration: 215,
    repeat: "off",
    shuffle: false,
  });
  assert.ok(snap);
  assert.equal(snap.queue.length, MAX_SAVED_QUEUE);
  assert.equal(snap.queue[snap.index]?.id, "sc:track-60");
});

test("parsePlaybackSnapshot rejects malformed data and clamps out-of-range progress", () => {
  assert.equal(parsePlaybackSnapshot(null), null);
  assert.equal(parsePlaybackSnapshot("not-json"), null);
  assert.equal(parsePlaybackSnapshot(JSON.stringify({ version: 1, queue: [] })), null);

  const validJson = JSON.stringify({
    version: 1,
    queue: [makeTrack(7), { bad: true }],
    index: 5,
    progress: 999,
    duration: 200,
    repeat: "one",
    shuffle: false,
  });
  const parsed = parsePlaybackSnapshot(validJson);
  assert.ok(parsed);
  assert.equal(parsed.queue.length, 1);
  assert.equal(parsed.index, 0);
  assert.equal(parsed.progress, 199);
  assert.equal(parsed.repeat, "one");
});

test("resolveResumeSeekSeconds returns saved second when meaningful and 0 near start", () => {
  assert.equal(resolveResumeSeekSeconds(0.2, 200), 0);
  assert.equal(resolveResumeSeekSeconds(102.5, 200), 102.5);
  assert.equal(resolveResumeSeekSeconds(145, 0), 145);
});
