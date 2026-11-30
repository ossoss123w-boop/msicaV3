import { useEffect, useState } from "react";
import { ArrowLeft, AudioLines, Disc3, Heart, History, ListMusic, Trash2, Upload } from "lucide-react";
import { searchTracksApi } from "@/lib/api";
import { searchCatalog, tracksFrom } from "@/lib/catalog";
import { deleteLocalAudioBlob, saveLocalAudioFiles } from "@/lib/local-library";
import { artwork, formatTime, onArtworkError } from "@/lib/media";
import { playTrack } from "@/lib/playback";
import { isNativeAudioTrack } from "@/lib/playback-logic";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type { Track } from "@/lib/types";
import { NewPlaylistButton } from "@/components/aura/playlist-dialog";

function TrackRows({
  tracks,
  onRemove,
}: {
  tracks: Track[];
  onRemove?: (track: Track) => void;
}) {
  if (!tracks.length) return <p className="note">Todavía no hay canciones aquí.</p>;
  return (
    <ul className="track-list">
      {tracks.map((track) => {
        const isLocal = track.engine === "local" || track.id.startsWith("local:");
        const nativeBg = isNativeAudioTrack(track);
        return (
          <li key={track.id}>
            <div className="track-line glass">
              <button type="button" className="result-row bare" onClick={() => void playTrack(track, tracks)}>
                <img src={artwork(track)} alt="" referrerPolicy="no-referrer" onError={onArtworkError} />
                <span>
                  <span className="result-title clamp-2">{track.title}</span>
                  <span className="result-artist">
                    {track.artist} · {isLocal ? "Offline · 2º plano" : nativeBg ? "Audio · 2º plano" : "2º plano"}
                  </span>
                </span>
                <span className="result-artist">{formatTime(track.duration)}</span>
              </button>
              {onRemove ? (
                <button type="button" className="danger" aria-label={`Quitar ${track.title}`} onClick={() => onRemove(track)}>
                  <Trash2 />
                </button>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function HistoryView() {
  const recents = usePrefs((state) => state.recents);
  const known = usePrefs((state) => state.known);
  const tracks = tracksFrom(recents, known);

  return (
    <div>
      <h2>Historial</h2>
      <p className="note">Lo último que pusiste en este navegador.</p>
      <TrackRows tracks={tracks} />
    </div>
  );
}

export function LikesView() {
  const liked = usePrefs((state) => state.liked);
  const known = usePrefs((state) => state.known);
  const toggleLike = usePrefs((state) => state.toggleLike);
  const tracks = tracksFrom(liked, known);

  return (
    <div>
      <div className="library-head">
        <div>
          <h2>Me gusta</h2>
          <p>{tracks.length} canciones</p>
        </div>
        {tracks[0] ? (
          <button type="button" className="solid-btn" onClick={() => void playTrack(tracks[0] as Track, tracks)}>
            Reproducir
          </button>
        ) : null}
      </div>
      <TrackRows tracks={tracks} onRemove={(track) => toggleLike(track)} />
    </div>
  );
}

export function AlbumsView() {
  return (
    <div className="empty-block">
      <span className="tile-mark" aria-hidden="true">
        <Disc3 />
      </span>
      <h2>Álbumes</h2>
      <p className="note">Aún no hay álbumes guardados. Las listas que importes desde Spotify aparecen en Playlists.</p>
    </div>
  );
}

export function PlaylistsView() {
  const playlists = usePrefs((state) => state.userPlaylists);
  const known = usePrefs((state) => state.known);
  const setFocus = usePlayer((state) => state.setLibraryFocus);
  const setView = usePlayer((state) => state.setView);

  return (
    <div>
      <div className="library-head">
        <div>
          <h2>Playlists</h2>
          <p>Las que crees tú.</p>
        </div>
        <NewPlaylistButton className="plus-btn solid-plus" />
      </div>
      {playlists.length === 0 ? <p className="note">Pulsa + para crear una o importar un enlace de Spotify.</p> : null}
      <div className="tile-grid">
        {playlists.map((playlist) => {
          const coverId = playlist.trackIds[0];
          const cover = coverId ? known[coverId] ?? coverId : null;
          return (
            <button
              key={playlist.id}
              type="button"
              className="tile glass"
              onClick={() => {
                setFocus(playlist.id);
                setView("playlist");
              }}
            >
              {cover ? (
                <img className="tile-cover" src={artwork(cover)} alt="" referrerPolicy="no-referrer" onError={onArtworkError} />
              ) : (
                <span className="tile-mark">{playlist.name.slice(0, 1)}</span>
              )}
              <span>
                <strong>{playlist.name}</strong>
                <p>{playlist.trackIds.length} canciones</p>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function PlaylistDetail() {
  const focus = usePlayer((state) => state.libraryFocus);
  const setView = usePlayer((state) => state.setView);
  const playlists = usePrefs((state) => state.userPlaylists);
  const known = usePrefs((state) => state.known);
  const deletePlaylist = usePrefs((state) => state.deletePlaylist);
  const removeTrack = usePrefs((state) => state.removeTrack);
  const addTrack = usePrefs((state) => state.addTrack);
  const owned = playlists.find((playlist) => playlist.id === focus) ?? null;
  const tracks = tracksFrom(owned?.trackIds ?? [], known);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Track[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "done">("idle");

  useEffect(() => {
    const q = query.trim();
    if (!owned || q.length < 2) {
      setResults([]);
      setStatus("idle");
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setStatus("loading");
      searchTracksApi(q, controller.signal)
        .then((response) => {
          if (controller.signal.aborted) return;
          setResults(response.results);
          setStatus("done");
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setResults(searchCatalog(q));
          setStatus("done");
        });
    }, 360);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [owned, query]);

  if (!owned) {
    return (
      <div>
        <button type="button" className="back-btn" onClick={() => setView("playlists")}>
          <ArrowLeft />
          Playlists
        </button>
        <p className="note">Esa playlist ya no está.</p>
      </div>
    );
  }

  return (
    <div>
      <button type="button" className="back-btn" onClick={() => setView("playlists")}>
        <ArrowLeft />
        Playlists
      </button>
      <div className="library-head">
        <div>
          <h2>{owned.name}</h2>
          <p>{tracks.length} canciones</p>
        </div>
        <div className="row-actions">
          {tracks[0] ? (
            <button type="button" className="solid-btn" onClick={() => void playTrack(tracks[0] as Track, tracks)}>
              Reproducir
            </button>
          ) : null}
          <button
            type="button"
            className="danger"
            aria-label="Eliminar playlist"
            onClick={() => {
              deletePlaylist(owned.id);
              setView("playlists");
            }}
          >
            <Trash2 />
          </button>
        </div>
      </div>
      <label className="search-field glass add-search">
        <input
          value={query}
          placeholder="Añadir canciones"
          aria-label="Buscar canciones para añadir"
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {status === "loading" ? <p className="note">Buscando…</p> : null}
      {results.length > 0 ? (
        <ul className="result-list">
          {results.map((track) => {
            const saved = owned.trackIds.includes(track.id);
            return (
              <li key={track.id}>
                <div className="track-line glass">
                  <button type="button" className="result-row bare" onClick={() => void playTrack(track, results)}>
                    <img src={artwork(track)} alt="" referrerPolicy="no-referrer" onError={onArtworkError} />
                    <span>
                      <span className="result-title clamp-2">{track.title}</span>
                      <span className="result-artist">{track.artist}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="text-btn"
                    disabled={saved}
                    onClick={() => addTrack(owned.id, track)}
                  >
                    {saved ? "Añadida" : "Añadir"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      <TrackRows tracks={tracks} onRemove={(track) => removeTrack(owned.id, track.id)} />
    </div>
  );
}

export function LibraryView() {
  const liked = usePrefs((state) => state.liked.length);
  const recents = usePrefs((state) => state.recents.length);
  const playlists = usePrefs((state) => state.userPlaylists.length);
  const localTrackIds = usePrefs((state) => state.localTrackIds);
  const known = usePrefs((state) => state.known);
  const addLocalTracks = usePrefs((state) => state.addLocalTracks);
  const removeLocalTrack = usePrefs((state) => state.removeLocalTrack);
  const setView = usePlayer((state) => state.setView);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);

  const localTracks = tracksFrom(localTrackIds, known);

  const cards = [
    { id: "likes" as const, label: "Me gusta", detail: `${liked} canciones`, icon: Heart },
    { id: "history" as const, label: "Historial", detail: `${recents} recientes`, icon: History },
    { id: "playlists" as const, label: "Playlists", detail: `${playlists} listas`, icon: ListMusic },
    { id: "dj" as const, label: "DJ", detail: "Cola continua", icon: AudioLines },
  ];

  return (
    <div>
      <div className="library-head">
        <div>
          <h2>Biblioteca</h2>
          <p className="note">Todo lo que guardas se queda en este dispositivo.</p>
        </div>
        <label className="solid-btn file-btn-inline">
          <Upload />
          <span>Subir MP3 / Audio</span>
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
                    setUploadStatus("No se encontraron archivos de audio compatibles.");
                    return;
                  }
                  addLocalTracks(saved);
                  setUploadStatus(`${saved.length} pista(s) guardada(s) para escuchar offline y en 2º plano.`);
                })
                .catch(() => setUploadStatus("Error al guardar el archivo de audio."));
            }}
          />
        </label>
      </div>
      {uploadStatus ? <p className="note">{uploadStatus}</p> : null}

      <div className="tile-grid">
        {cards.map((card) => (
          <button key={card.id} type="button" className="tile glass" onClick={() => setView(card.id)}>
            <span className="tile-mark" aria-hidden="true">
              <card.icon />
            </span>
            <span>
              <strong>{card.label}</strong>
              <p>{card.detail}</p>
            </span>
          </button>
        ))}
      </div>

      <section className="section">
        <div className="section-head">
          <div>
            <h2>Tus archivos (Offline · 2º plano)</h2>
            <p className="note">Sube canciones de tu móvil para escucharlas sin conexión y con pantalla bloqueada.</p>
          </div>
          {localTracks[0] ? (
            <button type="button" className="solid-btn" onClick={() => void playTrack(localTracks[0] as Track, localTracks)}>
              Reproducir
            </button>
          ) : null}
        </div>
        <TrackRows
          tracks={localTracks}
          onRemove={(track) => {
            void deleteLocalAudioBlob(track.id);
            removeLocalTrack(track.id);
          }}
        />
      </section>
    </div>
  );
}
