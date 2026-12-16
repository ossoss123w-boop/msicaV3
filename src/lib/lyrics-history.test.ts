import assert from "node:assert/strict";
import test from "node:test";
import {
  appendRecentTrackId,
  compactHistoryTrack,
  hydrateRecentsFromBackup,
  MAX_RECENT_HISTORY,
  readRecentsBackup,
  writeRecentsBackup,
} from "./history-storage.ts";
import { parseLrcTimestampLines } from "./lyrics-parser.ts";
import type { Track } from "./types.ts";

test("parseLrcTimestampLines applies [offset:] headers, strips enhanced word tags, and decodes entities", () => {
  const lrc = `[ar:Beny Jr]
[offset:+500]
[00:00.40] <00:00.40> Intro &amp; inicio
[00:10.50] Sigo &apos;en la calle&apos; <00:11.10> ahora`;
  const lines = parseLrcTimestampLines(lrc);
  assert.equal(lines.length, 2);
  // 400ms - 500ms clamped to 0ms
  assert.deepEqual(lines[0], { timeMs: 0, text: "Intro & inicio" });
  // 10500ms - 500ms = 10000ms
  assert.deepEqual(lines[1], { timeMs: 10000, text: "Sigo 'en la calle' ahora" });

  const delayed = parseLrcTimestampLines(`[offset:-750]\n[00:05.00] Verso retrasado`);
  assert.deepEqual(delayed[0], { timeMs: 5750, text: "Verso retrasado" });
});

test("appendRecentTrackId keeps latest 35 unique songs newest-first", () => {
  let recents: string[] = [];
  for (let i = 1; i <= 45; i += 1) {
    recents = appendRecentTrackId(recents, `trk-${i}`);
  }
  assert.equal(recents.length, MAX_RECENT_HISTORY);
  assert.equal(recents[0], "trk-45");
  assert.equal(recents[MAX_RECENT_HISTORY - 1], "trk-11");

  // Re-playing trk-12 moves it back to index 0 without duplicating
  recents = appendRecentTrackId(recents, "trk-12");
  assert.equal(recents.length, MAX_RECENT_HISTORY);
  assert.equal(recents[0], "trk-12");
  assert.equal(recents.filter((id) => id === "trk-12").length, 1);
});

test("recents backup round-trips tracks cleanly and strips oversized data/blob artwork URLs", () => {
  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
    removeItem: (k: string) => {
      mem.delete(k);
    },
  };

  const track: Track = {
    id: "sc:55",
    title: "Fotos",
    artist: "Beny Jr",
    duration: 173,
    engine: "stream",
    artworkUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
    streamUrl: "blob:https://example.com/audio",
  };

  const compacted = compactHistoryTrack(track);
  assert.equal(compacted.artworkUrl, undefined);
  assert.equal(compacted.streamUrl, undefined);

  writeRecentsBackup([track], mockStorage);
  const restored = readRecentsBackup(mockStorage);
  assert.equal(restored.length, 1);
  assert.equal(restored[0]?.id, "sc:55");
  assert.equal(restored[0]?.title, "Fotos");

  const hydrated = hydrateRecentsFromBackup([], {}, restored);
  assert.deepEqual(hydrated.recents, ["sc:55"]);
  assert.equal(hydrated.known["sc:55"]?.artist, "Beny Jr");

  writeRecentsBackup([], mockStorage);
  assert.deepEqual(readRecentsBackup(mockStorage), []);
});
