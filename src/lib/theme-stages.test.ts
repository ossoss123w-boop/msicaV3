import assert from "node:assert/strict";
import test from "node:test";
import {
  COLORSTYLE_FONTS,
  COLORSTYLE_PRESETS,
  MUSIC_SOURCE_OPTIONS,
  resolveColorstyleFontStack,
  resolveMusicSourceOption,
} from "./theme-stages";

test("exposes all 7 exact Video 3 music source options", () => {
  assert.deepEqual(
    MUSIC_SOURCE_OPTIONS.map((o) => o.label),
    [
      "Apple Music",
      "Spotify",
      "Spotify Web Player",
      "YouTube Music",
      "SoundCloud",
      "Amazon Music",
      "Automatic",
    ],
  );
  assert.equal(resolveMusicSourceOption("soundcloud").label, "SoundCloud");
  assert.equal(resolveMusicSourceOption("unknown").id, "automatic");
});

test("exposes all 9 Colorstyle styles and 7 Video 4 fonts", () => {
  assert.deepEqual(
    COLORSTYLE_PRESETS.map((p) => p.label),
    [
      "Ink",
      "Vintage",
      "Visual",
      "Always Visual",
      "Colorstyle",
      "Colorstyle Visual",
      "Branches",
      "Neon",
      "Constellation",
    ],
  );
  assert.deepEqual(
    COLORSTYLE_FONTS.map((f) => f.label),
    [
      "SF Pro",
      "SF Rounded",
      "New York",
      "Helvetica Neue",
      "Avenir Next",
      "Futura",
      "Didot",
    ],
  );
  assert.ok(resolveColorstyleFontStack("didot").includes("Didot"));
  assert.ok(resolveColorstyleFontStack(undefined).includes("SF Pro"));
});
