import test from "node:test";
import assert from "node:assert/strict";
import {
  collectOfflineTrackIds,
  concatArrayBuffers,
  decodeStoredBlobPayload,
  encodeStoredBlobPayload,
  inferAudioMimeType,
  parseHlsManifest,
} from "./offline-parsers.ts";

test("parseHlsManifest extracts init map and resolved media segments", () => {
  const manifest = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:10
#EXT-X-MAP:URI="init.mp4?token=abc"
#EXTINF:9.98,
seg-000.m4s?token=abc
#EXTINF:9.98,
https://cdn.example.com/audio/seg-001.m4s
#EXT-X-ENDLIST`;

  const parsed = parseHlsManifest(manifest, "https://media.example.com/tracks/1/playlist.m3u8");
  assert.equal(parsed.kind, "media");
  if (parsed.kind === "media") {
    assert.equal(parsed.initUrl, "https://media.example.com/tracks/1/init.mp4?token=abc");
    assert.deepEqual(parsed.segmentUrls, [
      "https://media.example.com/tracks/1/seg-000.m4s?token=abc",
      "https://cdn.example.com/audio/seg-001.m4s",
    ]);
    assert.equal(parsed.mimeType, "audio/mp4");
  }
});

test("parseHlsManifest selects highest bandwidth variant on master playlist", () => {
  const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=64000
low.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=192000
high/index.m3u8`;

  const parsed = parseHlsManifest(master, "https://cdn.example.com/stream/master.m3u8");
  assert.equal(parsed.kind, "master");
  if (parsed.kind === "master") {
    assert.equal(parsed.variantUrl, "https://cdn.example.com/stream/high/index.m3u8");
  }
});

test("parseHlsManifest rejects encrypted streams", () => {
  const encrypted = `#EXTM3U
#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.com/key"
#EXTINF:10,
seg-0.ts`;
  assert.throws(
    () => parseHlsManifest(encrypted, "https://cdn.example.com/stream.m3u8"),
    /cifrada/,
  );
});

test("concatArrayBuffers merges chunks in exact order", () => {
  const a = new Uint8Array([1, 2]).buffer;
  const b = new Uint8Array([3, 4, 5]).buffer;
  const out = concatArrayBuffers([a, b]);
  assert.deepEqual(Array.from(out), [1, 2, 3, 4, 5]);
});

test("inferAudioMimeType handles mp3, ogg, and m4s fallbacks", () => {
  assert.equal(inferAudioMimeType(null, ["https://x.test/song.mp3"]), "audio/mpeg");
  assert.equal(inferAudioMimeType(null, ["https://x.test/song.ogg"]), "audio/ogg");
  assert.equal(inferAudioMimeType(null, ["https://x.test/unknown"], "audio/mp4; codecs=mp4a.40.2"), "audio/mp4");
});

test("collectOfflineTrackIds deduplicates downloaded and local IDs cleanly", () => {
  assert.deepEqual(
    collectOfflineTrackIds(["track-1", "track-2"], ["local:a", "track-1", "local:b"]),
    ["track-1", "track-2", "local:a", "local:b"],
  );
});

test("encodeStoredBlobPayload and decodeStoredBlobPayload preserve bytes and mime type cleanly", async () => {
  const src = new Blob([new Uint8Array([10, 20, 30, 40])], { type: "audio/mpeg" });
  const encoded = await encodeStoredBlobPayload(src);
  assert.equal(encoded.type, "audio/mpeg");
  assert.equal(encoded.data.byteLength, 4);

  const decoded = decodeStoredBlobPayload(encoded);
  assert.ok(decoded);
  assert.equal(decoded.type, "audio/mpeg");
  assert.deepEqual(Array.from(new Uint8Array(await decoded.arrayBuffer())), [10, 20, 30, 40]);

  const legacyDecoded = decodeStoredBlobPayload(new Blob([new Uint8Array([7, 8])]), "audio/mp4");
  assert.ok(legacyDecoded);
  assert.equal(legacyDecoded.type, "audio/mp4");
});

