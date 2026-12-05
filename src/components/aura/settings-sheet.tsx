import { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  Download,
  Eye,
  Film,
  Gamepad2,
  Globe,
  Headphones,
  Info,
  Keyboard,
  Link2,
  Mic2,
  Palette,
  PictureInPicture2,
  PlayCircle,
  Search,
  Sliders,
  Sparkles,
  ThumbsUp,
  User,
  Wrench,
  X,
} from "lucide-react";
import {
  APP_ICONS,
  EQ_BAND_LABELS,
  EQ_PRESETS,
  LYRIC_SOURCES,
  UI_FONTS,
  matchEqPresetId,
  type EqGains,
} from "@/lib/eq-presets";
import { artwork, onArtworkError } from "@/lib/media";
import { syncAudioPrefsToEngines } from "@/lib/playback";
import { toggleExternalMiniPlayer, useExternalPip } from "@/lib/pip-mini-player";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type {
  AccentSource,
  CrossfeedMode,
  LyricsFillMode,
  NormalizeMode,
  ReverbRoom,
  SceneId,
  SettingsTabId,
  ThemeMode,
} from "@/lib/types";
import { YTM_THEMES } from "@/lib/ytm-themes";

const SETTINGS_TABS: { id: SettingsTabId; label: string; icon: typeof Sliders; keywords: string }[] = [
  { id: "themes", label: "Temas", icon: Sparkles, keywords: "30 presets apple music fluent material espresso kawarp" },
  { id: "appearance", label: "Apariencia y Fondo", icon: Palette, keywords: "foto imagen fondo oscuro claro blur zoom fuente" },
  { id: "playback", label: "Reproducción", icon: PlayCircle, keywords: "autoplay crossfade reverb pitch velocidad gapless" },
  { id: "sound", label: "Sonido", icon: Headphones, keywords: "normalizar volumen logaritmico crossfeed mono balance dispositivo" },
  { id: "equalizer", label: "Ecualizador", icon: Sliders, keywords: "10 bandas graves agudos rock pop flat anticlipping" },
  { id: "lyrics", label: "Letras", icon: Mic2, keywords: "karaoke traduccion romanizacion offset lrclib" },
  { id: "videos", label: "Vídeos", icon: Film, keywords: "sponsorblock calidad portadas animadas luz ambiental" },
  { id: "ratings", label: "Valoraciones", icon: ThumbsUp, keywords: "explicito podcasts comentarios dislike mantener pulsado" },
  { id: "mini", label: "Mini reproductor", icon: PictureInPicture2, keywords: "flotante pastilla desenfoque" },
  { id: "icon", label: "Icono de la app", icon: Eye, keywords: "logo insignia badge" },
  { id: "account", label: "Cuenta", icon: User, keywords: "nombre estadisticas transferir" },
  { id: "connections", label: "Conexiones", icon: Link2, keywords: "lastfm listenbrainz stream deck playlists" },
  { id: "discord", label: "Discord RPC", icon: Gamepad2, keywords: "rich presence estado portada detalles" },
  { id: "general", label: "General", icon: Globe, keywords: "idioma inicio splash barra lateral notificaciones" },
  { id: "downloads", label: "Descargas Offline", icon: Download, keywords: "aac opus lrc carpeta sin datos" },
  { id: "shortcuts", label: "Atajos", icon: Keyboard, keywords: "teclado ctrl space" },
  { id: "advanced", label: "Avanzado", icon: Wrench, keywords: "red respaldo historial cache reset" },
  { id: "about", label: "Acerca de", icon: Info, keywords: "version motores creditos" },
];

const GRADIENT_SCENES: { id: SceneId; label: string }[] = [
  { id: "nocturno", label: "Nocturno" },
  { id: "bruma", label: "Bruma" },
  { id: "brasa", label: "Brasa" },
  { id: "niebla", label: "Niebla" },
  { id: "marea", label: "Marea" },
];

function compressBgPhoto(file: File) {
  return new Promise<string>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const max = 1400;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error("canvas"));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/jpeg", 0.74);
      URL.revokeObjectURL(url);
      if (data.length > 850_000) {
        reject(new Error("size"));
        return;
      }
      resolve(data);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("img"));
    };
    img.src = url;
  });
}

function SettingSwitch({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="toggle-row border-b border-[color-mix(in_oklab,var(--color-fg)_8%,transparent)]"
      aria-pressed={checked}
      onClick={() => onChange(!checked)}
    >
      <span className="min-w-0 pr-3">
        <strong className="text-sm">{label}</strong>
        {hint ? <span className="block text-xs text-[var(--color-muted)]">{hint}</span> : null}
      </span>
      <span className={checked ? "switch is-on" : "switch"} aria-hidden="true" />
    </button>
  );
}

function EqCurveSvg({ gains, enabled }: { gains: number[]; enabled: boolean }) {
  const w = 420;
  const h = 92;
  const pts = gains.map((g, i) => {
    const x = 18 + (i * (w - 36)) / Math.max(1, gains.length - 1);
    const y = h / 2 - (g / 12) * (h / 2 - 10);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-24 rounded-xl bg-black/25 border border-white/10">
      <line x1="0" y1={h / 2} x2={w} y2={h / 2} stroke="rgba(255,255,255,0.14)" strokeDasharray="4 4" />
      <polyline
        fill="none"
        stroke={enabled ? "var(--color-accent)" : "rgba(255,255,255,0.35)"}
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts.join(" ")}
      />
      {gains.map((g, i) => {
        const x = 18 + (i * (w - 36)) / Math.max(1, gains.length - 1);
        const y = h / 2 - (g / 12) * (h / 2 - 10);
        return <circle key={i} cx={x} cy={y} r="3.5" fill={enabled ? "var(--color-accent)" : "#888"} />;
      })}
    </svg>
  );
}

export function SettingsSheet() {
  const open = usePlayer((state) => state.settingsOpen);
  const setOpen = usePlayer((state) => state.setSettingsOpen);
  const tab = usePlayer((state) => state.settingsTab);
  const setTab = usePlayer((state) => state.setSettingsTab);
  const query = usePlayer((state) => state.settingsQuery);
  const setQuery = usePlayer((state) => state.setSettingsQuery);
  const setView = usePlayer((state) => state.setView);
  const showToast = usePlayer((state) => state.showToast);
  const currentTrack = useCurrentTrack();

  const prefs = usePrefs();
  const externalPip = useExternalPip();
  const [audioDevices, setAudioDevices] = useState<{ deviceId: string; label: string }[]>([]);
  const [bgUrlInput, setBgUrlInput] = useState("");
  const [bgError, setBgError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || tab !== "sound" || typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return;
    void navigator.mediaDevices
      .enumerateDevices()
      .then((list) => {
        const outs = list
          .filter((d) => d.kind === "audiooutput")
          .map((d, i) => ({ deviceId: d.deviceId || "default", label: d.label || `Salida de audio ${i + 1}` }));
        setAudioDevices(outs);
      })
      .catch(() => undefined);
  }, [open, tab]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filteredTabs = q
    ? SETTINGS_TABS.filter((t) => `${t.label} ${t.keywords}`.toLowerCase().includes(q))
    : SETTINGS_TABS;

  function patchAndSync(patch: Parameters<typeof prefs.updatePrefs>[0]) {
    prefs.updatePrefs(patch);
    window.setTimeout(syncAudioPrefsToEngines, 0);
  }

  return (
    <div className="dialog-overlay z-50" onClick={() => setOpen(false)}>
      <div
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Configuración completa"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Navigation Rail */}
        <aside className="border-r border-[color-mix(in_oklab,var(--color-fg)_12%,transparent)] flex flex-col min-h-0 bg-[color-mix(in_oklab,var(--color-glass)_45%,transparent)]">
          <div className="p-3 border-b border-[color-mix(in_oklab,var(--color-fg)_10%,transparent)] space-y-2">
            <div className="flex items-center justify-between">
              <strong className="text-sm font-bold tracking-tight">Configuración</strong>
              <button type="button" className="icon-btn !w-8 !h-8 md:hidden" aria-label="Cerrar" onClick={() => setOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="search-field glass !min-h-9 !px-2.5">
              <Search className="w-3.5 h-3.5" />
              <input
                type="search"
                className="!text-xs"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar ajuste..."
                aria-label="Buscar ajuste"
              />
            </div>
          </div>

          <nav className="flex md:flex-col overflow-x-auto md:overflow-y-auto p-2 gap-1 shrink-0 md:flex-1">
            {filteredTabs.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-left text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? "bg-[var(--color-accent)] text-[var(--color-accent-fg)]"
                      : "text-[var(--color-muted)] hover:bg-[color-mix(in_oklab,var(--color-fg)_8%,transparent)] hover:text-[var(--color-fg)]"
                  }`}
                  onClick={() => setTab(item.id)}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Right Panel Content */}
        <div className="flex flex-col min-h-0">
          <div className="p-4 border-b border-[color-mix(in_oklab,var(--color-fg)_10%,transparent)] flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold">{SETTINGS_TABS.find((t) => t.id === tab)?.label}</h2>
            <button type="button" className="icon-btn !w-9 !h-9" aria-label="Cerrar ajustes" onClick={() => setOpen(false)}>
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
            {/* 1. THEMES (30 Presets) */}
            {tab === "themes" ? (
              <div className="space-y-5">
                <div className="panel p-4 space-y-3">
                  <strong className="block text-sm font-bold">Color de acento y controles</strong>
                  <div className="flex flex-wrap items-center gap-2">
                    {(
                      [
                        { id: "theme", label: "Del tema" },
                        { id: "system", label: "Sistema" },
                        { id: "cover", label: "Portada" },
                        { id: "custom", label: "Personalizado" },
                      ] as const
                    ).map((src) => (
                      <button
                        key={src.id}
                        type="button"
                        className={`chip !min-h-8 text-xs ${
                          prefs.accentSource === src.id ? "!bg-[var(--color-accent)] !text-[var(--color-accent-fg)]" : ""
                        }`}
                        onClick={() => prefs.updatePrefs({ accentSource: src.id as AccentSource })}
                      >
                        {src.label}
                      </button>
                    ))}
                    {prefs.accentSource === "custom" ? (
                      <input
                        type="color"
                        value={prefs.customAccent}
                        onChange={(e) => prefs.updatePrefs({ customAccent: e.target.value })}
                        className="w-9 h-8 rounded cursor-pointer border-0 bg-transparent"
                        aria-label="Color personalizado"
                      />
                    ) : null}
                  </div>
                  <SettingSwitch
                    label="Controles del reproductor con color de acento"
                    checked={prefs.accentControls}
                    onChange={(v) => prefs.updatePrefs({ accentControls: v })}
                  />
                </div>

                <div>
                  <strong className="block text-sm font-bold mb-2.5">
                    30 temas completos de ytm-rs ({YTM_THEMES.length})
                  </strong>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {YTM_THEMES.map((preset) => {
                      const active = prefs.themeId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          className={`panel p-3 text-left flex flex-col gap-2 transition-all ${
                            active ? "ring-2 ring-[var(--color-accent)]" : "hover:border-[var(--color-accent)]"
                          }`}
                          onClick={() => prefs.updatePrefs({ themeId: preset.id })}
                        >
                          <div className="relative h-24 w-full rounded-lg overflow-hidden bg-black/40">
                            <img
                              className="w-full h-full object-cover"
                              src={`/themes/covers/${preset.id}.jpg`}
                              alt=""
                              onError={(e) => {
                                e.currentTarget.style.display = "none";
                              }}
                            />
                            <span
                              className="absolute top-2 right-2 w-4 h-4 rounded-full border border-white/40"
                              style={{ background: preset.accent.startsWith("#") ? preset.accent : "#ff2d55" }}
                            />
                            {active ? (
                              <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--color-accent)] text-[var(--color-accent-fg)]">
                                Activo
                              </span>
                            ) : null}
                          </div>
                          <div>
                            <strong className="block text-sm font-bold truncate">{preset.name}</strong>
                            <span className="block text-[11px] text-[var(--color-muted)] truncate">
                              {preset.creators.length ? `Por ${preset.creators.join(", ")}` : preset.source}
                            </span>
                            <p className="text-[11px] text-[var(--color-muted)] line-clamp-2 mt-0.5">{preset.blurb}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : null}

            {/* 2. APPEARANCE + PRESERVED CUSTOM BACKGROUND PHOTO */}
            {tab === "appearance" ? (
              <div className="space-y-5">
                {/* Preserved Custom Background Photo section */}
                <div className="panel p-4 space-y-3 border-[color-mix(in_oklab,var(--color-accent)_40%,transparent)]">
                  <div>
                    <strong className="block text-sm font-bold">Foto de fondo personalizada y escenas</strong>
                    <span className="block text-xs text-[var(--color-muted)]">
                      Sube una foto desde tu móvil o PC, pega una URL o elige uno de los fondos clásicos.
                    </span>
                  </div>

                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {GRADIENT_SCENES.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className={`swatch scene-${s.id} !h-14 ${prefs.scene === s.id ? "is-selected" : ""}`}
                        onClick={() => {
                          setBgError(null);
                          prefs.updatePrefs({ scene: s.id, flatBg: false });
                        }}
                      >
                        <span>{s.label}</span>
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="solid-btn cursor-pointer">
                      <span>Subir foto local</span>
                      <input
                        className="sr-file"
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (!f) return;
                          void compressBgPhoto(f)
                            .then((data) => {
                              prefs.updatePrefs({ imageUrl: data, scene: "image", flatBg: false });
                              setBgError(null);
                              showToast({ message: "Foto de fondo aplicada", kind: "success" });
                            })
                            .catch(() => setBgError("Imagen demasiado grande o incompatible."));
                        }}
                      />
                    </label>
                    {prefs.scene === "image" && prefs.imageUrl ? (
                      <button
                        type="button"
                        className="ghost-btn glass text-xs text-rose-400"
                        onClick={() => prefs.updatePrefs({ imageUrl: null, scene: "nocturno" })}
                      >
                        Quitar imagen
                      </button>
                    ) : null}
                  </div>

                  <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      try {
                        const parsed = new URL(bgUrlInput.trim());
                        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("proto");
                        prefs.updatePrefs({ imageUrl: parsed.href, scene: "image", flatBg: false });
                        setBgError(null);
                        setBgUrlInput("");
                      } catch {
                        setBgError("Introduce una URL válida (https://...)");
                      }
                    }}
                  >
                    <input
                      className="flex-1 rounded-xl px-3 py-2 text-xs bg-black/30 border border-white/15"
                      value={bgUrlInput}
                      onChange={(e) => setBgUrlInput(e.target.value)}
                      placeholder="https://... (URL de imagen)"
                      inputMode="url"
                    />
                    <button type="submit" className="solid-btn !min-h-9 text-xs">
                      Usar URL
                    </button>
                  </form>
                  {bgError ? <p className="form-error">{bgError}</p> : null}

                  {prefs.scene === "image" && prefs.imageUrl ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span>Desenfoque de foto</span>
                          <span className="font-mono">{prefs.bgImageBlur} px</span>
                        </div>
                        <input
                          type="range"
                          className="range"
                          min={0}
                          max={32}
                          value={prefs.bgImageBlur}
                          onChange={(e) => prefs.updatePrefs({ bgImageBlur: Number(e.target.value) })}
                        />
                      </div>
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span>Brillo / Opacidad de foto</span>
                          <span className="font-mono">{prefs.bgImageOpacity}%</span>
                        </div>
                        <input
                          type="range"
                          className="range"
                          min={20}
                          max={100}
                          value={prefs.bgImageOpacity}
                          onChange={(e) => prefs.updatePrefs({ bgImageOpacity: Number(e.target.value) })}
                        />
                      </div>
                    </div>
                  ) : null}
                </div>

                {/* Theme Mode Light / Dark / System + UI options */}
                <div className="panel p-4 space-y-3">
                  <div>
                    <strong className="block text-sm font-bold mb-2">Modo de color</strong>
                    <div className="flex gap-2">
                      {(
                        [
                          { id: "dark", label: "Oscuro" },
                          { id: "light", label: "Claro" },
                          { id: "system", label: "Sistema" },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`chip !min-h-8 text-xs flex-1 ${
                            prefs.themeMode === m.id ? "!bg-[var(--color-accent)] !text-[var(--color-accent-fg)]" : ""
                          }`}
                          onClick={() => prefs.updatePrefs({ themeMode: m.id as ThemeMode })}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-[var(--color-muted)] mb-1">Fuente de interfaz</label>
                      <select
                        className="w-full rounded-xl px-3 py-2 text-xs bg-black/30 border border-white/15"
                        value={prefs.uiFont}
                        onChange={(e) => prefs.updatePrefs({ uiFont: e.target.value })}
                      >
                        {UI_FONTS.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <div className="flex justify-between text-xs mb-1">
                        <span>Escala / Zoom</span>
                        <span className="font-mono">{prefs.zoom}%</span>
                      </div>
                      <input
                        type="range"
                        className="range"
                        min={80}
                        max={125}
                        step={5}
                        value={prefs.zoom}
                        onChange={(e) => prefs.updatePrefs({ zoom: Number(e.target.value) })}
                      />
                    </div>
                  </div>

                  <SettingSwitch label="Buscador centrado" checked={prefs.centeredSearch} onChange={(v) => prefs.updatePrefs({ centeredSearch: v })} />
                  <SettingSwitch label="Mostrar siempre el punto de la barra de progreso" checked={prefs.alwaysSeekKnob} onChange={(v) => prefs.updatePrefs({ alwaysSeekKnob: v })} />
                  <SettingSwitch label="Fondo dinámico animado (Kawarp)" checked={prefs.animBg} onChange={(v) => prefs.updatePrefs({ animBg: v })} />
                  <SettingSwitch label="Fondo color sólido plano" checked={prefs.flatBg} onChange={(v) => prefs.updatePrefs({ flatBg: v })} />
                  <div className="py-2 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <div>
                        <strong className="block text-sm font-semibold">Modo desenfocado (barra y paneles)</strong>
                        <span className="text-[var(--color-muted)]">0% deja el fondo totalmente nítido y transparente · 100% desenfoque máximo</span>
                      </div>
                      <span className="font-mono font-semibold text-[var(--color-accent)]">{prefs.glassBlur}%</span>
                    </div>
                    <input
                      type="range"
                      className="range"
                      aria-label="Modo desenfocado en barra y paneles"
                      min={0}
                      max={100}
                      step={1}
                      value={prefs.glassBlur}
                      style={{
                        background: `linear-gradient(to right, var(--color-accent) ${prefs.glassBlur}%, color-mix(in oklab, var(--color-fg) 22%, transparent) ${prefs.glassBlur}%)`,
                      }}
                      onChange={(e) => prefs.setGlassBlur(Number(e.target.value))}
                    />
                  </div>
                  <SettingSwitch label="Modo compacto" checked={prefs.compact} onChange={(v) => prefs.updatePrefs({ compact: v })} />
                  <SettingSwitch label="Pulso con la música" checked={prefs.pulseWithMusic} onChange={(v) => prefs.updatePrefs({ pulseWithMusic: v })} />
                  <SettingSwitch label="Visualizador de barras en Ahora suena" checked={prefs.visualizer} onChange={(v) => prefs.updatePrefs({ visualizer: v })} />
                  <SettingSwitch label="Atenuar portadas muy brillantes" checked={prefs.dimBrightCovers} onChange={(v) => prefs.updatePrefs({ dimBrightCovers: v })} />
                </div>
              </div>
            ) : null}

            {/* 3. PLAYBACK */}
            {tab === "playback" ? (
              <div className="panel p-4 space-y-2">
                <SettingSwitch label="Reproducción automática" hint="Sigue reproduciendo al terminar la cola" checked={prefs.autoplay} onChange={(v) => prefs.updatePrefs({ autoplay: v })} />
                <SettingSwitch label="Continuar cola al abrir la app" checked={prefs.pickUpQueue} onChange={(v) => prefs.updatePrefs({ pickUpQueue: v })} />
                <SettingSwitch label="Reanudar reproducción automática al abrir" checked={prefs.resumeOnOpen} onChange={(v) => prefs.updatePrefs({ resumeOnOpen: v })} />
                <SettingSwitch label="Aleatorio inteligente" checked={prefs.smartShuffle} onChange={(v) => prefs.updatePrefs({ smartShuffle: v })} />
                <SettingSwitch label="Reproducción sin pausas (Gapless)" checked={prefs.gapless} onChange={(v) => prefs.updatePrefs({ gapless: v })} />
                <SettingSwitch label="Fundido cruzado entre pistas (Crossfade)" checked={prefs.crossfade} onChange={(v) => prefs.updatePrefs({ crossfade: v })} />
                {prefs.crossfade ? (
                  <div className="py-2">
                    <div className="flex justify-between text-xs mb-1">
                      <span>Duración de crossfade</span>
                      <span className="font-mono">{prefs.crossfadeSecs}s</span>
                    </div>
                    <input type="range" className="range" min={1} max={12} value={prefs.crossfadeSecs} onChange={(e) => prefs.updatePrefs({ crossfadeSecs: Number(e.target.value) })} />
                  </div>
                ) : null}
                <SettingSwitch label="Crossfade también al saltar canción" checked={prefs.crossfadeSkips} onChange={(v) => prefs.updatePrefs({ crossfadeSkips: v })} />
                <SettingSwitch label="Saltar silencios" checked={prefs.skipSilence} onChange={(v) => prefs.updatePrefs({ skipSilence: v })} />
                <SettingSwitch label="Mantener pantalla encendida al reproducir" checked={prefs.keepScreenOn} onChange={(v) => patchAndSync({ keepScreenOn: v })} />

                <div className="pt-3 space-y-3">
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span>Velocidad de reproducción</span>
                      <span className="font-mono">{prefs.speed.toFixed(2)}x</span>
                    </div>
                    <input type="range" className="range" min={0.5} max={2} step={0.05} value={prefs.speed} onChange={(e) => patchAndSync({ speed: Number(e.target.value) })} />
                  </div>
                  <SettingSwitch label="Preservar tono original" checked={prefs.keepPitch} onChange={(v) => patchAndSync({ keepPitch: v })} />
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span>Reverb ({prefs.reverb}%)</span>
                      <select
                        className="bg-transparent text-xs"
                        value={prefs.reverbRoom}
                        onChange={(e) => patchAndSync({ reverbRoom: e.target.value as ReverbRoom })}
                      >
                        <option value="small">Sala pequeña</option>
                        <option value="medium">Media</option>
                        <option value="large">Grande</option>
                        <option value="hall">Auditorio</option>
                      </select>
                    </div>
                    <input type="range" className="range" min={0} max={100} value={prefs.reverb} onChange={(e) => patchAndSync({ reverb: Number(e.target.value) })} />
                  </div>
                </div>
              </div>
            ) : null}

            {/* 4. SOUND DSP */}
            {tab === "sound" ? (
              <div className="panel p-4 space-y-4">
                <div>
                  <label className="block text-xs text-[var(--color-muted)] mb-1">Normalización de volumen</label>
                  <select
                    className="w-full rounded-xl px-3 py-2 text-sm bg-black/30 border border-white/15"
                    value={prefs.normalize}
                    onChange={(e) => patchAndSync({ normalize: e.target.value as NormalizeMode })}
                  >
                    <option value="off">Desactivada</option>
                    <option value="normal">Normal (Equilibrada)</option>
                    <option value="quiet">Suave (Modo noche)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-[var(--color-muted)] mb-1">Crossfeed para auriculares</label>
                  <select
                    className="w-full rounded-xl px-3 py-2 text-sm bg-black/30 border border-white/15"
                    value={prefs.crossfeed}
                    onChange={(e) => patchAndSync({ crossfeed: e.target.value as CrossfeedMode })}
                  >
                    <option value="off">Desactivado</option>
                    <option value="light">Ligero</option>
                    <option value="medium">Medio</option>
                    <option value="strong">Fuerte</option>
                  </select>
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span>Balance Izquierda / Derecha</span>
                    <span className="font-mono">{prefs.balance === 0 ? "Centro" : prefs.balance > 0 ? `R +${Math.round(prefs.balance * 100)}%` : `L ${Math.round(prefs.balance * 100)}%`}</span>
                  </div>
                  <input type="range" className="range" min={-1} max={1} step={0.05} value={prefs.balance} onChange={(e) => patchAndSync({ balance: Number(e.target.value) })} />
                </div>

                {audioDevices.length > 0 ? (
                  <div>
                    <label className="block text-xs text-[var(--color-muted)] mb-1">Dispositivo de salida</label>
                    <select
                      className="w-full rounded-xl px-3 py-2 text-sm bg-black/30 border border-white/15"
                      value={prefs.outputDeviceId}
                      onChange={(e) => patchAndSync({ outputDeviceId: e.target.value })}
                    >
                      <option value="default">Predeterminado del sistema</option>
                      {audioDevices.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}

                <SettingSwitch label="Curva de volumen logarítmica" hint="Ajuste fino a volúmenes bajos" checked={prefs.logVolume} onChange={(v) => patchAndSync({ logVolume: v })} />
                <SettingSwitch label="Fundido suave al pausar" checked={prefs.pauseFade} onChange={(v) => prefs.updatePrefs({ pauseFade: v })} />
                <SettingSwitch label="Audio en alta calidad siempre que esté disponible" checked={prefs.highQuality} onChange={(v) => prefs.updatePrefs({ highQuality: v })} />
                <SettingSwitch label="Audio Mono" checked={prefs.mono} onChange={(v) => patchAndSync({ mono: v })} />
              </div>
            ) : null}

            {/* 5. EQUALIZER */}
            {tab === "equalizer" ? (
              <div className="panel p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <SettingSwitch label="Activar ecualizador gráfico de 10 bandas" checked={prefs.eqOn} onChange={(v) => patchAndSync({ eqOn: v })} />
                </div>

                <EqCurveSvg gains={prefs.eqGains} enabled={prefs.eqOn} />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <select
                    className="rounded-xl px-3 py-2 text-xs bg-black/30 border border-white/15"
                    value={matchEqPresetId(prefs.eqGains)}
                    onChange={(e) => {
                      const p = EQ_PRESETS.find((x) => x.id === e.target.value);
                      if (p) patchAndSync({ eqOn: true, eqGains: [...p.gains] as EqGains });
                    }}
                  >
                    <option value="custom">Personalizado</option>
                    {EQ_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="ghost-btn glass !min-h-8 text-xs"
                    onClick={() => patchAndSync({ eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] })}
                  >
                    Restablecer plano
                  </button>
                </div>

                <div className="grid grid-cols-5 sm:grid-cols-10 gap-2 pt-2">
                  {EQ_BAND_LABELS.map((label, idx) => (
                    <div key={label} className="flex flex-col items-center gap-1.5">
                      <span className="text-[11px] font-mono">
                        {prefs.eqGains[idx]! > 0 ? `+${prefs.eqGains[idx]}` : prefs.eqGains[idx]}
                      </span>
                      <input
                        type="range"
                        min={-12}
                        max={12}
                        step={0.5}
                        value={prefs.eqGains[idx]}
                        style={{ writingMode: "vertical-lr", direction: "rtl", height: "7.5rem" }}
                        onChange={(e) => {
                          const nextGains = [...prefs.eqGains] as EqGains;
                          nextGains[idx] = Number(e.target.value);
                          patchAndSync({ eqOn: true, eqGains: nextGains });
                        }}
                      />
                      <span className="text-[11px] text-[var(--color-muted)]">{label}Hz</span>
                    </div>
                  ))}
                </div>

                <SettingSwitch label="Evitar saturación (Limiter anticlipping)" checked={prefs.eqNoClip} onChange={(v) => patchAndSync({ eqNoClip: v })} />
              </div>
            ) : null}

            {/* 6. LYRICS */}
            {tab === "lyrics" ? (
              <div className="panel p-4 space-y-3">
                <SettingSwitch label="Mostrar romanización" checked={prefs.showRoman} onChange={(v) => prefs.updatePrefs({ showRoman: v })} />
                <SettingSwitch label="Mostrar traducción" checked={prefs.showTrans} onChange={(v) => prefs.updatePrefs({ showTrans: v })} />
                <SettingSwitch label="Cambios rápidos de línea" checked={prefs.quickLineChanges} onChange={(v) => prefs.updatePrefs({ quickLineChanges: v })} />
                <SettingSwitch label="Sincronización a alta frecuencia (60fps)" checked={prefs.highRefreshLyrics} onChange={(v) => prefs.updatePrefs({ highRefreshLyrics: v })} />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <div>
                    <label className="block text-xs text-[var(--color-muted)] mb-1">Modo de relleno karaoke</label>
                    <select
                      className="w-full rounded-xl px-3 py-2 text-xs bg-black/30 border border-white/15"
                      value={prefs.lyricFillOverride}
                      onChange={(e) => prefs.updatePrefs({ lyricFillOverride: e.target.value as "theme" | LyricsFillMode })}
                    >
                      <option value="theme">Según tema</option>
                      <option value="sweep">Barrido gradiente (Sweep)</option>
                      <option value="word">Por palabra</option>
                      <option value="line">Por línea</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-[var(--color-muted)] mb-1">Grosor de letra</label>
                    <select
                      className="w-full rounded-xl px-3 py-2 text-xs bg-black/30 border border-white/15"
                      value={prefs.lyricWeight}
                      onChange={(e) => prefs.updatePrefs({ lyricWeight: e.target.value as typeof prefs.lyricWeight })}
                    >
                      <option value="regular">Regular</option>
                      <option value="medium">Medio</option>
                      <option value="semibold">Semibold</option>
                      <option value="bold">Negrita (Bold)</option>
                      <option value="extra_bold">Extra Negrita</option>
                    </select>
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span>Escala de fuente de letra</span>
                    <span className="font-mono">{Math.round(prefs.lyricScale * 100)}%</span>
                  </div>
                  <input type="range" className="range" min={0.75} max={1.6} step={0.05} value={prefs.lyricScale} onChange={(e) => prefs.updatePrefs({ lyricScale: Number(e.target.value) })} />
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span>Desfase global de sincronización</span>
                    <span className="font-mono">{prefs.lyricOffsetMs} ms</span>
                  </div>
                  <input type="range" className="range" min={-2000} max={2000} step={50} value={prefs.lyricOffsetMs} onChange={(e) => prefs.updatePrefs({ lyricOffsetMs: Number(e.target.value) })} />
                </div>

                <div className="pt-2">
                  <strong className="block text-xs uppercase tracking-wider text-[var(--color-muted)] mb-2">
                    Proveedores de letras
                  </strong>
                  <div className="space-y-1.5">
                    {LYRIC_SOURCES.map((s) => {
                      const enabled = !prefs.disabledLyricSources.includes(s.id);
                      return (
                        <SettingSwitch
                          key={s.id}
                          label={s.label}
                          checked={enabled}
                          onChange={(on) => {
                            const next = on
                              ? prefs.disabledLyricSources.filter((x) => x !== s.id)
                              : [...prefs.disabledLyricSources, s.id];
                            prefs.updatePrefs({ disabledLyricSources: next });
                          }}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : null}

            {/* 7. VIDEOS */}
            {tab === "videos" ? (
              <div className="panel p-4 space-y-2">
                <SettingSwitch label="Priorizar versiones oficiales en audio sobre videoclips" checked={prefs.songsNotVideos} onChange={(v) => prefs.updatePrefs({ songsNotVideos: v })} />
                <SettingSwitch label="Mostrar pestaña Vídeo en Ahora suena" checked={prefs.showVideos} onChange={(v) => prefs.updatePrefs({ showVideos: v })} />
                <SettingSwitch label="SponsorBlock automático (saltar intros y patrocinadores)" checked={prefs.sponsorblock} onChange={(v) => prefs.updatePrefs({ sponsorblock: v })} />
                <SettingSwitch label="Portadas animadas" checked={prefs.animatedCovers} onChange={(v) => prefs.updatePrefs({ animatedCovers: v })} />
                <SettingSwitch label="Luz ambiental de vídeo" checked={prefs.ambientLight} onChange={(v) => prefs.updatePrefs({ ambientLight: v })} />
                <SettingSwitch label="Ocultar videoclips del buscador principal" checked={prefs.hideSearchVideos} onChange={(v) => prefs.updatePrefs({ hideSearchVideos: v })} />
              </div>
            ) : null}

            {/* 8. RATINGS & CONTENT */}
            {tab === "ratings" ? (
              <div className="panel p-4 space-y-2">
                <SettingSwitch label="Ocultar canciones explícitas" checked={prefs.hideExplicit} onChange={(v) => prefs.updatePrefs({ hideExplicit: v })} />
                <SettingSwitch label="Mostrar pestaña de Pódcasts" checked={prefs.showPodcasts} onChange={(v) => prefs.updatePrefs({ showPodcasts: v })} />
                <SettingSwitch label="Mostrar pestaña de Comentarios en Ahora suena" checked={prefs.showComments} onChange={(v) => prefs.updatePrefs({ showComments: v })} />
                <SettingSwitch label="Modo restringido" checked={prefs.restrictedMode} onChange={(v) => prefs.updatePrefs({ restrictedMode: v })} />
                <SettingSwitch
                  label="Botón No me gusta en la barra inferior"
                  checked={prefs.ratingPrefs.playerDislike}
                  onChange={(v) => prefs.updatePrefs({ ratingPrefs: { ...prefs.ratingPrefs, playerDislike: v } })}
                />
                <SettingSwitch
                  label="Iconos de valoración en listas"
                  checked={prefs.ratingPrefs.listRatingIcons}
                  onChange={(v) => prefs.updatePrefs({ ratingPrefs: { ...prefs.ratingPrefs, listRatingIcons: v } })}
                />
                <SettingSwitch
                  label="Atenuar canciones marcadas como No me gusta"
                  checked={prefs.ratingPrefs.dimDisliked}
                  onChange={(v) => prefs.updatePrefs({ ratingPrefs: { ...prefs.ratingPrefs, dimDisliked: v } })}
                />
                <SettingSwitch
                  label="Saltar automáticamente pistas con No me gusta"
                  checked={prefs.ratingPrefs.skipDisliked}
                  onChange={(v) => prefs.updatePrefs({ ratingPrefs: { ...prefs.ratingPrefs, skipDisliked: v } })}
                />
                <SettingSwitch
                  label="Mantener pulsado para quitar de Me gusta"
                  hint="Evita quitar favoritos por toque accidental"
                  checked={prefs.ratingPrefs.holdToUnlike}
                  onChange={(v) => prefs.updatePrefs({ ratingPrefs: { ...prefs.ratingPrefs, holdToUnlike: v } })}
                />
              </div>
            ) : null}

            {/* 9. MINI PLAYER */}
            {tab === "mini" ? (
              <div className="panel p-4 space-y-3">
                <div className="p-3 rounded-xl bg-[color-mix(in_oklab,var(--color-accent)_12%,transparent)] border border-[color-mix(in_oklab,var(--color-accent)_32%,transparent)] flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <strong className="block text-sm font-bold">Flotar sobre otras páginas y apps (PiP)</strong>
                    <span className="block text-xs text-[var(--color-muted)]">
                      Mantiene este mini reproductor siempre visible aunque cambies de pestaña o abras Discord, Instagram u otras webs.
                    </span>
                  </div>
                  <button
                    type="button"
                    className="solid-btn !min-h-9 text-xs shrink-0"
                    onClick={() => void toggleExternalMiniPlayer()}
                  >
                    {externalPip.mode !== "closed" ? "Cerrar ventana flotante" : "Sacar fuera de la página"}
                  </button>
                </div>

                <SettingSwitch
                  label="Abrir automáticamente al cambiar de pestaña"
                  hint="Activa el Mini reproductor flotante al salir de la pestaña en Chrome"
                  checked={prefs.miniAutoPip}
                  onChange={(v) => prefs.updatePrefs({ miniAutoPip: v })}
                />
                <SettingSwitch label="Mostrar Mini reproductor flotante (Ctrl+M)" checked={prefs.miniOpen} onChange={(v) => prefs.updatePrefs({ miniOpen: v })} />
                <SettingSwitch label="Modo pastilla compacta" checked={prefs.miniPill} onChange={(v) => prefs.updatePrefs({ miniPill: v })} />
                <SettingSwitch label="Pastilla extendida (Anterior / Siguiente)" checked={prefs.miniPillExtended} onChange={(v) => prefs.updatePrefs({ miniPillExtended: v })} />
                <SettingSwitch label="Ocultar automáticamente si no hay canción" checked={prefs.miniAutohide} onChange={(v) => prefs.updatePrefs({ miniAutohide: v })} />
                <SettingSwitch label="Usar portada desenfocada de fondo" checked={prefs.miniCoverBg} onChange={(v) => prefs.updatePrefs({ miniCoverBg: v })} />
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span>Desenfoque del Mini reproductor</span>
                    <span className="font-mono">{prefs.miniCoverBlur} px</span>
                  </div>
                  <input type="range" className="range" min={0} max={32} value={prefs.miniCoverBlur} onChange={(e) => prefs.updatePrefs({ miniCoverBlur: Number(e.target.value) })} />
                </div>
                <button type="button" className="ghost-btn glass text-xs" onClick={() => prefs.updatePrefs({ miniPos: null })}>
                  Restablecer posición
                </button>
              </div>
            ) : null}

            {/* 10. APP ICON */}
            {tab === "icon" ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {APP_ICONS.map((icon) => {
                  const active = prefs.appIcon === icon.id;
                  return (
                    <button
                      key={icon.id}
                      type="button"
                      className={`panel p-4 flex flex-col items-center gap-2.5 text-center ${
                        active ? "ring-2 ring-[var(--color-accent)]" : ""
                      }`}
                      onClick={() => prefs.updatePrefs({ appIcon: icon.id })}
                    >
                      <img className="w-14 h-14 object-contain" src={icon.badgeUrl} alt="" />
                      <strong className="text-xs font-semibold">{icon.label}</strong>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {/* 11. ACCOUNT */}
            {tab === "account" ? (
              <div className="panel p-4 space-y-4">
                <div>
                  <label className="block text-xs text-[var(--color-muted)] mb-1">Nombre visible en tu perfil y Jam</label>
                  <input
                    className="w-full rounded-xl px-3 py-2 text-sm bg-black/30 border border-white/15"
                    value={prefs.accountName}
                    onChange={(e) => prefs.updatePrefs({ accountName: e.target.value })}
                    maxLength={40}
                  />
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-3 rounded-xl bg-white/5">
                    <strong className="block text-lg font-bold">{prefs.liked.length}</strong>
                    <span className="text-xs text-[var(--color-muted)]">Me gusta</span>
                  </div>
                  <div className="p-3 rounded-xl bg-white/5">
                    <strong className="block text-lg font-bold">{prefs.userPlaylists.length}</strong>
                    <span className="text-xs text-[var(--color-muted)]">Playlists</span>
                  </div>
                  <div className="p-3 rounded-xl bg-white/5">
                    <strong className="block text-lg font-bold">{prefs.offlineTrackIds.length + prefs.localTrackIds.length}</strong>
                    <span className="text-xs text-[var(--color-muted)]">Offline</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="solid-btn w-full"
                  onClick={() => {
                    setOpen(false);
                    setView("transfer");
                  }}
                >
                  <ArrowLeftRight className="w-4 h-4" />
                  <span>Transferir playlists desde otras plataformas</span>
                </button>
              </div>
            ) : null}

            {/* 12. CONNECTIONS */}
            {tab === "connections" ? (
              <div className="panel p-4 space-y-4">
                <div>
                  <label className="block text-xs text-[var(--color-muted)] mb-1">Usuario Last.fm</label>
                  <input
                    className="w-full rounded-xl px-3 py-2 text-sm bg-black/30 border border-white/15"
                    value={prefs.lastfmUser}
                    placeholder="Tu usuario de Last.fm"
                    onChange={(e) => prefs.updatePrefs({ lastfmUser: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs text-[var(--color-muted)] mb-1">Usuario ListenBrainz</label>
                  <input
                    className="w-full rounded-xl px-3 py-2 text-sm bg-black/30 border border-white/15"
                    value={prefs.listenbrainzUser}
                    placeholder="Usuario ListenBrainz"
                    onChange={(e) => prefs.updatePrefs({ listenbrainzUser: e.target.value })}
                  />
                </div>
                <SettingSwitch
                  label="Compatibilidad Stream Deck / Control externo"
                  checked={prefs.streamDeckEnabled}
                  onChange={(v) => prefs.updatePrefs({ streamDeckEnabled: v })}
                />
                <button
                  type="button"
                  className="solid-btn w-full"
                  onClick={() => {
                    setOpen(false);
                    setView("transfer");
                  }}
                >
                  <ArrowLeftRight className="w-4 h-4" />
                  <span>Abrir Transferidor multiplataforma</span>
                </button>
              </div>
            ) : null}

            {/* 13. DISCORD RICH PRESENCE */}
            {tab === "discord" ? (
              <div className="space-y-4">
                <div className="panel p-4 space-y-2">
                  <SettingSwitch
                    label="Activar estado Discord Rich Presence"
                    checked={prefs.discord.enabled}
                    onChange={(v) => prefs.updatePrefs({ discord: { ...prefs.discord, enabled: v } })}
                  />
                  <SettingSwitch
                    label="Mostrar portada de canción"
                    checked={prefs.discord.showCover}
                    onChange={(v) => prefs.updatePrefs({ discord: { ...prefs.discord, showCover: v } })}
                  />
                  <SettingSwitch
                    label="Mostrar artista"
                    checked={prefs.discord.showArtist}
                    onChange={(v) => prefs.updatePrefs({ discord: { ...prefs.discord, showArtist: v } })}
                  />
                  <SettingSwitch
                    label="Mostrar marcas de tiempo"
                    checked={prefs.discord.showTimestamps}
                    onChange={(v) => prefs.updatePrefs({ discord: { ...prefs.discord, showTimestamps: v } })}
                  />
                  <SettingSwitch
                    label="Botón Escuchar"
                    checked={prefs.discord.showListenButton}
                    onChange={(v) => prefs.updatePrefs({ discord: { ...prefs.discord, showListenButton: v } })}
                  />
                </div>

                {/* Live Discord RPC Preview */}
                <div className="panel p-4 bg-[#1e1f22] text-white border-white/10">
                  <span className="block text-[10px] font-bold uppercase tracking-widest text-[#b5bac1] mb-2">
                    Vista previa en Discord
                  </span>
                  <div className="flex items-center gap-3">
                    {prefs.discord.showCover && currentTrack ? (
                      <img
                        className="w-16 h-16 rounded-xl object-cover"
                        src={artwork(currentTrack)}
                        alt=""
                        referrerPolicy="no-referrer"
                        onError={onArtworkError}
                      />
                    ) : (
                      <img className="w-16 h-16 rounded-xl object-contain bg-black/40 p-2" src="/brand-mark.png" alt="" />
                    )}
                    <div className="min-w-0 flex-1 text-xs">
                      <strong className="block text-sm font-bold text-white truncate">
                        {currentTrack?.title ?? "BY MONTA"}
                      </strong>
                      {prefs.discord.showArtist ? (
                        <span className="block text-[#dbdee1] truncate">
                          {currentTrack?.artist ?? "Reproduciendo música"}
                        </span>
                      ) : null}
                      <span className="block text-[#949ba4] mt-0.5">
                        {prefs.discord.showTimestamps ? "01:12 / 03:20" : "Escuchando ahora"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {/* 14. GENERAL */}
            {tab === "general" ? (
              <div className="panel p-4 space-y-3">
                <div>
                  <label className="block text-xs text-[var(--color-muted)] mb-1">Página inicial al abrir</label>
                  <select
                    className="w-full rounded-xl px-3 py-2 text-sm bg-black/30 border border-white/15"
                    value={prefs.startPage}
                    onChange={(e) => prefs.updatePrefs({ startPage: e.target.value as typeof prefs.startPage })}
                  >
                    <option value="home">Inicio</option>
                    <option value="explore">Explorar</option>
                    <option value="library">Biblioteca</option>
                    <option value="offline">Offline</option>
                  </select>
                </div>
                <SettingSwitch label="Contraer barra lateral automáticamente" checked={prefs.sidebarCollapsed} onChange={(v) => prefs.updatePrefs({ sidebarCollapsed: v })} />
                <SettingSwitch label="Animación inicial BY MONTA al abrir" checked={prefs.splashOnOpen} onChange={(v) => prefs.updatePrefs({ splashOnOpen: v })} />
                <SettingSwitch
                  label="Notificaciones al cambiar de canción"
                  checked={prefs.songNotifications}
                  onChange={(v) => {
                    if (v && typeof Notification !== "undefined" && Notification.permission === "default") {
                      void Notification.requestPermission().catch(() => undefined);
                    }
                    prefs.updatePrefs({ songNotifications: v });
                  }}
                />
              </div>
            ) : null}

            {/* 15. DOWNLOADS (Offline) */}
            {tab === "downloads" ? (
              <div className="panel p-4 space-y-3">
                <div>
                  <label className="block text-xs text-[var(--color-muted)] mb-1">Formato preferido offline</label>
                  <select
                    className="w-full rounded-xl px-3 py-2 text-sm bg-black/30 border border-white/15"
                    value={prefs.downloadPrefs.format}
                    onChange={(e) =>
                      prefs.updatePrefs({
                        downloadPrefs: { ...prefs.downloadPrefs, format: e.target.value as "aac" | "opus" },
                      })
                    }
                  >
                    <option value="aac">AAC / M4A (Máxima compatibilidad móvil)</option>
                    <option value="opus">Opus (Máxima eficiencia de datos)</option>
                  </select>
                </div>
                <SettingSwitch
                  label="Guardar archivo de letra sincronizada (.lrc)"
                  checked={prefs.downloadPrefs.lyricsFile}
                  onChange={(v) => prefs.updatePrefs({ downloadPrefs: { ...prefs.downloadPrefs, lyricsFile: v } })}
                />
                <SettingSwitch
                  label="Organizar en carpetas por playlist"
                  checked={prefs.downloadPrefs.folderPerPlaylist}
                  onChange={(v) => prefs.updatePrefs({ downloadPrefs: { ...prefs.downloadPrefs, folderPerPlaylist: v } })}
                />
                <button
                  type="button"
                  className="solid-btn w-full"
                  onClick={() => {
                    setOpen(false);
                    setView("offline");
                  }}
                >
                  <Download className="w-4 h-4" />
                  <span>Ir a tu lista Offline ({prefs.offlineTrackIds.length + prefs.localTrackIds.length})</span>
                </button>
              </div>
            ) : null}

            {/* 16. SHORTCUTS */}
            {tab === "shortcuts" ? (
              <div className="panel p-4 divide-y divide-white/10 text-sm">
                {[
                  ["Reproducir / Pausar", "Space"],
                  ["Siguiente / Anterior", "Ctrl + → / ←"],
                  ["Subir / Bajar volumen", "Ctrl + ↑ / ↓"],
                  ["Paleta de comandos", "Ctrl + K"],
                  ["Pantalla Ahora suena y letras", "L"],
                  ["Abrir / cerrar cola", "Q"],
                  ["Mini reproductor", "Ctrl + M"],
                  ["Filtrar biblioteca", "Ctrl + Shift + F"],
                  ["Atrás / Adelante en historial", "Alt + ← / →"],
                  ["Pantalla completa", "F"],
                ].map(([action, keycap]) => (
                  <div key={action} className="py-2.5 flex items-center justify-between gap-4">
                    <span>{action}</span>
                    <kbd className="kbd">{keycap}</kbd>
                  </div>
                ))}
              </div>
            ) : null}

            {/* 17. ADVANCED */}
            {tab === "advanced" ? (
              <div className="panel p-4 space-y-3">
                <SettingSwitch
                  label="Usar respaldo de red en segundo plano"
                  checked={prefs.networkBackupStream}
                  onChange={(v) => prefs.updatePrefs({ networkBackupStream: v })}
                />
                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    className="ghost-btn glass text-xs"
                    onClick={() => {
                      prefs.clearSearchHistory();
                      showToast({ message: "Historial de búsqueda borrado", kind: "success" });
                    }}
                  >
                    Borrar historial de búsqueda
                  </button>
                  <button
                    type="button"
                    className="ghost-btn glass text-xs text-rose-400"
                    onClick={() => {
                      prefs.resetAudioSettings();
                      window.setTimeout(syncAudioPrefsToEngines, 0);
                      showToast({ message: "Ecualizador y DSP restablecidos", kind: "info" });
                    }}
                  >
                    Restablecer audio DSP y EQ
                  </button>
                </div>
              </div>
            ) : null}

            {/* 18. ABOUT */}
            {tab === "about" ? (
              <div className="panel p-5 space-y-3">
                <div className="flex items-center gap-3">
                  <img className="w-12 h-12 object-contain" src="/brand-mark.png" alt="" />
                  <div>
                    <strong className="block text-base font-bold">BY MONTA v3.0</strong>
                    <span className="block text-xs text-[var(--color-muted)]">
                      Arquitectura inspirada en ytm-rs con foto de fondo personalizada y transferidor multiplataforma.
                    </span>
                  </div>
                </div>
                <p className="text-xs text-[var(--color-muted)] leading-relaxed">
                  Motores activos: SoundCloud primario con respaldo instantáneo YouTube Music / Audius · Letras LRCLIB sincronizadas · SponsorBlock · Web Audio EQ 10 bandas · Reproducción Offline IndexedDB · Controles nativos en pantalla de bloqueo Android/iOS.
                </p>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
