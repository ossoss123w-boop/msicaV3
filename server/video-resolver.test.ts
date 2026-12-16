import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildBroadVideoFallbackQuery,
  buildOfficialVideoQueries,
  pickBestOfficialMusicVideo,
  scoreOfficialMusicVideoCandidate,
  type RawYouTubeVideoCandidate,
} from "./video-resolver.ts";

describe("official music video resolver", () => {
  it("picks official music video over lyric video and static topic audio", () => {
    const target = {
      title: "LA PLAYA",
      artist: "Myke Towers",
      durationSec: 207,
    };

    const lyricFanUpload: RawYouTubeVideoCandidate = {
      videoId: "lyric123456",
      rawTitle: "Myke Towers - La Playa (Letra / Lyrics)",
      channel: "Reggaeton Lyrics TV",
      durationSec: 207,
      isOfficialArtistChannel: false,
      isVerifiedChannel: false,
    };

    const topicAudio: RawYouTubeVideoCandidate = {
      videoId: "topic123456",
      rawTitle: "LA PLAYA",
      channel: "Myke Towers - Topic",
      durationSec: 207,
      isOfficialArtistChannel: false,
      isVerifiedChannel: false,
    };

    const officialVideo: RawYouTubeVideoCandidate = {
      videoId: "mvOfficial1",
      rawTitle: "Myke Towers - LA PLAYA (Video Oficial)",
      channel: "Myke Towers",
      durationSec: 221,
      isOfficialArtistChannel: true,
      isVerifiedChannel: true,
    };

    const best = pickBestOfficialMusicVideo(target, [lyricFanUpload, topicAudio, officialVideo]);
    assert.equal(best?.videoId, "mvOfficial1");
    assert.ok(
      scoreOfficialMusicVideoCandidate(target, officialVideo) >
        scoreOfficialMusicVideoCandidate(target, lyricFanUpload) + 400,
    );
  });

  it("rejects sped up / live / cover uploads in favor of VEVO official video", () => {
    const target = {
      title: "Lucid Dreams",
      artist: "Juice WRLD",
      durationSec: 239,
    };

    const spedUp: RawYouTubeVideoCandidate = {
      videoId: "spedUp12345",
      rawTitle: "Juice WRLD - Lucid Dreams (Sped Up + Lyrics)",
      channel: "Nightcore Vibes",
      durationSec: 195,
    };

    const liveConcert: RawYouTubeVideoCandidate = {
      videoId: "liveCon1234",
      rawTitle: "Juice WRLD - Lucid Dreams (Live at Rolling Loud)",
      channel: "Concert Clips",
      durationSec: 250,
    };

    const officialMv: RawYouTubeVideoCandidate = {
      videoId: "vevoMv12345",
      rawTitle: "Juice WRLD - Lucid Dreams (Official Music Video)",
      channel: "JuiceWRLDVEVO",
      durationSec: 244,
      isVerifiedChannel: true,
    };

    const best = pickBestOfficialMusicVideo(target, [spedUp, liveConcert, officialMv]);
    assert.equal(best?.videoId, "vevoMv12345");
  });

  it("returns null when only unrelated or lyric-only matches exist", () => {
    const target = {
      title: "Blinding Lights",
      artist: "The Weeknd",
      durationSec: 200,
    };

    const unrelated: RawYouTubeVideoCandidate = {
      videoId: "wrong123456",
      rawTitle: "Drake - God's Plan (Official Music Video)",
      channel: "DrakeVEVO",
      durationSec: 356,
    };

    const lyricOnly: RawYouTubeVideoCandidate = {
      videoId: "lyric999999",
      rawTitle: "The Weeknd - Blinding Lights (Lyrics)",
      channel: "7clouds",
      durationSec: 201,
    };

    assert.equal(pickBestOfficialMusicVideo(target, [unrelated, lyricOnly]), null);
  });

  it("rejects a different song by the same artist that only shares a Spanish stopword like 'La'", () => {
    const target = {
      title: "LA PLAYA",
      artist: "Myke Towers",
      durationSec: 207,
    };

    const differentSongBySameArtist: RawYouTubeVideoCandidate = {
      videoId: "curiosidad1",
      rawTitle: "Myke Towers - La Curiosidad (Video Oficial)",
      channel: "Myke Towers",
      durationSec: 218,
      isOfficialArtistChannel: true,
      isVerifiedChannel: true,
    };

    assert.equal(pickBestOfficialMusicVideo(target, [differentSongBySameArtist]), null);
  });

  it("prefers exact song title over extra-word variants by the same artist", () => {
    const target = {
      title: "Fotos",
      artist: "Beny Jr",
      durationSec: 177,
    };

    const wrongExtraWords: RawYouTubeVideoCandidate = {
      videoId: "extraWords1",
      rawTitle: "Beny Jr - Fotos y Recuerdos (Video Oficial)",
      channel: "Beny Jr",
      durationSec: 185,
      isOfficialArtistChannel: true,
    };

    const exactSong: RawYouTubeVideoCandidate = {
      videoId: "exactFotos1",
      rawTitle: "Beny Jr - Fotos (Video Oficial)",
      channel: "Beny Jr",
      durationSec: 181,
      isOfficialArtistChannel: true,
    };

    assert.equal(pickBestOfficialMusicVideo(target, [wrongExtraWords, exactSong])?.videoId, "exactFotos1");
  });

  it("builds official music video queries without duplicating feat clutter", () => {
    const queries = buildOfficialVideoQueries("HIGHEST IN THE ROOM (REMIX) (feat. ROSALÍA)", "Travis Scott, ROSALÍA");
    assert.equal(queries.length, 2);
    assert.ok(queries[0]?.toLowerCase().includes("official music video"));
    assert.ok(queries[0]?.toLowerCase().includes("travis scott"));
  });

  it("builds broad fallback query cleanly without remix/lyric noise", () => {
    const q = buildBroadVideoFallbackQuery("La Playa (Official Audio)", "Myke Towers ft. Bad Bunny");
    assert.ok(q);
    assert.ok(q.toLowerCase().includes("myke towers"));
    assert.ok(q.toLowerCase().includes("la playa"));
    assert.ok(!q.toLowerCase().includes("official audio"));
  });
});
