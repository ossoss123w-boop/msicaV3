import rawThemes from "./ytm-themes-data.json";

export type YtmThemePreset = {
  id: string;
  name: string;
  creators: string[];
  blurb: string;
  source: string;
  accent: string;
  coverImage: string | null;
  bgMode: "kawarp" | "cover_static" | "cover_fullbleed" | "solid" | "accent_gradient";
  solid: string;
  solidLight: string;
  bgSpeed: number;
  bgSaturation: number;
  npDim: number;
  pageDim: number;
  reactive: number;
  pageBg: string;
  sidebar: string;
  barAlpha: number;
  barColor: string;
  playerBar: "docked" | "floating";
  playButton: "accent" | "white" | "ghost" | "bare";
  progressColor: string;
  progressThumb: boolean;
  cardRadius: number;
  panelRadius: number;
  searchRadius: number;
  textDim: string;
  font: string;
  coverRadius: number;
  coverShape: "square" | "circle" | "record";
  spinSecs: number;
  discSlide: boolean;
  lyricFont: string;
  lyricWeight: "light" | "regular" | "medium" | "semibold" | "bold" | "extra_bold";
  lyricAlign: "stock" | "same" | "only_v1_left";
  lyricFill: "sweep" | "word" | "line";
  lyricDimAlpha: number;
  lyricAnchor: number;
  lyricSungColor: string;
  lyricSweepBand: string[];
  lyricStrokeColor: string;
  coverControls: boolean;
  titleAlign: "left" | "center";
  showTitle: boolean;
  rail: boolean;
};

const ORDER_PRIORITY = ["ytm-rs", "classic", "fluent", "apple-music", "apple-music-v3", "spicy-for-ytm", "material3", "expressive"];

export const YTM_THEMES: YtmThemePreset[] = ([...rawThemes] as YtmThemePreset[]).sort((a, b) => {
  const ia = ORDER_PRIORITY.indexOf(a.id);
  const ib = ORDER_PRIORITY.indexOf(b.id);
  if (ia !== -1 && ib !== -1) return ia - ib;
  if (ia !== -1) return -1;
  if (ib !== -1) return 1;
  return a.name.localeCompare(b.name);
});

export function getThemePreset(id: string | null | undefined): YtmThemePreset {
  return YTM_THEMES.find((t) => t.id === id) ?? YTM_THEMES[0]!;
}

export function resolvePresetAccent(preset: YtmThemePreset, light: boolean): string {
  const raw = preset.accent.trim();
  if (!raw || raw === "system" || raw === "cover") {
    return light ? "#d81e3b" : "#ff2d55";
  }
  if (raw.startsWith("#")) return raw;
  return light ? "#d81e3b" : "#ff2d55";
}

export function resolveFontStack(fontName: string | undefined): string {
  const raw = (fontName ?? "").toLowerCase();
  if (raw.includes("google sans")) return '"Google Sans Flex", "Outfit", system-ui, sans-serif';
  if (raw.includes("figtree")) return '"Figtree", "Outfit", system-ui, sans-serif';
  if (raw.includes("dm sans")) return '"DM Sans", "Outfit", system-ui, sans-serif';
  if (raw.includes("instrument")) return '"Instrument Sans", "Outfit", system-ui, sans-serif';
  if (raw.includes("outfit")) return '"Outfit", system-ui, sans-serif';
  if (raw.includes("segoe") || raw.includes("sf pro") || raw.includes("system")) {
    return 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "Outfit", sans-serif';
  }
  return '"Outfit", "DM Sans", system-ui, sans-serif';
}
