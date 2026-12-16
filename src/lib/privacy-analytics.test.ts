import assert from "node:assert/strict";
import test from "node:test";
import { applyAnalyticsEvent, usePrivacyStore } from "./privacy-analytics.ts";

test("applyAnalyticsEvent increments page views, track plays, searches, imports, and offline saves", () => {
  const empty = {
    totalSessions: 1,
    pageViews: {},
    tracksPlayed: 0,
    searchesRun: 0,
    playlistsImported: 0,
    offlineSaves: 0,
    lastUpdatedAt: null,
  };
  const s1 = applyAnalyticsEvent(empty, "page_view", "/privacidad", "2026-12-11T10:00:00.000Z");
  const s2 = applyAnalyticsEvent(s1, "track_play", "t1", "2026-12-11T10:01:00.000Z");
  const s3 = applyAnalyticsEvent(s2, "search", "quevedo", "2026-12-11T10:02:00.000Z");
  const s4 = applyAnalyticsEvent(s3, "playlist_import", "spotify", "2026-12-11T10:03:00.000Z");
  const s5 = applyAnalyticsEvent(s4, "offline_save", "t1", "2026-12-11T10:04:00.000Z");

  assert.equal(s5.pageViews["/privacidad"], 1);
  assert.equal(s5.tracksPlayed, 1);
  assert.equal(s5.searchesRun, 1);
  assert.equal(s5.playlistsImported, 1);
  assert.equal(s5.offlineSaves, 1);
});

test("usePrivacyStore respects analytics opt-out and only records metrics after acceptAll", () => {
  usePrivacyStore.getState().rejectOptional();
  usePrivacyStore.getState().trackEvent("track_play");
  assert.equal(usePrivacyStore.getState().consent.decided, true);
  assert.equal(usePrivacyStore.getState().consent.analytics, false);
  assert.equal(usePrivacyStore.getState().metrics.tracksPlayed, 0);

  usePrivacyStore.getState().acceptAll();
  usePrivacyStore.getState().trackEvent("track_play");
  assert.equal(usePrivacyStore.getState().consent.analytics, true);
  assert.equal(usePrivacyStore.getState().metrics.tracksPlayed, 1);

  usePrivacyStore.getState().clearAnalytics();
  assert.equal(usePrivacyStore.getState().metrics.tracksPlayed, 0);
});
