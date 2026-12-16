import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseAppleMusicTtml, parseLrcTimestampLines, parseTimeExprMs } from "./lyrics-parser";

describe("lyrics-parser", () => {
  it("parses TTML time expressions in seconds, mm:ss.xxx, hh:mm:ss.xxx, and ms", () => {
    assert.equal(parseTimeExprMs("27.395"), 27395);
    assert.equal(parseTimeExprMs("27.395s"), 27395);
    assert.equal(parseTimeExprMs("3:21.570"), 201570);
    assert.equal(parseTimeExprMs("01:02:03.500"), 3723500);
    assert.equal(parseTimeExprMs("850ms"), 850);
    assert.equal(parseTimeExprMs("invalid"), null);
  });

  it("parses Apple Music TTML word timings, syllables, and Spanish translations", () => {
    const ttml = `<?xml version="1.0" encoding="utf-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" itunes:timing="Word">
  <head>
    <metadata>
      <iTunesMetadata xmlns="http://music.apple.com/lyric-ttml-internal" leadingSilence="0">
        <translations>
          <translation xml:lang="es">
            <text for="L1">He estado intentando llamar</text>
            <text for="L2">He estado solo demasiado tiempo</text>
          </translation>
        </translations>
      </iTunesMetadata>
    </metadata>
  </head>
  <body dur="3:21.570">
    <div>
      <p begin="27.395" end="28.960" itunes:key="L1">
        <span begin="27.395" end="27.549">I</span> <span begin="27.549" end="27.740">been</span> <span begin="27.740" end="28.077">try</span><span begin="28.077" end="28.200">na</span> <span begin="28.200" end="28.960">call</span>
      </p>
      <p begin="30.189" end="32.529" itunes:key="L2">
        <span begin="30.189" end="30.396">I&apos;ve</span> <span begin="30.396" end="30.642">been</span> <span begin="30.642" end="30.799">on</span> <span begin="30.799" end="30.984">my</span> <span begin="30.984" end="31.245">own</span>
      </p>
    </div>
  </body>
</tt>`;

    const parsed = parseAppleMusicTtml(ttml);
    assert.equal(parsed.timingMode, "word");
    assert.equal(parsed.durationSec, 202);
    assert.equal(parsed.lines.length, 2);

    const line1 = parsed.lines[0]!;
    assert.equal(line1.timeMs, 27395);
    assert.equal(line1.endTimeMs, 28960);
    assert.equal(line1.text, "I been tryna call");
    assert.equal(line1.translation, "He estado intentando llamar");
    assert.equal(line1.words?.length, 4);
    // Joined syllables ("try" + "na" without whitespace) keep earliest start and latest end
    assert.deepEqual(line1.words?.[2], { timeMs: 27740, endTimeMs: 28200, text: "tryna" });

    const line2 = parsed.lines[1]!;
    assert.equal(line2.words?.[0]?.text, "I've");
    assert.equal(line2.translation, "He estado solo demasiado tiempo");
  });

  it("parses enhanced LRC word tags and preserves standard LRC offsets", () => {
    const lrc = `[offset:200]
[00:10.00]<00:10.00>Hola <00:10.45>mundo <00:10.90>cruel
[00:14.00]Sin palabras individuales`;

    const lines = parseLrcTimestampLines(lrc);
    assert.equal(lines.length, 2);
    assert.equal(lines[0]?.timeMs, 9800);
    assert.equal(lines[0]?.text, "Hola mundo cruel");
    assert.equal(lines[0]?.words?.length, 3);
    assert.equal(lines[0]?.words?.[1]?.timeMs, 10250);
    assert.equal(lines[0]?.words?.[1]?.text, "mundo");
    assert.equal(lines[1]?.words, undefined);
    assert.equal(lines[1]?.timeMs, 13800);
  });
});
