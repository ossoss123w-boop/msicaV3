import { useMemo, useState } from "react";
import { Command, Compass, Download, Home, Library, Moon, Palette, Play, Search, Sliders, Sun, X } from "lucide-react";
import { next, startSleepTimer, togglePlay } from "@/lib/playback";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type { SettingsTabId } from "@/lib/types";

type PaletteItem = {
  id: string;
  group: string;
  label: string;
  keywords?: string;
  icon: typeof Command;
  run: () => void;
};

const SETTINGS_ENTRIES: { tab: SettingsTabId; label: string; keywords: string }[] = [
  { tab: "playback", label: "Ajustes > Reproducción y ritmo", keywords: "autoplay crossfade reverb pitch velocidad" },
  { tab: "sound", label: "Ajustes > Sonido y DSP", keywords: "crossfeed mono balance normalizar dispositivo" },
  { tab: "equalizer", label: "Ajustes > Ecualizador 10 bandas", keywords: "eq graves bajos agudos rock pop flat" },
  { tab: "lyrics", label: "Ajustes > Letras karaoke", keywords: "traduccion romanizacion lrclib offset" },
  { tab: "videos", label: "Ajustes > Vídeos y SponsorBlock", keywords: "sponsorblock calidad portadas animadas" },
  { tab: "ratings", label: "Ajustes > Valoraciones y contenido", keywords: "explicito dislike mantener pulsado podcast" },
  { tab: "themes", label: "Ajustes > Temas (30 estilos)", keywords: "apple music fluent material espresso spicy kawarp" },
  { tab: "appearance", label: "Ajustes > Apariencia y foto de fondo", keywords: "foto imagen fondo oscuro claro blur zoom fuente" },
  { tab: "mini", label: "Ajustes > Mini reproductor", keywords: "mini pill flotante" },
  { tab: "icon", label: "Ajustes > Icono de la app", keywords: "badge logo icono" },
  { tab: "discord", label: "Ajustes > Discord Rich Presence", keywords: "discord estado rpc" },
  { tab: "connections", label: "Ajustes > Conexiones (Last.fm / ListenBrainz)", keywords: "lastfm listenbrainz streamdeck" },
  { tab: "downloads", label: "Ajustes > Descargas Offline", keywords: "aac opus lrc offline sin datos" },
  { tab: "shortcuts", label: "Ajustes > Atajos de teclado", keywords: "teclas shortcuts" },
];

export function CommandPalette() {
  const open = usePlayer((state) => state.commandPaletteOpen);
  const setOpen = usePlayer((state) => state.setCommandPaletteOpen);
  const setView = usePlayer((state) => state.setView);
  const openSettings = usePlayer((state) => state.openSettings);
  const playing = usePlayer((state) => state.playing);

  const userPlaylists = usePrefs((state) => state.userPlaylists);
  const themeMode = usePrefs((state) => state.themeMode);
  const updatePrefs = usePrefs((state) => state.updatePrefs);

  const [needle, setNeedle] = useState("");

  const items = useMemo<PaletteItem[]>(() => {
    const closeAnd = (fn: () => void) => () => {
      setOpen(false);
      setNeedle("");
      fn();
    };

    const list: PaletteItem[] = [
      { id: "nav-home", group: "Ir a", label: "Inicio", icon: Home, run: closeAnd(() => setView("home")) },
      { id: "nav-explore", group: "Ir a", label: "Explorar y novedades", icon: Compass, run: closeAnd(() => setView("explore")) },
      { id: "nav-lib", group: "Ir a", label: "Biblioteca", icon: Library, run: closeAnd(() => setView("library")) },
      { id: "nav-off", group: "Ir a", label: "Música Offline", icon: Download, run: closeAnd(() => setView("offline")) },
      { id: "nav-trans", group: "Ir a", label: "Transferir playlists (Spotify / YT / SoundCloud / Apple)", icon: Search, run: closeAnd(() => setView("transfer")) },
      { id: "nav-jam", group: "Ir a", label: "Escuchar juntos (Jam)", icon: Play, run: closeAnd(() => setView("jam")) },
      {
        id: "act-play",
        group: "Acciones",
        label: playing ? "Pausar reproducción" : "Reanudar reproducción",
        icon: Play,
        run: closeAnd(() => void togglePlay()),
      },
      { id: "act-next", group: "Acciones", label: "Siguiente canción", icon: Play, run: closeAnd(() => void next()) },
      {
        id: "act-mode",
        group: "Acciones",
        label: themeMode === "light" ? "Cambiar a modo Oscuro" : "Cambiar a modo Claro",
        icon: themeMode === "light" ? Moon : Sun,
        run: closeAnd(() => updatePrefs({ themeMode: themeMode === "light" ? "dark" : "light" })),
      },
      {
        id: "act-eq",
        group: "Acciones",
        label: "Abrir Ecualizador de 10 bandas",
        icon: Sliders,
        run: closeAnd(() => openSettings("equalizer")),
      },
      {
        id: "act-bg",
        group: "Acciones",
        label: "Cambiar foto de fondo y colores",
        icon: Palette,
        run: closeAnd(() => openSettings("appearance")),
      },
      {
        id: "act-sleep",
        group: "Acciones",
        label: "Activar temporizador de 30 minutos",
        icon: Moon,
        run: closeAnd(() => startSleepTimer("minutes", 30)),
      },
    ];

    for (const entry of SETTINGS_ENTRIES) {
      list.push({
        id: `set-${entry.tab}`,
        group: "Ajustes",
        label: entry.label,
        keywords: entry.keywords,
        icon: Sliders,
        run: closeAnd(() => openSettings(entry.tab)),
      });
    }

    for (const pl of userPlaylists) {
      list.push({
        id: `pl-${pl.id}`,
        group: "Tus playlists",
        label: pl.name,
        icon: Library,
        run: closeAnd(() => setView("playlist", { libraryFocus: pl.id })),
      });
    }

    return list;
  }, [playing, themeMode, userPlaylists, setOpen, setView, openSettings, updatePrefs]);

  if (!open) return null;

  const q = needle.trim().toLowerCase();
  const filtered = q
    ? items.filter((item) => `${item.label} ${item.group} ${item.keywords ?? ""}`.toLowerCase().includes(q))
    : items.slice(0, 14);

  return (
    <div
      className="dialog-overlay z-[60]"
      onClick={() => {
        setOpen(false);
        setNeedle("");
      }}
    >
      <div
        className="dialog-content glass !max-w-xl !p-0 overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label="Paleta de comandos"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-3.5 border-b border-[color-mix(in_oklab,var(--color-fg)_12%,transparent)] flex items-center gap-2.5">
          <Command className="w-4 h-4 text-[var(--color-accent)] shrink-0" />
          <input
            autoFocus
            className="flex-1 bg-transparent border-0 outline-none text-sm"
            placeholder="Ir a vista, abrir ajuste, playlist o acción..."
            value={needle}
            onChange={(e) => setNeedle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && filtered[0]) {
                e.preventDefault();
                filtered[0].run();
              }
            }}
          />
          <button
            type="button"
            className="icon-btn !w-8 !h-8"
            aria-label="Cerrar"
            onClick={() => {
              setOpen(false);
              setNeedle("");
            }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ul className="max-h-80 overflow-y-auto p-2 space-y-1">
          {filtered.length === 0 ? (
            <li className="p-4 text-center text-xs text-[var(--color-muted)]">Sin coincidencias para «{needle}».</li>
          ) : (
            filtered.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left hover:bg-[color-mix(in_oklab,var(--color-fg)_8%,transparent)]"
                    onClick={item.run}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 text-[var(--color-accent)] shrink-0" />
                      <span className="text-sm font-medium truncate">{item.label}</span>
                    </span>
                    <span className="text-[11px] text-[var(--color-muted)] shrink-0">{item.group}</span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
