import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export interface StudioRendererBundle {
  renderer: THREE.WebGLRenderer;
  isSoftwareGl: boolean;
  maxAnisotropy: number;
}

export function detectSoftwareWebGL(): boolean {
  if (typeof document === "undefined") return true;
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2");
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function createStudioRenderer(width: number, height: number): StudioRendererBundle {
  const isSoftwareGl = detectSoftwareWebGL();
  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(Math.max(1, width), Math.max(1, height), false);
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.display = "block";

  return {
    renderer,
    isSoftwareGl,
    maxAnisotropy: renderer.capabilities.getMaxAnisotropy(),
  };
}

export function installStudioEnvironment(scene: THREE.Scene, renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRt = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRt.texture;
  pmrem.dispose();
  return envRt.texture;
}

export function scheduleAfterDraw(
  renderer: THREE.WebGLRenderer,
  cb: () => void,
  registerHandle: (id: number) => void,
): void {
  const gl = renderer.getContext() as WebGL2RenderingContext | null;
  if (!gl || typeof gl.fenceSync !== "function") {
    const id = window.setTimeout(cb, 80);
    registerHandle(id);
    return;
  }
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  let attempts = 0;
  const poll = () => {
    attempts += 1;
    const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
    if (state === gl.UNSIGNALED && attempts < 24) {
      const nextPoll = window.setTimeout(poll, 5);
      registerHandle(nextPoll);
    } else {
      if (sync) gl.deleteSync(sync);
      const nextTick = window.setTimeout(cb, 50);
      registerHandle(nextTick);
    }
  };
  const firstPoll = window.setTimeout(poll, 5);
  registerHandle(firstPoll);
}

export function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mat = (mesh as { material?: THREE.Material | THREE.Material[] }).material;
    if (Array.isArray(mat)) {
      for (const m of mat) disposeMaterial(m);
    } else if (mat) {
      disposeMaterial(mat);
    }
  });
}

function disposeMaterial(mat: THREE.Material): void {
  const anyMat = mat as unknown as Record<string, unknown>;
  for (const key of Object.keys(anyMat)) {
    const val = anyMat[key];
    if (val && typeof val === "object" && (val as THREE.Texture).isTexture) {
      (val as THREE.Texture).dispose();
    }
  }
  if ("uniforms" in mat && mat.uniforms && typeof mat.uniforms === "object") {
    const uniforms = mat.uniforms as Record<string, { value: unknown }>;
    for (const key of Object.keys(uniforms)) {
      const u = uniforms[key]?.value;
      if (u && typeof u === "object" && (u as THREE.Texture).isTexture) {
        (u as THREE.Texture).dispose();
      }
    }
  }
  mat.dispose();
}
