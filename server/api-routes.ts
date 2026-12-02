import express from "express";
import { Readable } from "node:stream";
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

  router.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  router.get("/discover", async (_req, res) => {
    const tracks = await fetchDiscoverTracks();
    res.json({ tracks });
  });

  router.get("/audius/trending", async (_req, res) => {
    const tracks = await fetchDiscoverTracks();
    res.json({ tracks });
  });

  router.get("/stream/resolve", async (req, res) => {
    const id = typeof req.query.id === "string" ? req.query.id.trim().slice(0, 80) : "";
    const title = typeof req.query.title === "string" ? req.query.title.trim().slice(0, 180) : "";
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim().slice(0, 180) : "";
    const rawDur = typeof req.query.duration === "string" ? Number(req.query.duration) : 0;
    const duration = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : undefined;
    if (!id && !title) {
      res.status(400).json({ url: null, kind: null, source: "none" });
      return;
    }
    try {
      const resolved = await resolveBestNativeStream({ id, title, artist, duration });
      res.setHeader("Cache-Control", "no-store");
      res.json(resolved);
    } catch {
      res.json({ url: null, kind: null, source: "none" });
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
    if (rawQ.length < 2) {
      res.status(400).json({ error: "Escribe al menos 2 caracteres." });
      return;
    }
    try {
      const response = await runSearch(rawQ);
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
      const payload = (req.body && typeof req.body === "object" ? req.body : {}) as { items?: unknown };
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
        res.end();
      }
      return;
    }

    try {
      const extracted = await extractAllSpotifyTracks(rawUrl);
      const tracks = await mapSpotifyTracks(extracted.items);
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

  return router;
}
