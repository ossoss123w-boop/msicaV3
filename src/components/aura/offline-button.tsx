import { AlertCircle, Check, Download, Loader2 } from "lucide-react";
import { downloadTrackOffline, downloadTracksOffline, removeOfflineTrack, useOfflineDownloads } from "@/lib/offline-download";
import { usePrefs } from "@/lib/prefs";
import type { Track } from "@/lib/types";

export function OfflineDownloadButton({ track }: { track: Track | null }) {
  const isLocal = Boolean(track && (track.engine === "local" || track.id.startsWith("local:")));
  const isSaved = usePrefs((state) => (track ? state.offlineTrackIds.includes(track.id) || isLocal : false));
  const downloadState = useOfflineDownloads((state) => (track ? state.active[track.id] : undefined));

  if (!track) {
    return (
      <button type="button" className="icon-btn offline-btn" aria-label="Guardar offline" disabled>
        <Download />
      </button>
    );
  }

  const busy = downloadState?.status === "downloading";
  const hasError = downloadState?.status === "error";

  return (
    <button
      type="button"
      className={isSaved ? "icon-btn offline-btn is-saved" : hasError ? "icon-btn offline-btn is-error" : "icon-btn offline-btn"}
      aria-label={
        busy
          ? `Descargando ${track.title} (${downloadState.progress}%)`
          : isLocal
            ? `${track.title} ya está en el dispositivo`
            : isSaved
              ? `Quitar ${track.title} de offline`
              : `Descargar ${track.title} para escuchar offline`
      }
      aria-pressed={isSaved}
      title={hasError ? downloadState?.error : isSaved ? "Guardada sin conexión" : "Guardar offline"}
      disabled={busy || isLocal}
      onClick={() => {
        if (isLocal || busy) return;
        if (isSaved) {
          void removeOfflineTrack(track);
        } else {
          void downloadTrackOffline(track);
        }
      }}
    >
      {busy ? <Loader2 className="spin" /> : isSaved ? <Check /> : hasError ? <AlertCircle /> : <Download />}
    </button>
  );
}

export function OfflinePlaylistButton({ tracks }: { tracks: Track[] }) {
  const offlineTrackIds = usePrefs((state) => state.offlineTrackIds);
  const localTrackIds = usePrefs((state) => state.localTrackIds);
  const batchBusy = useOfflineDownloads((state) => state.batchBusy);

  if (!tracks.length) return null;

  const savedSet = new Set([...offlineTrackIds, ...localTrackIds]);
  const pending = tracks.filter(
    (track) => track.engine !== "local" && !track.id.startsWith("local:") && !savedSet.has(track.id),
  );
  const allSaved = pending.length === 0;

  return (
    <button
      type="button"
      className={allSaved ? "ghost-btn glass offline-all-btn is-saved" : "ghost-btn glass offline-all-btn"}
      disabled={batchBusy || allSaved}
      aria-label={allSaved ? "Todas las canciones guardadas offline" : "Descargar todas las canciones offline"}
      onClick={() => {
        if (!batchBusy && pending.length > 0) {
          void downloadTracksOffline(pending);
        }
      }}
    >
      {batchBusy ? <Loader2 className="spin" /> : allSaved ? <Check /> : <Download />}
      <span>{batchBusy ? "Descargando..." : allSaved ? "Offline listo" : `Descargar (${pending.length})`}</span>
    </button>
  );
}

export function OfflineToast() {
  const notice = useOfflineDownloads((state) => state.notice);
  if (!notice) return null;
  return (
    <div
      key={notice.id}
      className={notice.kind === "error" ? "offline-pill glass is-error" : "offline-pill glass"}
      role="status"
      aria-live="polite"
    >
      {notice.kind === "error" ? <AlertCircle /> : <Check />}
      <span>{notice.text}</span>
    </div>
  );
}
