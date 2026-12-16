import { create } from "zustand";
import type {
  AbLoopState,
  AppView,
  ExploreData,
  JamRoom,
  LibTab,
  LyricsPayload,
  NpTab,
  RepeatMode,
  SearchScope,
  SettingsTabId,
  SleepTimerState,
  SponsorSegment,
  Track,
} from "./types";

export type NavEntry = {
  view: AppView;
  libraryFocus?: string | null;
  selectedMood?: string | null;
  selectedArtist?: string | null;
  selectedAlbum?: { title: string; artist: string; tracks: Track[] } | null;
};

export type AppToast = {
  id: number;
  message: string;
  kind?: "info" | "success" | "error";
  undoLabel?: string;
  onUndo?: () => void;
};

type PlayerState = {
  view: AppView;
  past: NavEntry[];
  future: NavEntry[];
  drawer: boolean;
  query: string;
  searchScope: SearchScope;
  libraryFocus: string | null;
  libTab: LibTab;
  selectedMood: string | null;
  selectedArtist: string | null;
  selectedAlbum: { title: string; artist: string; tracks: Track[] } | null;

  queue: Track[];
  index: number;
  playing: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  progress: number;
  duration: number;
  error: string | null;
  showRemainingTime: boolean;

  nowPlayingOpen: boolean;
  npFullscreen: boolean;
  npTab: NpTab;
  videoMode: boolean;
  animeStageOpen: boolean;
  queueDrawerOpen: boolean;
  settingsOpen: boolean;
  settingsTab: SettingsTabId;
  settingsQuery: string;
  commandPaletteOpen: boolean;
  recognizeOpen: boolean;
  abLoop: AbLoopState;
  sleepTimer: SleepTimerState;

  sponsorSegments: SponsorSegment[];
  lyricsTrackId: string | null;
  lyricsData: LyricsPayload | null;
  lyricsLoading: boolean;
  exploreData: ExploreData | null;
  jamRoom: JamRoom | null;
  jamRole: "none" | "host" | "guest";
  toast: AppToast | null;

  setView: (view: AppView, extra?: Partial<NavEntry>) => void;
  goBack: () => void;
  goForward: () => void;
  setDrawer: (drawer: boolean) => void;
  setQuery: (query: string) => void;
  setSearchScope: (scope: SearchScope) => void;
  setLibraryFocus: (libraryFocus: string | null) => void;
  setLibTab: (libTab: LibTab) => void;
  openArtist: (artist: string) => void;
  openAlbum: (album: { title: string; artist: string; tracks: Track[] }) => void;
  openMood: (moodId: string) => void;

  setNowPlayingOpen: (open: boolean) => void;
  setNpFullscreen: (full: boolean) => void;
  setNpTab: (tab: NpTab) => void;
  setVideoMode: (videoMode: boolean) => void;
  setAnimeStageOpen: (open: boolean) => void;
  setQueueDrawerOpen: (open: boolean) => void;
  openSettings: (tab?: SettingsTabId) => void;
  setSettingsOpen: (open: boolean) => void;
  setSettingsTab: (tab: SettingsTabId) => void;
  setSettingsQuery: (q: string) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setRecognizeOpen: (open: boolean) => void;
  setShowRemainingTime: (val: boolean) => void;
  setAbLoop: (patch: Partial<AbLoopState>) => void;
  clearAbLoop: () => void;
  setSleepTimer: (timer: SleepTimerState) => void;
  showToast: (toast: Omit<AppToast, "id">) => void;
  clearToast: () => void;
  setJamState: (room: JamRoom | null, role?: "none" | "host" | "guest") => void;
};

let toastSeq = 1;

function captureSnapshot(state: PlayerState): NavEntry {
  return {
    view: state.view,
    libraryFocus: state.libraryFocus,
    selectedMood: state.selectedMood,
    selectedArtist: state.selectedArtist,
    selectedAlbum: state.selectedAlbum,
  };
}

export const usePlayer = create<PlayerState>()((set) => ({
  view: "home",
  past: [],
  future: [],
  drawer: false,
  query: "",
  searchScope: "all",
  libraryFocus: null,
  libTab: "playlists",
  selectedMood: null,
  selectedArtist: null,
  selectedAlbum: null,

  queue: [],
  index: 0,
  playing: false,
  shuffle: false,
  repeat: "off",
  progress: 0,
  duration: 0,
  error: null,
  showRemainingTime: false,

  nowPlayingOpen: false,
  npFullscreen: false,
  npTab: "lyrics",
  videoMode: false,
  animeStageOpen: false,
  queueDrawerOpen: false,
  settingsOpen: false,
  settingsTab: "themes",
  settingsQuery: "",
  commandPaletteOpen: false,
  recognizeOpen: false,
  abLoop: { a: null, b: null, enabled: false },
  sleepTimer: { mode: "off", endsAt: null, minutes: 0 },

  sponsorSegments: [],
  lyricsTrackId: null,
  lyricsData: null,
  lyricsLoading: false,
  exploreData: null,
  jamRoom: null,
  jamRole: "none",
  toast: null,

  setView: (view, extra) =>
    set((state) => {
      const sameView = state.view === view && !extra;
      if (sameView) return { drawer: false };
      return {
        view,
        ...(extra?.libraryFocus !== undefined ? { libraryFocus: extra.libraryFocus } : {}),
        ...(extra?.selectedMood !== undefined ? { selectedMood: extra.selectedMood } : {}),
        ...(extra?.selectedArtist !== undefined ? { selectedArtist: extra.selectedArtist } : {}),
        ...(extra?.selectedAlbum !== undefined ? { selectedAlbum: extra.selectedAlbum } : {}),
        drawer: false,
        past: [...state.past, captureSnapshot(state)].slice(-24),
        future: [],
      };
    }),
  goBack: () =>
    set((state) => {
      const prev = state.past[state.past.length - 1];
      if (!prev) return { drawer: false };
      return {
        view: prev.view,
        libraryFocus: prev.libraryFocus ?? null,
        selectedMood: prev.selectedMood ?? null,
        selectedArtist: prev.selectedArtist ?? null,
        selectedAlbum: prev.selectedAlbum ?? null,
        past: state.past.slice(0, -1),
        future: [captureSnapshot(state), ...state.future].slice(0, 24),
        drawer: false,
      };
    }),
  goForward: () =>
    set((state) => {
      const nextEntry = state.future[0];
      if (!nextEntry) return { drawer: false };
      return {
        view: nextEntry.view,
        libraryFocus: nextEntry.libraryFocus ?? null,
        selectedMood: nextEntry.selectedMood ?? null,
        selectedArtist: nextEntry.selectedArtist ?? null,
        selectedAlbum: nextEntry.selectedAlbum ?? null,
        future: state.future.slice(1),
        past: [...state.past, captureSnapshot(state)].slice(-24),
        drawer: false,
      };
    }),
  setDrawer: (drawer) => set({ drawer }),
  setQuery: (query) => set({ query }),
  setSearchScope: (searchScope) => set({ searchScope }),
  setLibraryFocus: (libraryFocus) => set({ libraryFocus }),
  setLibTab: (libTab) => set({ libTab }),
  openArtist: (artist) =>
    set((state) => ({
      view: "artist",
      selectedArtist: artist,
      drawer: false,
      past: [...state.past, captureSnapshot(state)].slice(-24),
      future: [],
    })),
  openAlbum: (album) =>
    set((state) => ({
      view: "album",
      selectedAlbum: album,
      drawer: false,
      past: [...state.past, captureSnapshot(state)].slice(-24),
      future: [],
    })),
  openMood: (moodId) =>
    set((state) => ({
      view: "mood",
      selectedMood: moodId,
      drawer: false,
      past: [...state.past, captureSnapshot(state)].slice(-24),
      future: [],
    })),

  setNowPlayingOpen: (nowPlayingOpen) => set({ nowPlayingOpen }),
  setNpFullscreen: (npFullscreen) => set({ npFullscreen }),
  setNpTab: (npTab) => set({ npTab }),
  setVideoMode: (videoMode) => set({ videoMode }),
  setAnimeStageOpen: (animeStageOpen) => set({ animeStageOpen }),
  setQueueDrawerOpen: (queueDrawerOpen) => set({ queueDrawerOpen }),
  openSettings: (tab) =>
    set((state) => ({
      settingsOpen: true,
      settingsTab: tab ?? state.settingsTab,
      drawer: false,
    })),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setSettingsTab: (settingsTab) => set({ settingsTab }),
  setSettingsQuery: (settingsQuery) => set({ settingsQuery }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setRecognizeOpen: (recognizeOpen) => set({ recognizeOpen }),
  setShowRemainingTime: (showRemainingTime) => set({ showRemainingTime }),
  setAbLoop: (patch) => set((state) => ({ abLoop: { ...state.abLoop, ...patch } })),
  clearAbLoop: () => set({ abLoop: { a: null, b: null, enabled: false } }),
  setSleepTimer: (sleepTimer) => set({ sleepTimer }),
  showToast: (toast) => set({ toast: { ...toast, id: toastSeq++ } }),
  clearToast: () => set({ toast: null }),
  setJamState: (jamRoom, jamRole) =>
    set((state) => ({
      jamRoom,
      jamRole: jamRole ?? (jamRoom ? state.jamRole : "none"),
    })),
}));

export function useCurrentTrack() {
  return usePlayer((state) => state.queue[state.index] ?? null);
}
