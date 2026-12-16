import type { FullscreenFontId, FullscreenPresetId, SyncedLyricWord } from "./types";

export type FullscreenPresetOption = {
  id: FullscreenPresetId;
  label: string;
  subtitle: string;
};

export type FullscreenFontOption = {
  id: FullscreenFontId;
  label: string;
  stack: string;
};

export const FULLSCREEN_PRESETS: FullscreenPresetOption[] = [
  {
    id: "cinema_video",
    label: "Vídeo + Reloj",
    subtitle: "Videoclip a todo color, reloj superior y cola flotante",
  },
  {
    id: "kinetic_chill",
    label: "Kinética Visual",
    subtitle: "Palabra por palabra con atmósfera suave y reloj compacto",
  },
  {
    id: "colorstyle_vocal",
    label: "ColorStyle Vocal",
    subtitle: "Cápsula vibrante por palabra y barra dinámica limpia",
  },
  {
    id: "editorial_vintage",
    label: "Editorial Vintage",
    subtitle: "Estética cálida con marco fino y acento dorado en cada palabra",
  },
  {
    id: "constellation",
    label: "Constelación",
    subtitle: "Halo etéreo luminoso con tipografía ligera sobre estrellas",
  },
  {
    id: "kinetic_pure",
    label: "Nocturno Puro",
    subtitle: "Fondo negro puro ultraligero con borde luminoso",
  },
  {
    id: "neon_glow",
    label: "Neón / Brutalismo",
    subtitle: "Mayúsculas de alto contraste y pulso luminoso",
  },
];

export const FULLSCREEN_FONTS: FullscreenFontOption[] = [
  {
    id: "outfit",
    label: "Outfit",
    stack: '"Outfit", ui-sans-serif, system-ui, sans-serif',
  },
  {
    id: "bricolage",
    label: "Bricolage",
    stack: '"Bricolage Grotesque", "Outfit", ui-sans-serif, sans-serif',
  },
  {
    id: "jakarta",
    label: "Jakarta",
    stack: '"Plus Jakarta Sans", "Outfit", ui-sans-serif, sans-serif',
  },
  {
    id: "urbanist",
    label: "Urbanist",
    stack: '"Urbanist", "Outfit", ui-sans-serif, sans-serif',
  },
  {
    id: "rounded",
    label: "Redondeada",
    stack: '"Google Sans Flex", "Outfit", ui-sans-serif, sans-serif',
  },
  {
    id: "figtree",
    label: "Figtree",
    stack: '"Figtree", "Outfit", ui-sans-serif, sans-serif',
  },
  {
    id: "dm_sans",
    label: "DM Sans",
    stack: '"DM Sans", "Outfit", ui-sans-serif, sans-serif',
  },
  {
    id: "playfair",
    label: "Playfair",
    stack: '"Playfair Display", Georgia, serif',
  },
  {
    id: "fraunces",
    label: "Fraunces",
    stack: '"Fraunces", Georgia, serif',
  },
  {
    id: "bebas",
    label: "Bebas Neue",
    stack: '"Bebas Neue", "Oswald", sans-serif',
  },
  {
    id: "oswald",
    label: "Oswald",
    stack: '"Oswald", "Outfit", sans-serif',
  },
  {
    id: "caveat",
    label: "Manuscrita",
    stack: '"Caveat", cursive, sans-serif',
  },
  {
    id: "serif",
    label: "Editorial Serif",
    stack: 'Georgia, "Iowan Old Style", "Times New Roman", serif',
  },
  {
    id: "mono",
    label: "Mono Técnica",
    stack: 'ui-monospace, SFMono-Regular, Menlo, Monaco, monospace',
  },
];

export function resolveFullscreenFontStack(fontId: FullscreenFontId): string {
  return FULLSCREEN_FONTS.find((f) => f.id === fontId)?.stack ?? FULLSCREEN_FONTS[0]!.stack;
}

export function splitLineWords(text: string): string[] {
  return text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

/**
 * Computes the active word index within a single synced lyric line.
 * Uses exact millisecond word timestamps (Apple Music TTML / Enhanced LRC) when
 * present, otherwise distributes word cadence smoothly across the line span.
 */
export function computeActiveWordIndex(
  words: string[],
  elapsedMs: number,
  lineStartMs: number,
  nextLineStartMs: number | null,
  timedWords?: SyncedLyricWord[],
  lineEndMs?: number,
): number {
  if (timedWords && timedWords.length > 0) {
    if (timedWords.length === 1) return 0;
    let active = 0;
    for (let i = 0; i < timedWords.length; i += 1) {
      if ((timedWords[i]?.timeMs ?? 0) <= elapsedMs) {
        active = i;
      } else {
        break;
      }
    }
    return active;
  }

  if (words.length === 0) return -1;
  if (words.length === 1) return 0;

  const estimatedDuration = Math.max(1150, words.length * 360);
  const explicitEnd =
    lineEndMs !== undefined && lineEndMs > lineStartMs
      ? lineEndMs
      : nextLineStartMs !== null && nextLineStartMs > lineStartMs
        ? Math.min(nextLineStartMs, lineStartMs + Math.max(estimatedDuration, 5200))
        : lineStartMs + estimatedDuration;
  const rawSpan = Math.max(600, explicitEnd - lineStartMs);
  const effectiveSpan = Math.max(550, rawSpan * 0.88);
  const rel = Math.max(0, Math.min(1, (elapsedMs - lineStartMs) / effectiveSpan));

  let totalWeight = 0;
  const weights = words.map((word) => {
    const clean = word.replace(/[^\p{L}\p{N}]/gu, "");
    const w = Math.max(1, clean.length) + 1.25;
    totalWeight += w;
    return w;
  });

  const target = rel * totalWeight;
  let acc = 0;
  for (let i = 0; i < words.length; i += 1) {
    acc += weights[i]!;
    if (target <= acc) return i;
  }
  return words.length - 1;
}

const KEYWORD_EMOJIS: Record<string, string> = {
  // Love & Emotion
  love: "❤️", amor: "❤️", quiero: "❤️", heart: "❤️", hearts: "❤️", corazon: "❤️", corazones: "❤️",
  broken: "💔", roto: "💔", rota: "💔", hurt: "🥀", dolor: "🥀", miss: "🥺", extrano: "🥺",
  kiss: "💋", kisses: "💋", beso: "💋", besos: "💋", lips: "💋", labios: "💋",
  baby: "🫶", bebe: "🫶", nena: "🫶", mami: "🔥", papi: "😎", honey: "🍯", miel: "🍯",
  smile: "😊", sonrisa: "😊", happy: "✨", feliz: "✨", sad: "😢", triste: "😢",
  cry: "💧", crying: "💧", tears: "💧", llorar: "💧", lloro: "💧", lagrimas: "💧",
  lonely: "🌑", solo: "🌑", sola: "🌑", soledad: "🌑",

  // People & Movement
  she: "💃", ella: "💃", girl: "💃", chica: "💃", mujer: "💃",
  he: "🕺", el: "🕺", boy: "🕺", chico: "🕺",
  dance: "💃", dancing: "💃", bailar: "💃", baila: "💃", bailando: "💃", perreo: "🪩",
  party: "🪩", fiesta: "🪩", club: "🪩", discoteca: "🪩",
  friends: "🥂", amigos: "🥂", pana: "🤝", hermano: "🤝", bro: "🤝",

  // Fire, Energy & Vibes
  fire: "🔥", fuego: "🔥", burn: "🔥", quemar: "🔥", quema: "🔥",
  hot: "🔥", calor: "🔥", caliente: "🔥", ice: "🧊", frio: "🧊", hielo: "🧊", freeze: "❄️", nieve: "❄️", snow: "❄️",
  boom: "💥", bang: "💥", explode: "💥", thunder: "⚡", trueno: "⚡", lightning: "⚡", rayo: "⚡", energy: "⚡", energia: "⚡",
  magic: "🪄", magia: "🪄", dream: "💫", dreams: "💫", sueno: "💫", suenos: "💫",

  // Sky, Nature & Time
  night: "🌙", nights: "🌙", noche: "🌙", noches: "🌙", midnight: "🌌", medianoche: "🌌",
  moon: "🌙", luna: "🌙", dark: "🌑", oscuro: "🌑", oscuridad: "🌑", shadow: "👤", sombra: "👤",
  sun: "☀️", sunshine: "☀️", sol: "☀️", summer: "🏖️", verano: "🏖️", beach: "🏖️", playa: "🏖️",
  sea: "🌊", ocean: "🌊", mar: "🌊", olas: "🌊", waves: "🌊", water: "💧", agua: "💧",
  star: "✨", stars: "✨", estrella: "✨", estrellas: "✨", shine: "✨", brilla: "✨", brillo: "✨",
  sky: "☁️", cielo: "☁️", clouds: "☁️", nubes: "☁️", wind: "💨", viento: "💨",
  rain: "🌧️", lluvia: "🌧️", llueve: "🌧️", storm: "⛈️", tormenta: "⛈️",
  rose: "🌹", roses: "🌹", rosa: "🌹", rosas: "🌹", flower: "🌸", flores: "🌸",
  world: "🌍", mundo: "🌍", earth: "🌍", tierra: "🌍",
  time: "⏳", tiempo: "⏳", clock: "🕒", hora: "🕒", wait: "⏳", espera: "⏳", forever: "♾️", siempre: "♾️",

  // Fashion, Style & Money
  shirt: "👕", camisa: "👕", camiseta: "👕", blouse: "👚", blusa: "👚",
  dress: "👗", vestido: "👗", shoes: "👟", tenis: "👟", gafas: "🕶️", glasses: "🕶️",
  crown: "👑", king: "👑", queen: "👑", rey: "👑", reina: "👑",
  diamond: "💎", diamonds: "💎", diamante: "💎", diamantes: "💎", gold: "🪙", oro: "🪙",
  money: "💸", cash: "💸", rich: "💸", dinero: "💸", plata: "💸", billetes: "💵", millones: "💸",

  // Body & Mind
  think: "💭", thinking: "💭", pienso: "💭", pensar: "💭", thoughts: "💭",
  mind: "🧠", mente: "🧠", cabeza: "🤯", head: "🤯",
  eyes: "👀", eye: "👁️", ojos: "👀", look: "👀", mirar: "👀", mira: "👀",
  hands: "🙌", manos: "🙌", touch: "🤌", tocar: "🤌",

  // Rides, Cities & Travel
  car: "🚗", cars: "🚗", coche: "🚗", carro: "🚗", whip: "🏎️", lambo: "🏎️", lamborghini: "🏎️", ferrari: "🏎️",
  drive: "🚗", driving: "🚗", moto: "🏍️", bike: "🏍️",
  fly: "✈️", flying: "✈️", volar: "✈️", vuelo: "✈️", avion: "✈️", plane: "✈️",
  city: "🌆", ciudad: "🌆", street: "🛣️", calle: "🛣️", home: "🏠", house: "🏠", casa: "🏠",

  // Drinks, Music & Numbers
  drink: "🥂", drinks: "🥂", trago: "🥃", tragos: "🥃", wine: "🍷", vino: "🍷", copa: "🍷",
  beer: "🍺", cerveza: "🍺", coffee: "☕", cafe: "☕", champagne: "🍾", botella: "🍾",
  music: "🎵", musica: "🎵", song: "🎶", cancion: "🎶", sing: "🎤", cantar: "🎤", canto: "🎤",
  phone: "📱", call: "📱", calling: "📱", telefono: "📱", llamar: "📱", llama: "📱", mensaje: "💬",
  ghost: "👻", fantasma: "👻", angel: "👼", devil: "😈", diablo: "😈",
  one: "☝️", uno: "☝️", two: "✌️", dos: "✌️", three: "3️⃣", tres: "3️⃣", hundred: "💯", cien: "💯",
  win: "🏆", winner: "🏆", ganar: "🏆", victoria: "🏆",
};

function stripAccents(input: string): string {
  return input.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function findKeywordEmoji(word: string): string | null {
  const clean = stripAccents(word.toLowerCase()).replace(/[^a-z0-9]/g, "");
  if (!clean) return null;
  return KEYWORD_EMOJIS[clean] ?? null;
}

const WEEKDAYS_ES = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MONTHS_ES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export function formatClockDisplay(date: Date): { time: string; dateLabel: string } {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const day = WEEKDAYS_ES[date.getDay()] ?? "hoy";
  const month = MONTHS_ES[date.getMonth()] ?? "";
  return {
    time: `${hh}:${mm}`,
    dateLabel: `${day}, ${date.getDate()} ${month}`,
  };
}
