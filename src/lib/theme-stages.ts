import type { ColorstyleFontId, ColorstylePresetId, PreferredMusicSource } from "./types";

export type MusicSourceOption = {
  id: PreferredMusicSource;
  label: string;
  accent: string;
  engineHint: string;
};

export const MUSIC_SOURCE_OPTIONS: readonly MusicSourceOption[] = [
  { id: "apple_music", label: "Apple Music", accent: "#fa243c", engineHint: "ALAC / AAC" },
  { id: "spotify", label: "Spotify", accent: "#1db954", engineHint: "Ogg / Transfer" },
  { id: "spotify_web", label: "Spotify Web Player", accent: "#22c55e", engineHint: "Web Stream" },
  { id: "youtube_music", label: "YouTube Music", accent: "#ff0033", engineHint: "Opus / Direct" },
  { id: "soundcloud", label: "SoundCloud", accent: "#ff5500", engineHint: "Direct Stream" },
  { id: "amazon_music", label: "Amazon Music", accent: "#00a8e1", engineHint: "HD / Ultra HD" },
  { id: "automatic", label: "Automatic", accent: "#ffffff", engineHint: "Auto Best" },
] as const;

export const COLORSTYLE_PRESETS: readonly { id: ColorstylePresetId; label: string }[] = [
  { id: "ink", label: "Ink" },
  { id: "vintage", label: "Vintage" },
  { id: "visual", label: "Visual" },
  { id: "always_visual", label: "Always Visual" },
  { id: "colorstyle", label: "Colorstyle" },
  { id: "colorstyle_visual", label: "Colorstyle Visual" },
  { id: "branches", label: "Branches" },
  { id: "neon", label: "Neon" },
  { id: "constellation", label: "Constellation" },
] as const;

export const COLORSTYLE_FONTS: readonly {
  id: ColorstyleFontId;
  label: string;
  stack: string;
}[] = [
  { id: "sf_pro", label: "SF Pro", stack: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Outfit", sans-serif' },
  { id: "sf_rounded", label: "SF Rounded", stack: '"Google Sans Flex", "Outfit", ui-rounded, sans-serif' },
  { id: "new_york", label: "New York", stack: '"Playfair Display", Georgia, "Iowan Old Style", serif' },
  { id: "helvetica_neue", label: "Helvetica Neue", stack: '"Helvetica Neue", Helvetica, "Plus Jakarta Sans", sans-serif' },
  { id: "avenir_next", label: "Avenir Next", stack: '"Avenir Next", "DM Sans", "Outfit", sans-serif' },
  { id: "futura", label: "Futura", stack: 'Futura, "Urbanist", "Outfit", sans-serif' },
  { id: "didot", label: "Didot", stack: 'Didot, "Fraunces", Georgia, serif' },
] as const;

export function resolveMusicSourceOption(id: string | null | undefined): MusicSourceOption {
  return MUSIC_SOURCE_OPTIONS.find((opt) => opt.id === id) ?? MUSIC_SOURCE_OPTIONS[MUSIC_SOURCE_OPTIONS.length - 1]!;
}

export function resolveColorstyleFontStack(id: ColorstyleFontId | string | null | undefined): string {
  return COLORSTYLE_FONTS.find((f) => f.id === id)?.stack ?? COLORSTYLE_FONTS[0]!.stack;
}
