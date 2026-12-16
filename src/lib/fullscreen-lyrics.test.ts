import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FULLSCREEN_FONTS,
  FULLSCREEN_PRESETS,
  computeActiveWordIndex,
  findKeywordEmoji,
  formatClockDisplay,
  resolveFullscreenFontStack,
  splitLineWords,
} from "./fullscreen-lyrics";

describe("fullscreen-lyrics helpers", () => {
  it("splits lyric lines cleanly into trimmed words", () => {
    assert.deepEqual(splitLineWords("  One   love,  two mouths  "), ["One", "love,", "two", "mouths"]);
    assert.deepEqual(splitLineWords("   "), []);
  });

  it("interpolates active word index monotonically across line duration", () => {
    const words = ["No", "shirt,", "no", "blouse"];
    assert.equal(computeActiveWordIndex(words, 1000, 1000, 3400), 0);
    const mid = computeActiveWordIndex(words, 2000, 1000, 3400);
    assert.ok(mid >= 1 && mid <= 2);
    assert.equal(computeActiveWordIndex(words, 3300, 1000, 3400), 3);
  });

  it("handles long instrumental gaps without stretching single-line word cadence forever", () => {
    const words = ["Yeah", "tonight"];
    assert.equal(computeActiveWordIndex(words, 6000, 1000, 35000), 1);
  });

  it("uses exact millisecond timedWords when provided instead of linear interpolation", () => {
    const timed = [
      { timeMs: 1000, text: "Hold" },
      { timeMs: 2800, text: "on" },
      { timeMs: 3100, text: "tight" },
    ];
    const words = timed.map((w) => w.text);
    assert.equal(computeActiveWordIndex(words, 2400, 1000, 4000, timed), 0);
    assert.equal(computeActiveWordIndex(words, 2850, 1000, 4000, timed), 1);
    assert.equal(computeActiveWordIndex(words, 3200, 1000, 4000, timed), 2);
  });

  it("matches Spanish and English keyword emojis stripping punctuation and accents", () => {
    assert.equal(findKeywordEmoji("Corazón,"), "❤️");
    assert.equal(findKeywordEmoji("She"), "💃");
    assert.equal(findKeywordEmoji("blouse."), "👚");
    assert.equal(findKeywordEmoji("lluvia!"), "🌧️");
    assert.equal(findKeywordEmoji("diamante"), "💎");
    assert.equal(findKeywordEmoji("lambo"), "🏎️");
    assert.equal(findKeywordEmoji("randomword"), null);
  });

  it("resolves fullscreen fonts and presets safely", () => {
    assert.ok(FULLSCREEN_PRESETS.length >= 7);
    assert.ok(FULLSCREEN_FONTS.length >= 14);
    assert.match(resolveFullscreenFontStack("serif"), /serif/i);
    assert.match(resolveFullscreenFontStack("rounded"), /Google Sans Flex/i);
    assert.match(resolveFullscreenFontStack("bricolage"), /Bricolage Grotesque/i);
    assert.match(resolveFullscreenFontStack("caveat"), /Caveat/i);
  });

  it("formats clock time and Spanish date label", () => {
    const sample = new Date(2026, 11, 11, 9, 4, 0);
    const formatted = formatClockDisplay(sample);
    assert.equal(formatted.time, "09:04");
    assert.match(formatted.dateLabel, /11 dic/);
  });
});
