import express from "express";
import { searchCatalog } from "../src/lib/catalog.ts";
import { parseSpotifyUrl } from "./music-parsers.ts";
import {
  extractAllSpotifyTracks,
  fetchAudiusTrending,
  mapSpotifyTracks,
  runSearch,
} from "./music-service.ts";

export function createApiRouter() {
  const router = express.Router();

  router.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  router.get("/audius/trending", async (_req, res) => {
    const tracks = await fetchAudiusTrending();
    res.json({ tracks });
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

  router.get("/spotify", async (req, res) => {
    const rawUrl = typeof req.query.url === "string" ? req.query.url.trim().slice(0, 400) : "";
    const streamMode = req.query.stream === "1";

    if (!parseSpotifyUrl(rawUrl)) {
      res.status(400).json({ error: "Pega un enlace válido de playlist, álbum o canción de Spotify." });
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
