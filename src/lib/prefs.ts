import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import type { SceneId, Track, UserPlaylist } from "./types";

type PrefsState = {
  scene: SceneId;
  imageUrl: string | null;
  volume: number;
  muted: boolean;
  motion: boolean;
  compact: boolean;
  blur: boolean;
  liked: string[];
  localTrackIds: string[];
  offlineTrackIds: string[];
  userPlaylists: UserPlaylist[];
  recents: string[];
  known: Record<string, Track>;
  setScene: (scene: SceneId) => void;
  setImageUrl: (imageUrl: string | null) => void;
  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
  setMotion: (motion: boolean) => void;
  setCompact: (compact: boolean) => void;
  setBlur: (blur: boolean) => void;
  toggleLike: (track: Track) => void;
  addLocalTracks: (tracks: Track[]) => void;
  removeLocalTrack: (id: string) => void;
  addOfflineTrack: (track: Track) => void;
  removeOfflineTrack: (id: string) => void;
  remember: (tracks: Track[]) => void;
  pushRecent: (id: string) => void;
  createPlaylist: (name: string) => string | null;
  deletePlaylist: (id: string) => void;
  addTrack: (playlistId: string, track: Track) => void;
  removeTrack: (playlistId: string, trackId: string) => void;
  importPlaylist: (name: string, tracks: Track[]) => string | null;
};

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
        /* cuota llena: la sesión sigue en memoria */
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

function rememberMap(known: Record<string, Track>, tracks: Track[], protectedIds?: Set<string>) {
  const next = { ...known };
  for (const item of tracks) {
    delete next[item.id];
    next[item.id] = item;
  }
  const ids = Object.keys(next);
  const limit = 3000;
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

function collectProtectedIds(state: {
  liked: string[];
  localTrackIds: string[];
  offlineTrackIds: string[];
  recents: string[];
  userPlaylists: UserPlaylist[];
}): Set<string> {
  const keep = new Set<string>([...state.liked, ...state.localTrackIds, ...state.offlineTrackIds, ...state.recents]);
  for (const playlist of state.userPlaylists) {
    for (const id of playlist.trackIds) keep.add(id);
  }
  return keep;
}

export const usePrefs = create<PrefsState>()(
  persist(
    (set) => ({
      scene: "nocturno",
      imageUrl: null,
      volume: 80,
      muted: false,
      motion: true,
      compact: false,
      blur: true,
      liked: [],
      localTrackIds: [],
      offlineTrackIds: [],
      userPlaylists: [],
      recents: [],
      known: {},
      setScene: (scene) => set({ scene }),
      setImageUrl: (imageUrl) => set({ imageUrl }),
      setVolume: (volume) => set({ volume }),
      setMuted: (muted) => set({ muted }),
      setMotion: (motion) => set({ motion }),
      setCompact: (compact) => set({ compact }),
      setBlur: (blur) => set({ blur }),
      toggleLike: (track) =>
        set((state) => {
          const liked = state.liked.includes(track.id)
            ? state.liked.filter((id) => id !== track.id)
            : [...state.liked, track.id];
          return { liked, known: rememberMap(state.known, [track], collectProtectedIds(state)) };
        }),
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
      pushRecent: (id) =>
        set((state) => ({
          recents: [id, ...state.recents.filter((item) => item !== id)].slice(0, 40),
        })),
      createPlaylist: (name) => {
        const trimmed = name.trim().slice(0, 60);
        if (!trimmed) return null;
        const playlist: UserPlaylist = { id: `p-${Date.now().toString(36)}`, name: trimmed, trackIds: [] };
        set((state) => ({ userPlaylists: [...state.userPlaylists, playlist] }));
        return playlist.id;
      },
      deletePlaylist: (id) =>
        set((state) => ({ userPlaylists: state.userPlaylists.filter((playlist) => playlist.id !== id) })),
      addTrack: (playlistId, track) =>
        set((state) => ({
          known: rememberMap(state.known, [track], collectProtectedIds(state)),
          userPlaylists: state.userPlaylists.map((playlist) =>
            playlist.id === playlistId && !playlist.trackIds.includes(track.id)
              ? { ...playlist, trackIds: [...playlist.trackIds, track.id] }
              : playlist,
          ),
        })),
      removeTrack: (playlistId, trackId) =>
        set((state) => ({
          userPlaylists: state.userPlaylists.map((playlist) =>
            playlist.id === playlistId
              ? { ...playlist, trackIds: playlist.trackIds.filter((id) => id !== trackId) }
              : playlist,
          ),
        })),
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
        return playlist.id;
      },
    }),
    {
      name: "aurasound-prefs-v1",
      storage: createJSONStorage(browserStorage),
      partialize: (state) => ({
        scene: state.scene,
        imageUrl: state.imageUrl,
        volume: state.volume,
        muted: state.muted,
        motion: state.motion,
        compact: state.compact,
        blur: state.blur,
        liked: state.liked,
        localTrackIds: state.localTrackIds,
        offlineTrackIds: state.offlineTrackIds,
        userPlaylists: state.userPlaylists,
        recents: state.recents,
        known: state.known,
      }),
    },
  ),
);
