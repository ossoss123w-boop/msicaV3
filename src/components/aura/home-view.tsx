import { useEffect, useState } from "react";
import { Play } from "lucide-react";
import { fetchDiscoverTracks } from "@/lib/api";
import { PLAYLISTS, TRACKS, tracksFrom } from "@/lib/catalog";
import { artwork, onArtworkError } from "@/lib/media";
import { playTrack } from "@/lib/playback";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type { Track } from "@/lib/types";
import { TrackCard } from "./track-card";

function greeting() {
  const hour = new Date().getHours();
  if (hour < 6) return "A estas horas";
  if (hour < 12) return "Buenos días";
  if (hour < 20) return "Buenas tardes";
  return "Buenas noches";
}

function Shelf({ title, tracks, onMore }: { title: string; tracks: Track[]; onMore?: () => void }) {
  if (!tracks.length) return null;
  return (
    <section className="section">
      <div className="section-head">
        <h2>{title}</h2>
        <div className="flex items-center gap-2">
          {onMore ? (
            <button type="button" className="text-btn !min-h-8 text-xs" onClick={onMore}>
              Ver todo
            </button>
          ) : null}
          <button
            type="button"
            className="text-btn !min-h-8 text-xs"
            onClick={() => void playTrack(tracks[0]!, tracks)}
          >
            Reproducir
          </button>
        </div>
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
  const disliked = usePrefs((state) => state.disliked);
  const known = usePrefs((state) => state.known);
  const remember = usePrefs((state) => state.remember);
  const accountName = usePrefs((state) => state.accountName);
  const setView = usePlayer((state) => state.setView);

  const [discover, setDiscover] = useState<Track[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchDiscoverTracks(controller.signal)
      .then((list) => {
        remember(list);
        setDiscover(list);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [remember]);

  const recentTracks = tracksFrom(recents, known);
  const likedTracks = tracksFrom(liked, known);
  const allMix = (discover.length ? discover : TRACKS).filter((t) => !disliked.includes(t.id));
  const quickPicks = (recentTracks.length >= 6 ? recentTracks : allMix).slice(0, 8);
  const feature = quickPicks[0] ?? allMix[0] ?? TRACKS[0]!;

  return (
    <div>
      <button type="button" className="feature glass" onClick={() => void playTrack(feature, allMix)}>
        <img src={artwork(feature)} alt="" referrerPolicy="no-referrer" onError={onArtworkError} />
        <span>
          <p className="kicker">
            {greeting()} · {accountName || "BY MONTA"}
          </p>
          <h2>{feature.title}</h2>
          <p>{feature.artist}</p>
        </span>
        <span className="play-btn" aria-hidden="true">
          <Play />
        </span>
      </button>

      {/* Quick Picks 2-column compact grid (ytm-rs signature) */}
      <section className="section">
        <div className="section-head">
          <h2>Selección rápida</h2>
          <button type="button" className="text-btn !min-h-8 text-xs" onClick={() => void playTrack(quickPicks[0]!, quickPicks)}>
            Iniciar radio
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mt-3">
          {quickPicks.map((track) => (
            <button
              key={track.id}
              type="button"
              className="flex items-center gap-3 p-2 rounded-xl glass text-left hover:bg-[color-mix(in_oklab,var(--color-fg)_8%,transparent)] transition-colors min-w-0"
              onClick={() => void playTrack(track, quickPicks)}
            >
              <img
                className="w-12 h-12 rounded-lg object-cover shrink-0"
                src={artwork(track)}
                alt=""
                referrerPolicy="no-referrer"
                onError={onArtworkError}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold truncate">{track.title}</span>
                <span className="block text-xs text-[var(--color-muted)] truncate">{track.artist}</span>
              </span>
            </button>
          ))}
        </div>
      </section>

      <Shelf title="Descubrir" tracks={allMix} onMore={() => setView("explore")} />

      <section className="section">
        <div className="section-head">
          <h2>Ambientes</h2>
          <button type="button" className="text-btn !min-h-8 text-xs" onClick={() => setView("albums")}>
            Ver todo
          </button>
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
                    alt=""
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
      </section>

      <Shelf title="Escuchadas recientemente" tracks={recentTracks} onMore={() => setView("history")} />
      <Shelf title="Tus Me gusta" tracks={likedTracks} onMore={() => setView("likes")} />
    </div>
  );
}
