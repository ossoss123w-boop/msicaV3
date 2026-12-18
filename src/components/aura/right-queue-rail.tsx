import { ListMusic, Pause, Play, Shuffle, Trash2 } from "lucide-react";
import { artwork, formatTime, onArtworkError } from "@/lib/media";
import { clearUpcomingQueue, playIndex, shuffleUpcomingQueue, togglePlay, warmTrackStream } from "@/lib/playback";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import { getThemePreset } from "@/lib/ytm-themes";

export function RightQueueRail() {
  const themeId = usePrefs((state) => state.themeId);
  const preset = getThemePreset(themeId);
  const track = useCurrentTrack();
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const playing = usePlayer((state) => state.playing);
  const setNowPlayingOpen = usePlayer((state) => state.setNowPlayingOpen);

  if (!preset.rail) return null;

  return (
    <aside className="right-queue-rail glass" aria-label="Ahora suena y cola">
      <div className="rqr-section-head">
        <strong className="text-xs font-bold uppercase tracking-widest text-[var(--color-muted)]">
          Ahora suena
        </strong>
        {track ? (
          <button
            type="button"
            className="text-[11px] font-semibold text-[var(--color-accent)] hover:underline bg-transparent border-0 p-0"
            onClick={() => setNowPlayingOpen(true)}
          >
            Expandir
          </button>
        ) : null}
      </div>

      {track ? (
        <div className="rqr-now-card">
          <button
            type="button"
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left bg-transparent border-0 p-0"
            onClick={() => setNowPlayingOpen(true)}
          >
            <img
              src={artwork(track)}
              alt={`Portada de ${track.title}`}
              decoding="async"
              referrerPolicy="no-referrer"
              onError={onArtworkError}
              className="w-11 h-11 rounded-lg object-cover shrink-0"
            />
            <div className="min-w-0 flex-1">
              <strong className="block text-sm font-semibold truncate">{track.title}</strong>
              <span className="block text-xs text-[var(--color-muted)] truncate">{track.artist}</span>
            </div>
          </button>
          <button
            type="button"
            className="icon-btn !w-9 !h-9 shrink-0"
            aria-label={playing ? "Pausar canción actual" : "Reproducir canción actual"}
            onClick={() => void togglePlay()}
          >
            {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          </button>
        </div>
      ) : (
        <div className="rqr-empty">
          <ListMusic className="w-4 h-4 text-[var(--color-muted)] shrink-0" />
          <span className="text-xs text-[var(--color-muted)]">Elige cualquier tema para comenzar</span>
        </div>
      )}

      <div className="rqr-section-head mt-4">
        <strong className="text-xs font-bold uppercase tracking-widest text-[var(--color-muted)]">
          A continuación
        </strong>
        {queue.length > 1 ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              className="icon-btn !w-7 !h-7"
              title="Mezclar cola"
              aria-label="Mezclar cola"
              onClick={shuffleUpcomingQueue}
            >
              <Shuffle className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              className="icon-btn !w-7 !h-7 text-[var(--color-muted)] hover:text-[var(--color-danger)]"
              title="Limpiar siguientes"
              aria-label="Limpiar siguientes"
              onClick={clearUpcomingQueue}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : null}
      </div>

      <div className="rqr-list">
        {queue.length === 0 ? (
          <p className="text-xs text-[var(--color-muted)] px-1 py-2">La cola está vacía.</p>
        ) : (
          queue.map((item, idx) => {
            const active = idx === index;
            return (
              <button
                key={`${item.id}-${idx}`}
                type="button"
                className={`rqr-row ${active ? "is-active" : ""}`}
                onPointerEnter={() => {
                  if (!active) warmTrackStream(item);
                }}
                onPointerDown={() => {
                  if (!active) warmTrackStream(item);
                }}
                onClick={() => void playIndex(idx)}
              >
                <img
                  src={artwork(item)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={onArtworkError}
                  className="w-9 h-9 rounded-md object-cover shrink-0"
                />
                <div className="min-w-0 flex-1 text-left">
                  <strong className="block text-[13px] font-medium truncate">{item.title}</strong>
                  <span className="block text-[11px] text-[var(--color-muted)] truncate">
                    {item.artist}
                    {item.duration > 0 ? ` · ${formatTime(item.duration)}` : ""}
                  </span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
