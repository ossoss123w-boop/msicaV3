import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Compass, Download, Home, Library, RotateCcw, Search, Upload } from "lucide-react";
import { saveLocalAudioFiles } from "@/lib/local-library";
import {
  addToQueueNext,
  next,
  prev,
  restoreLastPlayback,
  setVolume,
  syncAudioPrefsToEngines,
  togglePlay,
} from "@/lib/playback";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import { usePrivacyStore } from "@/lib/privacy-analytics";
import "@/lib/cloud-sync";
import { getSeoForView, normalizePathname, parsePathnameToView, viewToPathname } from "@/lib/routes";
import {
  getThemePreset,
  resolveContrastFg,
  resolveFontStack,
  resolvePresetAccent,
  resolveThemePlayerLayout,
} from "@/lib/ytm-themes";
import { OfflineIndicator } from "@/components/pwa-controls";
import { Backdrop } from "./backdrop";
import { BomboLyricsLayer } from "./bombo-lyrics";
import { CookieBanner } from "./cookie-banner";
import { HomeView } from "./home-view";
import { LegalFooter } from "./legal-footer";
import { MiniPlayer } from "./mini-player";
import { OfflineToast } from "./offline-button";
import { PlayerBar } from "./player-bar";
import { RightQueueRail } from "./right-queue-rail";
import { Sidebar } from "./sidebar";
import { SplashIntro } from "./splash-intro";
import { ThemeStageOverlay } from "./theme-stage-overlay";
import { Topbar } from "./topbar";

const ExploreView = lazy(() => import("./explore-view").then((m) => ({ default: m.ExploreView })));
const MoodView = lazy(() => import("./explore-view").then((m) => ({ default: m.MoodView })));
const SearchView = lazy(() => import("./search-view").then((m) => ({ default: m.SearchView })));
const OfflineView = lazy(() => import("./offline-view").then((m) => ({ default: m.OfflineView })));
const UnifiedLibraryView = lazy(() => import("./library-view").then((m) => ({ default: m.UnifiedLibraryView })));
const HistoryView = lazy(() => import("./library-view").then((m) => ({ default: m.HistoryView })));
const LikesView = lazy(() => import("./library-view").then((m) => ({ default: m.LikesView })));
const AlbumsView = lazy(() => import("./library-view").then((m) => ({ default: m.AlbumsView })));
const PlaylistsGrid = lazy(() => import("./library-view").then((m) => ({ default: m.PlaylistsGrid })));
const PlaylistDetail = lazy(() => import("./library-view").then((m) => ({ default: m.PlaylistDetail })));
const ArtistView = lazy(() => import("./library-view").then((m) => ({ default: m.ArtistView })));
const AlbumView = lazy(() => import("./library-view").then((m) => ({ default: m.AlbumView })));
const TransferView = lazy(() => import("./transfer-view").then((m) => ({ default: m.TransferView })));
const JamView = lazy(() => import("./jam-view").then((m) => ({ default: m.JamView })));
const AccountView = lazy(() => import("./account-view").then((m) => ({ default: m.AccountView })));
const PrivacyView = lazy(() => import("./legal-views").then((m) => ({ default: m.PrivacyView })));
const TermsView = lazy(() => import("./legal-views").then((m) => ({ default: m.TermsView })));
const NotFoundView = lazy(() => import("./legal-views").then((m) => ({ default: m.NotFoundView })));

const CommandPalette = lazy(() => import("./command-palette").then((m) => ({ default: m.CommandPalette })));
const FullscreenCinema = lazy(() =>
  import("./fullscreen-cinema").then((m) => ({ default: m.FullscreenCinema })),
);
const NowPlayingOverlay = lazy(() => import("./now-playing-overlay").then((m) => ({ default: m.NowPlayingOverlay })));
const QueueDrawer = lazy(() => import("./queue-drawer").then((m) => ({ default: m.QueueDrawer })));
const RecognizeCard = lazy(() => import("./recognize-card").then((m) => ({ default: m.RecognizeCard })));
const SettingsSheet = lazy(() => import("./settings-sheet").then((m) => ({ default: m.SettingsSheet })));

const MOBILE_TABS = [
  { view: "home", label: "Inicio", icon: Home },
  { view: "explore", label: "Explorar", icon: Compass },
  { view: "library", label: "Biblioteca", icon: Library },
  { view: "offline", label: "Offline", icon: Download },
] as const;

function upsertMetaTag(attr: "name" | "property", key: string, content: string) {
  if (typeof document === "undefined") return;
  let el = document.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function upsertCanonical(url: string) {
  if (typeof document === "undefined") return;
  let link = document.querySelector('link[rel="canonical"]');
  if (!link) {
    link = document.createElement("link");
    link.setAttribute("rel", "canonical");
    document.head.appendChild(link);
  }
  link.setAttribute("href", url);
}

function ViewFallback() {
  return (
    <div className="panel p-6 text-sm text-[var(--color-muted)]" role="status" aria-live="polite">
      Cargando sección…
    </div>
  );
}

export function Shell({ youtubeSlot }: { youtubeSlot?: React.ReactNode }) {
  const view = usePlayer((state) => state.view);
  const drawer = usePlayer((state) => state.drawer);
  const npFullscreen = usePlayer((state) => state.npFullscreen);
  const setNpFullscreen = usePlayer((state) => state.setNpFullscreen);
  const setView = usePlayer((state) => state.setView);
  const setDrawer = usePlayer((state) => state.setDrawer);
  const goBack = usePlayer((state) => state.goBack);
  const goForward = usePlayer((state) => state.goForward);
  const toast = usePlayer((state) => state.toast);
  const clearToast = usePlayer((state) => state.clearToast);
  const animeStageOpen = usePlayer((state) => state.animeStageOpen);

  const prefs = usePrefs();
  const [draggingAudio, setDraggingAudio] = useState(false);
  const bootedRef = useRef(false);
  const skipNextPushRef = useRef(false);
  const mainScrollRef = useRef<HTMLElement>(null);

  // Sync theme, light/dark, radii, font, zoom, and WCAG AA accent contrast to DOM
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

    const playerLayout = resolveThemePlayerLayout(preset, prefs.playerLayoutOverride);

    root.style.setProperty("--color-accent", accent);
    root.style.setProperty("--color-accent-fg", resolveContrastFg(accent));
    root.style.setProperty("--ytm-card-r", `${preset.cardRadius || 14}px`);
    root.style.setProperty("--ytm-panel-r", `${preset.panelRadius || 18}px`);
    root.style.setProperty("--ytm-search-r", `${preset.searchRadius ?? 999}px`);
    root.style.setProperty("--ytm-cover-r", `${preset.coverRadius || 14}px`);
    root.style.setProperty(
      "--ytm-bar-r",
      playerLayout === "capsule_float" || playerLayout === "minimal_island"
        ? "999px"
        : `${preset.panelRadius || 18}px`,
    );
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

    root.dataset.themeId = preset.id;
    root.dataset.playerLayout = playerLayout;
    root.dataset.rightRail = preset.rail ? "true" : "false";
    root.dataset.animeStage = animeStageOpen ? "true" : "false";
    root.dataset.barStyle =
      playerLayout === "capsule_float" || playerLayout === "minimal_island"
        ? "floating"
        : playerLayout === "docked" || playerLayout === "editorial_bar"
          ? "docked"
          : preset.playerBar;
    root.dataset.dynamicIsland = preset.dynamicIsland || playerLayout === "capsule_float" ? "true" : "false";
    root.dataset.sidebarCollapsed = prefs.sidebarCollapsed ? "true" : "false";
    root.dataset.motion = prefs.motion ? "on" : "off";
    root.dataset.compact = prefs.compact ? "on" : "off";
    root.dataset.blur = effectiveBlurPct > 0 ? "on" : "off";
  }, [
    prefs.themeId,
    prefs.themeMode,
    prefs.playerLayoutOverride,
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
    animeStageOpen,
  ]);

  // Initial URL route handling + playback resume + browser popstate listener
  useEffect(() => {
    if (!bootedRef.current) {
      bootedRef.current = true;
      restoreLastPlayback();
      usePrivacyStore.getState().recordSessionStart();

      const isHttp =
        typeof window !== "undefined" &&
        (window.location.protocol === "http:" || window.location.protocol === "https:");

      if (isHttp) {
        const pathname = normalizePathname(window.location.pathname);
        if (pathname !== "/" && pathname !== "/index.html") {
          const matched = parsePathnameToView(pathname);
          skipNextPushRef.current = true;
          usePlayer.setState({ view: matched });
        } else if (prefs.startPage && prefs.startPage !== "home") {
          setView(prefs.startPage);
        }
      } else if (prefs.startPage && prefs.startPage !== "home") {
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

  useEffect(() => {
    if (typeof window === "undefined") return;
    const isHttp = window.location.protocol === "http:" || window.location.protocol === "https:";
    if (!isHttp) return;

    const onPopState = () => {
      skipNextPushRef.current = true;
      usePlayer.setState({ view: parsePathnameToView(window.location.pathname) });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Sync URL, dynamic SEO title/meta tags, scroll top, and privacy-respecting page_view analytics
  useEffect(() => {
    const seo = getSeoForView(view);
    if (typeof document !== "undefined") {
      document.title = seo.title;
      upsertMetaTag("name", "description", seo.description);
      upsertMetaTag("name", "robots", seo.robots);
      upsertMetaTag("property", "og:title", seo.title);
      upsertMetaTag("property", "og:description", seo.description);
      upsertMetaTag("name", "twitter:title", seo.title);
      upsertMetaTag("name", "twitter:description", seo.description);
      if (typeof window !== "undefined" && (window.location.protocol === "http:" || window.location.protocol === "https:")) {
        const canonical = `${window.location.origin}${seo.canonicalPath}`;
        upsertCanonical(canonical);
        upsertMetaTag("property", "og:url", canonical);
      }
    }

    if (typeof window !== "undefined") {
      const isHttp = window.location.protocol === "http:" || window.location.protocol === "https:";
      const targetPath = viewToPathname(view);
      if (skipNextPushRef.current) {
        skipNextPushRef.current = false;
      } else if (isHttp && targetPath !== null && normalizePathname(window.location.pathname) !== targetPath) {
        window.history.pushState({ view }, "", targetPath);
      }
      usePrivacyStore
        .getState()
        .trackEvent("page_view", targetPath ?? (isHttp ? window.location.pathname : "/404"));
    }

    mainScrollRef.current?.scrollTo({ top: 0 });
  }, [view]);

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
        const priv = usePrivacyStore.getState();
        if (st.npFullscreen) {
          st.setNpFullscreen(false);
          if (document.fullscreenElement) {
            void document.exitFullscreen?.().catch(() => undefined);
          }
        } else if (priv.preferencesOpen) priv.closePreferences();
        else if (st.commandPaletteOpen) st.setCommandPaletteOpen(false);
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
      } else if (e.key.toLowerCase() === "f") {
        const st = usePlayer.getState();
        if (st.queue.length === 0) return;
        const nextFull = !st.npFullscreen;
        st.setNpFullscreen(nextFull);
        if (nextFull) {
          if (!document.fullscreenElement) {
            void document.documentElement.requestFullscreen?.().catch(() => undefined);
          }
        } else if (document.fullscreenElement) {
          void document.exitFullscreen?.().catch(() => undefined);
        }
      }
    };

    let wasNativeFull = Boolean(document.fullscreenElement);
    const onFullscreenChange = () => {
      const nowFull = Boolean(document.fullscreenElement);
      if (wasNativeFull && !nowFull && usePlayer.getState().npFullscreen) {
        usePlayer.getState().setNpFullscreen(false);
      }
      wasNativeFull = nowFull;
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
    };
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
          <main ref={mainScrollRef} id="contenido" className="main-scroll">
            <Suspense fallback={<ViewFallback />}>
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
              {view === "account" ? <AccountView /> : null}
              {view === "privacy" ? <PrivacyView /> : null}
              {view === "terms" ? <TermsView /> : null}
              {view === "not_found" ? <NotFoundView /> : null}
            </Suspense>
            <LegalFooter />
          </main>
        </div>

        <RightQueueRail />

        <PlayerBar />

        <nav className="tab-bar" aria-label="Secciones">
          <div className="convx-ios-tab-capsule">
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
          </div>
          <button
            type="button"
            className={`convx-ios-search-orb ${view === "search" ? "is-active" : ""}`}
            aria-label="Buscar canciones"
            aria-pressed={view === "search"}
            onClick={() => {
              setView("search");
              window.setTimeout(() => {
                const input = document.querySelector<HTMLInputElement>(".topbar .search-field input[type='search']");
                input?.focus();
              }, 80);
            }}
          >
            <Search />
          </button>
        </nav>
      </div>

      <BomboLyricsLayer />
      <ThemeStageOverlay />

      {/* Overlays & Popups */}
      <Suspense fallback={null}>
        <QueueDrawer />
        <NowPlayingOverlay />
        {npFullscreen ? (
          <FullscreenCinema
            onExitFullscreen={() => {
              setNpFullscreen(false);
              if (typeof document !== "undefined" && document.fullscreenElement) {
                void document.exitFullscreen?.().catch(() => undefined);
              }
            }}
          />
        ) : null}
        <CommandPalette />
        <RecognizeCard />
        <SettingsSheet />
      </Suspense>
      <MiniPlayer />
      <OfflineIndicator />
      <OfflineToast />
      <CookieBanner />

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
