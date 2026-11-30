import { fetchDiscoverTracks } from "../../server/music-service.ts";

export async function onRequestGet(): Promise<Response> {
  const tracks = await fetchDiscoverTracks();
  return Response.json({ tracks });
}
