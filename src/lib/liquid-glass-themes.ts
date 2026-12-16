import type { PlayerLayoutStyle } from "./types";

/**
 * Fully self-contained "Liquid Glass" themes for the Ahora suena overlay.
 *
 * Every preset is composed of three independent layers:
 *  1. `background` — a dynamic base built from the current cover art or an
 *     optional muted video. It never downloads a heavy asset on its own.
 *  2. `particles`  — a Canvas 2D particle system (no external dependency).
 *  3. `overlay`    — a CSS/SVG layer rendered above everything with
 *     `pointer-events: none`, so it never blocks the controls.
 *
 * The presets are intentionally data-driven: adding a new theme only requires
 * a new entry here, not new React components.
 */
export type LiquidGlassThemeId = "dune" | "dark-anime";

export type LiquidGlassParticle = {
  /** Normalized horizontal position (0..1). */
  x: number;
  /** Normalized vertical position (0..1). */
  y: number;
  /** Radius in CSS pixels. */
  size: number;
  /** Drift speed multiplier. */
  speed: number;
  /** Drift angle in radians. */
  angle: number;
  /** Opacity multiplier. */
  alpha: number;
  /** Optional pulse phase. */
  phase: number;
};

export type LiquidGlassThemePreset = {
  id: LiquidGlassThemeId;
  name: string;
  description: string;
  creators: string[];
  /** Main accent color used for particles and glass highlights. */
  accent: string;
  /** Secondary color for gradients / trails. */
  accentSecondary: string;
  /** Base background gradient (two or more CSS colors). */
  background: string;
  /** Overlay tint applied above the dynamic background. */
  overlayTint: string;
  /** Overlay CSS gradient (or `null` when the preset uses SVG only). */
  overlayGradient: string | null;
  /** Number of particles drawn on the Canvas layer. */
  particleCount: number;
  /** Particle color. */
  particleColor: string;
  /** Particle rendering mode. */
  particleMode: "sand" | "ember" | "ash";
  /** Whether the background should react to the audio energy. */
  reactive: number;
  /** Extra CSS class applied to the glass panels inside the overlay. */
  glassClass: string;
  /** Accent for the top-level controls. */
  controlColor: string;
  /** Player layout hint used by the shell for this theme. */
  playerLayout?: Exclude<PlayerLayoutStyle, "theme">;
  /** Optional effect class rendered in the overlay layer. */
  effectClass: string | null;
  /** Whether this theme prefers the muted official video as background. */
  prefersVideoBackground: boolean;
};

export const LIQUID_GLASS_THEMES: readonly LiquidGlassThemePreset[] = [
  {
    id: "dune",
    name: "Dune · Desierto",
    description:
      "Arena dorada, dunas de cristal y partículas de polvo suspendidas. Fondo dinámico con la portada y brillo líquido cálido.",
    creators: ["BY MONTA Studio"],
    accent: "#f6b94b",
    accentSecondary: "#c96f1b",
    background:
      "radial-gradient(120% 90% at 18% 8%, rgba(255, 214, 128, 0.42), transparent 58%), radial-gradient(110% 80% at 86% 82%, rgba(180, 84, 22, 0.44), transparent 62%), linear-gradient(155deg, #2a1607 0%, #120904 52%, #070402 100%)",
    overlayTint: "rgba(255, 196, 96, 0.08)",
    overlayGradient:
      "radial-gradient(85% 60% at 50% 108%, rgba(255, 190, 90, 0.22), transparent 72%)",
    particleCount: 130,
    particleColor: "255, 211, 128",
    particleMode: "sand",
    reactive: 0.72,
    glassClass: "lg-glass--dune",
    controlColor: "#ffe0a3",
    playerLayout: "vinyl_stage",
    effectClass: "lg-effect--dune",
    prefersVideoBackground: false,
  },
  {
    id: "dark-anime",
    name: "Dark Anime · Berserk",
    description:
      "Negro carmesí, brasas rojas y una grieta de impacto sobre cristal líquido. Tono intenso para sesiones largas.",
    creators: ["BY MONTA Studio"],
    accent: "#ef4444",
    accentSecondary: "#7f1d1d",
    background:
      "radial-gradient(115% 85% at 74% 12%, rgba(220, 38, 38, 0.38), transparent 56%), radial-gradient(120% 95% at 12% 88%, rgba(69, 10, 10, 0.72), transparent 66%), linear-gradient(160deg, #170406 0%, #0c0203 52%, #050102 100%)",
    overlayTint: "rgba(239, 68, 68, 0.1)",
    overlayGradient:
      "radial-gradient(70% 52% at 50% 44%, transparent 38%, rgba(127, 29, 29, 0.36) 100%)",
    particleCount: 150,
    particleColor: "255, 96, 82",
    particleMode: "ember",
    reactive: 0.92,
    glassClass: "lg-glass--berserk",
    controlColor: "#ffb4aa",
    playerLayout: "capsule_float",
    effectClass: "lg-effect--berserk",
    prefersVideoBackground: true,
  },
] as const;

export function getLiquidGlassTheme(id: string | null | undefined): LiquidGlassThemePreset {
  return LIQUID_GLASS_THEMES.find((theme) => theme.id === id) ?? LIQUID_GLASS_THEMES[0]!;
}

export function isLiquidGlassThemeId(value: unknown): value is LiquidGlassThemeId {
  return typeof value === "string" && LIQUID_GLASS_THEMES.some((theme) => theme.id === value);
}

/**
 * Deterministic pseudo-random generator so particle layouts stay stable
 * between renders and do not "jump" every time the theme changes.
 */
export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

export function buildLiquidGlassParticles(
  preset: LiquidGlassThemePreset,
  width: number,
  height: number,
): LiquidGlassParticle[] {
  const random = createSeededRandom(
    preset.id === "dune" ? 0x5eedd00d : 0xbeef5eed,
  );
  const count = Math.max(
    24,
    Math.min(220, Math.round(preset.particleCount * Math.min(1.35, Math.max(0.55, (width * height) / 1_600_000)))),
  );
  const particles: LiquidGlassParticle[] = [];
  for (let i = 0; i < count; i += 1) {
    const mode = preset.particleMode;
    const sizeBase = mode === "ember" ? 0.8 + random() * 2.4 : 0.6 + random() * 1.8;
    particles.push({
      x: random(),
      y: random(),
      size: sizeBase * Math.max(0.7, Math.min(1.6, width / 1280)),
      speed:
        mode === "sand"
          ? 0.08 + random() * 0.22
          : mode === "ember"
            ? 0.16 + random() * 0.55
            : 0.05 + random() * 0.16,
      angle:
        mode === "sand"
          ? -Math.PI / 2 + (random() - 0.5) * 0.9
          : mode === "ember"
            ? -Math.PI / 2 + (random() - 0.5) * 1.6
            : (random() - 0.5) * Math.PI,
      alpha: 0.22 + random() * 0.68,
      phase: random() * Math.PI * 2,
    });
  }
  return particles;
}

/** Moves a particle one step and wraps it around the viewport. */
export function advanceLiquidGlassParticle(
  particle: LiquidGlassParticle,
  dt: number,
  width: number,
  height: number,
  energy: number,
  preset: LiquidGlassThemePreset,
): void {
  const mode = preset.particleMode;
  const boost = 1 + energy * preset.reactive * 1.6;
  if (mode === "sand") {
    particle.x += Math.cos(particle.angle) * particle.speed * dt * boost * 0.22;
    particle.y += Math.abs(Math.sin(particle.angle)) * particle.speed * dt * boost * 0.34;
    particle.angle += Math.sin(performance.now() / 1200 + particle.phase) * 0.00035;
  } else if (mode === "ember") {
    particle.x += Math.cos(particle.angle) * particle.speed * dt * boost * 0.32;
    particle.y -= Math.abs(Math.sin(particle.angle) + 0.55) * particle.speed * dt * boost * 0.42;
    particle.angle += Math.sin(performance.now() / 900 + particle.phase) * 0.0016;
  } else {
    particle.x += Math.cos(particle.angle) * particle.speed * dt * boost * 0.16;
    particle.y += Math.sin(particle.angle) * particle.speed * dt * boost * 0.16;
  }

  if (particle.x < -0.05) particle.x = 1.05;
  if (particle.x > 1.05) particle.x = -0.05;
  if (particle.y < -0.08) particle.y = 1.08;
  if (particle.y > 1.08) particle.y = -0.08;
  void width;
  void height;
}

/** Computes the Canvas fill style for a particle based on the preset mode. */
export function resolveLiquidGlassParticleFill(
  preset: LiquidGlassThemePreset,
  particle: LiquidGlassParticle,
  energy: number,
): string {
  const rgb = preset.particleColor;
  if (preset.particleMode === "ember") {
    const glow = Math.min(1, particle.alpha + energy * 0.45);
    return `rgba(${rgb}, ${(glow * 0.9).toFixed(3)})`;
  }
  if (preset.particleMode === "ash") {
    return `rgba(${rgb}, ${(particle.alpha * 0.55).toFixed(3)})`;
  }
  return `rgba(${rgb}, ${(particle.alpha * 0.78).toFixed(3)})`;
}
