import { create } from "zustand";
import { resolveNativeStreamApi } from "./api";
import {
  deleteLocalAudioBlob,
  hasLocalAudioBlob,
  hydrateOfflineArtworkUrls,
  saveOfflineArtworkBlob,
  saveOfflineAudioBlob,
} from "./local-library";
import { artwork } from "./media";
import { concatArrayBuffers, parseHlsManifest } from "./offline-parsers";
import { usePrefs } from "./prefs";
import { usePrivacyStore } from "./privacy-analytics";
import type { Track } from "./types";

export type OfflineStatus = "idle" | "downloading" | "error";

type OfflineDownloadStore = {
  active: Record<string, { status: OfflineStatus; progress: number; error?: string }>;
  artRevision: number;
  batchBusy: boolean;
  notice: { id: number; text: string; kind: "ok" | "error" } | null;
  setTrackStatus: (id: string, state: { status: OfflineStatus; progress: number; error?: string }) => void;
  clearTrackStatus: (id: string) => void;
  bumpArtRevision: () => void;
  setBatchBusy: (busy: boolean) => void;
  setNotice: (text: string, kind: "ok" | "error") => void;
  clearNotice: () => void;
};

let noticeTimer = 0;

export const useOfflineDownloads = create<OfflineDownloadStore>()((set) => ({
  active: {},
  artRevision: 0,
  batchBusy: false,
  notice: null,
  setTrackStatus: (id, state) =>
    set((prev) => ({
      active: { ...prev.active, [id]: state },
    })),
  clearTrackStatus: (id) =>
    set((prev) => {
      if (!(id in prev.active)) return prev;
      const next = { ...prev.active };
      delete next[id];
      return { active: next };
    }),
  bumpArtRevision: () => set((prev) => ({ artRevision: prev.artRevision + 1 })),
  setBatchBusy: (batchBusy) => set({ batchBusy }),
  setNotice: (text, kind) => {
    if (typeof window !== "undefined") {
      window.clearTimeout(noticeTimer);
      noticeTimer = window.setTimeout(() => {
        useOfflineDownloads.getState().clearNotice();
      }, 4000);
    }
    set({ notice: { id: Date.now(), text, kind } });
  },
  clearNotice: () => set({ notice: null }),
}));

const inflightDownloads = new Map<string, Promise<void>>();

async function fetchBufferChecked(url: string): Promise<{ buffer: ArrayBuffer; contentType: string }> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`No se pudo descargar el audio (HTTP ${res.status}).`);
  }
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.toLowerCase().includes("text/html")) {
    throw new Error("El servidor devolvió un formato no válido.");
  }
  const buffer = await res.arrayBuffer();
  return { buffer, contentType };
}

async function downloadHlsToBlob(initialUrl: string, onProgress: (pct: number) => void): Promise<Blob> {
  let manifestUrl = initialUrl;
  let parsed = null as ReturnType<typeof parseHlsManifest> | null;

  for (let hop = 0; hop < 3; hop += 1) {
    const res = await fetch(manifestUrl);
    if (!res.ok) {
      throw new Error("No se pudo obtener la lista de fragmentos de audio.");
    }
    const text = await res.text();
    const candidate = parseHlsManifest(text, manifestUrl);
    if (candidate.kind === "master") {
      manifestUrl = candidate.variantUrl;
      continue;
    }
    parsed = candidate;
    break;
  }

  if (!parsed || parsed.kind !== "media") {
    throw new Error("No se encontró una pista compatible para guardar sin conexión.");
  }

  const allUrls = parsed.initUrl ? [parsed.initUrl, ...parsed.segmentUrls] : [...parsed.segmentUrls];
  const chunks: ArrayBuffer[] = new Array(allUrls.length);
  let completed = 0;
  const concurrency = 4;

  let cursor = 0;
  const worker = async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= allUrls.length) break;
      const target = allUrls[idx]!;
      const { buffer } = await fetchBufferChecked(target);
      chunks[idx] = buffer;
      completed += 1;
      onProgress(Math.min(95, Math.round((completed / allUrls.length) * 90)));
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, allUrls.length) }, () => worker()));
  const merged = concatArrayBuffers(chunks);
  if (merged.byteLength < 4096) {
    throw new Error("El archivo descargado está incompleto.");
  }
  return new Blob([merged.buffer as ArrayBuffer], { type: parsed.mimeType });
}

async function downloadProgressiveToBlob(url: string, onProgress: (pct: number) => void): Promise<Blob> {
  onProgress(20);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`No se pudo descargar esta canción (HTTP ${res.status}).`);
  }
  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("text/html")) {
    throw new Error("La fuente de audio no está disponible para descarga directa.");
  }
  if (contentType.includes("mpegurl") || /\.m3u8(\?|$)/i.test(url)) {
    const text = await res.text();
    const parsed = parseHlsManifest(text, url);
    if (parsed.kind === "master") {
      return downloadHlsToBlob(parsed.variantUrl, onProgress);
    }
    return downloadHlsToBlob(url, onProgress);
  }
  const blob = await res.blob();
  onProgress(90);
  if (blob.size < 4096) {
    throw new Error("La pista descargada no contiene suficiente audio.");
  }
  return blob;
}

async function cacheTrackArtwork(track: Track): Promise<void> {
  const src = artwork(track);
  if (!src || src.startsWith("/") || src.startsWith("blob:") || src.startsWith("data:")) return;
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch(src, { signal: controller.signal }).finally(() => window.clearTimeout(timer));
    if (!res.ok) return;
    const blob = await res.blob();
    if (blob.size > 256 && blob.type.startsWith("image/")) {
      await saveOfflineArtworkBlob(track.id, blob);
      useOfflineDownloads.getState().bumpArtRevision();
    }
  } catch {
    /* cover caching is best-effort; playback works without it */
  }
}

async function resolveDownloadBlob(track: Track, onProgress: (pct: number) => void): Promise<Blob> {
  if (track.streamUrl && track.streamUrl.startsWith("https://")) {
    const isHls = /\.m3u8(\?|$)/i.test(track.streamUrl);
    return isHls
      ? downloadHlsToBlob(track.streamUrl, onProgress)
      : downloadProgressiveToBlob(track.streamUrl, onProgress);
  }

  onProgress(8);
  const resolved = await resolveNativeStreamApi(track);
  if (resolved?.url) {
    if (resolved.kind === "hls" || /\.m3u8(\?|$)/i.test(resolved.url)) {
      return downloadHlsToBlob(resolved.url, onProgress);
    }
    return await downloadProgressiveToBlob(resolved.url, onProgress);
  }

  throw new Error("Esta canción no tiene descarga directa disponible.");
}

export async function downloadTrackOffline(track: Track): Promise<boolean> {
  if (!track?.id) return false;
  if (track.engine === "local" || track.id.startsWith("local:")) {
    return true;
  }

  const prefs = usePrefs.getState();
  if (prefs.offlineTrackIds.includes(track.id) && (await hasLocalAudioBlob(track.id))) {
    return true;
  }

  const existing = inflightDownloads.get(track.id);
  if (existing) {
    await existing;
    return usePrefs.getState().offlineTrackIds.includes(track.id);
  }

  const store = useOfflineDownloads.getState();
  store.setTrackStatus(track.id, { status: "downloading", progress: 5 });

  const task = (async () => {
    try {
      const blob = await resolveDownloadBlob(track, (pct) => {
        useOfflineDownloads.getState().setTrackStatus(track.id, { status: "downloading", progress: pct });
      });
      await saveOfflineAudioBlob(track.id, blob);
      await cacheTrackArtwork(track);
      usePrefs.getState().addOfflineTrack(track);
      usePrivacyStore.getState().trackEvent("offline_save", track.id);
      useOfflineDownloads.getState().clearTrackStatus(track.id);
      useOfflineDownloads.getState().setNotice(`Guardada en Offline: ${track.title}`, "ok");
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : "Error al descargar offline.";
      useOfflineDownloads.getState().setTrackStatus(track.id, { status: "error", progress: 0, error: msg });
      useOfflineDownloads.getState().setNotice(msg, "error");
      throw err;
    } finally {
      inflightDownloads.delete(track.id);
    }
  })();

  inflightDownloads.set(track.id, task);
  try {
    await task;
    return true;
  } catch {
    return false;
  }
}

export async function downloadTracksOffline(tracks: Track[]): Promise<{ saved: number; failed: number }> {
  const store = useOfflineDownloads.getState();
  if (store.batchBusy) return { saved: 0, failed: 0 };
  store.setBatchBusy(true);
  let saved = 0;
  let failed = 0;
  try {
    for (const track of tracks) {
      const ok = await downloadTrackOffline(track);
      if (ok) saved += 1;
      else failed += 1;
    }
    if (saved > 0) {
      useOfflineDownloads
        .getState()
        .setNotice(
          failed > 0
            ? `${saved} guardadas offline (${failed} sin descarga directa).`
            : `${saved} canciones guardadas offline.`,
          "ok",
        );
    } else if (failed > 0) {
      useOfflineDownloads.getState().setNotice("Ninguna de estas pistas permitió descarga directa.", "error");
    }
  } finally {
    useOfflineDownloads.getState().setBatchBusy(false);
  }
  return { saved, failed };
}

export async function removeOfflineTrack(track: Track): Promise<void> {
  useOfflineDownloads.getState().clearTrackStatus(track.id);
  await deleteLocalAudioBlob(track.id).catch(() => undefined);
  if (track.engine === "local" || track.id.startsWith("local:")) {
    usePrefs.getState().removeLocalTrack(track.id);
  } else {
    usePrefs.getState().removeOfflineTrack(track.id);
  }
}

export async function syncOfflineArtworksOnBoot(): Promise<void> {
  const { offlineTrackIds, localTrackIds } = usePrefs.getState();
  const changed = await hydrateOfflineArtworkUrls([...offlineTrackIds, ...localTrackIds]);
  if (changed) {
    useOfflineDownloads.getState().bumpArtRevision();
  }
}
