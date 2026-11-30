import test from "node:test";
import assert from "node:assert/strict";
import {
  foldText,
  isUnwantedVariant,
  parseDurationText,
  parseSpotifyEmbed,
  parseSpotifyPathfinderPage,
  parseSpotifyUrl,
  parseYouTubeHtmlSearch,
  parseYouTubeMusicSearch,
  pickBestMatch,
  rankSearchResults,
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
});

test("rankSearchResults puts exact song matches at top ahead of partial artist matches and noisy variants", () => {
  const ranked = rankSearchResults("beny fotos", {
    ytMusic: [
      { id: "ym1", title: "BbY WOW", artist: "KAROL G", duration: 226, engine: "youtube" },
      { id: "ym2", title: "Aruba Bay", artist: "Beny Jr", duration: 163, engine: "youtube" },
      { id: "ym3", title: "PARA MI (con Beny Jr)", artist: "ElGrandeToto", duration: 205, engine: "youtube" },
    ],
    ytHtml: [
      { id: "yh_noise", title: "Beny JR 🔞fotos en el metro....🥊", artist: "Last chance", duration: 172, engine: "youtube" },
      { id: "yh_speed", title: "FOTOS - BENY JR [ SPEED UP ]", artist: "LONELY", duration: 180, engine: "youtube" },
      { id: "yh_exact", title: "Fotos - Beny Jr", artist: "IngenieríaVital", duration: 178, engine: "youtube" },
    ],
    sc: [
      { id: "sc_mp3", title: "Beny Jr - Fotos.mp3", artist: "angelmerino", duration: 177, engine: "stream" },
      { id: "sc_exact", title: "Beny Jr  Fotos", artist: "000000000", duration: 177, engine: "stream" },
    ],
  });

  assert.equal(ranked[0]?.id, "yh_exact");
  assert.equal(ranked[1]?.id, "sc_exact");
  assert.ok(ranked.findIndex((t) => t.id === "yh_exact") < ranked.findIndex((t) => t.id === "yh_noise"));
  assert.ok(ranked.findIndex((t) => t.id === "sc_exact") < ranked.findIndex((t) => t.id === "yh_speed"));
  assert.ok(ranked.findIndex((t) => t.id === "sc_exact") < ranked.findIndex((t) => t.id === "ym2"));
});

test("rankSearchResults keeps official YouTube Music hits first for song+artist and artist-only queries", () => {
  const songQuery = rankSearchResults("columbia quevedo", {
    ytMusic: [
      { id: "ym_wanda", title: "WANDA", artist: "Quevedo", duration: 161, engine: "youtube" },
      { id: "ym_col", title: "Columbia", artist: "Quevedo", duration: 186, engine: "youtube" },
      { id: "ym_slow", title: "Columbia (Slowed & Reverb)", artist: "GALEX", duration: 219, engine: "youtube" },
    ],
    ytHtml: [
      { id: "ym_col", title: "Columbia", artist: "Quevedo", duration: 186, engine: "youtube" },
      { id: "yh_vid", title: "Columbia (Video Oficial)", artist: "Quevedo", duration: 186, engine: "youtube" },
    ],
    sc: [],
  });
  assert.equal(songQuery[0]?.id, "ym_col");
  assert.equal(songQuery.filter((t) => t.id === "ym_col").length, 1);

  const artistQuery = rankSearchResults("Beny Jr", {
    ytMusic: [
      { id: "ym_kaw", title: "Kawasaki", artist: "Beny Jr", duration: 195, engine: "youtube" },
      { id: "ym_maf", title: "Mafioso", artist: "Beny Jr", duration: 194, engine: "youtube" },
    ],
    ytHtml: [
      { id: "yh_reup", title: "Beny Jr Fajos", artist: "MORAD MDL", duration: 234, engine: "youtube" },
    ],
    sc: [],
  });
  assert.equal(artistQuery[0]?.id, "ym_kaw");
  assert.equal(artistQuery[1]?.id, "ym_maf");
});


