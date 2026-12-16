import { useEffect, useRef, useState, type CSSProperties } from "react";
import { BRAND } from "@/lib/brand";
import { usePrefs } from "@/lib/prefs";
import {
  SPLASH_EXIT_DURATION_MS,
  SPLASH_EXIT_START_MS,
  SPLASH_PARTICLES,
  shouldShowSplashIntro,
  type SplashPhase,
} from "@/lib/splash-logic";

function getInitialSplashPhase(): SplashPhase {
  if (typeof window === "undefined") return "done";
  const prefersReducedMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const prefs = usePrefs.getState();
  if (!prefs.splashOnOpen) return "done";
  const show = shouldShowSplashIntro({
    search: window.location?.search ?? "",
    prefersReducedMotion,
    motionEnabled: prefs.motion,
  });
  return show ? "active" : "done";
}

export function SplashIntro() {
  const [phase, setPhase] = useState<SplashPhase>(getInitialSplashPhase);
  const exitTimerRef = useRef(0);
  const doneTimerRef = useRef(0);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.body.dataset.splash = phase;
    }
  }, [phase]);

  useEffect(() => {
    if (phase === "done") return;

    if (phase === "active") {
      exitTimerRef.current = window.setTimeout(() => {
        setPhase("exiting");
      }, SPLASH_EXIT_START_MS);
    }

    if (phase === "exiting") {
      doneTimerRef.current = window.setTimeout(() => {
        setPhase("done");
      }, SPLASH_EXIT_DURATION_MS);
    }

    return () => {
      window.clearTimeout(exitTimerRef.current);
      window.clearTimeout(doneTimerRef.current);
    };
  }, [phase]);

  useEffect(() => {
    if (phase === "done") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPhase((prev) => (prev === "active" ? "exiting" : prev));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [phase]);

  if (phase === "done") return null;

  return (
    <div
      className={phase === "exiting" ? "splash-stage is-exiting" : "splash-stage"}
      data-testid="splash-intro"
      aria-label={`Iniciando ${BRAND.name}`}
      onClick={() => setPhase((prev) => (prev === "active" ? "exiting" : prev))}
    >
      <div className="splash-nebula" aria-hidden="true" />
      <div className="splash-dust" aria-hidden="true">
        {SPLASH_PARTICLES.map((particle) => {
          const style = {
            left: `${particle.leftPct}%`,
            top: `${particle.topPct}%`,
            width: `${particle.sizePx}px`,
            height: `${particle.sizePx}px`,
            "--dx": `${particle.driftX}px`,
            "--dy": `${particle.driftY}px`,
            animationDuration: `${particle.durationSec}s`,
            animationDelay: `${particle.delaySec}s`,
          } as CSSProperties;
          return (
            <span
              key={particle.id}
              className={particle.tone === "ember" ? "splash-mote is-ember" : "splash-mote"}
              style={style}
            />
          );
        })}
      </div>

      <div className="splash-lockup">
        <div className="splash-logo-wrap" aria-hidden="true">
          <img
            className="splash-logo"
            src="/brand-mark.png"
            alt={`Logotipo de ${BRAND.name}`}
            draggable={false}
          />
          <span className="splash-logo-sheen" />
        </div>

        <div className="splash-title-wrap">
          <span className="splash-beam" aria-hidden="true" />
          <span className="splash-wordmark">{BRAND.name}</span>
        </div>
      </div>
    </div>
  );
}
