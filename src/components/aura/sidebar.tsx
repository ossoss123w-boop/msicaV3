import { useRef } from "react";
import {
  ArrowLeftRight,
  Compass,
  History,
  Home,
  Library,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Play,
  Radio,
  Settings,
  User,
} from "lucide-react";
import { BRAND } from "@/lib/brand";
import { tracksFrom } from "@/lib/catalog";
import { useAuthStore } from "@/lib/cloud-sync";
import { artwork, onArtworkError } from "@/lib/media";
import { playTrack } from "@/lib/playback";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type { AppView } from "@/lib/types";
import { Logo } from "./logo";
import { NewPlaylistButton } from "./playlist-dialog";

const NAV_ITEMS: { view: AppView; label: string; icon: typeof Home }[] = [
  { view: "home", label: "Inicio", icon: Home },
  { view: "explore", label: "Explorar", icon: Compass },
  { view: "library", label: "Biblioteca", icon: Library },
  { view: "transfer", label: "Transferir", icon: ArrowLeftRight },
  { view: "jam", label: "Escuchar juntos", icon: Radio },
  { view: "history", label: "Historial", icon: History },
  { view: "account", label: "Cuenta", icon: User },
];

export function Sidebar() {
  const view = usePlayer((state) => state.view);
  const focus = usePlayer((state) => state.libraryFocus);
  const setView = usePlayer((state) => state.setView);
  const setFocus = usePlayer((state) => state.setLibraryFocus);
  const openSettings = usePlayer((state) => state.openSettings);

  const userPlaylists = usePrefs((state) => state.userPlaylists);
  const pinnedIds = usePrefs((state) => state.pinnedPlaylistIds);
  const togglePinPlaylist = usePrefs((state) => state.togglePinPlaylist);
  const known = usePrefs((state) => state.known);
  const collapsed = usePrefs((state) => state.sidebarCollapsed);
  const sidebarWidth = usePrefs((state) => state.sidebarWidth);
  const updatePrefs = usePrefs((state) => state.updatePrefs);
  const cloudUser = useAuthStore((state) => state.user);

  const dragStartRef = useRef<{ x: number; w: number } | null>(null);

  const sortedPlaylists = [...userPlaylists].sort((a, b) => {
    const ap = pinnedIds.includes(a.id) ? 0 : 1;
    const bp = pinnedIds.includes(b.id) ? 0 : 1;
    return ap - bp;
  });

  function startResize(e: React.PointerEvent<HTMLDivElement>) {
    if (collapsed) return;
    e.preventDefault();
    dragStartRef.current = { x: e.clientX, w: sidebarWidth || 236 };
    const onMove = (ev: PointerEvent) => {
      if (!dragStartRef.current) return;
      const nextW = Math.min(340, Math.max(188, dragStartRef.current.w + (ev.clientX - dragStartRef.current.x)));
      updatePrefs({ sidebarWidth: nextW });
    };
    const onUp = () => {
      dragStartRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  return (
    <aside className={`side glass ${collapsed ? "is-collapsed" : ""}`} aria-label="Biblioteca">
      <div className={collapsed ? "flex flex-col items-center gap-1.5 w-full" : "flex items-center justify-between gap-1.5"}>
        <button
          type="button"
          className={collapsed ? "logo-row w-full justify-center" : "logo-row min-w-0 flex-1"}
          onClick={() => setView("home")}
          title={BRAND.name}
        >
          <span className="logo-badge" aria-hidden="true">
            <Logo className="logo-mark" />
          </span>
          <span className="logo-name truncate">{BRAND.name}</span>
        </button>
        <button
          type="button"
          className="icon-btn !w-8 !h-8 shrink-0 hidden md:grid"
          aria-label={collapsed ? "Expandir barra lateral" : "Contraer barra lateral"}
          title={collapsed ? "Expandir barra lateral" : "Contraer barra lateral"}
          onClick={() => updatePrefs({ sidebarCollapsed: !collapsed })}
        >
          {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
      </div>

      <nav className="nav-block" aria-label="Navegación principal">
        {NAV_ITEMS.map(({ view: v, label, icon: Icon }) => {
          const active =
            view === v ||
            (v === "library" && (view === "likes" || view === "albums" || view === "playlists" || view === "playlist" || view === "artist" || view === "album")) ||
            (v === "explore" && view === "mood");
          return (
            <button
              key={v}
              type="button"
              className={active ? "nav-item is-active" : "nav-item"}
              title={label}
              onClick={() => setView(v)}
            >
              <Icon />
              <span className="nav-label-text flex-1 truncate">{label}</span>
              {v === "account" ? (
                <span className="nav-label-text text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-[color-mix(in_oklab,var(--color-accent)_18%,transparent)] text-[var(--color-accent)] truncate max-w-[5.5rem]">
                  {cloudUser ? cloudUser.displayName.split(" ")[0] : "Entrar"}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      <div className="side-head">
        <p className="side-label">Tus listas</p>
        <NewPlaylistButton className="plus-btn" />
      </div>

      <div className="side-scroll flex-1">
        {sortedPlaylists.length === 0 ? (
          null
        ) : (
          sortedPlaylists.map((playlist) => {
            const items = tracksFrom(playlist.trackIds, known);
            const cover = items[0] ? artwork(items[0]) : null;
            const active = view === "playlist" && focus === playlist.id;
            const pinned = pinnedIds.includes(playlist.id);
            return (
              <div key={playlist.id} className={active ? "plist is-active group" : "plist group"}>
                <button
                  type="button"
                  className="plist-name flex items-center gap-2.5 py-1"
                  title={playlist.name}
                  onClick={() => setView("playlist", { libraryFocus: playlist.id })}
                >
                  {cover ? (
                    <img
                      className="plist-art"
                      src={cover}
                      alt={`Portada de la lista ${playlist.name}`}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={onArtworkError}
                    />
                  ) : (
                    <span className="plist-art" aria-hidden="true">
                      {playlist.name[0]?.toUpperCase() ?? "L"}
                    </span>
                  )}
                  <span className="plist-name">{playlist.name}</span>
                </button>
                {!collapsed ? (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      className={`plist-play ${pinned ? "!opacity-90 text-[var(--color-accent)]" : ""}`}
                      aria-label={pinned ? `Desfijar ${playlist.name}` : `Fijar ${playlist.name}`}
                      title={pinned ? "Desfijar" : "Fijar arriba"}
                      onClick={() => togglePinPlaylist(playlist.id)}
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>
                    {items[0] ? (
                      <button
                        type="button"
                        className="plist-play"
                        aria-label={`Reproducir ${playlist.name}`}
                        onClick={() => void playTrack(items[0]!, items)}
                      >
                        <Play />
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>

      <div className="pt-2 mt-2 border-t border-[color-mix(in_oklab,var(--color-fg)_10%,transparent)]">
        <button
          type="button"
          className="nav-item"
          title="Ajustes completos y temas"
          onClick={() => openSettings("themes")}
        >
          <Settings />
          <span className="nav-label-text">Ajustes y Temas</span>
        </button>
      </div>

      {!collapsed ? (
        <div
          className="side-resize-handle hidden md:block"
          role="separator"
          aria-orientation="vertical"
          aria-label="Cambiar ancho de barra lateral"
          onPointerDown={startResize}
        />
      ) : null}
    </aside>
  );
}
