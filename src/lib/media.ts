import type { SyntheticEvent } from "react";
import { getCachedOfflineArtworkUrl } from "./local-library";
import { formatTime } from "./playback-logic";
import type { Track } from "./types";

export { formatTime };

const FALLBACK_ARTWORK = "/pwa-512x512.png?v=3";

function toAbsoluteMediaUrl(url: string): string {
  if (/^(https?:|blob:|data:)/i.test(url)) return url;
  if (typeof window !== "undefined" && window.location?.origin) {
    try {
      return new URL(url, window.location.origin).href;
    } catch {
      return url;
    }
  }
  return url;
}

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
  if (track.artworkUrl) {
    const abs = toAbsoluteMediaUrl(track.artworkUrl);
    return [
      { src: abs, sizes: "512x512" },
      { src: abs, sizes: "256x256" },
    ];
  }
  if (track.engine === "local" || track.id.startsWith("local:") || track.id.startsWith("audius:") || track.id.startsWith("sc:")) {
    return [
      { src: toAbsoluteMediaUrl("/pwa-192x192.png?v=3"), sizes: "192x192", type: "image/png" },
      { src: toAbsoluteMediaUrl("/pwa-512x512.png?v=3"), sizes: "512x512", type: "image/png" },
    ];
  }
  return [
    { src: artwork(track, "hqdefault"), sizes: "480x360", type: "image/jpeg" },
    { src: artwork(track, "mqdefault"), sizes: "320x180", type: "image/jpeg" },
    { src: artwork(track, "default"), sizes: "120x90", type: "image/jpeg" },
  ];
}
