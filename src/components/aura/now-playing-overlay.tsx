import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Disc3,
  Heart,
  ListMusic,
  Maximize,
  MessageSquare,
  Mic2,
  Minimize,
  MoreHorizontal,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Send,
  Settings2,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Tv,
  Volume2,
  VolumeX,
} from "lucide-react";
import { searchTracksApi } from "@/lib/api";
import { audioDsp } from "@/lib/audio-dsp";
import { artwork, formatTime, onArtworkError } from "@/lib/media";
import {
  clearUpcomingQueue,
  cycleRepeat,
  getLivePlaybackProgress,
  loadLyricsForCurrentTrack,
  next,
  playIndex,
  playTrack,
  prev,
  removeFromQueue,
  resolveTrackBackgroundVideo,
  seek,
  setVolume,
  shuffleUpcomingQueue,
  toggleMute,
  togglePlay,
  toggleShuffle,
} from "@/lib/playback";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import { HONEYPOT_FIELD_NAME, createCooldownGuard, isHoneypotFilled, validateCommentInput } from "@/lib/form-security";
import type { NpTab, Track } from "@/lib/types";
import { getLiquidGlassTheme, isLiquidGlassThemeId } from "@/lib/liquid-glass-themes";
import { getThemePreset } from "@/lib/ytm-themes";
import { LiquidGlassThemeLayer } from "./liquid-glass-layer";
import { OfflineDownloadButton } from "./offline-button";

const NP_TABS: { id: NpTab; label: string }[] = [
  { id: "lyrics", label: "Letras" },
  { id: "upnext", label: "A continuación" },
  { id: "related", label: "Similares" },
  { id: "comments", label: "Comentarios" },
  { id: "art", label: "Solo portada" },
];

export function NowPlayingOverlay() {
  const open = usePlayer((state) => state.nowPlayingOpen);
  const setOpen = usePlayer((state) => state.setNowPlayingOpen);
  const npTab = usePlayer((state) => state.npTab);
  const setNpTab = usePlayer((state) => state.setNpTab);
  const videoMode = usePlayer((state) => state.videoMode);
  const setVideoMode = usePlayer((state) => state.setVideoMode);
  const npFullscreen = usePlayer((state) => state.npFullscreen);
  const setNpFullscreen = usePlayer((state) => state.setNpFullscreen);
  const openSettings = usePlayer((state) => state.openSettings);
  const openArtist = usePlayer((state) => state.openArtist);

  const track = useCurrentTrack();
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const playing = usePlayer((state) => state.playing);
  const progress = usePlayer((state) => state.progress);
  const duration = usePlayer((state) => state.duration);
  const shuffle = usePlayer((state) => state.shuffle);
  const repeat = usePlayer((state) => state.repeat);
  const lyricsData = usePlayer((state) => state.lyricsData);
  const lyricsLoading = usePlayer((state) => state.lyricsLoading);

  const themeId = usePrefs((state) => state.themeId);
  const liquidGlassPref = usePrefs((state) => state.liquidGlassTheme);
  const liquidGlassActive = isLiquidGlassThemeId(liquidGlassPref) ? liquidGlassPref : null;
  const liquidGlassPreset = liquidGlassActive ? getLiquidGlassTheme(liquidGlassActive) : null;
  const visualizer = usePrefs((state) => state.visualizer);
  const dimBrightCovers = usePrefs((state) => state.dimBrightCovers);
  const showVideos = usePrefs((state) => state.showVideos);
  const showComments = usePrefs((state) => state.showComments);
  const lyricScale = usePrefs((state) => state.lyricScale);
  const lyricWeight = usePrefs((state) => state.lyricWeight);
  const lyricFillOverride = usePrefs((state) => state.lyricFillOverride);
  const lyricOffsetMs = usePrefs((state) => state.lyricOffsetMs);
  const songLyricOffsets = usePrefs((state) => state.songLyricOffsets);
  const lineOffsetMs = usePrefs((state) => state.lineOffsetMs);
  const highRefreshLyrics = usePrefs((state) => state.highRefreshLyrics);
  const setSongLyricOffset = usePrefs((state) => state.setSongLyricOffset);
  const liked = usePrefs((state) => state.liked);
  const toggleLike = usePrefs((state) => state.toggleLike);
  const customComments = usePrefs((state) => state.customComments);
  const addSongComment = usePrefs((state) => state.addSongComment);
  const updatePrefs = usePrefs((state) => state.updatePrefs);
  const remember = usePrefs((state) => state.remember);
  const volume = usePrefs((state) => state.volume);
  const muted = usePrefs((state) => state.muted);

  const [isMobileView, setIsMobileView] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 899px)").matches : false,
  );
  const [mobileDeck, setMobileDeck] = useState<"turntable" | "tabs">("turntable");
  const [visBars, setVisBars] = useState<number[]>(() => new Array(28).fill(0.12));
  const [liveProgress, setLiveProgress] = useState(progress);
  const [manualScroll, setManualScroll] = useState(false);
  const [relatedTracks, setRelatedTracks] = useState<Track[]>([]);
  const [relatedLoading, setRelatedLoading] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [commentHoneypot, setCommentHoneypot] = useState("");
  const [commentError, setCommentError] = useState<string | null>(null);
  const [commentCooldown] = useState(() => createCooldownGuard(1500));
  const [resolvedOverlayVideo, setResolvedOverlayVideo] = useState<{ videoId: string | null; streamUrl: string | null }>({
    videoId: null,
    streamUrl: null,
  });
  const [overlayMp4Failed, setOverlayMp4Failed] = useState(false);
  const overlayVideoRef = useRef<HTMLVideoElement>(null);
  const lyricsStageRef = useRef<HTMLDivElement>(null);
  const activeLineRef = useRef<HTMLButtonElement>(null);

  const preset = getThemePreset(themeId);
  const trackOffsetMs = track ? songLyricOffsets[track.id] ?? 0 : 0;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 899px)");
    const sync = () => setIsMobileView(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (open) setMobileDeck("turntable");
  }, [open]);

  // Resolve exact official music video when NowPlaying Vídeo toggle is active
  useEffect(() => {
    setOverlayMp4Failed(false);
    if (!open || !videoMode || !track) {
      setResolvedOverlayVideo({ videoId: null, streamUrl: null });
      return;
    }
    const controller = new AbortController();
    void resolveTrackBackgroundVideo(track, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setResolvedOverlayVideo(res);
      })
      .catch(() => {
        if (!controller.signal.aborted) setResolvedOverlayVideo({ videoId: null, streamUrl: null });
      });
    return () => controller.abort();
  }, [open, videoMode, track]);

  useEffect(() => {
    const vid = overlayVideoRef.current;
    if (!vid || !videoMode || !resolvedOverlayVideo.streamUrl || overlayMp4Failed) return;
    if (playing) {
      void vid.play().catch(() => undefined);
    } else {
      vid.pause();
    }
  }, [playing, videoMode, resolvedOverlayVideo.streamUrl, overlayMp4Failed]);

  // Sync live progress when paused or seeking
  useEffect(() => {
    setLiveProgress(getLivePlaybackProgress());
  }, [progress, track?.id, playing]);

  // High-frequency clock polling (60fps rAF or 180ms fallback) so lyrics highlight stays tight without store lag
  useEffect(() => {
    if (!open || npTab !== "lyrics" || !playing) return;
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
    }, 150);
    return () => window.clearInterval(timer);
  }, [open, npTab, playing, highRefreshLyrics]);

  const effectiveMs = liveProgress * 1000 + lyricOffsetMs + trackOffsetMs + lineOffsetMs;

  // Live audio visualizer bars
  useEffect(() => {
    if (!open || !visualizer) return;
    const timer = window.setInterval(() => {
      const { bars } = audioDsp.readVisualizer(playing);
      setVisBars(bars);
    }, 60);
    return () => window.clearInterval(timer);
  }, [open, visualizer, playing]);

  // Fetch related tracks when switching to "related" tab
  useEffect(() => {
    if (!open || npTab !== "related" || !track) return;
    setRelatedLoading(true);
    void searchTracksApi(`${track.artist} ${track.title}`.slice(0, 80))
      .then((res) => {
        remember(res.results);
        setRelatedTracks(res.results.filter((item) => item.id !== track.id).slice(0, 12));
      })
      .finally(() => setRelatedLoading(false));
  }, [open, npTab, track, remember]);

  // Determine active synced lyric line index
  const synced = lyricsData?.synced ?? [];
  let activeLineIdx = -1;
  for (let i = 0; i < synced.length; i += 1) {
    if ((synced[i]?.timeMs ?? 0) <= effectiveMs) {
      activeLineIdx = i;
    } else {
      break;
    }
  }

  // Smooth auto-scroll to active line unless paused by manual user scroll
  useEffect(() => {
    if (!open || npTab !== "lyrics" || manualScroll) return;
    activeLineRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [activeLineIdx, open, npTab, manualScroll]);

  useEffect(() => {
    setManualScroll(false);
  }, [track?.id]);

  if (!open || !track) return null;

  const isLiked = liked.includes(track.id);
  const max = Math.max(duration || track.duration || 0, 1);
  const ratio = Math.min(100, (progress / max) * 100);
  const showOverlayMp4 = videoMode && Boolean(resolvedOverlayVideo.streamUrl) && !overlayMp4Failed;
  const overlayYtId =
    videoMode && !showOverlayMp4
      ? resolvedOverlayVideo.videoId ?? (/^[A-Za-z0-9_-]{10,12}$/.test(track.id) ? track.id : null)
      : null;
  const weightMap: Record<string, number> = {
    light: 300,
    regular: 400,
    medium: 500,
    semibold: 600,
    bold: 700,
    extra_bold: 800,
  };
  const activeWeight = weightMap[lyricWeight] ?? 700;
  const fillMode = lyricFillOverride === "theme" ? preset.lyricFill : lyricFillOverride;
  const trackComments = customComments[track.id] ?? [];

  function toggleFullscreen() {
    const nextFull = !npFullscreen;
    setNpFullscreen(nextFull);
    if (typeof document === "undefined") return;
    if (nextFull) {
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen?.().catch(() => undefined);
      }
    } else if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => undefined);
    }
  }

  const showMobileTurntable = isMobileView && !videoMode && mobileDeck === "turntable";
  const shownVolume = muted ? 0 : volume;
  const activeLyricText =
    activeLineIdx >= 0
      ? synced[activeLineIdx]?.text ?? ""
      : synced[0]?.text ?? "";

  if (showMobileTurntable) {
    return (
      <div
        className={`np-overlay np-turntable-shell${liquidGlassPreset ? " np-overlay--lg" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label="Ahora suena — Tocadiscos"
      >
        {liquidGlassPreset ? (
          <LiquidGlassThemeLayer
            preset={liquidGlassPreset}
            coverUrl={track ? artwork(track) : null}
            playing={playing}
          />
        ) : null}
        <div
          className="np-turntable-bg"
          style={{ backgroundImage: `url(${JSON.stringify(artwork(track))})` }}
          aria-hidden="true"
        />

        {/* Top header */}
        <div className="relative z-10 flex items-center justify-between gap-2">
          <button
            type="button"
            className="icon-btn !w-11 !h-11 bg-white/10 text-white"
            aria-label="Cerrar tocadiscos"
            onClick={() => setOpen(false)}
          >
            <ChevronDown />
          </button>
          <span className="text-[11px] font-semibold tracking-widest uppercase text-white/65">
            Ahora suena
          </span>
          <button
            type="button"
            className="icon-btn !w-11 !h-11 bg-white/10 text-white"
            aria-label="Pantalla completa"
            onClick={toggleFullscreen}
          >
            <Maximize className="w-4 h-4" />
          </button>
        </div>

        {/* Spinning vinyl + articulated tonearm + right circular column */}
        <div className="relative z-10 flex-1 min-h-0 flex items-center justify-between gap-2 py-2">
          <div className="np-vinyl-stage">
            <div className={`np-vinyl-platter ${!playing ? "is-paused" : ""}`}>
              <div className="np-vinyl-grooves" aria-hidden="true" />
              <img
                src={artwork(track)}
                alt={`Portada de ${track.title} de ${track.artist}`}
                decoding="async"
                referrerPolicy="no-referrer"
                onError={onArtworkError}
                className="np-vinyl-label"
              />
              <span className="np-vinyl-spindle" aria-hidden="true" />
            </div>

            {/* Machined metallic turntable tonearm */}
            <svg
              viewBox="0 0 150 240"
              className={`np-tonearm ${playing ? "is-engaged" : ""}`}
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="tonearm-metal" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#ffffff" />
                  <stop offset="45%" stopColor="#94a3b8" />
                  <stop offset="100%" stopColor="#e2e8f0" />
                </linearGradient>
              </defs>
              <circle cx="110" cy="34" r="24" fill="rgba(255,255,255,0.12)" stroke="rgba(255,255,255,0.34)" strokeWidth="2" />
              <circle cx="110" cy="34" r="14" fill="rgba(148,163,184,0.32)" stroke="rgba(255,255,255,0.45)" strokeWidth="1.5" />
              <circle cx="110" cy="34" r="6" fill="#f1f5f9" />
              <rect x="103" y="4" width="14" height="16" rx="4" fill="#cbd5e1" opacity="0.9" />
              <path
                d="M110 34 L94 148 L64 196"
                fill="none"
                stroke="url(#tonearm-metal)"
                strokeWidth="6.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <rect x="52" y="188" width="16" height="26" rx="4" transform="rotate(29 60 201)" fill="#f1f5f9" />
              <circle cx="54" cy="212" r="2.6" fill="#0f172a" />
            </svg>
          </div>

          {/* Right vertical action rail */}
          <div className="np-tt-actions">
            <button
              type="button"
              className="np-tt-btn"
              aria-label="Cambiar a modo vídeo"
              onClick={() => {
                setVideoMode(true);
                setMobileDeck("tabs");
              }}
            >
              <Tv className="w-5 h-5" />
            </button>
            <button
              type="button"
              className="np-tt-btn"
              aria-label="Más opciones"
              onClick={() => {
                setOpen(false);
                openSettings("themes");
              }}
            >
              <MoreHorizontal className="w-5 h-5" />
            </button>
            <button
              type="button"
              className={`np-tt-btn ${isLiked ? "is-liked" : ""}`}
              aria-label={isLiked ? "Quitar de Me gusta" : "Me gusta"}
              aria-pressed={isLiked}
              onClick={() => toggleLike(track)}
            >
              <Heart className={isLiked ? "w-5 h-5 is-fill" : "w-5 h-5"} />
            </button>
            <button
              type="button"
              className="np-tt-btn"
              aria-label="Canción anterior"
              onClick={() => void prev()}
            >
              <SkipBack className="w-5 h-5" />
            </button>
            <button
              type="button"
              className="np-tt-btn is-play"
              aria-label={playing ? "Pausar" : "Reproducir"}
              onClick={() => void togglePlay()}
            >
              {playing ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
            </button>
            <button
              type="button"
              className="np-tt-btn"
              aria-label="Siguiente canción"
              onClick={() => void next()}
            >
              <SkipForward className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Lower metadata, lyric preview, unboxed source line, seek, volume, and quick icons */}
        <div className="relative z-10 space-y-2 pt-2">
          <div className="min-w-0">
            <h2 className="text-2xl font-bold tracking-tight text-white truncate">{track.title}</h2>
            <button
              type="button"
              className="block text-base text-white/75 hover:underline truncate bg-transparent border-0 p-0 max-w-full"
              onClick={() => {
                setOpen(false);
                openArtist(track.artist);
              }}
            >
              {track.artist}
            </button>
          </div>

          <button
            type="button"
            className="block w-full text-left text-sm font-medium text-white/85 truncate bg-transparent border-0 p-0 min-h-7"
            onClick={() => {
              setNpTab("lyrics");
              setMobileDeck("tabs");
            }}
          >
            {activeLyricText || "Ver letras sincronizadas ›"}
          </button>

          <p className="text-[11px] font-medium tracking-wide text-white/55">
            {track.engine === "local"
              ? "Archivo local"
              : track.id.startsWith("sc:")
                ? "SoundCloud"
                : track.id.startsWith("audius:")
                  ? "Audius"
                  : "YouTube · Audio directo"}{" "}
            · Estéreo
          </p>

          <div className="progress !mt-1">
            <span className="!text-white/65">{formatTime(progress)}</span>
            <input
              type="range"
              className="range"
              aria-label="Posición de la canción"
              min={0}
              max={max}
              step={0.5}
              value={Math.min(progress, max)}
              style={{
                background: `linear-gradient(to right, #ffffff ${ratio}%, rgba(255,255,255,0.22) ${ratio}%)`,
              }}
              onChange={(e) => seek(Number(e.target.value))}
            />
            <span className="!text-white/65">{formatTime(duration || track.duration || 0)}</span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              className="icon-btn !w-11 !h-11 text-white/80"
              aria-label={muted || volume === 0 ? "Activar sonido" : "Silenciar"}
              onClick={toggleMute}
            >
              {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              className="range flex-1"
              min={0}
              max={100}
              value={shownVolume}
              aria-label="Volumen"
              style={{
                background: `linear-gradient(to right, #ffffff ${shownVolume}%, rgba(255,255,255,0.22) ${shownVolume}%)`,
              }}
              onChange={(e) => setVolume(Number(e.target.value))}
            />
          </div>

          <div className="flex items-center justify-around pt-1">
            <button
              type="button"
              className="icon-btn !w-11 !h-11 text-white/80"
              aria-label="Ver letras completas"
              onClick={() => {
                setNpTab("lyrics");
                setMobileDeck("tabs");
              }}
            >
              <Mic2 className="w-5 h-5" />
            </button>
            <button
              type="button"
              className="icon-btn !w-11 !h-11 text-white/80"
              aria-label="Modo vídeo"
              onClick={() => {
                setVideoMode(true);
                setMobileDeck("tabs");
              }}
            >
              <Tv className="w-5 h-5" />
            </button>
            <button
              type="button"
              className="icon-btn !w-11 !h-11 text-white/80"
              aria-label="Ver cola"
              onClick={() => {
                setNpTab("upnext");
                setMobileDeck("tabs");
              }}
            >
              <ListMusic className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`np-overlay${liquidGlassPreset ? " np-overlay--lg" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="Ahora suena"
    >
      {liquidGlassPreset ? (
        <LiquidGlassThemeLayer
          preset={liquidGlassPreset}
          coverUrl={track ? artwork(track) : null}
          playing={playing}
        />
      ) : null}
      {/* Header */}
      <div className="flex items-center justify-between gap-3 max-w-[82rem] w-full mx-auto">
        <button
          type="button"
          className="icon-btn"
          title="Minimizar (Esc)"
          aria-label="Cerrar pantalla Ahora suena"
          onClick={() => setOpen(false)}
        >
          <ChevronDown />
        </button>

        {showVideos ? (
          <div className="inline-flex rounded-full p-1 bg-[color-mix(in_oklab,var(--color-fg)_10%,transparent)]">
            <button
              type="button"
              className={`px-3.5 py-1 rounded-full text-xs font-semibold ${
                !videoMode ? "bg-[var(--color-accent)] text-[var(--color-accent-fg)]" : "text-[var(--color-muted)]"
              }`}
              onClick={() => setVideoMode(false)}
            >
              Canción
            </button>
            <button
              type="button"
              className={`px-3.5 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 ${
                videoMode ? "bg-[var(--color-accent)] text-[var(--color-accent-fg)]" : "text-[var(--color-muted)]"
              }`}
              onClick={() => setVideoMode(true)}
            >
              <Tv className="w-3.5 h-3.5" />
              <span>Vídeo</span>
            </button>
          </div>
        ) : (
          <span className="text-xs font-semibold uppercase tracking-widest text-[var(--color-muted)]">
            Ahora suena
          </span>
        )}

        <div className="flex items-center gap-1">
          {isMobileView && !videoMode ? (
            <button
              type="button"
              className="icon-btn"
              title="Vista tocadiscos"
              aria-label="Vista tocadiscos"
              onClick={() => setMobileDeck("turntable")}
            >
              <Disc3 className="w-4 h-4" />
            </button>
          ) : null}
          <button
            type="button"
            className="icon-btn"
            title="Ajustes de letras y temas"
            aria-label="Ajustes de letras"
            onClick={() => {
              setOpen(false);
              openSettings("lyrics");
            }}
          >
            <Settings2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            className="icon-btn hidden sm:grid"
            title="Mini reproductor (Ctrl+M)"
            aria-label="Mini reproductor"
            onClick={() => {
              updatePrefs({ miniOpen: true });
              setOpen(false);
            }}
          >
            <PictureInPicture2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Pantalla completa (F)"
            aria-label="Pantalla completa"
            onClick={toggleFullscreen}
          >
            {npFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Main Split Stage */}
      <div className={`np-body ${npTab === "art" ? "is-art-only" : ""}`}>
        {/* Left: Cover / Vinyl / Visualizer / Direct Transport */}
        <div className="flex flex-col items-center gap-4 w-full max-w-[25rem] mx-auto">
          <div className="relative w-full aspect-square max-w-[22rem] mx-auto">
            {showOverlayMp4 && resolvedOverlayVideo.streamUrl ? (
              <video
                ref={overlayVideoRef}
                key={resolvedOverlayVideo.streamUrl}
                src={resolvedOverlayVideo.streamUrl}
                muted
                playsInline
                loop
                autoPlay={playing}
                disablePictureInPicture
                controls={false}
                onLoadedMetadata={(e) => {
                  const vid = e.currentTarget;
                  const cur = getLivePlaybackProgress();
                  if (cur > 1 && Number.isFinite(vid.duration) && vid.duration > 4) {
                    try {
                      vid.currentTime = Math.min(cur, vid.duration - 1);
                    } catch {
                      /* ignore */
                    }
                  }
                  if (playing) void vid.play().catch(() => undefined);
                }}
                onError={() => setOverlayMp4Failed(true)}
                className="w-full h-full object-cover rounded-2xl border border-white/15 shadow-2xl"
              />
            ) : overlayYtId ? (
              <div className="relative w-full h-full overflow-hidden rounded-2xl border border-white/15 shadow-2xl bg-black">
                <iframe
                  title={`Vídeo oficial de ${track.title}`}
                  src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(overlayYtId)}?rel=0&mute=1&autoplay=${playing ? 1 : 0}&controls=0&disablekb=1&fs=0&modestbranding=1&iv_load_policy=3&cc_load_policy=0&playsinline=1`}
                  className="w-full h-full scale-[1.22] pointer-events-none border-0"
                  allow="accelerometer; autoplay; encrypted-media"
                />
              </div>
            ) : (
              <div className="relative w-full h-full flex items-center justify-center">
                <img
                  src={artwork(track)}
                  alt={`Portada de ${track.title} de ${track.artist}`}
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={onArtworkError}
                  style={{ "--spin-secs": `${preset.spinSecs || 18}s` } as React.CSSProperties}
                  className={`w-full h-full object-cover shadow-2xl border border-white/10 ${
                    dimBrightCovers ? "brightness-95" : ""
                  } ${
                    preset.coverShape === "record"
                      ? `spin-record ${!playing ? "is-paused" : ""}`
                      : preset.coverShape === "circle"
                        ? "rounded-full"
                        : "rounded-[var(--ytm-cover-r)]"
                  }`}
                />
                {preset.coverShape === "record" ? (
                  <span className="absolute w-10 h-10 rounded-full bg-[var(--color-ink)] border-2 border-white/25 pointer-events-none" />
                ) : null}
              </div>
            )}
          </div>

          {visualizer ? (
            <div className="vis-bars" aria-hidden="true">
              {visBars.map((val, idx) => (
                <span key={idx} style={{ height: `${Math.max(14, Math.round(val * 100))}%` }} />
              ))}
            </div>
          ) : null}

          <div className="w-full flex items-center justify-between gap-3">
            <div className={`min-w-0 flex-1 ${preset.titleAlign === "center" ? "text-center" : ""}`}>
              <h2 className="text-xl font-bold truncate">{track.title}</h2>
              <button
                type="button"
                className="text-sm text-[var(--color-muted)] hover:underline truncate bg-transparent border-0 p-0 max-w-full"
                onClick={() => {
                  setOpen(false);
                  openArtist(track.artist);
                }}
              >
                {track.artist}
              </button>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button type="button" className="icon-btn" aria-label="Me gusta" onClick={() => toggleLike(track)}>
                <Heart className={isLiked ? "is-fill" : undefined} />
              </button>
              <OfflineDownloadButton track={track} />
            </div>
          </div>

          {/* Seekbar + Transport inside Now Playing */}
          <div className="w-full space-y-2">
            <div className="progress">
              <span>{formatTime(progress)}</span>
              <input
                type="range"
                className="range"
                min={0}
                max={max}
                step={0.5}
                value={Math.min(progress, max)}
                style={{
                  background: `linear-gradient(to right, var(--color-accent) ${ratio}%, color-mix(in oklab, var(--color-fg) 22%, transparent) ${ratio}%)`,
                }}
                onChange={(e) => seek(Number(e.target.value))}
              />
              <span>{formatTime(duration || track.duration || 0)}</span>
            </div>

            <div className="transport">
              <button type="button" className="icon-btn" aria-label="Aleatorio" aria-pressed={shuffle} onClick={toggleShuffle}>
                <Shuffle />
              </button>
              <button type="button" className="icon-btn" aria-label="Anterior" onClick={() => void prev()}>
                <SkipBack />
              </button>
              <button type="button" className="play-btn" aria-label={playing ? "Pausar" : "Reproducir"} onClick={() => void togglePlay()}>
                {playing ? <Pause /> : <Play />}
              </button>
              <button type="button" className="icon-btn" aria-label="Siguiente" onClick={() => void next()}>
                <SkipForward />
              </button>
              <button type="button" className="icon-btn" aria-label="Repetir" aria-pressed={repeat !== "off"} onClick={cycleRepeat}>
                {repeat === "one" ? <Repeat1 /> : <Repeat />}
              </button>
            </div>
          </div>
        </div>

        {/* Right Panel */}
        {npTab !== "art" ? (
          <div className="flex flex-col min-h-0 h-full max-h-[72vh]">
            {/* Tabs */}
            <div className="flex flex-wrap items-center gap-1.5 pb-3 border-b border-[color-mix(in_oklab,var(--color-fg)_12%,transparent)]">
              {NP_TABS.filter((t) => (t.id === "comments" ? showComments : true)).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`chip !min-h-8 text-xs font-semibold ${
                    npTab === t.id ? "!bg-[var(--color-accent)] !text-[var(--color-accent-fg)]" : ""
                  }`}
                  onClick={() => setNpTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Tab: Karaoke Lyrics */}
            {npTab === "lyrics" ? (
              <div className="flex-1 min-h-0 flex flex-col">
                <div
                  ref={lyricsStageRef}
                  className="lyrics-stage flex-1 relative"
                  onWheel={() => setManualScroll(true)}
                  onTouchMove={() => setManualScroll(true)}
                >
                  {lyricsLoading ? (
                    <p className="note text-center py-12">Buscando letra sincronizada…</p>
                  ) : synced.length > 0 ? (
                    <div className="space-y-1.5">
                      {synced.map((line, i) => {
                        const isActive = i === activeLineIdx;
                        const dist = activeLineIdx === -1 ? 0 : Math.abs(i - activeLineIdx);
                        const isFar = dist >= 4;
                        return (
                          <button
                            key={`${line.timeMs}-${i}`}
                            ref={isActive ? activeLineRef : undefined}
                            type="button"
                            className={`lyric-line ${isActive ? "is-active" : ""} ${isFar ? "is-far" : ""}`}
                            style={{
                              fontSize: `${1.38 * lyricScale}rem`,
                              fontWeight: activeWeight,
                            }}
                            onClick={() => {
                              setManualScroll(false);
                              seek(line.timeMs / 1000);
                            }}
                          >
                            <span
                              className={isActive && fillMode === "sweep" ? "lyric-sweep-text" : undefined}
                              style={
                                isActive && fillMode === "sweep"
                                  ? {
                                      backgroundImage: `linear-gradient(90deg, ${preset.lyricSungColor || "#fff"} 0%, ${preset.lyricSweepBand[1] || "var(--color-accent)"} 100%)`,
                                      color: "transparent",
                                    }
                                  : isActive
                                    ? { color: preset.lyricSungColor || "var(--color-fg)" }
                                    : undefined
                              }
                            >
                              {line.text}
                            </span>
                            {line.translation ? (
                              <span className="block text-sm font-normal opacity-75 mt-0.5">{line.translation}</span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : lyricsData?.plain ? (
                    <div className="space-y-3 py-4">
                      <span className="inline-block text-[11px] uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-white/10 text-[var(--color-muted)]">
                        Sin marcas de tiempo — letra estática
                      </span>
                      <pre className="whitespace-pre-wrap font-sans text-lg leading-relaxed text-[var(--color-fg)]">
                        {lyricsData.plain}
                      </pre>
                    </div>
                  ) : (
                    <div className="text-center py-12 space-y-3">
                      <p className="note">No encontramos letra para esta canción.</p>
                      <button
                        type="button"
                        className="ghost-btn glass text-xs"
                        onClick={() => void loadLyricsForCurrentTrack(true)}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Reintentar</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Sync footer bar */}
                <div className="pt-2.5 border-t border-[color-mix(in_oklab,var(--color-fg)_12%,transparent)] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[var(--color-muted)] mr-0.5">Sincronía:</span>
                    <button
                      type="button"
                      className="chip !min-h-7 !px-2 text-xs"
                      title="Retrasar letra 0.5 segundos"
                      onClick={() => setSongLyricOffset(track.id, trackOffsetMs - 500)}
                    >
                      -0.5s
                    </button>
                    <button
                      type="button"
                      className="chip !min-h-7 !px-2 text-xs"
                      title="Retrasar letra 0.1 segundos"
                      onClick={() => setSongLyricOffset(track.id, trackOffsetMs - 100)}
                    >
                      -0.1s
                    </button>
                    <button
                      type="button"
                      className="chip !min-h-7 !px-2 text-xs font-mono"
                      title="Restablecer desfase de esta canción"
                      onClick={() => setSongLyricOffset(track.id, 0)}
                    >
                      {trackOffsetMs >= 0 ? `+${trackOffsetMs}` : trackOffsetMs} ms
                    </button>
                    <button
                      type="button"
                      className="chip !min-h-7 !px-2 text-xs"
                      title="Adelantar letra 0.1 segundos"
                      onClick={() => setSongLyricOffset(track.id, trackOffsetMs + 100)}
                    >
                      +0.1s
                    </button>
                    <button
                      type="button"
                      className="chip !min-h-7 !px-2 text-xs"
                      title="Adelantar letra 0.5 segundos"
                      onClick={() => setSongLyricOffset(track.id, trackOffsetMs + 500)}
                    >
                      +0.5s
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    {manualScroll ? (
                      <button
                        type="button"
                        className="solid-btn !min-h-7 text-xs"
                        onClick={() => {
                          setManualScroll(false);
                          activeLineRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                        }}
                      >
                        Reanudar sincronización
                      </button>
                    ) : null}
                    <span className="text-[var(--color-muted)]">
                      Fuente: {lyricsData?.source && lyricsData.source !== "none" ? lyricsData.source.toUpperCase() : "Auto"}
                    </span>
                    <button
                      type="button"
                      className="icon-btn !w-7 !h-7"
                      title="Recargar letra"
                      onClick={() => void loadLyricsForCurrentTrack(true)}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {/* Tab: Up Next */}
            {npTab === "upnext" ? (
              <div className="flex-1 overflow-y-auto pt-3 space-y-2">
                <div className="flex items-center justify-between text-xs text-[var(--color-muted)]">
                  <span>{queue.length} canciones en cola</span>
                  <div className="flex items-center gap-2">
                    <button type="button" className="text-[var(--color-fg)] hover:underline" onClick={shuffleUpcomingQueue}>
                      Mezclar
                    </button>
                    <button type="button" className="text-[var(--color-danger)] font-semibold hover:underline" onClick={clearUpcomingQueue}>
                      Vaciar
                    </button>
                  </div>
                </div>
                {queue.map((item, idx) => {
                  const active = idx === index;
                  return (
                    <div
                      key={`${item.id}-${idx}`}
                      className={`flex items-center gap-3 p-2 rounded-xl ${
                        active ? "bg-[color-mix(in_oklab,var(--color-accent)_18%,transparent)]" : "hover:bg-[color-mix(in_oklab,var(--color-fg)_6%,transparent)]"
                      }`}
                    >
                      <button
                        type="button"
                        className="flex items-center gap-3 min-w-0 flex-1 text-left bg-transparent border-0 p-0"
                        onClick={() => void playIndex(idx)}
                      >
                        <img
                          className="w-10 h-10 rounded-lg object-cover shrink-0"
                          src={artwork(item)}
                          alt={`Portada de ${item.title} de ${item.artist}`}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={onArtworkError}
                        />
                        <div className="min-w-0">
                          <strong className="block text-sm truncate">{item.title}</strong>
                          <span className="block text-xs text-[var(--color-muted)] truncate">{item.artist}</span>
                        </div>
                      </button>
                      {!active ? (
                        <button type="button" className="icon-btn !w-8 !h-8" onClick={() => removeFromQueue(idx)}>
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : null}

            {/* Tab: Related */}
            {npTab === "related" ? (
              <div className="flex-1 overflow-y-auto pt-3 space-y-2">
                {relatedLoading ? (
                  <p className="note">Buscando canciones similares…</p>
                ) : relatedTracks.length === 0 ? (
                  <p className="note">No se encontraron canciones similares todavía.</p>
                ) : (
                  relatedTracks.map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-2 p-2 rounded-xl hover:bg-[color-mix(in_oklab,var(--color-fg)_6%,transparent)]">
                      <button
                        type="button"
                        className="flex items-center gap-3 min-w-0 flex-1 text-left bg-transparent border-0 p-0"
                        onClick={() => void playTrack(item, relatedTracks)}
                      >
                        <img
                          className="w-10 h-10 rounded-lg object-cover shrink-0"
                          src={artwork(item)}
                          alt={`Portada de ${item.title} de ${item.artist}`}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={onArtworkError}
                        />
                        <div className="min-w-0">
                          <strong className="block text-sm truncate">{item.title}</strong>
                          <span className="block text-xs text-[var(--color-muted)] truncate">{item.artist}</span>
                        </div>
                      </button>
                      <OfflineDownloadButton track={item} />
                    </div>
                  ))
                )}
              </div>
            ) : null}

            {/* Tab: Comments */}
            {npTab === "comments" ? (
              <div className="flex-1 flex flex-col min-h-0 pt-3">
                <form
                  className="space-y-1.5 pb-3"
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (isHoneypotFilled(commentHoneypot)) return;
                    const check = validateCommentInput(commentText);
                    if (!check.ok) {
                      setCommentError(check.error ?? "Escribe una nota válida.");
                      return;
                    }
                    const guard = commentCooldown.canProceed();
                    if (!guard.allowed) {
                      setCommentError(`Espera ${guard.waitSec}s antes de añadir otra nota.`);
                      return;
                    }
                    setCommentError(null);
                    addSongComment(track.id, check.value);
                    setCommentText("");
                  }}
                >
                  <input
                    type="text"
                    name={HONEYPOT_FIELD_NAME}
                    value={commentHoneypot}
                    onChange={(e) => setCommentHoneypot(e.target.value)}
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden="true"
                    className="sr-file"
                  />
                  <div className="flex items-center gap-2">
                    <input
                      className="flex-1 rounded-xl px-3 py-2 text-sm bg-[color-mix(in_oklab,var(--color-ink)_40%,transparent)] border border-[color-mix(in_oklab,var(--color-fg)_15%,transparent)]"
                      placeholder="Añade una nota o comentario sobre esta canción..."
                      value={commentText}
                      onChange={(e) => {
                        setCommentText(e.target.value);
                        if (commentError) setCommentError(null);
                      }}
                      maxLength={350}
                      aria-label="Comentario sobre la canción"
                    />
                    <button type="submit" className="solid-btn !min-h-9" aria-label="Publicar comentario">
                      <Send className="w-4 h-4" />
                    </button>
                  </div>
                  {commentError ? (
                    <p className="form-error" role="alert">
                      {commentError}
                    </p>
                  ) : null}
                </form>

                <div className="flex-1 overflow-y-auto space-y-2.5">
                  {trackComments.length === 0 ? (
                    <div className="panel p-5 flex items-center gap-3 text-sm text-[var(--color-muted)]">
                      <MessageSquare className="w-5 h-5" />
                      <span>Sé el primero en dejar una nota en «{track.title}».</span>
                    </div>
                  ) : (
                    trackComments.map((c) => (
                      <div key={c.id} className="panel p-3 space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <strong className="text-[var(--color-accent)]">{c.author}</strong>
                          <span className="text-[var(--color-muted)]">{c.createdAt}</span>
                        </div>
                        <p className="text-sm">{c.text}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
