import { useEffect, useMemo, useRef } from "react";
import { audioDsp } from "@/lib/audio-dsp";
import {
  advanceLiquidGlassParticle,
  buildLiquidGlassParticles,
  resolveLiquidGlassParticleFill,
  type LiquidGlassThemePreset,
} from "@/lib/liquid-glass-themes";
import { usePlayer } from "@/lib/player";

/**
 * "Liquid Glass" animated theme layer for the Ahora suena overlay.
 *
 * It renders three stacked, non-interactive layers:
 *  1. Background — dynamic gradient derived from the theme + current cover art
 *     (the cover is sampled as a blurred, dimmed backdrop; no heavy video is
 *     ever downloaded just for the effect).
 *  2. Particles  — a self-contained Canvas 2D system (sand / embers / ash)
 *     that reacts to the live audio energy when a Web Audio analyser is
 *     available, with a deterministic idle animation otherwise.
 *  3. Overlay    — CSS tint, gradients and theme-specific effects (impact
 *     crack, dune glow) rendered above everything with `pointer-events: none`
 *     so the player controls stay fully clickable.
 */
export function LiquidGlassThemeLayer({
  preset,
  coverUrl,
  playing,
}: {
  preset: LiquidGlassThemePreset;
  coverUrl: string | null;
  playing: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Layer 1 — dynamic background from the theme palette + cover art.
  const backgroundStyle = useMemo(() => {
    const coverLayer = coverUrl
      ? `linear-gradient(180deg, rgba(0,0,0,0.45), rgba(0,0,0,0.72)), url(${JSON.stringify(coverUrl)})`
      : null;
    return {
      backgroundImage: coverLayer ? `${coverLayer}, ${preset.background}` : preset.background,
      backgroundSize: coverLayer ? "auto, cover, auto" : "auto",
      backgroundPosition: coverLayer ? "center, center" : undefined,
    } as const;
  }, [coverUrl, preset.background]);

  // Layer 2 — Canvas particle system.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === "undefined") return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = canvas.clientWidth || window.innerWidth;
    let height = canvas.clientHeight || window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const resize = () => {
      width = canvas.clientWidth || window.innerWidth;
      height = canvas.clientHeight || window.innerHeight;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const particles = buildLiquidGlassParticles(preset, width, height);
    let raf = 0;
    let last = performance.now();
    let energy = 0;
    let frame = 0;

    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      frame += 1;
      ctx.clearRect(0, 0, width, height);

      // Sample audio energy every few frames (deterministic fallback when no
      // analyser is attached, e.g. cross-origin YouTube streams).
      if (frame % 4 === 0) {
        const { energy: live } = audioDsp.readVisualizer(playing);
        energy += (live - energy) * 0.35;
      }

      for (const particle of particles) {
        advanceLiquidGlassParticle(particle, dt, width, height, energy, preset);
        const px = particle.x * width;
        const py = particle.y * height;
        const pulse = 0.75 + Math.sin(now / 700 + particle.phase) * 0.25;
        const radius = Math.max(0.4, particle.size * (1 + energy * preset.reactive * 0.7));
        const fill = resolveLiquidGlassParticleFill(preset, particle, energy);

        if (preset.particleMode === "ember" && particle.size > 1.8) {
          // Soft glow behind the larger embers.
          const glow = ctx.createRadialGradient(px, py, 0, px, py, radius * 5);
          glow.addColorStop(0, `rgba(${preset.particleColor}, ${(particle.alpha * 0.32).toFixed(3)})`);
          glow.addColorStop(1, `rgba(${preset.particleColor}, 0)`);
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(px, py, radius * 5, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.globalAlpha = pulse;
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      raf = window.requestAnimationFrame(draw);
    };

    raf = window.requestAnimationFrame(draw);
    window.addEventListener("resize", resize);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [preset, playing]);

  return (
    <div className="lg-layer" aria-hidden="true">
      {/* Layer 1 — dynamic background */}
      <div className="lg-layer__bg" style={backgroundStyle} />
      <div
        className="lg-layer__bg-glass"
        style={{ backdropFilter: "blur(46px) saturate(1.25)", WebkitBackdropFilter: "blur(46px) saturate(1.25)" }}
      />
      <div className="lg-layer__tint" style={{ background: preset.overlayTint }} />

      {/* Layer 2 — particles */}
      <canvas ref={canvasRef} className="lg-layer__canvas" />

      {/* Layer 3 — overlay effects (always pointer-events: none) */}
      <div
        className={`lg-layer__overlay${preset.effectClass ? ` ${preset.effectClass}` : ""}`}
        style={preset.overlayGradient ? { background: preset.overlayGradient } : undefined}
      />
      {preset.id === "dune" ? (
        <>
          <div className="lg-dune__dune lg-dune__dune--far" />
          <div className="lg-dune__dune lg-dune__dune--near" />
          <div className="lg-dune__sun" />
        </>
      ) : null}
      {preset.id === "dark-anime" ? (
        <>
          <div className="lg-berserk__crack" />
          <div className="lg-berserk__slash lg-berserk__slash--a" />
          <div className="lg-berserk__slash lg-berserk__slash--b" />
          <div className="lg-berserk__eye" />
        </>
      ) : null}
    </div>
  );
}

/** Lightweight hook: returns true only while the overlay is visible. */
export function useLiquidGlassActive(): boolean {
  const open = usePlayer((state) => state.nowPlayingOpen);
  return open;
}
