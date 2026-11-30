import { parseSpotifyUrl, type SpotifyTrackInput } from "../../server/music-parsers.ts";
import { extractAllSpotifyTracks, mapSpotifyTracks } from "../../server/music-service.ts";

export async function onRequestPost(context: { request: Request }): Promise<Response> {
  try {
    const payload = (await context.request.json().catch(() => ({}))) as { items?: unknown };
    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    const items: SpotifyTrackInput[] = rawItems
      .slice(0, 25)
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      .map((item) => ({
        title: typeof item.title === "string" ? item.title.trim().slice(0, 180) : "",
        artist: typeof item.artist === "string" ? item.artist.trim().slice(0, 180) : "",
      }))
      .filter((item) => item.title.length > 0);
    const tracks = await mapSpotifyTracks(items);
    return Response.json({ tracks });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "No se pudieron resolver las canciones." },
      { status: 400 },
    );
  }
}

export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const rawUrl = (url.searchParams.get("url") ?? "").trim().slice(0, 400);
  const mode = url.searchParams.get("mode");
  const streamMode = url.searchParams.get("stream") === "1";

  if (!parseSpotifyUrl(rawUrl)) {
    return Response.json({ error: "Pega un enlace válido de playlist, álbum o canción de Spotify." }, { status: 400 });
  }

  if (mode === "extract") {
    try {
      const extracted = await extractAllSpotifyTracks(rawUrl);
      return Response.json({
        name: extracted.name,
        items: extracted.items,
        total: extracted.items.length,
      });
    } catch (error) {
      return Response.json(
        { error: error instanceof Error ? error.message : "No se pudo leer esa playlist." },
        { status: 400 },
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
          controller.close();
        }
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    });
  }

  try {
    const extracted = await extractAllSpotifyTracks(rawUrl);
    const tracks = await mapSpotifyTracks(extracted.items);
    if (!tracks.length) {
      return Response.json({ error: "No encontré esas canciones para reproducirlas aquí." }, { status: 404 });
    }
    return Response.json({ name: extracted.name, tracks, requested: extracted.items.length });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "No se pudo importar esa playlist." },
      { status: 400 },
    );
  }
}
