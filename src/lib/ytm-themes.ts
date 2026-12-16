import rawThemes from "./ytm-themes-data.json";
import type { PlayerLayoutStyle } from "./types";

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
  playerLayout?: Exclude<PlayerLayoutStyle, "theme">;
  dynamicIsland?: boolean;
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

export const PLAYER_LAYOUT_LABELS: Record<Exclude<PlayerLayoutStyle, "theme">, string> = {
  capsule_float: "Cápsula flotante",
  side_card: "Tarjeta lateral",
  vinyl_stage: "Escenario vinilo",
  minimal_island: "Isla minimal",
  editorial_bar: "Barra editorial",
  docked: "Clásica anclada",
};

export function resolveThemePlayerLayout(
  preset: YtmThemePreset,
  override?: PlayerLayoutStyle,
): Exclude<PlayerLayoutStyle, "theme"> {
  if (override && override !== "theme") return override;
  if (preset.playerLayout) return preset.playerLayout;
  if (preset.coverShape === "record") return "vinyl_stage";
  if (preset.playerBar === "floating") return "capsule_float";
  return "docked";
}

const ORDER_PRIORITY = [
  "vinyl-hires",
  "winter-snowfall",
  "cosmos-starfield",
  "aurora-borealis",
  "tokyo-rain",
  "obsidian-crimson",
  "midnight-frost",
  "vice-neon",
  "amber-desert",
  "graphite-studio",
  "emerald-lounge",
  "pearl-minimal",
];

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
    return light ? "#b91032" : "#d8153f";
  }
  if (raw.startsWith("#")) return raw;
  return light ? "#b91032" : "#d8153f";
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    return [
      parseInt(clean[0]! + clean[0]!, 16),
      parseInt(clean[1]! + clean[1]!, 16),
      parseInt(clean[2]! + clean[2]!, 16),
    ];
  }
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return null;
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/** Chooses #0a0a0c or #ffffff whichever gives higher WCAG contrast against the accent background. */
export function resolveContrastFg(accentHex: string): "#0a0a0c" | "#ffffff" {
  const rgb = parseHexRgb(accentHex);
  if (!rgb) return "#ffffff";
  const lum = relativeLuminance(rgb);
  const contrastWhite = 1.05 / (lum + 0.05);
  const contrastBlack = (lum + 0.05) / 0.0525;
  return contrastBlack > contrastWhite ? "#0a0a0c" : "#ffffff";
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
