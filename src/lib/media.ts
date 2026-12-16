import type { SyntheticEvent } from "react";
import { getCachedOfflineArtworkUrl } from "./local-library";
import { buildSessionArtworkImages, formatTime } from "./playback-logic";
import type { Track } from "./types";

export { formatTime };

const FALLBACK_ARTWORK = "/pwa-512x512.png?v=3";

export function onArtworkError(event: SyntheticEvent<HTMLImageElement>): void {
  const img = event.currentTarget;
  if (img.dataset.fallbackApplied === "1") return;
  img.dataset.fallbackApplied = "1";
  img.src = FALLBACK_ARTWORK;
}

export function artwork(
  idOrTrack: string | Track,
  quality: "hqdefault" | "mqdefault" | "default" = "hqdefault",
): string {
  const id = typeof idOrTrack === "string" ? idOrTrack : idOrTrack.id;
  const cachedOfflineArt = getCachedOfflineArtworkUrl(id);
  if (cachedOfflineArt) return cachedOfflineArt;

  if (typeof idOrTrack !== "string") {
    if (idOrTrack.artworkUrl) return idOrTrack.artworkUrl;
    if (idOrTrack.engine === "local" || idOrTrack.id.startsWith("local:")) {
      return FALLBACK_ARTWORK;
    }
    if (idOrTrack.id.startsWith("audius:") || idOrTrack.id.startsWith("sc:")) {
      return FALLBACK_ARTWORK;
    }
    return `https://i.ytimg.com/vi/${encodeURIComponent(idOrTrack.id)}/${quality}.jpg`;
  }
  if (idOrTrack.startsWith("local:") || idOrTrack.startsWith("audius:") || idOrTrack.startsWith("sc:")) {
    return FALLBACK_ARTWORK;
  }
  return `https://i.ytimg.com/vi/${encodeURIComponent(idOrTrack)}/${quality}.jpg`;
}

export function sessionArtwork(track: Track): MediaImage[] {
  const origin = typeof window !== "undefined" ? window.location?.origin ?? "" : "";
  return buildSessionArtworkImages(track, origin);
}
