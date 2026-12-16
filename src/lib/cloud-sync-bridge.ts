import type { Track } from "./types";

export type CloudSyncBridge = {
  schedulePlaylistSync: (playlistId: string) => void;
  deletePlaylist: (playlistId: string) => void;
  syncHistoryTrack: (track: Track) => void;
  clearHistory: () => void;
  scheduleProfileNameSync: (accountName: string) => void;
};

let activeBridge: CloudSyncBridge | null = null;

export function registerCloudSyncBridge(bridge: CloudSyncBridge): void {
  activeBridge = bridge;
}

export function notifyCloudPlaylistChanged(playlistId: string): void {
  activeBridge?.schedulePlaylistSync(playlistId);
}

export function notifyCloudPlaylistDeleted(playlistId: string): void {
  activeBridge?.deletePlaylist(playlistId);
}

export function notifyCloudHistoryRecorded(track: Track): void {
  activeBridge?.syncHistoryTrack(track);
}

export function notifyCloudHistoryCleared(): void {
  activeBridge?.clearHistory();
}

export function notifyCloudAccountNameChanged(accountName: string): void {
  activeBridge?.scheduleProfileNameSync(accountName);
}
