import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Disc3,
  Heart,
  ListMusic,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { searchTracksApi } from "@/lib/api";
import { TRACKS } from "@/lib/catalog";
import {
  computeActiveWordIndex,
  findKeywordEmoji,
  formatClockDisplay,
  splitLineWords,
} from "@/lib/fullscreen-lyrics";
import { artwork, formatTime, onArtworkError } from "@/lib/media";
import {
  cycleRepeat,
  getLivePlaybackProgress,
  next,
  playIndex,
  playTrack,
  prev,
  togglePlay,
  toggleShuffle,
} from "@/lib/playback";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import {
  COLORSTYLE_FONTS,
  COLORSTYLE_PRESETS,
  MUSIC_SOURCE_OPTIONS,
  resolveColorstyleFontStack,
  resolveMusicSourceOption,
} from "@/lib/theme-stages";
import type { ColorstyleFontId, ColorstylePresetId, PreferredMusicSource, Track } from "@/lib/types";

function useLiveClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(t);
  }, []);
  return formatClockDisplay(now);
}

function SourceBadgeDot({ color, label }: { color: string; label: string }) {
  return (
    <span
      className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-black shrink-0 shadow-sm"
      style={{
        background: color === "#ffffff" ? "rgba(255,255,255,0.22)" : color,
        color: color === "#ffffff" ? "#ffffff" : "#ffffff",
      }}
      aria-hidden="true"
    >
      {label[0]}
    </span>
  );
}

export function ThemeStageOverlay() {
  const themeId = usePrefs((s) => s.themeId);
  const preferredMusicSource = usePrefs((s) => s.preferredMusicSource);
  const colorstylePreset = usePrefs((s) => s.colorstylePreset);
  const colorstyleFont = usePrefs((s) => s.colorstyleFont);
  const colorstyleAutoSync = usePrefs((s) => s.colorstyleAutoSync);
  const colorstyleShowClock = usePrefs((s) => s.colorstyleShowClock);
  const liked = usePrefs((s) => s.liked);
  const lyricOffsetMs = usePrefs((s) => s.lyricOffsetMs);
  const songLyricOffsets = usePrefs((s) => s.songLyricOffsets);
  const lineOffsetMs = usePrefs((s) => s.lineOffsetMs);
  const wordOffsetMs = usePrefs((s) => s.wordOffsetMs);
  const toggleLike = usePrefs((s) => s.toggleLike);
  const remember = usePrefs((s) => s.remember);
  const updatePrefs = usePrefs((s) => s.updatePrefs);

  const track = useCurrentTrack();
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const playing = usePlayer((s) => s.playing);
  const progress = usePlayer((s) => s.progress);
  const duration = usePlayer((s) => s.duration);
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const lyricsData = usePlayer((s) => s.lyricsData);
  const animeStageOpen = usePlayer((s) => s.animeStageOpen);
  const setAnimeStageOpen = usePlayer((s) => s.setAnimeStageOpen);
  const setNowPlayingOpen = usePlayer((s) => s.setNowPlayingOpen);
  const setNpFullscreen = usePlayer((s) => s.setNpFullscreen);
  const openSettings = usePlayer((s) => s.openSettings);
  const showToast = usePlayer((s) => s.showToast);

  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(min-width: 900px)").matches : true,
  );
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);
  const [queueCollapsed, setQueueCollapsed] = useState(false);
  const [dockQuery, setDockQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [selectedArtistName, setSelectedArtistName] = useState<string | null>(null);
  const [liveProgress, setLiveProgress] = useState(progress);

  const clock = useLiveClock();
  const menuWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 900px)");
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    setSourceMenuOpen(false);
    setStyleMenuOpen(false);
    setSearchOpen(false);
    setSelectedArtistName(null);
  }, [themeId]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!menuWrapRef.current?.contains(e.target as Node)) {
        setSourceMenuOpen(false);
        setStyleMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  // Search tracks inside Glass Dock Top Results sheet
  useEffect(() => {
    if (themeId !== "glass-dock") return;
    const q = dockQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setSearchLoading(false);
      setSelectedArtistName(null);
      return;
    }
    setSearchOpen(true);
    const controller = new AbortController();
    setSearchLoading(true);
    const timer = window.setTimeout(() => {
      void searchTracksApi(q, controller.signal)
        .then((res) => {
          remember(res.results);
          setSearchResults(res.results.slice(0, 14));
        })
        .catch(() => {
          if (!controller.signal.aborted) setSearchResults([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearchLoading(false);
        });
    }, 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [dockQuery, themeId, remember]);

  // High-frequency progress polling for Colorstyle kinetic word sync
  useEffect(() => {
    if (themeId !== "colorstyle-visual") return;
    setLiveProgress(getLivePlaybackProgress());
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      setLiveProgress(getLivePlaybackProgress());
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [themeId, playing, progress, track?.id]);

  const queueItems = queue.length > 0 ? queue : TRACKS.slice(0, 10);
  const activeTrack = track ?? queueItems[0]!;
  const isLiked = liked.includes(activeTrack.id);
  const max = Math.max(duration || activeTrack.duration || 1, 1);
  const ratio = Math.min(100, (progress / max) * 100);
  const activeSource = resolveMusicSourceOption(preferredMusicSource);

  const uniqueArtists = useMemo(() => {
    const map = new Map<string, Track[]>();
    for (const item of searchResults) {
      const name = item.artist.split(/[,&·]/)[0]?.trim() || item.artist;
      const list = map.get(name) ?? [];
      list.push(item);
      map.set(name, list);
    }
    return Array.from(map.entries())
      .map(([name, tracks]) => ({ name, tracks }))
      .slice(0, 6);
  }, [searchResults]);

  const artistSongs = useMemo(() => {
    if (!selectedArtistName) return [];
    const hit = uniqueArtists.find((a) => a.name === selectedArtistName);
    return hit?.tracks ?? searchResults;
  }, [selectedArtistName, uniqueArtists, searchResults]);

  if (!isDesktop || (themeId !== "glass-dock" && themeId !== "colorstyle-visual")) {
    return null;
  }

  /* =====================================================================
   * VIDEO 3: FLOATING GLASS DOCK & MUSIC SOURCE SWITCHER
   * ===================================================================== */
  if (themeId === "glass-dock") {
    return (
      <div className="theme-glass-dock-stage" data-testid="glass-dock-stage">
        {/* Top Centered Thin Live Clock */}
        <div className="gds-clock-wrap" aria-hidden="true">
          <span className="gds-clock-date">{clock.dateLabel}</span>
          <strong className="gds-clock-time">{clock.time}</strong>
        </div>

        {/* Top-right Settings / Themes quick switch button */}
        <div className="gds-top-actions">
          <button
            type="button"
            className="gds-pill-btn"
            aria-label="Configuración y temas"
            onClick={() => openSettings("themes")}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>Temas</span>
          </button>
        </div>

        {/* Left Floating Continue Playing Queue Card */}
        <aside className="gds-queue-card" aria-label="Continue Playing">
          <button
            type="button"
            className="gds-queue-header"
            onClick={() => setQueueCollapsed((v) => !v)}
          >
            <span className="flex items-center gap-2 min-w-0">
              <ListMusic className="w-4 h-4 text-white/75 shrink-0" />
              <span className="text-left min-w-0">
                <strong className="block text-xs font-bold text-white truncate">Continue Playing</strong>
                <span className="block text-[10px] text-white/55 truncate">
                  {activeTrack.artist} · {queueItems.length} temas
                </span>
              </span>
            </span>
            {queueCollapsed ? <ChevronDown className="w-3.5 h-3.5 text-white/70" /> : <ChevronUp className="w-3.5 h-3.5 text-white/70" />}
          </button>

          {!queueCollapsed ? (
            <div className="gds-queue-list">
              {queueItems.slice(0, 12).map((item, idx) => {
                const active = track ? item.id === track.id && idx === index : idx === 0;
                return (
                  <button
                    key={`${item.id}-${idx}`}
                    type="button"
                    className={`gds-queue-row ${active ? "is-active" : ""}`}
                    onClick={() =>
                      queue.length > 0 ? void playIndex(idx) : void playTrack(item, queueItems)
                    }
                  >
                    <img
                      src={artwork(item)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={onArtworkError}
                      className="w-8 h-8 rounded-md object-cover shrink-0"
                    />
                    <span className="min-w-0 flex-1 text-left">
                      <strong className="block text-xs font-semibold text-white truncate">{item.title}</strong>
                      <span className="block text-[10px] text-white/55 truncate">{item.artist}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </aside>

        {/* Centered Top Results / Artist Search Floating Card */}
        {searchOpen && dockQuery.trim().length >= 2 ? (
          <section className="gds-results-sheet" role="dialog" aria-label="Top Results">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/12">
              {selectedArtistName ? (
                <button
                  type="button"
                  className="text-xs font-semibold text-white/80 hover:text-white flex items-center gap-1"
                  onClick={() => setSelectedArtistName(null)}
                >
                  ← Top Results
                </button>
              ) : (
                <strong className="text-xs font-bold uppercase tracking-wider text-white/70">
                  Top Results
                </strong>
              )}
              <button
                type="button"
                className="gds-icon-sm"
                aria-label="Cerrar resultados"
                onClick={() => {
                  setSearchOpen(false);
                  setSelectedArtistName(null);
                }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {searchLoading ? (
              <p className="text-xs text-white/60 py-6 text-center">Buscando en {activeSource.label}…</p>
            ) : selectedArtistName ? (
              <div className="pt-3 grid grid-cols-[12rem_minmax(0,1fr)] gap-4 items-start">
                <div className="space-y-2.5">
                  <img
                    src={artwork(artistSongs[0] ?? activeTrack)}
                    alt={selectedArtistName}
                    onError={onArtworkError}
                    className="w-full aspect-square rounded-2xl object-cover shadow-xl"
                  />
                  <div>
                    <strong className="block text-base font-bold text-white truncate">{selectedArtistName}</strong>
                    <span className="block text-xs text-white/60">Artist · {artistSongs.length} canciones</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="flex-1 py-1.5 px-3 rounded-full bg-white text-black text-xs font-bold inline-flex items-center justify-center gap-1"
                      onClick={() => artistSongs[0] && void playTrack(artistSongs[0], artistSongs)}
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Play</span>
                    </button>
                    <button
                      type="button"
                      className="flex-1 py-1.5 px-3 rounded-full bg-white/14 text-white text-xs font-bold inline-flex items-center justify-center gap-1"
                      onClick={() => {
                        toggleShuffle();
                        if (artistSongs[0]) void playTrack(artistSongs[0], artistSongs);
                      }}
                    >
                      <Shuffle className="w-3.5 h-3.5" />
                      <span>Shuffle</span>
                    </button>
                  </div>
                </div>
                <div className="space-y-1 max-h-[16.5rem] overflow-y-auto pr-1">
                  <span className="block text-[11px] font-bold text-white/55 mb-1.5">Top Songs</span>
                  {artistSongs.map((hit) => (
                    <button
                      key={hit.id}
                      type="button"
                      className="w-full flex items-center gap-2.5 p-1.5 rounded-xl hover:bg-white/12 text-left transition-colors"
                      onClick={() => void playTrack(hit, artistSongs)}
                    >
                      <img
                        src={artwork(hit)}
                        alt=""
                        onError={onArtworkError}
                        className="w-9 h-9 rounded-lg object-cover shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <strong className="block text-xs font-semibold text-white truncate">{hit.title}</strong>
                        <span className="block text-[11px] text-white/55 truncate">{hit.artist}</span>
                      </span>
                      <span className="text-[11px] text-white/45 font-mono">{hit.duration ? formatTime(hit.duration) : ""}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="pt-3 space-y-4">
                <div className="grid grid-cols-4 gap-2.5">
                  {searchResults.slice(0, 4).map((hit) => (
                    <button
                      key={hit.id}
                      type="button"
                      className="p-2 rounded-xl bg-white/6 hover:bg-white/15 text-left transition-colors"
                      onClick={() => {
                        void playTrack(hit, searchResults);
                        setSearchOpen(false);
                      }}
                    >
                      <img
                        src={artwork(hit)}
                        alt=""
                        onError={onArtworkError}
                        className="w-full aspect-square rounded-lg object-cover mb-1.5"
                      />
                      <strong className="block text-xs font-semibold text-white truncate">{hit.title}</strong>
                      <span className="block text-[10px] text-white/55 truncate">{hit.artist}</span>
                    </button>
                  ))}
                </div>

                {uniqueArtists.length > 0 ? (
                  <div>
                    <strong className="block text-xs font-bold uppercase tracking-wider text-white/60 mb-2">
                      Artists
                    </strong>
                    <div className="flex items-center gap-3 overflow-x-auto pb-1">
                      {uniqueArtists.map((art) => (
                        <button
                          key={art.name}
                          type="button"
                          className="flex flex-col items-center gap-1.5 w-20 shrink-0 text-center group"
                          onClick={() => setSelectedArtistName(art.name)}
                        >
                          <img
                            src={artwork(art.tracks[0]!)}
                            alt={art.name}
                            onError={onArtworkError}
                            className="w-16 h-16 rounded-full object-cover border border-white/15 group-hover:scale-105 transition-transform"
                          />
                          <span className="text-[11px] font-medium text-white/85 truncate w-full">{art.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </section>
        ) : null}

        {/* Bottom Compact Floating Glass Dock + Source Switcher Menu */}
        <div ref={menuWrapRef} className="gds-dock-anchor">
          {sourceMenuOpen ? (
            <div className="gds-source-menu" role="menu" aria-label="Seleccionar proveedor de música">
              {MUSIC_SOURCE_OPTIONS.map((opt) => {
                const selected = preferredMusicSource === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    className={`gds-source-item ${selected ? "is-selected" : ""}`}
                    onClick={() => {
                      updatePrefs({ preferredMusicSource: opt.id as PreferredMusicSource });
                      setSourceMenuOpen(false);
                      showToast({
                        message: `Fuente cambiada a ${opt.label}`,
                        kind: "info",
                      });
                    }}
                  >
                    <SourceBadgeDot color={opt.accent} label={opt.label} />
                    <span className="flex-1 text-left font-medium">{opt.label}</span>
                    {selected ? <Check className="w-4 h-4 text-white shrink-0" /> : null}
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="gds-dock-pill" role="region" aria-label="Reproductor Glass Dock">
            {/* Source Switcher Trigger */}
            <button
              type="button"
              className="gds-source-trigger"
              aria-label={`Fuente musical: ${activeSource.label}`}
              aria-expanded={sourceMenuOpen}
              title={`Cambiar fuente (${activeSource.label})`}
              onClick={() => setSourceMenuOpen((v) => !v)}
            >
              <SourceBadgeDot color={activeSource.accent} label={activeSource.label} />
              <ChevronUp className="w-3 h-3 text-white/60" />
            </button>

            <button
              type="button"
              className="gds-icon-sm"
              aria-label="Anterior"
              onClick={() => void prev()}
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              type="button"
              className="gds-play-btn"
              aria-label={playing ? "Pausar" : "Reproducir"}
              onClick={() =>
                track ? void togglePlay() : void playTrack(activeTrack, queueItems)
              }
            >
              {playing ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
            </button>
            <button
              type="button"
              className="gds-icon-sm"
              aria-label="Siguiente"
              onClick={() => void next()}
            >
              <SkipForward className="w-4 h-4" />
            </button>

            {/* Center Track Chip */}
            <button
              type="button"
              className="gds-track-chip"
              onClick={() => setNowPlayingOpen(true)}
            >
              <img
                src={artwork(activeTrack)}
                alt=""
                onError={onArtworkError}
                className="w-8 h-8 rounded-md object-cover shrink-0"
              />
              <span className="min-w-0 flex-1 text-left">
                <strong className="block text-xs font-semibold text-white truncate">
                  {track ? track.title : activeTrack.title}
                </strong>
                <span className="block text-[10px] text-white/60 truncate">
                  {track ? track.artist : `Starting on ${activeSource.label}`}
                </span>
              </span>
            </button>

            {/* Inline Search Pill */}
            <label className="gds-search-box">
              <Search className="w-3.5 h-3.5 text-white/55 shrink-0" />
              <input
                type="search"
                value={dockQuery}
                onFocus={() => {
                  if (dockQuery.trim().length >= 2) setSearchOpen(true);
                }}
                onChange={(e) => setDockQuery(e.target.value)}
                placeholder="Search Music"
                aria-label="Search Music"
              />
            </label>

            <button
              type="button"
              className="gds-icon-sm"
              aria-label="Me gusta"
              onClick={() => toggleLike(activeTrack)}
            >
              <Heart className={`w-4 h-4 ${isLiked ? "fill-rose-500 text-rose-500" : ""}`} />
            </button>

            <button
              type="button"
              className={`bombo-btn !w-8 !h-8 ${animeStageOpen ? "is-active" : ""}`}
              aria-label="Animación 3D Anime (Bombo)"
              onClick={() => setAnimeStageOpen(!animeStageOpen)}
            >
              <span className="bombo-rim !w-5 !h-5" aria-hidden="true">
                <span className="bombo-head !w-2.5 !h-2.5" />
              </span>
            </button>

            <button
              type="button"
              className="gds-icon-sm"
              aria-label="Pantalla completa"
              onClick={() => setNpFullscreen(true)}
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>

            <div
              className="gds-progress-line"
              style={{ width: `${ratio}%` }}
              aria-hidden="true"
            />
          </div>
        </div>
      </div>
    );
  }

  /* =====================================================================
   * VIDEO 4: COLORSTYLE VISUAL + KINETIC LYRICS + STYLE/FONT DROPDOWN
   * ===================================================================== */
  const synced = lyricsData?.synced ?? [];
  const trackOffsetMs = songLyricOffsets[activeTrack.id] ?? 0;
  const effectiveMs = liveProgress * 1000 + lyricOffsetMs + trackOffsetMs + lineOffsetMs;
  let activeLineIdx = -1;
  for (let i = 0; i < synced.length; i += 1) {
    if ((synced[i]?.timeMs ?? 0) <= effectiveMs) activeLineIdx = i;
    else break;
  }
  const activeLine = activeLineIdx >= 0 ? synced[activeLineIdx] : synced[0];
  const nextLine = activeLineIdx >= 0 ? synced[activeLineIdx + 1] : synced[1];
  const nextLineStartMs = nextLine?.timeMs ?? null;
  const words = activeLine ? splitLineWords(activeLine.text) : splitLineWords(`${activeTrack.title} · ${activeTrack.artist}`);
  const activeWordIdx = activeLine
    ? computeActiveWordIndex(
        words,
        effectiveMs + wordOffsetMs,
        activeLine.timeMs,
        nextLineStartMs,
        activeLine.words,
        activeLine.endTimeMs,
      )
    : 0;
  const fontStack = resolveColorstyleFontStack(colorstyleFont);

  return (
    <div
      className={`theme-colorstyle-stage cs-style-${colorstylePreset}`}
      style={{ fontFamily: fontStack }}
      data-testid="colorstyle-visual-stage"
    >
      {/* Top Right Quick Settings / Theme Switcher */}
      <div className="gds-top-actions">
        <button
          type="button"
          className="gds-pill-btn"
          aria-label="Configuración y temas"
          onClick={() => openSettings("themes")}
        >
          <SlidersHorizontal className="w-4 h-4" />
          <span>Temas</span>
        </button>
      </div>

      {/* Centered Thin Clock (12:00 / 12:01 like Video 4) */}
      {colorstyleShowClock ? (
        <div className="cs-clock-top" aria-hidden="true">
          <span>{clock.time}</span>
        </div>
      ) : null}

      {/* Centered Giant Bold Kinetic Word-Pill Lyrics with Inline Keyword Emojis */}
      <div className="cs-lyrics-center">
        <div className="cs-words-wrap">
          {words.map((word, idx) => {
            const isActive = idx === activeWordIdx;
            const isSung = idx < activeWordIdx;
            const emoji = findKeywordEmoji(word);
            return (
              <span
                key={`${idx}-${word}`}
                className={`cs-word ${isActive ? "is-active" : isSung ? "is-sung" : "is-idle"}`}
              >
                {emoji ? <span className="cs-word-emoji" aria-hidden="true">{emoji}</span> : null}
                <span>{word}</span>
              </span>
            );
          })}
        </div>
        {nextLine?.text ? (
          <p className="cs-next-line">{nextLine.text}</p>
        ) : !track ? (
          <button
            type="button"
            className="mt-6 px-5 py-2.5 rounded-full bg-white text-black text-xs font-bold shadow-xl hover:scale-105 transition-transform"
            onClick={() => void playTrack(activeTrack, queueItems)}
          >
            Reproducir «{activeTrack.title}»
          </button>
        ) : null}
      </div>

      {/* Bottom Compact Transport Pill + Video 4 Vertical Style/Font Dropdown */}
      <div ref={menuWrapRef} className="cs-dock-anchor">
        {styleMenuOpen ? (
          <div className="cs-style-menu" role="menu" aria-label="Menú Colorstyle Visual">
            <div className="cs-menu-section">
              {COLORSTYLE_PRESETS.map((opt) => {
                const selected = colorstylePreset === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    className={`cs-menu-item ${selected ? "is-selected" : ""}`}
                    onClick={() => updatePrefs({ colorstylePreset: opt.id as ColorstylePresetId })}
                  >
                    <span className="w-4 inline-flex justify-center">
                      {selected ? <Check className="w-3.5 h-3.5" /> : null}
                    </span>
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="cs-menu-divider" />

            <button
              type="button"
              className="cs-menu-item"
              onClick={() => updatePrefs({ colorstyleShowClock: !colorstyleShowClock })}
            >
              <span className="w-4 inline-flex justify-center">
                {colorstyleShowClock ? <Check className="w-3.5 h-3.5" /> : null}
              </span>
              <span>Show Clock</span>
            </button>

            <div className="cs-menu-divider" />

            <div className="cs-menu-section">
              {COLORSTYLE_FONTS.map((fontOpt) => {
                const selected = colorstyleFont === fontOpt.id;
                return (
                  <button
                    key={fontOpt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    style={{ fontFamily: fontOpt.stack }}
                    className={`cs-menu-item ${selected ? "is-selected" : ""}`}
                    onClick={() => updatePrefs({ colorstyleFont: fontOpt.id as ColorstyleFontId })}
                  >
                    <span className="w-4 inline-flex justify-center">
                      {selected ? <Check className="w-3.5 h-3.5" /> : null}
                    </span>
                    <span>{fontOpt.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="cs-menu-divider" />

            <button
              type="button"
              className="cs-menu-item"
              onClick={() => updatePrefs({ colorstyleAutoSync: !colorstyleAutoSync })}
            >
              <span className="w-4 inline-flex justify-center">
                {colorstyleAutoSync ? <Check className="w-3.5 h-3.5" /> : null}
              </span>
              <span>Auto Sync</span>
            </button>
          </div>
        ) : null}

        <div className="cs-bottom-bar" role="region" aria-label="Controles Colorstyle Visual">
          <button
            type="button"
            className="gds-icon-sm"
            aria-label="Aleatorio"
            aria-pressed={shuffle}
            onClick={toggleShuffle}
          >
            <Shuffle className={`w-3.5 h-3.5 ${shuffle ? "text-amber-300" : ""}`} />
          </button>
          <button type="button" className="gds-icon-sm" aria-label="Anterior" onClick={() => void prev()}>
            <SkipBack className="w-4 h-4" />
          </button>
          <button
            type="button"
            className="gds-play-btn !w-8 !h-8"
            aria-label={playing ? "Pausar" : "Reproducir"}
            onClick={() => (track ? void togglePlay() : void playTrack(activeTrack, queueItems))}
          >
            {playing ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current ml-0.5" />}
          </button>
          <button type="button" className="gds-icon-sm" aria-label="Siguiente" onClick={() => void next()}>
            <SkipForward className="w-4 h-4" />
          </button>
          <button
            type="button"
            className="gds-icon-sm"
            aria-label="Repetir"
            aria-pressed={repeat !== "off"}
            onClick={cycleRepeat}
          >
            {repeat === "one" ? <Repeat1 className="w-3.5 h-3.5 text-amber-300" /> : <Repeat className="w-3.5 h-3.5" />}
          </button>

          <span className="h-4 w-px bg-white/15 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            className="cs-style-trigger"
            aria-expanded={styleMenuOpen}
            aria-label="Cambiar estilo y tipografía Colorstyle"
            onClick={() => setStyleMenuOpen((v) => !v)}
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-200" />
            <span>{COLORSTYLE_PRESETS.find((p) => p.id === colorstylePreset)?.label ?? "Colorstyle Visual"}</span>
            <ChevronUp className="w-3 h-3 opacity-70" />
          </button>

          <button
            type="button"
            className={`bombo-btn !w-8 !h-8 ${animeStageOpen ? "is-active" : ""}`}
            aria-label="Animación 3D Anime (Bombo)"
            onClick={() => setAnimeStageOpen(!animeStageOpen)}
          >
            <span className="bombo-rim !w-5 !h-5" aria-hidden="true">
              <span className="bombo-head !w-2.5 !h-2.5" />
            </span>
          </button>

          <button
            type="button"
            className="gds-icon-sm"
            aria-label="Abrir Ahora suena"
            onClick={() => setNowPlayingOpen(true)}
          >
            <Disc3 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
