import { decodeStoredBlobPayload, encodeStoredBlobPayload } from "./offline-parsers";
import type { Track } from "./types";

const DB_NAME = "bymonta-local-audio";
const STORE_NAME = "files";
const ARTWORK_STORE = "artworks";
const KV_STORE = "kv";
const CUSTOM_BG_KEY = "custom-bg-image";
const CUSTOM_FS_BG_KEY = "custom-fs-bg-image";
const DB_VERSION = 3;

const objectUrlCache = new Map<string, string>();
const artUrlCache = new Map<string, string>();
let customBgMemCache: string | null = null;
let customFsBgMemCache: string | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB no disponible"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
      if (!db.objectStoreNames.contains(ARTWORK_STORE)) {
        db.createObjectStore(ARTWORK_STORE);
      }
      if (!db.objectStoreNames.contains(KV_STORE)) {
        db.createObjectStore(KV_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Error abriendo IndexedDB"));
  });
}

async function putBlobInStore(storeName: string, id: string, file: Blob): Promise<void> {
  const fallbackType = storeName === ARTWORK_STORE ? "image/jpeg" : "audio/mp4";
  const payload = await encodeStoredBlobPayload(file, fallbackType);
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(payload, id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("No se pudo guardar en almacenamiento local"));
    };
  });
}

async function getBlobFromStore(storeName: string, id: string): Promise<Blob | null> {
  const fallbackType = storeName === ARTWORK_STORE ? "image/jpeg" : "audio/mp4";
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).get(id);
    req.onsuccess = () => {
      db.close();
      resolve(decodeStoredBlobPayload(req.result, fallbackType));
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error("No se pudo leer del almacenamiento local"));
    };
  });
}

export async function saveOfflineAudioBlob(id: string, blob: Blob): Promise<void> {
  const cached = objectUrlCache.get(id);
  if (cached) {
    URL.revokeObjectURL(cached);
    objectUrlCache.delete(id);
  }
  await putBlobInStore(STORE_NAME, id, blob);
  objectUrlCache.set(id, URL.createObjectURL(blob));
}

export async function saveOfflineArtworkBlob(id: string, blob: Blob): Promise<string> {
  const cached = artUrlCache.get(id);
  if (cached) {
    URL.revokeObjectURL(cached);
    artUrlCache.delete(id);
  }
  await putBlobInStore(ARTWORK_STORE, id, blob);
  const url = URL.createObjectURL(blob);
  artUrlCache.set(id, url);
  return url;
}

export function getCachedOfflineArtworkUrl(id: string): string | null {
  return artUrlCache.get(id) ?? null;
}

export async function hydrateOfflineArtworkUrls(ids: string[]): Promise<boolean> {
  if (typeof indexedDB === "undefined" || ids.length === 0) return false;
  let updated = false;
  for (const id of ids) {
    if (!id || artUrlCache.has(id)) continue;
    try {
      const blob = await getBlobFromStore(ARTWORK_STORE, id);
      if (blob) {
        artUrlCache.set(id, URL.createObjectURL(blob));
        updated = true;
      }
    } catch {
      /* ignore missing artwork */
    }
  }
  return updated;
}

export async function getLocalAudioUrl(id: string): Promise<string | null> {
  const cached = objectUrlCache.get(id);
  if (cached) return cached;
  try {
    const blob = await getBlobFromStore(STORE_NAME, id);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    objectUrlCache.set(id, url);
    return url;
  } catch {
    return null;
  }
}

export async function hasLocalAudioBlob(id: string): Promise<boolean> {
  if (objectUrlCache.has(id)) return true;
  try {
    const blob = await getBlobFromStore(STORE_NAME, id);
    return Boolean(blob);
  } catch {
    return false;
  }
}

export async function deleteLocalAudioBlob(id: string): Promise<void> {
  const cached = objectUrlCache.get(id);
  if (cached) {
    URL.revokeObjectURL(cached);
    objectUrlCache.delete(id);
  }
  const cachedArt = artUrlCache.get(id);
  if (cachedArt) {
    URL.revokeObjectURL(cachedArt);
    artUrlCache.delete(id);
  }
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const storeNames = db.objectStoreNames.contains(ARTWORK_STORE) ? [STORE_NAME, ARTWORK_STORE] : [STORE_NAME];
    const tx = db.transaction(storeNames, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
    if (db.objectStoreNames.contains(ARTWORK_STORE)) {
      tx.objectStore(ARTWORK_STORE).delete(id);
    }
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("No se pudo borrar el audio"));
    };
  });
}

function readAudioDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio();
    const clean = () => URL.revokeObjectURL(url);
    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      const duration = Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0;
      clean();
      resolve(duration);
    };
    audio.onerror = () => {
      clean();
      resolve(0);
    };
    audio.src = url;
  });
}

function parseFilename(filename: string): { title: string; artist: string } {
  const base = filename.replace(/\.[^.]+$/, "").trim();
  const parts = base.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) {
    return {
      artist: parts[0]?.trim() || "Archivo local",
      title: parts.slice(1).join(" - ").trim() || base,
    };
  }
  return {
    title: base || "Pista local",
    artist: "Archivo del dispositivo",
  };
}

export async function saveLocalAudioFiles(fileList: FileList | File[]): Promise<Track[]> {
  const saved: Track[] = [];
  for (const file of Array.from(fileList)) {
    if (!file.type.startsWith("audio/") && !/\.(mp3|m4a|wav|ogg|flac|aac|opus|webm)$/i.test(file.name)) {
      continue;
    }
    const id = `local:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    await saveOfflineAudioBlob(id, file);
    const duration = await readAudioDuration(file);
    const { title, artist } = parseFilename(file.name);
    saved.push({
      id,
      title,
      artist,
      duration,
      engine: "local",
    });
  }
  return saved;
}

export async function saveCustomBgImage(dataUrl: string): Promise<void> {
  customBgMemCache = dataUrl;
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KV_STORE, "readwrite");
      tx.objectStore(KV_STORE).put(dataUrl, CUSTOM_BG_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("Error guardando fondo personalizado"));
      };
    });
  } catch {
    /* keep in-memory cache if IDB unavailable */
  }
}

export async function loadCustomBgImage(): Promise<string | null> {
  if (customBgMemCache) return customBgMemCache;
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openDb();
    const result = await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(KV_STORE, "readonly");
      const req = tx.objectStore(KV_STORE).get(CUSTOM_BG_KEY);
      req.onsuccess = () => {
        db.close();
        resolve(typeof req.result === "string" ? req.result : null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error("Error leyendo fondo personalizado"));
      };
    });
    if (result) customBgMemCache = result;
    return result;
  } catch {
    return null;
  }
}

export async function clearCustomBgImage(): Promise<void> {
  customBgMemCache = null;
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KV_STORE, "readwrite");
      tx.objectStore(KV_STORE).delete(CUSTOM_BG_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("Error borrando fondo personalizado"));
      };
    });
  } catch {
    /* ignore */
  }
}

export async function saveCustomFsBgImage(dataUrl: string): Promise<void> {
  customFsBgMemCache = dataUrl;
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KV_STORE, "readwrite");
      tx.objectStore(KV_STORE).put(dataUrl, CUSTOM_FS_BG_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("Error guardando fondo personalizado de pantalla completa"));
      };
    });
  } catch {
    /* keep in-memory cache if IDB unavailable */
  }
}

export async function loadCustomFsBgImage(): Promise<string | null> {
  if (customFsBgMemCache) return customFsBgMemCache;
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openDb();
    const result = await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(KV_STORE, "readonly");
      const req = tx.objectStore(KV_STORE).get(CUSTOM_FS_BG_KEY);
      req.onsuccess = () => {
        db.close();
        resolve(typeof req.result === "string" ? req.result : null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error("Error leyendo fondo personalizado de pantalla completa"));
      };
    });
    if (result) customFsBgMemCache = result;
    return result;
  } catch {
    return null;
  }
}

export async function clearCustomFsBgImage(): Promise<void> {
  customFsBgMemCache = null;
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KV_STORE, "readwrite");
      tx.objectStore(KV_STORE).delete(CUSTOM_FS_BG_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error("Error borrando fondo personalizado de pantalla completa"));
      };
    });
  } catch {
    /* ignore */
  }
}

