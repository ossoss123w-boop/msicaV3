import * as THREE from "three";

export interface DuneSceneRig {
  group: THREE.Group;
  update: (elapsed: number, dt: number, playing: boolean, pointerX: number, pointerY: number) => void;
}

const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();

export function buildDuneScene(): DuneSceneRig {
  const group = new THREE.Group();
  group.name = "duneAmberStage";

  // 1. Warm desert atmosphere lighting
  const hemiLight = new THREE.HemisphereLight(0xf6ad55, 0x1a0e05, 0.95);
  group.add(hemiLight);

  const sunKey = new THREE.DirectionalLight(0xffcf82, 2.1);
  sunKey.position.set(4.5, 5.2, -3.5);
  group.add(sunKey);

  // 2. Amber Horizon Volumetric Backdrop Dome
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vWorldPos;
      void main() {
        vec3 dir = normalize(vWorldPos);
        vec3 sunPos = normalize(vec3(0.28, 0.34, -0.9));
        float sunGlow = pow(max(0.0, dot(dir, sunPos)), 4.5);
        float horiz = exp(-abs(dir.y + 0.08) * 3.8);
        vec3 deepUmber = vec3(0.045, 0.025, 0.01);
        vec3 amberGlow = vec3(0.72, 0.38, 0.09);
        vec3 goldSun = vec3(0.98, 0.72, 0.32);
        vec3 col = mix(deepUmber, amberGlow, horiz * 0.72);
        col += goldSun * sunGlow * (0.48 + 0.06 * sin(uTime * 0.9));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(26, 28, 20), skyMat);
  group.add(skyDome);

  // 3. Sweeping Sculpted Desert Dunes (foreground + distant ridge)
  const duneGeo = new THREE.PlaneGeometry(24, 12, 48, 24);
  duneGeo.rotateX(-Math.PI / 2);
  const posAttr = duneGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i += 1) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const ridge = Math.sin(x * 0.42 + z * 0.35) * 0.65 + Math.cos(x * 0.18 - z * 0.5) * 0.55;
    posAttr.setY(i, ridge - 2.35 - Math.abs(z) * 0.04);
  }
  duneGeo.computeVertexNormals();

  const duneMat = new THREE.MeshStandardMaterial({
    color: 0x2b1707,
    roughness: 0.88,
    metalness: 0.06,
  });
  const duneTerrain = new THREE.Mesh(duneGeo, duneMat);
  duneTerrain.position.set(0, 0, -2.5);
  group.add(duneTerrain);

  // 4. Diagonal Volumetric Golden Sun Shafts
  const shaftMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        float vert = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.1, vUv.y);
        float edge = sin(vUv.x * 3.14159);
        float drift = 0.82 + 0.18 * sin(uTime * 0.8 + vUv.y * 4.0);
        float alpha = pow(edge, 1.9) * vert * drift * 0.14;
        gl_FragColor = vec4(0.95, 0.64, 0.22, alpha);
      }
    `,
  });

  for (let s = 0; s < 3; s += 1) {
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 10.5), shaftMat);
    shaft.position.set(-1.2 + s * 2.1, 1.3, -4.5 - s * 0.4);
    shaft.rotation.z = -0.38;
    group.add(shaft);
  }

  // 5. Instanced Drifting Golden Sand Motes (fine delicate sparkles)
  const moteCount = 90;
  const moteGeo = new THREE.DodecahedronGeometry(0.011, 0);
  const moteMat = new THREE.MeshBasicMaterial({
    color: 0xffdca0,
    transparent: true,
    opacity: 0.46,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const moteMesh = new THREE.InstancedMesh(moteGeo, moteMat, moteCount);
  moteMesh.frustumCulled = false;

  const motes = Array.from({ length: moteCount }, (_, idx) => ({
    x: (Math.random() - 0.5) * 11,
    y: -2.2 + Math.random() * 6.5,
    z: (Math.random() - 0.5) * 6.5 - 0.8,
    vx: 0.12 + Math.random() * 0.22,
    vy: 0.04 + Math.random() * 0.16,
    phase: idx * 0.37,
    scale: 0.55 + Math.random() * 0.85,
  }));

  const _color = new THREE.Color();
  for (let i = 0; i < moteCount; i += 1) {
    _color.setHSL(0.085 + Math.random() * 0.03, 0.88, 0.62 + Math.random() * 0.22);
    moteMesh.setColorAt(i, _color);
  }
  if (moteMesh.instanceColor) moteMesh.instanceColor.needsUpdate = true;
  group.add(moteMesh);

  return {
    group,
    update(elapsed, dt, playing, pointerX, pointerY) {
      const rate = playing ? 1.0 : 0.45;
      const t = elapsed * rate;
      skyMat.uniforms.uTime.value = elapsed;
      shaftMat.uniforms.uTime.value = t;
      duneTerrain.rotation.y = THREE.MathUtils.damp(duneTerrain.rotation.y, pointerX * 0.04, 3.0, dt);
      duneTerrain.rotation.x = THREE.MathUtils.damp(duneTerrain.rotation.x, pointerY * 0.02, 3.0, dt);

      for (let i = 0; i < moteCount; i += 1) {
        const m = motes[i];
        m.x += m.vx * dt * rate;
        m.y += (m.vy + Math.sin(t * 0.8 + m.phase) * 0.04) * dt * rate;
        if (m.x > 5.8) m.x = -5.8;
        if (m.y > 4.2) m.y = -2.2;

        _pos.set(m.x, m.y, m.z);
        _euler.set(t * 0.5 + m.phase, t * 0.35 + m.phase, 0);
        _quat.setFromEuler(_euler);
        const s = m.scale * (0.85 + Math.sin(t * 1.6 + m.phase) * 0.2);
        _scale.set(s, s, s);
        _mat4.compose(_pos, _quat, _scale);
        moteMesh.setMatrixAt(i, _mat4);
      }
      moteMesh.instanceMatrix.needsUpdate = true;
    },
  };
}
