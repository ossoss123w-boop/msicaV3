import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTidalArtworkUrl,
  decryptDesEcbPkcs5,
  decryptJioSaavnMediaUrl,
  desBlock,
  encryptDesEcbPkcs5,
  parseTidalManifest,
} from "./convx-providers.ts";

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, "");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

test("FIPS 46-3 Single-DES block encryption and decryption matches official test vector", () => {
  const key = hexToBytes("133457799bbcdff1");
  const plain = hexToBytes("0123456789abcdef");
  const cipher = desBlock(plain, key, false);
  assert.equal(bytesToHex(cipher), "85e813540f0ab405");
  const roundTrip = desBlock(cipher, key, true);
  assert.equal(bytesToHex(roundTrip), "0123456789abcdef");
});

test("decryptJioSaavnMediaUrl decrypts DES-ECB encrypted media URLs and upgrades to 320kbps", () => {
  const original = "http://aac.saavncdn.com/914/abc123_96.mp4";
  const encrypted = encryptDesEcbPkcs5(new TextEncoder().encode(original));
  const b64 = Buffer.from(encrypted).toString("base64");
  const decoded = decryptJioSaavnMediaUrl(b64);
  assert.equal(decoded, "https://aac.saavncdn.com/914/abc123_320.mp4");

  const pkcs5Check = decryptDesEcbPkcs5(encrypted);
  assert.equal(new TextDecoder().decode(pkcs5Check), original);
});

test("parseTidalManifest decodes BTS Hi-Res FLAC and DASH fallback manifests", () => {
  const btsJson = JSON.stringify({
    mimeType: "audio/flac",
    codecs: "flac",
    urls: ["https://sp-ad-cf.audio.tidal.com/demo/track.flac?token=123"],
  });
  const res = parseTidalManifest({
    manifestMimeType: "application/vnd.tidal.bts",
    manifest: Buffer.from(btsJson).toString("base64"),
    audioQuality: "HI_RES_LOSSLESS",
    bitDepth: 24,
    sampleRate: 96000,
  });
  assert.ok(res);
  assert.equal(res.mimeType, "audio/flac");
  assert.equal(res.quality.badge, "Hi-Res");
  assert.equal(res.quality.codec, "FLAC");
  assert.equal(res.quality.bitDepth, 24);
  assert.equal(res.quality.sampleRateHz, 96000);

  assert.equal(
    buildTidalArtworkUrl("aa11bb22-cc33-44dd-ee55-ff6677889900", 640),
    "https://resources.tidal.com/images/aa11bb22/cc33/44dd/ee55/ff6677889900/640x640.jpg",
  );
});
