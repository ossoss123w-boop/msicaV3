import type { Track } from "./types";

const DB_NAME = "bymonta-local-audio";
const STORE_NAME = "files";
const DB_VERSION = 1;

const objectUrlCache = new Map<string, string>();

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
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Error abriendo IndexedDB"));
  });
}

async function putBlob(id: string, file: Blob): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(file, id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("No se pudo guardar el audio"));
    };
  });
}

export async function getLocalAudioUrl(id: string): Promise<string | null> {
  const cached = objectUrlCache.get(id);
  if (cached) return cached;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => {
      db.close();
      const blob = req.result as Blob | undefined;
      if (!blob) {
        resolve(null);
        return;
      }
      const url = URL.createObjectURL(blob);
      objectUrlCache.set(id, url);
      resolve(url);
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error("No se pudo leer el audio"));
    };
  });
}

export async function deleteLocalAudioBlob(id: string): Promise<void> {
  const cached = objectUrlCache.get(id);
  if (cached) {
    URL.revokeObjectURL(cached);
    objectUrlCache.delete(id);
  }
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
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

export async function saveLocalAudioFiles(fileList: FileList): Promise<Track[]> {
  const saved: Track[] = [];
  for (const file of Array.from(fileList)) {
    if (!file.type.startsWith("audio/") && !/\.(mp3|m4a|wav|ogg|flac|aac|opus|webm)$/i.test(file.name)) {
      continue;
    }
    const id = `local:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    await putBlob(id, file);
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
