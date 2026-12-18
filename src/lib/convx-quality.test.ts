import test from "node:test";
import assert from "node:assert/strict";
import { resolveTrackAudioQuality } from "./convx-quality.ts";

test("resolveTrackAudioQuality handles local, soundcloud, audius, and youtube tracks", () => {
  const local = resolveTrackAudioQuality(
    { id: "local:1", title: "Demo", artist: "Artist", duration: 180, engine: "local" },
    false,
  );
  assert.equal(local.badge, "Lossless");

  const sc = resolveTrackAudioQuality(
    { id: "sc:123", title: "SC", artist: "Artist", duration: 180, engine: "stream" },
    true,
  );
  assert.equal(sc.badge, "Opus");

  const audius = resolveTrackAudioQuality(
    { id: "audius:99", title: "AU", artist: "Artist", duration: 180, engine: "stream" },
    true,
  );
  assert.equal(audius.badge, "MP3 HD");

  const ytHq = resolveTrackAudioQuality(
    { id: "dQw4w9WgXcQ", title: "YT", artist: "Artist", duration: 180, engine: "youtube" },
    true,
  );
  assert.equal(ytHq.badge, "Hi-Res");

  const ytStd = resolveTrackAudioQuality(
    { id: "dQw4w9WgXcQ", title: "YT", artist: "Artist", duration: 180, engine: "youtube" },
    false,
  );
  assert.equal(ytStd.badge, "Opus");
});
