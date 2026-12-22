import { useEffect, useRef, useState } from "react";
import {
  BookmarkPlus,
  Check,
  Fullscreen,
  Heart,
  ListMusic,
  Maximize2,
  Moon,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { artwork, formatTime, onArtworkError } from "@/lib/media";
import {
  cycleRepeat,
  next,
  prev,
  resolveTrackBackgroundVideo,
  seek,
  setAbPoint,
  setVolume,
  startSleepTimer,
  toggleMute,
  togglePlay,
  toggleShuffle,
} from "@/lib/playback";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type { Track } from "@/lib/types";
import { getThemePreset, resolveThemePlayerLayout } from "@/lib/ytm-themes";
import { HONEYPOT_FIELD_NAME, isHoneypotFilled, validatePlaylistName } from "@/lib/form-security";
import { BomboLyricsButton } from "./bombo-lyrics";

type PopoverKind = "sleep" | "ab" | null;

function SaveButton({ track }: { track: Track | null }) {
  const userPlaylists = usePrefs((state) => state.userPlaylists);
  const addTrack = usePrefs((state) => state.addTrack);
  const createPlaylist = usePrefs((state) => state.createPlaylist);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  return (
    <div ref={wrapRef} className="save-wrap">
      <button
        type="button"
        className="icon-btn"
        aria-label="Guardar en una lista"
        aria-expanded={open}
        disabled={!track}
        onClick={() => {
          setFormError(null);
          setOpen((value) => !value);
        }}
      >
        <BookmarkPlus />
      </button>
      {open && track ? (
        <div className="save-menu glass" role="menu">
          {userPlaylists.map((playlist) => {
            const has = playlist.trackIds.includes(track.id);
            return (
              <button
                key={playlist.id}
                type="button"
                role="menuitem"
                className="flex items-center justify-between gap-2"
                onClick={() => {
                  if (!has) addTrack(playlist.id, track);
                  setOpen(false);
                }}
              >
                <span className="truncate">{playlist.name}</span>
                {has ? <Check className="w-4 h-4 text-[var(--color-accent)] shrink-0" /> : null}
              </button>
            );
          })}
          <form
            className="menu-create"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (isHoneypotFilled(honeypot)) return;
              const check = validatePlaylistName(name);
              if (!check.ok) {
                setFormError(check.error ?? "Nombre inválido.");
                return;
              }
              const id = createPlaylist(check.value, [track]);
              if (!id) {
                setFormError("No se pudo crear la lista.");
                return;
              }
              setName("");
              setFormError(null);
              setOpen(false);
            }}
          >
            <input
              type="text"
              name={HONEYPOT_FIELD_NAME}
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              className="sr-file"
            />
            <input
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (formError) setFormError(null);
              }}
              placeholder="Nueva lista"
              aria-label="Nombre de la nueva lista"
              maxLength={60}
            />
            <button type="submit" className="solid-btn !min-h-8 text-xs">
              Crear
            </button>
          </form>
          {formError ? (
            <p className="form-error" role="alert">
              {formError}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function PlayerBar() {
  const track = useCurrentTrack();
  const playing = usePlayer((state) => state.playing);
  const progress = usePlayer((state) => state.progress);
  const duration = usePlayer((state) => state.duration);
  const shuffle = usePlayer((state) => state.shuffle);
  const repeat = usePlayer((state) => state.repeat);
  const error = usePlayer((state) => state.error);
  const showRemainingTime = usePlayer((state) => state.showRemainingTime);
  const setShowRemainingTime = usePlayer((state) => state.setShowRemainingTime);
  const nowPlayingOpen = usePlayer((state) => state.nowPlayingOpen);
  const setNowPlayingOpen = usePlayer((state) => state.setNowPlayingOpen);
  const npFullscreen = usePlayer((state) => state.npFullscreen);
  const setNpFullscreen = usePlayer((state) => state.setNpFullscreen);
  const queueDrawerOpen = usePlayer((state) => state.queueDrawerOpen);
  const setQueueDrawerOpen = usePlayer((state) => state.setQueueDrawerOpen);
  const animeStageOpen = usePlayer((state) => state.animeStageOpen);
  const setAnimeStageOpen = usePlayer((state) => state.setAnimeStageOpen);
  const abLoop = usePlayer((state) => state.abLoop);
  const sleepTimer = usePlayer((state) => state.sleepTimer);
  const showToast = usePlayer((state) => state.showToast);

  const volume = usePrefs((state) => state.volume);
  const muted = usePrefs((state) => state.muted);
  const likedIds = usePrefs((state) => state.liked);
  const ratingPrefs = usePrefs((state) => state.ratingPrefs);
  const toggleLike = usePrefs((state) => state.toggleLike);
  const alwaysSeekKnob = usePrefs((state) => state.alwaysSeekKnob);
  const themeId = usePrefs((state) => state.themeId);
  const playerLayoutOverride = usePrefs((state) => state.playerLayoutOverride);
  const miniOpen = usePrefs((state) => state.miniOpen);
  const updatePrefs = usePrefs((state) => state.updatePrefs);

  const [popover, setPopover] = useState<PopoverKind>(null);
  const [holdProgress, setHoldProgress] = useState(0);
  const [isMobileView, setIsMobileView] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 899px)").matches : false,
  );
  const holdTimerRef = useRef<number>(0);
  const popoverWrapRef = useRef<HTMLDivElement>(null);
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 899px)");
    const sync = () => setIsMobileView(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const preset = getThemePreset(themeId);
  const effectiveLayout = resolveThemePlayerLayout(preset, playerLayoutOverride);
  const isLiked = track ? likedIds.includes(track.id) : false;
  const max = Math.max(duration || track?.duration || 0, 1);
  const ratio = Math.min(100, (progress / max) * 100);
  const shownVolume = muted ? 0 : volume;
  const remaining = Math.max(0, max - progress);

  useEffect(() => {
    if (!popover) return;
    const onDown = (e: PointerEvent) => {
      if (!popoverWrapRef.current?.contains(e.target as Node)) setPopover(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [popover]);

  function handleLikePointerDown() {
    if (!track) return;
    if (isLiked && ratingPrefs.holdToUnlike) {
      const start = Date.now();
      const targetMs = Math.max(200, ratingPrefs.holdDurationMs || 450);
      window.clearInterval(holdTimerRef.current);
      holdTimerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - start;
        const pct = Math.min(100, (elapsed / targetMs) * 100);
        setHoldProgress(pct);
        if (elapsed >= targetMs) {
          window.clearInterval(holdTimerRef.current);
          setHoldProgress(0);
          toggleLike(track);
          if (ratingPrefs.unlikeNotice) {
            showToast({
              message: `Quitada de Me gusta: ${track.title}`,
              undoLabel: "Deshacer",
              onUndo: () => toggleLike(track),
            });
          }
        }
      }, 30);
    }
  }

  function handleLikePointerUp() {
    if (!track) return;
    if (holdTimerRef.current) {
      window.clearInterval(holdTimerRef.current);
      holdTimerRef.current = 0;
    }
    if (holdProgress > 0) {
      setHoldProgress(0);
      return;
    }
    if (!(isLiked && ratingPrefs.holdToUnlike)) {
      const nowLiked = toggleLike(track);
      if (!nowLiked && ratingPrefs.unlikeNotice) {
        showToast({
          message: `Quitada de Me gusta: ${track.title}`,
          undoLabel: "Deshacer",
          onUndo: () => toggleLike(track),
        });
      }
    }
  }

  const playBtnStyle =
    preset.playButton === "white"
      ? "!bg-white !text-black"
      : preset.playButton === "ghost"
        ? "!bg-[color-mix(in_oklab,var(--color-fg)_15%,transparent)] !text-[var(--color-fg)]"
        : preset.playButton === "bare"
          ? "!bg-transparent !text-[var(--color-fg)]"
          : "";

  const isDuneCapsule =
    themeId === "amber-desert" && (!playerLayoutOverride || playerLayoutOverride === "theme");

  const transportControls = (
    <div className="transport">
      <button
        type="button"
        className="icon-btn"
        aria-label="Aleatorio"
        aria-pressed={shuffle}
        onClick={toggleShuffle}
      >
        <Shuffle />
      </button>
      <button type="button" className="icon-btn" aria-label="Anterior" disabled={!track} onClick={() => void prev()}>
        <SkipBack />
      </button>
      <button
        type="button"
        className={`play-btn ${playBtnStyle}`}
        aria-label={playing ? "Pausar" : "Reproducir"}
        disabled={!track}
        onClick={() => void togglePlay()}
      >
        {playing ? <Pause /> : <Play />}
      </button>
      <button type="button" className="icon-btn" aria-label="Siguiente" disabled={!track} onClick={() => void next()}>
        <SkipForward />
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label={`Repetir: ${repeat}`}
        aria-pressed={repeat !== "off"}
        onClick={cycleRepeat}
      >
        {repeat === "one" ? <Repeat1 /> : <Repeat />}
      </button>
      <button
        type="button"
        className={`bombo-btn ${animeStageOpen ? "is-active" : ""}`}
        title="Escena visual (Bombo)"
        aria-label="Escena visual (Bombo)"
        aria-pressed={animeStageOpen}
        onClick={() => setAnimeStageOpen(!animeStageOpen)}
      >
        <span className="bombo-rim" aria-hidden="true">
          <span className="bombo-head" />
        </span>
      </button>
      <BomboLyricsButton />
    </div>
  );

  const seekProgressBar = (
    <div className="progress relative">
      <span>{formatTime(progress)}</span>
      <div className="relative flex-1 flex items-center">
        <input
          type="range"
          className={`range ${!alwaysSeekKnob && !preset.progressThumb ? "no-knob" : ""}`}
          min={0}
          max={max}
          step={0.5}
          value={Math.min(progress, max)}
          disabled={!track}
          aria-label="Posición de la canción"
          style={{
            background: `linear-gradient(to right, var(--color-accent) ${ratio}%, color-mix(in oklab, var(--color-fg) 22%, transparent) ${ratio}%)`,
          }}
          onChange={(event) => seek(Number(event.target.value))}
        />
        {abLoop.a !== null ? (
          <span
            className="absolute top-1/2 -translate-y-1/2 w-1.5 h-3 rounded-full bg-amber-400 pointer-events-none"
            style={{ left: `${Math.min(99, (abLoop.a / max) * 100)}%` }}
            title="Punto A"
          />
        ) : null}
        {abLoop.b !== null ? (
          <span
            className="absolute top-1/2 -translate-y-1/2 w-1.5 h-3 rounded-full bg-emerald-400 pointer-events-none"
            style={{ left: `${Math.min(99, (abLoop.b / max) * 100)}%` }}
            title="Punto B"
          />
        ) : null}
      </div>
      <button
        type="button"
        className="bg-transparent border-0 p-0 min-h-7 min-w-9 inline-flex items-center justify-end text-right font-mono text-xs text-[var(--color-muted)] hover:text-[var(--color-fg)]"
        title="Alternar tiempo restante"
        onClick={() => setShowRemainingTime(!showRemainingTime)}
      >
        {showRemainingTime ? `-${formatTime(remaining)}` : formatTime(duration || track?.duration || 0)}
      </button>
    </div>
  );

  const trackTitleButton = (
    <button
      type="button"
      className="player-track-btn relative flex items-center gap-2.5 min-w-0 flex-1 text-left bg-transparent border-0 p-0"
      onClick={() => track && setNowPlayingOpen(!nowPlayingOpen)}
      title={track ? "Abrir pantalla Ahora suena (L)" : undefined}
    >
      {track ? (
        <div className="relative shrink-0">
          <img
            src={artwork(track)}
            alt={`Portada de ${track.title} de ${track.artist}`}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={onArtworkError}
            className={
              preset.coverShape === "record" || effectiveLayout === "vinyl_stage"
                ? `spin-record ${!playing ? "is-paused" : ""}`
                : preset.coverShape === "circle"
                  ? "!rounded-full"
                  : ""
            }
          />
        </div>
      ) : (
        <span className="cover-fallback" aria-hidden="true" />
      )}
      <div className="player-copy">
        <strong>{track?.title ?? "Elige una canción"}</strong>
        <span>{track?.artist ?? "Escucha música al instante y sin cortes"}</span>
        {error ? (
          <p className="player-error" role="status">
            {error}
          </p>
        ) : null}
      </div>
    </button>
  );

  const likeButton = (
    <button
      type="button"
      className="icon-btn relative"
      aria-label={
        isLiked
          ? ratingPrefs.holdToUnlike
            ? "Mantén pulsado para quitar de Me gusta"
            : "Quitar de Me gusta"
          : "Me gusta"
      }
      aria-pressed={isLiked}
      disabled={!track}
      onPointerDown={handleLikePointerDown}
      onPointerUp={handleLikePointerUp}
      onPointerCancel={() => {
        window.clearInterval(holdTimerRef.current);
        setHoldProgress(0);
      }}
    >
      <Heart className={isLiked ? "is-fill" : undefined} />
      {holdProgress > 0 ? (
        <span
          className="absolute inset-1 rounded-full border-2 border-[var(--color-accent)] pointer-events-none"
          style={{ opacity: holdProgress / 100 }}
        />
      ) : null}
    </button>
  );

  const rightUtilityCluster = (
    <div ref={popoverWrapRef} className="player-vol relative">
      {isDuneCapsule ? (
        <>
          {likeButton}
          <SaveButton track={track} />
        </>
      ) : null}

      {/* A-B Loop */}
      <button
        type="button"
        className={`icon-btn !w-9 !h-9 hidden lg:grid ${abLoop.enabled ? "text-[var(--color-accent)]" : ""}`}
        title="Bucle A–B"
        aria-label="Bucle A–B"
        aria-pressed={abLoop.enabled}
        disabled={!track}
        onClick={() => setPopover(popover === "ab" ? null : "ab")}
      >
        <span className="text-[11px] font-bold tracking-tighter">A·B</span>
      </button>

      {/* Sleep timer */}
      <button
        type="button"
        className={`icon-btn !w-9 !h-9 hidden lg:grid ${sleepTimer.mode !== "off" ? "text-[var(--color-accent)]" : ""}`}
        title="Temporizador de apagado"
        aria-label="Temporizador de apagado"
        aria-pressed={sleepTimer.mode !== "off"}
        onClick={() => setPopover(popover === "sleep" ? null : "sleep")}
      >
        <Moon className="w-4 h-4" />
      </button>

      <button
        type="button"
        className="icon-btn !w-9 !h-9"
        aria-label={muted || volume === 0 ? "Activar sonido" : "Silenciar"}
        onClick={toggleMute}
      >
        {muted || volume === 0 ? <VolumeX /> : <Volume2 />}
      </button>
      <input
        type="range"
        className="range"
        min={0}
        max={100}
        value={shownVolume}
        aria-label="Volumen"
        style={{
          background: `linear-gradient(to right, var(--color-accent) ${shownVolume}%, color-mix(in oklab, var(--color-fg) 22%, transparent) ${shownVolume}%)`,
        }}
        onChange={(event) => setVolume(Number(event.target.value))}
      />

      <button
        type="button"
        className="icon-btn !w-9 !h-9 hidden sm:grid"
        title="Cola de reproducción (Q)"
        aria-label="Abrir cola"
        aria-pressed={queueDrawerOpen}
        onClick={() => setQueueDrawerOpen(!queueDrawerOpen)}
      >
        <ListMusic className="w-4 h-4" />
      </button>

      <button
        type="button"
        className="icon-btn !w-9 !h-9 hidden xl:grid"
        title="Mini reproductor (Ctrl+M)"
        aria-label="Mini reproductor"
        aria-pressed={miniOpen}
        onClick={() => updatePrefs({ miniOpen: !miniOpen })}
      >
        <PictureInPicture2 className="w-4 h-4" />
      </button>

      <button
        type="button"
        className="icon-btn !w-9 !h-9"
        title="Pantalla completa con vídeo y letras (F)"
        aria-label="Pantalla completa"
        aria-pressed={npFullscreen}
        disabled={!track}
        onPointerEnter={() => {
          if (track) void resolveTrackBackgroundVideo(track).catch(() => undefined);
        }}
        onClick={() => {
          const nextFull = !npFullscreen;
          setNpFullscreen(nextFull);
          if (nextFull && !document.fullscreenElement) {
            void document.documentElement.requestFullscreen?.().catch(() => undefined);
          } else if (!nextFull && document.fullscreenElement) {
            void document.exitFullscreen?.().catch(() => undefined);
          }
        }}
      >
        <Fullscreen className="w-4 h-4" />
      </button>

      <button
        type="button"
        className="icon-btn !w-9 !h-9"
        title="Pantalla Ahora suena y letras (L)"
        aria-label="Expandir reproductor"
        aria-pressed={nowPlayingOpen}
        disabled={!track}
        onClick={() => setNowPlayingOpen(!nowPlayingOpen)}
      >
        <Maximize2 className="w-4 h-4" />
      </button>

      {/* Popover: A-B Loop */}
      {popover === "ab" ? (
        <div className="popover-card space-y-3" role="dialog" aria-label="Bucle A-B">
          <div className="flex items-center justify-between">
            <strong className="text-sm font-bold">Bucle A–B</strong>
            <button
              type="button"
              className="text-xs text-[var(--color-muted)] hover:text-[var(--color-fg)]"
              onClick={() => setAbPoint("clear")}
            >
              Limpiar
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="chip text-xs" onClick={() => setAbPoint("a")}>
              Marcar A ({abLoop.a !== null ? formatTime(abLoop.a) : "--:--"})
            </button>
            <button type="button" className="chip text-xs" onClick={() => setAbPoint("b")}>
              Marcar B ({abLoop.b !== null ? formatTime(abLoop.b) : "--:--"})
            </button>
          </div>
          <button
            type="button"
            className="solid-btn w-full !min-h-9 text-xs"
            disabled={abLoop.a === null || abLoop.b === null}
            onClick={() => setAbPoint("toggle")}
          >
            {abLoop.enabled ? "Pausar bucle" : "Activar bucle"}
          </button>
        </div>
      ) : null}

      {/* Popover: Sleep Timer */}
      {popover === "sleep" ? (
        <div className="popover-card space-y-2" role="dialog" aria-label="Temporizador de apagado">
          <strong className="block text-sm font-bold mb-1">Temporizador de apagado</strong>
          <div className="grid grid-cols-3 gap-1.5">
            {[15, 30, 45, 60, 90].map((mins) => (
              <button
                key={mins}
                type="button"
                className={`chip !min-h-8 text-xs ${
                  sleepTimer.mode === "minutes" && sleepTimer.minutes === mins
                    ? "!bg-[var(--color-accent)] !text-[var(--color-accent-fg)]"
                    : ""
                }`}
                onClick={() => {
                  startSleepTimer("minutes", mins);
                  setPopover(null);
                }}
              >
                {mins} min
              </button>
            ))}
            <button
              type="button"
              className={`chip !min-h-8 text-xs ${
                sleepTimer.mode === "end_of_song"
                  ? "!bg-[var(--color-accent)] !text-[var(--color-accent-fg)]"
                  : ""
              }`}
              onClick={() => {
                startSleepTimer("end_of_song");
                setPopover(null);
              }}
            >
              Fin tema
            </button>
          </div>
          {sleepTimer.mode !== "off" ? (
            <button
              type="button"
              className="text-xs text-[var(--color-danger)] font-semibold pt-1"
              onClick={() => {
                startSleepTimer("off");
                setPopover(null);
              }}
            >
              Desactivar temporizador
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  if (isMobileView) {
    return (
      <footer
        className="player-bar convx-mini-pill"
        data-testid="convx-mini-player"
        aria-label="Reproductor flotante"
        onTouchStart={(e) => {
          touchStartXRef.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const startX = touchStartXRef.current;
          touchStartXRef.current = null;
          if (startX === null || !track) return;
          const endX = e.changedTouches[0]?.clientX ?? startX;
          const delta = endX - startX;
          if (Math.abs(delta) >= 52) {
            if (delta < 0) void next();
            else void prev();
          }
        }}
      >
        <button
          type="button"
          className="convx-mini-main"
          onClick={() => track && setNowPlayingOpen(!nowPlayingOpen)}
          aria-label={track ? `Abrir reproductor: ${track.title}` : "Elige una canción"}
        >
          {track ? (
            <img
              src={artwork(track)}
              alt=""
              decoding="async"
              referrerPolicy="no-referrer"
              onError={onArtworkError}
              className="convx-mini-art"
            />
          ) : (
            <span className="convx-mini-art bg-white/10" aria-hidden="true" />
          )}
          <span className="convx-mini-copy">
            <strong>{track?.title ?? "Elige una canción"}</strong>
            <span>{error || track?.artist || "BY MONTA"}</span>
          </span>
        </button>

        <div className="convx-mini-controls">
          <button
            type="button"
            className={`bombo-btn !w-10 !h-10 ${animeStageOpen ? "is-active" : ""}`}
            aria-label="Animación 3D Anime (Bombo)"
            aria-pressed={animeStageOpen}
            onClick={() => setAnimeStageOpen(!animeStageOpen)}
          >
            <span className="bombo-rim !w-6 !h-6" aria-hidden="true">
              <span className="bombo-head !w-3 !h-3" />
            </span>
          </button>
          <BomboLyricsButton compact />

          <button
            type="button"
            className="convx-mini-btn"
            aria-label={playing ? "Pausar" : "Reproducir"}
            disabled={!track}
            onClick={() => void togglePlay()}
          >
            {playing ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current ml-0.5" />}
          </button>

          <button
            type="button"
            className="convx-mini-btn"
            aria-label="Siguiente"
            disabled={!track}
            onClick={() => void next()}
          >
            <SkipForward className="w-5 h-5 fill-current" />
          </button>
        </div>

        <span
          className="convx-mini-progress"
          style={{ width: `${ratio}%` }}
          aria-hidden="true"
        />
      </footer>
    );
  }

  return (
    <footer
      className="player-bar glass"
      data-layout={effectiveLayout}
      data-bar-variant={isDuneCapsule ? "dune" : effectiveLayout}
      aria-label="Reproductor"
    >
      {isDuneCapsule ? (
        <div className="player-grid player-dune-grid">
          <div className="player-dune-left">{transportControls}</div>
          <div className="player-dune-pill">
            {trackTitleButton}
            <div className="player-dune-seek">{seekProgressBar}</div>
          </div>
          {rightUtilityCluster}
        </div>
      ) : (
        <div className="player-grid">
          {/* Left: Cover + Meta + Heart + Save (Focus Mode rules preserved) */}
          <div className="player-meta">
            {trackTitleButton}
            {likeButton}
            <SaveButton track={track} />
            <button
              type="button"
              className="icon-btn min-[900px]:hidden"
              title="Pantalla completa (F)"
              aria-label="Pantalla completa"
              aria-pressed={npFullscreen}
              disabled={!track}
              onClick={() => {
                const nextFull = !npFullscreen;
                setNpFullscreen(nextFull);
                if (nextFull && !document.fullscreenElement) {
                  void document.documentElement.requestFullscreen?.().catch(() => undefined);
                }
              }}
            >
              <Fullscreen className="w-4 h-4" />
            </button>
          </div>

          {/* Center: Transport + Progress with A-B Loop markers */}
          <div className="player-center">
            {transportControls}
            {seekProgressBar}
          </div>

          {/* Right: DSP Popovers + Volume + Queue + Mini + Expand */}
          {rightUtilityCluster}
        </div>
      )}
    </footer>
  );
}
