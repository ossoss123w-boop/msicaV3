    import assert from "node:assert/strict";
    import fs from "node:fs";
    import path from "node:path";
    import test from "node:test";
    import {
      buildCloudHistoryPayload,
      buildCloudPlaylistPayload,
      buildUserProfilePayload,
      MAX_HISTORY_ENTRIES,
      MAX_PLAYLIST_TRACKS,
      mergeHistoryLocalAndCloud,
      mergePlaylistsLocalAndCloud,
      SAFE_ID_PATTERN,
      toSafeDocId,
    } from "./src/lib/cloud-sync-helpers.ts";
    import type { Track, UserPlaylist } from "./src/lib/types.ts";

    test("firestore.rules enforces default-deny, verified ownership, strict field schemas, and bounded sizes", () => {
      const rulesPath = path.resolve(process.cwd(), "firestore.rules");
      const rules = fs.readFileSync(rulesPath, "utf8");

      assert.match(rules, /match \/{document=\*\*}\s*\{\s*allow read, write: if false;/);
      assert.match(rules, /request\.auth\.token\.email_verified == true/);
      assert.match(rules, /allow list:\s*if false;/);
      assert.match(rules, /isValidId\(userId\)/);
      assert.match(rules, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
      assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);
      assert.match(rules, /data\.trackIds\.size\(\) <= 200/);
      assert.match(rules, /data\.tracks\.size\(\) == data\.trackIds\.size\(\)/);
      assert.match(rules, /keys\(\)\.hasOnly\(/);
    });

    test("toSafeDocId converts colon and special track/playlist IDs into Firestore-safe IDs", () => {
      const sc = toSafeDocId("sc:1808695617");
      const local = toSafeDocId("local:m2x9:test/file");
      assert.equal(sc, "sc__1808695617");
      assert.equal(SAFE_ID_PATTERN.test(sc), true);
      assert.equal(SAFE_ID_PATTERN.test(local), true);
      assert.equal(SAFE_ID_PATTERN.test(toSafeDocId("///")), true);
    });

    test("cloud payload builders clamp field lengths and enforce schema keys", () => {
      const profile = buildUserProfilePayload({
        uid: "user-123",
        displayName: "A".repeat(120),
        email: "user@example.com",
        photoURL: "data:image/png;base64,abc",
        accountName: "Mi Cuenta ".repeat(10),
      });
      assert.equal(profile.uid, "user-123");
      assert.equal(profile.displayName.length, 80);
      assert.equal(profile.photoURL, "");
      assert.equal(profile.accountName.length, 40);

      const track: Track = {
        id: "sc:999",
        title: "La Verdad",
        artist: "Beny Jr",
        duration: 248,
        engine: "stream",
        artworkUrl: "https://example.com/art.jpg",
        streamUrl: "blob:https://example.com/123",
      };
      const playlist: UserPlaylist = {
        id: "p-demo",
        name: "Favoritas 2025",
        trackIds: ["sc:999"],
      };

      const plDoc = buildCloudPlaylistPayload({
        ownerId: "user-123",
        playlist,
        pinned: true,
        known: { "sc:999": track },
      });
      assert.equal(plDoc.id, "p-demo");
      assert.equal(plDoc.pinned, true);
      assert.equal(plDoc.tracks.length, 1);
      assert.equal(plDoc.tracks[0]?.streamUrl, "");

      const histDoc = buildCloudHistoryPayload({
        ownerId: "user-123",
        track,
        playedAtMs: 1700000000000,
      });
      assert.ok(histDoc);
      assert.equal(histDoc.docId, "sc__999");
      assert.equal(histDoc.trackId, "sc:999");
      assert.equal(SAFE_ID_PATTERN.test(histDoc.docId), true);
    });

    test("mergePlaylistsLocalAndCloud unions playlists without losing tracks and caps at 200", () => {
      const localKnown: Record<string, Track> = {
        t1: { id: "t1", title: "Uno", artist: "Artista", duration: 180 },
        t2: { id: "t2", title: "Dos", artist: "Artista", duration: 190 },
      };
      const manyIds = Array.from({ length: 220 }, (_, i) => `k${i}`);
      const merged = mergePlaylistsLocalAndCloud({
        localPlaylists: [
          { id: "p-shared", name: "Compartida", trackIds: ["t2"] },
          { id: "p-local-big", name: "Grande", trackIds: manyIds },
        ],
        localPinnedIds: ["p-local-big"],
        cloudPlaylists: [
          {
            id: "p-shared",
            ownerId: "u1",
            name: "Compartida",
            pinned: true,
            trackIds: ["t1"],
            tracks: [
              {
                id: "t1",
                title: "Uno",
                artist: "Artista",
                duration: 180,
                engine: "youtube",
                artworkUrl: "",
                streamUrl: "",
              },
            ],
          },
        ],
        localKnown,
      });

      const shared = merged.playlists.find((p) => p.id === "p-shared");
      assert.deepEqual(shared?.trackIds, ["t1", "t2"]);
      assert.equal(merged.pinnedIds.includes("p-shared"), true);
      assert.equal(merged.localOnlyToPush[0]?.trackIds.length, MAX_PLAYLIST_TRACKS);
    });

    test("mergeHistoryLocalAndCloud caps history at 35 entries and marks old cloud items for pruning", () => {
      const cloudHistory = Array.from({ length: 42 }, (_, i) => ({
        docId: `c${i}`,
        ownerId: "u1",
        trackId: `c${i}`,
        title: `Cloud ${i}`,
        artist: "Artist",
        duration: 200,
        engine: "youtube" as const,
        artworkUrl: "",
        streamUrl: "",
        playedAtMs: 1700000000000 - i * 1000,
      }));

      const merged = mergeHistoryLocalAndCloud({
        localRecents: ["local-latest"],
        localKnown: {
          "local-latest": { id: "local-latest", title: "Última", artist: "Junior H", duration: 210 },
        },
        cloudHistory,
      });

      assert.equal(merged.recents.length, MAX_HISTORY_ENTRIES);
      assert.equal(merged.recents[0], "local-latest");
      assert.equal(merged.entriesToPush.length, 1);
      assert.equal(merged.docIdsToDelete.length, 8);
    });
