import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { GPUComputationRenderer, type Variable } from 'three/addons/misc/GPUComputationRenderer.js';
import { G } from '../render/globals';
import { NOISE_GLSL } from '../render/glsl';
import { ISLAND_RADIUS, streamExits, STREAMS, WATER_LEVEL } from './terrainShape';
import { profileAtAngle, undersideRadiusAt } from './island';
import { inkMaskBlending, WATER_CUT, WATER_LOOK_GLSL, waterLookUniforms } from './waterLook';
import type { Sky } from './sky';

/**
 * The waterfalls: the streams simply keep going over the rim.
 *
 *  - The CURTAIN is the stream's own surface carried on: every column of it
 *    starts exactly where the water surface ends and follows a physically
 *    integrated path (gravity, air drag, sliding along the earth where it
 *    touches it). It is shaded with the very same water look, and its foam
 *    lines are the stream's foam lines carried along with the water — so
 *    stream and fall are one body of water. Lower down it whitens, frays at
 *    the edges, breaks into ribbons and vanishes in the haze.
 *  - PARTICLES (GPU, same release and physics) add the falling foam streaks,
 *    spray where the water hits the earth, and the mist it dissolves into.
 */
const SIZE = 128; // 16384 particles
const MAX_AGE = 7.0;
/** Speed of the water as it leaves the rim (m/s), matching the stream's flow. */
const V0 = 1.4;
const DRAG = 0.012;

/** Where and how each stream leaves the island. */
interface Lip {
  centre: Vector3;
  dir: Vector3;
  side: Vector3;
  halfWidth: number;
  streamWidth: number;
}

function lips(): Lip[] {
  return streamExits().map((e, i) => {
    const dir = new Vector3(e.dx, 0, e.dz).normalize();
    // the point on the stream's centre line where the water surface ends
    const ex = new Vector3(e.x, WATER_LEVEL, e.z);
    const b = ex.x * dir.x + ex.z * dir.z;
    const c = ex.x * ex.x + ex.z * ex.z - WATER_CUT * WATER_CUT;
    const disc = Math.sqrt(Math.max(0, b * b - c));
    const t = Math.abs(-b + disc) < Math.abs(-b - disc) ? -b + disc : -b - disc;
    return {
      centre: ex.addScaledVector(dir, t),
      dir,
      side: new Vector3(-dir.z, 0, dir.x),
      halfWidth: e.halfWidth,
      streamWidth: STREAMS[i].width,
    };
  });
}

/** Start of the water at `k` (-1..1 across the stream): on the cut, with the stream's velocity. */
function release(l: Lip, k: number): { p: Vector3; v: Vector3 } {
  const p = l.centre.clone().addScaledVector(l.side, k * l.halfWidth);
  const r = Math.hypot(p.x, p.z);
  p.x *= WATER_CUT / r;
  p.z *= WATER_CUT / r;
  p.y = WATER_LEVEL;
  const v = l.dir.clone().multiplyScalar(V0 * (1 - 0.3 * k * k)).addScaledVector(l.side, k * 0.25);
  return { p, v };
}

// ------------------------------------------------------------ GPU particles
const STEP_GLSL = /* glsl */ `
uniform float uDt;
uniform float uTime;
uniform float uRim;
uniform float uCut;
uniform vec3 uLip[2];
uniform vec3 uDir[2];
uniform float uHalfW[2];
uniform vec2 uProfileA[20];
uniform vec2 uProfileB[20];

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 hash3(vec2 p, float t) { return vec3(hash(p + t), hash(p + t * 1.3 + 7.1), hash(p + t * 0.7 + 13.7)); }

float rockRadius(float y, float sel, out float slope) {
  float d = -y;
  slope = 0.0;
  if (d < uProfileA[0].x) return uRim + 0.2;
  for (int i = 0; i < 19; i++) {
    vec2 a = sel < 0.5 ? uProfileA[i] : uProfileB[i];
    vec2 b = sel < 0.5 ? uProfileA[i + 1] : uProfileB[i + 1];
    if (d >= a.x && d <= b.x) {
      slope = (b.y - a.y) / max(b.x - a.x, 1e-3);
      return mix(a.y, b.y, (d - a.x) / max(b.x - a.x, 1e-3));
    }
  }
  return 0.0;
}

vec3 turb(vec3 p, float t) {
  return vec3(sin(p.y * 0.9 + t * 1.7 + p.z * 0.4), 0.0, cos(p.y * 0.8 - t * 1.3 + p.x * 0.4));
}

void stepParticle(vec2 uv, inout vec4 P, inout vec4 V) {
  vec3 p = P.xyz;
  vec3 v = V.xyz;
  float age = P.w + uDt;
  float kind = V.w;
  float sel = mod(floor(uv.x * ${SIZE}.0) + floor(uv.y * ${SIZE}.0), 2.0);
  vec3 lip = sel < 0.5 ? uLip[0] : uLip[1];
  vec3 dir = sel < 0.5 ? uDir[0] : uDir[1];
  float hw = sel < 0.5 ? uHalfW[0] : uHalfW[1];
  vec3 side = vec3(-dir.z, 0.0, dir.x);
  bool waiting = age < 0.0;
  if (!waiting && (P.w < 0.0 || age > ${MAX_AGE.toFixed(1)} || p.y < -140.0)) {
    // released exactly like the curtain: on the cut, with the stream's speed
    vec3 r = hash3(uv * 91.7, uTime);
    float k = r.x * 2.0 - 1.0;
    p = lip + side * k * hw;
    p.xz *= uCut / length(p.xz);
    p.y = ${WATER_LEVEL.toFixed(2)};
    v = dir * ${V0.toFixed(2)} * (1.0 - 0.3 * k * k) * (0.92 + 0.16 * r.y) + side * k * 0.25;
    age = 0.0;
    kind = 0.0;
  }
  if (!waiting) {
    v.y -= 9.81 * uDt;
    float sp = length(v);
    v -= v * sp * (kind > 0.5 ? 0.06 : ${DRAG.toFixed(3)}) * uDt;
    v += turb(p, uTime) * min(max(0.0, -p.y) * 0.05, 1.6) * uDt;
    p += v * uDt;
    float slope;
    float rr = rockRadius(p.y, sel, slope);
    float rad = length(p.xz);
    if (p.y < -0.75 && rr > 0.0 && rad < rr + 0.05) {
      vec3 n = normalize(vec3(p.x / max(rad, 1e-3), slope, p.z / max(rad, 1e-3)));
      p.xz = p.xz / max(rad, 1e-3) * (rr + 0.055);
      float vn = dot(v, n);
      if (vn < 0.0) {
        vec3 vt = v - vn * n;
        if (-vn > 2.2) {
          vec3 r = hash3(uv * 17.3, uTime);
          v = vt * 0.45 + n * (-vn * (0.25 + 0.35 * r.x)) + side * (r.y - 0.5) * 1.5;
          kind = 1.0;
        } else {
          v = vt * 0.985;
        }
      }
    }
  }
  P = vec4(p, age);
  V = vec4(v, kind);
}
`;

export class Waterfalls {
  readonly group = new Group();
  private gpu: GPUComputationRenderer;
  private posVar: Variable;
  private velVar: Variable;
  private drawMat: ShaderMaterial;

  constructor(renderer: WebGLRenderer, sky: Sky) {
    const L = lips();
    this.gpu = new GPUComputationRenderer(SIZE, SIZE, renderer);
    const pos0 = this.gpu.createTexture();
    const vel0 = this.gpu.createTexture();
    const pd = pos0.image.data as Float32Array;
    for (let i = 0; i < SIZE * SIZE; i++) {
      pd[i * 4 + 1] = -500;
      pd[i * 4 + 3] = -((i * 0.6180339887) % 1) * MAX_AGE; // staggered release -> continuous flow
    }
    const main = (out: string) => `${STEP_GLSL}
      void main() {
        vec2 uv = gl_FragCoord.xy / resolution.xy;
        vec4 P = texture2D(tPos, uv);
        vec4 V = texture2D(tVel, uv);
        stepParticle(uv, P, V);
        gl_FragColor = ${out};
      }`;
    this.posVar = this.gpu.addVariable('tPos', main('P'), pos0);
    this.velVar = this.gpu.addVariable('tVel', main('V'), vel0);
    this.gpu.setVariableDependencies(this.posVar, [this.posVar, this.velVar]);
    this.gpu.setVariableDependencies(this.velVar, [this.posVar, this.velVar]);

    const profiles = L.map((l) => profileAtAngle(Math.atan2(l.centre.z, l.centre.x), 20).map(([d, r]) => new Vector2(d, r)));
    for (const v of [this.posVar, this.velVar]) {
      const u = v.material.uniforms;
      u.uDt = { value: 0.016 };
      u.uTime = { value: 0 };
      u.uRim = { value: ISLAND_RADIUS };
      u.uCut = { value: WATER_CUT };
      u.uLip = { value: L.map((l) => l.centre) };
      u.uDir = { value: L.map((l) => l.dir) };
      u.uHalfW = { value: L.map((l) => l.halfWidth) };
      u.uProfileA = { value: profiles[0] };
      u.uProfileB = { value: profiles[1] ?? profiles[0] };
    }
    const err = this.gpu.init();
    if (err) console.error('waterfall sim:', err);

    this.drawMat = particleMaterial();
    const mesh = new Mesh(particleGeometry(), this.drawMat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    mesh.name = 'waterfall_particles';
    this.group.add(mesh);

    for (const l of L) this.group.add(buildCurtain(l, sky));
  }

  /** Integrate (called once per frame before the scene is rendered). */
  update(_renderer: WebGLRenderer, dt: number, time: number): void {
    const steps = dt > 0.025 ? 2 : 1;
    for (let i = 0; i < steps; i++) {
      for (const v of [this.posVar, this.velVar]) {
        v.material.uniforms.uDt.value = Math.min(dt / steps, 0.025);
        v.material.uniforms.uTime.value = time + i * 0.37;
      }
      this.gpu.compute();
    }
    this.drawMat.uniforms.tPos.value = this.gpu.getCurrentRenderTarget(this.posVar).texture;
    this.drawMat.uniforms.tVel.value = this.gpu.getCurrentRenderTarget(this.velVar).texture;
  }
}

function particleGeometry(): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  const ref = new Float32Array(SIZE * SIZE * 2);
  for (let i = 0; i < SIZE * SIZE; i++) {
    ref[i * 2] = ((i % SIZE) + 0.5) / SIZE;
    ref[i * 2 + 1] = (Math.floor(i / SIZE) + 0.5) / SIZE;
  }
  g.setAttribute('aRef', new InstancedBufferAttribute(ref, 2));
  g.instanceCount = SIZE * SIZE;
  return g;
}

/**
 * Each particle: a thin foam streak stretched along its velocity while it
 * falls with the curtain, later a soft puff of mist; spray is a small droplet
 * cloud. They fade in only after the curtain has carried the water off the rim.
 */
function particleMaterial(): ShaderMaterial {
  return inkMaskBlending(new ShaderMaterial({
    uniforms: {
      tPos: { value: null as Texture | null },
      tVel: { value: null as Texture | null },
      uLitTint: G.uLitTint,
      uHaze: G.uHorizon,
      uWater: { value: new Color('#a9d0da') },
      uFoam: { value: new Color('#f8fcfb') },
    },
    vertexShader: /* glsl */ `
      attribute vec2 aRef;
      uniform sampler2D tPos;
      uniform sampler2D tVel;
      varying vec2 vQ;
      varying float vY;
      varying float vKind;
      varying float vAge;
      varying float vTone;
      varying float vPuff;
      void main() {
        vTone = fract(sin(dot(aRef, vec2(12.9898, 78.233))) * 43758.5453);
        vec4 P = texture2D(tPos, aRef);
        vec4 V = texture2D(tVel, aRef);
        vAge = P.w;
        vKind = V.w;
        vY = P.y;
        vQ = position.xy;
        if (P.w < 0.25) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec4 mv = viewMatrix * vec4(P.xyz, 1.0);
        vec3 vv = (viewMatrix * vec4(V.xyz, 0.0)).xyz;
        vec2 along = normalize(vv.xy + vec2(0.0, 1e-4));
        vec2 perp = vec2(-along.y, along.x);
        float speed = length(V.xyz);
        float fallen = clamp(-P.y, 0.0, 120.0);
        // the fall breaks up into mist as it goes down
        float puff = smoothstep(2.2, 4.5, P.w) * (0.5 + 0.5 * vTone);
        vPuff = puff;
        float len = V.w > 0.5 ? 0.16 + speed * 0.02 : mix(0.22 + speed * 0.05, 0.9 + fallen * 0.02, puff);
        float wid = V.w > 0.5 ? 0.12 : mix(0.05 + 0.04 * vTone, 0.9 + fallen * 0.02, puff);
        mv.xy += along * position.y * len + perp * position.x * wid;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uLitTint, uHaze, uWater, uFoam;
      varying vec2 vQ;
      varying float vY;
      varying float vKind;
      varying float vAge;
      varying float vTone;
      varying float vPuff;
      void main() {
        float r = length(vQ);
        float streak = smoothstep(1.0, 0.5, r);
        float mist = smoothstep(1.0, 0.0, r);
        float a = mix(streak, mist, vPuff);
        vec3 c = mix(uWater, uFoam, 0.55 + 0.45 * vTone) * uLitTint;
        float fog = smoothstep(-12.0, -85.0, vY);
        c = mix(c, uHaze, fog);
        float strength = vKind > 0.5 ? 0.3 : mix(0.45, 0.13, vPuff);
        a *= strength * smoothstep(0.25, 0.7, vAge) * (1.0 - fog * 0.9);
        if (a < 0.01) discard;
        gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    // streaks are oriented along the velocity; falling water flips the quad's winding
    side: DoubleSide,
  }));
}

// ------------------------------------------------------------ the curtain
const COLS = 17;
const ROWS = 120;
const T_MAX = 4.6;

/** Integrate one column of water from the rim (same physics as the particles, minus turbulence). */
function simulateColumn(p0: Vector3, v0: Vector3, taus: number[]): Vector3[] {
  const dt = 1 / 240;
  const p = p0.clone();
  const v = v0.clone();
  const out: Vector3[] = [p.clone()];
  let t = 0;
  let next = 1;
  const n = new Vector3();
  while (next < taus.length) {
    v.y -= 9.81 * dt;
    v.addScaledVector(v, -v.length() * DRAG * dt);
    p.addScaledVector(v, dt);
    t += dt;
    const d = -p.y;
    const rad = Math.hypot(p.x, p.z);
    if (d > 0.75) {
      const th = Math.atan2(p.z, p.x);
      const rr = undersideRadiusAt(th, d);
      if (rad < rr + 0.06) {
        // it touches the earth: pushed out, slides down along it
        const slope = (undersideRadiusAt(th, d + 0.05) - undersideRadiusAt(th, d - 0.05)) / 0.1;
        n.set(p.x / rad, slope, p.z / rad).normalize();
        p.x *= (rr + 0.06) / rad;
        p.z *= (rr + 0.06) / rad;
        const vn = v.dot(n);
        if (vn < 0) v.addScaledVector(n, -vn).multiplyScalar(0.985);
      }
    }
    while (next < taus.length && t >= taus[next]) out[next++] = p.clone();
  }
  return out;
}

function buildCurtain(l: Lip, sky: Sky): Mesh {
  const taus: number[] = [];
  for (let j = 0; j <= ROWS; j++) taus.push(T_MAX * Math.pow(j / ROWS, 1.5));
  const columns: Vector3[][] = [];
  const starts: Vector3[] = [];
  for (let c = 0; c < COLS; c++) {
    const k = (c / (COLS - 1)) * 2 - 1;
    const { p, v } = release(l, k);
    starts.push(p);
    columns.push(simulateColumn(p, v, taus));
  }
  const pos: number[] = [];
  const kk: number[] = [];
  const tau: number[] = [];
  const st: number[] = [];
  for (let j = 0; j <= ROWS; j++) {
    for (let c = 0; c < COLS; c++) {
      const p = columns[c][j];
      pos.push(p.x, p.y, p.z);
      kk.push((c / (COLS - 1)) * 2 - 1);
      tau.push(taus[j]);
      st.push(starts[c].x, starts[c].z);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < ROWS; j++) {
    for (let c = 0; c < COLS - 1; c++) {
      const a = j * COLS + c;
      idx.push(a, a + COLS, a + 1, a + 1, a + COLS, a + COLS + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aK', new BufferAttribute(new Float32Array(kk), 1));
  g.setAttribute('aTau', new BufferAttribute(new Float32Array(tau), 1));
  g.setAttribute('aStart', new BufferAttribute(new Float32Array(st), 2));
  g.setIndex(idx);
  g.computeVertexNormals();

  const mat = new ShaderMaterial({
    uniforms: {
      ...waterLookUniforms(sky.weights),
      uFlowDir: { value: new Vector2(l.dir.x, l.dir.z) },
      uHalfW: { value: l.halfWidth },
      uStreamW: { value: l.streamWidth },
    },
    vertexShader: /* glsl */ `
      attribute float aK;
      attribute float aTau;
      attribute vec2 aStart;
      varying vec3 vW;
      varying vec3 vN;
      varying float vK;
      varying float vTau;
      varying vec2 vStart;
      void main() {
        vK = aK;
        vTau = aTau;
        vStart = aStart;
        vW = (modelMatrix * vec4(position, 1.0)).xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec2 uFlowDir;
      uniform float uHalfW, uStreamW;
      varying vec3 vW;
      varying vec3 vN;
      varying float vK;
      varying float vTau;
      varying vec2 vStart;
      ${NOISE_GLSL}
      ${WATER_LOOK_GLSL}
      void main() {
        float fallK = smoothstep(0.05, 0.8, vTau);       // 0 on the rim -> 1 once it really falls
        float lowK = smoothstep(0.8, 3.2, vTau);         // breaking up further down
        vec3 n = normalize(vN);
        if (dot(n, cameraPosition - vW) < 0.0) n = -n;
        vec4 s = qWaterSurface(n, vW, ${(WATER_LEVEL + 0.32).toFixed(2)});
        vec3 col = s.rgb;

        // the stream's foam lines, carried along with the water: a parcel that left
        // the rim vTau seconds ago keeps the pattern it had at that moment
        float across = vK * uHalfW;
        float kflow = max(0.0, 1.0 - abs(across) / (uStreamW * 1.1));
        float t0 = uTime - vTau;
        // (at the slow edges of the stream there are no lines anyway, so the label
        //  can assume a minimum speed there and still match the stream exactly)
        float lab = qNoise(vStart * 2.2 - uFlowDir * max(kflow, 0.6) * t0 * 3.0);
        float rapid = smoothstep(0.55, 0.95, kflow) * smoothstep(0.55, 0.75, lab);
        // the same lines stretch into long strands as the water accelerates; more foam lower down
        float th = mix(0.6, 0.47, lowK);
        float aw = max(fwidth(lab) * 1.2, 0.012);
        float lines = smoothstep(th - aw, th + aw, lab);
        float fn = qNoise(vec2(across * 6.0, t0 * 3.0));
        float fine = smoothstep(0.68 - fwidth(fn), 0.68 + fwidth(fn), fn) * 0.6;
        float darkS = smoothstep(0.3, 0.2, lab) * fallK;
        col = mix(col, uDeep * uLitTint * 0.92, darkS * 0.35);
        float shore = smoothstep(0.78, 0.97, abs(vK)) * (1.0 - fallK * 0.5);
        float lipLine = smoothstep(0.03, 0.09, vTau) * (1.0 - smoothstep(0.12, 0.26, vTau)) * 0.3;
        float fallFoam = max(lines * smoothstep(0.55, 0.95, max(kflow, 0.6)), fine * lowK);
        float foam = clamp(max(max(rapid, shore), max(mix(rapid, fallFoam, fallK), lipLine)) + lowK * 0.3, 0.0, 1.0);
        col = mix(col, uFoam * uLitTint, foam);

        float alpha = mix(qWaterAlpha(0.32, s.a, foam), 0.84 + foam * 0.12, fallK);
        // frayed edges, then ribbons and holes as it breaks up
        float fray = qNoise(vec2(vK * 2.0 + 7.0, t0 * 1.6));
        alpha *= 1.0 - smoothstep(1.0 - 0.04 - 0.5 * lowK * fray, 1.0, abs(vK));
        alpha *= mix(1.0, smoothstep(0.28, 0.55, qNoise(vec2(across * 1.4 + 3.0, t0 * 0.9))), lowK);
        // into the haze below the island
        float fog = smoothstep(-12.0, -70.0, vW.y);
        col = mix(col, uHaze, fog);
        alpha *= 1.0 - fog;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });
  // the water hides the ink lines of what is behind it (see inkMaskBlending)
  inkMaskBlending(mat);
  const m = new Mesh(g, mat);
  m.renderOrder = 4;
  m.frustumCulled = false;
  m.name = 'waterfall_curtain';
  return m;
}
