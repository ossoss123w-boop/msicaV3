export type ParsedHlsPlaylist =
  | {
      kind: "master";
      variantUrl: string;
    }
  | {
      kind: "media";
      initUrl: string | null;
      segmentUrls: string[];
      mimeType: string;
    };

function resolveRelativeUrl(uri: string, baseUrl: string): string {
  try {
    return new URL(uri, baseUrl).href;
  } catch {
    return uri;
  }
}

export function inferAudioMimeType(
  initUrl: string | null,
  segmentUrls: string[],
  headerType?: string | null,
): string {
  const sample = `${initUrl ?? ""} ${segmentUrls[0] ?? ""}`.toLowerCase();
  if (initUrl || /\.(m4s|m4a|mp4)(\?|$)/i.test(sample)) {
    return "audio/mp4";
  }
  if (/\.mp3(\?|$)/i.test(sample)) {
    return "audio/mpeg";
  }
  if (/\.ogg(\?|$)/i.test(sample)) {
    return "audio/ogg";
  }
  if (/\.aac(\?|$)/i.test(sample)) {
    return "audio/aac";
  }
  if (/\.ts(\?|$)/i.test(sample)) {
    return "video/mp2t";
  }
  const cleanHeader = headerType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (cleanHeader.startsWith("audio/") || cleanHeader === "video/mp4") {
    return cleanHeader === "video/mp4" ? "audio/mp4" : cleanHeader;
  }
  return "audio/mp4";
}

export function parseHlsManifest(manifestText: string, baseUrl: string): ParsedHlsPlaylist {
  const lines = manifestText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.some((line) => line.startsWith("#EXTM3U"))) {
    throw new Error("El manifiesto de audio no es válido.");
  }

  let initUrl: string | null = null;
  const segmentUrls: string[] = [];
  const variantCandidates: Array<{ bandwidth: number; url: string }> = [];
  let pendingBandwidth: number | null = null;

  for (const line of lines) {
    if (line.startsWith("#EXT-X-KEY:")) {
      const methodMatch = /METHOD=([^,\s]+)/i.exec(line);
      const method = methodMatch?.[1]?.toUpperCase() ?? "NONE";
      if (method !== "NONE") {
        throw new Error("Esta canción está cifrada y no se puede guardar sin conexión.");
      }
      continue;
    }

    if (line.startsWith("#EXT-X-MAP:")) {
      const uriMatch = /URI="([^"]+)"/i.exec(line);
      if (uriMatch?.[1]) {
        initUrl = resolveRelativeUrl(uriMatch[1], baseUrl);
      }
      continue;
    }

    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      const bwMatch = /BANDWIDTH=(\d+)/i.exec(line);
      pendingBandwidth = bwMatch?.[1] ? Number(bwMatch[1]) : 0;
      continue;
    }

    if (line.startsWith("#")) {
      continue;
    }

    const resolved = resolveRelativeUrl(line, baseUrl);
    if (pendingBandwidth !== null) {
      variantCandidates.push({ bandwidth: pendingBandwidth, url: resolved });
      pendingBandwidth = null;
    } else {
      segmentUrls.push(resolved);
    }
  }

  if (variantCandidates.length > 0 && segmentUrls.length === 0) {
    variantCandidates.sort((a, b) => b.bandwidth - a.bandwidth);
    return {
      kind: "master",
      variantUrl: variantCandidates[0]!.url,
    };
  }

  if (segmentUrls.length === 0) {
    throw new Error("No se encontraron fragmentos de audio para descargar.");
  }

  return {
    kind: "media",
    initUrl,
    segmentUrls,
    mimeType: inferAudioMimeType(initUrl, segmentUrls),
  };
}

export function concatArrayBuffers(chunks: ArrayBuffer[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.byteLength;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(new Uint8Array(chunk), offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export function collectOfflineTrackIds(offlineIds: string[], localIds: string[]): string[] {
  const seen = new Set<string>();
  const combined: string[] = [];
  for (const id of [...offlineIds, ...localIds]) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    combined.push(id);
  }
  return combined;
}

export type StoredBinaryRecord = {
  data: ArrayBuffer;
  type: string;
};

export async function encodeStoredBlobPayload(blob: Blob, fallbackType = "audio/mp4"): Promise<StoredBinaryRecord> {
  const data = await blob.arrayBuffer();
  return {
    data,
    type: blob.type || fallbackType,
  };
}

export function decodeStoredBlobPayload(raw: unknown, fallbackType = "audio/mp4"): Blob | null {
  if (!raw) return null;
  if (typeof Blob !== "undefined" && raw instanceof Blob) {
    return raw.type ? raw : new Blob([raw], { type: fallbackType });
  }
  if (typeof raw === "object" && "data" in raw) {
    const rec = raw as { data?: unknown; type?: unknown };
    if (rec.data instanceof ArrayBuffer) {
      const mime = typeof rec.type === "string" && rec.type ? rec.type : fallbackType;
      return new Blob([rec.data], { type: mime });
    }
    if (ArrayBuffer.isView(rec.data)) {
      const view = rec.data;
      const copy = new Uint8Array(view.byteLength);
      copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
      const mime = typeof rec.type === "string" && rec.type ? rec.type : fallbackType;
      return new Blob([copy.buffer], { type: mime });
    }
  }
  return null;
}

