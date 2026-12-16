import type { AppView } from "./types";

const PATH_TO_VIEW: Record<string, AppView> = {
  "/": "home",
  "/index.html": "home",
  "/explorar": "explore",
  "/explore": "explore",
  "/biblioteca": "library",
  "/library": "library",
  "/offline": "offline",
  "/transferir": "transfer",
  "/transfer": "transfer",
  "/jam": "jam",
  "/cuenta": "account",
  "/account": "account",
  "/historial": "history",
  "/history": "history",
  "/me-gusta": "likes",
  "/likes": "likes",
  "/albumes": "albums",
  "/albums": "albums",
  "/listas": "playlists",
  "/playlists": "playlists",
  "/buscar": "search",
  "/search": "search",
  "/privacidad": "privacy",
  "/privacy": "privacy",
  "/terminos": "terms",
  "/terms": "terms",
};

const VIEW_TO_PATH: Record<AppView, string | null> = {
  home: "/",
  explore: "/explorar",
  mood: "/explorar",
  search: "/buscar",
  offline: "/offline",
  history: "/historial",
  library: "/biblioteca",
  likes: "/me-gusta",
  albums: "/albumes",
  playlists: "/listas",
  playlist: "/biblioteca",
  album: "/biblioteca",
  artist: "/biblioteca",
  transfer: "/transferir",
  jam: "/jam",
  account: "/cuenta",
  privacy: "/privacidad",
  terms: "/terminos",
  not_found: null,
};

export function normalizePathname(pathname: string): string {
  const clean = pathname.split("?")[0]?.split("#")[0] ?? "/";
  if (!clean || clean === "/") return "/";
  return clean.length > 1 && clean.endsWith("/") ? clean.slice(0, -1).toLowerCase() : clean.toLowerCase();
}

export function parsePathnameToView(pathname: string): AppView {
  const normalized = normalizePathname(pathname);
  return PATH_TO_VIEW[normalized] ?? "not_found";
}

export function viewToPathname(view: AppView): string | null {
  return view in VIEW_TO_PATH ? VIEW_TO_PATH[view] : "/";
}

export type ViewSeoMeta = {
  title: string;
  description: string;
  robots: string;
  canonicalPath: string;
};

export function getSeoForView(view: AppView): ViewSeoMeta {
  switch (view) {
    case "explore":
    case "mood":
      return {
        title: "Explorar música y tendencias | BY MONTA",
        description:
          "Descubre novedades musicales, éxitos en España, listas globales y estados de ánimo para escuchar al instante en BY MONTA.",
        robots: "index, follow",
        canonicalPath: "/explorar",
      };
    case "library":
    case "likes":
    case "albums":
    case "playlists":
    case "playlist":
    case "album":
    case "artist":
      return {
        title: "Tu biblioteca y playlists | BY MONTA",
        description:
          "Gestiona tus playlists, canciones con Me gusta, artistas seguidos y música subida localmente en BY MONTA.",
        robots: "index, follow",
        canonicalPath: "/biblioteca",
      };
    case "offline":
      return {
        title: "Música offline sin conexión | BY MONTA",
        description:
          "Descarga pistas dentro de BY MONTA o sube tus archivos MP3 y M4A para escuchar música sin datos ni cobertura.",
        robots: "index, follow",
        canonicalPath: "/offline",
      };
    case "transfer":
      return {
        title: "Transferir playlists de música | BY MONTA",
        description:
          "Importa playlists de Spotify, YouTube Music, SoundCloud, Apple Music, Deezer o archivos locales a BY MONTA gratis.",
        robots: "index, follow",
        canonicalPath: "/transferir",
      };
    case "jam":
      return {
        title: "Escuchar juntos en tiempo real | BY MONTA",
        description:
          "Crea una sala Jam compartida con código y escucha la misma cola de música sincronizada con amigos en BY MONTA.",
        robots: "index, follow",
        canonicalPath: "/jam",
      };
    case "account":
      return {
        title: "Tu cuenta y sincronización en la nube | BY MONTA",
        description:
          "Inicia sesión con Google en BY MONTA para guardar y sincronizar tus playlists y últimas canciones escuchadas.",
        robots: "noindex, follow",
        canonicalPath: "/cuenta",
      };
    case "history":
      return {
        title: "Historial de reproducción | BY MONTA",
        description: "Vuelve a reproducir tus últimas canciones escuchadas y retoma donde lo dejaste en BY MONTA.",
        robots: "index, follow",
        canonicalPath: "/historial",
      };
    case "search":
      return {
        title: "Buscar música y artistas | BY MONTA",
        description:
          "Busca canciones, artistas, letras sincronizadas o pega enlaces de playlists en BY MONTA sin anuncios ni cortes.",
        robots: "noindex, follow",
        canonicalPath: "/buscar",
      };
    case "privacy":
      return {
        title: "Política de privacidad y cookies | BY MONTA",
        description:
          "Consulta qué datos locales guarda BY MONTA, cómo funcionan las preferencias de cookies, la analítica y tus derechos.",
        robots: "index, follow",
        canonicalPath: "/privacidad",
      };
    case "terms":
      return {
        title: "Términos y condiciones de uso | BY MONTA",
        description:
          "Lee las condiciones de uso de BY MONTA, reproducción multimedia, descargas locales y normas antispam.",
        robots: "index, follow",
        canonicalPath: "/terminos",
      };
    case "not_found":
      return {
        title: "Página no encontrada (404) | BY MONTA",
        description: "La ruta solicitada no existe en BY MONTA. Vuelve al inicio o usa el buscador de música.",
        robots: "noindex, follow",
        canonicalPath: "/",
      };
    case "home":
    default:
      return {
        title: "BY MONTA — Música al instante y playlists",
        description:
          "Reproductor musical rápido con SoundCloud y YouTube Music, transferencia de playlists, modo offline y letras sincronizadas.",
        robots: "index, follow",
        canonicalPath: "/",
      };
  }
}

export const KNOWN_APP_LINKS: { view: AppView; path: string; label: string }[] = [
  { view: "home", path: "/", label: "Inicio" },
  { view: "explore", path: "/explorar", label: "Explorar" },
  { view: "library", path: "/biblioteca", label: "Biblioteca" },
  { view: "offline", path: "/offline", label: "Offline" },
  { view: "transfer", path: "/transferir", label: "Transferir" },
  { view: "jam", path: "/jam", label: "Escuchar juntos" },
  { view: "account", path: "/cuenta", label: "Cuenta" },
  { view: "privacy", path: "/privacidad", label: "Privacidad" },
  { view: "terms", path: "/terminos", label: "Términos" },
];
