import test from "node:test";
import assert from "node:assert/strict";
import {
  detectTransferInput,
  foldText,
  hasExactTimingMatch,
  isStrictTrackMatch,
  isUnwantedVariant,
  parseAppleMusicHtml,
  parseDurationText,
  parseLrcTimestampLines,
  parseM3uOrTextTracklist,
  parseSpotifyEmbed,
  parseSpotifyPathfinderPage,
  parseSpotifyUrl,
  parseYouTubeHtmlSearch,
  parseYouTubeMusicSearch,
  parseYouTubePlaylistHtml,
  pickBestMatch,
  rankSearchResults,
  stripFeatTag,
  upgradeYtMusicThumb,
} from "./music-parsers";

test("parseDurationText parses mm:ss and hh:mm:ss cleanly", () => {
  assert.equal(parseDurationText("4:04"), 244);
  assert.equal(parseDurationText("0:45"), 45);
  assert.equal(parseDurationText("1:02:03"), 3723);
  assert.equal(parseDurationText("EN DIRECTO"), 0);
});

test("upgradeYtMusicThumb upgrades googleusercontent thumbnail sizes", () => {
  const url = "https://yt3.googleusercontent.com/abc=w120-h120-l90-rj";
  assert.equal(upgradeYtMusicThumb(url), "https://yt3.googleusercontent.com/abc=w544-h544-l90-rj");
  assert.equal(upgradeYtMusicThumb(undefined), undefined);
});

test("parseYouTubeMusicSearch extracts songs with title, artist, duration, and artwork", () => {
  const payload = {
    contents: {
      tabbedSearchResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicShelfRenderer: {
                        contents: [
                          {
                            musicResponsiveListItemRenderer: {
                              playlistItemData: { videoId: "juRFjpB5Ppg" },
                              flexColumns: [
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: { runs: [{ text: "Tití Me Preguntó" }] },
                                  },
                                },
                                {
                                  musicResponsiveListItemFlexColumnRenderer: {
                                    text: {
                                      runs: [
                                        { text: "Canción" },
                                        { text: " • " },
                                        { text: "Bad Bunny" },
                                        { text: " • " },
                                        { text: "Un Verano Sin Ti" },
                                        { text: " • " },
                                        { text: "4:04" },
                                      ],
                                    },
                                  },
                                },
                              ],
                              thumbnail: {
                                musicThumbnailRenderer: {
                                  thumbnail: {
                                    thumbnails: [{ url: "https://yt3.googleusercontent.com/xyz=w120-h120-l90-rj" }],
                                  },
                                },
                              },
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };

  const tracks = parseYouTubeMusicSearch(payload);
  assert.equal(tracks.length, 1);
  assert.deepEqual(tracks[0], {
    id: "juRFjpB5Ppg",
    title: "Tití Me Preguntó",
    artist: "Bad Bunny",
    duration: 244,
    engine: "youtube",
    artworkUrl: "https://yt3.googleusercontent.com/xyz=w544-h544-l90-rj",
  });
});

test("parseYouTubeHtmlSearch parses ytInitialData and skips live streams", () => {
  const ytInitialData = {
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    {
                      videoRenderer: {
                        videoId: "4NRXx6U8ABQ",
                        title: { runs: [{ text: "The Weeknd - Blinding Lights (Official Video)" }] },
                        ownerText: { runs: [{ text: "The Weeknd" }] },
                        lengthText: { simpleText: "3:20" },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: "LIVE1234567",
                        title: { runs: [{ text: "Lofi Radio 24/7" }] },
                        ownerText: { runs: [{ text: "Lofi Girl" }] },
                        badges: [{ metadataBadgeRenderer: { style: "BADGE_STYLE_TYPE_LIVE_NOW" } }],
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  };
  const html = `<html><script>var ytInitialData = ${JSON.stringify(ytInitialData)};</script></html>`;
  const tracks = parseYouTubeHtmlSearch(html);
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0]?.id, "4NRXx6U8ABQ");
  assert.equal(tracks[0]?.title, "Blinding Lights");
  assert.equal(tracks[0]?.artist, "The Weeknd");
  assert.equal(tracks[0]?.duration, 200);
});

test("parseSpotifyUrl supports playlists, intl paths, albums, tracks, URIs, and shortlinks", () => {
  assert.deepEqual(parseSpotifyUrl("https://open.spotify.com/playlist/5ABHKGoOzxkaa28ttQV9sE?si=abc"), {
    kind: "playlist",
    id: "5ABHKGoOzxkaa28ttQV9sE",
  });
  assert.deepEqual(parseSpotifyUrl("https://open.spotify.com/intl-es/album/4yP0hdKOZPNshxUOjY0cZj"), {
    kind: "album",
    id: "4yP0hdKOZPNshxUOjY0cZj",
  });
  assert.deepEqual(parseSpotifyUrl("spotify:track:0VjIjW4GlUZAMYd2vXMi3b"), {
    kind: "track",
    id: "0VjIjW4GlUZAMYd2vXMi3b",
  });
  assert.deepEqual(parseSpotifyUrl("https://spotify.link/abc123XYZ"), {
    kind: "shortlink",
    url: "https://spotify.link/abc123XYZ",
  });
  assert.equal(parseSpotifyUrl("https://evil.example.com/playlist/1234567890"), null);
});

test("parseSpotifyEmbed extracts all tracks without a 12-track cap", () => {
  const trackList = Array.from({ length: 100 }, (_, i) => ({
    title: `Track ${i + 1}`,
    subtitle: `Artist ${i + 1}, Guest`,
    duration: 180000,
  }));
  const payload = {
    props: {
      pageProps: {
        state: {
          data: {
            entity: {
              name: "Mega Playlist",
              trackList,
            },
          },
          settings: {
            session: {
              accessToken: "tok_123",
            },
          },
        },
      },
    },
  };
  const parsed = parseSpotifyEmbed(payload, "playlist");
  assert.equal(parsed.name, "Mega Playlist");
  assert.equal(parsed.tracks.length, 100);
  assert.equal(parsed.hasMore, true);
  assert.equal(parsed.accessToken, "tok_123");
});

test("parseSpotifyPathfinderPage extracts additional pages cleanly", () => {
  const page = parseSpotifyPathfinderPage({
    data: {
      playlistV2: {
        content: {
          totalCount: 150,
          items: [
            {
              itemV2: {
                data: {
                  name: "After Hours",
                  trackDuration: { totalMilliseconds: 361000 },
                  artists: { items: [{ profile: { name: "The Weeknd" } }] },
                },
              },
            },
            {
              itemV2: {
                data: null,
              },
            },
          ],
        },
      },
    },
  });
  assert.equal(page.totalCount, 150);
  assert.equal(page.tracks.length, 1);
  assert.deepEqual(page.tracks[0], { title: "After Hours", artist: "The Weeknd", durationSec: 361 });
});

test("pickBestMatch prefers original track over karaoke/slowed variants", () => {
  const best = pickBestMatch(
    { title: "Blinding Lights", artist: "The Weeknd", durationSec: 200 },
    [
      { id: "k1", title: "Blinding Lights (Karaoke Version)", artist: "Sing King", duration: 200, engine: "youtube" },
      { id: "o1", title: "Blinding Lights", artist: "The Weeknd", duration: 200, engine: "youtube" },
    ],
  );
  assert.equal(best?.id, "o1");
});

test("foldText normalizes Unicode small-caps and catches stylized slowed/remix variants", () => {
  assert.equal(foldText("ᴛɪᴛɪ ᴍᴇ ᴘʀᴇɢᴜɴᴛᴏ (ꜱʟᴏᴡᴇᴅ+ʀᴇᴠᴇʀʙ)"), "titi me pregunto slowed reverb");
  assert.equal(isUnwantedVariant("Tití Me Preguntó", "ʙᴀᴅ ʙᴜɴɴʏ - ᴛɪᴛɪ ᴍᴇ ᴘʀᴇɢᴜɴᴛᴏ (ꜱʟᴏᴡᴇᴅ+ʀᴇᴠᴇʀʙ)"), true);
  assert.equal(isUnwantedVariant("Fotos", "Beny Jr - Fotos"), false);
  assert.equal(isUnwantedVariant("Freestyle", "Freestyle- Beny jr speed up"), true);
});

test("stripFeatTag preserves song titles following Artist ft Artist2 - Song Title", () => {
  assert.equal(stripFeatTag("MORAD FT BENY JR - QUE DIRÁ? (K y B Capítulo 1)"), "MORAD - QUE DIRÁ? (K y B Capítulo 1)");
  assert.equal(stripFeatTag("BENY JR FT MORAD - LA VERDAD (K y B Capítulo 1)"), "BENY JR - LA VERDAD (K y B Capítulo 1)");
  assert.equal(stripFeatTag("Que Dirá? feat. Morad"), "Que Dirá?");
});

test("rankSearchResults puts SoundCloud #1 on mobile and YouTube #1 on PC/default", () => {
  const freestylePools = {
    ytMusic: [
      { id: "m1", title: "Mariachi", artist: "Beny Jr", duration: 155, engine: "youtube" as const },
      { id: "f1", title: "Freestyle", artist: "Beny Jr", duration: 103, engine: "youtube" as const },
    ],
    ytHtml: [
      { id: "v1", title: "B.J.R.P", artist: "Beny Jr", duration: 140, engine: "youtube" as const },
      { id: "f2", title: "Freestyle (speed up)", artist: "fan", duration: 138, engine: "youtube" as const },
      { id: "f3", title: "Freestyle - Beny JR", artist: "Lyrics Lab", duration: 161, engine: "youtube" as const },
    ],
    sc: [{ id: "sc:1", title: "Freestyle", artist: "Beny Jr.", duration: 102, engine: "stream" as const }],
  };

  const mobileRanked = rankSearchResults("freestyle de benny junior", freestylePools, 24, "soundcloud");
  assert.equal(mobileRanked[0]?.title, "Freestyle");
  assert.equal(mobileRanked[0]?.id, "sc:1");
  assert.equal(mobileRanked[1]?.id, "f1");

  const desktopRanked = rankSearchResults("freestyle de benny junior", freestylePools, 24, "youtube");
  assert.equal(desktopRanked[0]?.title, "Freestyle");
  assert.equal(desktopRanked[0]?.id, "f1");
  assert.equal(desktopRanked[1]?.id, "sc:1");

  // Default (no preference specified) puts YouTube #1
  const defaultRanked = rankSearchResults("freestyle de benny junior", freestylePools);
  assert.equal(defaultRanked[0]?.id, "f1");

  const ytFallbackOnly = rankSearchResults("freestyle de benny junior", {
    ytMusic: [
      { id: "m1", title: "Mariachi", artist: "Beny Jr", duration: 155, engine: "youtube" },
      { id: "f1", title: "Freestyle", artist: "Beny Jr", duration: 103, engine: "youtube" },
    ],
    ytHtml: [],
    sc: [{ id: "sc:sp", title: "Freestyle (speed up)", artist: "fan", duration: 138, engine: "stream" }],
  }, 24, "soundcloud");
  assert.equal(ytFallbackOnly[0]?.id, "f1");

  const spanishArtistPools = {
    ytMusic: [
      { id: "ytm1", title: "Que Dirá?", artist: "Morad", duration: 192, engine: "youtube" as const },
    ],
    ytHtml: [
      { id: "yth1", title: "Morad - Que Dirá? (Video Oficial)", artist: "Morad", duration: 194, engine: "youtube" as const },
    ],
    sc: [
      { id: "sc:901", title: "Que Dirá", artist: "Morad", duration: 191, engine: "stream" as const },
    ],
  };
  const mobileSpanish = rankSearchResults("morad que diras", spanishArtistPools, 24, "soundcloud");
  assert.equal(mobileSpanish[0]?.id, "sc:901");
  assert.equal(mobileSpanish[1]?.id, "ytm1");

  const desktopSpanish = rankSearchResults("morad que diras", spanishArtistPools, 24, "youtube");
  assert.equal(desktopSpanish[0]?.id, "ytm1");
  assert.equal(desktopSpanish[1]?.id, "yth1");
  assert.equal(desktopSpanish[2]?.id, "sc:901");

  const emptySoundCloudFallback = rankSearchResults("quevedo columbia", {
    ytMusic: [{ id: "ytm_col", title: "Columbia", artist: "Quevedo", duration: 186, engine: "youtube" }],
    ytHtml: [],
    sc: [],
  }, 24, "soundcloud");
  assert.equal(emptySoundCloudFallback[0]?.id, "ytm_col");
});

test("isStrictTrackMatch accepts real collabs/chapter tags while rejecting variants and wrong songs", () => {
  const targetFreestyle162 = { title: "Freestyle", artist: "Beny Jr", durationSec: 162 };
  const speedUp = { id: "sc:sp", title: "Freestyle- Beny jr speed up", artist: "uploader", duration: 138, engine: "stream" as const };
  const diffDuration = { id: "sc:short", title: "Freestyle", artist: "Beny Jr.", duration: 102, engine: "stream" as const };
  const wrongSong = { id: "sc:mar", title: "Mariachi", artist: "Beny Jr.", duration: 160, engine: "stream" as const };
  const revolverFreestyle = { id: "sc:rev", title: "Revolver Freestyle", artist: "Beny Jr.", duration: 160, engine: "stream" as const };
  assert.equal(isStrictTrackMatch(targetFreestyle162, speedUp), false);
  assert.equal(isStrictTrackMatch(targetFreestyle162, diffDuration), false);
  assert.equal(isStrictTrackMatch(targetFreestyle162, wrongSong), false);
  assert.equal(isStrictTrackMatch(targetFreestyle162, revolverFreestyle), false);

  const targetFreestyle103 = { title: "Freestyle", artist: "Beny Jr", durationSec: 103 };
  assert.equal(isStrictTrackMatch(targetFreestyle103, diffDuration), true);

  const fanFotos = { title: "Fotos - Beny Jr", artist: "IngenieríaVital", durationSec: 177 };
  const fanFotosNoHyphen = { title: "Fotos Beny Jr", artist: "musica de barrio", durationSec: 178 };
  const realFotos = { id: "sc:fotos", title: "Beny Jr  Fotos", artist: "Beny Jr.", duration: 173, engine: "stream" as const };
  assert.equal(isStrictTrackMatch(fanFotos, realFotos), true);
  assert.equal(isStrictTrackMatch(fanFotosNoHyphen, realFotos), true);

  // Collab uploads like "Myke Towers, Bad Bunny - ADIVINO" and "MORAD FT BENY JR - QUE DIRÁ? (K y B Capítulo 1)"
  assert.equal(
    isStrictTrackMatch(
      { title: "ADIVINO", artist: "Myke Towers", durationSec: 279 },
      { id: "sc:1808695617", title: "Myke Towers, Bad Bunny - ADIVINO", artist: "Krispy Music", duration: 261, engine: "stream" },
    ),
    true,
  );
  assert.equal(
    isStrictTrackMatch(
      { title: "Que Dirá?", artist: "Beny Jr", durationSec: 292 },
      { id: "sc:1248483103", title: "MORAD FT BENY JR - QUE DIRÁ? (K y B Capítulo 1)", artist: "Fanta Music", duration: 275, engine: "stream" },
    ),
    true,
  );
  assert.equal(
    isStrictTrackMatch(
      { title: "Que Dirá?", artist: "Beny Jr", durationSec: 292 },
      { id: "aud:1", title: "Que Dirá? - Beny Jr Morad K y B", artist: "Hombremasfeliz", duration: 265, engine: "stream" },
    ),
    true,
  );
  assert.equal(
    isStrictTrackMatch(
      { title: "La Verdad", artist: "Beny Jr", durationSec: 263 },
      { id: "sc:1248482968", title: "BENY JR FT MORAD - LA VERDAD (K y B Capítulo 1)", artist: "Fanta Music", duration: 248, engine: "stream" },
    ),
    true,
  );
});

test("detectTransferInput recognizes Spotify, YouTube, SoundCloud, Apple Music, Deezer, Tidal, and text lists", () => {
  assert.equal(detectTransferInput("https://open.spotify.com/playlist/5ABHKGoOzxkaa28ttQV9sE").platform, "spotify");
  assert.equal(detectTransferInput("https://music.youtube.com/playlist?list=PL1234567890abcdef").platform, "youtube");
  assert.equal(detectTransferInput("https://soundcloud.com/morad/sets/reinsertado").platform, "soundcloud");
  assert.equal(detectTransferInput("https://music.apple.com/es/playlist/top-100/pl.u-12345").platform, "apple_music");
  assert.equal(detectTransferInput("https://www.deezer.com/es/playlist/908622995").platform, "deezer");
  assert.equal(detectTransferInput("https://tidal.com/browse/playlist/1234-5678").platform, "tidal");
  assert.equal(detectTransferInput("The Weeknd - Blinding Lights\nQuevedo - Columbia").platform, "text");
});

test("parseM3uOrTextTracklist parses M3U, numbered lines, CSV, and JSON exports", () => {
  const m3u = parseM3uOrTextTracklist(`#EXTM3U
#PLAYLIST:Noche de Verano
#EXTINF:200,The Weeknd - Blinding Lights
/music/blinding.mp3
#EXTINF:186,Quevedo - Columbia`);
  assert.equal(m3u.name, "Noche de Verano");
  assert.equal(m3u.items.length, 2);
  assert.deepEqual(m3u.items[0], { artist: "The Weeknd", title: "Blinding Lights", durationSec: 200 });

  const plain = parseM3uOrTextTracklist("1. Morad - Pelele\n2) Beny Jr - Fotos");
  assert.equal(plain.items.length, 2);
  assert.equal(plain.items[1]?.artist, "Beny Jr");
  assert.equal(plain.items[1]?.title, "Fotos");

  const jsonExport = parseM3uOrTextTracklist(JSON.stringify([{ title: "Columbia", artist: "Quevedo", durationSec: 186 }]));
  assert.equal(jsonExport.items[0]?.title, "Columbia");
});

test("parseLrcTimestampLines extracts sorted timestamps and lyrics text", () => {
  const lines = parseLrcTimestampLines(`[00:25.10] Primera línea
[00:12.50] Intro suave
[01:02.000][00:40.25] Estribillo`);
  assert.equal(lines.length, 4);
  assert.deepEqual(lines[0], { timeMs: 12500, text: "Intro suave" });
  assert.deepEqual(lines[1], { timeMs: 25100, text: "Primera línea" });
  assert.deepEqual(lines[3], { timeMs: 62000, text: "Estribillo" });
});

test("parseYouTubePlaylistHtml and parseAppleMusicHtml extract playlist tracks cleanly", () => {
  const ytHtml = `<script>var ytInitialData = ${JSON.stringify({
    metadata: { playlistMetadataRenderer: { title: "Hits YT" } },
    contents: {
      items: [
        {
          playlistVideoRenderer: {
            title: { runs: [{ text: "Quevedo - Columbia (Video Oficial)" }] },
            shortBylineText: { runs: [{ text: "Quevedo" }] },
            lengthSeconds: "206",
          },
        },
      ],
    },
  })};</script>`;
  const ytParsed = parseYouTubePlaylistHtml(ytHtml);
  assert.equal(ytParsed.name, "Hits YT");
  assert.equal(ytParsed.items[0]?.title, "Columbia");
  assert.equal(ytParsed.items[0]?.durationSec, 206);

  const appleHtml = `<html><head><title>Top España - Apple Music</title><script type="application/ld+json">${JSON.stringify({
    name: "Top España",
    track: [{ name: "Pelele", byArtist: { name: "Morad" }, duration: "PT3M12S" }],
  })}</script></head></html>`;
  const appleParsed = parseAppleMusicHtml(appleHtml);
  assert.equal(appleParsed.name, "Top España");
  assert.equal(appleParsed.items[0]?.title, "Pelele");
  assert.equal(appleParsed.items[0]?.durationSec, 192);
});

test("hasExactTimingMatch and isUnwantedVariant reject copyright-evading sped-up uploads", () => {
  assert.equal(hasExactTimingMatch(279, 278), true);
  assert.equal(hasExactTimingMatch(279, 274), true);
  assert.equal(hasExactTimingMatch(279, 261), false);
  assert.equal(hasExactTimingMatch(292, 265), false);
  assert.equal(hasExactTimingMatch(186, 165), false);

  assert.equal(isUnwantedVariant("ADIVINO", "ADIVINO (speedup)"), true);
  assert.equal(isUnwantedVariant("ADIVINO", "ADIVINO spedup tiktok"), true);
  assert.equal(isUnwantedVariant("Columbia", "Columbia version acelerada"), true);
  assert.equal(isUnwantedVariant("Columbia", "Columbia 1.25x"), true);
  assert.equal(isUnwantedVariant("Columbia", "Columbia"), false);
});

test("rankSearchResults demotes sped-up SoundCloud fan uploads below 1.0x official tracks", () => {
  const ranked = rankSearchResults("myke towers adivino", {
    ytMusic: [
      { id: "ytm_adivino", title: "ADIVINO", artist: "Myke Towers & Bad Bunny", duration: 279, engine: "youtube" },
    ],
    ytHtml: [],
    sc: [
      { id: "sc:1808695617", title: "ADIVINO", artist: "Myke Towers", duration: 261, engine: "stream" },
    ],
  });
  assert.equal(ranked[0]?.id, "ytm_adivino");
});



