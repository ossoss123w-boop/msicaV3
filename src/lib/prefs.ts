import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import {
  notifyCloudAccountNameChanged,
  notifyCloudHistoryCleared,
  notifyCloudHistoryRecorded,
  notifyCloudPlaylistChanged,
  notifyCloudPlaylistDeleted,
} from "./cloud-sync-bridge";
import type { EqGains } from "./eq-presets";
import {
  appendRecentTrackId,
  compactHistoryTrack,
  CUSTOM_BG_IDB_KEY,
  CUSTOM_FS_BG_IDB_KEY,
  hydrateRecentsFromBackup,
  MAX_RECENT_HISTORY,
  readRecentsBackup,
  writeRecentsBackup,
} from "./history-storage";
import type {
  AccentSource,
  AnimeVideoClipId,
  CrossfeedMode,
  DiscordPrefs,
  DownloadPrefs,
  FullscreenBgMode,
  FullscreenFontId,
  FullscreenPresetId,
  LyricsFillMode,
  NormalizeMode,
  PlayerLayoutStyle,
  RatingPrefs,
  ReverbRoom,
  SceneId,
  SongComment,
  ThemeMode,
  Track,
  UserPlaylist,
} from "./types";

export { CUSTOM_BG_IDB_KEY, CUSTOM_FS_BG_IDB_KEY, MAX_RECENT_HISTORY };

const DEFAULT_RATINGS: RatingPrefs = {
  playerDislike: true,
  listRatingIcons: true,
  dimDisliked: true,
  skipDisliked: false,
  dislikeNotice: true,
  unlikeNotice: true,
  holdToUnlike: false,
  holdDurationMs: 450,
};

const DEFAULT_DISCORD: DiscordPrefs = {
  enabled: false,
  onlyWhenPlaying: true,
  showTimestamps: true,
  showArtist: true,
  showAlbum: false,
  showCover: true,
  showListenButton: true,
  showSongLink: true,
  showPausedStatus: false,
  statusLine: "song",
  detailsText: "{title}",
  stateText: "{artist}",
};

const DEFAULT_DOWNLOADS: DownloadPrefs = {
  format: "aac",
  opusOnly: false,
  folderPerPlaylist: true,
  lyricsFile: false,
};

const FLAT_EQ: EqGains = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

export type PrefsData = {
  // Preserved Scene & Custom Background Photo + Basic prefs
  scene: SceneId;
  imageUrl: string | null;
  bgImageBlur: number;
  bgImageOpacity: number;
  volume: number;
  muted: boolean;
  motion: boolean;
  compact: boolean;
  blur: boolean;
  glassBlur: number;
  liked: string[];
  localTrackIds: string[];
  offlineTrackIds: string[];
  userPlaylists: UserPlaylist[];
  recents: string[];
  known: Record<string, Track>;

  // Themes & Appearance (ytm-rs)
  themeId: string;
  /** Animated Liquid Glass overlay theme for "Ahora suena". "off" keeps the stock look. */
  liquidGlassTheme: "off" | "dune" | "dark-anime";
  animeVideoClipId: AnimeVideoClipId;
  themeMode: ThemeMode;
  playerLayoutOverride: PlayerLayoutStyle;
  accentSource: AccentSource;
  customAccent: string;
  accentControls: boolean;
  alwaysSeekKnob: boolean;
  centeredSearch: boolean;
  animBg: boolean;
  bgSpeed: number;
  bgBrightness: number;
  flatBg: boolean;
  flatBgColor: string;
  pulseWithMusic: boolean;
  visualizer: boolean;
  dimBrightCovers: boolean;
  uiFont: string;
  zoom: number;

  // Playback & Pace
  autoplay: boolean;
  pickUpQueue: boolean;
  resumeOnOpen: boolean;
  smartShuffle: boolean;
  gapless: boolean;
  crossfade: boolean;
  crossfadeSecs: number;
  crossfadeSkips: boolean;
  skipSilence: boolean;
  keepScreenOn: boolean;
  speed: number;
  keepPitch: boolean;
  transpose: number;
  reverb: number;
  reverbRoom: ReverbRoom;

  // Sound DSP
  normalize: NormalizeMode;
  logVolume: boolean;
  pauseFade: boolean;
  highQuality: boolean;
  crossfeed: CrossfeedMode;
  mono: boolean;
  balance: number;
  outputDeviceId: string;

  // Equalizer
  eqOn: boolean;
  eqGains: EqGains;
  eqNoClip: boolean;

  // Lyrics
  showRoman: boolean;
  showTrans: boolean;
  lyricTargetLang: string;
  lyricLookId: string;
  lyricScale: number;
  lyricWeight: "light" | "regular" | "medium" | "semibold" | "bold" | "extra_bold";
  lyricFillOverride: "theme" | LyricsFillMode;
  lyricTransScale: number;
  quickLineChanges: boolean;
  highRefreshLyrics: boolean;
  lyricOffsetMs: number;
  songLyricOffsets: Record<string, number>;
  wordOffsetMs: number;
  lineOffsetMs: number;
  lyricSourcesOrder: string[];
  disabledLyricSources: string[];

  // Videos
  songsNotVideos: boolean;
  showVideos: boolean;
  videoQuality: "auto" | "1080p" | "720p" | "480p";
  ambientLight: boolean;
  animatedCovers: boolean;
  hideSearchVideos: boolean;
  sponsorblock: boolean;

  // Content & Ratings
  hideExplicit: boolean;
  showPodcasts: boolean;
  showComments: boolean;
  restrictedMode: boolean;
  disliked: string[];
  ratingPrefs: RatingPrefs;

  // Mini Player
  miniOpen: boolean;
  miniPill: boolean;
  miniAutohide: boolean;
  miniPillExtended: boolean;
  miniCoverBg: boolean;
  miniCoverBlur: number;
  miniCoverOpacity: number;
  miniPinned: boolean;
  miniPos: { x: number; y: number } | null;

  // Fullscreen Cinema & Kinetic Lyrics
  fsPreset: FullscreenPresetId;
  fsFont: FullscreenFontId;
  fsShowClock: boolean;
  fsShowVideoBg: boolean;
  fsBgMode: FullscreenBgMode;
  fsCustomImageUrl: string | null;
  fsCustomFallbackOnly: boolean;
  fsShowEmojis: boolean;
  fsAutoHideControls: boolean;
  fsShowQueue: boolean;

  // App Icon & Connections & Discord
  appIcon: string;
  accountName: string;
  lastfmUser: string;
  listenbrainzUser: string;
  listenbrainzToken: string;
  streamDeckEnabled: boolean;
  discord: DiscordPrefs;

  // General & Downloads & Extra Library
  uiLang: string;
  songInfoLang: string;
  songInfoCountry: string;
  startPage: "home" | "explore" | "library" | "offline";
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  splashOnOpen: boolean;
  songNotifications: boolean;
  networkBackupStream: boolean;
  downloadPrefs: DownloadPrefs;
  pinnedPlaylistIds: string[];
  savedSongIds: string[];
  savedAlbumIds: string[];
  followedArtists: string[];
  recentSearches: string[];
  customComments: Record<string, SongComment[]>;
};

export type PrefsActions = {
  setScene: (scene: SceneId) => void;
  setImageUrl: (imageUrl: string | null) => void;
  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
  setMotion: (motion: boolean) => void;
  setCompact: (compact: boolean) => void;
  setBlur: (blur: boolean) => void;
  setGlassBlur: (glassBlur: number) => void;
  updatePrefs: (patch: Partial<PrefsData>) => void;
  toggleLike: (track: Track) => boolean;
  toggleDislike: (track: Track) => boolean;
  togglePinPlaylist: (id: string) => void;
  toggleSavedSong: (track: Track) => void;
  toggleSavedAlbum: (albumKey: string) => void;
  toggleFollowArtist: (artist: string) => void;
  addLocalTracks: (tracks: Track[]) => void;
  removeLocalTrack: (id: string) => void;
  addOfflineTrack: (track: Track) => void;
  removeOfflineTrack: (id: string) => void;
  remember: (tracks: Track[]) => void;
  pushRecent: (id: string) => void;
  pushRecentTrack: (track: Track) => void;
  clearHistory: () => void;
  pushSearchHistory: (query: string) => void;
  clearSearchHistory: () => void;
  createPlaylist: (name: string, initialTracks?: Track[]) => string | null;
  renamePlaylist: (id: string, name: string) => void;
  deletePlaylist: (id: string) => void;
  addTrack: (playlistId: string, track: Track) => void;
  removeTrack: (playlistId: string, trackId: string) => void;
  importPlaylist: (name: string, tracks: Track[]) => string | null;
  setSongLyricOffset: (trackId: string, ms: number) => void;
  addSongComment: (trackId: string, text: string) => void;
  resetAudioSettings: () => void;
};

type PrefsState = PrefsData & PrefsActions;

const MEMORY: StateStorage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};

function browserStorage(): StateStorage {
  if (typeof window === "undefined") return MEMORY;
  return {
    getItem: (name) => {
      try {
        return localStorage.getItem(name);
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      try {
        localStorage.setItem(name, value);
      } catch {
        // Fallback if quota is exceeded: keep protected tracks & history and trim cached catalog entries
        try {
          const parsed = JSON.parse(value) as { state?: Partial<PrefsData>; version?: number };
          if (parsed?.state) {
            const st = parsed.state;
            if (typeof st.imageUrl === "string" && st.imageUrl.startsWith("data:")) {
              st.imageUrl = CUSTOM_BG_IDB_KEY;
            }
            if (typeof st.fsCustomImageUrl === "string" && st.fsCustomImageUrl.startsWith("data:")) {
              st.fsCustomImageUrl = CUSTOM_FS_BG_IDB_KEY;
            }
            const protectedIds = collectProtectedIds({
              liked: st.liked ?? [],
              savedSongIds: st.savedSongIds ?? [],
              localTrackIds: st.localTrackIds ?? [],
              offlineTrackIds: st.offlineTrackIds ?? [],
              recents: st.recents ?? [],
              userPlaylists: st.userPlaylists ?? [],
            });
            const trimmedKnown: Record<string, Track> = {};
            for (const [id, tr] of Object.entries(st.known ?? {})) {
              if (protectedIds.has(id) || id.startsWith("local:")) {
                trimmedKnown[id] = compactHistoryTrack(tr);
              }
            }
            st.known = trimmedKnown;
            localStorage.setItem(name, JSON.stringify(parsed));
          }
        } catch {
          /* ignore secondary quota error */
        }
      }
    },
    removeItem: (name) => {
      try {
        localStorage.removeItem(name);
      } catch {
        /* ignore */
      }
    },
  };
}

function rememberMap(known: Record<string, Track>, tracks: Track[], protectedIds?: Set<string>, limit = 350) {
  const next = { ...known };
  for (const item of tracks) {
    if (!item?.id) continue;
    const compact = compactHistoryTrack(item);
    delete next[item.id];
    next[item.id] = compact;
  }
  const ids = Object.keys(next);
  if (ids.length > limit) {
    let excess = ids.length - limit;
    for (const id of ids) {
      if (excess <= 0) break;
      if (id.startsWith("local:") || protectedIds?.has(id)) continue;
      delete next[id];
      excess -= 1;
    }
  }
  return next;
}

function buildRecentTracksSnapshot(recents: string[], known: Record<string, Track>): Track[] {
  const tracks: Track[] = [];
  for (const id of recents) {
    const t = known[id];
    if (t) tracks.push(t);
  }
  return tracks;
}

function collectProtectedIds(state: {
  liked: string[];
  savedSongIds: string[];
  localTrackIds: string[];
  offlineTrackIds: string[];
  recents: string[];
  userPlaylists: UserPlaylist[];
}): Set<string> {
  const keep = new Set<string>([
    ...state.liked,
    ...state.savedSongIds,
    ...state.localTrackIds,
    ...state.offlineTrackIds,
    ...state.recents,
  ]);
  for (const playlist of state.userPlaylists) {
    for (const id of playlist.trackIds) keep.add(id);
  }
  return keep;
}

const INITIAL_DATA: PrefsData = {
  scene: "nocturno",
  imageUrl: null,
  bgImageBlur: 0,
  bgImageOpacity: 100,
  volume: 80,
  muted: false,
  motion: true,
  compact: false,
  blur: true,
  glassBlur: 50,
  liked: [],
  localTrackIds: [],
  offlineTrackIds: [],
  userPlaylists: [],
  recents: [],
  known: {},

  themeId: "vinyl-hires",
  liquidGlassTheme: "off",
  animeVideoClipId: "naruto-kurama",
  themeMode: "dark",
  playerLayoutOverride: "theme",
  accentSource: "theme",
  customAccent: "#ff2d55",
  accentControls: true,
  alwaysSeekKnob: false,
  centeredSearch: false,
  animBg: true,
  bgSpeed: 1,
  bgBrightness: 0.85,
  flatBg: false,
  flatBgColor: "#0a0a0c",
  pulseWithMusic: true,
  visualizer: true,
  dimBrightCovers: true,
  uiFont: "theme",
  zoom: 100,

  autoplay: true,
  pickUpQueue: false,
  resumeOnOpen: false,
  smartShuffle: false,
  gapless: true,
  crossfade: false,
  crossfadeSecs: 5,
  crossfadeSkips: false,
  skipSilence: false,
  keepScreenOn: false,
  speed: 1,
  keepPitch: true,
  transpose: 0,
  reverb: 0,
  reverbRoom: "medium",

  normalize: "normal",
  logVolume: true,
  pauseFade: true,
  highQuality: true,
  crossfeed: "off",
  mono: false,
  balance: 0,
  outputDeviceId: "default",

  eqOn: false,
  eqGains: [...FLAT_EQ] as EqGains,
  eqNoClip: true,

  showRoman: false,
  showTrans: false,
  lyricTargetLang: "es",
  lyricLookId: "theme",
  lyricScale: 1,
  lyricWeight: "bold",
  lyricFillOverride: "theme",
  lyricTransScale: 0.64,
  quickLineChanges: false,
  highRefreshLyrics: true,
  lyricOffsetMs: 0,
  songLyricOffsets: {},
  wordOffsetMs: 0,
  lineOffsetMs: 0,
  lyricSourcesOrder: ["better_lyrics", "lrclib", "kugou", "netease"],
  disabledLyricSources: [],

  songsNotVideos: true,
  showVideos: true,
  videoQuality: "auto",
  ambientLight: false,
  animatedCovers: true,
  hideSearchVideos: false,
  sponsorblock: true,

  hideExplicit: false,
  showPodcasts: false,
  showComments: true,
  restrictedMode: false,
  disliked: [],
  ratingPrefs: DEFAULT_RATINGS,

  miniOpen: false,
  miniPill: true,
  miniAutohide: true,
  miniPillExtended: true,
  miniCoverBg: true,
  miniCoverBlur: 18,
  miniCoverOpacity: 44,
  miniPinned: true,
  miniPos: null,

  fsPreset: "cinema_video",
  fsFont: "outfit",
  fsShowClock: true,
  fsShowVideoBg: true,
  fsBgMode: "auto",
  fsCustomImageUrl: null,
  fsCustomFallbackOnly: false,
  fsShowEmojis: true,
  fsAutoHideControls: true,
  fsShowQueue: true,

  appIcon: "bymonta",
  accountName: "BY MONTA",
  lastfmUser: "",
  listenbrainzUser: "",
  listenbrainzToken: "",
  streamDeckEnabled: false,
  discord: DEFAULT_DISCORD,

  uiLang: "es",
  songInfoLang: "es",
  songInfoCountry: "ES",
  startPage: "home",
  sidebarCollapsed: false,
  sidebarWidth: 236,
  splashOnOpen: true,
  songNotifications: false,
  networkBackupStream: true,
  downloadPrefs: DEFAULT_DOWNLOADS,
  pinnedPlaylistIds: [],
  savedSongIds: [],
  savedAlbumIds: [],
  followedArtists: [],
  recentSearches: [],
  customComments: {},
};

export const usePrefs = create<PrefsState>()(
  persist(
    (set, get) => ({
      ...INITIAL_DATA,
      setScene: (scene) => set({ scene }),
      setImageUrl: (imageUrl) => set({ imageUrl }),
      setVolume: (volume) => set({ volume }),
      setMuted: (muted) => set({ muted }),
      setMotion: (motion) => set({ motion }),
      setCompact: (compact) => set({ compact }),
      setBlur: (blur) =>
        set((state) => ({
          blur,
          glassBlur: blur ? (state.glassBlur > 0 ? state.glassBlur : 50) : 0,
        })),
      setGlassBlur: (glassBlur) => {
        const clamped = Math.max(0, Math.min(100, Math.round(glassBlur)));
        set({ glassBlur: clamped, blur: clamped > 0 });
      },
      updatePrefs: (patch) => {
        set((state) => ({ ...state, ...patch }));
        if (typeof patch.accountName === "string") {
          notifyCloudAccountNameChanged(patch.accountName);
        }
      },
      toggleLike: (track) => {
        const wasLiked = get().liked.includes(track.id);
        set((state) => {
          const liked = wasLiked ? state.liked.filter((id) => id !== track.id) : [...state.liked, track.id];
          const disliked = wasLiked ? state.disliked : state.disliked.filter((id) => id !== track.id);
          return { liked, disliked, known: rememberMap(state.known, [track], collectProtectedIds(state)) };
        });
        return !wasLiked;
      },
      toggleDislike: (track) => {
        const wasDisliked = get().disliked.includes(track.id);
        set((state) => {
          const disliked = wasDisliked
            ? state.disliked.filter((id) => id !== track.id)
            : [...state.disliked, track.id];
          const liked = wasDisliked ? state.liked : state.liked.filter((id) => id !== track.id);
          return { disliked, liked, known: rememberMap(state.known, [track], collectProtectedIds(state)) };
        });
        return !wasDisliked;
      },
      togglePinPlaylist: (id) => {
        set((state) => ({
          pinnedPlaylistIds: state.pinnedPlaylistIds.includes(id)
            ? state.pinnedPlaylistIds.filter((pid) => pid !== id)
            : [id, ...state.pinnedPlaylistIds],
        }));
        if (get().userPlaylists.some((p) => p.id === id)) {
          notifyCloudPlaylistChanged(id);
        }
      },
      toggleSavedSong: (track) =>
        set((state) => {
          const exists = state.savedSongIds.includes(track.id);
          return {
            savedSongIds: exists
              ? state.savedSongIds.filter((id) => id !== track.id)
              : [track.id, ...state.savedSongIds],
            known: rememberMap(state.known, [track], collectProtectedIds(state)),
          };
        }),
      toggleSavedAlbum: (albumKey) =>
        set((state) => ({
          savedAlbumIds: state.savedAlbumIds.includes(albumKey)
            ? state.savedAlbumIds.filter((k) => k !== albumKey)
            : [albumKey, ...state.savedAlbumIds],
        })),
      toggleFollowArtist: (artist) =>
        set((state) => ({
          followedArtists: state.followedArtists.includes(artist)
            ? state.followedArtists.filter((a) => a !== artist)
            : [artist, ...state.followedArtists],
        })),
      addLocalTracks: (tracks) =>
        set((state) => ({
          known: rememberMap(state.known, tracks, collectProtectedIds(state)),
          localTrackIds: [
            ...tracks.map((t) => t.id),
            ...state.localTrackIds.filter((id) => !tracks.some((t) => t.id === id)),
          ],
        })),
      removeLocalTrack: (id) =>
        set((state) => {
          const nextKnown = { ...state.known };
          delete nextKnown[id];
          return {
            known: nextKnown,
            localTrackIds: state.localTrackIds.filter((item) => item !== id),
            liked: state.liked.filter((item) => item !== id),
            savedSongIds: state.savedSongIds.filter((item) => item !== id),
            recents: state.recents.filter((item) => item !== id),
            userPlaylists: state.userPlaylists.map((playlist) => ({
              ...playlist,
              trackIds: playlist.trackIds.filter((item) => item !== id),
            })),
          };
        }),
      addOfflineTrack: (track) =>
        set((state) => ({
          known: rememberMap(state.known, [track], collectProtectedIds(state)),
          offlineTrackIds: [track.id, ...state.offlineTrackIds.filter((id) => id !== track.id)],
        })),
      removeOfflineTrack: (id) =>
        set((state) => ({
          offlineTrackIds: state.offlineTrackIds.filter((item) => item !== id),
        })),
      remember: (tracks) =>
        set((state) => ({ known: rememberMap(state.known, tracks, collectProtectedIds(state)) })),
      pushRecent: (id) => {
        let recordedTrack: Track | undefined;
        set((state) => {
          const nextRecents = appendRecentTrackId(state.recents, id, MAX_RECENT_HISTORY);
          recordedTrack = state.known[id];
          writeRecentsBackup(buildRecentTracksSnapshot(nextRecents, state.known));
          return { recents: nextRecents };
        });
        if (recordedTrack) {
          notifyCloudHistoryRecorded(recordedTrack);
        }
      },
      pushRecentTrack: (track) => {
        if (!track?.id) return;
        const compact = compactHistoryTrack(track);
        set((state) => {
          const nextRecents = appendRecentTrackId(state.recents, compact.id, MAX_RECENT_HISTORY);
          const protectedIds = collectProtectedIds({ ...state, recents: nextRecents });
          const nextKnown = rememberMap(state.known, [compact], protectedIds);
          writeRecentsBackup(buildRecentTracksSnapshot(nextRecents, nextKnown));
          return {
            recents: nextRecents,
            known: nextKnown,
          };
        });
        notifyCloudHistoryRecorded(compact);
      },
      clearHistory: () => {
        writeRecentsBackup([]);
        set({ recents: [] });
        notifyCloudHistoryCleared();
      },
      pushSearchHistory: (query) => {
        const q = query.trim();
        if (q.length < 2) return;
        set((state) => ({
          recentSearches: [q, ...state.recentSearches.filter((item) => item.toLowerCase() !== q.toLowerCase())].slice(0, 12),
        }));
      },
      clearSearchHistory: () => set({ recentSearches: [] }),
      createPlaylist: (name, initialTracks = []) => {
        const trimmed = name.trim().slice(0, 60);
        if (!trimmed) return null;
        const unique = initialTracks.filter((t, i) => initialTracks.findIndex((x) => x.id === t.id) === i);
        const playlist: UserPlaylist = {
          id: `p-${Date.now().toString(36)}`,
          name: trimmed,
          trackIds: unique.map((t) => t.id),
        };
        set((state) => ({
          known: unique.length ? rememberMap(state.known, unique, collectProtectedIds(state)) : state.known,
          userPlaylists: [...state.userPlaylists, playlist],
        }));
        notifyCloudPlaylistChanged(playlist.id);
        return playlist.id;
      },
      renamePlaylist: (id, name) => {
        const trimmed = name.trim().slice(0, 60);
        if (!trimmed) return;
        set((state) => ({
          userPlaylists: state.userPlaylists.map((p) => (p.id === id ? { ...p, name: trimmed } : p)),
        }));
        notifyCloudPlaylistChanged(id);
      },
      deletePlaylist: (id) => {
        set((state) => ({
          userPlaylists: state.userPlaylists.filter((playlist) => playlist.id !== id),
          pinnedPlaylistIds: state.pinnedPlaylistIds.filter((pid) => pid !== id),
        }));
        notifyCloudPlaylistDeleted(id);
      },
      addTrack: (playlistId, track) => {
        set((state) => ({
          known: rememberMap(state.known, [track], collectProtectedIds(state)),
          userPlaylists: state.userPlaylists.map((playlist) =>
            playlist.id === playlistId && !playlist.trackIds.includes(track.id)
              ? { ...playlist, trackIds: [...playlist.trackIds, track.id] }
              : playlist,
          ),
        }));
        notifyCloudPlaylistChanged(playlistId);
      },
      removeTrack: (playlistId, trackId) => {
        set((state) => ({
          userPlaylists: state.userPlaylists.map((playlist) =>
            playlist.id === playlistId
              ? { ...playlist, trackIds: playlist.trackIds.filter((id) => id !== trackId) }
              : playlist,
          ),
        }));
        notifyCloudPlaylistChanged(playlistId);
      },
      importPlaylist: (name, tracks) => {
        const trimmed = name.trim().slice(0, 60);
        const unique = tracks.filter((track, index) => tracks.findIndex((item) => item.id === track.id) === index);
        if (!trimmed || unique.length === 0) return null;
        const playlist: UserPlaylist = {
          id: `p-${Date.now().toString(36)}`,
          name: trimmed,
          trackIds: unique.map((track) => track.id),
        };
        set((state) => ({
          known: rememberMap(state.known, unique, collectProtectedIds(state)),
          userPlaylists: [...state.userPlaylists, playlist],
        }));
        notifyCloudPlaylistChanged(playlist.id);
        return playlist.id;
      },
      setSongLyricOffset: (trackId, ms) =>
        set((state) => ({
          songLyricOffsets: { ...state.songLyricOffsets, [trackId]: ms },
        })),
      addSongComment: (trackId, text) => {
        const trimmed = text.trim().slice(0, 400);
        if (!trimmed) return;
        const comment: SongComment = {
          id: `c-${Date.now().toString(36)}`,
          author: get().accountName || "Tú",
          text: trimmed,
          likes: 1,
          createdAt: "Ahora",
        };
        set((state) => ({
          customComments: {
            ...state.customComments,
            [trackId]: [comment, ...(state.customComments[trackId] ?? [])],
          },
        }));
      },
      resetAudioSettings: () =>
        set({
          speed: 1,
          keepPitch: true,
          transpose: 0,
          reverb: 0,
          reverbRoom: "medium",
          eqOn: false,
          eqGains: [...FLAT_EQ] as EqGains,
          eqNoClip: true,
          crossfeed: "off",
          mono: false,
          balance: 0,
          normalize: "normal",
        }),
    }),
    {
      name: "aurasound-prefs-v1",
      storage: createJSONStorage(browserStorage),
      partialize: (state) => {
        const data: Record<string, unknown> = {};
        for (const key of Object.keys(INITIAL_DATA) as (keyof PrefsData)[]) {
          if (key === "imageUrl") {
            data.imageUrl =
              typeof state.imageUrl === "string" && state.imageUrl.startsWith("data:")
                ? CUSTOM_BG_IDB_KEY
                : state.imageUrl;
          } else if (key === "fsCustomImageUrl") {
            data.fsCustomImageUrl =
              typeof state.fsCustomImageUrl === "string" && state.fsCustomImageUrl.startsWith("data:")
                ? CUSTOM_FS_BG_IDB_KEY
                : state.fsCustomImageUrl;
          } else {
            data[key] = state[key];
          }
        }
        return data as PrefsData;
      },
      onRehydrateStorage: () => (rehydratedState) => {
        if (!rehydratedState) return;
        const backup = readRecentsBackup();
        const hydrated = hydrateRecentsFromBackup(
          rehydratedState.recents ?? [],
          rehydratedState.known ?? {},
          backup,
        );
        rehydratedState.recents = hydrated.recents;
        rehydratedState.known = hydrated.known;

        // Ensure new NetEase provider is appended if upgrading older saved order
        const curOrder = rehydratedState.lyricSourcesOrder ?? [];
        if (!curOrder.includes("netease")) {
          rehydratedState.lyricSourcesOrder = [...curOrder, "netease"];
        }

        // Migrate any oversized base64 custom background images from localStorage into IndexedDB
        if (typeof rehydratedState.imageUrl === "string" && rehydratedState.imageUrl.startsWith("data:")) {
          const rawDataUrl = rehydratedState.imageUrl;
          void import("./local-library").then(({ saveCustomBgImage }) => saveCustomBgImage(rawDataUrl));
        }
        if (
          typeof rehydratedState.fsCustomImageUrl === "string" &&
          rehydratedState.fsCustomImageUrl.startsWith("data:")
        ) {
          const rawFsDataUrl = rehydratedState.fsCustomImageUrl;
          void import("./local-library").then(({ saveCustomFsBgImage }) => saveCustomFsBgImage(rawFsDataUrl));
        }
      },
    },
  ),
);
