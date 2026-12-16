import test from "node:test";
import assert from "node:assert/strict";
import { PLAYLISTS, searchCatalog, TRACKS, tracksFrom } from "./catalog.ts";

test("catalog has non-empty tracks and valid playlist references", () => {
  assert.ok(TRACKS.length > 20);
  for (const pl of PLAYLISTS) {
    const resolved = tracksFrom(pl.trackIds);
    assert.ok(resolved.length > 0, `Playlist ${pl.id} should resolve tracks`);
  }
});

test("searchCatalog matches diacritic-insensitively", () => {
  const rosalia = searchCatalog("rosalia");
  assert.ok(rosalia.some((t) => t.artist.includes("ROSALÍA")));

  const shortQuery = searchCatalog("a");
  assert.equal(shortQuery.length, 0);
});
