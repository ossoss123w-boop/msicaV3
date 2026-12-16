export const HONEYPOT_FIELD_NAME = "website_url";

export type ValidationResult<T = string> = {
  ok: boolean;
  value: T;
  error?: string;
};

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const MULTI_URL_RE = /https?:\/\/\S+/gi;
const REPEATED_CHAR_RE = /(.)\1{15,}/;

export function sanitizeText(raw: string, maxLen = 180): string {
  return raw.replace(CONTROL_CHARS_RE, "").trim().slice(0, maxLen);
}

export function isHoneypotFilled(value: string): boolean {
  return value.trim().length > 0;
}

export function createCooldownGuard(minIntervalMs = 1200) {
  let lastActionAt = 0;
  return {
    canProceed(now = Date.now()): { allowed: boolean; waitSec: number } {
      const elapsed = now - lastActionAt;
      if (lastActionAt > 0 && elapsed < minIntervalMs) {
        return {
          allowed: false,
          waitSec: Math.max(1, Math.ceil((minIntervalMs - elapsed) / 1000)),
        };
      }
      lastActionAt = now;
      return { allowed: true, waitSec: 0 };
    },
    reset() {
      lastActionAt = 0;
    },
  };
}

export function validateSearchInput(raw: string): ValidationResult {
  const value = sanitizeText(raw, 120);
  if (value.length < 2) {
    return { ok: false, value, error: "Escribe al menos 2 caracteres para buscar." };
  }
  const urlMatches = value.match(MULTI_URL_RE);
  if (urlMatches && urlMatches.length > 1) {
    return { ok: false, value, error: "Introduce un solo término o enlace por búsqueda." };
  }
  return { ok: true, value };
}

export function validatePlaylistName(raw: string): ValidationResult {
  const value = sanitizeText(raw, 60);
  if (value.length < 1) {
    return { ok: false, value, error: "Escribe un nombre válido para la lista (1–60 caracteres)." };
  }
  if (REPEATED_CHAR_RE.test(value)) {
    return { ok: false, value, error: "Evita repetir el mismo carácter muchas veces seguidas." };
  }
  return { ok: true, value };
}

export function validateSpotifyUrlInput(raw: string): ValidationResult {
  const value = sanitizeText(raw, 400);
  if (!value) {
    return { ok: false, value, error: "Pega un enlace de playlist, álbum o canción de Spotify." };
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { ok: false, value, error: "El enlace debe comenzar por https://." };
    }
    if (!parsed.hostname.includes("spotify.com") && !parsed.hostname.includes("spotify.link")) {
      return { ok: false, value, error: "Introduce un enlace válido de open.spotify.com." };
    }
    return { ok: true, value: parsed.href };
  } catch {
    if (/^spotify:(playlist|album|track):[A-Za-z0-9]+$/i.test(value)) {
      return { ok: true, value };
    }
    return { ok: false, value, error: "Introduce un enlace válido de Spotify (https://open.spotify.com/...)." };
  }
}

export function validateTransferInput(raw: string): ValidationResult {
  const value = sanitizeText(raw, 20_000);
  if (!value) {
    return { ok: false, value, error: "Pega un enlace de playlist o una lista de canciones." };
  }
  const lower = value.toLowerCase();
  if (lower.startsWith("javascript:") || lower.startsWith("data:text/html")) {
    return { ok: false, value, error: "Formato de enlace no permitido por seguridad." };
  }
  if (/^https?:\/\//i.test(value) && !value.includes("\n")) {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return { ok: false, value, error: "El enlace debe usar https://." };
      }
    } catch {
      return { ok: false, value, error: "El enlace no tiene un formato válido." };
    }
  }
  return { ok: true, value };
}

export function validateBgImageUrl(raw: string): ValidationResult {
  const value = sanitizeText(raw, 500);
  if (!value) {
    return { ok: false, value, error: "Pega la URL de una imagen (https://...)." };
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { ok: false, value, error: "La URL debe empezar por https:// o http://." };
    }
    return { ok: true, value: parsed.href };
  } catch {
    return { ok: false, value, error: "Introduce una URL de imagen válida (https://...)." };
  }
}

export function validateJamCode(raw: string): ValidationResult {
  const value = sanitizeText(raw, 10).toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (value.length < 4 || value.length > 8) {
    return { ok: false, value, error: "El código de sala debe tener entre 4 y 8 letras o números." };
  }
  return { ok: true, value };
}

export function validateDisplayName(raw: string, fallback = "Invitado"): ValidationResult {
  const value = sanitizeText(raw, 32);
  if (!value) return { ok: true, value: fallback };
  if (REPEATED_CHAR_RE.test(value)) {
    return { ok: false, value, error: "Escribe un nombre legible sin caracteres repetidos en exceso." };
  }
  return { ok: true, value };
}

export function validateCommentInput(raw: string): ValidationResult {
  const value = sanitizeText(raw, 350);
  if (value.length < 2) {
    return { ok: false, value, error: "Escribe al menos 2 caracteres para añadir tu nota." };
  }
  const urlMatches = value.match(MULTI_URL_RE);
  if (urlMatches && urlMatches.length >= 3) {
    return { ok: false, value, error: "Por protección antispam no se permiten múltiples enlaces en un comentario." };
  }
  if (REPEATED_CHAR_RE.test(value)) {
    return { ok: false, value, error: "Evita publicar texto repetitivo tipo spam." };
  }
  return { ok: true, value };
}
