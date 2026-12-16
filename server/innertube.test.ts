import assert from "node:assert/strict";
import test from "node:test";
import {
  applyCipherOps,
  buildInnerTubePlayerBody,
  extractPlayerScriptUrlFromText,
  extractSignatureTimestampFromText,
  extractVisitorDataFromText,
  getOrderedProfiles,
  INNERTUBE_AUDIO_PROFILES,
  isInnerTubeClientAvailable,
  markInnerTubeClientCooldown,
  parseSignatureOpsFromPlayerJs,
  pickBestAudioFormat,
  pickBestVideoFormat,
  resetInnerTubeStateForTests,
  resolveCipheredFormatUrl,
} from "./innertube.ts";

test("extractVisitorDataFromText extracts YouTube visitor tokens", () => {
  assert.equal(
    extractVisitorDataFromText(`{"VISITOR_DATA":"Cgt6Y3RUVk1qYWxrdyiH9e24Bg%3D%3D"}`),
    "Cgt6Y3RUVk1qYWxrdyiH9e24Bg==",
  );
  assert.equal(
    extractVisitorDataFromText(`{"visitorData":"Cgtrbmx1d2lzYXlpZCiI9e24Bg"}`),
    "Cgtrbmx1d2lzYXlpZCiI9e24Bg",
  );
  assert.equal(extractVisitorDataFromText("no visitor token here"), null);
});

test("extractSignatureTimestampFromText & extractPlayerScriptUrlFromText parse bootstrap fields", () => {
  const html = `{"STS":20261,"PLAYER_JS_URL":"/s/player/9a279502/player_ias.vflset/en_US/base.js"}`;
  assert.equal(extractSignatureTimestampFromText(html), 20261);
  assert.equal(
    extractPlayerScriptUrlFromText(html),
    "https://www.youtube.com/s/player/9a279502/player_ias.vflset/en_US/base.js",
  );
});

test("parseSignatureOpsFromPlayerJs and resolveCipheredFormatUrl decipher signatureCipher cleanly", () => {
  const fakeJs = `
    var Xz={aa:function(a){a.reverse()},bb:function(a,b){a.splice(0,b)},cc:function(a,b){var c=a[0];a[0]=a[b%a.length];a[b%a.length]=c}};
    decSig=function(a){a=a.split("");Xz.cc(a,2);Xz.aa(a,0);Xz.bb(a,1);return a.join("")};
    /* padding to pass length heuristic ${"x".repeat(520)} */
  `;
  const ops = parseSignatureOpsFromPlayerJs(fakeJs);
  assert.ok(ops && ops.length === 3);
  // "abcdef" -> swap(0,2)="cbadfe"? No: ["a","b","c","d","e","f"] -> swap(2) => ["c","b","a","d","e","f"] -> reverse => ["f","e","d","a","b","c"] -> splice(1) => "edabc"
  assert.equal(applyCipherOps("abcdef", ops!), "edabc");

  const resolved = resolveCipheredFormatUrl(
    {
      signatureCipher: "s=abcdef&sp=sig&url=https%3A%2F%2Fcdn.example%2Fvideoplayback%3Fitag%3D140",
    },
    ops,
  );
  assert.equal(resolved, "https://cdn.example/videoplayback?itag=140&sig=edabc");
});

test("client cooldown isolates scoped 403/UNPLAYABLE profiles without blocking healthy clients", () => {
  resetInnerTubeStateForTests();
  const baseNow = 1_700_000_000_000;
  markInnerTubeClientCooldown("VISIONOS_0_1", "global", 60_000, baseNow);
  assert.equal(isInnerTubeClientAvailable("VISIONOS_0_1", "vidA", baseNow + 1000), false);
  assert.equal(isInnerTubeClientAvailable("VISIONOS", "vidA", baseNow + 1000), true);

  const ordered = getOrderedProfiles(INNERTUBE_AUDIO_PROFILES, "vidA", baseNow + 1000);
  assert.equal(ordered[0]?.id, "VISIONOS");
  assert.ok(!ordered.some((p) => p.id === "VISIONOS_0_1"));

  // Scoped failure affects only that video ID
  markInnerTubeClientCooldown("VISIONOS", "vidA", 60_000, baseNow);
  assert.equal(isInnerTubeClientAvailable("VISIONOS", "vidA", baseNow + 1000), false);
  assert.equal(isInnerTubeClientAvailable("VISIONOS", "vidB", baseNow + 1000), true);
  assert.equal(isInnerTubeClientAvailable("VISIONOS_0_1", "vidA", baseNow + 65_000), true);
});

test("pickBestAudioFormat prefers AAC MP4 itag 140/141 over opus, and falls back to opus or muxed itag 18", () => {
  const mixed = [
    { itag: 251, url: "https://cdn.example/opus", mimeType: 'audio/webm; codecs="opus"', bitrate: 160000 },
    { itag: 139, url: "https://cdn.example/aac48", mimeType: 'audio/mp4; codecs="mp4a.40.5"', bitrate: 48000 },
    { itag: 140, url: "https://cdn.example/aac128", mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128000 },
  ];
  const best = pickBestAudioFormat(mixed, true);
  assert.equal(best?.url, "https://cdn.example/aac128");
  assert.equal(best?.mimeType, "audio/mp4");

  const opusOnly = [{ itag: 251, url: "https://cdn.example/opus", mimeType: 'audio/webm; codecs="opus"', bitrate: 160000 }];
  assert.equal(pickBestAudioFormat(opusOnly, true), null);
  assert.equal(pickBestAudioFormat(opusOnly, false)?.url, "https://cdn.example/opus");

  const progressiveItag18 = [{ itag: 18, url: "https://cdn.example/mp418", mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', bitrate: 500000 }];
  assert.equal(pickBestAudioFormat(progressiveItag18, false)?.url, "https://cdn.example/mp418");
});

test("pickBestVideoFormat favors 480p/720p H.264 mp4 over AV1", () => {
  const formats = [
    { itag: 398, url: "https://cdn.example/av1", mimeType: 'video/mp4; codecs="av01.0.05M.08"', height: 720 },
    { itag: 135, url: "https://cdn.example/avc480", mimeType: 'video/mp4; codecs="avc1.4d401f"', height: 480 },
    { itag: 137, url: "https://cdn.example/avc1080", mimeType: 'video/mp4; codecs="avc1.640028"', height: 1080 },
  ];
  const best = pickBestVideoFormat(formats);
  assert.equal(best?.itag, 135);
});

test("buildInnerTubePlayerBody places top-level thirdParty & playbackContext signatureTimestamp per innertubex", () => {
  const embeddedProfile = INNERTUBE_AUDIO_PROFILES.find((p) => p.id === "WEB_EMBEDDED_PLAYER")!;
  const body = buildInnerTubePlayerBody(embeddedProfile, "dQw4w9WgXcQ", "Cgt1234567890", 20261) as {
    context: { client: { visitorData?: string } };
    thirdParty?: { embedUrl?: string };
    playbackContext?: { contentPlaybackContext?: { signatureTimestamp?: number } };
    videoId: string;
  };
  assert.equal(body.videoId, "dQw4w9WgXcQ");
  assert.equal(body.context.client.visitorData, "Cgt1234567890");
  assert.equal(body.thirdParty?.embedUrl, "https://www.youtube.com/");
  assert.equal(body.playbackContext?.contentPlaybackContext?.signatureTimestamp, 20261);
});
