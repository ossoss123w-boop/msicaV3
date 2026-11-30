import { proxyYouTubeAudioResponse, resolveSoundCloudStreamById } from "../../server/stream-service.ts";

export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const sc = (url.searchParams.get("sc") ?? "").trim().slice(0, 32);
  if (sc) {
    try {
      const resolved = await resolveSoundCloudStreamById(sc);
      if (!resolved) return Response.json({ error: "Audio no disponible." }, { status: 404 });
      return Response.redirect(resolved.url, 302);
    } catch {
      return Response.json({ error: "No se pudo abrir la pista." }, { status: 502 });
    }
  }

  const yt = (url.searchParams.get("yt") ?? "").trim().slice(0, 24);
  if (!yt) {
    return Response.json({ error: "Parámetro de pista requerido." }, { status: 400 });
  }
  try {
    return await proxyYouTubeAudioResponse(yt, context.request.headers.get("range"));
  } catch {
    return Response.json({ error: "Error de transmisión." }, { status: 502 });
  }
}
