import type { Track } from "./types.ts";

export type TrackAudioQualityInfo = {
  badge: string;
  title: string;
  detail: string;
  subtitle: string;
};

export function resolveTrackAudioQuality(
  track: Track | null | undefined,
  highQuality: boolean,
): TrackAudioQualityInfo {
  if (!track) {
    return {
      badge: highQuality ? "Hi-Res" : "Opus",
      title: highQuality ? "Opus High · Alta Fidelidad" : "Opus · Estándar",
      detail: highQuality ? "251 kbps · 48 kHz · Stereo" : "128 kbps · 48 kHz · Stereo",
      subtitle: "Motor directo · Listo para reproducir",
    };
  }

  if (track.engine === "local" || track.id.startsWith("local:")) {
    return {
      badge: "Lossless",
      title: "Lossless · Audio Local",
      detail: "24-bit / 48 kHz · PCM / FLAC",
      subtitle: "Archivo local sin compresión adicional",
    };
  }

  if (track.id.startsWith("sc:")) {
    return {
      badge: "Opus",
      title: "Opus · Stream Directo",
      detail: "256 kbps · 48 kHz · AAC / Opus",
      subtitle: "Transmisión directa estable",
    };
  }

  if (track.id.startsWith("audius:")) {
    return {
      badge: "MP3 HD",
      title: "Audio Directo · 320 kbps",
      detail: "320 kbps · 44.1 kHz · Stereo",
      subtitle: "Stream de alta fidelidad",
    };
  }

  if (highQuality) {
    return {
      badge: "Hi-Res",
      title: "Opus High · Alta Fidelidad",
      detail: "251 kbps · 48 kHz · Stereo",
      subtitle: "Motor directo · Máxima claridad",
    };
  }

  return {
    badge: "Opus",
    title: "Opus · Estándar",
    detail: "128 kbps · 48 kHz · Stereo",
    subtitle: "Motor directo · Ahorro de datos",
  };
}
