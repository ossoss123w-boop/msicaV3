import { runSearch } from "../../server/music-service.ts";
import { searchCatalog } from "../../src/lib/catalog.ts";

export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const rawQ = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
  if (rawQ.length < 2) {
    return Response.json({ error: "Escribe al menos 2 caracteres." }, { status: 400 });
  }
  try {
    const response = await runSearch(rawQ);
    return Response.json(response);
  } catch {
    const local = searchCatalog(rawQ);
    return Response.json({
      results: local,
      source: "local",
      warning: "Mostrando coincidencias del catálogo local.",
    });
  }
}
