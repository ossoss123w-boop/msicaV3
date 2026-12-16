import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  BookmarkCheck,
  Disc3,
  Heart,
  Pencil,
  Pin,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  User,
} from "lucide-react";
import { searchTracksApi } from "@/lib/api";
import { PLAYLISTS, tracksFrom } from "@/lib/catalog";
import {
  HONEYPOT_FIELD_NAME,
  isHoneypotFilled,
  validatePlaylistName,
  validateSearchInput,
} from "@/lib/form-security";
import { saveLocalAudioFiles } from "@/lib/local-library";
import { artwork, formatTime, onArtworkError } from "@/lib/media";
import { playTrack } from "@/lib/playback";
import { usePlayer } from "@/lib/player";
import { MAX_RECENT_HISTORY, usePrefs } from "@/lib/prefs";
import { usePrivacyStore } from "@/lib/privacy-analytics";
import type { LibTab, Track } from "@/lib/types";
import { OfflinePlaylistButton } from "./offline-button";
import { OfflineView } from "./offline-view";
import { NewPlaylistButton } from "./playlist-dialog";
import { TrackActionIcons, TrackCard } from "./track-card";

const LIBRARY_TABS: { id: LibTab; label: string }[] = [
  { id: "playlists", label: "Listas" },
  { id: "saved", label: "Guardadas" },
  { id: "songs", label: "Me gusta" },
  { id: "albums", label: "Álbumes" },
  { id: "artists", label: "Artistas" },
  { id: "podcasts", label: "Pódcasts" },
  { id: "history", label: "Historial" },
  { id: "uploads", label: "Subidas" },
  { id: "downloads", label: "Descargas" },
];

export function TrackRows({
  tracks,
  empty,
  removeLabel,
  onRemove,
  emptyAction,
}: {
  tracks: Track[];
  empty: string;
  removeLabel?: string;
  onRemove?: (id: string) => void;
  emptyAction?: { label: string; onClick: () => void };
}) {
  const disliked = usePrefs((state) => state.disliked);
  const dimDisliked = usePrefs((state) => state.ratingPrefs.dimDisliked);
  const openArtist = usePlayer((state) => state.openArtist);

  if (tracks.length === 0) {
    return (
      <div className="panel p-6 mt-3">
        <p className="note !mt-0">{empty}</p>
        {emptyAction ? (
          <button type="button" className="solid-btn mt-3" onClick={emptyAction.onClick}>
            {emptyAction.label}
          </button>
        ) : null}
      </div>
    );
  }
  return (
    <ul className="track-list">
      {tracks.map((track) => {
        const isDisliked = disliked.includes(track.id);
        return (
          <li key={track.id}>
            <div className={`track-line glass ${isDisliked && dimDisliked ? "opacity-45" : ""}`}>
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
                  <span
                    className="result-artist hover:underline"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (track.artist) openArtist(track.artist);
                    }}
                  >
                    {track.artist}
                  </span>
                </span>
                <span className="result-artist">{track.duration ? formatTime(track.duration) : ""}</span>
              </button>
              <TrackActionIcons track={track} compact />
              {onRemove ? (
                <button
                  type="button"
                  className="danger"
                  aria-label={removeLabel ?? `Quitar ${track.title}`}
                  onClick={() => onRemove(track.id)}
                >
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

export function UnifiedLibraryView() {
  const libTab = usePlayer((state) => state.libTab);
  const setLibTab = usePlayer((state) => state.setLibTab);
  const setView = usePlayer((state) => state.setView);
  const openArtist = usePlayer((state) => state.openArtist);
  const openAlbum = usePlayer((state) => state.openAlbum);

  const userPlaylists = usePrefs((state) => state.userPlaylists);
  const pinnedIds = usePrefs((state) => state.pinnedPlaylistIds);
  const togglePinPlaylist = usePrefs((state) => state.togglePinPlaylist);
  const savedSongIds = usePrefs((state) => state.savedSongIds);
  const liked = usePrefs((state) => state.liked);
  const recents = usePrefs((state) => state.recents);
  const localTrackIds = usePrefs((state) => state.localTrackIds);
  const followedArtists = usePrefs((state) => state.followedArtists);
  const savedAlbumIds = usePrefs((state) => state.savedAlbumIds);
  const known = usePrefs((state) => state.known);
  const showPodcasts = usePrefs((state) => state.showPodcasts);
  const addLocalTracks = usePrefs((state) => state.addLocalTracks);
  const removeLocalTrack = usePrefs((state) => state.removeLocalTrack);
  const toggleSavedSong = usePrefs((state) => state.toggleSavedSong);

  const [filter, setFilter] = useState("");
  const [sortBy, setSortBy] = useState<"recent" | "az" | "count">("recent");
  const [draggingFiles, setDraggingFiles] = useState(false);

  const visibleTabs = LIBRARY_TABS.filter((t) => (t.id === "podcasts" ? showPodcasts : true));
  const needle = filter.trim().toLowerCase();

  const sortedPlaylists = useMemo(() => {
    const filtered = userPlaylists.filter((p) => !needle || p.name.toLowerCase().includes(needle));
    return [...filtered].sort((a, b) => {
      const ap = pinnedIds.includes(a.id) ? 0 : 1;
      const bp = pinnedIds.includes(b.id) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      if (sortBy === "az") return a.name.localeCompare(b.name);
      if (sortBy === "count") return b.trackIds.length - a.trackIds.length;
      return 0;
    });
  }, [userPlaylists, pinnedIds, needle, sortBy]);

  const filterTracks = (list: Track[]) =>
    needle
      ? list.filter(
          (t) => t.title.toLowerCase().includes(needle) || t.artist.toLowerCase().includes(needle),
        )
      : list;

  const savedTracks = filterTracks(tracksFrom(savedSongIds, known));
  const likedTracks = filterTracks(tracksFrom(liked, known));
  const recentTracks = filterTracks(tracksFrom(recents, known));
  const uploadTracks = filterTracks(tracksFrom(localTrackIds, known));

  const derivedArtists = useMemo(() => {
    const counts = new Map<string, Track[]>();
    const pool = [...likedTracks, ...recentTracks, ...savedTracks];
    for (const track of pool) {
      const primary = track.artist.split(/[,&·]/)[0]?.trim() || track.artist;
      const arr = counts.get(primary) ?? [];
      arr.push(track);
      counts.set(primary, arr);
    }
    for (const followed of followedArtists) {
      if (!counts.has(followed)) counts.set(followed, []);
    }
    return Array.from(counts.entries())
      .filter(([name]) => !needle || name.toLowerCase().includes(needle))
      .map(([name, tracks]) => ({ name, tracks, followed: followedArtists.includes(name) }));
  }, [likedTracks, recentTracks, savedTracks, followedArtists, needle]);

  const derivedAlbums = useMemo(() => {
    const editorial = PLAYLISTS.map((p) => ({
      id: p.id,
      title: p.name,
      artist: p.description,
      tracks: tracksFrom(p.trackIds, known),
    }));
    const savedMap = new Map<string, { id: string; title: string; artist: string; tracks: Track[] }>();
    for (const t of Object.values(known)) {
      const albTitle = t.album?.trim();
      if (!albTitle) continue;
      const key = `${albTitle}::${t.artist}`;
      if (!savedAlbumIds.includes(key) && !liked.includes(t.id)) continue;
      const item = savedMap.get(key);
      if (item) item.tracks.push(t);
      else savedMap.set(key, { id: key, title: albTitle, artist: t.artist, tracks: [t] });
    }
    return [...Array.from(savedMap.values()), ...editorial].filter(
      (a) => !needle || a.title.toLowerCase().includes(needle) || a.artist.toLowerCase().includes(needle),
    );
  }, [known, savedAlbumIds, liked, needle]);

  function handleLocalFiles(files: FileList | null) {
    if (!files || !files.length) return;
    void saveLocalAudioFiles(files).then((saved) => {
      if (saved.length > 0) {
        addLocalTracks(saved);
        usePlayer.getState().showToast({
          message: `${saved.length} pista(s) guardada(s) en Subidas`,
          kind: "success",
        });
      }
    });
  }

  return (
    <div>
      <div className="library-head">
        <div>
          <h2>Biblioteca</h2>
          <p className="text-xs text-[var(--color-muted)] mt-0.5">
            Listas, canciones guardadas, historial, subidas locales y música offline.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="ghost-btn glass !min-h-10 text-xs"
            onClick={() => setView("transfer")}
          >
            <ArrowLeftRight className="w-4 h-4" />
            <span>Transferir playlists</span>
          </button>
          <NewPlaylistButton className="plus-btn solid-plus" />
        </div>
      </div>

      {/* 9-Tab Bar */}
      <div className="chips" role="tablist" aria-label="Secciones de biblioteca">
        {visibleTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={libTab === tab.id}
            className={`chip !min-h-9 text-xs font-medium ${
              libTab === tab.id ? "!bg-[var(--color-accent)] !text-[var(--color-accent-fg)]" : ""
            }`}
            onClick={() => setLibTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Inline filter + sort */}
      {libTab !== "downloads" ? (
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <div className="search-field glass flex-1 min-w-[12rem] !min-h-10">
            <Search className="w-4 h-4" />
            <input
              id="library-filter-input"
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filtrar en biblioteca (Ctrl+Shift+F)..."
              aria-label="Filtrar biblioteca"
            />
          </div>
          {libTab === "playlists" ? (
            <select
              className="glass rounded-full px-3 py-2 text-xs min-h-10 bg-transparent"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "recent" | "az" | "count")}
              aria-label="Ordenar listas"
            >
              <option value="recent">Fijadas / Recientes</option>
              <option value="az">Nombre A–Z</option>
              <option value="count">Más canciones</option>
            </select>
          ) : null}
        </div>
      ) : null}

      {/* Tab Content */}
      <div className="mt-4">
        {libTab === "playlists" ? (
          sortedPlaylists.length === 0 ? (
            <div className="panel p-6">
              <p className="note !mt-0">Todavía no has creado listas. Crea una o importa playlists de Spotify, YouTube, SoundCloud o Apple Music.</p>
              <button type="button" className="solid-btn mt-3" onClick={() => setView("transfer")}>
                <ArrowLeftRight className="w-4 h-4" />
                <span>Transferir playlists</span>
              </button>
            </div>
          ) : (
            <div className="tile-grid">
              {sortedPlaylists.map((playlist) => {
                const items = tracksFrom(playlist.trackIds, known);
                const cover = items[0] ? artwork(items[0]) : null;
                const isPinned = pinnedIds.includes(playlist.id);
                return (
                  <div key={playlist.id} className="tile glass relative group">
                    <button
                      type="button"
                      className="text-left flex flex-col gap-2 w-full bg-transparent border-0 p-0"
                      onClick={() => setView("playlist", { libraryFocus: playlist.id })}
                    >
                      {cover ? (
                        <img
                          className="tile-cover"
                          src={cover}
                          alt={`Portada de la lista ${playlist.name}`}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={onArtworkError}
                        />
                      ) : (
                        <span className="tile-mark">{playlist.name[0]?.toUpperCase() ?? "L"}</span>
                      )}
                      <span>
                        <strong className="clamp-2">{playlist.name}</strong>
                        <p>{playlist.trackIds.length} canciones</p>
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`icon-btn !w-8 !h-8 absolute top-2 right-2 bg-[color-mix(in_oklab,var(--color-ink)_72%,transparent)] ${
                        isPinned ? "text-[var(--color-accent)]" : "text-[var(--color-fg)]"
                      }`}
                      title={isPinned ? "Desfijar" : "Fijar arriba"}
                      aria-label={isPinned ? `Desfijar ${playlist.name}` : `Fijar ${playlist.name}`}
                      onClick={() => togglePinPlaylist(playlist.id)}
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )
        ) : null}

        {libTab === "saved" ? (
          <TrackRows
            tracks={savedTracks}
            empty="Guarda tus canciones favoritas aquí para tenerlas a mano."
            removeLabel="Quitar de guardadas"
            onRemove={(id) => {
              const t = known[id];
              if (t) toggleSavedSong(t);
            }}
          />
        ) : null}

        {libTab === "songs" ? (
          <div>
            {likedTracks[0] ? (
              <div className="row-actions mb-3">
                <button type="button" className="solid-btn" onClick={() => void playTrack(likedTracks[0]!, likedTracks)}>
                  <Play />
                  <span>Reproducir Me gusta ({likedTracks.length})</span>
                </button>
                <OfflinePlaylistButton tracks={likedTracks} />
              </div>
            ) : null}
            <TrackRows
              tracks={likedTracks}
              empty="Marca canciones con el corazón para guardarlas en tus Me gusta."
            />
          </div>
        ) : null}

        {libTab === "albums" ? (
          <div className="tile-grid">
            {derivedAlbums.map((alb) => (
              <button
                key={alb.id}
                type="button"
                className="tile glass"
                onClick={() => {
                  if (PLAYLISTS.some((p) => p.id === alb.id)) {
                    setView("playlist", { libraryFocus: alb.id });
                  } else {
                    openAlbum({ title: alb.title, artist: alb.artist, tracks: alb.tracks });
                  }
                }}
              >
                {alb.tracks[0] ? (
                  <img
                    className="tile-cover"
                    src={artwork(alb.tracks[0])}
                    alt={`Portada de ${alb.title} de ${alb.artist}`}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={onArtworkError}
                  />
                ) : (
                  <Disc3 className="w-8 h-8" />
                )}
                <span>
                  <strong className="clamp-2">{alb.title}</strong>
                  <p className="truncate">{alb.artist}</p>
                </span>
              </button>
            ))}
          </div>
        ) : null}

        {libTab === "artists" ? (
          derivedArtists.length === 0 ? (
            <p className="note">Escucha o sigue artistas para verlos agrupados aquí.</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {derivedArtists.map((art) => (
                <button
                  key={art.name}
                  type="button"
                  className="panel p-4 flex flex-col items-center text-center gap-2 hover:border-[var(--color-accent)]"
                  onClick={() => openArtist(art.name)}
                >
                  <div className="w-20 h-20 rounded-full overflow-hidden bg-[color-mix(in_oklab,var(--color-fg)_8%,transparent)] grid place-items-center">
                    {art.tracks[0] ? (
                      <img
                        className="w-full h-full object-cover"
                        src={artwork(art.tracks[0])}
                        alt={`Foto de ${art.name}`}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        onError={onArtworkError}
                      />
                    ) : (
                      <User className="w-7 h-7" />
                    )}
                  </div>
                  <strong className="text-sm font-semibold truncate w-full">{art.name}</strong>
                  <span className="text-xs text-[var(--color-muted)]">
                    {art.followed ? "Siguiendo" : `${art.tracks.length} pista(s)`}
                  </span>
                </button>
              ))}
            </div>
          )
        ) : null}

        {libTab === "podcasts" ? (
          <div className="panel p-6 text-sm text-[var(--color-muted)]">
            Activa tus búsquedas de pódcasts en el buscador global para guardar episodios aquí.
          </div>
        ) : null}

        {libTab === "history" ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-muted)]">
              <span>
                Guardando automáticamente tus últimas {MAX_RECENT_HISTORY} canciones escuchadas ({recentTracks.length}/
                {MAX_RECENT_HISTORY})
              </span>
              {recentTracks.length > 0 ? (
                <button
                  type="button"
                  className="ghost-btn glass !min-h-8 text-xs text-[var(--color-danger)] font-semibold"
                  onClick={() => {
                    usePrefs.getState().clearHistory();
                    usePlayer.getState().showToast({ message: "Historial borrado", kind: "info" });
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Borrar historial</span>
                </button>
              ) : null}
            </div>
            <TrackRows tracks={recentTracks} empty="Las últimas canciones que escuches se guardarán aquí automáticamente." />
          </div>
        ) : null}

        {libTab === "uploads" ? (
          <div>
            <div
              className={`panel p-6 text-center border-2 border-dashed transition-colors ${
                draggingFiles ? "border-[var(--color-accent)] bg-[color-mix(in_oklab,var(--color-accent)_10%,transparent)]" : "border-[color-mix(in_oklab,var(--color-fg)_18%,transparent)]"
              }`}
              onDragOver={(e) => {
                e.preventDefault();
                setDraggingFiles(true);
              }}
              onDragLeave={() => setDraggingFiles(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDraggingFiles(false);
                handleLocalFiles(e.dataTransfer.files);
              }}
            >
              <Upload className="w-8 h-8 mx-auto text-[var(--color-accent)] mb-2" />
              <strong className="block text-sm font-semibold">Arrastra archivos MP3, M4A, WAV, FLAC u OGG aquí</strong>
              <p className="text-xs text-[var(--color-muted)] mt-1">Se guardan dentro de la app para oírlos offline.</p>
              <label className="solid-btn mt-3 cursor-pointer">
                <span>Elegir archivos de audio</span>
                <input
                  className="sr-file"
                  type="file"
                  accept="audio/*,.mp3,.m4a,.wav,.ogg,.flac,.aac"
                  multiple
                  onChange={(e) => {
                    handleLocalFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            <TrackRows
              tracks={uploadTracks}
              empty="No has subido archivos de audio todavía."
              removeLabel="Eliminar archivo local"
              onRemove={removeLocalTrack}
            />
          </div>
        ) : null}

        {libTab === "downloads" ? <OfflineView /> : null}
      </div>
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
          <p className="note">{tracks.length} canciones guardadas</p>
        </div>
        <div className="row-actions">
          {tracks[0] ? (
            <button type="button" className="solid-btn" onClick={() => void playTrack(tracks[0]!, tracks)}>
              <Play />
              <span>Reproducir todo</span>
            </button>
          ) : null}
          <OfflinePlaylistButton tracks={tracks} />
        </div>
      </div>
      <TrackRows
        tracks={tracks}
        empty="Las canciones con corazón aparecerán aquí."
        removeLabel="Quitar Me gusta"
        onRemove={(id) => {
          const t = tracks.find((x) => x.id === id);
          if (t) toggleLike(t);
        }}
      />
    </div>
  );
}

export function HistoryView() {
  const recents = usePrefs((state) => state.recents);
  const known = usePrefs((state) => state.known);
  const clearHistory = usePrefs((state) => state.clearHistory);
  const showToast = usePlayer((state) => state.showToast);
  const tracks = tracksFrom(recents, known);

  return (
    <div>
      <div className="library-head">
        <div>
          <h2>Historial</h2>
          <p className="note">
            Tus últimas {tracks.length} de {MAX_RECENT_HISTORY} canciones escuchadas
          </p>
        </div>
        <div className="row-actions flex-wrap">
          {tracks[0] ? (
            <button type="button" className="solid-btn" onClick={() => void playTrack(tracks[0]!, tracks)}>
              <Play />
              <span>Reproducir todo</span>
            </button>
          ) : null}
          {tracks.length > 0 ? (
            <button
              type="button"
              className="ghost-btn glass text-xs text-[var(--color-danger)] font-semibold"
              onClick={() => {
                clearHistory();
                showToast({ message: "Historial borrado", kind: "info" });
              }}
            >
              <Trash2 className="w-4 h-4" />
              <span>Borrar historial</span>
            </button>
          ) : null}
        </div>
      </div>
      <TrackRows tracks={tracks} empty="Las últimas canciones que escuches se guardarán aquí automáticamente." />
    </div>
  );
}

export function PlaylistsGrid() {
  const userPlaylists = usePrefs((state) => state.userPlaylists);
  const known = usePrefs((state) => state.known);
  const setView = usePlayer((state) => state.setView);

  return (
    <div>
      <div className="library-head">
        <div>
          <h2>Tus listas</h2>
          <p className="note">Crea listas o importa desde Spotify, YouTube, SoundCloud y más</p>
        </div>
        <NewPlaylistButton className="plus-btn solid-plus" />
      </div>
      {userPlaylists.length === 0 ? (
        <p className="note">Aún no has creado ninguna lista.</p>
      ) : (
        <div className="tile-grid">
          {userPlaylists.map((playlist) => {
            const first = tracksFrom(playlist.trackIds, known)[0];
            return (
              <button
                key={playlist.id}
                type="button"
                className="tile glass"
                onClick={() => setView("playlist", { libraryFocus: playlist.id })}
              >
                {first ? (
                  <img
                    className="tile-cover"
                    src={artwork(first)}
                    alt={`Portada de la lista ${playlist.name}`}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={onArtworkError}
                  />
                ) : (
                  <span className="tile-mark">{playlist.name[0]?.toUpperCase() ?? "L"}</span>
                )}
                <span>
                  <strong>{playlist.name}</strong>
                  <p>{playlist.trackIds.length} canciones</p>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function AlbumsView() {
  const known = usePrefs((state) => state.known);
  const setView = usePlayer((state) => state.setView);
  return (
    <div>
      <div className="library-head">
        <h2>Ambientes</h2>
      </div>
      <div className="tile-grid">
        {PLAYLISTS.map((playlist) => {
          const first = tracksFrom(playlist.trackIds, known)[0];
          return (
            <button
              key={playlist.id}
              type="button"
              className="tile glass"
              onClick={() => setView("playlist", { libraryFocus: playlist.id })}
            >
              {first ? (
                <img
                  className="tile-cover"
                  src={artwork(first)}
                  alt={`Portada de ${playlist.name}`}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={onArtworkError}
                />
              ) : (
                <span className="tile-mark">{playlist.name[0]}</span>
              )}
              <span>
                <strong>{playlist.name}</strong>
                <p>{playlist.description}</p>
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
  const goBack = usePlayer((state) => state.goBack);
  const userPlaylists = usePrefs((state) => state.userPlaylists);
  const known = usePrefs((state) => state.known);
  const addTrack = usePrefs((state) => state.addTrack);
  const removeTrack = usePrefs((state) => state.removeTrack);
  const renamePlaylist = usePrefs((state) => state.renamePlaylist);
  const deletePlaylist = usePrefs((state) => state.deletePlaylist);
  const togglePinPlaylist = usePrefs((state) => state.togglePinPlaylist);
  const pinnedIds = usePrefs((state) => state.pinnedPlaylistIds);
  const remember = usePrefs((state) => state.remember);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Track[]>([]);
  const [searching, setSearching] = useState(false);
  const [editing, setEditing] = useState(false);
  const [nextName, setNextName] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [honeypot, setHoneypot] = useState("");

  const user = userPlaylists.find((item) => item.id === focus);
  const preset = PLAYLISTS.find((item) => item.id === focus);
  const list = user ?? preset;

  if (!list) {
    return (
      <div className="panel p-6">
        <p className="note !mt-0">No se encontró esa lista.</p>
        <button type="button" className="solid-btn mt-3" onClick={goBack}>
          Volver
        </button>
      </div>
    );
  }

  const tracks = tracksFrom(list.trackIds, known);
  const isPinned = Boolean(user && pinnedIds.includes(user.id));

  return (
    <div>
      <button type="button" className="back-btn" onClick={goBack}>
        <ArrowLeft className="w-4 h-4" />
        <span>Volver</span>
      </button>

      <div className="library-head">
        <div>
          <p className="kicker">{user ? "Tu lista" : "Selección"}</p>
          {editing && user ? (
            <form
              noValidate
              className="space-y-1 mt-1"
              onSubmit={(e) => {
                e.preventDefault();
                const check = validatePlaylistName(nextName);
                if (!check.ok) {
                  setRenameError(check.error ?? "Escribe un nombre válido.");
                  return;
                }
                setRenameError(null);
                renamePlaylist(user.id, check.value);
                setEditing(false);
              }}
            >
              <div className="flex items-center gap-2">
                <input
                  className="glass rounded-lg px-3 py-1.5 text-base font-semibold"
                  value={nextName}
                  onChange={(e) => {
                    setNextName(e.target.value);
                    if (renameError) setRenameError(null);
                  }}
                  maxLength={60}
                  required
                  autoFocus
                />
                <button type="submit" className="solid-btn !min-h-9 text-xs">
                  Guardar
                </button>
              </div>
              {renameError ? (
                <p className="form-error" role="alert">
                  {renameError}
                </p>
              ) : null}
            </form>
          ) : (
            <h2 className="flex items-center gap-2">
              <span>{list.name}</span>
              {user ? (
                <button
                  type="button"
                  className="icon-btn !w-8 !h-8"
                  aria-label="Renombrar lista"
                  onClick={() => {
                    setNextName(user.name);
                    setEditing(true);
                  }}
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              ) : null}
            </h2>
          )}
          {preset ? <p className="note">{preset.description}</p> : null}
        </div>
        <div className="row-actions flex-wrap">
          {tracks[0] ? (
            <button type="button" className="solid-btn" onClick={() => void playTrack(tracks[0]!, tracks)}>
              <Play />
              <span>Reproducir todo</span>
            </button>
          ) : null}
          <OfflinePlaylistButton tracks={tracks} />
          {user ? (
            <>
              <button
                type="button"
                className="icon-btn"
                aria-label={isPinned ? "Desfijar" : "Fijar en barra"}
                aria-pressed={isPinned}
                onClick={() => togglePinPlaylist(user.id)}
              >
                <Pin />
              </button>
              <button
                type="button"
                className="danger"
                aria-label={`Borrar ${list.name}`}
                onClick={() => {
                  deletePlaylist(user.id);
                  goBack();
                }}
              >
                <Trash2 />
              </button>
            </>
          ) : null}
        </div>
      </div>

      {user ? (
        <div className="add-search">
          <form
            noValidate
            className="search-field glass"
            onSubmit={(event) => {
              event.preventDefault();
              if (isHoneypotFilled(honeypot)) {
                setSearchError("Solicitud bloqueada por protección antispam.");
                return;
              }
              const check = validateSearchInput(query);
              if (!check.ok) {
                setSearchError(check.error ?? "Escribe al menos 2 caracteres.");
                return;
              }
              setSearchError(null);
              setSearching(true);
              usePrivacyStore.getState().trackEvent("search", check.value);
              void searchTracksApi(check.value)
                .then((res) => {
                  remember(res.results);
                  setResults(res.results.slice(0, 6));
                })
                .finally(() => setSearching(false));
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
              className="sr-only"
            />
            <Search />
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                if (searchError) setSearchError(null);
              }}
              placeholder="Añadir canciones a esta lista…"
              aria-label="Buscar canciones para añadir"
              required
            />
            <button type="submit" className="text-btn !min-h-8 text-xs">
              {searching ? "…" : "Buscar"}
            </button>
          </form>
          {searchError ? (
            <p className="form-error mt-1.5" role="alert">
              {searchError}
            </p>
          ) : null}
          {results.length ? (
            <ul className="result-list">
              {results.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="result-row glass"
                    onClick={() => {
                      addTrack(user.id, item);
                      setResults([]);
                      setQuery("");
                    }}
                  >
                    <img
                      src={artwork(item)}
                      alt={`Portada de ${item.title} de ${item.artist}`}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={onArtworkError}
                    />
                    <span>
                      <span className="result-title">{item.title}</span>
                      <span className="result-artist">{item.artist}</span>
                    </span>
                    <Plus />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <TrackRows
        tracks={tracks}
        empty="Esta lista aún no tiene canciones."
        onRemove={user ? (trackId) => removeTrack(user.id, trackId) : undefined}
      />
    </div>
  );
}

export function ArtistView() {
  const artistName = usePlayer((state) => state.selectedArtist) ?? "";
  const goBack = usePlayer((state) => state.goBack);
  const remember = usePrefs((state) => state.remember);
  const followedArtists = usePrefs((state) => state.followedArtists);
  const toggleFollowArtist = usePrefs((state) => state.toggleFollowArtist);
  const known = usePrefs((state) => state.known);

  const [tracks, setTracks] = useState<Track[]>(() =>
    Object.values(known).filter((t) => t.artist.toLowerCase().includes(artistName.toLowerCase())).slice(0, 12),
  );
  const [loading, setLoading] = useState(true);
  const isFollowed = followedArtists.includes(artistName);

  useMemo(() => {
    if (!artistName) return;
    setLoading(true);
    void searchTracksApi(artistName)
      .then((res) => {
        remember(res.results);
        setTracks(res.results);
      })
      .finally(() => setLoading(false));
  }, [artistName, remember]);

  const heroArt = tracks[0] ? artwork(tracks[0]) : undefined;

  return (
    <div>
      <button type="button" className="back-btn" onClick={goBack}>
        <ArrowLeft className="w-4 h-4" />
        <span>Volver</span>
      </button>

      <div className="panel p-6 mb-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          {heroArt ? (
            <img
              className="w-20 h-20 rounded-full object-cover shrink-0"
              src={heroArt}
              alt={`Foto de ${artistName}`}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={onArtworkError}
            />
          ) : (
            <div className="w-20 h-20 rounded-full grid place-items-center bg-[color-mix(in_oklab,var(--color-fg)_10%,transparent)]">
              <User className="w-8 h-8" />
            </div>
          )}
          <div className="min-w-0">
            <p className="kicker">Artista</p>
            <h2 className="text-2xl font-bold truncate">{artistName}</h2>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {tracks[0] ? (
            <button type="button" className="solid-btn" onClick={() => void playTrack(tracks[0]!, tracks)}>
              <Play />
              <span>Reproducir todo</span>
            </button>
          ) : null}
          <button
            type="button"
            className="ghost-btn glass"
            onClick={() => toggleFollowArtist(artistName)}
          >
            {isFollowed ? <BookmarkCheck className="w-4 h-4 text-[var(--color-accent)]" /> : <Heart className="w-4 h-4" />}
            <span>{isFollowed ? "Siguiendo" : "Seguir"}</span>
          </button>
        </div>
      </div>

      {loading && tracks.length === 0 ? (
        <p className="note">Cargando canciones de {artistName}...</p>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
          {tracks.map((track) => (
            <TrackCard key={track.id} track={track} queue={tracks} />
          ))}
        </div>
      )}
    </div>
  );
}

export function AlbumView() {
  const album = usePlayer((state) => state.selectedAlbum);
  const goBack = usePlayer((state) => state.goBack);
  const savedAlbumIds = usePrefs((state) => state.savedAlbumIds);
  const toggleSavedAlbum = usePrefs((state) => state.toggleSavedAlbum);
  const remember = usePrefs((state) => state.remember);

  if (!album) {
    return (
      <div className="panel p-6">
        <p className="note !mt-0">Selecciona un álbum primero.</p>
        <button type="button" className="solid-btn mt-3" onClick={goBack}>
          Volver
        </button>
      </div>
    );
  }

  const albumKey = `${album.title}::${album.artist}`;
  const isSaved = savedAlbumIds.includes(albumKey);

  return (
    <div>
      <button type="button" className="back-btn" onClick={goBack}>
        <ArrowLeft className="w-4 h-4" />
        <span>Volver</span>
      </button>

      <div className="library-head mb-4">
        <div className="flex items-center gap-4 min-w-0">
          {album.tracks[0] ? (
            <img
              className="w-24 h-24 rounded-2xl object-cover shrink-0"
              src={artwork(album.tracks[0])}
              alt={`Portada del álbum ${album.title} de ${album.artist}`}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={onArtworkError}
            />
          ) : null}
          <div className="min-w-0">
            <p className="kicker">Álbum</p>
            <h2 className="text-2xl font-bold truncate">{album.title}</h2>
            <p className="text-sm text-[var(--color-muted)]">{album.artist}</p>
          </div>
        </div>
        <div className="row-actions flex-wrap">
          {album.tracks[0] ? (
            <button type="button" className="solid-btn" onClick={() => void playTrack(album.tracks[0]!, album.tracks)}>
              <Play />
              <span>Reproducir</span>
            </button>
          ) : null}
          <button
            type="button"
            className="ghost-btn glass"
            onClick={() => {
              remember(album.tracks);
              toggleSavedAlbum(albumKey);
            }}
          >
            <BookmarkCheck className={`w-4 h-4 ${isSaved ? "text-[var(--color-accent)]" : ""}`} />
            <span>{isSaved ? "Guardado" : "Guardar álbum"}</span>
          </button>
          <OfflinePlaylistButton tracks={album.tracks} />
        </div>
      </div>

      <TrackRows tracks={album.tracks} empty="Sin pistas en este álbum." />
    </div>
  );
}
