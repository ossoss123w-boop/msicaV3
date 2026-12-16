export const EQ_BANDS = [31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const EQ_BAND_LABELS = ["31", "62", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"] as const;

export const EQ_MAX_DB = 12;

export type EqGains = [number, number, number, number, number, number, number, number, number, number];

export type EqPreset = {
  id: string;
  label: string;
  gains: EqGains;
};

export const EQ_PRESETS: EqPreset[] = [
  { id: "flat", label: "Plano (Flat)", gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: "bass", label: "Refuerzo de graves", gains: [6, 5, 4, 2, 0.5, 0, 0, 0, 0, 0] },
  { id: "treble", label: "Refuerzo de agudos", gains: [0, 0, 0, 0, 0, 0.5, 2, 4, 5, 6] },
  { id: "vocal", label: "Vocal", gains: [-2, -2, -1, 0, 2, 3, 3, 2, 0, -1] },
  { id: "rock", label: "Rock", gains: [4, 3, 2, 0, -1, -1, 1, 2, 3, 4] },
  { id: "pop", label: "Pop", gains: [-1, 1, 2, 3, 2, 0, -1, -1, 1, 1] },
  { id: "electronic", label: "Electrónica", gains: [5, 4, 1, 0, -2, 0, 1, 2, 4, 5] },
  { id: "acoustic", label: "Acústica", gains: [3, 3, 2, 1, 1, 1, 2, 3, 2, 2] },
  { id: "classical", label: "Clásica", gains: [3, 2, 1, 0, 0, 0, -1, 1, 2, 3] },
  { id: "late_night", label: "Modo nocturno", gains: [5, 4, 2, 0, 0, 0, 0, 1, 3, 4] },
];

export function matchEqPresetId(gains: number[]): string {
  for (const preset of EQ_PRESETS) {
    if (preset.gains.every((v, idx) => Math.abs(v - (gains[idx] ?? 0)) < 0.05)) {
      return preset.id;
    }
  }
  return "custom";
}

export type AppIconVariant = {
  id: string;
  label: string;
  badgeUrl: string;
};

export const APP_ICONS: AppIconVariant[] = [
  { id: "bymonta", label: "BY MONTA Original", badgeUrl: "/brand-mark.png" },
  { id: "classic", label: "Clásico", badgeUrl: "/badges/classic.png" },
  { id: "official", label: "YT Music", badgeUrl: "/badges/official.png" },
  { id: "kawarp", label: "Kawarp", badgeUrl: "/badges/kawarp.png" },
  { id: "vinyl", label: "Vinilo", badgeUrl: "/badges/vinyl.png" },
  { id: "wave", label: "Forma de onda", badgeUrl: "/badges/wave.png" },
  { id: "lyrics", label: "Línea iluminada", badgeUrl: "/badges/lyrics.png" },
  { id: "duet", label: "Dúo", badgeUrl: "/badges/duet.png" },
  { id: "smilering", label: "Anillo", badgeUrl: "/badges/smilering.png" },
  { id: "fluent", label: "Fluent", badgeUrl: "/badges/fluent.png" },
];

export type LyricSourceMeta = {
  id: string;
  label: string;
  subtitle: string;
  recommended: boolean;
};

export const LYRIC_SOURCES: readonly LyricSourceMeta[] = [
  {
    id: "better_lyrics",
    label: "Better Lyrics TTML",
    subtitle: "Apple Music palabra por palabra de máxima precisión",
    recommended: true,
  },
  {
    id: "lrclib",
    label: "LRCLIB",
    subtitle: "Catálogo abierto con sincronía exacta por duración",
    recommended: true,
  },
  {
    id: "kugou",
    label: "KuGou",
    subtitle: "Alta cobertura en éxitos internacionales y pop urbano",
    recommended: true,
  },
  {
    id: "netease",
    label: "NetEase Cloud",
    subtitle: "Respaldo adicional para pistas menos comunes",
    recommended: false,
  },
];

export const UI_FONTS = [
  { id: "theme", label: "Fuente del tema" },
  { id: "Outfit", label: "Outfit" },
  { id: "DM Sans", label: "DM Sans" },
  { id: "Figtree", label: "Figtree" },
  { id: "Google Sans Flex", label: "Google Sans Flex" },
  { id: "Instrument Sans", label: "Instrument Sans" },
  { id: "System UI", label: "Sistema" },
] as const;

export const MOOD_CATEGORIES = [
  { id: "urbano", label: "Urbano & Reggaetón", query: "Quevedo Saiko Feid Bad Bunny Morad", gradient: "linear-gradient(135deg, #8b1e24 0%, #240c10 100%)" },
  { id: "chill", label: "Relajación", query: "chill lofi acoustic r&b relax", gradient: "linear-gradient(135deg, #1d4a4f 0%, #0d1f26 100%)" },
  { id: "energia", label: "Energía y Fiesta", query: "electronic dance house hype party", gradient: "linear-gradient(135deg, #9a4a12 0%, #2b1106 100%)" },
  { id: "entreno", label: "Entrenamiento", query: "workout gym phonk hip hop rap", gradient: "linear-gradient(135deg, #5e1d7a 0%, #1a0b24 100%)" },
  { id: "enfoque", label: "Concentración", query: "instrumental ambient piano study", gradient: "linear-gradient(135deg, #253d63 0%, #0e1624 100%)" },
  { id: "pop", label: "Pop Actual", query: "Dua Lipa The Weeknd Billie Eilish Aitana", gradient: "linear-gradient(135deg, #a62655 0%, #280a18 100%)" },
  { id: "espana", label: "Éxitos España", query: "top españa c tangana rosalia beny jr morad", gradient: "linear-gradient(135deg, #8c281b 0%, #220b09 100%)" },
  { id: "rock", label: "Rock & Indie", query: "indie rock alternative guitar", gradient: "linear-gradient(135deg, #3c424a 0%, #14171c 100%)" },
] as const;
