import { useEffect, useMemo, useState } from "react";
import { Disc3, Play, Search, User } from "lucide-react";
import { searchTracksApi } from "@/lib/api";
import { PLAYLISTS, tracksFrom } from "@/lib/catalog";
import { artwork, formatTime, onArtworkError } from "@/lib/media";
import { playTrack, warmTrackStream } from "@/lib/playback";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type { SearchResponse, SearchScope, Track } from "@/lib/types";
import { TrackActionIcons } from "./track-card";

const SCOPES: { id: SearchScope; label: string }[] = [
  { id: "all", label: "Todo" },
  { id: "songs", label: "Canciones" },
  { id: "videos", label: "Vídeos" },
  { id: "albums", label: "Álbumes" },
  { id: "artists", label: "Artistas" },
  { id: "playlists", label: "Listas" },
  { id: "community", label: "Comunidad" },
  { id: "podcasts", label: "Pódcasts" },
];

export function SearchView() {
  const query = usePlayer((state) => state.query);
  const scope = usePlayer((state) => state.searchScope);
  const setScope = usePlayer((state) => state.setSearchScope);
  const openArtist = usePlayer((state) => state.openArtist);
  const openAlbum = usePlayer((state) => state.openAlbum);
  const setView = usePlayer((state) => state.setView);
  const remember = usePrefs((state) => state.remember);
  const hideExplicit = usePrefs((state) => state.hideExplicit);
  const hideSearchVideos = usePrefs((state) => state.hideSearchVideos);
  const showPodcasts = usePrefs((state) => state.showPodcasts);
  const disliked = usePrefs((state) => state.disliked);
  const dimDisliked = usePrefs((state) => state.ratingPrefs.dimDisliked);
  const userPlaylists = usePrefs((state) => state.userPlaylists);
  const known = usePrefs((state) => state.known);

  const [response, setResponse] = useState<SearchResponse>({ results: [], source: "soundcloud" });
  const [loading, setLoading] = useState(false);

  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length < 2) {
      setResponse({ results: [], source: "soundcloud" });
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    const timer = window.setTimeout(() => {
      void searchTracksApi(trimmed, controller.signal)
        .then((data) => {
          remember(data.results);
          setResponse(data);
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setResponse({ results: [], source: "local", warning: "No se pudo completar la búsqueda." });
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 240);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, remember]);

  const filteredTracks = useMemo(() => {
    let list = response.results;
    if (hideExplicit) list = list.filter((t) => !t.explicit);
    if (hideSearchVideos || scope === "songs") {
      list = list.filter((t) => !t.isVideo);
    } else if (scope === "videos") {
      const vids = list.filter((t) => t.isVideo || t.engine === "youtube");
      list = vids.length ? vids : list;
    }
    return list;
  }, [response.results, hideExplicit, hideSearchVideos, scope]);

  const groupedArtists = useMemo(() => {
    const map = new Map<string, Track[]>();
    for (const track of filteredTracks) {
      const key = track.artist.split(/[,&·]/)[0]?.trim() || track.artist;
      const arr = map.get(key) ?? [];
      arr.push(track);
      map.set(key, arr);
    }
    return Array.from(map.entries()).map(([name, tracks]) => ({ name, tracks }));
  }, [filteredTracks]);

  const groupedAlbums = useMemo(() => {
    const map = new Map<string, { title: string; artist: string; tracks: Track[] }>();
    for (const track of filteredTracks) {
      const title = track.album || `${track.title} (Single)`;
      const key = `${title.toLowerCase()}::${track.artist.toLowerCase()}`;
      const existing = map.get(key);
      if (existing) existing.tracks.push(track);
      else map.set(key, { title, artist: track.artist, tracks: [track] });
    }
    return Array.from(map.values());
  }, [filteredTracks]);

  const matchingPlaylists = useMemo(() => {
    const needle = trimmed.toLowerCase();
    const editorial = PLAYLISTS.filter(
      (p) => p.name.toLowerCase().includes(needle) || p.description.toLowerCase().includes(needle),
    ).map((p) => ({
      id: p.id,
      name: p.name,
      sub: p.description,
      tracks: tracksFrom(p.trackIds, known),
    }));
    const mine = userPlaylists
      .filter((p) => p.name.toLowerCase().includes(needle))
      .map((p) => ({
        id: p.id,
        name: p.name,
        sub: "Tu playlist",
        tracks: tracksFrom(p.trackIds, known),
      }));
    return [...mine, ...editorial];
  }, [trimmed, userPlaylists, known]);

  const visibleScopes = SCOPES.filter((s) => (s.id === "podcasts" ? showPodcasts : true));
  const topResult = filteredTracks[0] ?? null;

  return (
    <div>
      <div className="section-head">
        <div>
          <h2>Resultados</h2>
          {trimmed ? <p className="text-xs text-[var(--color-muted)] mt-0.5">Para «{trimmed}»</p> : null}
        </div>
        {filteredTracks.length > 0 ? (
          <button
            type="button"
            className="text-btn !min-h-8 text-xs"
            onClick={() => void playTrack(filteredTracks[0]!, filteredTracks)}
          >
            Reproducir todo
          </button>
        ) : null}
      </div>

      {/* Scoped filter chips */}
      <div className="chips" role="tablist" aria-label="Filtrar búsqueda">
        {visibleScopes.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={scope === item.id}
            className={`chip !min-h-9 text-xs font-medium ${
              scope === item.id ? "!bg-[var(--color-accent)] !text-[var(--color-accent-fg)]" : ""
            }`}
            onClick={() => setScope(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {loading ? <p className="note">Buscando canciones en SoundCloud y YouTube Music…</p> : null}
      {response.warning ? <p className="note">{response.warning}</p> : null}

      {!loading && trimmed.length >= 2 && filteredTracks.length === 0 ? (
        <div className="panel p-6 mt-4 flex items-center gap-3 text-sm text-[var(--color-muted)]">
          <Search className="w-5 h-5" />
          <span>No encontré canciones para «{trimmed}».</span>
        </div>
      ) : null}

      {/* Top Result Spotlight on 'all' */}
      {scope === "all" && topResult && !loading ? (
        <section className="section">
          <h3 className="text-sm font-semibold text-[var(--color-muted)] uppercase tracking-wider mb-2">
            Mejor resultado
          </h3>
          <div className="panel p-4 flex flex-wrap items-center justify-between gap-4">
            <button
              type="button"
              className="flex items-center gap-4 text-left min-w-0 flex-1"
              onPointerEnter={() => warmTrackStream(topResult)}
              onPointerDown={() => warmTrackStream(topResult)}
              onClick={() => void playTrack(topResult, filteredTracks)}
            >
              <img
                className="w-20 h-20 rounded-xl object-cover shrink-0"
                src={artwork(topResult)}
                alt={`Portada de ${topResult.title} de ${topResult.artist}`}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={onArtworkError}
              />
              <span className="min-w-0">
                <strong className="block text-lg font-bold truncate">{topResult.title}</strong>
                <span className="block text-sm text-[var(--color-muted)] truncate">
                  {topResult.artist} {topResult.duration ? `· ${formatTime(topResult.duration)}` : ""}
                </span>
              </span>
            </button>
            <div className="flex items-center gap-2">
              <TrackActionIcons track={topResult} />
              <button
                type="button"
                className="play-btn"
                aria-label={`Reproducir ${topResult.title}`}
                onClick={() => void playTrack(topResult, filteredTracks)}
              >
                <Play />
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* Scope: Artists */}
      {scope === "artists" && groupedArtists.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
          {groupedArtists.map((artist) => (
            <button
              key={artist.name}
              type="button"
              className="panel p-3 flex items-center gap-3 text-left hover:border-[var(--color-accent)]"
              onClick={() => openArtist(artist.name)}
            >
              <div className="w-12 h-12 rounded-full overflow-hidden bg-[color-mix(in_oklab,var(--color-fg)_8%,transparent)] grid place-items-center shrink-0">
                {artist.tracks[0] ? (
                  <img
                    className="w-full h-full object-cover"
                    src={artwork(artist.tracks[0])}
                    alt={`Foto de ${artist.name}`}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={onArtworkError}
                  />
                ) : (
                  <User className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0">
                <strong className="block text-sm font-semibold truncate">{artist.name}</strong>
                <span className="block text-xs text-[var(--color-muted)]">{artist.tracks.length} resultados</span>
              </div>
            </button>
          ))}
        </div>
      ) : null}

      {/* Scope: Albums */}
      {scope === "albums" && groupedAlbums.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 mt-4">
          {groupedAlbums.map((alb) => (
            <button
              key={`${alb.title}-${alb.artist}`}
              type="button"
              className="tile glass"
              onClick={() => openAlbum(alb)}
            >
              {alb.tracks[0] ? (
                <img
                  className="tile-cover"
                  src={artwork(alb.tracks[0])}
                  alt={`Portada del álbum ${alb.title} de ${alb.artist}`}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={onArtworkError}
                />
              ) : (
                <Disc3 className="w-8 h-8" />
              )}
              <span>
                <strong className="clamp-2 text-sm">{alb.title}</strong>
                <p className="truncate">{alb.artist}</p>
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {/* Scope: Playlists / Community */}
      {(scope === "playlists" || scope === "community") && matchingPlaylists.length > 0 ? (
        <div className="tile-grid mt-4">
          {matchingPlaylists.map((pl) => (
            <button
              key={pl.id}
              type="button"
              className="tile glass"
              onClick={() => setView("playlist", { libraryFocus: pl.id })}
            >
              {pl.tracks[0] ? (
                <img
                  className="tile-cover"
                  src={artwork(pl.tracks[0])}
                  alt={`Portada de la lista ${pl.name}`}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={onArtworkError}
                />
              ) : (
                <span className="tile-mark">{pl.name[0]}</span>
              )}
              <span>
                <strong>{pl.name}</strong>
                <p>{pl.sub}</p>
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {/* Track List */}
      {scope !== "artists" && scope !== "albums" && scope !== "playlists" ? (
        <ul className="result-list">
          {filteredTracks.map((track) => {
            const isDisliked = disliked.includes(track.id);
            return (
              <li key={track.id}>
                <div className={`track-line glass ${isDisliked && dimDisliked ? "opacity-45" : ""}`}>
                  <button
                    type="button"
                    className="result-row bare"
                    onPointerEnter={() => warmTrackStream(track)}
                    onPointerDown={() => warmTrackStream(track)}
                    onClick={() => void playTrack(track, filteredTracks)}
                  >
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
                  <TrackActionIcons track={track} />
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
