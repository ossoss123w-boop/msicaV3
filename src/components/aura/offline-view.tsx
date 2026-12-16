import { useEffect, useState } from "react";
import { Download, Play, Trash2, Upload, WifiOff } from "lucide-react";
import { tracksFrom } from "@/lib/catalog";
import { saveLocalAudioFiles } from "@/lib/local-library";
import { artwork, formatTime, onArtworkError } from "@/lib/media";
import { removeOfflineTrack, syncOfflineArtworksOnBoot, useOfflineDownloads } from "@/lib/offline-download";
import { collectOfflineTrackIds } from "@/lib/offline-parsers";
import { playTrack } from "@/lib/playback";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type { Track } from "@/lib/types";

export function OfflineView() {
  const offlineTrackIds = usePrefs((state) => state.offlineTrackIds);
  const localTrackIds = usePrefs((state) => state.localTrackIds);
  const known = usePrefs((state) => state.known);
  const addLocalTracks = usePrefs((state) => state.addLocalTracks);
  const setView = usePlayer((state) => state.setView);
  const artRevision = useOfflineDownloads((state) => state.artRevision);
  const [uploadNote, setUploadNote] = useState<string | null>(null);

  useEffect(() => {
    void syncOfflineArtworksOnBoot();
  }, [offlineTrackIds.length, localTrackIds.length]);

  const allOfflineIds = collectOfflineTrackIds(offlineTrackIds, localTrackIds);
  const tracks = tracksFrom(allOfflineIds, known);

  return (
    <div data-art-rev={artRevision}>
      <div className="library-head">
        <div>
          <h2>Offline</h2>
          <p className="note">
            {tracks.length === 1
              ? "1 canción guardada para escuchar sin internet ni datos."
              : `${tracks.length} canciones guardadas para escuchar sin internet ni datos.`}
          </p>
        </div>
        <div className="row-actions">
          {tracks[0] ? (
            <button type="button" className="solid-btn" onClick={() => void playTrack(tracks[0] as Track, tracks)}>
              <Play />
              <span>Reproducir todo</span>
            </button>
          ) : null}
          <label className="ghost-btn glass upload-pill file-btn-inline">
            <Upload />
            <span className="full-label">Subir audio</span>
            <span className="short-label">Subir</span>
            <input
              className="sr-file"
              type="file"
              accept="audio/*,.mp3,.m4a,.wav,.ogg,.flac,.aac"
              multiple
              onChange={(event) => {
                const files = event.target.files;
                if (!files || !files.length) return;
                void saveLocalAudioFiles(files)
                  .then((saved) => {
                    event.target.value = "";
                    if (!saved.length) {
                      setUploadNote("No se encontraron archivos de audio compatibles.");
                      return;
                    }
                    addLocalTracks(saved);
                    setUploadNote(`${saved.length} pista(s) añadida(s) a tu lista Offline.`);
                  })
                  .catch(() => setUploadNote("No se pudieron guardar los archivos de audio."));
              }}
            />
          </label>
        </div>
      </div>

      {uploadNote ? <p className="note">{uploadNote}</p> : null}

      {tracks.length === 0 ? (
        <div className="panel offline-empty">
          <span className="tile-mark" aria-hidden="true">
            <WifiOff />
          </span>
          <h3>Sin canciones descargadas</h3>
          <p className="note">
            Pulsa el icono de descargar <Download className="inline-icon" aria-hidden="true" /> en cualquier canción del buscador, el reproductor o tus playlists para guardarla dentro de la app y oírla sin datos.
          </p>
          <button type="button" className="solid-btn" onClick={() => setView("search")}>
            Buscar música para descargar
          </button>
        </div>
      ) : (
        <ul className="track-list" aria-label="Canciones offline">
          {tracks.map((track) => (
            <li key={track.id}>
              <div className="track-line glass">
                <button type="button" className="result-row bare" onClick={() => void playTrack(track, tracks)}>
                  <img
                    src={artwork(track)}
                    alt={`Portada de ${track.title} de ${track.artist}`}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={onArtworkError}
                  />
                  <span>
                    <span className="result-title clamp-2">{track.title}</span>
                    <span className="result-artist">{track.artist} · Sin conexión</span>
                  </span>
                  <span className="result-artist">{track.duration ? formatTime(track.duration) : ""}</span>
                </button>
                <button
                  type="button"
                  className="danger"
                  aria-label={`Eliminar ${track.title} de offline`}
                  onClick={() => void removeOfflineTrack(track)}
                >
                  <Trash2 />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
