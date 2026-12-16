import test from "node:test";
import assert from "node:assert/strict";
import {
  SPLASH_EXIT_START_MS,
  SPLASH_PARTICLES,
  SPLASH_TOTAL_MS,
  computeSplashPhase,
  shouldShowSplashIntro,
} from "./splash-logic";

test("shouldShowSplashIntro enables splash immediately on normal launch and respects opt-outs", () => {
  assert.equal(
    shouldShowSplashIntro({ search: "", prefersReducedMotion: false, motionEnabled: true }),
    true,
  );
  assert.equal(
    shouldShowSplashIntro({ search: "?autostart=1", prefersReducedMotion: false, motionEnabled: true }),
    false,
  );
  assert.equal(
    shouldShowSplashIntro({ search: "?nosplash=1", prefersReducedMotion: false, motionEnabled: true }),
    false,
  );
  assert.equal(
    shouldShowSplashIntro({ search: "", prefersReducedMotion: true, motionEnabled: true }),
    false,
  );
  assert.equal(
    shouldShowSplashIntro({ search: "", prefersReducedMotion: false, motionEnabled: false }),
    false,
  );
});

test("computeSplashPhase transitions cleanly from active to exiting to done", () => {
  assert.equal(computeSplashPhase(0), "active");
  assert.equal(computeSplashPhase(SPLASH_EXIT_START_MS - 1), "active");
  assert.equal(computeSplashPhase(SPLASH_EXIT_START_MS), "exiting");
  assert.equal(computeSplashPhase(SPLASH_TOTAL_MS - 1), "exiting");
  assert.equal(computeSplashPhase(SPLASH_TOTAL_MS), "done");
});

test("SPLASH_PARTICLES has deterministic coordinates inside the viewport", () => {
  assert.ok(SPLASH_PARTICLES.length >= 10);
  for (const particle of SPLASH_PARTICLES) {
    assert.ok(particle.leftPct >= 0 && particle.leftPct <= 100);
    assert.ok(particle.topPct >= 0 && particle.topPct <= 100);
    assert.ok(particle.sizePx > 0);
  }
});
