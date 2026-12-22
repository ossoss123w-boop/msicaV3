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

  it("prefers exact-duration LRCLIB over mismatched-duration Better Lyrics", () => {
    const mismatchedApple: LyricCandidateRecord = {
      source: "better_lyrics",
      candTitle: "Columbia",
      candArtist: "Quevedo",
      durationSec: 206,
      timingMode: "word",
      trustedMatch: true,
      synced: [
        { timeMs: 8000, text: "Line 1", words: [{ timeMs: 8000, text: "Line" }, { timeMs: 8300, text: "1" }] },
        { timeMs: 12000, text: "Line 2", words: [{ timeMs: 12000, text: "Line" }, { timeMs: 12300, text: "2" }] },
        { timeMs: 16000, text: "Line 3", words: [{ timeMs: 16000, text: "Line" }, { timeMs: 16300, text: "3" }] },
        { timeMs: 20000, text: "Line 4", words: [{ timeMs: 20000, text: "Line" }, { timeMs: 20300, text: "4" }] },
        { timeMs: 24000, text: "Line 5", words: [{ timeMs: 24000, text: "Line" }, { timeMs: 24300, text: "5" }] },
      ],
      plain: "Line 1",
    };

    const exactLrc: LyricCandidateRecord = {
      source: "lrclib",
      candTitle: "Columbia",
      candArtist: "Quevedo",
      durationSec: 186,
      timingMode: "line",
      synced: mismatchedApple.synced.map((l) => ({ timeMs: l.timeMs, text: l.text })),
      plain: "Line 1",
    };

    assert.ok(
      scoreLyricCandidateRecord(exactLrc, "Columbia", "Quevedo", 186) >
        scoreLyricCandidateRecord(mismatchedApple, "Columbia", "Quevedo", 186),
    );
  });

  it("penalizes corrupt rows whose timestamps overflow their own declared duration", () => {
    const fakeShort: LyricCandidateRecord = {
      source: "lrclib",
      candTitle: "Sigue",
      candArtist: "Beny Jr",
      durationSec: 198,
      timingMode: "line",
      synced: [
        { timeMs: 4000, text: "Voluptyk" },
        { timeMs: 50000, text: "Verso 1" },
        { timeMs: 100000, text: "Coro" },
        { timeMs: 150000, text: "Verso 2" },
        { timeMs: 202420, text: "Outro" },
      ],
      plain: "Voluptyk",
    };

    const honestRow: LyricCandidateRecord = {
      ...fakeShort,
      durationSec: 211,
    };

    assert.ok(
      scoreLyricCandidateRecord(honestRow, "Sigue", "Beny Jr", 192) >
        scoreLyricCandidateRecord(fakeShort, "Sigue", "Beny Jr", 192),
    );
  });
});
