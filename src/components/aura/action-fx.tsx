import { useEffect, useRef, useState } from "react";
import { Heart } from "lucide-react";
import { usePlayer } from "@/lib/player";
import { usePrefs } from "@/lib/prefs";

type FxKind = "shockwave" | "heart" | "slash" | "aura";

export function ActionFxOverlay() {
  const motion = usePrefs((s) => s.motion);
  const likedCount = usePrefs((s) => s.liked.length);
  const themeId = usePrefs((s) => s.themeId);
  const animeStageOpen = usePlayer((s) => s.animeStageOpen);
  const currentIndex = usePlayer((s) => s.currentIndex);

  const [fx, setFx] = useState<{ id: number; kind: FxKind } | null>(null);
  const mountedRef = useRef(false);
  const prevLikedRef = useRef(likedCount);
  const prevIndexRef = useRef(currentIndex);
  const prevStageRef = useRef(animeStageOpen);
  const prevThemeRef = useRef(themeId);
  const seqRef = useRef(0);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    if (!motion) return;

    let kind: FxKind | null = null;
    if (animeStageOpen && !prevStageRef.current) {
      kind = "shockwave";
    } else if (likedCount > prevLikedRef.current) {
      kind = "heart";
    } else if (currentIndex !== prevIndexRef.current && currentIndex >= 0) {
      kind = "slash";
    } else if (themeId !== prevThemeRef.current) {
      kind = "aura";
    }

    prevLikedRef.current = likedCount;
    prevIndexRef.current = currentIndex;
    prevStageRef.current = animeStageOpen;
    prevThemeRef.current = themeId;

    if (!kind) return;
    const id = ++seqRef.current;
    setFx({ id, kind });
    const timer = window.setTimeout(() => {
      setFx((curr) => (curr?.id === id ? null : curr));
    }, 560);
    return () => window.clearTimeout(timer);
  }, [motion, likedCount, currentIndex, animeStageOpen, themeId]);

  if (!fx || !motion) return null;

  return (
    <div key={fx.id} className="action-fx-layer" aria-hidden="true">
      {fx.kind === "shockwave" ? <span className="action-fx-shockwave" /> : null}
      {fx.kind === "heart" ? (
        <span className="action-fx-heart">
          <Heart className="w-8 h-8 fill-current" />
        </span>
      ) : null}
      {fx.kind === "slash" ? <span className="action-fx-slash" /> : null}
      {fx.kind === "aura" ? <span className="action-fx-aura" /> : null}
    </div>
  );
}
