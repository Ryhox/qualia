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
import { ISLAND_RADIUS, streamExits, WATER_LEVEL } from './terrainShape';
import { profileAtAngle } from './island';

/**
 * Physically simulated waterfalls (GPU particles).
 *
 * Every particle carries its own position and velocity in float textures and
 * is integrated each frame: gravity, quadratic air drag and turbulence that
 * grows as the water breaks up. Particles are released from the streams with
 * the stream's flow at the lip, collide with the underside of the island
 * (slow water clings and runs down the rock, hard impacts splash into spray)
 * and keep falling into the haze below — the fall never ends.
 *   tPos: xyz = position, w = age (s; negative = waiting to be released)
 *   tVel: xyz = velocity, w = kind (0 water, 1 spray)
 */
const SIZE = 128; // 16384 particles
const MAX_AGE = 7.0;

/** The full integration step; each variable shader writes its half of the result. */
const STEP_GLSL = /* glsl */ `
uniform float uDt;
uniform float uTime;
uniform float uRim;
uniform vec3 uLip[2];
uniform vec3 uDir[2];
uniform float uWidth[2];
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
  float width = sel < 0.5 ? uWidth[0] : uWidth[1];
  vec3 side = vec3(-dir.z, 0.0, dir.x);
  bool waiting = age < 0.0;
  if (!waiting && (P.w < 0.0 || age > ${MAX_AGE.toFixed(1)} || p.y < -140.0)) {
    vec3 r = hash3(uv * 91.7, uTime);
    float across = r.x - 0.5;
    float edge = abs(across) * 2.0;
    p = lip + side * across * width + dir * (r.y * 0.25) + vec3(0.0, r.z * 0.04, 0.0);
    float speed = mix(1.9, 0.55, edge * edge) * (0.8 + 0.4 * r.y);  // slower at the sides of the stream
    v = dir * speed + side * across * 0.25 + vec3(0.0, -0.1, 0.0);
    age = 0.0;
    kind = 0.0;
  }
  if (!waiting) {
    v.y -= 9.81 * uDt;
    float sp = length(v);
    v -= v * sp * (kind > 0.5 ? 0.06 : 0.012) * uDt;
    v += turb(p, uTime) * min(max(0.0, -p.y) * 0.05, 1.6) * uDt;
    p += v * uDt;
    float slope;
    float rr = rockRadius(p.y, sel, slope);
    float rad = length(p.xz);
    if (p.y < -0.45 && rr > 0.0 && rad < rr + 0.03) {
      vec3 n = normalize(vec3(p.x / max(rad, 1e-3), -slope, p.z / max(rad, 1e-3)));
      p.xz = p.xz / max(rad, 1e-3) * (rr + 0.035);
      float vn = dot(v, n);
      if (vn < 0.0) {
        vec3 vt = v - vn * n;
        if (-vn > 2.2) {
          vec3 r = hash3(uv * 17.3, uTime);
          v = vt * 0.45 + n * (-vn * (0.25 + 0.35 * r.x)) + side * (r.y - 0.5) * 1.5;
          kind = 1.0;
        } else {
          v = vt * 0.93 - n * vn * 0.12;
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

  constructor(renderer: WebGLRenderer) {
    this.gpu = new GPUComputationRenderer(SIZE, SIZE, renderer);
    const pos0 = this.gpu.createTexture();
    const vel0 = this.gpu.createTexture();
    const pd = pos0.image.data as Float32Array;
    for (let i = 0; i < SIZE * SIZE; i++) {
      pd[i * 4 + 1] = -500;
      pd[i * 4 + 3] = -((i * 0.6180339887) % 1) * MAX_AGE; // staggered release -> continuous flow
    }
    this.posVar = this.gpu.addVariable('tPos', `${STEP_GLSL}
      void main() {
        vec2 uv = gl_FragCoord.xy / resolution.xy;
        vec4 P = texture2D(tPos, uv);
        vec4 V = texture2D(tVel, uv);
        stepParticle(uv, P, V);
        gl_FragColor = P;
      }`, pos0);
    this.velVar = this.gpu.addVariable('tVel', `${STEP_GLSL}
      void main() {
        vec2 uv = gl_FragCoord.xy / resolution.xy;
        vec4 P = texture2D(tPos, uv);
        vec4 V = texture2D(tVel, uv);
        stepParticle(uv, P, V);
        gl_FragColor = V;
      }`, vel0);
    this.gpu.setVariableDependencies(this.posVar, [this.posVar, this.velVar]);
    this.gpu.setVariableDependencies(this.velVar, [this.posVar, this.velVar]);

    const exits = streamExits();
    const lips = exits.map((e) => new Vector3(e.x - e.dx * 0.3, WATER_LEVEL + 0.03, e.z - e.dz * 0.3));
    const dirs = exits.map((e) => new Vector3(e.dx, 0, e.dz).normalize());
    const widths = exits.map((e) => e.halfWidth * 2 * 0.9);
    const profiles = exits.map((e) => profileAtAngle(Math.atan2(e.z, e.x), 20).map(([d, r]) => new Vector2(d, r)));
    for (const v of [this.posVar, this.velVar]) {
      const u = v.material.uniforms;
      u.uDt = { value: 0.016 };
      u.uTime = { value: 0 };
      u.uRim = { value: ISLAND_RADIUS };
      u.uLip = { value: lips };
      u.uDir = { value: dirs };
      u.uWidth = { value: widths };
      u.uProfileA = { value: profiles[0] };
      u.uProfileB = { value: profiles[1] ?? profiles[0] };
    }
    const err = this.gpu.init();
    if (err) console.error('waterfall sim:', err);

    // ---- drawing: one soft, velocity-stretched parcel of water per particle
    const quad = new BufferGeometry();
    quad.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    const g = new InstancedBufferGeometry();
    g.setIndex(quad.getIndex());
    g.setAttribute('position', quad.getAttribute('position'));
    const ref = new Float32Array(SIZE * SIZE * 2);
    for (let i = 0; i < SIZE * SIZE; i++) {
      ref[i * 2] = ((i % SIZE) + 0.5) / SIZE;
      ref[i * 2 + 1] = (Math.floor(i / SIZE) + 0.5) / SIZE;
    }
    g.setAttribute('aRef', new InstancedBufferAttribute(ref, 2));
    g.instanceCount = SIZE * SIZE;
    this.drawMat = new ShaderMaterial({
      uniforms: {
        tPos: { value: null as Texture | null },
        tVel: { value: null as Texture | null },
        uLitTint: G.uLitTint,
        uHaze: G.uHorizon,
        uWater: { value: new Color('#7fb8c8') },
        uDeep: { value: new Color('#5e9db3') },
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
        void main() {
          vTone = fract(sin(dot(aRef, vec2(12.9898, 78.233))) * 43758.5453);
          vec4 P = texture2D(tPos, aRef);
          vec4 V = texture2D(tVel, aRef);
          vAge = P.w;
          vKind = V.w;
          vY = P.y;
          vQ = position.xy;
          if (P.w < 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          vec4 mv = viewMatrix * vec4(P.xyz, 1.0);
          vec3 vv = (viewMatrix * vec4(V.xyz, 0.0)).xyz;
          vec2 along = normalize(vv.xy + vec2(0.0, 1e-4));
          vec2 perp = vec2(-along.y, along.x);
          float speed = length(V.xyz);
          // each particle is a parcel of water: together they form the falling column,
          // which widens as it breaks up
          float fallen = clamp(-P.y, 0.0, 80.0);
          float len = V.w > 0.5 ? 0.18 + speed * 0.03 : 0.32 + speed * 0.075;
          float wid = V.w > 0.5 ? 0.14 : 0.24 + fallen * 0.018;
          mv.xy += along * position.y * len + perp * position.x * wid;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uLitTint, uHaze, uWater, uDeep, uFoam;
        varying vec2 vQ;
        varying float vY;
        varying float vKind;
        varying float vAge;
        varying float vTone;
        void main() {
          float r = length(vQ * vec2(1.0, 0.65));
          float a = smoothstep(1.0, 0.55, r);                       // crisp-edged strands
          // strands of different water: deep blue, light blue and white foam;
          // foam at the lip, and the fall whitens as it breaks up into spray
          float lip = 1.0 - smoothstep(0.0, 0.35, vAge);
          float white = clamp(vKind + lip + smoothstep(0.4, 2.2, vAge) * 0.55 + step(0.72, vTone) * 0.6, 0.0, 1.0);
          vec3 water = mix(uDeep, uWater, step(0.35, vTone));
          vec3 c = mix(water, uFoam, white) * uLitTint;
          float fog = smoothstep(-3.0, -70.0, vY);
          c = mix(c, uHaze, fog);
          a *= (vKind > 0.5 ? 0.35 : 0.55) * (1.0 - fog * 0.92);
          if (a < 0.01) discard;
          gl_FragColor = vec4(c, a);
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      // streaks are oriented along the velocity; falling water flips the quad's winding
      side: DoubleSide,
    });
    const mesh = new Mesh(g, this.drawMat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    mesh.name = 'waterfall';
    this.group.add(mesh);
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
