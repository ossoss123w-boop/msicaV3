export type AudioEngine = "youtube" | "stream" | "local";

export type Track = {
  id: string;
  title: string;
  artist: string;
  duration: number;
  engine?: AudioEngine;
  streamUrl?: string;
  artworkUrl?: string;
};

export type CatalogPlaylist = {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
};

export type UserPlaylist = {
  id: string;
  name: string;
  trackIds: string[];
};

export type SceneId = "bruma" | "nocturno" | "brasa" | "niebla" | "marea" | "image";
export type RepeatMode = "off" | "all" | "one";
export type AppView =
  | "home"
  | "search"
  | "offline"
  | "history"
  | "library"
  | "likes"
  | "albums"
  | "playlists"
  | "playlist";

export type SearchSource = "youtube_music" | "youtube" | "soundcloud" | "audius" | "invidious" | "piped" | "local" | "mixed";

export type SearchResponse = {
  results: Track[];
  source: SearchSource;
  warning?: string;
};
