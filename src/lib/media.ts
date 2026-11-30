import type { SyntheticEvent } from "react";
import { formatTime } from "./playback-logic";
import type { Track } from "./types";

export { formatTime };

const FALLBACK_ARTWORK = "/pwa-512x512.png";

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
  if (typeof idOrTrack !== "string") {
    if (idOrTrack.artworkUrl) return idOrTrack.artworkUrl;
    if (idOrTrack.engine === "local" || idOrTrack.id.startsWith("local:")) {
      return FALLBACK_ARTWORK;
    }
    if (idOrTrack.id.startsWith("audius:")) {
      return FALLBACK_ARTWORK;
    }
    return `https://i.ytimg.com/vi/${encodeURIComponent(idOrTrack.id)}/${quality}.jpg`;
  }
  if (idOrTrack.startsWith("local:") || idOrTrack.startsWith("audius:")) {
    return FALLBACK_ARTWORK;
  }
  return `https://i.ytimg.com/vi/${encodeURIComponent(idOrTrack)}/${quality}.jpg`;
}

export function sessionArtwork(track: Track): MediaImage[] {
  if (track.artworkUrl) {
    return [
      { src: track.artworkUrl, sizes: "150x150", type: "image/jpeg" },
      { src: track.artworkUrl, sizes: "480x480", type: "image/jpeg" },
      { src: track.artworkUrl, sizes: "512x512", type: "image/jpeg" },
    ];
  }
  if (track.engine === "local" || track.id.startsWith("local:") || track.id.startsWith("audius:")) {
    return [
      { src: "/pwa-192x192.png", sizes: "192x192", type: "image/png" },
      { src: "/pwa-512x512.png", sizes: "512x512", type: "image/png" },
    ];
  }
  return [
    { src: artwork(track, "default"), sizes: "120x90", type: "image/jpeg" },
    { src: artwork(track, "mqdefault"), sizes: "320x180", type: "image/jpeg" },
    { src: artwork(track, "hqdefault"), sizes: "480x360", type: "image/jpeg" },
  ];
}
