import assert from "node:assert/strict";
import test from "node:test";
import { YTM_THEMES, getThemePreset } from "./ytm-themes";

test("exposes strictly the 4 video-matched complete themes", () => {
  assert.equal(YTM_THEMES.length, 4);
  assert.deepEqual(
    YTM_THEMES.map((t) => t.id),
    ["dune-amber", "anime-crimson", "glass-dock", "colorstyle-visual"],
  );
});

test("falls back cleanly when a removed legacy theme id is passed", () => {
  assert.equal(getThemePreset("iphone-glass").id, "dune-amber");
  assert.equal(getThemePreset("classic").id, "dune-amber");
  assert.equal(getThemePreset(undefined).id, "dune-amber");
  assert.equal(getThemePreset("glass-dock").id, "glass-dock");
  assert.equal(getThemePreset("colorstyle-visual").id, "colorstyle-visual");
});
