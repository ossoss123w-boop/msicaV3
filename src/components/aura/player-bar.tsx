import { useEffect, useRef, useState } from "react";
import {
  BookmarkPlus,
  Check,
  Gauge,
  Heart,
  ListMusic,
  Maximize2,
  Moon,
  Pause,
  PictureInPicture2,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  ThumbsDown,
  Volume2,
  VolumeX,
} from "lucide-react";
import { EQ_BAND_LABELS, EQ_PRESETS, matchEqPresetId, type EqGains } from "@/lib/eq-presets";
import { artwork, formatTime, onArtworkError } from "@/lib/media";
import {
  cycleRepeat,
  next,
  prev,
  seek,
  setAbPoint,
  setVolume,
  startSleepTimer,
  syncAudioPrefsToEngines,
  toggleMute,
  togglePlay,
  toggleShuffle,
} from "@/lib/playback";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type { ReverbRoom, Track } from "@/lib/types";
import { getThemePreset } from "@/lib/ytm-themes";
import { OfflineDownloadButton } from "./offline-button";

type PopoverKind = "pace" | "eq" | "sleep" | "ab" | null;

function SaveButton({ track }: { track: Track | null }) {
  const userPlaylists = usePrefs((state) => state.userPlaylists);
  const addTrack = usePrefs((state) => state.addTrack);
  const createPlaylist = usePrefs((state) => state.createPlaylist);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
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
        onClick={() => setOpen((value) => !value)}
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
            onSubmit={(event) => {
              event.preventDefault();
              const id = createPlaylist(name, [track]);
              if (!id) return;
              setName("");
              setOpen(false);
            }}
          >
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Nueva lista"
              aria-label="Nombre de la nueva lista"
              maxLength={60}
            />
            <button type="submit" className="solid-btn !min-h-8 text-xs">
              Crear
            </button>
          </form>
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
  const queueDrawerOpen = usePlayer((state) => state.queueDrawerOpen);
  const setQueueDrawerOpen = usePlayer((state) => state.setQueueDrawerOpen);
  const abLoop = usePlayer((state) => state.abLoop);
  const sleepTimer = usePlayer((state) => state.sleepTimer);
  const showToast = usePlayer((state) => state.showToast);

  const volume = usePrefs((state) => state.volume);
  const muted = usePrefs((state) => state.muted);
  const likedIds = usePrefs((state) => state.liked);
  const dislikedIds = usePrefs((state) => state.disliked);
  const ratingPrefs = usePrefs((state) => state.ratingPrefs);
  const toggleLike = usePrefs((state) => state.toggleLike);
  const toggleDislike = usePrefs((state) => state.toggleDislike);
  const alwaysSeekKnob = usePrefs((state) => state.alwaysSeekKnob);
  const themeId = usePrefs((state) => state.themeId);
  const speed = usePrefs((state) => state.speed);
  const keepPitch = usePrefs((state) => state.keepPitch);
  const transpose = usePrefs((state) => state.transpose);
  const reverb = usePrefs((state) => state.reverb);
  const reverbRoom = usePrefs((state) => state.reverbRoom);
  const eqOn = usePrefs((state) => state.eqOn);
  const eqGains = usePrefs((state) => state.eqGains);
  const eqNoClip = usePrefs((state) => state.eqNoClip);
  const miniOpen = usePrefs((state) => state.miniOpen);
  const updatePrefs = usePrefs((state) => state.updatePrefs);

  const [popover, setPopover] = useState<PopoverKind>(null);
  const [holdProgress, setHoldProgress] = useState(0);
  const holdTimerRef = useRef<number>(0);
  const popoverWrapRef = useRef<HTMLDivElement>(null);

  const preset = getThemePreset(themeId);
  const isLiked = track ? likedIds.includes(track.id) : false;
  const isDisliked = track ? dislikedIds.includes(track.id) : false;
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

  function commitEq(gains: EqGains, nextEqOn = true) {
    updatePrefs({ eqOn: nextEqOn, eqGains: gains });
    window.setTimeout(syncAudioPrefsToEngines, 0);
  }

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

  return (
    <footer className="player-bar glass" aria-label="Reproductor">
      <div className="player-grid">
        {/* Left: Cover + Meta + Ratings + Save + Offline */}
        <div className="player-meta">
          <button
            type="button"
            className="relative flex items-center gap-3 min-w-0 flex-1 text-left bg-transparent border-0 p-0"
            onClick={() => track && setNowPlayingOpen(!nowPlayingOpen)}
            title={track ? "Abrir pantalla Ahora suena (L)" : undefined}
          >
            {track ? (
              <div className="relative shrink-0">
                <img
                  src={artwork(track)}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={onArtworkError}
                  className={
                    preset.coverShape === "record"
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

          {ratingPrefs.playerDislike ? (
            <button
              type="button"
              className="icon-btn"
              aria-label="No me gusta"
              aria-pressed={isDisliked}
              disabled={!track}
              onClick={() => {
                if (!track) return;
                const nowDis = toggleDislike(track);
                if (nowDis && ratingPrefs.dislikeNotice) {
                  showToast({
                    message: `No me gusta: ${track.title}`,
                    undoLabel: "Deshacer",
                    onUndo: () => toggleDislike(track),
                  });
                }
              }}
            >
              <ThumbsDown className={isDisliked ? "text-[var(--color-accent)]" : undefined} />
            </button>
          ) : null}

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

          <SaveButton track={track} />
          <OfflineDownloadButton track={track} />
        </div>

        {/* Center: Transport + Progress with A-B Loop markers */}
        <div className="player-center">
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
          </div>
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
              className="bg-transparent border-0 p-0 text-right font-mono text-xs text-[var(--color-muted)] hover:text-[var(--color-fg)]"
              title="Alternar tiempo restante"
              onClick={() => setShowRemainingTime(!showRemainingTime)}
            >
              {showRemainingTime ? `-${formatTime(remaining)}` : formatTime(duration || track?.duration || 0)}
            </button>
          </div>
        </div>

        {/* Right: DSP Popovers + Volume + Queue + Mini + Expand */}
        <div ref={popoverWrapRef} className="player-vol relative">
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

          {/* Pace (Speed / Pitch / Reverb) */}
          <button
            type="button"
            className={`icon-btn !w-9 !h-9 hidden md:grid ${speed !== 1 || transpose !== 0 || reverb > 0 ? "text-[var(--color-accent)]" : ""}`}
            title="Ritmo, velocidad, tono y reverb"
            aria-label="Ritmo y reverb"
            aria-pressed={popover === "pace"}
            onClick={() => setPopover(popover === "pace" ? null : "pace")}
          >
            <Gauge className="w-4 h-4" />
          </button>

          {/* EQ 10-band quick popover */}
          <button
            type="button"
            className={`icon-btn !w-9 !h-9 hidden md:grid ${eqOn ? "text-[var(--color-accent)]" : ""}`}
            title="Ecualizador 10 bandas"
            aria-label="Ecualizador"
            aria-pressed={eqOn}
            onClick={() => setPopover(popover === "eq" ? null : "eq")}
          >
            <Sliders className="w-4 h-4" />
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

          {/* Popover: Pace */}
          {popover === "pace" ? (
            <div className="popover-card space-y-3" role="dialog" aria-label="Ritmo y reverb">
              <div className="flex items-center justify-between">
                <strong className="text-sm font-bold">Velocidad, Tono y Reverb</strong>
                <button
                  type="button"
                  className="icon-btn !w-7 !h-7"
                  title="Restablecer ritmo"
                  onClick={() => {
                    updatePrefs({ speed: 1, transpose: 0, reverb: 0 });
                    window.setTimeout(syncAudioPrefsToEngines, 0);
                  }}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span>Velocidad</span>
                  <span className="font-mono">{speed.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  className="range"
                  min={0.5}
                  max={2}
                  step={0.05}
                  value={speed}
                  onChange={(e) => {
                    updatePrefs({ speed: Number(e.target.value) });
                    window.setTimeout(syncAudioPrefsToEngines, 0);
                  }}
                />
              </div>

              <label className="flex items-center justify-between text-xs cursor-pointer">
                <span>Mantener tono al cambiar velocidad</span>
                <input
                  type="checkbox"
                  checked={keepPitch}
                  onChange={(e) => {
                    updatePrefs({ keepPitch: e.target.checked });
                    window.setTimeout(syncAudioPrefsToEngines, 0);
                  }}
                />
              </label>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span>Transposición (semitonos)</span>
                  <span className="font-mono">{transpose > 0 ? `+${transpose}` : transpose} st</span>
                </div>
                <input
                  type="range"
                  className="range"
                  min={-6}
                  max={6}
                  step={1}
                  value={transpose}
                  onChange={(e) => {
                    updatePrefs({ transpose: Number(e.target.value) });
                    window.setTimeout(syncAudioPrefsToEngines, 0);
                  }}
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span>Reverb ({reverb}%)</span>
                  <select
                    className="bg-transparent text-xs"
                    value={reverbRoom}
                    onChange={(e) => {
                      updatePrefs({ reverbRoom: e.target.value as ReverbRoom });
                      window.setTimeout(syncAudioPrefsToEngines, 0);
                    }}
                  >
                    <option value="small">Sala pequeña</option>
                    <option value="medium">Media</option>
                    <option value="large">Grande</option>
                    <option value="hall">Auditorio</option>
                  </select>
                </div>
                <input
                  type="range"
                  className="range"
                  min={0}
                  max={100}
                  step={2}
                  value={reverb}
                  onChange={(e) => {
                    updatePrefs({ reverb: Number(e.target.value) });
                    window.setTimeout(syncAudioPrefsToEngines, 0);
                  }}
                />
              </div>
            </div>
          ) : null}

          {/* Popover: 10-band EQ */}
          {popover === "eq" ? (
            <div className="popover-card !w-[min(24rem,calc(100vw-1.5rem))] space-y-3" role="dialog" aria-label="Ecualizador rápido">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-sm font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={eqOn}
                    onChange={(e) => commitEq(eqGains, e.target.checked)}
                  />
                  <span>Ecualizador</span>
                </label>
                <select
                  className="glass rounded-lg px-2 py-1 text-xs bg-transparent"
                  value={matchEqPresetId(eqGains)}
                  onChange={(e) => {
                    const p = EQ_PRESETS.find((x) => x.id === e.target.value);
                    if (p) commitEq([...p.gains] as EqGains, true);
                  }}
                >
                  <option value="custom">Personalizado</option>
                  {EQ_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-10 gap-1 items-end pt-1">
                {EQ_BAND_LABELS.map((label, idx) => (
                  <div key={label} className="flex flex-col items-center gap-1">
                    <span className="text-[10px] font-mono text-[var(--color-muted)]">
                      {eqGains[idx]! > 0 ? `+${eqGains[idx]}` : eqGains[idx]}
                    </span>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={eqGains[idx]}
                      aria-label={`${label} Hz`}
                      style={{ writingMode: "vertical-lr", direction: "rtl", height: "5.5rem", width: "1rem" }}
                      onChange={(e) => {
                        const nextGains = [...eqGains] as EqGains;
                        nextGains[idx] = Number(e.target.value);
                        commitEq(nextGains, true);
                      }}
                    />
                    <span className="text-[10px] text-[var(--color-muted)]">{label}</span>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between text-xs pt-1 border-t border-[color-mix(in_oklab,var(--color-fg)_12%,transparent)]">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={eqNoClip}
                    onChange={(e) => {
                      updatePrefs({ eqNoClip: e.target.checked });
                      window.setTimeout(syncAudioPrefsToEngines, 0);
                    }}
                  />
                  <span>Sin distorsión (Limiter)</span>
                </label>
                <button
                  type="button"
                  className="text-xs text-[var(--color-accent)] font-semibold"
                  onClick={() => commitEq([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], eqOn)}
                >
                  Plano
                </button>
              </div>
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
                  className="text-xs text-rose-400 pt-1"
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
      </div>
    </footer>
  );
}
