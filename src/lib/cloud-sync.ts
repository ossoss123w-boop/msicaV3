import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from "firebase/firestore";
import { create } from "zustand";
import {
  buildCloudHistoryPayload,
  buildCloudPlaylistPayload,
  buildUserProfilePayload,
  MAX_HISTORY_ENTRIES,
  mergeHistoryLocalAndCloud,
  mergePlaylistsLocalAndCloud,
  toSafeDocId,
  type CloudHistoryDoc,
  type CloudPlaylistDoc,
  type CompactCloudTrack,
} from "./cloud-sync-helpers";
import {
  auth,
  db,
  formatFirebaseErrorMessage,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from "./firebase";
import { registerCloudSyncBridge } from "./cloud-sync-bridge";
import { usePrefs } from "./prefs";
import type { Track } from "./types";

export type CloudUserSummary = {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  emailVerified: boolean;
};

type AuthState = {
  authReady: boolean;
  user: CloudUserSummary | null;
  authLoading: boolean;
  syncing: boolean;
  lastSyncedAt: number | null;
  syncedPlaylistsCount: number;
  syncedHistoryCount: number;
  cloudError: string | null;
  signInWithGoogle: () => Promise<boolean>;
  signOutAccount: () => Promise<void>;
  syncNow: () => Promise<void>;
  clearCloudError: () => void;
};

export const useAuthStore = create<AuthState>((set, get) => ({
  authReady: false,
  user: null,
  authLoading: false,
  syncing: false,
  lastSyncedAt: null,
  syncedPlaylistsCount: 0,
  syncedHistoryCount: 0,
  cloudError: null,
  clearCloudError: () => set({ cloudError: null }),
  signInWithGoogle: async () => {
    set({ authLoading: true, cloudError: null });
    try {
      await signInWithPopup(auth, googleProvider);
      return true;
    } catch (err) {
      set({ cloudError: formatFirebaseErrorMessage(err) });
      return false;
    } finally {
      set({ authLoading: false });
    }
  },
  signOutAccount: async () => {
    set({ authLoading: true, cloudError: null });
    try {
      await signOut(auth);
      knownCloudPlaylists.clear();
      knownCloudHistoryDocs.clear();
      profileEnsuredForUid = null;
      set({
        user: null,
        lastSyncedAt: null,
        syncedPlaylistsCount: 0,
        syncedHistoryCount: 0,
      });
    } catch (err) {
      set({ cloudError: formatFirebaseErrorMessage(err) });
    } finally {
      set({ authLoading: false });
    }
  },
  syncNow: async () => {
    const current = auth.currentUser;
    if (!current || get().syncing) return;
    await runFullCloudSync(current);
  },
}));

// Caches to avoid redundant reads/writes and enforce create vs update timestamp rules
let profileEnsuredForUid: string | null = null;
const knownCloudPlaylists = new Map<string, { createdAt?: Timestamp }>();
const knownCloudHistoryDocs = new Map<string, { playedAtMs: number }>();
const playlistSyncTimers = new Map<string, number>();
let profileSyncTimer = 0;
let suppressCloudHooks = false;

function toCloudUserSummary(fbUser: User): CloudUserSummary {
  return {
    uid: fbUser.uid,
    displayName: fbUser.displayName ?? "Usuario",
    email: fbUser.email ?? "",
    photoURL: fbUser.photoURL ?? "",
    emailVerified: Boolean(fbUser.emailVerified),
  };
}

function getVerifiedUid(): string | null {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return null;
  return toSafeDocId(fbUser.uid, "u");
}

async function ensureUserProfileDoc(fbUser: User): Promise<void> {
  if (!fbUser.emailVerified) {
    throw new Error("Tu cuenta de Google debe tener el correo verificado para sincronizar.");
  }
  const uid = toSafeDocId(fbUser.uid, "u");
  if (profileEnsuredForUid === uid) return;

  const path = `users/${uid}`;
  const ref = doc(db, "users", uid);
  const localPrefs = usePrefs.getState();
  const desired = buildUserProfilePayload({
    uid,
    displayName: fbUser.displayName,
    email: fbUser.email,
    photoURL: fbUser.photoURL,
    accountName: localPrefs.accountName === "BY MONTA" ? fbUser.displayName || "BY MONTA" : localPrefs.accountName,
  });

  let snap;
  try {
    snap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!snap.exists()) {
    try {
      await setDoc(ref, {
        ...desired,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  } else {
    const existing = snap.data() as Record<string, unknown>;
    const cloudAccountName = typeof existing.accountName === "string" ? existing.accountName.trim() : "";
    if (localPrefs.accountName === "BY MONTA" && cloudAccountName && cloudAccountName !== "BY MONTA") {
      suppressCloudHooks = true;
      usePrefs.getState().updatePrefs({ accountName: cloudAccountName });
      suppressCloudHooks = false;
    }
    const effectiveAccountName =
      localPrefs.accountName !== "BY MONTA" ? localPrefs.accountName : cloudAccountName || desired.accountName;
    const needsUpdate =
      existing.displayName !== desired.displayName ||
      existing.email !== desired.email ||
      existing.photoURL !== desired.photoURL ||
      existing.accountName !== effectiveAccountName;
    if (needsUpdate) {
      try {
        await updateDoc(ref, {
          displayName: desired.displayName,
          email: desired.email,
          photoURL: desired.photoURL,
          accountName: effectiveAccountName.slice(0, 40),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    }
  }
  profileEnsuredForUid = uid;
}

async function upsertCloudPlaylist(uid: string, playlistId: string): Promise<void> {
  const prefs = usePrefs.getState();
  const playlist = prefs.userPlaylists.find((p) => p.id === playlistId);
  if (!playlist) return;

  await ensureUserProfileDoc(auth.currentUser!);
  const payload = buildCloudPlaylistPayload({
    ownerId: uid,
    playlist,
    pinned: prefs.pinnedPlaylistIds.includes(playlist.id),
    known: prefs.known,
  });
  const docPath = `users/${uid}/playlists/${payload.id}`;
  const ref = doc(db, "users", uid, "playlists", payload.id);

  const knownMeta = knownCloudPlaylists.get(payload.id);
  if (knownMeta) {
    try {
      await updateDoc(ref, {
        name: payload.name,
        pinned: payload.pinned,
        trackIds: payload.trackIds,
        tracks: payload.tracks,
        updatedAt: serverTimestamp(),
      });
      return;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  }

  let existingSnap;
  try {
    existingSnap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }

  if (existingSnap.exists()) {
    knownCloudPlaylists.set(payload.id, {});
    try {
      await updateDoc(ref, {
        name: payload.name,
        pinned: payload.pinned,
        trackIds: payload.trackIds,
        tracks: payload.tracks,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  } else {
    try {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      knownCloudPlaylists.set(payload.id, {});
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }
  }
}

async function upsertCloudHistoryDoc(uid: string, track: Track, playedAtMs?: number): Promise<void> {
  const payload = buildCloudHistoryPayload({ ownerId: uid, track, playedAtMs });
  if (!payload) return;
  await ensureUserProfileDoc(auth.currentUser!);

  const docPath = `users/${uid}/history/${payload.docId}`;
  const ref = doc(db, "users", uid, "history", payload.docId);

  const alreadyKnown = knownCloudHistoryDocs.has(payload.docId);
  let existsInCloud = alreadyKnown;
  if (!alreadyKnown) {
    try {
      const snap = await getDoc(ref);
      existsInCloud = snap.exists();
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, docPath);
    }
  }

  if (existsInCloud) {
    try {
      await updateDoc(ref, {
        title: payload.title,
        artist: payload.artist,
        duration: payload.duration,
        engine: payload.engine,
        artworkUrl: payload.artworkUrl,
        streamUrl: payload.streamUrl,
        playedAtMs: payload.playedAtMs,
        updatedAt: serverTimestamp(),
      });
      knownCloudHistoryDocs.set(payload.docId, { playedAtMs: payload.playedAtMs });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  } else {
    try {
      await setDoc(ref, {
        ownerId: payload.ownerId,
        trackId: payload.trackId,
        title: payload.title,
        artist: payload.artist,
        duration: payload.duration,
        engine: payload.engine,
        artworkUrl: payload.artworkUrl,
        streamUrl: payload.streamUrl,
        playedAtMs: payload.playedAtMs,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      knownCloudHistoryDocs.set(payload.docId, { playedAtMs: payload.playedAtMs });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }
  }
}

async function pruneExcessCloudHistory(uid: string): Promise<void> {
  if (knownCloudHistoryDocs.size <= MAX_HISTORY_ENTRIES) return;
  const sorted = Array.from(knownCloudHistoryDocs.entries()).sort((a, b) => b[1].playedAtMs - a[1].playedAtMs);
  const toDelete = sorted.slice(MAX_HISTORY_ENTRIES);
  for (const [docId] of toDelete) {
    const path = `users/${uid}/history/${docId}`;
    try {
      await deleteDoc(doc(db, "users", uid, "history", docId));
      knownCloudHistoryDocs.delete(docId);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }
}

async function runFullCloudSync(fbUser: User): Promise<void> {
  if (!fbUser.emailVerified) {
    useAuthStore.setState({
      cloudError: "Verifica tu correo de Google para guardar playlists e historial en tu cuenta.",
    });
    return;
  }

  const uid = toSafeDocId(fbUser.uid, "u");
  useAuthStore.setState({ syncing: true, cloudError: null });

  try {
    await ensureUserProfileDoc(fbUser);

    const playlistsPath = `users/${uid}/playlists`;
    let playlistsSnap;
    try {
      const q = query(collection(db, "users", uid, "playlists"), where("ownerId", "==", uid), limit(100));
      playlistsSnap = await getDocs(q);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, playlistsPath);
    }

    const historyPath = `users/${uid}/history`;
    let historySnap;
    try {
      const q = query(collection(db, "users", uid, "history"), where("ownerId", "==", uid), limit(80));
      historySnap = await getDocs(q);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, historyPath);
    }

    knownCloudPlaylists.clear();
    const cloudPlaylists: CloudPlaylistDoc[] = [];
    for (const d of playlistsSnap.docs) {
      const data = d.data() as Record<string, unknown>;
      knownCloudPlaylists.set(d.id, {});
      cloudPlaylists.push({
        id: d.id,
        ownerId: String(data.ownerId ?? uid),
        name: String(data.name ?? "Mi lista"),
        pinned: Boolean(data.pinned),
        trackIds: Array.isArray(data.trackIds) ? (data.trackIds as string[]) : [],
        tracks: Array.isArray(data.tracks) ? (data.tracks as CompactCloudTrack[]) : [],
      });
    }

    knownCloudHistoryDocs.clear();
    const cloudHistory: CloudHistoryDoc[] = [];
    for (const d of historySnap.docs) {
      const data = d.data() as Record<string, unknown>;
      const playedAtMs = typeof data.playedAtMs === "number" ? data.playedAtMs : 0;
      knownCloudHistoryDocs.set(d.id, { playedAtMs });
      cloudHistory.push({
        docId: d.id,
        ownerId: String(data.ownerId ?? uid),
        trackId: String(data.trackId ?? d.id),
        title: String(data.title ?? "Pista"),
        artist: String(data.artist ?? "BY MONTA"),
        duration: typeof data.duration === "number" ? data.duration : 0,
        engine:
          data.engine === "local" || data.engine === "stream" || data.engine === "youtube"
            ? data.engine
            : "youtube",
        artworkUrl: String(data.artworkUrl ?? ""),
        streamUrl: String(data.streamUrl ?? ""),
        playedAtMs,
      });
    }

    const localPrefs = usePrefs.getState();
    const mergedPlaylists = mergePlaylistsLocalAndCloud({
      localPlaylists: localPrefs.userPlaylists,
      localPinnedIds: localPrefs.pinnedPlaylistIds,
      cloudPlaylists,
      localKnown: localPrefs.known,
    });

    const mergedHistory = mergeHistoryLocalAndCloud({
      localRecents: localPrefs.recents,
      localKnown: localPrefs.known,
      cloudHistory,
    });

    suppressCloudHooks = true;
    localPrefs.remember([...mergedPlaylists.knownTracks, ...mergedHistory.knownTracks]);
    usePrefs.setState({
      userPlaylists: mergedPlaylists.playlists,
      pinnedPlaylistIds: mergedPlaylists.pinnedIds,
      recents: mergedHistory.recents,
    });
    suppressCloudHooks = false;

    for (const lp of mergedPlaylists.localOnlyToPush) {
      await upsertCloudPlaylist(uid, lp.id);
    }

    for (const item of mergedHistory.entriesToPush) {
      await upsertCloudHistoryDoc(uid, item.track, item.playedAtMs);
    }

    for (const oldDocId of mergedHistory.docIdsToDelete) {
      const delPath = `users/${uid}/history/${oldDocId}`;
      try {
        await deleteDoc(doc(db, "users", uid, "history", oldDocId));
        knownCloudHistoryDocs.delete(oldDocId);
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, delPath);
      }
    }

    useAuthStore.setState({
      lastSyncedAt: Date.now(),
      syncedPlaylistsCount: mergedPlaylists.playlists.length,
      syncedHistoryCount: mergedHistory.recents.length,
    });
  } catch (err) {
    useAuthStore.setState({
      cloudError: formatFirebaseErrorMessage(err),
    });
  } finally {
    useAuthStore.setState({ syncing: false });
  }
}

export function scheduleCloudPlaylistSync(playlistId: string): void {
  if (suppressCloudHooks || typeof window === "undefined") return;
  const uid = getVerifiedUid();
  if (!uid || !playlistId) return;

  const existingTimer = playlistSyncTimers.get(playlistId);
  if (existingTimer) window.clearTimeout(existingTimer);

  const timer = window.setTimeout(() => {
    playlistSyncTimers.delete(playlistId);
    void upsertCloudPlaylist(uid, playlistId)
      .then(() => {
        useAuthStore.setState({
          lastSyncedAt: Date.now(),
          syncedPlaylistsCount: usePrefs.getState().userPlaylists.length,
        });
      })
      .catch((err) => {
        useAuthStore.setState({ cloudError: formatFirebaseErrorMessage(err) });
      });
  }, 650);

  playlistSyncTimers.set(playlistId, timer);
}

export function deleteCloudPlaylist(playlistId: string): void {
  if (suppressCloudHooks || typeof window === "undefined") return;
  const uid = getVerifiedUid();
  if (!uid || !playlistId) return;

  const existingTimer = playlistSyncTimers.get(playlistId);
  if (existingTimer) {
    window.clearTimeout(existingTimer);
    playlistSyncTimers.delete(playlistId);
  }

  const safeId = toSafeDocId(playlistId, "p");
  const path = `users/${uid}/playlists/${safeId}`;
  void deleteDoc(doc(db, "users", uid, "playlists", safeId))
    .then(() => {
      knownCloudPlaylists.delete(safeId);
      useAuthStore.setState({
        lastSyncedAt: Date.now(),
        syncedPlaylistsCount: usePrefs.getState().userPlaylists.length,
      });
    })
    .catch((err) => {
      try {
        handleFirestoreError(err, OperationType.DELETE, path);
      } catch (wrapped) {
        useAuthStore.setState({ cloudError: formatFirebaseErrorMessage(wrapped) });
      }
    });
}

export function syncCloudHistoryTrack(track: Track): void {
  if (suppressCloudHooks || typeof window === "undefined") return;
  const uid = getVerifiedUid();
  if (!uid || !track?.id) return;

  void upsertCloudHistoryDoc(uid, track, Date.now())
    .then(() => pruneExcessCloudHistory(uid))
    .then(() => {
      useAuthStore.setState({
        lastSyncedAt: Date.now(),
        syncedHistoryCount: usePrefs.getState().recents.length,
      });
    })
    .catch((err) => {
      useAuthStore.setState({ cloudError: formatFirebaseErrorMessage(err) });
    });
}

export function clearCloudHistory(): void {
  if (suppressCloudHooks || typeof window === "undefined") return;
  const uid = getVerifiedUid();
  if (!uid) return;

  void (async () => {
    const q = query(collection(db, "users", uid, "history"), where("ownerId", "==", uid), limit(80));
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      await deleteDoc(doc(db, "users", uid, "history", d.id));
    }
    knownCloudHistoryDocs.clear();
    useAuthStore.setState({ lastSyncedAt: Date.now(), syncedHistoryCount: 0 });
  })().catch((err) => {
    useAuthStore.setState({ cloudError: formatFirebaseErrorMessage(err) });
  });
}

export function scheduleCloudProfileNameSync(accountName: string): void {
  if (suppressCloudHooks || typeof window === "undefined") return;
  const fbUser = auth.currentUser;
  const uid = getVerifiedUid();
  if (!fbUser || !uid) return;

  if (profileSyncTimer) window.clearTimeout(profileSyncTimer);
  profileSyncTimer = window.setTimeout(() => {
    void (async () => {
      await ensureUserProfileDoc(fbUser);
      await updateDoc(doc(db, "users", uid), {
        accountName: (accountName.trim() || fbUser.displayName || "BY MONTA").slice(0, 40),
        updatedAt: serverTimestamp(),
      });
    })().catch(() => undefined);
  }, 900);
}

if (typeof window !== "undefined") {
  registerCloudSyncBridge({
    schedulePlaylistSync: scheduleCloudPlaylistSync,
    deletePlaylist: deleteCloudPlaylist,
    syncHistoryTrack: syncCloudHistoryTrack,
    clearHistory: clearCloudHistory,
    scheduleProfileNameSync: scheduleCloudProfileNameSync,
  });

  onAuthStateChanged(auth, (fbUser) => {
    profileEnsuredForUid = null;
    if (!fbUser) {
      knownCloudPlaylists.clear();
      knownCloudHistoryDocs.clear();
      useAuthStore.setState({ authReady: true, user: null, syncing: false });
      return;
    }
    useAuthStore.setState({
      authReady: true,
      user: toCloudUserSummary(fbUser),
    });
    void runFullCloudSync(fbUser);
  });
}
