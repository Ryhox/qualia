import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  ShaderMaterial,
  Texture,
  Vector3,
} from 'three';
import { createToonMaterial } from '../render/toonMaterial';
import { G } from '../render/globals';
import { PALETTE } from '../render/palette';
import { NOISE_GLSL } from '../render/glsl';
import { heightFast, ISLAND_RADIUS } from './terrainShape';

/**
 * Grass, laid out by a designed density map (not scattered evenly):
 * lush along the water, a ring of thicker grass around every tree and stone,
 * open meadow patches, thinner on hill tops and toward the dry rim.
 *  - blades: instanced, grown in clumps (each clump has its own height, tint
 *    and leans outward), curved and tapered, dark at the root and pale at the
 *    tip, bent by the wind with soft tips and gusts that roll across the
 *    meadow as visible waves (techniques from Ghost of Tsushima's grass talk);
 *  - ink tufts: the little hand-drawn grass marks of the reference, as
 *    upright billboards.
 */
export interface Footprint {
  x: number;
  z: number;
  r: number;
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};

function hash(i: number): number {
  const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function grassDensity(x: number, z: number, fps: Footprint[]): number {
  const r = Math.hypot(x, z);
  if (r > ISLAND_RADIUS - 1.2) return 0;
  const h = heightFast(x, z);
  if (h < 0.07) return 0; // water
  // a full meadow everywhere, gently varied (no bare patches)
  let d = 0.46;
  const patch = 0.5 * Math.sin(x * 0.23 + 1.1) * Math.cos(z * 0.19 - 0.7) + 0.25 * Math.sin((x + z) * 0.11 + 2.0);
  d += 0.18 * patch;
  if (h < 0.42) d += 0.35 * (1 - (h - 0.07) / 0.35); // lush banks
  d -= 0.1 * smooth(0.9, 1.4, h); // a little thinner on hill tops
  d -= 0.08 * smooth(20, ISLAND_RADIUS - 1.2, r); // and toward the rim
  for (const f of fps) {
    const dist = Math.hypot(x - f.x, z - f.z);
    if (dist < f.r) return 0;
    d += 0.5 * Math.exp(-(((dist - f.r - 0.55) / 0.85) ** 2));
  }
  return Math.min(1, Math.max(0, d));
}

/** Blade height in object space (instances scale it). */
const BLADE_H = 0.3;

/**
 * One blade: a tapered, gently curved strip in 5 segments ending in a point.
 * Vertex colours run from a darker root (contact shadow) over the meadow
 * green to a pale, sunlit tip.
 */
function bladeGeometry(): BufferGeometry {
  const N = 5;
  const W = 0.026;
  const pos: number[] = [];
  const col: number[] = [];
  const nrm: number[] = [];
  const root = new Color('#879a5e');
  const midC = new Color('#adbd7b');
  const tip = new Color('#dfe3aa');
  const colorAt = (t: number) => (t < 0.45 ? root.clone().lerp(midC, t / 0.45) : midC.clone().lerp(tip, (t - 0.45) / 0.55));
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const y = BLADE_H * t;
    const z = 0.1 * t * t; // leans forward more and more toward the tip
    const w = W * (1 - Math.pow(t, 1.35));
    const c = colorAt(t);
    const xs = i === N ? [0] : [-w, w];
    for (const x of xs) {
      pos.push(x, y, z);
      col.push(c.r, c.g, c.b);
      // slightly rounded across the blade, mostly up (lit like the ground it grows from)
      const n = new Vector3(Math.sign(x) * 0.3, 1, -0.15).normalize();
      nrm.push(n.x, n.y, n.z);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < N - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
  idx.push((N - 1) * 2, (N - 1) * 2 + 1, N * 2);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
  g.setIndex(idx);
  return g;
}

/** Grass grows in clumps (a jittered Voronoi grid): each has its own height, tint and lean. */
const CLUMP = 0.8;

function clumpAt(x: number, z: number): { cx: number; cz: number; id: number } {
  const gx = Math.floor(x / CLUMP);
  const gz = Math.floor(z / CLUMP);
  let best = { cx: 0, cz: 0, id: 0 };
  let bd = Infinity;
  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) {
      const id = (gx + i) * 7919 + (gz + j) * 104729;
      const cx = (gx + i + 0.15 + 0.7 * hash(id * 0.37)) * CLUMP;
      const cz = (gz + j + 0.15 + 0.7 * hash(id * 0.71)) * CLUMP;
      const d = (x - cx) ** 2 + (z - cz) ** 2;
      if (d < bd) {
        bd = d;
        best = { cx, cz, id };
      }
    }
  }
  return best;
}

/**
 * Blade material: toon-lit like the ground; the wind bends the blades with t²
 * (stiff roots, soft tips) plus gusts that roll across the meadow as visible
 * waves (the bent tips catch a sheen), and the tips glow softly against the
 * sun. Only a hint of ink, so the meadow stays soft instead of scribbly.
 */
function bladeMaterial() {
  return createToonMaterial({
    lit: '#ffffff',
    shade: '#d4d6e6',
    vertexAlbedo: true,
    side: DoubleSide,
    inkAlpha: 0.22,
    rim: 0,
    uniforms: { uLightDir: G.uLightDir },
    vertexPars: NOISE_GLSL + /* glsl */ `
      varying float vGrassT;
      varying float vGust;
    `,
    vertexChunk: /* glsl */ `
      {
        float t = clamp(position.y / ${BLADE_H.toFixed(3)}, 0.0, 1.0);
        mat4 im = modelMatrix * instanceMatrix;
        vec3 root = im[3].xyz;
        vec2 wdir = normalize(vec2(1.0, 0.35));
        // gusts: broad noise scrolling downwind, so waves run through the grass
        float gust = smoothstep(0.35, 0.85, qNoise(root.xz * 0.16 - wdir * uTime * 0.9));
        float flutter = sin(uTime * 2.1 + dot(root.xz, vec2(1.7, 1.3))) * 0.25;
        float sway = (0.25 + gust * 0.9 + flutter * (0.4 + gust)) * uWind * 0.11;
        vec3 off = vec3(wdir.x, 0.0, wdir.y) * sway * t * t;
        off.y = -abs(sway) * t * t * 0.45;
        transformed += (transpose(mat3(im)) * off) / dot(im[0].xyz, im[0].xyz);
        vGrassT = t;
        vGust = gust * uWind;
      }
    `,
    fragPars: /* glsl */ `
      uniform vec3 uLightDir;
      varying float vGrassT;
      varying float vGust;
    `,
    postChunk: /* glsl */ `
      {
        // the bent tips of a gust catch the light
        outgoingLight *= 1.0 + vGust * vGrassT * vGrassT * 0.16;
        // backlit tips glow a little (light shining through the blade)
        float back = max(0.0, dot(normalize(vQWorld - cameraPosition), normalize(uLightDir)));
        outgoingLight += vec3(0.09, 0.1, 0.03) * uLitTint * pow(back, 3.0) * vGrassT * vGrassT * qLight;
      }
    `,
  });
}

export class Grass {
  readonly group = new Group();

  constructor(tuftAtlas: Texture, footprints: Footprint[]) {
    const mobile = window.matchMedia('(pointer: coarse)').matches;
    const maxBlades = mobile ? 16000 : 44000;
    // candidate points: R2 low-discrepancy sequence over the island (even, never clumpy),
    // then kept or dropped by the density map
    const g1 = 1.32471795724474602596;
    const a1 = 1 / g1;
    const a2 = 1 / (g1 * g1);
    const R = ISLAND_RADIUS - 1.2;
    const blades: Array<[number, number, number, number]> = [];
    const tufts: Array<[number, number, number]> = [];
    for (let i = 0; i < 260000 && blades.length < maxBlades; i++) {
      const u = (0.5 + a1 * (i + 1)) % 1;
      const v = (0.5 + a2 * (i + 1)) % 1;
      const x = (u * 2 - 1) * R;
      const z = (v * 2 - 1) * R;
      if (x * x + z * z > R * R) continue;
      const d = grassDensity(x, z, footprints);
      if (hash(i) < d * 0.95) blades.push([x, z, i, d]);
      if (hash(i + 7.31) < d * 0.0035) tufts.push([x, z, i]);
    }

    const mesh = new InstancedMesh(bladeGeometry(), bladeMaterial(), blades.length);
    const m = new Matrix4();
    const q = new Quaternion();
    const sc = new Vector3();
    const p = new Vector3();
    const up = new Vector3(0, 1, 0);
    const tint = new Color();
    blades.forEach(([x, z, i, d], k) => {
      const c = clumpAt(x, z);
      const hc = hash(c.id * 0.13);
      // a clump's blades share a height and lean outward from its centre
      const hgt = (0.7 + 0.65 * hc) * (0.82 + 0.36 * hash(i * 3.1)) * (0.8 + 0.45 * d);
      const wid = 0.9 + hash(i * 5.7) * 0.45;
      const yaw = Math.atan2(x - c.cx, z - c.cz) + (hash(i * 1.9) - 0.5) * 1.3;
      q.setFromAxisAngle(up, yaw);
      sc.set(wid, hgt, wid * (0.7 + 0.6 * hash(i * 8.3)));
      p.set(x, heightFast(x, z) - 0.01, z);
      m.compose(p, q, sc);
      mesh.setMatrixAt(k, m);
      // per clump: a little warmer / cooler and lighter / darker; per blade: a touch more
      const warm = hash(c.id * 1.7) - 0.5;
      const b = (0.92 + 0.14 * hash(c.id * 2.9)) * (0.97 + 0.06 * hash(i * 7.7));
      tint.setRGB(b * (1 + warm * 0.08), b, b * (1 - warm * 0.1));
      mesh.setColorAt(k, tint);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.name = 'grass';
    this.group.add(mesh);
    this.group.add(buildTufts(tuftAtlas, tufts));
  }
}

function buildTufts(atlas: Texture, list: Array<[number, number, number]>): Mesh {
  const quad = new BufferGeometry();
  quad.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3));
  quad.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  const g = new InstancedBufferGeometry();
  g.setIndex(quad.getIndex());
  g.setAttribute('position', quad.getAttribute('position'));
  g.setAttribute('uv', quad.getAttribute('uv'));
  const off = new Float32Array(list.length * 4);
  list.forEach(([x, z, i], k) => {
    off[k * 4] = x;
    off[k * 4 + 1] = heightFast(x, z) - 0.02;
    off[k * 4 + 2] = z;
    off[k * 4 + 3] = (Math.floor(hash(i * 9.1) * 4) % 4) * 10 + (0.32 + hash(i * 2.9) * 0.22); // cell*10 + size
  });
  g.setAttribute('aOffset', new InstancedBufferAttribute(off, 4));
  g.instanceCount = list.length;
  const mat = new ShaderMaterial({
    uniforms: {
      tAtlas: { value: atlas },
      uTime: G.uTime,
      uWind: G.uWind,
      uLitTint: G.uLitTint,
      uInk: G.uInk,
      uDark: { value: new Color(PALETTE.grassDark) },
      uLight: { value: new Color(PALETTE.grassLight) },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aOffset;
      uniform float uTime, uWind;
      varying vec2 vUv;
      void main() {
        float cell = floor(aOffset.w / 10.0);
        float size = aOffset.w - cell * 10.0;
        vUv = vec2((cell + uv.x) / 4.0, uv.y);
        vec3 camRight = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
        float sway = sin(uTime * 1.6 + dot(aOffset.xz, vec2(0.21, 0.17))) * 0.08 * uWind * position.y;
        vec3 p = aOffset.xyz + camRight * (position.x * size + sway * size) + vec3(0.0, position.y * size, 0.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tAtlas;
      uniform vec3 uLitTint, uInk, uDark, uLight;
      varying vec2 vUv;
      void main() {
        vec4 t = texture2D(tAtlas, vUv);
        if (t.a < 0.5) discard;
        vec3 c = mix(uDark, uLight, t.r) * uLitTint;
        c = mix(c, uInk, t.g);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }
    `,
    side: DoubleSide,
  });
  const mesh = new Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.name = 'grass_tufts';
  return mesh;
}
