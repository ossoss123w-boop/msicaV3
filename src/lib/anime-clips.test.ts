import assert from "node:assert/strict";
import test from "node:test";
import { ANIME_VIDEO_CLIPS, DEFAULT_ANIME_CLIP_ID, resolveAnimeVideoClip } from "./anime-clips.ts";

const EXPECTED_LABELS = [
  "Naruto · Kurama",
  "Berserk · Eclipse",
  "Black Clover · Yami",
  "Rock Lee · 8 Puertas",
  "Goku · Ultra Instinto",
  "Gojo · Púrpura",
  "Zoro · Asura",
  "Solo Leveling · Sombras",
];

test("defaults to naruto-kurama for Bombo stage", () => {
  const clip = resolveAnimeVideoClip(undefined);
  assert.equal(clip.id, DEFAULT_ANIME_CLIP_ID);
  assert.equal(clip.id, "naruto-kurama");
  assert.equal(clip.label, "Naruto · Kurama");
});

test("exposes all 8 lightweight anime Bombo stages", () => {
  assert.equal(ANIME_VIDEO_CLIPS.length, 8);
  assert.deepEqual(
    ANIME_VIDEO_CLIPS.map((c) => c.label),
    EXPECTED_LABELS,
  );
  assert.equal(resolveAnimeVideoClip("berserk").label, "Berserk · Eclipse");
  assert.equal(resolveAnimeVideoClip("yami-sukehiro").label, "Black Clover · Yami");
  assert.equal(resolveAnimeVideoClip("rock-lee").label, "Rock Lee · 8 Puertas");
  assert.equal(resolveAnimeVideoClip("goku-ultra-instinct").label, "Goku · Ultra Instinto");
});

test("falls back to default for unknown clip IDs", () => {
  assert.equal(resolveAnimeVideoClip("unknown-clip").id, DEFAULT_ANIME_CLIP_ID);
});
