import { buildApiUrl, resolveApiBase } from "./api-url";
import { searchCatalog, TRACKS } from "./catalog";
import type { SearchResponse, Track } from "./types";

const CORS_PIPED = ["https://api.piped.private.coffee"];

function getRuntimeApiBase(): string {
  const envBase = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE;
  const protocol = typeof window !== "undefined" ? window.location?.protocol : undefined;
  const cap =
    typeof window !== "undefined"
      ? (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
      : undefined;
  return resolveApiBase({
    envBase,
    protocol,
    hasCapacitorNative: Boolean(cap?.isNativePlatform?.()),
  });
}

export function apiUrl(pathOrUrl: string): string {
  return buildApiUrl(pathOrUrl, getRuntimeApiBase());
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

  if (results.length > 0) {
    return { results: results.slice(0, 24), source: "piped" };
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
    const response = await fetch(apiUrl(`/api/search?q=${encodeURIComponent(q)}`), { signal });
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

export async function fetchDiscoverTracks(signal?: AbortSignal): Promise<Track[]> {
  try {
    const response = await fetch(apiUrl("/api/discover"), { signal });
    const contentType = response.headers.get("content-type") ?? "";
    if (response.ok && contentType.includes("json")) {
      const data = (await response.json()) as { tracks?: Track[] };
      if (Array.isArray(data.tracks) && data.tracks.length > 0) return data.tracks;
    }
  } catch {
    if (signal?.aborted) return [];
  }
  return TRACKS.slice(0, 18);
}

export type ResolvedStreamKind = "mp4" | "mp3" | "hls" | "stream";

export type ResolvedStreamInfo = {
  url: string;
  kind: ResolvedStreamKind;
  source?: string;
};

export async function resolveNativeStreamApi(
  track: Track,
  signal?: AbortSignal,
): Promise<ResolvedStreamInfo | null> {
  try {
    const params = new URLSearchParams({
      id: track.id,
      title: track.title,
      artist: track.artist,
      duration: String(Math.max(0, Math.round(track.duration || 0))),
    });
    const res = await fetch(apiUrl(`/api/stream/resolve?${params.toString()}`), { signal });
    const ct = res.headers.get("content-type") ?? "";
    if (!res.ok || !ct.includes("json")) return null;
    const body = (await res.json()) as { url?: string | null; kind?: ResolvedStreamKind | null; source?: string };
    if (!body?.url || !body?.kind) return null;
    return { url: apiUrl(body.url), kind: body.kind, source: body.source };
  } catch {
    return null;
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
  const extractRes = await fetch(apiUrl(`/api/spotify?url=${encodeURIComponent(url)}&mode=extract`));
  const extractType = extractRes.headers.get("content-type") ?? "";

  if (extractType.includes("text/html")) {
    throw new Error(
      "La API /api/spotify no está desplegada en este entorno estático. Sube también wrangler.jsonc y server/worker.ts en Cloudflare Workers.",
    );
  }

  if (extractRes.ok && extractType.includes("application/json")) {
    const extracted = (await extractRes.json().catch(() => ({}))) as {
      name?: string;
      items?: Array<{ title: string; artist: string }>;
      total?: number;
      error?: string;
    };

    if (extracted.name && Array.isArray(extracted.items)) {
      const items = extracted.items;
      const total = items.length;
      if (total === 0) {
        throw new Error("Esa lista de Spotify no tiene canciones visibles.");
      }

      onProgress?.({ done: 0, total, name: extracted.name });

      const BATCH_SIZE = 12;
      const collected: Track[] = [];
      const seen = new Set<string>();
      let done = 0;

      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        const batch = items.slice(i, i + BATCH_SIZE);
        const batchRes = await fetch(apiUrl("/api/spotify"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: batch }),
        });

        if (batchRes.ok && (batchRes.headers.get("content-type") ?? "").includes("json")) {
          const batchBody = (await batchRes.json().catch(() => ({}))) as { tracks?: Track[] };
          for (const track of batchBody.tracks ?? []) {
            if (track?.id && !seen.has(track.id)) {
              seen.add(track.id);
              collected.push(track);
            }
          }
        } else {
          // Fallback directo desde el cliente si una petición concreta fallase
          for (const item of batch) {
            const fallback = await clientDirectSearchFallback(`${item.title} ${item.artist}`);
            const hit = fallback.results[0];
            if (hit && !seen.has(hit.id)) {
              seen.add(hit.id);
              collected.push(hit);
            }
          }
        }

        done = Math.min(total, i + batch.length);
        onProgress?.({ done, total, name: extracted.name });
      }

      if (!collected.length) {
        throw new Error("No encontré esas canciones para reproducirlas aquí.");
      }

      return {
        name: extracted.name,
        tracks: collected,
        requested: total,
      };
    }
  } else if (!extractRes.ok && extractType.includes("application/json")) {
    const body = (await extractRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? "No se pudo importar esa playlist.");
  }

  // Fallback al endpoint en streaming (Node / Pages)
  const response = await fetch(apiUrl(`/api/spotify?url=${encodeURIComponent(url)}&stream=1`));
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
      "La API /api/spotify no está desplegada en este entorno estático. Sube también wrangler.jsonc y server/worker.ts en Cloudflare Workers.",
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
