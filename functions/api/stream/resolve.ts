import { resolveBestNativeStream } from "../../../server/stream-service.ts";

export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const id = (url.searchParams.get("id") ?? "").trim().slice(0, 80);
  const title = (url.searchParams.get("title") ?? "").trim().slice(0, 180);
  const artist = (url.searchParams.get("artist") ?? "").trim().slice(0, 180);
  const rawDur = Number(url.searchParams.get("duration") ?? 0);
  const duration = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : undefined;
  if (!id && !title) {
    return Response.json({ url: null, kind: null, source: "none" }, { status: 400 });
  }
  try {
    const resolved = await resolveBestNativeStream({ id, title, artist, duration });
    return Response.json(resolved, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ url: null, kind: null, source: "none" }, { headers: { "Cache-Control": "no-store" } });
  }
}
