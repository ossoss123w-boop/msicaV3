import { useRef } from "react";
import { Maximize2, Pause, Play, SkipBack, SkipForward, Heart, X } from "lucide-react";
import { artwork, onArtworkError } from "@/lib/media";
import { next, prev, togglePlay } from "@/lib/playback";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";

export function MiniPlayer() {
  const track = useCurrentTrack();
  const playing = usePlayer((state) => state.playing);
  const progress = usePlayer((state) => state.progress);
  const lyricsData = usePlayer((state) => state.lyricsData);
  const setNowPlayingOpen = usePlayer((state) => state.setNowPlayingOpen);

  const miniOpen = usePrefs((state) => state.miniOpen);
  const miniPill = usePrefs((state) => state.miniPill);
  const miniAutohide = usePrefs((state) => state.miniAutohide);
  const miniPillExtended = usePrefs((state) => state.miniPillExtended);
  const miniCoverBg = usePrefs((state) => state.miniCoverBg);
  const miniCoverBlur = usePrefs((state) => state.miniCoverBlur);
  const miniCoverOpacity = usePrefs((state) => state.miniCoverOpacity);
  const miniPos = usePrefs((state) => state.miniPos);
  const liked = usePrefs((state) => state.liked);
  const toggleLike = usePrefs((state) => state.toggleLike);
  const updatePrefs = usePrefs((state) => state.updatePrefs);

  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  if (!miniOpen) return null;
  if (miniAutohide && !track) return null;

  const isLiked = track ? liked.includes(track.id) : false;
  const defaultX =
    typeof window !== "undefined" ? Math.max(12, Math.round((window.innerWidth - 344) / 2)) : 24;
  const posX = miniPos?.x ?? defaultX;
  const posY = miniPos?.y ?? 78;

  // Find current lyric line if synced lyrics loaded
  const ms = progress * 1000;
  let activeLyric = "";
  if (lyricsData?.synced?.length) {
    for (let i = lyricsData.synced.length - 1; i >= 0; i -= 1) {
      if ((lyricsData.synced[i]?.timeMs ?? 0) <= ms) {
        activeLyric = lyricsData.synced[i]?.text ?? "";
        break;
      }
    }
  }

  function startDrag(e: React.PointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest("button")) return;
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: posX, origY: posY };
    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current) return;
      const dx = ev.clientX - dragRef.current.startX;
      const dy = ev.clientY - dragRef.current.startY;
      updatePrefs({
        miniPos: {
          x: Math.max(8, Math.min(window.innerWidth - 260, dragRef.current.origX + dx)),
          y: Math.max(8, Math.min(window.innerHeight - 100, dragRef.current.origY + dy)),
        },
      });
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  return (
    <div
      className={`mini-floating ${miniPill ? "!rounded-full" : ""}`}
      style={{
        left: `${posX}px`,
        top: `${posY}px`,
        width: miniPill ? (miniPillExtended ? "21.5rem" : "16.5rem") : "22rem",
        maxWidth: "calc(100vw - 1.5rem)",
      }}
      onPointerDown={startDrag}
      role="region"
      aria-label="Mini reproductor"
    >
      {miniCoverBg && track ? (
        <div
          className="absolute inset-0 bg-cover bg-center pointer-events-none"
          style={{
            backgroundImage: `url(${artwork(track)})`,
            filter: `blur(${miniCoverBlur}px)`,
            opacity: miniCoverOpacity / 100,
            transform: "scale(1.15)",
          }}
        />
      ) : null}

      <div className="relative z-10 p-2.5 flex items-center gap-2.5 cursor-grab active:cursor-grabbing">
        {track ? (
          <img
            className={`w-11 h-11 object-cover shrink-0 ${miniPill ? "rounded-full" : "rounded-lg"}`}
            src={artwork(track)}
            alt={`Portada de ${track.title} de ${track.artist}`}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={onArtworkError}
          />
        ) : null}

        <div className="min-w-0 flex-1">
          <strong className="block text-xs font-bold truncate">{track?.title ?? "Sin música"}</strong>
          <span className="block text-[11px] text-[var(--color-muted)] truncate">
            {activeLyric || track?.artist || "BY MONTA"}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {!miniPill || miniPillExtended ? (
            <button type="button" className="icon-btn !w-7 !h-7" aria-label="Anterior" onClick={() => void prev()}>
              <SkipBack className="w-3.5 h-3.5" />
            </button>
          ) : null}
          <button
            type="button"
            className="play-btn !w-8 !h-8"
            aria-label={playing ? "Pausar" : "Reproducir"}
            onClick={() => void togglePlay()}
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          {!miniPill || miniPillExtended ? (
            <button type="button" className="icon-btn !w-7 !h-7" aria-label="Siguiente" onClick={() => void next()}>
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          ) : null}
          {!miniPill && track ? (
            <button
              type="button"
              className="icon-btn !w-7 !h-7"
              aria-label="Me gusta"
              onClick={() => toggleLike(track)}
            >
              <Heart className={`w-3.5 h-3.5 ${isLiked ? "is-fill" : ""}`} />
            </button>
          ) : null}
          <button
            type="button"
            className="icon-btn !w-7 !h-7"
            title="Expandir"
            aria-label="Abrir Ahora suena"
            onClick={() => setNowPlayingOpen(true)}
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className="icon-btn !w-7 !h-7"
            aria-label="Cerrar mini reproductor"
            onClick={() => updatePrefs({ miniOpen: false })}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
