import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Mic2, X } from "lucide-react";
import {
  FULLSCREEN_FONTS,
  FULLSCREEN_PRESETS,
  computeActiveWordIndex,
  resolveFullscreenFontStack,
  splitLineWords,
} from "@/lib/fullscreen-lyrics";
import { getLivePlaybackProgress, loadLyricsForCurrentTrack } from "@/lib/playback";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type { FullscreenFontId, FullscreenPresetId } from "@/lib/types";

type BomboLyricsConfig = {
  enabled: boolean;
  preset: FullscreenPresetId;
  font: FullscreenFontId;
};

const STORAGE_KEY = "bymonta-bombo-lyrics-v2";
const SYNC_EVENT = "bymonta-bombo-lyrics-change";

const PRESET_IDS = new Set<FullscreenPresetId>(FULLSCREEN_PRESETS.map((p) => p.id));
const FONT_IDS = new Set<FullscreenFontId>(FULLSCREEN_FONTS.map((f) => f.id));

const DEFAULT_CONFIG: BomboLyricsConfig = {
  enabled: false,
  preset: "constellation",
  font: "dm_sans",
};

function readConfig(): BomboLyricsConfig {
  if (typeof window === "undefined") return DEFAULT_CONFIG;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<BomboLyricsConfig>;
    const preset: FullscreenPresetId =
      parsed.preset && PRESET_IDS.has(parsed.preset) ? parsed.preset : DEFAULT_CONFIG.preset;
    const font: FullscreenFontId =
      parsed.font && FONT_IDS.has(parsed.font) ? parsed.font : DEFAULT_CONFIG.font;
    return {
      enabled: parsed.enabled === true,
      preset,
      font,
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

function writeConfig(cfg: BomboLyricsConfig) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    window.dispatchEvent(new Event(SYNC_EVENT));
  } catch {
    /* ignore quota errors */
  }
}

function useBomboLyricsConfig(): [BomboLyricsConfig, (patch: Partial<BomboLyricsConfig>) => void] {
  const [config, setConfig] = useState<BomboLyricsConfig>(readConfig);

  useEffect(() => {
    const onSync = () => setConfig(readConfig());
    window.addEventListener(SYNC_EVENT, onSync);
    window.addEventListener("storage", onSync);
    return () => {
      window.removeEventListener(SYNC_EVENT, onSync);
      window.removeEventListener("storage", onSync);
    };
  }, []);

  const updateConfig = (patch: Partial<BomboLyricsConfig>) => {
    const next = { ...readConfig(), ...patch };
    setConfig(next);
    writeConfig(next);
  };

  return [config, updateConfig];
}

export function BomboLyricsButton({ compact = false }: { compact?: boolean }) {
  const animeStageOpen = usePlayer((s) => s.animeStageOpen);
  const track = useCurrentTrack();
  const songLyricOffsets = usePrefs((s) => s.songLyricOffsets);
  const setSongLyricOffset = usePrefs((s) => s.setSongLyricOffset);
  const trackOffsetMs = track ? songLyricOffsets[track.id] ?? 0 : 0;
  const [config, updateConfig] = useBomboLyricsConfig();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!animeStageOpen) setOpen(false);
  }, [animeStageOpen]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  if (!animeStageOpen) return null;

  const panel =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={panelRef}
            data-testid="bombo-lyrics-panel"
            className="fixed bottom-24 sm:bottom-28 left-1/2 -translate-x-1/2 z-[60] w-[min(94vw,560px)] max-h-[76vh] overflow-y-auto rounded-2xl bg-[#141418]/95 backdrop-blur-xl border border-white/12 p-3.5 shadow-2xl text-white space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white/75">Interfaz</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="bombo-lyrics-enable-btn"
                  onClick={() => updateConfig({ enabled: !config.enabled })}
                  className={`py-1 px-2.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                    config.enabled
                      ? "bg-white text-black border-white"
                      : "bg-white/10 border-white/15 text-white/85 hover:bg-white/15"
                  }`}
                >
                  {config.enabled ? "Activadas" : "Activar"}
                </button>
                <button
                  type="button"
                  aria-label="Cerrar panel de letras"
                  onClick={() => setOpen(false)}
                  className="p-1 rounded-full text-white/60 hover:text-white hover:bg-white/10 transition cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {FULLSCREEN_PRESETS.map((opt) => {
                const active = config.preset === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`bombo-lyrics-preset-${opt.id}`}
                    onClick={() => updateConfig({ preset: opt.id, enabled: true })}
                    className={`px-3 py-2 rounded-xl border text-left transition cursor-pointer ${
                      active
                        ? "bg-white text-black border-white"
                        : "bg-white/[0.06] text-white border-white/10 hover:bg-white/[0.12]"
                    }`}
                  >
                    <strong className="block text-[12.5px] font-bold leading-snug">{opt.label}</strong>
                    <span
                      className={`block text-[10.5px] leading-snug mt-0.5 ${
                        active ? "text-black/75" : "text-white/60"
                      }`}
                    >
                      {opt.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="space-y-2 pt-1">
              <span className="block text-xs font-semibold text-white/75">Tipografía</span>
              <div className="flex flex-wrap gap-1.5">
                {FULLSCREEN_FONTS.map((opt) => {
                  const active = config.font === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`bombo-lyrics-font-${opt.id}`}
                      onClick={() => updateConfig({ font: opt.id, enabled: true })}
                      style={{ fontFamily: opt.stack }}
                      className={`py-1.5 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                        active
                          ? "bg-white text-black border-white"
                          : "bg-white/[0.08] text-white/90 border-white/10 hover:bg-white/[0.16]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {track ? (
              <div
                className="pt-2 border-t border-white/10 flex items-center justify-between gap-2 text-xs"
                data-testid="bombo-lyrics-sync-bar"
              >
                <span className="text-white/60">Sincronía:</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    data-testid="bombo-sync-m500"
                    className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                    onClick={() => setSongLyricOffset(track.id, trackOffsetMs - 500)}
                  >
                    -0.5s
                  </button>
                  <button
                    type="button"
                    data-testid="bombo-sync-m100"
                    className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                    onClick={() => setSongLyricOffset(track.id, trackOffsetMs - 100)}
                  >
                    -0.1s
                  </button>
                  <button
                    type="button"
                    data-testid="bombo-sync-reset"
                    className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white font-mono tabular-nums cursor-pointer"
                    title="Restablecer desfase"
                    onClick={() => setSongLyricOffset(track.id, 0)}
                  >
                    {trackOffsetMs >= 0 ? `+${trackOffsetMs}` : trackOffsetMs} ms
                  </button>
                  <button
                    type="button"
                    data-testid="bombo-sync-p100"
                    className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                    onClick={() => setSongLyricOffset(track.id, trackOffsetMs + 100)}
                  >
                    +0.1s
                  </button>
                  <button
                    type="button"
                    data-testid="bombo-sync-p500"
                    className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                    onClick={() => setSongLyricOffset(track.id, trackOffsetMs + 500)}
                  >
                    +0.5s
                  </button>
                </div>
              </div>
            ) : null}
          </div>,
          document.body,
        )
      : null;

  return (
    <div ref={wrapRef} className="relative inline-flex items-center">
      <button
        type="button"
        data-testid="bombo-lyrics-btn"
        aria-label="Letras en Bombo"
        aria-expanded={open}
        title="Letras en Bombo"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center justify-center rounded-full border transition cursor-pointer ${
          compact ? "w-10 h-10" : "w-9 h-9"
        } ${
          config.enabled
            ? "bg-rose-500/25 border-rose-400/55 text-rose-100 hover:bg-rose-500/35"
            : "bg-white/5 border-white/15 text-white/80 hover:bg-white/15 hover:text-white"
        }`}
      >
        <Mic2 className="w-4 h-4" />
      </button>
      {panel}
    </div>
  );
}

const VISUAL_LATENCY_LEAD_MS = 0;

export function BomboLyricsLayer() {
  const animeStageOpen = usePlayer((s) => s.animeStageOpen);
  const nowPlayingOpen = usePlayer((s) => s.nowPlayingOpen);
  const npFullscreen = usePlayer((s) => s.npFullscreen);
  const settingsOpen = usePlayer((s) => s.settingsOpen);
  const playing = usePlayer((s) => s.playing);
  const progress = usePlayer((s) => s.progress);
  const lyricsData = usePlayer((s) => s.lyricsData);
  const lyricsLoading = usePlayer((s) => s.lyricsLoading);
  const track = useCurrentTrack();

  const lyricOffsetMs = usePrefs((s) => s.lyricOffsetMs);
  const songLyricOffsets = usePrefs((s) => s.songLyricOffsets);
  const lineOffsetMs = usePrefs((s) => s.lineOffsetMs);
  const wordOffsetMs = usePrefs((s) => s.wordOffsetMs);
  const highRefreshLyrics = usePrefs((s) => s.highRefreshLyrics);

  const [config] = useBomboLyricsConfig();
  const [liveProgress, setLiveProgress] = useState(0);

  useEffect(() => {
    if (!animeStageOpen || !config.enabled || !track) return;
    if (!lyricsData && !lyricsLoading) {
      void loadLyricsForCurrentTrack();
    }
  }, [animeStageOpen, config.enabled, track, lyricsData, lyricsLoading]);

  useEffect(() => {
    setLiveProgress(getLivePlaybackProgress());
  }, [progress, track?.id, playing]);

  useEffect(() => {
    if (!animeStageOpen || !config.enabled || !playing) return;
    if (highRefreshLyrics && typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      let rafId = 0;
      const tick = () => {
        setLiveProgress(getLivePlaybackProgress());
        rafId = window.requestAnimationFrame(tick);
      };
      rafId = window.requestAnimationFrame(tick);
      return () => window.cancelAnimationFrame(rafId);
    }
    const timer = window.setInterval(() => {
      setLiveProgress(getLivePlaybackProgress());
    }, 60);
    return () => window.clearInterval(timer);
  }, [animeStageOpen, config.enabled, playing, highRefreshLyrics]);

  const synced = useMemo(() => lyricsData?.synced ?? [], [lyricsData]);

  if (!animeStageOpen || !config.enabled || !track || nowPlayingOpen || npFullscreen || settingsOpen) {
    return null;
  }

  const trackOffsetMs = songLyricOffsets[track.id] ?? 0;
  const effectiveMs = liveProgress * 1000 + lyricOffsetMs + trackOffsetMs + lineOffsetMs + VISUAL_LATENCY_LEAD_MS;

  let activeIdx = -1;
  for (let i = 0; i < synced.length; i += 1) {
    if ((synced[i]?.timeMs ?? 0) <= effectiveMs) {
      activeIdx = i;
    } else {
      break;
    }
  }

  const prevLine = activeIdx > 0 ? synced[activeIdx - 1] ?? null : null;
  const activeLine = activeIdx >= 0 ? synced[activeIdx] ?? null : synced[0] ?? null;
  const nextLine =
    activeIdx >= 0 && activeIdx + 1 < synced.length
      ? synced[activeIdx + 1] ?? null
      : activeIdx < 0 && synced.length > 1
        ? synced[1] ?? null
        : null;

  const activeWords = activeLine
    ? activeLine.words?.length
      ? activeLine.words.map((w) => w.text)
      : splitLineWords(activeLine.text)
    : [];

  const activeWordIdx =
    activeLine && activeWords.length > 0
      ? computeActiveWordIndex(
          activeWords,
          effectiveMs + wordOffsetMs,
          activeLine.timeMs,
          nextLine ? nextLine.timeMs : null,
          activeLine.words,
          activeLine.endTimeMs,
        )
      : -1;

  const fontStack = resolveFullscreenFontStack(config.font);

  const plainLines =
    !synced.length && lyricsData?.plain
      ? lyricsData.plain
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
          .slice(0, 4)
      : [];

  const renderPresetClass = () => {
    switch (config.preset) {
      case "neon_glow":
        return "uppercase tracking-wider";
      case "editorial_vintage":
        return "italic";
      case "constellation":
        return "font-light tracking-wide";
      default:
        return "";
    }
  };

  const renderWordClass = (isWordActive: boolean, isWordSung: boolean) => {
    switch (config.preset) {
      case "colorstyle_vocal":
        return isWordActive
          ? "text-white scale-[1.08] font-extrabold"
          : isWordSung
            ? "text-white/90"
            : "text-white/40";
      case "editorial_vintage":
        return isWordActive
          ? "text-amber-300 scale-[1.06] font-extrabold"
          : isWordSung
            ? "text-amber-100/85"
            : "text-white/40";
      case "neon_glow":
        return isWordActive
          ? "text-white scale-[1.08] font-black drop-shadow-[0_0_18px_rgba(255,255,255,0.85)]"
          : isWordSung
            ? "text-white/85"
            : "text-white/35";
      case "constellation":
        return isWordActive
          ? "text-white scale-[1.05] font-semibold drop-shadow-[0_0_16px_rgba(220,235,255,0.85)]"
          : isWordSung
            ? "text-white/85"
            : "text-white/38";
      default:
        return isWordActive
          ? "text-white scale-[1.05] font-extrabold"
          : isWordSung
            ? "text-white/85"
            : "text-white/45";
    }
  };

  return (
    <div
      className="fixed inset-0 z-[18] pointer-events-none flex items-center justify-center pb-28 sm:pb-24 px-6 lg:px-[16rem] bg-transparent"
      data-testid="bombo-lyrics-overlay"
      data-preset={config.preset}
      data-font={config.font}
    >
      <div
        className={`text-center mx-auto max-w-3xl flex flex-col gap-2.5 bg-transparent border-0 shadow-none ${renderPresetClass()}`}
        style={{ fontFamily: fontStack }}
      >
        {synced.length > 0 && activeLine ? (
          config.preset === "cinema_video" ? (
            <>
              {prevLine ? (
                <p className="text-lg sm:text-xl text-white/45 bg-transparent font-medium leading-snug">
                  {prevLine.text}
                </p>
              ) : null}
              <p className="text-3xl sm:text-5xl text-white bg-transparent font-extrabold leading-tight tracking-tight">
                {activeLine.text}
              </p>
              {nextLine ? (
                <p className="text-lg sm:text-xl text-white/50 bg-transparent font-medium leading-snug">
                  {nextLine.text}
                </p>
              ) : null}
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 bg-transparent">
                {activeWords.map((word, wIdx) => {
                  const isWordActive = wIdx === activeWordIdx;
                  const isWordSung = activeWordIdx !== -1 && wIdx < activeWordIdx;
                  return (
                    <span
                      key={`${wIdx}-${word}`}
                      className={`inline-block text-3xl sm:text-5xl leading-tight transition-all duration-150 bg-transparent ${renderWordClass(
                        isWordActive,
                        isWordSung,
                      )}`}
                    >
                      {word}
                    </span>
                  );
                })}
              </div>
              {nextLine ? (
                <p className="text-base sm:text-xl text-white/45 bg-transparent font-medium leading-snug mt-1">
                  {nextLine.text}
                </p>
              ) : null}
            </>
          )
        ) : plainLines.length > 0 ? (
          <div className="flex flex-col gap-1.5 bg-transparent">
            {plainLines.map((line, idx) => (
              <p
                key={`${idx}-${line.slice(0, 12)}`}
                className={`${idx === 0 ? "text-3xl sm:text-4xl font-extrabold text-white" : "text-lg sm:text-xl font-medium text-white/65"} bg-transparent`}
              >
                {line}
              </p>
            ))}
          </div>
        ) : (
          <p className="text-sm font-medium text-white/70 bg-transparent">
            {lyricsLoading ? "Cargando letras…" : "Sin letras disponibles para esta canción"}
          </p>
        )}
      </div>
    </div>
  );
}
