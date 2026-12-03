export type SplashPhase = "active" | "exiting" | "done";

export const SPLASH_EXIT_START_MS = 2150;
export const SPLASH_EXIT_DURATION_MS = 550;
export const SPLASH_TOTAL_MS = SPLASH_EXIT_START_MS + SPLASH_EXIT_DURATION_MS;

export interface SplashParticle {
  id: number;
  leftPct: number;
  topPct: number;
  sizePx: number;
  driftX: number;
  driftY: number;
  durationSec: number;
  delaySec: number;
  tone: "crimson" | "ember";
}

export const SPLASH_PARTICLES: readonly SplashParticle[] = [
  { id: 1, leftPct: 14, topPct: 76, sizePx: 2.5, driftX: 12, driftY: -46, durationSec: 3.4, delaySec: 0.0, tone: "crimson" },
  { id: 2, leftPct: 22, topPct: 38, sizePx: 2.0, driftX: -8, driftY: -32, durationSec: 2.9, delaySec: 0.2, tone: "ember" },
  { id: 3, leftPct: 31, topPct: 64, sizePx: 3.0, driftX: 10, driftY: -40, durationSec: 3.1, delaySec: 0.1, tone: "crimson" },
  { id: 4, leftPct: 39, topPct: 28, sizePx: 2.0, driftX: 6, driftY: -28, durationSec: 2.8, delaySec: 0.35, tone: "ember" },
  { id: 5, leftPct: 47, topPct: 82, sizePx: 2.5, driftX: -10, driftY: -50, durationSec: 3.6, delaySec: 0.05, tone: "crimson" },
  { id: 6, leftPct: 54, topPct: 22, sizePx: 2.0, driftX: 9, driftY: -34, durationSec: 3.0, delaySec: 0.25, tone: "ember" },
  { id: 7, leftPct: 63, topPct: 71, sizePx: 3.0, driftX: -12, driftY: -44, durationSec: 3.3, delaySec: 0.15, tone: "crimson" },
  { id: 8, leftPct: 72, topPct: 43, sizePx: 2.0, driftX: 8, driftY: -36, durationSec: 2.7, delaySec: 0.4, tone: "ember" },
  { id: 9, leftPct: 81, topPct: 68, sizePx: 2.5, driftX: -9, driftY: -42, durationSec: 3.5, delaySec: 0.1, tone: "crimson" },
  { id: 10, leftPct: 88, topPct: 31, sizePx: 2.0, driftX: 7, driftY: -30, durationSec: 2.8, delaySec: 0.3, tone: "ember" },
  { id: 11, leftPct: 19, topPct: 54, sizePx: 2.0, driftX: 11, driftY: -38, durationSec: 3.2, delaySec: 0.45, tone: "crimson" },
  { id: 12, leftPct: 68, topPct: 25, sizePx: 2.5, driftX: -7, driftY: -35, durationSec: 3.1, delaySec: 0.2, tone: "crimson" },
  { id: 13, leftPct: 43, topPct: 58, sizePx: 1.8, driftX: 6, driftY: -26, durationSec: 2.6, delaySec: 0.5, tone: "ember" },
  { id: 14, leftPct: 76, topPct: 84, sizePx: 2.5, driftX: -11, driftY: -48, durationSec: 3.4, delaySec: 0.08, tone: "crimson" },
];

export function shouldShowSplashIntro(params: {
  search: string;
  prefersReducedMotion: boolean;
  motionEnabled: boolean;
}): boolean {
  if (params.prefersReducedMotion || !params.motionEnabled) {
    return false;
  }
  const query = params.search.startsWith("?") ? params.search.slice(1) : params.search;
  if (query) {
    const searchParams = new URLSearchParams(query);
    if (searchParams.get("autostart") === "1" || searchParams.get("nosplash") === "1") {
      return false;
    }
  }
  return true;
}

export function computeSplashPhase(elapsedMs: number): SplashPhase {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return "active";
  if (elapsedMs >= SPLASH_TOTAL_MS) return "done";
  if (elapsedMs >= SPLASH_EXIT_START_MS) return "exiting";
  return "active";
}
