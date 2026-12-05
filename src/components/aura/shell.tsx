import { useEffect, useRef, useState } from "react";
import { Compass, Download, Home, Library, RotateCcw, Upload } from "lucide-react";
import { saveLocalAudioFiles } from "@/lib/local-library";
import {
  addToQueueNext,
  next,
  prev,
  setVolume,
  syncAudioPrefsToEngines,
  togglePlay,
} from "@/lib/playback";
import { usePlayer } from "@/lib/player";
import { refreshExternalPipTheme } from "@/lib/pip-mini-player";
import { usePrefs } from "@/lib/prefs";
import { resolveFontStack, getThemePreset, resolvePresetAccent } from "@/lib/ytm-themes";
import { OfflineIndicator } from "@/components/pwa-controls";
import { Backdrop } from "./backdrop";
import { CommandPalette } from "./command-palette";
import { ExploreView, MoodView } from "./explore-view";
import { HomeView } from "./home-view";
import { JamView } from "./jam-view";
import {
  AlbumView,
  AlbumsView,
  ArtistView,
  HistoryView,
  LikesView,
  PlaylistDetail,
  PlaylistsGrid,
  UnifiedLibraryView,
} from "./library-view";
import { MiniPlayer } from "./mini-player";
import { NowPlayingOverlay } from "./now-playing-overlay";
import { OfflineToast } from "./offline-button";
import { OfflineView } from "./offline-view";
import { PlayerBar } from "./player-bar";
import { QueueDrawer } from "./queue-drawer";
import { RecognizeCard } from "./recognize-card";
import { SearchView } from "./search-view";
import { SettingsSheet } from "./settings-sheet";
import { Sidebar } from "./sidebar";
import { SplashIntro } from "./splash-intro";
import { Topbar } from "./topbar";
import { TransferView } from "./transfer-view";

const MOBILE_TABS = [
  { view: "home", label: "Inicio", icon: Home },
  { view: "explore", label: "Explorar", icon: Compass },
  { view: "library", label: "Biblioteca", icon: Library },
  { view: "offline", label: "Offline", icon: Download },
] as const;

export function Shell({ youtubeSlot }: { youtubeSlot?: React.ReactNode }) {
  const view = usePlayer((state) => state.view);
  const drawer = usePlayer((state) => state.drawer);
  const setView = usePlayer((state) => state.setView);
  const setDrawer = usePlayer((state) => state.setDrawer);
  const goBack = usePlayer((state) => state.goBack);
  const goForward = usePlayer((state) => state.goForward);
  const toast = usePlayer((state) => state.toast);
  const clearToast = usePlayer((state) => state.clearToast);

  const prefs = usePrefs();
  const [draggingAudio, setDraggingAudio] = useState(false);
  const bootedRef = useRef(false);

  // Sync theme, light/dark, radii, font, zoom, and DSP settings to DOM & audio engine
  useEffect(() => {
    const preset = getThemePreset(prefs.themeId);
    const root = document.documentElement;

    const systemLight =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: light)").matches;
    const isLight = prefs.themeMode === "light" || (prefs.themeMode === "system" && systemLight);
    root.classList.toggle("light", isLight);

    let accent = resolvePresetAccent(preset, isLight);
    if (prefs.accentSource === "custom" && prefs.customAccent) {
      accent = prefs.customAccent;
    }

    root.style.setProperty("--color-accent", accent);
    root.style.setProperty("--ytm-card-r", `${preset.cardRadius || 14}px`);
    root.style.setProperty("--ytm-panel-r", `${preset.panelRadius || 18}px`);
    root.style.setProperty("--ytm-search-r", `${preset.searchRadius ?? 999}px`);
    root.style.setProperty("--ytm-cover-r", `${preset.coverRadius || 14}px`);
    root.style.setProperty("--ytm-bar-r", preset.playerBar === "floating" ? "999px" : `${preset.panelRadius || 18}px`);
    root.style.setProperty(
      "--ytm-font",
      prefs.uiFont === "theme" ? resolveFontStack(preset.font) : resolveFontStack(prefs.uiFont),
    );
    root.style.setProperty("--ytm-sidebar-w", `${Math.max(188, Math.min(340, prefs.sidebarWidth || 236))}px`);
    root.style.fontSize = `${Math.max(80, Math.min(130, prefs.zoom || 100))}%`;

    const effectiveBlurPct = prefs.blur ? Math.max(0, Math.min(100, prefs.glassBlur ?? 50)) : 0;
    const glassBlurPx = Math.round((effectiveBlurPct / 100) * 32);
    const glassAlphaPct = Math.round(12 + (effectiveBlurPct / 100) * 66);
    const scrimTopPct = Math.round(14 + (effectiveBlurPct / 100) * 28);
    const scrimBotPct = Math.round(32 + (effectiveBlurPct / 100) * 38);
    root.style.setProperty("--ytm-glass-blur", `${glassBlurPx}px`);
    root.style.setProperty("--ytm-glass-alpha", `${glassAlphaPct}%`);
    root.style.setProperty("--ytm-image-scrim-top", `${scrimTopPct}%`);
    root.style.setProperty("--ytm-image-scrim-bot", `${scrimBotPct}%`);

    root.dataset.barStyle = preset.playerBar;
    root.dataset.sidebarCollapsed = prefs.sidebarCollapsed ? "true" : "false";
    root.dataset.motion = prefs.motion ? "on" : "off";
    root.dataset.compact = prefs.compact ? "on" : "off";
    root.dataset.blur = effectiveBlurPct > 0 ? "on" : "off";
    refreshExternalPipTheme();
  }, [
    prefs.themeId,
    prefs.themeMode,
    prefs.accentSource,
    prefs.customAccent,
    prefs.uiFont,
    prefs.zoom,
    prefs.sidebarWidth,
    prefs.sidebarCollapsed,
    prefs.motion,
    prefs.compact,
    prefs.blur,
    prefs.glassBlur,
  ]);

  // Initial start page + audio engine sync
  useEffect(() => {
    if (!bootedRef.current) {
      bootedRef.current = true;
      if (prefs.startPage && prefs.startPage !== "home") {
        setView(prefs.startPage);
      }
    }
    syncAudioPrefsToEngines();
  }, [
    prefs.startPage,
    prefs.volume,
    prefs.muted,
    prefs.speed,
    prefs.keepPitch,
    prefs.transpose,
    prefs.reverb,
    prefs.reverbRoom,
    prefs.eqOn,
    prefs.eqGains,
    prefs.eqNoClip,
    prefs.normalize,
    prefs.crossfeed,
    prefs.mono,
    prefs.balance,
    prefs.logVolume,
    setView,
  ]);

  // Toast auto-dismiss
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(clearToast, toast.onUndo ? 5500 : 3200);
    return () => window.clearTimeout(t);
  }, [toast, clearToast]);

  // Global keyboard shortcuts (ytm-rs parity)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (e.key === "Escape") {
        const st = usePlayer.getState();
        if (st.commandPaletteOpen) st.setCommandPaletteOpen(false);
        else if (st.recognizeOpen) st.setRecognizeOpen(false);
        else if (st.settingsOpen) st.setSettingsOpen(false);
        else if (st.nowPlayingOpen) st.setNowPlayingOpen(false);
        else if (st.queueDrawerOpen) st.setQueueDrawerOpen(false);
        else if (st.drawer) st.setDrawer(false);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        usePlayer.getState().setCommandPaletteOpen(!usePlayer.getState().commandPaletteOpen);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "m") {
        e.preventDefault();
        usePrefs.getState().updatePrefs({ miniOpen: !usePrefs.getState().miniOpen });
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        usePlayer.getState().setView("library");
        window.setTimeout(() => document.getElementById("library-filter-input")?.focus(), 80);
        return;
      }

      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        goBack();
        return;
      }
      if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        goForward();
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          void next();
          return;
        }
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          void prev();
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setVolume(usePrefs.getState().volume + 5);
          return;
        }
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setVolume(usePrefs.getState().volume - 5);
          return;
        }
        if (e.key === "0") {
          e.preventDefault();
          usePrefs.getState().updatePrefs({ zoom: 100 });
          return;
        }
      }

      if (inInput) return;

      if (e.code === "Space") {
        e.preventDefault();
        void togglePlay();
      } else if (e.key.toLowerCase() === "l") {
        const st = usePlayer.getState();
        if (st.queue.length > 0) st.setNowPlayingOpen(!st.nowPlayingOpen);
      } else if (e.key.toLowerCase() === "q") {
        const st = usePlayer.getState();
        st.setQueueDrawerOpen(!st.queueDrawerOpen);
      } else if (e.key.toLowerCase() === "f" && usePlayer.getState().nowPlayingOpen) {
        if (!document.fullscreenElement) {
          void document.documentElement.requestFullscreen?.().catch(() => undefined);
        } else {
          void document.exitFullscreen?.().catch(() => undefined);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [goBack, goForward]);

  return (
    <>
      <Backdrop />
      <div
        className={drawer ? "app-shell is-drawer" : "app-shell"}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            setDraggingAudio(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setDraggingAudio(false);
          }
        }}
        onDrop={(e) => {
          setDraggingAudio(false);
          if (!e.dataTransfer.files?.length) return;
          const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("audio/") || /\.(mp3|m4a|wav|ogg|flac|aac)$/i.test(f.name));
          if (!files.length) return;
          e.preventDefault();
          void saveLocalAudioFiles(files).then((saved) => {
            if (saved.length > 0) {
              prefs.addLocalTracks(saved);
              for (const t of saved) addToQueueNext(t);
              usePlayer.getState().showToast({
                message: `${saved.length} pista(s) locales añadidas`,
                kind: "success",
              });
            }
          });
        }}
      >
        <a className="skip" href="#contenido">
          Ir al contenido
        </a>
        {drawer ? (
          <button
            type="button"
            className="drawer-scrim"
            aria-label="Cerrar menú"
            onClick={() => setDrawer(false)}
          />
        ) : null}

        <Sidebar />

        <div className="main-panel">
          <Topbar />
          <main id="contenido" className="main-scroll">
            {view === "home" ? <HomeView /> : null}
            {view === "explore" ? <ExploreView /> : null}
            {view === "mood" ? <MoodView /> : null}
            {view === "search" ? <SearchView /> : null}
            {view === "offline" ? <OfflineView /> : null}
            {view === "library" ? <UnifiedLibraryView /> : null}
            {view === "history" ? <HistoryView /> : null}
            {view === "likes" ? <LikesView /> : null}
            {view === "albums" ? <AlbumsView /> : null}
            {view === "playlists" ? <PlaylistsGrid /> : null}
            {view === "playlist" ? <PlaylistDetail /> : null}
            {view === "artist" ? <ArtistView /> : null}
            {view === "album" ? <AlbumView /> : null}
            {view === "transfer" ? <TransferView /> : null}
            {view === "jam" ? <JamView /> : null}
          </main>
        </div>

        <PlayerBar />

        <nav className="tab-bar glass" aria-label="Secciones">
          {MOBILE_TABS.map(({ view: target, label, icon: Icon }) => {
            const active =
              view === target ||
              (target === "library" &&
                (view === "likes" || view === "albums" || view === "playlists" || view === "playlist" || view === "transfer")) ||
              (target === "explore" && view === "mood");
            return (
              <button
                key={target}
                type="button"
                className={active ? "is-active" : undefined}
                onClick={() => setView(target)}
              >
                <Icon />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Overlays & Popups */}
      <QueueDrawer />
      <NowPlayingOverlay />
      <MiniPlayer />
      <CommandPalette />
      <RecognizeCard />
      <SettingsSheet />
      <OfflineIndicator />
      <OfflineToast />

      {toast ? (
        <div
          key={toast.id}
          className={`offline-pill glass ${toast.kind === "error" ? "is-error" : ""}`}
          role="status"
          aria-live="polite"
        >
          <span>{toast.message}</span>
          {toast.undoLabel && toast.onUndo ? (
            <button
              type="button"
              className="inline-flex items-center gap-1 ml-2 px-2 py-0.5 rounded-full bg-[var(--color-accent)] text-[var(--color-accent-fg)] text-xs font-bold"
              onClick={() => {
                toast.onUndo?.();
                clearToast();
              }}
            >
              <RotateCcw className="w-3 h-3" />
              <span>{toast.undoLabel}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {draggingAudio ? (
        <div className="fixed inset-0 z-[70] pointer-events-none bg-black/65 backdrop-blur-md grid place-items-center">
          <div className="panel p-8 text-center space-y-2 border-2 border-dashed border-[var(--color-accent)]">
            <Upload className="w-10 h-10 mx-auto text-[var(--color-accent)]" />
            <strong className="block text-lg font-bold">Suelta aquí tus archivos de audio</strong>
            <span className="block text-xs text-[var(--color-muted)]">Se guardarán Offline y se añadirán a la cola</span>
          </div>
        </div>
      ) : null}

      <SplashIntro />
      {youtubeSlot}
    </>
  );
}
