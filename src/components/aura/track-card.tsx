import { Heart, ListPlus, Pause, Play, ThumbsDown } from "lucide-react";
import { artwork, onArtworkError } from "@/lib/media";
import { addToQueueNext, playTrack, togglePlay, warmTrackStream } from "@/lib/playback";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import type { Track } from "@/lib/types";
import { OfflineDownloadButton } from "@/components/aura/offline-button";

export function TrackCard({ track, queue }: { track: Track; queue: Track[] }) {
  const currentId = usePlayer((state) => state.queue[state.index]?.id ?? null);
  const playing = usePlayer((state) => state.playing);
  const disliked = usePrefs((state) => state.disliked.includes(track.id));
  const dimDisliked = usePrefs((state) => state.ratingPrefs.dimDisliked);
  const openArtist = usePlayer((state) => state.openArtist);

  const isCurrent = currentId === track.id;
  const live = isCurrent && playing;

  return (
    <div
      className={`track-card glass relative group ${isCurrent ? "is-current" : ""} ${
        disliked && dimDisliked ? "opacity-45" : ""
      }`}
    >
      <button
        type="button"
        className="w-full text-left flex flex-col gap-2.5 bg-transparent border-0 p-0"
        aria-label={`${live ? "Pausar" : "Reproducir"} ${track.title} de ${track.artist}`}
        onPointerEnter={() => {
          if (!isCurrent) warmTrackStream(track);
        }}
        onPointerDown={() => {
          if (!isCurrent) warmTrackStream(track);
        }}
        onClick={() => {
          if (isCurrent) void togglePlay();
          else void playTrack(track, queue);
        }}
      >
        <span className="cover w-full">
          <img
            src={artwork(track)}
            alt={`Portada de ${track.title} de ${track.artist}`}
            loading="lazy"
            decoding="async"
            draggable={false}
            referrerPolicy="no-referrer"
            onError={onArtworkError}
          />
          {live ? (
            <span className="eq" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          ) : null}
          <span className={live ? "play-fab is-pause" : "play-fab"} aria-hidden="true">
            {live ? <Pause /> : <Play />}
          </span>
        </span>
        <span className="block w-full">
          <span className="track-title clamp-2">{track.title}</span>
          <span
            className="track-artist truncate hover:underline"
            onClick={(e) => {
              e.stopPropagation();
              if (track.artist) openArtist(track.artist);
            }}
          >
            {track.artist}
          </span>
        </span>
      </button>
    </div>
  );
}

export function TrackActionIcons({ track, compact }: { track: Track; compact?: boolean }) {
  const liked = usePrefs((state) => state.liked.includes(track.id));
  const disliked = usePrefs((state) => state.disliked.includes(track.id));
  const toggleLike = usePrefs((state) => state.toggleLike);
  const toggleDislike = usePrefs((state) => state.toggleDislike);
  const listRatingIcons = usePrefs((state) => state.ratingPrefs.listRatingIcons);
  const dislikeNotice = usePrefs((state) => state.ratingPrefs.dislikeNotice);
  const unlikeNotice = usePrefs((state) => state.ratingPrefs.unlikeNotice);
  const showToast = usePlayer((state) => state.showToast);

  return (
    <div className="flex items-center gap-0.5 shrink-0">
      <OfflineDownloadButton track={track} />
      {!compact ? (
        <button
          type="button"
          className="icon-btn !w-9 !h-9"
          title="Reproducir a continuación"
          aria-label={`Reproducir ${track.title} a continuación`}
          onClick={() => addToQueueNext(track)}
        >
          <ListPlus className="w-4 h-4" />
        </button>
      ) : null}
      {listRatingIcons ? (
        <>
          <button
            type="button"
            className="icon-btn !w-9 !h-9"
            title={liked ? "Quitar Me gusta" : "Me gusta"}
            aria-label={liked ? "Quitar Me gusta" : "Me gusta"}
            aria-pressed={liked}
            onClick={() => {
              const nowLiked = toggleLike(track);
              if (!nowLiked && unlikeNotice) {
                showToast({
                  message: `Quitada de Me gusta: ${track.title}`,
                  undoLabel: "Deshacer",
                  onUndo: () => toggleLike(track),
                });
              }
            }}
          >
            <Heart className={`w-4 h-4 ${liked ? "is-fill" : ""}`} />
          </button>
          <button
            type="button"
            className="icon-btn !w-9 !h-9"
            title={disliked ? "Quitar No me gusta" : "No me gusta"}
            aria-label={disliked ? "Quitar No me gusta" : "No me gusta"}
            aria-pressed={disliked}
            onClick={() => {
              const nowDis = toggleDislike(track);
              if (nowDis && dislikeNotice) {
                showToast({
                  message: `Marcada como No me gusta: ${track.title}`,
                  undoLabel: "Deshacer",
                  onUndo: () => toggleDislike(track),
                });
              }
            }}
          >
            <ThumbsDown className={`w-4 h-4 ${disliked ? "text-[var(--color-accent)]" : ""}`} />
          </button>
        </>
      ) : null}
    </div>
  );
}
