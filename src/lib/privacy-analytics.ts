import { create } from "zustand";

export const COOKIE_CONSENT_STORAGE_KEY = "bymonta-cookie-consent-v1";
export const LOCAL_ANALYTICS_STORAGE_KEY = "bymonta-analytics-v1";

export type CookieConsentState = {
  decided: boolean;
  essential: true;
  analytics: boolean;
  updatedAt: string | null;
};

export type LocalAnalyticsMetrics = {
  totalSessions: number;
  pageViews: Record<string, number>;
  tracksPlayed: number;
  searchesRun: number;
  playlistsImported: number;
  offlineSaves: number;
  lastUpdatedAt: string | null;
};

export type AnalyticsEventKind = "page_view" | "track_play" | "search" | "playlist_import" | "offline_save";

const DEFAULT_CONSENT: CookieConsentState = {
  decided: false,
  essential: true,
  analytics: false,
  updatedAt: null,
};

const EMPTY_METRICS: LocalAnalyticsMetrics = {
  totalSessions: 0,
  pageViews: {},
  tracksPlayed: 0,
  searchesRun: 0,
  playlistsImported: 0,
  offlineSaves: 0,
  lastUpdatedAt: null,
};

function readStorage(key: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, value);
  } catch {
    /* ignore storage quota failures */
  }
}

export function loadCookieConsent(): CookieConsentState {
  const raw = readStorage(COOKIE_CONSENT_STORAGE_KEY);
  if (!raw) return DEFAULT_CONSENT;
  try {
    const parsed = JSON.parse(raw) as Partial<CookieConsentState>;
    return {
      decided: Boolean(parsed.decided),
      essential: true,
      analytics: Boolean(parsed.analytics),
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
    };
  } catch {
    return DEFAULT_CONSENT;
  }
}

export function loadLocalAnalytics(): LocalAnalyticsMetrics {
  const raw = readStorage(LOCAL_ANALYTICS_STORAGE_KEY);
  if (!raw) return EMPTY_METRICS;
  try {
    const parsed = JSON.parse(raw) as Partial<LocalAnalyticsMetrics>;
    const views =
      parsed.pageViews && typeof parsed.pageViews === "object" && !Array.isArray(parsed.pageViews)
        ? Object.fromEntries(
            Object.entries(parsed.pageViews).filter(([, val]) => typeof val === "number" && Number.isFinite(val) && val >= 0),
          )
        : {};
    return {
      totalSessions: typeof parsed.totalSessions === "number" && parsed.totalSessions >= 0 ? Math.round(parsed.totalSessions) : 0,
      pageViews: views,
      tracksPlayed: typeof parsed.tracksPlayed === "number" && parsed.tracksPlayed >= 0 ? Math.round(parsed.tracksPlayed) : 0,
      searchesRun: typeof parsed.searchesRun === "number" && parsed.searchesRun >= 0 ? Math.round(parsed.searchesRun) : 0,
      playlistsImported:
        typeof parsed.playlistsImported === "number" && parsed.playlistsImported >= 0
          ? Math.round(parsed.playlistsImported)
          : 0,
      offlineSaves:
        typeof parsed.offlineSaves === "number" && parsed.offlineSaves >= 0 ? Math.round(parsed.offlineSaves) : 0,
      lastUpdatedAt: typeof parsed.lastUpdatedAt === "string" ? parsed.lastUpdatedAt : null,
    };
  } catch {
    return EMPTY_METRICS;
  }
}

export function applyAnalyticsEvent(
  metrics: LocalAnalyticsMetrics,
  kind: AnalyticsEventKind,
  detail?: string,
  nowIso = new Date().toISOString(),
): LocalAnalyticsMetrics {
  const next: LocalAnalyticsMetrics = {
    ...metrics,
    pageViews: { ...metrics.pageViews },
    lastUpdatedAt: nowIso,
  };
  if (kind === "page_view") {
    const route = (detail || "/").slice(0, 64);
    next.pageViews[route] = (next.pageViews[route] ?? 0) + 1;
  } else if (kind === "track_play") {
    next.tracksPlayed += 1;
  } else if (kind === "search") {
    next.searchesRun += 1;
  } else if (kind === "playlist_import") {
    next.playlistsImported += 1;
  } else if (kind === "offline_save") {
    next.offlineSaves += 1;
  }
  return next;
}

type PrivacyStore = {
  consent: CookieConsentState;
  preferencesOpen: boolean;
  metrics: LocalAnalyticsMetrics;
  acceptAll: () => void;
  rejectOptional: () => void;
  saveConsent: (analytics: boolean) => void;
  openPreferences: () => void;
  closePreferences: () => void;
  trackEvent: (kind: AnalyticsEventKind, detail?: string) => void;
  recordSessionStart: () => void;
  clearAnalytics: () => void;
};

const initialConsent = loadCookieConsent();
const initialMetrics = loadLocalAnalytics();

export const usePrivacyStore = create<PrivacyStore>()((set, get) => ({
  consent: initialConsent,
  preferencesOpen: false,
  metrics: initialMetrics,

  acceptAll: () => get().saveConsent(true),
  rejectOptional: () => get().saveConsent(false),
  saveConsent: (analytics: boolean) => {
    const nextConsent: CookieConsentState = {
      decided: true,
      essential: true,
      analytics,
      updatedAt: new Date().toISOString(),
    };
    writeStorage(COOKIE_CONSENT_STORAGE_KEY, JSON.stringify(nextConsent));
    if (!analytics) {
      writeStorage(LOCAL_ANALYTICS_STORAGE_KEY, JSON.stringify(EMPTY_METRICS));
      set({ consent: nextConsent, preferencesOpen: false, metrics: EMPTY_METRICS });
      return;
    }
    const current = get().metrics;
    const booted = current.totalSessions === 0 ? { ...current, totalSessions: 1, lastUpdatedAt: nextConsent.updatedAt } : current;
    writeStorage(LOCAL_ANALYTICS_STORAGE_KEY, JSON.stringify(booted));
    set({ consent: nextConsent, preferencesOpen: false, metrics: booted });
  },

  openPreferences: () => set({ preferencesOpen: true }),
  closePreferences: () => set({ preferencesOpen: false }),

  recordSessionStart: () => {
    if (!get().consent.analytics) return;
    const next: LocalAnalyticsMetrics = {
      ...get().metrics,
      totalSessions: get().metrics.totalSessions + 1,
      lastUpdatedAt: new Date().toISOString(),
    };
    writeStorage(LOCAL_ANALYTICS_STORAGE_KEY, JSON.stringify(next));
    set({ metrics: next });
  },

  trackEvent: (kind, detail) => {
    if (!get().consent.analytics) return;
    const next = applyAnalyticsEvent(get().metrics, kind, detail);
    writeStorage(LOCAL_ANALYTICS_STORAGE_KEY, JSON.stringify(next));
    set({ metrics: next });
  },

  clearAnalytics: () => {
    writeStorage(LOCAL_ANALYTICS_STORAGE_KEY, JSON.stringify(EMPTY_METRICS));
    set({ metrics: EMPTY_METRICS });
  },
}));
