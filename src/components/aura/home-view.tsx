import { useEffect, useState } from "react";
import { Play, Upload } from "lucide-react";
import { fetchDiscoverTracks } from "@/lib/api";
import { PLAYLISTS, TRACKS, tracksFrom } from "@/lib/catalog";
import { saveLocalAudioFiles } from "@/lib/local-library";
import { artwork, onArtworkError } from "@/lib/media";
import { useOfflineDownloads } from "@/lib/offline-download";
import { collectOfflineTrackIds } from "@/lib/offline-parsers";
import { playTrack } from "@/lib/playback";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type { Track } from "@/lib/types";
import { TrackCard } from "@/components/aura/track-card";

function Rail({ title, tracks, hint }: { title: string; tracks: Track[]; hint?: string }) {
  if (!tracks.length) return null;
  return (
    <section className="section">
      <div className="section-head">
        <div>
          <h2>{title}</h2>
          {hint ? <p className="note">{hint}</p> : null}
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label={`Reproducir ${title}`}
          onClick={() => {
            const first = tracks[0];
            if (first) void playTrack(first, tracks);
          }}
        >
          <Play />
        </button>
      </div>
      <div className="rail">
        {tracks.map((track) => (
          <TrackCard key={track.id} track={track} queue={tracks} />
        ))}
      </div>
    </section>
  );
}

export function HomeView() {
  const recents = usePrefs((state) => state.recents);
  const liked = usePrefs((state) => state.liked);
  const offlineTrackIds = usePrefs((state) => state.offlineTrackIds);
  const localTrackIds = usePrefs((state) => state.localTrackIds);
  const known = usePrefs((state) => state.known);
  const addLocalTracks = usePrefs((state) => state.addLocalTracks);
  const remember = usePrefs((state) => state.remember);
  const setView = usePlayer((state) => state.setView);
  const artRevision = useOfflineDownloads((state) => state.artRevision);

  const [discoverTracks, setDiscoverTracks] = useState<Track[]>(() => TRACKS.slice(0, 12));
  const [uploadNote, setUploadNote] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchDiscoverTracks(controller.signal)
      .then((tracks) => {
        if (controller.signal.aborted || !tracks.length) return;
        setDiscoverTracks(tracks);
        remember(tracks);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [remember]);

  const recentTracks = tracksFrom(recents, known);
  const likedTracks = tracksFrom(liked, known);
  const offlineTracks = tracksFrom(collectOfflineTrackIds(offlineTrackIds, localTrackIds), known);

  return (
    <div data-art-rev={artRevision}>
      <section className="section">
        <div className="section-head">
          <div>
            <h2>Descubrir</h2>
            <p className="note">Lo más escuchado en SoundCloud, YouTube Music y tus canciones guardadas.</p>
          </div>
          <label className="ghost-btn glass upload-pill">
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
                      setUploadNote("No se encontraron archivos de audio válidos.");
                      return;
                    }
                    addLocalTracks(saved);
                    setUploadNote(`${saved.length} pista(s) guardada(s) en tu lista Offline.`);
                    const first = saved[0];
                    if (first) void playTrack(first, saved);
                  })
                  .catch(() => setUploadNote("No se pudieron guardar los archivos de audio."));
              }}
            />
          </label>
        </div>
        {uploadNote ? <p className="note">{uploadNote}</p> : null}
        {discoverTracks.length > 0 ? (
          <div className="rail">
            {discoverTracks.map((track) => (
              <TrackCard key={track.id} track={track} queue={discoverTracks} />
            ))}
          </div>
        ) : null}
      </section>

      {offlineTracks.length > 0 ? (
        <section className="section">
          <div className="section-head">
            <div>
              <h2>Tu música Offline</h2>
              <p className="note">Lista disponible sin conexión ni datos móviles.</p>
            </div>
            <button type="button" className="text-btn" onClick={() => setView("offline")}>
              Ver todas ({offlineTracks.length})
            </button>
          </div>
          <div className="rail">
            {offlineTracks.slice(0, 12).map((track) => (
              <TrackCard key={track.id} track={track} queue={offlineTracks} />
            ))}
          </div>
        </section>
      ) : null}

      <section className="section">
        <div className="section-head">
          <div>
            <h2>Para empezar</h2>
            <p className="note">Elige un ambiente. No se guarda como playlist.</p>
          </div>
        </div>
        <div className="rail">
          {PLAYLISTS.map((playlist) => {
            const tracks = tracksFrom(playlist.trackIds);
            const cover = tracks[0];
            return (
              <button
                key={playlist.id}
                type="button"
                className="genre-card"
                onClick={() => {
                  const first = tracks[0];
                  if (first) void playTrack(first, tracks);
                }}
              >
                {cover ? <img src={artwork(cover)} alt="" referrerPolicy="no-referrer" onError={onArtworkError} /> : null}
                <span>
                  {(() => {
                    const label = playlist.name.replace(/^Aura\s+/i, "");
                    return label.charAt(0).toUpperCase() + label.slice(1);
                  })()}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <Rail title="Recientes" hint="Según lo que acabas de poner." tracks={recentTracks} />
      <Rail title="Me gusta" tracks={likedTracks} />
    </div>
  );
}
