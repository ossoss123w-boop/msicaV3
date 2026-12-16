import { useEffect, useState } from "react";
import { ArrowLeft, Disc3, Flame, Globe2, Loader2, Play, Sparkles } from "lucide-react";
import { fetchExploreApi, searchTracksApi } from "@/lib/api";
import { MOOD_CATEGORIES } from "@/lib/eq-presets";
import { playTrack } from "@/lib/playback";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type { Track } from "@/lib/types";
import { TrackCard } from "./track-card";

function ExploreShelf({ title, subtitle, tracks }: { title: string; subtitle: string; tracks: Track[] }) {
  if (!tracks.length) return null;
  return (
    <section className="section">
      <div className="section-head">
        <div>
          <h2>{title}</h2>
          <p className="text-xs text-[var(--color-muted)] mt-0.5">{subtitle}</p>
        </div>
        <button
          type="button"
          className="ghost-btn glass !min-h-9 text-xs"
          onClick={() => void playTrack(tracks[0]!, tracks)}
        >
          <Play className="w-3.5 h-3.5" />
          <span>Reproducir todo</span>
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

export function ExploreView() {
  const exploreData = usePlayer((state) => state.exploreData);
  const openMood = usePlayer((state) => state.openMood);
  const remember = usePrefs((state) => state.remember);
  const [loading, setLoading] = useState(!exploreData);

  useEffect(() => {
    if (exploreData) return;
    const ctrl = new AbortController();
    setLoading(true);
    void fetchExploreApi(ctrl.signal)
      .then((data) => {
        remember([...data.newReleases, ...data.topSpain, ...data.topGlobal]);
        usePlayer.setState({ exploreData: data });
      })
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, [exploreData, remember]);

  return (
    <div>
      <div className="library-head">
        <div>
          <p className="kicker flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            Explorar música
          </p>
          <h2>Novedades, éxitos y ambientes</h2>
        </div>
      </div>

      {loading && !exploreData ? (
        <div className="panel p-8 mt-4 flex items-center justify-center gap-3 text-sm text-[var(--color-muted)]">
          <Loader2 className="w-5 h-5 spin text-[var(--color-accent)]" />
          <span>Cargando catálogo global...</span>
        </div>
      ) : null}

      <section className="section">
        <div className="section-head">
          <h2>Estados de ánimo y géneros</h2>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 mt-3">
          {MOOD_CATEGORIES.map((mood) => (
            <button
              key={mood.id}
              type="button"
              className="relative overflow-hidden text-left p-3.5 sm:p-4 rounded-2xl min-h-[5.5rem] flex flex-col justify-between border border-white/10 transition-transform hover:-translate-y-0.5"
              style={{ backgroundImage: mood.gradient }}
              onClick={() => openMood(mood.id)}
            >
              <span className="text-[11px] uppercase tracking-wider font-semibold text-white/75">Género</span>
              <strong className="text-sm sm:text-base font-bold text-white leading-tight break-words">{mood.label}</strong>
            </button>
          ))}
        </div>
      </section>

      {exploreData ? (
        <>
          <ExploreShelf
            title="Lanzamientos y novedades"
            subtitle="Estrenos recientes y sesiones destacadas"
            tracks={exploreData.newReleases}
          />
          <ExploreShelf
            title="Top España"
            subtitle="Lo que suena fuerte ahora en España"
            tracks={exploreData.topSpain}
          />
          <ExploreShelf
            title="Top Global"
            subtitle="Éxitos mundiales listos para reproducir"
            tracks={exploreData.topGlobal}
          />
        </>
      ) : (
        <div className="panel p-5 mt-5 flex items-center gap-3">
          <Globe2 className="w-5 h-5 text-[var(--color-accent)]" />
          <p className="text-sm text-[var(--color-muted)]">Elige cualquier ambiente arriba para cargar listas en vivo.</p>
        </div>
      )}
    </div>
  );
}

export function MoodView() {
  const selectedMood = usePlayer((state) => state.selectedMood);
  const goBack = usePlayer((state) => state.goBack);
  const remember = usePrefs((state) => state.remember);
  const mood = MOOD_CATEGORIES.find((m) => m.id === selectedMood) ?? MOOD_CATEGORIES[0]!;

  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    void searchTracksApi(mood.query, ctrl.signal)
      .then((res) => {
        remember(res.results);
        setTracks(res.results);
      })
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, [mood.id, mood.query, remember]);

  return (
    <div>
      <button type="button" className="back-btn" onClick={goBack}>
        <ArrowLeft className="w-4 h-4" />
        <span>Volver a Explorar</span>
      </button>

      <div
        className="rounded-3xl p-6 mb-5 border border-white/15 flex flex-wrap items-center justify-between gap-4"
        style={{ backgroundImage: mood.gradient }}
      >
        <div>
          <p className="text-xs uppercase tracking-widest text-white/75 font-semibold flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5" />
            Ambiente y género
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold text-white mt-1">{mood.label}</h2>
        </div>
        {tracks[0] ? (
          <button
            type="button"
            className="solid-btn"
            onClick={() => void playTrack(tracks[0]!, tracks)}
          >
            <Play />
            <span>Reproducir mezcla</span>
          </button>
        ) : null}
      </div>

      {loading ? (
        <div className="panel p-8 flex items-center justify-center gap-3 text-sm text-[var(--color-muted)]">
          <Loader2 className="w-5 h-5 spin text-[var(--color-accent)]" />
          <span>Cargando pistas de {mood.label}...</span>
        </div>
      ) : tracks.length === 0 ? (
        <div className="panel p-6 flex items-center gap-3 text-sm text-[var(--color-muted)]">
          <Disc3 className="w-5 h-5" />
          <span>No se pudieron cargar pistas para este ambiente.</span>
        </div>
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
