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
import { heightFast, ISLAND_RADIUS } from './terrainShape';

/**
 * Grass, laid out by a designed density map (not scattered evenly):
 * lush along the water, a ring of thicker grass around every tree and stone,
 * open meadow patches, thinner on hill tops and toward the dry rim.
 *  - blades: instanced, curved, root colour = ground colour (they grow out of
 *    the ground instead of floating), lighter tips, lit like the ground,
 *    travelling wind waves;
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

export function grassDensity(x: number, z: number, fps: Footprint[]): number {
  const r = Math.hypot(x, z);
  if (r > ISLAND_RADIUS - 1.2) return 0;
  const h = heightFast(x, z);
  if (h < 0.07) return 0; // water
  let d = 0.34;
  const patch = 0.5 * Math.sin(x * 0.23 + 1.1) * Math.cos(z * 0.19 - 0.7) + 0.25 * Math.sin((x + z) * 0.11 + 2.0);
  d += 0.32 * patch;
  if (h < 0.42) d += 0.6 * (1 - (h - 0.07) / 0.35); // lush banks
  d -= 0.28 * smooth(0.9, 1.4, h); // hill tops
  d -= 0.22 * smooth(20, ISLAND_RADIUS - 1.2, r); // dry rim
  for (const f of fps) {
    const dist = Math.hypot(x - f.x, z - f.z);
    if (dist < f.r) return 0;
    d += 0.5 * Math.exp(-(((dist - f.r - 0.55) / 0.85) ** 2));
  }
  return Math.min(1, Math.max(0, d));
}

function bladeGeometry(): BufferGeometry {
  const H = 0.24;
  const pts: Array<[number, number]> = [
    [-0.022, 0], [0.022, 0], [-0.017, 0.09], [0.016, 0.09], [-0.01, 0.17], [0.009, 0.17], [0.003, H],
  ];
  const pos: number[] = [];
  const col: number[] = [];
  const root = new Color('#9cad6e');
  const mid = new Color('#b8c686');
  const tip = new Color('#d5dca3');
  for (const [x, y] of pts) {
    const t = y / H;
    pos.push(x, y, 0.07 * t * t);
    const c = t < 0.5 ? root.clone().lerp(mid, t / 0.5) : mid.clone().lerp(tip, (t - 0.5) / 0.5);
    col.push(c.r, c.g, c.b);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(pts.flatMap(() => [0, 1, 0])), 3));
  g.setIndex([0, 1, 3, 0, 3, 2, 2, 3, 5, 2, 5, 4, 4, 5, 6]);
  return g;
}

export class Grass {
  readonly group = new Group();

  constructor(tuftAtlas: Texture, footprints: Footprint[]) {
    const mobile = window.matchMedia('(pointer: coarse)').matches;
    const maxBlades = mobile ? 14000 : 38000;
    // candidate points: R2 low-discrepancy sequence over the island (even, never clumpy),
    // then kept or dropped by the density map
    const g1 = 1.32471795724474602596;
    const a1 = 1 / g1;
    const a2 = 1 / (g1 * g1);
    const R = ISLAND_RADIUS - 1.2;
    const blades: Array<[number, number, number]> = [];
    const tufts: Array<[number, number, number]> = [];
    for (let i = 0; i < 160000 && blades.length < maxBlades; i++) {
      const u = (0.5 + a1 * (i + 1)) % 1;
      const v = (0.5 + a2 * (i + 1)) % 1;
      const x = (u * 2 - 1) * R;
      const z = (v * 2 - 1) * R;
      if (x * x + z * z > R * R) continue;
      const d = grassDensity(x, z, footprints);
      if (hash(i) < d * 0.95) blades.push([x, z, i]);
      if (hash(i + 7.31) < d * 0.0035) tufts.push([x, z, i]);
    }

    const mat = createToonMaterial({
      lit: '#ffffff',
      shade: '#d4d6e6',
      vertexAlbedo: true,
      wind: 0.08,
      windHeight: 0.24,
      side: DoubleSide,
    });
    const mesh = new InstancedMesh(bladeGeometry(), mat, blades.length);
    const m = new Matrix4();
    const q = new Quaternion();
    const s = new Vector3();
    const p = new Vector3();
    const up = new Vector3(0, 1, 0);
    const tint = new Color();
    blades.forEach(([x, z, i], k) => {
      const hgt = 0.65 + hash(i * 3.1) * 0.9;
      const wid = 0.9 + hash(i * 5.7) * 0.5;
      q.setFromAxisAngle(up, hash(i * 1.9) * Math.PI * 2);
      s.set(wid, hgt, wid);
      p.set(x, heightFast(x, z) - 0.01, z);
      m.compose(p, q, s);
      mesh.setMatrixAt(k, m);
      const b = 0.9 + hash(i * 7.7) * 0.18;
      tint.setRGB(b * (0.97 + hash(i * 2.3) * 0.06), b, b * (0.95 + hash(i * 4.1) * 0.06));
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
