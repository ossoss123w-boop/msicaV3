import type { AnimeVideoClipId } from "./types";

export type AnimeVideoClip = {
  id: AnimeVideoClipId;
  label: string;
  src: string;
  accent: string;
  bg: string;
};

export const DEFAULT_ANIME_CLIP_ID: AnimeVideoClipId = "naruto-kurama";

export const ANIME_VIDEO_CLIPS: readonly AnimeVideoClip[] = [
  { id: "naruto-kurama", label: "Naruto · Kurama", src: "/assets/anime/naruto-kurama.mp4", accent: "#f97316", bg: "#120702" },
  { id: "berserk", label: "Berserk · Eclipse", src: "/assets/anime/berserk.mp4", accent: "#dc2626", bg: "#0d0204" },
  { id: "yami-sukehiro", label: "Black Clover · Yami", src: "/assets/anime/yami-sukehiro.mp4", accent: "#9333ea", bg: "#080312" },
  { id: "rock-lee", label: "Rock Lee · 8 Puertas", src: "/assets/anime/rock-lee.mp4", accent: "#22c55e", bg: "#031208" },
  { id: "goku-ultra-instinct", label: "Goku · Ultra Instinto", src: "/assets/anime/goku-ultra-instinct.mp4", accent: "#38bdf8", bg: "#050b16" },
  { id: "gojo-hollow", label: "Gojo · Púrpura", src: "/assets/anime/gojo-hollow.mp4", accent: "#a855f7", bg: "#090414" },
  { id: "zoro-asura", label: "Zoro · Asura", src: "/assets/anime/zoro-asura.mp4", accent: "#10b981", bg: "#03100c" },
  { id: "sung-jinwoo", label: "Solo Leveling · Sombras", src: "/assets/anime/sung-jinwoo.mp4", accent: "#6366f1", bg: "#040614" },
] as const;

export function resolveAnimeVideoClip(clipId: string | null | undefined): AnimeVideoClip {
  if (clipId) {
    const found = ANIME_VIDEO_CLIPS.find((clip) => clip.id === clipId);
    if (found) return found;
  }
  return ANIME_VIDEO_CLIPS[0];
}
