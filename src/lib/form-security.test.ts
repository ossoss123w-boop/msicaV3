import assert from "node:assert/strict";
import test from "node:test";
import {
  createCooldownGuard,
  isHoneypotFilled,
  validateBgImageUrl,
  validateCommentInput,
  validateJamCode,
  validatePlaylistName,
  validateSearchInput,
  validateSpotifyUrlInput,
  validateTransferInput,
} from "./form-security.ts";

test("form validation catches malformed inputs and strips unsafe values cleanly", () => {
  assert.equal(validateSearchInput("a").ok, false);
  assert.equal(validateSearchInput("Junior H").ok, true);
  assert.equal(validateSearchInput("https://a.com https://b.com").ok, false);

  assert.equal(validatePlaylistName("   ").ok, false);
  assert.equal(validatePlaylistName("Temazos 2026").ok, true);

  assert.equal(validateSpotifyUrlInput("https://evil.example/playlist/123").ok, false);
  assert.equal(validateSpotifyUrlInput("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M").ok, true);

  assert.equal(validateTransferInput("javascript:alert(1)").ok, false);
  assert.equal(validateTransferInput("Quevedo - Columbia").ok, true);

  assert.equal(validateBgImageUrl("ftp://host/a.jpg").ok, false);
  assert.equal(validateBgImageUrl("https://images.example.com/bg.jpg").ok, true);

  assert.equal(validateJamCode("ab").ok, false);
  assert.deepEqual(validateJamCode(" x4k-9p2 ").value, "X4K9P2");

  assert.equal(validateCommentInput("https://a.com https://b.com https://c.com").ok, false);
  assert.equal(validateCommentInput("Buen temazo").ok, true);
});

test("honeypot detection and cooldown throttling reject automated bursts", () => {
  assert.equal(isHoneypotFilled(""), false);
  assert.equal(isHoneypotFilled("https://spam-bot.invalid"), true);

  const guard = createCooldownGuard(1000);
  assert.equal(guard.canProceed(1000).allowed, true);
  assert.equal(guard.canProceed(1400).allowed, false);
  assert.equal(guard.canProceed(2100).allowed, true);
});
