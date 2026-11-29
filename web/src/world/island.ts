import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Group,
  Mesh,
  Texture,
  TubeGeometry,
  Vector3,
} from 'three';
import { createToonMaterial } from '../render/toonMaterial';
import { heightAt, ISLAND_RADIUS } from './terrainShape';

/**
 * The floating island, generated in code:
 *  - the grassy top (heights from terrainShape),
 *  - the underside: overhanging grass edge, a thin soil band and a chunky,
 *    faceted rock mass with hand-placed boulders (one seamless mesh),
 *  - roots hanging out of the soil.
 */
const NR = 96;
const NS = 360;
const R = ISLAND_RADIUS;

export class Island {
  readonly group = new Group();
  readonly top: Mesh;

  constructor(rockTexture: Texture) {
    const { geometry, rim } = buildTop();
    this.top = new Mesh(geometry, createToonMaterial({ lit: '#c8d29a', shade: '#a9b78a' }));
    this.top.receiveShadow = true;
    this.top.name = 'island_top';

    const under = new Mesh(buildUnderside(rim), createUndersideMaterial(rockTexture));
    under.name = 'island_under';
    const roots = new Mesh(buildRoots(), createToonMaterial({ lit: '#8f7668', shade: '#665a5c', wind: 0 }));
    for (const m of [under, roots]) {
      m.receiveShadow = true;
      m.castShadow = true;
    }
    this.group.add(this.top, under, roots);
  }
}

// ------------------------------------------------------------ top
function buildTop(): { geometry: BufferGeometry; rim: Float32Array } {
  const count = 1 + NR * NS;
  const pos = new Float32Array(count * 3);
  pos[1] = heightAt(0, 0);
  let k = 3;
  for (let i = 1; i <= NR; i++) {
    const r = R * Math.pow(i / NR, 0.85);
    for (let s = 0; s < NS; s++) {
      const a = (s / NS) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      pos[k++] = x;
      pos[k++] = heightAt(x, z);
      pos[k++] = z;
    }
  }
  const idx: number[] = [];
  for (let s = 0; s < NS; s++) idx.push(0, 1 + ((s + 1) % NS), 1 + s);
  for (let i = 0; i < NR - 1; i++) {
    const a0 = 1 + i * NS;
    const a1 = 1 + (i + 1) * NS;
    for (let s = 0; s < NS; s++) {
      const s1 = (s + 1) % NS;
      idx.push(a0 + s, a0 + s1, a1 + s1, a0 + s, a1 + s1, a1 + s);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const rim = new Float32Array(NS);
  for (let s = 0; s < NS; s++) rim[s] = pos[(1 + (NR - 1) * NS + s) * 3 + 1];
  return { geometry: g, rim };
}

/**
 * The underside: one chunky rock mass (like a boulder torn out of the ground)
 * under a thin soil band and the overhanging grass edge — all one mesh.
 * Its shape is a rounded bowl with big hand-placed boulders bulging out of it,
 * shaded in flat facets.
 */
// base shape: (depth below 0, radius)
const BODY: Array<[number, number]> = [
  [0.75, R + 0.08], [1.6, R - 0.05], [3.0, R - 0.6], [4.6, R - 1.7], [6.3, R - 3.4],
  [8.0, R - 5.9], [9.7, R - 9.0], [11.2, R - 12.6], [12.5, R - 16.4], [13.5, R - 20.0],
  [14.2, R - 23.2], [14.5, 0.6],
];

/** Boulders bulging out of the mass: (angle°, depth, angular width°, depth width, amount m). */
const BOULDERS: Array<[number, number, number, number, number]> = [
  [20, 3.6, 18, 2.2, 1.6], [65, 7.0, 22, 3.0, 2.4], [110, 4.4, 16, 2.0, 1.4], [150, 9.4, 20, 2.6, 2.0],
  [200, 5.6, 24, 2.8, 2.2], [245, 2.8, 14, 1.6, 1.2], [290, 8.0, 20, 3.0, 2.6], [330, 5.0, 16, 2.2, 1.5],
  [100, 12.0, 30, 2.0, 1.8], [270, 12.6, 25, 2.0, 1.5], [180, 13.2, 40, 1.4, 1.2], [5, 11.0, 26, 2.0, 1.6],
];

function baseRadius(d: number): number {
  if (d <= BODY[0][0]) return BODY[0][1];
  for (let i = 0; i < BODY.length - 1; i++) {
    const [d0, r0] = BODY[i];
    const [d1, r1] = BODY[i + 1];
    if (d <= d1) {
      const t = (d - d0) / (d1 - d0);
      const e = t * t * (3 - 2 * t);
      return r0 + (r1 - r0) * (0.5 * t + 0.5 * e);
    }
  }
  return 0.6;
}

/** Radius of the rock at angle (radians) and depth (m below 0). */
export function undersideRadiusAt(theta: number, d: number): number {
  const deg = (theta * 180) / Math.PI;
  let r = baseRadius(d);
  for (const [a, dc, aw, dw, amt] of BOULDERS) {
    const da = ((((deg - a + 180) % 360) + 360) % 360) - 180;
    r += amt * Math.exp(-((da / aw) ** 2) - ((d - dc) / dw) ** 2) * Math.min(1, d / 1.5);
  }
  return Math.max(0.3, r);
}

/** (depth, radius) pairs at one angle — used by the waterfall for collisions. */
export function profileAtAngle(theta: number, count = 20): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < count; i++) {
    const d = 0.75 + (i / (count - 1)) * (BODY[BODY.length - 1][0] - 0.75);
    out.push([d, undersideRadiusAt(theta, d)]);
  }
  return out;
}

const SEGS = 120;

function buildUnderside(rim: Float32Array): BufferGeometry {
  // rows: grass edge (follows the terrain rim), overhang, soil, then the rock mass
  const depths: number[] = [];
  for (let k = 0; k < 26; k++) depths.push(0.75 + Math.pow(k / 25, 1.15) * (BODY[BODY.length - 1][0] - 0.75));
  const grid: Vector3[][] = [];
  for (let s = 0; s < SEGS; s++) {
    const a = (s / SEGS) * Math.PI * 2;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    const h = rim[Math.round((s / SEGS) * NS) % NS];
    const row: Vector3[] = [
      new Vector3(R * c, h, R * sn),
      new Vector3((R + 0.22) * c, h - 0.06, (R + 0.22) * sn),
      new Vector3((R + 0.16) * c, h - 0.3, (R + 0.16) * sn),
    ];
    for (const d of depths) {
      const rr = undersideRadiusAt(a, d);
      // a little hand-set jitter per facet column so the rock reads chiselled
      const jit = 0.06 * Math.sin(s * 2.7 + d * 1.3) + 0.04 * Math.sin(s * 5.1 - d * 0.7);
      row.push(new Vector3(rr * (1 + jit * 0.02) * c, -d + jit * 0.25, rr * (1 + jit * 0.02) * sn));
    }
    grid.push(row);
  }
  const rows = grid[0].length;
  const tip = new Vector3(0.3, -BODY[BODY.length - 1][0] - 0.4, -0.2);
  const pos: number[] = [];
  const push = (v: Vector3) => pos.push(v.x, v.y, v.z);
  for (let s = 0; s < SEGS; s++) {
    const s1 = (s + 1) % SEGS;
    for (let k = 0; k < rows - 1; k++) {
      const A = grid[s][k];
      const B = grid[s][k + 1];
      const Cc = grid[s1][k + 1];
      const D = grid[s1][k];
      // outward-facing winding (flat facets: non-indexed)
      push(A); push(Cc); push(B);
      push(A); push(D); push(Cc);
    }
    push(grid[s][rows - 1]); push(grid[s1][rows - 1]); push(tip);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  return g;
}

/** Grass edge -> thin soil band -> grey rock, darker toward the bottom. */
function createUndersideMaterial(rock: Texture) {
  void rock;
  return createToonMaterial({
    lit: '#ffffff',
    shade: '#c2bdd6',
    albedoChunk: /* glsl */ `
      float y = vQWorld.y;
      float ang = atan(vQWorld.z, vQWorld.x);
      vec3 rockTop = vec3(0.52, 0.5, 0.56);
      vec3 rockLow = vec3(0.36, 0.34, 0.42);
      vec3 c = mix(rockLow, rockTop, smoothstep(-13.0, -2.0, y));
      // faint vertical weathering streaks
      c *= 0.94 + 0.06 * sin(ang * 61.0 + y * 0.7) * sin(ang * 23.0);
      vec3 soil = vec3(0.47, 0.36, 0.28);
      float soilBand = smoothstep(-1.35, -0.75, y + 0.15 * sin(ang * 13.0));
      c = mix(c, soil, soilBand);
      vec3 grass = vec3(0.47, 0.55, 0.27);
      c = mix(c, grass, smoothstep(-0.12, 0.08, y));
      diffuseColor.rgb = c;
    `,
  });
}

/** Roots hanging out of the soil band: (angle, length, sway, thickness). */
const ROOTS: Array<[number, number, number, number]> = [
  [0.26, 3.2, 0.7, 0.07], [0.9, 4.5, -0.35, 0.09], [1.54, 2.4, 0.18, 0.055], [2.11, 5.5, 0.52, 0.1],
  [2.79, 2.8, -0.6, 0.06], [3.42, 6.0, 0.26, 0.11], [4.07, 3.0, 0.44, 0.065], [4.68, 4.0, -0.26, 0.08],
  [5.24, 2.2, 0.78, 0.055], [5.83, 5.0, -0.44, 0.09],
];

function buildRoots(): BufferGeometry {
  const geos: BufferGeometry[] = [];
  for (const [a, len, sway, thick] of ROOTS) {
    const out = new Vector3(Math.cos(a), 0, Math.sin(a));
    const side = new Vector3(-Math.sin(a), 0, Math.cos(a));
    const pts: Vector3[] = [];
    let p = out.clone().multiplyScalar(R - 0.1).setY(-0.6);
    pts.push(p.clone());
    p = p.clone().addScaledVector(out, 0.35).setY(-1.0);
    pts.push(p.clone());
    for (let k = 1; k <= 5; k++) {
      const t = k / 5;
      p = p.clone().addScaledVector(out, 0.15 * (1 - t)).addScaledVector(side, Math.sin(sway + t * 2.2) * 0.22);
      p.y -= len / 5;
      pts.push(p.clone());
    }
    pts.push(p.clone().addScaledVector(side, 0.12 * Math.sign(sway)).add(new Vector3(0, -0.12, 0)).addScaledVector(out, 0.08));
    const curve = new CatmullRomCurve3(pts);
    const tube = new TubeGeometry(curve, 24, thick, 6, false);
    // taper toward the tip
    const posAttr = tube.getAttribute('position');
    const segs = 24;
    const radial = 6 + 1;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const c = curve.getPointAt(t);
      const k = 1 - 0.85 * Math.pow(t, 0.8);
      for (let j = 0; j < radial; j++) {
        const idx = i * radial + j;
        const v = new Vector3().fromBufferAttribute(posAttr, idx).sub(c).multiplyScalar(k).add(c);
        posAttr.setXYZ(idx, v.x, v.y, v.z);
      }
    }
    tube.computeVertexNormals();
    geos.push(tube);
  }
  return mergeGeos(geos);
}

function mergeGeos(list: BufferGeometry[]): BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  let off = 0;
  for (const g of list) {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nrm.push(n.getX(i), n.getY(i), n.getZ(i));
    }
    const ix = g.getIndex()!;
    for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + off);
    off += p.count;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
  g.setIndex(idx);
  return g;
}

export const ISLAND_BOTTOM = -BODY[BODY.length - 1][0] - 0.4;
