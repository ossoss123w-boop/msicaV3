import { searchCatalog } from "../src/lib/catalog.ts";
import { resolveRequestPreferSource } from "../src/lib/playback-logic.ts";
import { parseSpotifyUrl, type SpotifyTrackInput } from "./music-parsers.ts";
import {
  createJamRoom,
  extractAllSpotifyTracks,
  extractTransferSource,
  fetchDiscoverTracks,
  fetchExploreCatalog,
  fetchSponsorBlockSegments,
  fetchSyncedLyrics,
  getJamRoom,
  joinJamRoom,
  mapSpotifyTracks,
  matchTransferBatchDetailed,
  resolveOfficialMusicVideo,
  runSearch,
  searchCandidatesForItem,
  syncJamRoom,
} from "./music-service.ts";
import {
  SECURITY_RESPONSE_HEADERS,
  SlidingWindowRateLimiter,
  buildRobotsTxt,
  buildSitemapXml,
  extractClientIp,
  isHoneypotTripped,
  shouldRedirectToHttps,
} from "./security.ts";
import {
  proxyJioSaavnAudioResponse,
  proxyTidalAudioResponse,
  proxyYouTubeAudioResponse,
  proxyYouTubeVideoResponse,
  resolveBestNativeStream,
  resolveSoundCloudStreamById,
} from "./stream-service.ts";

const searchLimiter = new SlidingWindowRateLimiter(90, 60_000);
const importLimiter = new SlidingWindowRateLimiter(30, 60_000);
const jamMutationLimiter = new SlidingWindowRateLimiter(45, 60_000);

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

function withSecurityHeaders(response: Response, isHttps: boolean): Response {
  const headers = new Headers(response.headers);
  for (const [key, val] of Object.entries(SECURITY_RESPONSE_HEADERS)) {
    headers.set(key, val);
  }
  if (isHttps) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
      ...(extraHeaders ?? {}),
    },
  });
}

async function handleApiRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const ip = extractClientIp((name) => request.headers.get(name), "anonymous");

  let limitDecision = { allowed: true, remaining: 1, retryAfterSec: 0 };
  if (path === "/api/search" || path === "/api/transfer/candidates") {
    limitDecision = searchLimiter.check(`search:${ip}`);
  } else if (path === "/api/spotify" || path.startsWith("/api/transfer/")) {
    limitDecision = importLimiter.check(`import:${ip}`);
  } else if (path === "/api/jam/create" || (request.method === "POST" && path.startsWith("/api/jam/"))) {
    limitDecision = jamMutationLimiter.check(`jam:${ip}`);
  }

  if (!limitDecision.allowed) {
    return jsonResponse(
      { error: `Demasiadas solicitudes seguidas. Espera ${limitDecision.retryAfterSec}s e inténtalo de nuevo.` },
      429,
      { "Retry-After": String(limitDecision.retryAfterSec) },
    );
  }

  if (request.method === "POST") {
    const cloned = request.clone();
    const rawBody = await cloned.json().catch(() => null);
    if (isHoneypotTripped(rawBody)) {
      return jsonResponse({ error: "Solicitud rechazada por protección antispam." }, 400);
    }
  }

  if (path === "/api/health" && request.method === "GET") {
    return jsonResponse({ ok: true });
  }

  if ((path === "/api/discover" || path === "/api/audius/trending") && request.method === "GET") {
    const prefer = resolveRequestPreferSource(url.searchParams.get("prefer"), request.headers.get("user-agent"));
    const tracks = await fetchDiscoverTracks(prefer);
    return jsonResponse({ tracks });
  }

  if (path === "/api/stream/resolve" && request.method === "GET") {
    const id = (url.searchParams.get("id") ?? "").trim().slice(0, 80);
    const title = (url.searchParams.get("title") ?? "").trim().slice(0, 180);
    const artist = (url.searchParams.get("artist") ?? "").trim().slice(0, 180);
    const rawDur = Number(url.searchParams.get("duration") ?? 0);
    const duration = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : undefined;
    const prefer = resolveRequestPreferSource(url.searchParams.get("prefer"), request.headers.get("user-agent"));
    if (!id && !title) {
      return jsonResponse({ url: null, kind: null, source: "none" }, 400);
    }
    try {
      const resolved = await resolveBestNativeStream({ id, title, artist, duration, prefer });
      return jsonResponse(resolved);
    } catch {
      return jsonResponse({ url: null, kind: null, source: "none" });
    }
  }

  if (path === "/api/video/resolve" && request.method === "GET") {
    const id = (url.searchParams.get("id") ?? "").trim().slice(0, 80);
    const title = (url.searchParams.get("title") ?? "").trim().slice(0, 180);
    const artist = (url.searchParams.get("artist") ?? "").trim().slice(0, 180);
    const rawDur = Number(url.searchParams.get("duration") ?? 0);
    const duration = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : undefined;
    if (!title && !id) {
      return jsonResponse({ videoId: null, streamUrl: null }, 400);
    }
    try {
      const resolved = await resolveOfficialMusicVideo({ title, artist, duration, trackId: id });
      return jsonResponse(resolved);
    } catch {
      return jsonResponse({ videoId: null, streamUrl: null });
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
    const tidal = (url.searchParams.get("tidal") ?? "").trim().slice(0, 24);
    if (tidal) {
      try {
        return withCors(await proxyTidalAudioResponse(tidal, request.headers.get("range")));
      } catch {
        return jsonResponse({ error: "Error de transmisión Tidal." }, 502);
      }
    }
    const saavn = (url.searchParams.get("saavn") ?? "").trim().slice(0, 32);
    if (saavn) {
      try {
        return withCors(await proxyJioSaavnAudioResponse(saavn, request.headers.get("range")));
      } catch {
        return jsonResponse({ error: "Error de transmisión JioSaavn." }, 502);
      }
    }
    const ytv = (url.searchParams.get("ytv") ?? "").trim().slice(0, 24);
    if (ytv) {
      try {
        return withCors(await proxyYouTubeVideoResponse(ytv, request.headers.get("range")));
      } catch {
        return jsonResponse({ error: "Error de vídeo." }, 502);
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
    const prefer = resolveRequestPreferSource(url.searchParams.get("prefer"), request.headers.get("user-agent"));
    if (rawQ.length < 2) {
      return jsonResponse({ error: "Escribe al menos 2 caracteres." }, 400);
    }
    try {
      const response = await runSearch(rawQ, prefer);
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
      const payload = (await request.json().catch(() => ({}))) as { items?: unknown; prefer?: unknown };
      const prefer = resolveRequestPreferSource(
        typeof payload.prefer === "string" ? payload.prefer : url.searchParams.get("prefer"),
        request.headers.get("user-agent"),
      );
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
      const tracks = await mapSpotifyTracks(items, undefined, prefer);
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
    const prefer = resolveRequestPreferSource(url.searchParams.get("prefer"), request.headers.get("user-agent"));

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
            const tracks = await mapSpotifyTracks(
              extracted.items,
              (done, total) => {
                emit({ type: "progress", done, total, name: extracted.name });
              },
              prefer,
            );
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
      const tracks = await mapSpotifyTracks(extracted.items, undefined, prefer);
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

  if (path === "/api/transfer/extract" && (request.method === "GET" || request.method === "POST")) {
    try {
      const body =
        request.method === "POST"
          ? ((await request.json().catch(() => ({}))) as { input?: unknown; url?: unknown; fileName?: unknown })
          : {};
      const rawInput =
        typeof body.input === "string"
          ? body.input
          : typeof body.url === "string"
            ? body.url
            : (url.searchParams.get("url") ?? "");
      const fileName = typeof body.fileName === "string" ? body.fileName.trim().slice(0, 80) : undefined;
      if (!rawInput.trim()) {
        return jsonResponse({ error: "Pega un enlace de playlist o lista de canciones." }, 400);
      }
      const extracted = await extractTransferSource(rawInput, fileName);
      return jsonResponse({
        platform: extracted.platform,
        name: extracted.name,
        items: extracted.items,
        total: extracted.items.length,
      });
    } catch (error) {
      return jsonResponse({ error: error instanceof Error ? error.message : "No se pudo leer esa lista." }, 400);
    }
  }

  if (path === "/api/transfer/match" && request.method === "POST") {
    try {
      const body = (await request.json().catch(() => ({}))) as { items?: unknown; offset?: unknown; prefer?: unknown };
      const prefer = resolveRequestPreferSource(
        typeof body.prefer === "string" ? body.prefer : url.searchParams.get("prefer"),
        request.headers.get("user-agent"),
      );
      const rawItems = Array.isArray(body.items) ? body.items : [];
      const offset = typeof body.offset === "number" && Number.isFinite(body.offset) ? Math.max(0, Math.round(body.offset)) : 0;
      const items: SpotifyTrackInput[] = rawItems
        .slice(0, 15)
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
      const rows = await matchTransferBatchDetailed(items, offset, prefer);
      return jsonResponse({ rows });
    } catch (error) {
      return jsonResponse({ error: error instanceof Error ? error.message : "No se pudieron comparar las canciones." }, 400);
    }
  }

  if (path === "/api/transfer/candidates" && request.method === "GET") {
    const title = (url.searchParams.get("title") ?? "").trim().slice(0, 180);
    const artist = (url.searchParams.get("artist") ?? "").trim().slice(0, 180);
    const rawDur = Number(url.searchParams.get("duration") ?? 0);
    const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : undefined;
    const prefer = resolveRequestPreferSource(url.searchParams.get("prefer"), request.headers.get("user-agent"));
    if (!title) return jsonResponse({ candidates: [] });
    try {
      const result = await searchCandidatesForItem({ title, artist, ...(durationSec ? { durationSec } : {}) }, prefer);
      return jsonResponse(result);
    } catch {
      return jsonResponse({ match: null, candidates: [], strict: false, confidence: 0 });
    }
  }

  if (path === "/api/lyrics" && request.method === "GET") {
    const title = (url.searchParams.get("title") ?? "").trim().slice(0, 180);
    const artist = (url.searchParams.get("artist") ?? "").trim().slice(0, 180);
    const rawDur = Number(url.searchParams.get("duration") ?? 0);
    const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : undefined;
    const sourcesOrder = (url.searchParams.get("sources") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8);
    const disabledSources = (url.searchParams.get("disabled") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8);
    if (!title) return jsonResponse({ source: "none", synced: [], plain: null, title: "", artist: "" });
    const payload = await fetchSyncedLyrics(title, artist, durationSec, {
      ...(sourcesOrder.length > 0 ? { sourcesOrder } : {}),
      ...(disabledSources.length > 0 ? { disabledSources } : {}),
    });
    return jsonResponse(payload);
  }

  if (path === "/api/explore" && request.method === "GET") {
    const data = await fetchExploreCatalog();
    return jsonResponse(data);
  }

  if (path === "/api/segments" && request.method === "GET") {
    const v = (url.searchParams.get("v") ?? "").trim().slice(0, 24);
    const segments = await fetchSponsorBlockSegments(v);
    return jsonResponse({ segments });
  }

  if (path === "/api/jam/create" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const room = createJamRoom({
      hostName: typeof body.hostName === "string" ? body.hostName : undefined,
      queueOrder: body.queueOrder === "round_robin" ? "round_robin" : "fifo",
      allowGuestAdd: body.allowGuestAdd !== false,
      allowGuestControl: body.allowGuestControl === true,
      currentTrack: (body.currentTrack as never) ?? null,
      queue: Array.isArray(body.queue) ? (body.queue as never) : [],
      playing: Boolean(body.playing),
      positionSec: typeof body.positionSec === "number" ? body.positionSec : 0,
    });
    return jsonResponse({ room });
  }

  const jamJoinMatch = path.match(/^\/api\/jam\/([A-Za-z0-9]{4,10})\/join$/);
  if (jamJoinMatch?.[1] && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const room = joinJamRoom(jamJoinMatch[1], typeof body.name === "string" ? body.name : "Invitado");
    return room ? jsonResponse({ room }) : jsonResponse({ error: "Sala Jam no encontrada." }, 404);
  }

  const jamSyncMatch = path.match(/^\/api\/jam\/([A-Za-z0-9]{4,10})\/sync$/);
  if (jamSyncMatch?.[1] && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const room = syncJamRoom(jamSyncMatch[1], body as never);
    return room ? jsonResponse({ room }) : jsonResponse({ error: "Sala Jam no encontrada." }, 404);
  }

  const jamGetMatch = path.match(/^\/api\/jam\/([A-Za-z0-9]{4,10})$/);
  if (jamGetMatch?.[1] && request.method === "GET") {
    const room = getJamRoom(jamGetMatch[1]);
    return room ? jsonResponse({ room }) : jsonResponse({ error: "Sala Jam no encontrada." }, 404);
  }

  return jsonResponse({ error: "Ruta de API no encontrada." }, 404);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const redirectTarget = shouldRedirectToHttps(request.url, {
      forwardedProto: request.headers.get("x-forwarded-proto"),
      host: request.headers.get("host"),
    });
    if (redirectTarget) {
      return Response.redirect(redirectTarget, 301);
    }

    const url = new URL(request.url);
    const isHttps = url.protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";

    if (url.pathname === "/robots.txt" && request.method === "GET") {
      return withSecurityHeaders(
        new Response(buildRobotsTxt(url.origin), {
          status: 200,
          headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
        }),
        isHttps,
      );
    }

    if (url.pathname === "/sitemap.xml" && request.method === "GET") {
      return withSecurityHeaders(
        new Response(buildSitemapXml(url.origin), {
          status: 200,
          headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
        }),
        isHttps,
      );
    }

    if (url.pathname.startsWith("/api/")) {
      return withSecurityHeaders(await handleApiRequest(request), isHttps);
    }
    if (env.ASSETS) {
      return withSecurityHeaders(await env.ASSETS.fetch(request), isHttps);
    }
    return withSecurityHeaders(new Response("Not found", { status: 404 }), isHttps);
  },
};
