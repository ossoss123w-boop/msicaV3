import { useEffect, useState } from "react";
import { ChevronRight, Play } from "lucide-react";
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
  const [isMobileView, setIsMobileView] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 899px)").matches : false,
  );
  const [mobileChip, setMobileChip] = useState<"all" | "podcasts" | "workout" | "relax" | "commute" | "hits">("all");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 899px)");
    const sync = () => setIsMobileView(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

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

  if (isMobileView) {
    const MOBILE_CHIPS = [
      { id: "all", label: "Todo" },
      { id: "podcasts", label: "Podcasts" },
      { id: "workout", label: "Entreno" },
      { id: "relax", label: "Relax" },
      { id: "commute", label: "Camino" },
      { id: "hits", label: "Éxitos" },
    ] as const;

    const chipOffset =
      mobileChip === "podcasts"
        ? 3
        : mobileChip === "workout"
          ? 6
          : mobileChip === "relax"
            ? 9
            : mobileChip === "commute"
              ? 12
              : mobileChip === "hits"
                ? 2
                : 0;
    const topPicks = [...allMix.slice(chipOffset), ...allMix.slice(0, chipOffset)].slice(0, 10);
    const listenAgain = (recentTracks.length >= 3 ? recentTracks : allMix).slice(0, 6);

    return (
      <div className="convx-home" data-testid="convx-mobile-home">
        {/* Category filter chips */}
        <div className="convx-chip-row" role="tablist" aria-label="Categorías">
          {MOBILE_CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={mobileChip === chip.id}
              className={`convx-chip ${mobileChip === chip.id ? "is-active" : ""}`}
              onClick={() => setMobileChip(chip.id)}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {/* Top Picks for You Carousel */}
        <section className="convx-section" aria-label="Top Picks for You">
          <div className="convx-section-head">
            <button
              type="button"
              className="convx-heading-btn"
              onClick={() => setView("explore")}
            >
              <span>Top Picks for You</span>
              <ChevronRight className="w-4 h-4 text-white/60" />
            </button>
          </div>

          <div className="convx-top-picks">
            {topPicks.map((item) => (
              <button
                key={item.id}
                type="button"
                className="convx-pick-card"
                onClick={() => void playTrack(item, topPicks)}
              >
                <img
                  src={artwork(item)}
                  alt={`Portada de ${item.title}`}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={onArtworkError}
                />
                <div className="convx-pick-caption">
                  <strong>{item.title}</strong>
                  <span>{item.artist}</span>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Listen Again 3-Column Grid */}
        <section className="convx-section" aria-label="Escuchar de nuevo">
          <div className="convx-section-head">
            <div>
              <span className="block text-[10px] uppercase tracking-widest text-white/50 font-semibold">
                {accountName || "BY MONTA"}
              </span>
              <button
                type="button"
                className="convx-heading-btn"
                onClick={() => setView("history")}
              >
                <span>Escuchar de nuevo</span>
                <ChevronRight className="w-4 h-4 text-white/60" />
              </button>
            </div>
            <button
              type="button"
              className="convx-play-all-btn"
              onClick={() => listenAgain[0] && void playTrack(listenAgain[0], listenAgain)}
            >
              Reproducir todo
            </button>
          </div>

          <div className="convx-listen-grid">
            {listenAgain.map((item) => (
              <button
                key={item.id}
                type="button"
                className="convx-listen-tile"
                onClick={() => void playTrack(item, listenAgain)}
              >
                <img
                  src={artwork(item)}
                  alt={`Portada de ${item.title}`}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={onArtworkError}
                />
                <strong>{item.title}</strong>
                <span>{item.artist}</span>
              </button>
            ))}
          </div>
        </section>

        {likedTracks.length > 0 ? (
          <Shelf title="Tus Me gusta" tracks={likedTracks.slice(0, 10)} onMore={() => setView("likes")} />
        ) : null}

        <section className="convx-section">
          <div className="convx-section-head">
            <button type="button" className="convx-heading-btn" onClick={() => setView("albums")}>
              <span>Ambientes</span>
              <ChevronRight className="w-4 h-4 text-white/60" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {PLAYLISTS.slice(0, 4).map((playlist) => {
              const first = tracksFrom(playlist.trackIds, known)[0];
              return (
                <button
                  key={playlist.id}
                  type="button"
                  className="flex items-center gap-2.5 p-2 rounded-2xl bg-white/[0.06] border border-white/10 text-left min-w-0"
                  onClick={() => setView("playlist", { libraryFocus: playlist.id })}
                >
                  {first ? (
                    <img
                      src={artwork(first)}
                      alt=""
                      onError={onArtworkError}
                      className="w-11 h-11 rounded-xl object-cover shrink-0"
                    />
                  ) : null}
                  <span className="min-w-0">
                    <strong className="block text-xs font-semibold text-white truncate">{playlist.name}</strong>
                    <span className="block text-[10px] text-white/55 truncate">{playlist.trackIds.length} pistas</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div>
      <section className="feature glass" aria-label="Canción destacada">
        <img
          src={artwork(feature)}
          alt={`Portada de ${feature.title} de ${feature.artist}`}
          fetchPriority="high"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={onArtworkError}
        />
        <div className="min-w-0">
          <p className="kicker">
            {greeting()} · {accountName || "BY MONTA"}
          </p>
          <h2>{feature.title}</h2>
          <p>{feature.artist}</p>
        </div>
        <button
          type="button"
          className="solid-btn hero-cta shrink-0"
          onClick={() => void playTrack(feature, allMix)}
        >
          <Play className="w-4 h-4 fill-current" aria-hidden="true" />
          <span>Escuchar ahora</span>
        </button>
      </section>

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
                alt={`Portada de ${track.title} de ${track.artist}`}
                loading="lazy"
                decoding="async"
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
                    alt={`Portada del ambiente ${playlist.name}`}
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
      </section>

      <Shelf title="Escuchadas recientemente" tracks={recentTracks} onMore={() => setView("history")} />
      <Shelf title="Tus Me gusta" tracks={likedTracks} onMore={() => setView("likes")} />
    </div>
  );
}
