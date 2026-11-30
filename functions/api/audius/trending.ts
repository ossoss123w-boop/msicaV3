import { fetchAudiusTrending } from "../../../server/music-service.ts";

export async function onRequestGet(): Promise<Response> {
  const tracks = await fetchAudiusTrending();
  return Response.json({ tracks });
}
