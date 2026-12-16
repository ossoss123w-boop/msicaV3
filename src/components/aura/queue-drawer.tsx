import { ArrowDown, ArrowUp, ListMusic, Play, Shuffle, Trash2, X } from "lucide-react";
import { artwork, formatTime, onArtworkError } from "@/lib/media";
import {
  clearUpcomingQueue,
  moveQueueItem,
  playIndex,
  removeFromQueue,
  shuffleUpcomingQueue,
} from "@/lib/playback";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";

export function QueueDrawer() {
  const open = usePlayer((state) => state.queueDrawerOpen);
  const setOpen = usePlayer((state) => state.setQueueDrawerOpen);
  const queue = usePlayer((state) => state.queue);
  const index = usePlayer((state) => state.index);
  const autoplay = usePrefs((state) => state.autoplay);
  const updatePrefs = usePrefs((state) => state.updatePrefs);
  const createPlaylist = usePrefs((state) => state.createPlaylist);
  const showToast = usePlayer((state) => state.showToast);

  if (!open) return null;

  return (
    <aside
      className="fixed top-3 right-3 bottom-24 z-34 w-[min(23rem,calc(100vw-1.5rem))] rounded-2xl glass bg-[color-mix(in_oklab,var(--color-ink)_90%,var(--color-glass)_10%)] border border-[color-mix(in_oklab,var(--color-fg)_15%,transparent)] shadow-2xl flex flex-col overflow-hidden"
      aria-label="Cola de reproducción"
    >
      <div className="p-4 border-b border-[color-mix(in_oklab,var(--color-fg)_12%,transparent)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ListMusic className="w-4 h-4 text-[var(--color-accent)]" />
          <strong className="text-sm font-bold">A continuación ({queue.length})</strong>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="icon-btn !w-8 !h-8"
            title="Mezclar cola"
            aria-label="Mezclar cola"
            onClick={shuffleUpcomingQueue}
          >
            <Shuffle className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className="icon-btn !w-8 !h-8"
            title="Vaciar siguientes"
            aria-label="Vaciar siguientes"
            onClick={clearUpcomingQueue}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className="icon-btn !w-8 !h-8"
            aria-label="Cerrar cola"
            onClick={() => setOpen(false)}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="px-4 py-2.5 border-b border-[color-mix(in_oklab,var(--color-fg)_10%,transparent)] flex items-center justify-between text-xs">
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={autoplay}
            onChange={(e) => updatePrefs({ autoplay: e.target.checked })}
          />
          <span>Reproducción automática</span>
        </label>
        {queue.length > 0 ? (
          <button
            type="button"
            className="text-[var(--color-accent)] font-semibold"
            onClick={() => {
              const id = createPlaylist(`Cola ${new Date().toLocaleDateString()}`, queue);
              if (id) showToast({ message: "Cola guardada como nueva playlist", kind: "success" });
            }}
          >
            Guardar lista
          </button>
        ) : null}
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {queue.length === 0 ? (
          <p className="text-xs text-[var(--color-muted)] p-4 text-center">No hay canciones en la cola.</p>
        ) : (
          queue.map((item, idx) => {
            const active = idx === index;
            return (
              <div
                key={`${item.id}-${idx}`}
                className={`flex items-center gap-2 p-2 rounded-xl transition-colors ${
                  active
                    ? "bg-[color-mix(in_oklab,var(--color-accent)_18%,transparent)] border border-[color-mix(in_oklab,var(--color-accent)_45%,transparent)]"
                    : "hover:bg-[color-mix(in_oklab,var(--color-fg)_7%,transparent)]"
                }`}
              >
                <button
                  type="button"
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left bg-transparent border-0 p-0"
                  onClick={() => void playIndex(idx)}
                >
                  <div className="relative w-10 h-10 rounded-lg overflow-hidden shrink-0">
                    <img
                      className="w-full h-full object-cover"
                      src={artwork(item)}
                      alt={`Portada de ${item.title} de ${item.artist}`}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={onArtworkError}
                    />
                    {active ? (
                      <span className="absolute inset-0 bg-black/45 grid place-items-center text-white">
                        <Play className="w-4 h-4 fill-current" />
                      </span>
                    ) : null}
                  </div>
                  <div className="min-w-0">
                    <strong className="block text-xs font-semibold truncate">{item.title}</strong>
                    <span className="block text-[11px] text-[var(--color-muted)] truncate">
                      {item.artist} {item.duration ? `· ${formatTime(item.duration)}` : ""}
                    </span>
                  </div>
                </button>
                {!active ? (
                  <div className="flex items-center shrink-0">
                    <button
                      type="button"
                      className="icon-btn !w-7 !h-7"
                      aria-label="Subir"
                      disabled={idx <= 0}
                      onClick={() => moveQueueItem(idx, idx - 1)}
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn !w-7 !h-7"
                      aria-label="Bajar"
                      disabled={idx >= queue.length - 1}
                      onClick={() => moveQueueItem(idx, idx + 1)}
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn !w-7 !h-7 text-[var(--color-muted)] hover:text-[var(--color-danger)]"
                      aria-label="Quitar de la cola"
                      onClick={() => removeFromQueue(idx)}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
