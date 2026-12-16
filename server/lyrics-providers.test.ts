import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scoreLyricCandidateRecord, type LyricCandidateRecord } from "./lyrics-providers.ts";

describe("lyrics-providers scoring", () => {
  it("prefers Apple Music word-timed TTML over plain line LRCLIB when durations match", () => {
    const appleWord: LyricCandidateRecord = {
      source: "better_lyrics",
      candTitle: "LA PLAYA",
      candArtist: "Myke Towers",
      durationSec: 178,
      timingMode: "word",
      trustedMatch: true,
      synced: [
        { timeMs: 14000, text: "Usa bikini", words: [{ timeMs: 14000, text: "Usa" }, { timeMs: 14300, text: "bikini" }] },
        { timeMs: 16000, text: "Le doy sin bini", words: [{ timeMs: 16000, text: "Le" }, { timeMs: 16400, text: "doy" }] },
        { timeMs: 18000, text: "Y es que te quiero", words: [{ timeMs: 18000, text: "Y" }, { timeMs: 18200, text: "es" }] },
        { timeMs: 20000, text: "En la playa", words: [{ timeMs: 20000, text: "En" }, { timeMs: 20300, text: "la" }] },
        { timeMs: 22000, text: "Baby believe me", words: [{ timeMs: 22000, text: "Baby" }, { timeMs: 22500, text: "believe" }] },
      ],
      plain: "Usa bikini",
    };

    const lrclibLine: LyricCandidateRecord = {
      source: "lrclib",
      candTitle: "LA PLAYA",
      candArtist: "Myke Towers",
      durationSec: 178,
      timingMode: "line",
      synced: appleWord.synced.map((l) => ({ timeMs: l.timeMs, text: l.text })),
      plain: "Usa bikini",
    };

    assert.ok(
      scoreLyricCandidateRecord(appleWord, "LA PLAYA", "Myke Towers", 178) >
        scoreLyricCandidateRecord(lrclibLine, "LA PLAYA", "Myke Towers", 178),
    );
  });

  it("rejects mismatched 208s MV lyrics when studio 178s audio is playing", () => {
    const mvLyrics: LyricCandidateRecord = {
      source: "lrclib",
      candTitle: "LA PLAYA",
      candArtist: "Myke Towers",
      durationSec: 208,
      timingMode: "line",
      synced: [
        { timeMs: 13000, text: "Line 1" },
        { timeMs: 16000, text: "Line 2" },
        { timeMs: 19000, text: "Line 3" },
        { timeMs: 22000, text: "Line 4" },
        { timeMs: 25000, text: "Line 5" },
      ],
      plain: "Line 1",
    };

    const studioLyrics: LyricCandidateRecord = {
      ...mvLyrics,
      durationSec: 178,
    };

    assert.ok(scoreLyricCandidateRecord(mvLyrics, "LA PLAYA", "Myke Towers", 178) < 0);
    assert.ok(scoreLyricCandidateRecord(studioLyrics, "LA PLAYA", "Myke Towers", 178) > 300);
  });

  it("supports NetEase fallback and honors explicit user provider priority", () => {
    const netease: LyricCandidateRecord = {
      source: "netease",
      candTitle: "Blinding Lights",
      candArtist: "The Weeknd",
      durationSec: 200,
      timingMode: "line",
      synced: [
        { timeMs: 10000, text: "Yeah" },
        { timeMs: 14000, text: "I've been tryna call" },
        { timeMs: 18000, text: "I've been on my own" },
        { timeMs: 22000, text: "For long enough" },
        { timeMs: 26000, text: "Maybe you can show me" },
      ],
      plain: "Yeah",
    };

    const lrclib: LyricCandidateRecord = {
      ...netease,
      source: "lrclib",
    };

    assert.ok(
      scoreLyricCandidateRecord(netease, "Blinding Lights", "The Weeknd", 200, ["netease", "lrclib"]) >
        scoreLyricCandidateRecord(lrclib, "Blinding Lights", "The Weeknd", 200, ["netease", "lrclib"]),
    );
  });
});
