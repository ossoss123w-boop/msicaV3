import { searchCatalog } from "./catalog";
import type { SearchResponse, Track } from "./types";

const AUDIUS_DISCOVERY = "https://discoveryprovider.audius.co";
const CORS_PIPED = ["https://api.piped.private.coffee"];

function mapClientAudiusRows(rows: unknown): Track[] {
  if (!Array.isArray(rows)) return [];
  const tracks: Track[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const rawId = typeof item.id === "string" ? item.id.trim() : "";
    const title = typeof item.title === "string" ? item.title.trim() : "";
    if (!rawId || !title) continue;
    const user = (item.user && typeof item.user === "object" ? item.user : {}) as Record<string, unknown>;
    const artist =
      typeof user.name === "string" && user.name.trim()
        ? user.name.trim()
        : typeof user.handle === "string"
          ? user.handle.trim()
          : "Audius";
    const duration = typeof item.duration === "number" ? item.duration : 0;
    const artwork = (item.artwork && typeof item.artwork === "object" ? item.artwork : {}) as Record<string, unknown>;
    const artworkUrl =
      (typeof artwork["480x480"] === "string" && artwork["480x480"]) ||
      (typeof artwork["150x150"] === "string" && artwork["150x150"]) ||
      undefined;
    tracks.push({
      id: `audius:${rawId}`,
      title,
      artist,
      duration,
      engine: "stream",
      streamUrl: `${AUDIUS_DISCOVERY}/v1/tracks/${encodeURIComponent(rawId)}/stream?app_name=BY_MONTA`,
      artworkUrl,
    });
  }
  return tracks;
}

async function clientDirectSearchFallback(q: string, signal?: AbortSignal): Promise<SearchResponse> {
  const results: Track[] = [];
  const seen = new Set<string>();
  const add = (list: Track[]) => {
    for (const item of list) {
      if (!item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      results.push(item);
    }
  };

  await Promise.all([
    (async () => {
      for (const base of CORS_PIPED) {
        try {
          const r = await fetch(`${base}/search?q=${encodeURIComponent(q)}&filter=videos`, { signal });
          if (!r.ok) continue;
          const data = (await r.json()) as { items?: unknown };
          const items = Array.isArray(data.items) ? data.items : [];
          const mapped: Track[] = [];
          for (const row of items) {
            if (!row || typeof row !== "object") continue;
            const item = row as Record<string, unknown>;
            if (item.type !== "stream" || typeof item.url !== "string" || typeof item.title !== "string") continue;
            const id = new URL(item.url, "https://piped.video").searchParams.get("v");
            if (!id) continue;
            mapped.push({
              id,
              title: item.title,
              artist: typeof item.uploaderName === "string" ? item.uploaderName : "YouTube",
              duration: typeof item.duration === "number" ? item.duration : 0,
              engine: "youtube",
            });
          }
          add(mapped);
          if (mapped.length > 0) break;
        } catch {
          /* next */
        }
      }
    })(),
    (async () => {
      try {
        const r = await fetch(
          `${AUDIUS_DISCOVERY}/v1/tracks/search?query=${encodeURIComponent(q)}&limit=6&app_name=BY_MONTA`,
          { signal },
        );
        if (!r.ok) return;
        const data = (await r.json()) as { data?: unknown };
        add(mapClientAudiusRows(data.data));
      } catch {
        /* ignore */
      }
    })(),
  ]);

  if (results.length > 0) {
    return { results: results.slice(0, 24), source: "mixed" };
  }

  const local = searchCatalog(q);
  return {
    results: local,
    source: "local",
    warning: local.length
      ? "Mostrando coincidencias del catálogo local."
      : "No se encontraron resultados para esa búsqueda.",
  };
}

export async function searchTracksApi(q: string, signal?: AbortSignal): Promise<SearchResponse> {
  try {
    const response = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal });
    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok) {
      if (contentType.includes("json")) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        if (response.status === 400 && body.error) {
          throw new Error(body.error);
        }
      }
      return await clientDirectSearchFallback(q, signal);
    }
    if (!contentType.includes("json")) {
      return await clientDirectSearchFallback(q, signal);
    }
    return (await response.json()) as SearchResponse;
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof Error && error.message.includes("caracteres")) throw error;
    return await clientDirectSearchFallback(q, signal);
  }
}

export async function fetchAudiusTrending(signal?: AbortSignal): Promise<Track[]> {
  try {
    const response = await fetch("/api/audius/trending", { signal });
    const contentType = response.headers.get("content-type") ?? "";
    if (response.ok && contentType.includes("json")) {
      const data = (await response.json()) as { tracks?: Track[] };
      if (Array.isArray(data.tracks) && data.tracks.length > 0) return data.tracks;
    }
  } catch {
    if (signal?.aborted) return [];
  }

  try {
    const direct = await fetch(`${AUDIUS_DISCOVERY}/v1/tracks/trending?limit=16&app_name=BY_MONTA`, { signal });
    if (!direct.ok) return [];
    const data = (await direct.json()) as { data?: unknown };
    return mapClientAudiusRows(data.data);
  } catch {
    return [];
  }
}

export type SpotifyImportProgress = {
  done: number;
  total: number;
  name?: string;
};

type SpotifyStreamEvent =
  | { type: "meta"; name: string; total: number }
  | { type: "progress"; done: number; total: number; name?: string }
  | { type: "done"; name: string; tracks: Track[]; requested: number }
  | { type: "error"; error: string };

export async function importSpotifyPlaylistApi(
  url: string,
  onProgress?: (progress: SpotifyImportProgress) => void,
): Promise<{ name: string; tracks: Track[]; requested: number }> {
  const response = await fetch(`/api/spotify?url=${encodeURIComponent(url)}&stream=1`);

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const body = (await response.json().catch(() => ({}))) as {
      name?: string;
      tracks?: Track[];
      requested?: number;
      error?: string;
    };
    if (!response.ok || !body.name || !Array.isArray(body.tracks)) {
      throw new Error(body.error ?? "No se pudo importar esa playlist.");
    }
    return {
      name: body.name,
      tracks: body.tracks,
      requested: body.requested ?? body.tracks.length,
    };
  }

  if (contentType.includes("text/html")) {
    throw new Error(
      "El servidor /api/spotify no está activo en este hosting estático. Despliega con Cloudflare Pages Functions o Node.",
    );
  }

  if (!response.ok || !response.body) {
    throw new Error("No se pudo importar esa playlist.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult: { name: string; tracks: Track[]; requested: number } | null = null;

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const event = JSON.parse(trimmed) as SpotifyStreamEvent;
    if (event.type === "meta") {
      onProgress?.({ done: 0, total: event.total, name: event.name });
    } else if (event.type === "progress") {
      onProgress?.({ done: event.done, total: event.total, name: event.name });
    } else if (event.type === "error") {
      throw new Error(event.error);
    } else if (event.type === "done") {
      finalResult = {
        name: event.name,
        tracks: event.tracks,
        requested: event.requested ?? event.tracks.length,
      };
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      processLine(line);
      newlineIndex = buffer.indexOf("\n");
    }
  }
  if (buffer.trim()) {
    processLine(buffer);
  }

  if (!finalResult) {
    throw new Error("No se recibió el resultado de la playlist.");
  }
  return finalResult;
}
