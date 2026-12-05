import { useState } from "react";
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Command,
  Menu,
  Mic,
  PictureInPicture2,
  RotateCw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { BRAND } from "@/lib/brand";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import { PWAInstallButton } from "@/components/pwa-controls";
import { SettingsButton } from "./bg-dialog";
import { Logo } from "./logo";

const URL_HINT_RE = /(open\.spotify\.com|youtube\.com\/playlist|music\.youtube\.com|soundcloud\.com|music\.apple\.com|deezer\.com|tidal\.com)/i;

export function Topbar() {
  const query = usePlayer((state) => state.query);
  const view = usePlayer((state) => state.view);
  const drawer = usePlayer((state) => state.drawer);
  const past = usePlayer((state) => state.past);
  const future = usePlayer((state) => state.future);
  const setDrawer = usePlayer((state) => state.setDrawer);
  const setQuery = usePlayer((state) => state.setQuery);
  const setView = usePlayer((state) => state.setView);
  const goBack = usePlayer((state) => state.goBack);
  const goForward = usePlayer((state) => state.goForward);
  const openSettings = usePlayer((state) => state.openSettings);
  const setCommandPaletteOpen = usePlayer((state) => state.setCommandPaletteOpen);
  const setRecognizeOpen = usePlayer((state) => state.setRecognizeOpen);

  const centeredSearch = usePrefs((state) => state.centeredSearch);
  const miniOpen = usePrefs((state) => state.miniOpen);
  const recentSearches = usePrefs((state) => state.recentSearches);
  const pushSearchHistory = usePrefs((state) => state.pushSearchHistory);
  const clearSearchHistory = usePrefs((state) => state.clearSearchHistory);
  const updatePrefs = usePrefs((state) => state.updatePrefs);

  const [focused, setFocused] = useState(false);
  const hasUrlPaste = URL_HINT_RE.test(query);

  return (
    <header className={`topbar ${centeredSearch ? "is-centered" : ""}`}>
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="icon-btn menu-btn"
          aria-label="Abrir menú"
          aria-expanded={drawer}
          onClick={() => setDrawer(!drawer)}
        >
          <Menu />
        </button>

        <div className="nav-history flex items-center gap-0.5">
          <button
            type="button"
            className="icon-btn !w-9 !h-9"
            aria-label="Atrás (Alt+Izquierda)"
            disabled={past.length === 0}
            onClick={goBack}
          >
            <ChevronLeft />
          </button>
          <button
            type="button"
            className="icon-btn !w-9 !h-9"
            aria-label="Adelante (Alt+Derecha)"
            disabled={future.length === 0}
            onClick={goForward}
          >
            <ChevronRight />
          </button>
          <button
            type="button"
            className="icon-btn !w-9 !h-9 hidden lg:grid"
            aria-label="Actualizar vista"
            onClick={() => {
              if (view === "explore") {
                usePlayer.setState({ exploreData: null });
              } else {
                usePlayer.getState().showToast({ message: "Vista actualizada", kind: "info" });
              }
            }}
          >
            <RotateCw className="w-4 h-4" />
          </button>
        </div>

        <button type="button" className="brand-lockup" onClick={() => setView("home")}>
          <span className="logo-badge" aria-hidden="true">
            <Logo className="logo-mark" />
          </span>
          <span className="logo-name">{BRAND.name}</span>
        </button>
      </div>

      <form
        className="search-form relative"
        onSubmit={(event) => {
          event.preventDefault();
          if (hasUrlPaste) {
            setView("transfer");
            setFocused(false);
            return;
          }
          if (query.trim().length >= 2) {
            pushSearchHistory(query);
            setView("search");
            setFocused(false);
          }
        }}
      >
        <div className="search-field glass">
          <Search />
          <input
            type="search"
            value={query}
            placeholder="Buscar canciones, artistas, letras o pegar enlace..."
            aria-label="Buscar canciones o artistas"
            onFocus={() => setFocused(true)}
            onBlur={() => window.setTimeout(() => setFocused(false), 180)}
            onChange={(event) => {
              const next = event.target.value;
              setQuery(next);
              if (next.trim().length >= 2 && view !== "search" && !URL_HINT_RE.test(next)) {
                setView("search");
              }
            }}
          />
          {query ? (
            <button
              type="button"
              className="clear-btn"
              aria-label="Limpiar búsqueda"
              onClick={() => {
                setQuery("");
                if (view === "search") setView("home");
              }}
            >
              <X />
            </button>
          ) : (
            <button
              type="button"
              className="hidden sm:inline-flex items-center gap-1 text-[11px] text-[var(--color-muted)] hover:text-[var(--color-fg)] px-1.5 py-0.5 rounded bg-[color-mix(in_oklab,var(--color-fg)_8%,transparent)]"
              title="Paleta de comandos (Ctrl+K)"
              onClick={() => setCommandPaletteOpen(true)}
            >
              <Command className="w-3 h-3" />
              <span>K</span>
            </button>
          )}
        </div>

        {hasUrlPaste ? (
          <div className="absolute left-0 right-0 top-[calc(100%+0.4rem)] z-30 p-2.5 rounded-2xl popover-card !static !w-full mt-1.5 flex items-center justify-between gap-3">
            <span className="text-xs text-[var(--color-fg)] truncate">
              Enlace de playlist detectado — importa todas sus canciones aquí.
            </span>
            <button
              type="button"
              className="solid-btn !min-h-8 text-xs shrink-0"
              onMouseDown={(e) => {
                e.preventDefault();
                setView("transfer");
              }}
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>Ir a Transferir</span>
            </button>
          </div>
        ) : null}

        {focused && !query && recentSearches.length > 0 ? (
          <div className="absolute left-0 right-0 top-[calc(100%+0.4rem)] z-30 p-3 rounded-2xl glass bg-[color-mix(in_oklab,var(--color-ink)_94%,var(--color-glass)_6%)] border border-[color-mix(in_oklab,var(--color-fg)_14%,transparent)] shadow-2xl">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                Búsquedas recientes
              </span>
              <button
                type="button"
                className="text-xs text-[var(--color-muted)] hover:text-[var(--color-fg)]"
                onMouseDown={(e) => {
                  e.preventDefault();
                  clearSearchHistory();
                }}
              >
                Borrar todo
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {recentSearches.map((item) => (
                <button
                  key={item}
                  type="button"
                  className="chip !min-h-8 text-xs"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setQuery(item);
                    setView("search");
                    setFocused(false);
                  }}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </form>

      <div className="topbar-actions">
        <button
          type="button"
          className="icon-btn"
          title="Reconocer canción"
          aria-label="Reconocer canción"
          onClick={() => setRecognizeOpen(true)}
        >
          <Mic />
        </button>

        <button
          type="button"
          className="icon-btn hidden md:grid"
          title="Paleta de comandos (Ctrl+K)"
          aria-label="Paleta de comandos"
          onClick={() => setCommandPaletteOpen(true)}
        >
          <Command />
        </button>

        <button
          type="button"
          className="icon-btn hidden sm:grid"
          title="Mini reproductor (Ctrl+M)"
          aria-label="Mini reproductor"
          aria-pressed={miniOpen}
          onClick={() => updatePrefs({ miniOpen: !miniOpen })}
        >
          <PictureInPicture2 />
        </button>

        <PWAInstallButton />

        <SettingsButton />

        <button
          type="button"
          className="icon-btn"
          title="Configuración completa"
          aria-label="Configuración completa"
          onClick={() => openSettings()}
        >
          <SlidersHorizontal />
        </button>
      </div>
    </header>
  );
}
