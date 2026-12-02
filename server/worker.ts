import { searchCatalog } from "../src/lib/catalog.ts";
import { parseSpotifyUrl, type SpotifyTrackInput } from "./music-parsers.ts";
import {
  extractAllSpotifyTracks,
  fetchDiscoverTracks,
  mapSpotifyTracks,
  runSearch,
} from "./music-service.ts";
import {
  proxyYouTubeAudioResponse,
  resolveBestNativeStream,
  resolveSoundCloudStreamById,
} from "./stream-service.ts";

interface WorkerEnv {
  ASSETS?: {
    fetch: (request: Request) => Promise<Response>;
  };
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Range",
  "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges, Content-Type",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, val] of Object.entries(CORS_HEADERS)) {
    headers.set(key, val);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
    },
  });
}

async function handleApiRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/api/health" && request.method === "GET") {
    return jsonResponse({ ok: true });
  }

  if ((path === "/api/discover" || path === "/api/audius/trending") && request.method === "GET") {
    const tracks = await fetchDiscoverTracks();
    return jsonResponse({ tracks });
  }

  if (path === "/api/stream/resolve" && request.method === "GET") {
    const id = (url.searchParams.get("id") ?? "").trim().slice(0, 80);
    const title = (url.searchParams.get("title") ?? "").trim().slice(0, 180);
    const artist = (url.searchParams.get("artist") ?? "").trim().slice(0, 180);
    const rawDur = Number(url.searchParams.get("duration") ?? 0);
    const duration = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : undefined;
    if (!id && !title) {
      return jsonResponse({ url: null, kind: null, source: "none" }, 400);
    }
    try {
      const resolved = await resolveBestNativeStream({ id, title, artist, duration });
      return jsonResponse(resolved);
    } catch {
      return jsonResponse({ url: null, kind: null, source: "none" });
    }
  }

  if (path === "/api/stream" && request.method === "GET") {
    const sc = (url.searchParams.get("sc") ?? "").trim().slice(0, 32);
    if (sc) {
      try {
        const resolved = await resolveSoundCloudStreamById(sc);
        if (!resolved) return jsonResponse({ error: "Audio no disponible." }, 404);
        return Response.redirect(resolved.url, 302);
      } catch {
        return jsonResponse({ error: "No se pudo abrir la pista." }, 502);
      }
    }
    const yt = (url.searchParams.get("yt") ?? "").trim().slice(0, 24);
    if (!yt) {
      return jsonResponse({ error: "Parámetro de pista requerido." }, 400);
    }
    try {
      return withCors(await proxyYouTubeAudioResponse(yt, request.headers.get("range")));
    } catch {
      return jsonResponse({ error: "Error de transmisión." }, 502);
    }
  }

  if (path === "/api/search" && request.method === "GET") {
    const rawQ = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
    if (rawQ.length < 2) {
      return jsonResponse({ error: "Escribe al menos 2 caracteres." }, 400);
    }
    try {
      const response = await runSearch(rawQ);
      return jsonResponse(response);
    } catch {
      const local = searchCatalog(rawQ);
      return jsonResponse({
        results: local,
        source: "local",
        warning: "Mostrando coincidencias del catálogo local.",
      });
    }
  }

  if (path === "/api/spotify" && request.method === "POST") {
    try {
      const payload = (await request.json().catch(() => ({}))) as { items?: unknown };
      const rawItems = Array.isArray(payload.items) ? payload.items : [];
      const items: SpotifyTrackInput[] = rawItems
        .slice(0, 25)
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => {
          const rawDur = typeof item.durationSec === "number" ? item.durationSec : Number(item.durationSec);
          const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : undefined;
          return {
            title: typeof item.title === "string" ? item.title.trim().slice(0, 180) : "",
            artist: typeof item.artist === "string" ? item.artist.trim().slice(0, 180) : "",
            ...(durationSec ? { durationSec } : {}),
          };
        })
        .filter((item) => item.title.length > 0);
      const tracks = await mapSpotifyTracks(items);
      return jsonResponse({ tracks });
    } catch (error) {
      return jsonResponse(
        { error: error instanceof Error ? error.message : "No se pudieron resolver las canciones." },
        400,
      );
    }
  }

  if (path === "/api/spotify" && request.method === "GET") {
    const rawUrl = (url.searchParams.get("url") ?? "").trim().slice(0, 400);
    const mode = url.searchParams.get("mode");
    const streamMode = url.searchParams.get("stream") === "1";

    if (!parseSpotifyUrl(rawUrl)) {
      return jsonResponse({ error: "Pega un enlace válido de playlist, álbum o canción de Spotify." }, 400);
    }

    if (mode === "extract") {
      try {
        const extracted = await extractAllSpotifyTracks(rawUrl);
        return jsonResponse({
          name: extracted.name,
          items: extracted.items,
          total: extracted.items.length,
        });
      } catch (error) {
        return jsonResponse(
          { error: error instanceof Error ? error.message : "No se pudo leer esa playlist." },
          400,
        );
      }
    }

    if (streamMode) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const emit = (event: unknown) => {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          };
          try {
            const extracted = await extractAllSpotifyTracks(rawUrl);
            emit({ type: "meta", name: extracted.name, total: extracted.items.length });
            const tracks = await mapSpotifyTracks(extracted.items, (done, total) => {
              emit({ type: "progress", done, total, name: extracted.name });
            });
            if (!tracks.length) {
              emit({ type: "error", error: "No encontré esas canciones para reproducirlas aquí." });
            } else {
              emit({ type: "done", name: extracted.name, tracks, requested: extracted.items.length });
            }
          } catch (error) {
            emit({
              type: "error",
              error: error instanceof Error ? error.message : "No se pudo importar esa playlist.",
            });
          } finally {
            controller.close();
          }
        },
      });
      return new Response(stream, {
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-cache",
          ...CORS_HEADERS,
        },
      });
    }

    try {
      const extracted = await extractAllSpotifyTracks(rawUrl);
      const tracks = await mapSpotifyTracks(extracted.items);
      if (!tracks.length) {
        return jsonResponse({ error: "No encontré esas canciones para reproducirlas aquí." }, 404);
      }
      return jsonResponse({ name: extracted.name, tracks, requested: extracted.items.length });
    } catch (error) {
      return jsonResponse(
        { error: error instanceof Error ? error.message : "No se pudo importar esa playlist." },
        400,
      );
    }
  }

  return jsonResponse({ error: "Ruta de API no encontrada." }, 404);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return handleApiRequest(request);
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not found", { status: 404 });
  },
};
