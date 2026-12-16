export type AudioEngine = "youtube" | "stream" | "local";

export type Track = {
  id: string;
  title: string;
  artist: string;
  duration: number;
  engine?: AudioEngine;
  streamUrl?: string;
  artworkUrl?: string;
  album?: string;
  explicit?: boolean;
  isVideo?: boolean;
};

export type CatalogPlaylist = {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  artworkUrl?: string;
};

export type UserPlaylist = {
  id: string;
  name: string;
  trackIds: string[];
  pinned?: boolean;
};

export type SceneId = "bruma" | "nocturno" | "brasa" | "niebla" | "marea" | "image";
export type RepeatMode = "off" | "all" | "one";
export type AppView =
  | "home"
  | "explore"
  | "mood"
  | "search"
  | "offline"
  | "history"
  | "library"
  | "likes"
  | "albums"
  | "playlists"
  | "playlist"
  | "album"
  | "artist"
  | "transfer"
  | "jam"
  | "account"
  | "privacy"
  | "terms"
  | "not_found";

export type LibTab =
  | "playlists"
  | "saved"
  | "songs"
  | "albums"
  | "artists"
  | "podcasts"
  | "history"
  | "uploads"
  | "downloads";

export type NpTab = "lyrics" | "upnext" | "related" | "comments" | "art";
export type SearchScope =
  | "all"
  | "songs"
  | "videos"
  | "albums"
  | "artists"
  | "playlists"
  | "community"
  | "podcasts";

export type SearchSource =
  | "youtube_music"
  | "youtube"
  | "soundcloud"
  | "audius"
  | "invidious"
  | "piped"
  | "local"
  | "mixed";

export type SearchResponse = {
  results: Track[];
  source: SearchSource;
  warning?: string;
};

export type TransferPlatform =
  | "spotify"
  | "youtube"
  | "soundcloud"
  | "apple_music"
  | "deezer"
  | "tidal"
  | "file"
  | "text";

export type TransferSourceItem = {
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
};

export type TransferMatchStatus = "matched" | "review" | "unmatched" | "duplicate";

export type TransferRowResult = {
  index: number;
  item: TransferSourceItem;
  status: TransferMatchStatus;
  match: Track | null;
  candidates: Track[];
  confidence: number;
};

export type SyncedLyricWord = {
  timeMs: number;
  endTimeMs?: number;
  text: string;
};

export type SyncedLyricLine = {
  timeMs: number;
  endTimeMs?: number;
  text: string;
  words?: SyncedLyricWord[];
  translation?: string;
  romanization?: string;
};

export type LyricsPayload = {
  source: string;
  synced: SyncedLyricLine[];
  plain: string | null;
  title: string;
  artist: string;
  durationSec?: number;
  timingMode?: "word" | "line";
};

export type ExploreData = {
  newReleases: Track[];
  topSpain: Track[];
  topGlobal: Track[];
};

export type SponsorSegment = {
  category: string;
  startTime: number;
  endTime: number;
};

export type JamQueueOrder = "fifo" | "round_robin";

export type JamRoom = {
  code: string;
  hostName: string;
  queueOrder: JamQueueOrder;
  allowGuestAdd: boolean;
  allowGuestControl: boolean;
  listeners: string[];
  currentTrack: Track | null;
  queue: Track[];
  playing: boolean;
  positionSec: number;
  updatedAt: number;
};

export type ThemeMode = "dark" | "light" | "system";
export type AccentSource = "theme" | "system" | "cover" | "custom";
export type NormalizeMode = "off" | "normal" | "quiet";
export type CrossfeedMode = "off" | "light" | "medium" | "strong";
export type ReverbRoom = "small" | "medium" | "large" | "hall";
export type LyricsFillMode = "sweep" | "word" | "line";
export type LyricsAlignMode = "stock" | "same" | "left";
export type CoverShape = "square" | "circle" | "record";
export type FullscreenPresetId =
  | "cinema_video"
  | "kinetic_chill"
  | "kinetic_pure"
  | "neon_glow"
  | "colorstyle_vocal"
  | "editorial_vintage"
  | "constellation";

export type FullscreenFontId =
  | "outfit"
  | "rounded"
  | "figtree"
  | "dm_sans"
  | "serif"
  | "mono"
  | "bricolage"
  | "jakarta"
  | "urbanist"
  | "playfair"
  | "fraunces"
  | "bebas"
  | "oswald"
  | "caveat";

export type FullscreenBgMode = "auto" | "cover" | "custom";

export type AnimeVideoClipId =
  | "naruto-kurama"
  | "berserk"
  | "yami-sukehiro"
  | "rock-lee"
  | "goku-ultra-instinct"
  | "gojo-hollow"
  | "zoro-asura"
  | "sung-jinwoo";

export type PlayerLayoutStyle =
  | "theme"
  | "docked"
  | "capsule_float"
  | "minimal_island"
  | "side_card"
  | "vinyl_stage"
  | "editorial_bar";

export type RatingPrefs = {
  playerDislike: boolean;
  listRatingIcons: boolean;
  dimDisliked: boolean;
  skipDisliked: boolean;
  dislikeNotice: boolean;
  unlikeNotice: boolean;
  holdToUnlike: boolean;
  holdDurationMs: number;
};

export type DiscordPrefs = {
  enabled: boolean;
  onlyWhenPlaying: boolean;
  showTimestamps: boolean;
  showArtist: boolean;
  showAlbum: boolean;
  showCover: boolean;
  showListenButton: boolean;
  showSongLink: boolean;
  showPausedStatus: boolean;
  statusLine: "song" | "artist" | "app";
  detailsText: string;
  stateText: string;
};

export type DownloadPrefs = {
  format: "aac" | "opus";
  opusOnly: boolean;
  folderPerPlaylist: boolean;
  lyricsFile: boolean;
};

export type SongComment = {
  id: string;
  author: string;
  text: string;
  likes: number;
  createdAt: string;
};

export type AbLoopState = {
  a: number | null;
  b: number | null;
  enabled: boolean;
};

export type SleepTimerMode = "off" | "minutes" | "end_of_song";

export type SleepTimerState = {
  mode: SleepTimerMode;
  endsAt: number | null;
  minutes: number;
};

export type SettingsTabId =
  | "playback"
  | "sound"
  | "equalizer"
  | "lyrics"
  | "videos"
  | "ratings"
  | "themes"
  | "appearance"
  | "mini"
  | "icon"
  | "account"
  | "connections"
  | "discord"
  | "general"
  | "downloads"
  | "shortcuts"
  | "privacy"
  | "advanced"
  | "about";
