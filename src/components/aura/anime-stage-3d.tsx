import { useEffect, useRef } from "react";
import * as THREE from "three";
import { buildDuneScene } from "./three/dune-scene";
import {
  createStudioRenderer,
  disposeObjectTree,
  installStudioEnvironment,
  scheduleAfterDraw,
} from "./three/webgl-utils";

type StageMode = "dune" | "off";

declare global {
  interface Window {
    __BYMONTA_STAGE_3D?: {
      mode: StageMode;
      isSoftwareGl: boolean;
      frames: number;
    };
  }
}

export function AnimeStage3D({
  duneActive,
  playing,
  motionEnabled,
}: {
  duneActive: boolean;
  playing: boolean;
  motionEnabled: boolean;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const mode: StageMode = duneActive ? "dune" : "off";

  const modeRef = useRef<StageMode>(mode);
  const playingRef = useRef(playing);
  const motionRef = useRef(motionEnabled);
  const syncModeRef = useRef<(() => void) | null>(null);

  playingRef.current = playing;
  motionRef.current = motionEnabled;
  modeRef.current = mode;

  useEffect(() => {
    syncModeRef.current?.();
  }, [mode]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container || typeof window === "undefined") return;

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const { renderer, isSoftwareGl } = createStudioRenderer(width, height);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x160d05, 0.036);
    const envTex = installStudioEnvironment(scene, renderer);

    const camera = new THREE.PerspectiveCamera(44, Math.max(1, width) / Math.max(1, height), 0.1, 80);
    camera.position.set(0, 0.35, 6.2);
    camera.lookAt(0, -0.1, 0);

    const duneRig = buildDuneScene();
    scene.add(duneRig.group);

    const syncVisibility = () => {
      const m = modeRef.current;
      duneRig.group.visible = m === "dune";
      renderer.setClearColor(0x110a04, 1);
      if (window.__BYMONTA_STAGE_3D) {
        window.__BYMONTA_STAGE_3D.mode = m;
      }
    };
    syncModeRef.current = syncVisibility;
    syncVisibility();

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const pointer = { x: 0, y: 0 };
    const onPointerMove = (e: PointerEvent) => {
      pointer.x = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
      pointer.y = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const resize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      const aspect = Math.max(0.4, w / Math.max(1, h));
      camera.aspect = aspect;
      camera.position.z = aspect < 1.1 ? 6.2 + (1.1 - aspect) * 4.8 : 6.2;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(Math.max(1, w), Math.max(1, h), false);
    };
    resize();
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    window.addEventListener("resize", resize);

    let rafId = 0;
    let timerId = 0;
    let disposed = false;
    let frames = 0;
    let lastNow = performance.now();
    let elapsed = 0;

    window.__BYMONTA_STAGE_3D = {
      mode: modeRef.current,
      isSoftwareGl,
      frames: 0,
    };

    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (timerId) {
        window.clearTimeout(timerId);
        timerId = 0;
      }
    };

    const tick = () => {
      if (disposed || document.hidden || modeRef.current === "off") return;

      const now = performance.now();
      const rawDt = Math.min(0.1, Math.max(0.004, (now - lastNow) * 0.001));
      lastNow = now;

      const reduced =
        !motionRef.current || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const dt = reduced ? 0 : rawDt;
      elapsed += dt;

      const targetCamX = pointer.x * 0.34;
      const targetCamY = 0.35 - pointer.y * 0.18;
      camera.position.x = THREE.MathUtils.damp(camera.position.x, targetCamX, 4.2, rawDt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, targetCamY, 4.2, rawDt);
      camera.lookAt(0, -0.1, 0);

      duneRig.update(elapsed, rawDt, playingRef.current, pointer.x, pointer.y);

      renderer.render(scene, camera);
      frames += 1;
      if (window.__BYMONTA_STAGE_3D) {
        window.__BYMONTA_STAGE_3D.frames = frames;
      }

      if (isSoftwareGl) {
        scheduleAfterDraw(renderer, tick, (id) => {
          timerId = id;
        });
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const startOrWake = () => {
      stopLoop();
      if (disposed || document.hidden || modeRef.current === "off") return;
      lastNow = performance.now();
      tick();
    };

    const onVisibility = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startOrWake();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    const prevSync = syncModeRef.current;
    syncModeRef.current = () => {
      prevSync?.();
      startOrWake();
    };

    startOrWake();

    return () => {
      disposed = true;
      stopLoop();
      resizeObserver.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("visibilitychange", onVisibility);
      syncModeRef.current = null;
      delete window.__BYMONTA_STAGE_3D;
      disposeObjectTree(scene);
      envTex.dispose();
      renderer.dispose();
      container.innerHTML = "";
    };
    // Mount Three.js renderer once and drive updates via refs per threejs/SKILL.md
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={mountRef}
      data-testid="stage-3d-root"
      data-stage-mode={mode}
      className="fixed inset-0 z-0 w-full h-full pointer-events-none"
      aria-hidden="true"
    />
  );
}
