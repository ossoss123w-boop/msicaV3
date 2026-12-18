import express from "express";
import { Readable } from "node:stream";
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
  SlidingWindowRateLimiter,
  extractClientIp,
  isHoneypotTripped,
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

export function createApiRouter() {
  const router = express.Router();
  router.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Range");
    res.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges, Content-Type");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });
  router.use(express.json({ limit: "256kb" }));

  router.use((req, res, next) => {
    if (req.method === "POST" && isHoneypotTripped(req.body)) {
      res.status(400).json({ error: "Solicitud rechazada por protección antispam." });
      return;
    }
    const ip = extractClientIp((name) => req.header(name), req.ip || "anonymous");
    let decision = { allowed: true, remaining: 1, retryAfterSec: 0 };
    if (req.path === "/search" || req.path === "/transfer/candidates") {
      decision = searchLimiter.check(`search:${ip}`);
    } else if (req.path === "/spotify" || req.path.startsWith("/transfer/")) {
      decision = importLimiter.check(`import:${ip}`);
    } else if (req.path === "/jam/create" || (req.method === "POST" && req.path.startsWith("/jam/"))) {
      decision = jamMutationLimiter.check(`jam:${ip}`);
    }
    if (!decision.allowed) {
      res.setHeader("Retry-After", String(decision.retryAfterSec));
      res.status(429).json({
        error: `Demasiadas solicitudes seguidas. Espera ${decision.retryAfterSec}s e inténtalo de nuevo.`,
      });
      return;
    }
    next();
  });

  router.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  router.get("/discover", async (req, res) => {
    const prefer = resolveRequestPreferSource(
      typeof req.query.prefer === "string" ? req.query.prefer : null,
      req.header("user-agent"),
    );
    const tracks = await fetchDiscoverTracks(prefer);
    res.json({ tracks });
  });

  router.get("/audius/trending", async (req, res) => {
    const prefer = resolveRequestPreferSource(
      typeof req.query.prefer === "string" ? req.query.prefer : null,
      req.header("user-agent"),
    );
    const tracks = await fetchDiscoverTracks(prefer);
    res.json({ tracks });
  });

  router.get("/stream/resolve", async (req, res) => {
    const id = typeof req.query.id === "string" ? req.query.id.trim().slice(0, 80) : "";
    const title = typeof req.query.title === "string" ? req.query.title.trim().slice(0, 180) : "";
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim().slice(0, 180) : "";
    const rawDur = typeof req.query.duration === "string" ? Number(req.query.duration) : 0;
    const duration = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : undefined;
    const prefer = resolveRequestPreferSource(
      typeof req.query.prefer === "string" ? req.query.prefer : null,
      req.header("user-agent"),
    );
    if (!id && !title) {
      res.status(400).json({ url: null, kind: null, source: "none" });
      return;
    }
    try {
      const resolved = await resolveBestNativeStream({ id, title, artist, duration, prefer });
      res.setHeader("Cache-Control", "no-store");
      res.json(resolved);
    } catch {
      res.json({ url: null, kind: null, source: "none" });
    }
  });

  router.get("/video/resolve", async (req, res) => {
    const id = typeof req.query.id === "string" ? req.query.id.trim().slice(0, 80) : "";
    const title = typeof req.query.title === "string" ? req.query.title.trim().slice(0, 180) : "";
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim().slice(0, 180) : "";
    const isVideo = req.query.isVideo === "1";
    const rawDur = typeof req.query.duration === "string" ? Number(req.query.duration) : 0;
    const duration = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : undefined;
    if (!title && !id) {
      res.status(400).json({ videoId: null, streamUrl: null });
      return;
    }
    try {
      const resolved = await resolveOfficialMusicVideo({ title, artist, duration, trackId: id, isVideo });
      res.setHeader("Cache-Control", "no-store");
      res.json(resolved);
    } catch {
      res.json({ videoId: null, streamUrl: null });
    }
  });

  router.get("/stream", async (req, res) => {
    const sc = typeof req.query.sc === "string" ? req.query.sc.trim().slice(0, 32) : "";
    if (sc) {
      try {
        const resolved = await resolveSoundCloudStreamById(sc);
        if (!resolved) {
          res.status(404).json({ error: "Audio no disponible." });
          return;
        }
        res.redirect(302, resolved.url);
      } catch {
        res.status(502).json({ error: "No se pudo abrir la pista." });
      }
      return;
    }

    const tidal = typeof req.query.tidal === "string" ? req.query.tidal.trim().slice(0, 24) : "";
    if (tidal) {
      try {
        const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : null;
        const webRes = await proxyTidalAudioResponse(tidal, rangeHeader);
        res.status(webRes.status);
        webRes.headers.forEach((value, key) => res.setHeader(key, value));
        if (!webRes.body) {
          res.end();
          return;
        }
        const nodeStream = Readable.fromWeb(webRes.body as unknown as import("node:stream/web").ReadableStream);
        req.on("close", () => nodeStream.destroy());
        nodeStream.on("error", () => {
          if (!res.headersSent) res.status(502).end();
          else res.end();
        });
        nodeStream.pipe(res);
      } catch {
        if (!res.headersSent) res.status(502).json({ error: "Error de transmisión Tidal." });
        else res.end();
      }
      return;
    }

    const saavn = typeof req.query.saavn === "string" ? req.query.saavn.trim().slice(0, 32) : "";
    if (saavn) {
      try {
        const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : null;
        const webRes = await proxyJioSaavnAudioResponse(saavn, rangeHeader);
        res.status(webRes.status);
        webRes.headers.forEach((value, key) => res.setHeader(key, value));
        if (!webRes.body) {
          res.end();
          return;
        }
        const nodeStream = Readable.fromWeb(webRes.body as unknown as import("node:stream/web").ReadableStream);
        req.on("close", () => nodeStream.destroy());
        nodeStream.on("error", () => {
          if (!res.headersSent) res.status(502).end();
          else res.end();
        });
        nodeStream.pipe(res);
      } catch {
        if (!res.headersSent) res.status(502).json({ error: "Error de transmisión JioSaavn." });
        else res.end();
      }
      return;
    }

    const ytv = typeof req.query.ytv === "string" ? req.query.ytv.trim().slice(0, 24) : "";
    if (ytv) {
      try {
        const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : null;
        const webRes = await proxyYouTubeVideoResponse(ytv, rangeHeader);
        res.status(webRes.status);
        webRes.headers.forEach((value, key) => {
          res.setHeader(key, value);
        });
        if (!webRes.body) {
          res.end();
          return;
        }
        const nodeStream = Readable.fromWeb(webRes.body as unknown as import("node:stream/web").ReadableStream);
        req.on("close", () => nodeStream.destroy());
        nodeStream.on("error", () => {
          if (!res.headersSent) res.status(502).end();
          else res.end();
        });
        nodeStream.pipe(res);
      } catch {
        if (!res.headersSent) res.status(502).json({ error: "Error de vídeo." });
        else res.end();
      }
      return;
    }

    const yt = typeof req.query.yt === "string" ? req.query.yt.trim().slice(0, 24) : "";
    if (!yt) {
      res.status(400).json({ error: "Parámetro de pista requerido." });
      return;
    }
    try {
      const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : null;
      const webRes = await proxyYouTubeAudioResponse(yt, rangeHeader);
      res.status(webRes.status);
      webRes.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });
      if (!webRes.body) {
        res.end();
        return;
      }
      const nodeStream = Readable.fromWeb(webRes.body as unknown as import("node:stream/web").ReadableStream);
      req.on("close", () => nodeStream.destroy());
      nodeStream.on("error", () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) res.status(502).json({ error: "Error de transmisión." });
      else res.end();
    }
  });

  router.get("/search", async (req, res) => {
    const rawQ = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
    const prefer = resolveRequestPreferSource(
      typeof req.query.prefer === "string" ? req.query.prefer : null,
      req.header("user-agent"),
    );
    if (rawQ.length < 2) {
      res.status(400).json({ error: "Escribe al menos 2 caracteres." });
      return;
    }
    try {
      const response = await runSearch(rawQ, prefer);
      res.json(response);
    } catch {
      const local = searchCatalog(rawQ);
      res.json({
        results: local,
        source: "local",
        warning: "Mostrando coincidencias del catálogo local.",
      });
    }
  });

  router.post("/spotify", async (req, res) => {
    try {
      const payload = (req.body && typeof req.body === "object" ? req.body : {}) as { items?: unknown; prefer?: unknown };
      const prefer = resolveRequestPreferSource(
        typeof payload.prefer === "string" ? payload.prefer : typeof req.query.prefer === "string" ? req.query.prefer : null,
        req.header("user-agent"),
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
      res.json({ tracks });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : "No se pudieron resolver las canciones.",
      });
    }
  });

  router.get("/spotify", async (req, res) => {
    const rawUrl = typeof req.query.url === "string" ? req.query.url.trim().slice(0, 400) : "";
    const mode = typeof req.query.mode === "string" ? req.query.mode : "";
    const streamMode = req.query.stream === "1";
    const prefer = resolveRequestPreferSource(
      typeof req.query.prefer === "string" ? req.query.prefer : null,
      req.header("user-agent"),
    );

    if (!parseSpotifyUrl(rawUrl)) {
      res.status(400).json({ error: "Pega un enlace válido de playlist, álbum o canción de Spotify." });
      return;
    }

    if (mode === "extract") {
      try {
        const extracted = await extractAllSpotifyTracks(rawUrl);
        res.json({
          name: extracted.name,
          items: extracted.items,
          total: extracted.items.length,
        });
      } catch (error) {
        res.status(400).json({
          error: error instanceof Error ? error.message : "No se pudo leer esa playlist.",
        });
      }
      return;
    }

    if (streamMode) {
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      const emit = (event: unknown) => {
        if (!res.writableEnded) res.write(`${JSON.stringify(event)}\n`);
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
        res.end();
      }
      return;
    }

    try {
      const extracted = await extractAllSpotifyTracks(rawUrl);
      const tracks = await mapSpotifyTracks(extracted.items, undefined, prefer);
      if (!tracks.length) {
        res.status(404).json({ error: "No encontré esas canciones para reproducirlas aquí." });
        return;
      }
      res.json({ name: extracted.name, tracks, requested: extracted.items.length });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : "No se pudo importar esa playlist.",
      });
    }
  });

  router.all("/transfer/extract", async (req, res) => {
    try {
      const body = (req.body && typeof req.body === "object" ? req.body : {}) as {
        input?: unknown;
        url?: unknown;
        fileName?: unknown;
      };
      const rawInput =
        typeof body.input === "string"
          ? body.input
          : typeof body.url === "string"
            ? body.url
            : typeof req.query.url === "string"
              ? req.query.url
              : "";
      const fileName = typeof body.fileName === "string" ? body.fileName.trim().slice(0, 80) : undefined;
      if (!rawInput.trim()) {
        res.status(400).json({ error: "Pega un enlace de playlist o lista de canciones." });
        return;
      }
      const extracted = await extractTransferSource(rawInput, fileName);
      res.json({
        platform: extracted.platform,
        name: extracted.name,
        items: extracted.items,
        total: extracted.items.length,
      });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : "No se pudo leer esa lista.",
      });
    }
  });

  router.post("/transfer/match", async (req, res) => {
    try {
      const body = (req.body && typeof req.body === "object" ? req.body : {}) as {
        items?: unknown;
        offset?: unknown;
        prefer?: unknown;
      };
      const prefer = resolveRequestPreferSource(
        typeof body.prefer === "string" ? body.prefer : typeof req.query.prefer === "string" ? req.query.prefer : null,
        req.header("user-agent"),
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
      res.json({ rows });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : "No se pudieron comparar las canciones.",
      });
    }
  });

  router.get("/transfer/candidates", async (req, res) => {
    const title = typeof req.query.title === "string" ? req.query.title.trim().slice(0, 180) : "";
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim().slice(0, 180) : "";
    const rawDur = Number(req.query.duration ?? 0);
    const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : undefined;
    const prefer = resolveRequestPreferSource(
      typeof req.query.prefer === "string" ? req.query.prefer : null,
      req.header("user-agent"),
    );
    if (!title) {
      res.json({ candidates: [] });
      return;
    }
    try {
      const result = await searchCandidatesForItem({ title, artist, ...(durationSec ? { durationSec } : {}) }, prefer);
      res.json(result);
    } catch {
      res.json({ match: null, candidates: [], strict: false, confidence: 0 });
    }
  });

  router.get("/lyrics", async (req, res) => {
    const title = typeof req.query.title === "string" ? req.query.title.trim().slice(0, 180) : "";
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim().slice(0, 180) : "";
    const rawDur = Number(req.query.duration ?? 0);
    const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : undefined;
    const sourcesOrder =
      typeof req.query.sources === "string"
        ? req.query.sources.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 8)
        : undefined;
    const disabledSources =
      typeof req.query.disabled === "string"
        ? req.query.disabled.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 8)
        : undefined;
    if (!title) {
      res.json({ source: "none", synced: [], plain: null, title: "", artist: "" });
      return;
    }
    const payload = await fetchSyncedLyrics(title, artist, durationSec, {
      sourcesOrder,
      disabledSources,
    });
    res.json(payload);
  });

  router.get("/explore", async (_req, res) => {
    const data = await fetchExploreCatalog();
    res.json(data);
  });

  router.get("/segments", async (req, res) => {
    const v = typeof req.query.v === "string" ? req.query.v.trim().slice(0, 24) : "";
    const segments = await fetchSponsorBlockSegments(v);
    res.json({ segments });
  });

  router.post("/jam/create", (req, res) => {
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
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
    res.json({ room });
  });

  router.get("/jam/:code", (req, res) => {
    const room = getJamRoom(req.params.code);
    if (!room) {
      res.status(404).json({ error: "Sala Jam no encontrada." });
      return;
    }
    res.json({ room });
  });

  router.post("/jam/:code/join", (req, res) => {
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const room = joinJamRoom(req.params.code, typeof body.name === "string" ? body.name : "Invitado");
    if (!room) {
      res.status(404).json({ error: "Sala Jam no encontrada." });
      return;
    }
    res.json({ room });
  });

  router.post("/jam/:code/sync", (req, res) => {
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const room = syncJamRoom(req.params.code, body as never);
    if (!room) {
      res.status(404).json({ error: "Sala Jam no encontrada." });
      return;
    }
    res.json({ room });
  });

  return router;
}
