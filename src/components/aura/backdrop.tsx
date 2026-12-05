import { artwork } from "@/lib/media";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";
import { getThemePreset, resolvePresetAccent } from "@/lib/ytm-themes";

const SCENES = new Set(["bruma", "nocturno", "brasa", "niebla", "marea", "image"]);

export function Backdrop() {
  const scene = usePrefs((state) => state.scene);
  const imageUrl = usePrefs((state) => state.imageUrl);
  const bgImageBlur = usePrefs((state) => state.bgImageBlur);
  const bgImageOpacity = usePrefs((state) => state.bgImageOpacity);
  const themeId = usePrefs((state) => state.themeId);
  const themeMode = usePrefs((state) => state.themeMode);
  const animBg = usePrefs((state) => state.animBg);
  const bgSpeed = usePrefs((state) => state.bgSpeed);
  const bgBrightness = usePrefs((state) => state.bgBrightness);
  const flatBg = usePrefs((state) => state.flatBg);
  const flatBgColor = usePrefs((state) => state.flatBgColor);
  const pulseWithMusic = usePrefs((state) => state.pulseWithMusic);
  const motion = usePrefs((state) => state.motion);
  const playing = usePlayer((state) => state.playing);
  const track = useCurrentTrack();

  const preset = getThemePreset(themeId);
  const isLight =
    themeMode === "light" ||
    (themeMode === "system" && typeof window !== "undefined" && !window.matchMedia("(prefers-color-scheme: dark)").matches);

  // 1. User explicitly chose a Custom Background Photo (preserved feature!)
  const safeScene = SCENES.has(scene) ? scene : "nocturno";
  if (safeScene === "image" && imageUrl) {
    return (
      <div
        className="scene scene-image"
        style={{
          backgroundImage: `url(${JSON.stringify(imageUrl)})`,
          filter: `blur(${bgImageBlur}px) brightness(${Math.max(0.25, bgImageOpacity / 100)})`,
          transform: bgImageBlur > 0 ? "scale(1.05)" : undefined,
        }}
      />
    );
  }

  // 2. Flat solid color override from Appearance settings
  if (flatBg) {
    return (
      <div
        className="scene"
        style={{
          background: isLight ? "#f3f4f7" : flatBgColor,
          animation: "none",
        }}
      />
    );
  }

  // 3. Kawarp / Cover Fullbleed / Cover Static when a theme uses it & track artwork exists
  const coverUrl = track ? artwork(track) : null;
  const speedSecs = Math.max(8, Math.round(26 / Math.max(0.25, bgSpeed)));

  if (preset.bgMode === "kawarp" && coverUrl && animBg && motion) {
    const pulseScale = pulseWithMusic && playing ? 1.03 : 1;
    return (
      <div
        className="kawarp-bg"
        style={{
          filter: `brightness(${isLight ? Math.min(1.15, bgBrightness + 0.2) : bgBrightness}) saturate(${preset.bgSaturation})`,
          transform: `scale(${pulseScale})`,
          transition: "transform 450ms ease",
        }}
        aria-hidden="true"
      >
        <div
          className="kawarp-blob b1"
          style={{
            backgroundImage: `url(${JSON.stringify(coverUrl)})`,
            animationDuration: `${speedSecs}s`,
          }}
        />
        <div
          className="kawarp-blob b2"
          style={{
            backgroundImage: `url(${JSON.stringify(coverUrl)})`,
            animationDuration: `${Math.round(speedSecs * 1.25)}s`,
          }}
        />
        <div
          className="kawarp-blob b3"
          style={{
            backgroundImage: `url(${JSON.stringify(coverUrl)})`,
            animationDuration: `${Math.round(speedSecs * 0.85)}s`,
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background: isLight
              ? `rgba(244,245,248,${Math.max(0.45, 0.86 - (preset.pageDim ?? 0.35) * 0.3)})`
              : `rgba(8,8,11,${Math.min(0.88, Math.max(0.42, preset.pageDim ?? 0.65))})`,
          }}
        />
      </div>
    );
  }

  if ((preset.bgMode === "cover_fullbleed" || preset.bgMode === "cover_static") && coverUrl) {
    return (
      <div
        className="scene scene-image"
        style={{
          backgroundImage: `url(${JSON.stringify(coverUrl)})`,
          filter: `blur(${preset.bgMode === "cover_static" ? 42 : 18}px) brightness(${Math.max(0.25, bgBrightness * (isLight ? 1.05 : 0.6))}) saturate(${preset.bgSaturation})`,
          transform: "scale(1.12)",
        }}
      />
    );
  }

  if (preset.bgMode === "accent_gradient") {
    const accent = resolvePresetAccent(preset, isLight);
    return (
      <div
        className="scene"
        style={{
          backgroundImage: isLight
            ? `linear-gradient(135deg, #f3f4f8 0%, color-mix(in oklab, ${accent} 18%, #ffffff) 60%, #eaecf2 100%)`
            : `linear-gradient(135deg, #09090d 0%, color-mix(in oklab, ${accent} 28%, #09090d) 55%, #0e0e14 100%)`,
          animation: animBg && motion ? undefined : "none",
        }}
      />
    );
  }

  const mode = safeScene === "image" ? "nocturno" : safeScene;
  return (
    <div
      className={`scene scene-${mode}`}
      style={{
        filter: isLight ? "invert(0.92) hue-rotate(180deg) brightness(1.06)" : `brightness(${bgBrightness})`,
        animation: animBg && motion ? undefined : "none",
      }}
    />
  );
}
