import { useEffect, useRef } from "react";
import { resolveAnimeVideoClip } from "@/lib/anime-clips";
import { loadCustomBgImage } from "@/lib/local-library";
import { artwork } from "@/lib/media";
import { useCurrentTrack, usePlayer } from "@/lib/player";
import { CUSTOM_BG_IDB_KEY, usePrefs } from "@/lib/prefs";
import { getThemePreset, resolvePresetAccent } from "@/lib/ytm-themes";

const SCENES = new Set(["bruma", "nocturno", "brasa", "niebla", "marea", "image"]);

function AnimeVideoStage({ clipId }: { clipId: string; playing?: boolean; motionEnabled?: boolean }) {
  const clip = resolveAnimeVideoClip(clipId);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = true;
    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {
        /* ignore autoplay rejection in restricted environments */
      });
    }
  }, [clip.src]);

  return (
    <div
      className="fixed inset-0 z-0 w-full h-full overflow-hidden pointer-events-none"
      style={{ background: clip.bg }}
      aria-hidden="true"
    >
      <video
        ref={videoRef}
        key={clip.src}
        src={clip.src}
        autoPlay
        loop
        muted
        playsInline
        disablePictureInPicture
        controls={false}
        preload="metadata"
        data-testid="anime-stage-video"
        data-clip-id={clip.id}
        className="w-full h-full object-contain"
      />
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            "radial-gradient(circle at 52% 45%, transparent 45%, rgba(4, 6, 14, 0.6) 100%)",
        }}
      />
    </div>
  );
}

export function Backdrop() {
  const scene = usePrefs((state) => state.scene);
  const imageUrl = usePrefs((state) => state.imageUrl);
  const bgImageBlur = usePrefs((state) => state.bgImageBlur);
  const bgImageOpacity = usePrefs((state) => state.bgImageOpacity);
  const themeId = usePrefs((state) => state.themeId);
  const animeVideoClipId = usePrefs((state) => state.animeVideoClipId);
  const themeMode = usePrefs((state) => state.themeMode);
  const animBg = usePrefs((state) => state.animBg);
  const bgSpeed = usePrefs((state) => state.bgSpeed);
  const bgBrightness = usePrefs((state) => state.bgBrightness);
  const flatBg = usePrefs((state) => state.flatBg);
  const flatBgColor = usePrefs((state) => state.flatBgColor);
  const pulseWithMusic = usePrefs((state) => state.pulseWithMusic);
  const motion = usePrefs((state) => state.motion);
  const playing = usePlayer((state) => state.playing);
  const animeStageOpen = usePlayer((state) => state.animeStageOpen);
  const track = useCurrentTrack();

  useEffect(() => {
    if (imageUrl !== CUSTOM_BG_IDB_KEY) return;
    let active = true;
    void loadCustomBgImage().then((dataUrl) => {
      if (!active) return;
      if (dataUrl) {
        usePrefs.getState().setImageUrl(dataUrl);
      } else if (usePrefs.getState().scene === "image") {
        usePrefs.getState().updatePrefs({ imageUrl: null, scene: "nocturno" });
      }
    });
    return () => {
      active = false;
    };
  }, [imageUrl]);

  const preset = getThemePreset(themeId);
  const isLight =
    themeMode === "light" ||
    (themeMode === "system" && typeof window !== "undefined" && !window.matchMedia("(prefers-color-scheme: dark)").matches);

  const safeScene = SCENES.has(scene) ? scene : "nocturno";

  // 1. Active Bombo Visual Stage: lightweight 60fps Canvas 2D scenes
  if (animeStageOpen) {
    return <AnimeVideoStage clipId={animeVideoClipId} playing={playing} motionEnabled={motion && animBg} />;
  }

  // 2. User explicitly chose a Custom Background Photo (preserved feature!)
  if (safeScene === "image" && imageUrl && imageUrl !== CUSTOM_BG_IDB_KEY) {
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

  const animatedThemeFx =
    animBg &&
    motion &&
    (preset.id === "winter-snowfall" ||
      preset.id === "cosmos-starfield" ||
      preset.id === "aurora-borealis" ||
      preset.id === "tokyo-rain");

  if (preset.bgMode === "accent_gradient") {
    const accent = resolvePresetAccent(preset, isLight);
    const base = isLight ? preset.solidLight : preset.solid;
    return (
      <div
        className="scene overflow-hidden"
        style={{
          background: isLight
            ? `radial-gradient(circle at 22% 18%, color-mix(in oklab, ${accent} 16%, transparent), transparent 56%), linear-gradient(145deg, ${base} 0%, color-mix(in oklab, ${accent} 10%, ${base}) 100%)`
            : `radial-gradient(circle at 22% 16%, color-mix(in oklab, ${accent} 22%, transparent), transparent 54%), linear-gradient(155deg, ${base} 0%, color-mix(in oklab, ${accent} 10%, ${base}) 62%, #06070a 100%)`,
          filter: isLight ? undefined : `brightness(${bgBrightness})`,
          animation: "none",
        }}
      >
        {animatedThemeFx ? <div className={`theme-fx theme-fx-${preset.id}`} aria-hidden="true" /> : null}
      </div>
    );
  }

  return (
    <div
      className="scene"
      style={{
        background: isLight ? preset.solidLight : preset.solid,
        filter: isLight ? undefined : `brightness(${bgBrightness})`,
        animation: "none",
      }}
    />
  );
}
