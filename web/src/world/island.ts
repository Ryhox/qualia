import { BufferAttribute, BufferGeometry, Group, Mesh, Texture, Vector2, Vector3 } from 'three';
import { createToonMaterial } from '../render/toonMaterial';
import { MEADOW_GLSL, meadowUniforms } from '../render/meadow';
import { createGroundMaterial } from './ground';
import { heightAt, ISLAND_RADIUS, streamExits } from './terrainShape';

/**
 * The floating island, generated in code:
 *  - the grassy top (heights from terrainShape),
 *  - the underside: the meadow rolls softly over the rim, then one chunky,
 *    faceted mass of earth — a painted cross-section of soil layers that get
 *    thicker and darker with depth, with stones stuck in them (one mesh).
 */
const NR = 96;
const NS = 360;
const R = ISLAND_RADIUS;
/** Columns of the underside (the rim of the top mesh is interpolated from these, so they meet exactly). */
const SEGS = 180;

export class Island {
  readonly group = new Group();
  readonly top: Mesh;

  constructor(tex: { grass: Texture; ticks: Texture }) {
    const rim = rimHeights();
    this.top = new Mesh(buildTop(rim), createGroundMaterial(tex.grass, tex.ticks));
    this.top.receiveShadow = true;
    this.top.name = 'island_top';

    const under = new Mesh(buildUnderside(rim), createUndersideMaterial(tex.grass));
    under.name = 'island_under';
    under.receiveShadow = true;
    under.castShadow = true;
    this.group.add(this.top, under);
  }
}

// ------------------------------------------------------------ rim
function rimHeights(): Float32Array {
  const rim = new Float32Array(SEGS);
  for (let s = 0; s < SEGS; s++) {
    const a = (s / SEGS) * Math.PI * 2;
    rim[s] = heightAt(Math.cos(a) * R, Math.sin(a) * R);
  }
  return rim;
}

function rimAt(rim: Float32Array, a: number): number {
  const f = ((((a / (Math.PI * 2)) % 1) + 1) % 1) * SEGS;
  const i = Math.floor(f);
  const t = f - i;
  return rim[i % SEGS] * (1 - t) + rim[(i + 1) % SEGS] * t;
}

// ------------------------------------------------------------ top
function buildTop(rim: Float32Array): BufferGeometry {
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
      // the outermost ring follows the underside's rim exactly (no cracks)
      pos[k++] = i === NR ? rimAt(rim, a) : heightAt(x, z);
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
  return g;
}

/**
 * The underside: the soft grass lip, then one chunky mass of earth — a rounded
 * bowl with big hand-placed lumps bulging out of it, shaded in flat facets.
 */
// base shape: (depth below 0, radius)
const BODY: Array<[number, number]> = [
  [0.75, R + 0.08], [2.0, R - 0.1], [4.0, R - 0.9], [6.5, R - 2.4], [9.0, R - 4.4],
  [11.5, R - 7.0], [13.8, R - 10.2], [15.6, R - 13.6], [16.9, R - 17.0], [17.7, R - 20.2],
  [18.1, R - 22.8], [18.25, 0.6],
];

/** Lumps bulging out of the mass: (angle°, depth, angular width°, depth width, amount m). */
const BOULDERS: Array<[number, number, number, number, number]> = [
  [20, 4.0, 18, 2.6, 2.0], [65, 8.5, 24, 3.4, 3.2], [110, 5.0, 16, 2.4, 1.8], [150, 11.5, 22, 3.0, 2.8],
  [200, 6.5, 26, 3.2, 2.8], [245, 3.2, 14, 1.8, 1.4], [290, 10.0, 22, 3.4, 3.4], [330, 5.8, 18, 2.6, 2.0],
  // lumps along the broad, rounded bottom
  [100, 15.5, 30, 2.2, 2.4], [270, 16.0, 26, 2.0, 2.0], [180, 17.0, 40, 1.4, 1.6], [5, 15.0, 28, 2.2, 2.2],
  [40, 17.3, 30, 1.2, 1.4], [225, 17.4, 34, 1.2, 1.5],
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

/** Radius of the earth mass at angle (radians) and depth (m below 0). */
export function undersideRadiusAt(theta: number, d: number): number {
  const deg = (theta * 180) / Math.PI;
  // broad, hand-set lobes make the mass lopsided instead of a perfect bowl
  const k = Math.min(1, d / 4);
  let r = baseRadius(d) * (1 + k * (0.06 * Math.sin(3 * theta + 1.0) + 0.04 * Math.sin(5 * theta + 2.0)));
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

/** The grass rolls over the rim: (outward offset m, drop below the rim m) per lip row. */
const LIP: Array<[number, number]> = [
  [0.0, 0.0], [0.1, 0.035], [0.17, 0.13], [0.2, 0.27], [0.18, 0.44], [0.12, 0.62],
];
const BODY_ROWS = 26;

/** Angles where the streams leave the island, with their angular half width. */
function fallAngles(): Array<[number, number]> {
  return streamExits().map((e) => [Math.atan2(e.z, e.x), (e.halfWidth / R) * 1.8]);
}

function buildUnderside(rim: Float32Array): BufferGeometry {
  const falls = fallAngles();
  // a blurred rim: where a stream cuts a dip into the rim, the lip below it
  // sags smoothly into the dip instead of forming hard corners
  const blur: number[] = [];
  for (let s = 0; s < SEGS; s++) {
    let sum = 0;
    let wsum = 0;
    for (let o = -6; o <= 6; o++) {
      const w = Math.exp(-((o / 2.5) ** 2));
      sum += rim[(s + o + SEGS) % SEGS] * w;
      wsum += w;
    }
    blur.push(sum / wsum);
  }
  const grid: Vector3[][] = [];
  const rimH: number[] = [];
  for (let s = 0; s < SEGS; s++) {
    const a = (s / SEGS) * Math.PI * 2;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    const h = rim[s];
    rimH.push(h);
    // where the water spills over, the lip is worn flush
    let notch = 0;
    for (const [fa, fw] of falls) {
      const da = Math.atan2(Math.sin(a - fa), Math.cos(a - fa));
      notch = Math.max(notch, Math.exp(-((da / fw) ** 2)));
    }
    const hl = Math.min(h, blur[s]);
    const row: Vector3[] = LIP.map(([o, dy], k) => {
      const y = k === 0 ? h : Math.min(h, hl + (h - hl) * Math.max(0, 1 - k / 2)) - dy;
      return new Vector3((R + o * (1 - notch)) * c, y, (R + o * (1 - notch)) * sn);
    });
    const d0 = Math.max(BODY[0][0], LIP[LIP.length - 1][1] - hl + 0.25);
    const dEnd = BODY[BODY.length - 1][0];
    for (let k = 0; k < BODY_ROWS; k++) {
      const d = d0 + Math.pow(k / (BODY_ROWS - 1), 1.15) * (dEnd - d0);
      const rr = undersideRadiusAt(a, d);
      // a little hand-set jitter per facet column so the earth reads chiselled
      const jit = 0.06 * Math.sin(s * 2.7 + d * 1.3) + 0.04 * Math.sin(s * 5.1 - d * 0.7);
      row.push(new Vector3(rr * (1 + jit * 0.02) * c, -d + jit * 0.25, rr * (1 + jit * 0.02) * sn));
    }
    grid.push(row);
  }
  const rows = grid[0].length;
  const lipRows = LIP.length;

  // smooth normals for the grass lip (it rolls softly), flat facets for the earth
  const smooth: Vector3[][] = grid.map((row, s) =>
    row.map((_, k) => {
      if (k >= lipRows) return new Vector3();
      const across = grid[(s + 1) % SEGS][k].clone().sub(grid[(s + SEGS - 1) % SEGS][k]);
      const down = grid[s][Math.min(k + 1, rows - 1)].clone().sub(grid[s][Math.max(k - 1, 0)]);
      const n = new Vector3().crossVectors(across, down).normalize();
      const out = new Vector3(row[k].x, 0, row[k].z).normalize();
      if (n.dot(out) < 0) n.negate();
      // the very rim matches the meadow's (mostly upward) normal
      if (k === 0) n.lerp(new Vector3(0, 1, 0), 0.6).normalize();
      return n;
    }),
  );

  const pos: number[] = [];
  const nrm: number[] = [];
  const rh: number[] = [];
  const tri = (s0: number, k0: number, s1: number, k1: number, s2: number, k2: number) => {
    const A = grid[s0][k0];
    const B = grid[s1][k1];
    const C = grid[s2][k2];
    const flat = new Vector3().crossVectors(B.clone().sub(A), C.clone().sub(A)).normalize();
    for (const [s, k, v] of [[s0, k0, A], [s1, k1, B], [s2, k2, C]] as Array<[number, number, Vector3]>) {
      pos.push(v.x, v.y, v.z);
      const n = Math.max(k0, k1, k2) < lipRows ? smooth[s][k] : flat;
      nrm.push(n.x, n.y, n.z);
      rh.push(rimH[s]); // per vertex, so the grass edge runs on smoothly from column to column
    }
  };
  const tip = new Vector3(1.2, -BODY[BODY.length - 1][0] - 0.25, -0.8);
  for (let s = 0; s < SEGS; s++) {
    const s1 = (s + 1) % SEGS;
    for (let k = 0; k < rows - 1; k++) {
      // outward-facing winding
      tri(s, k, s1, k + 1, s, k + 1);
      tri(s, k, s1, k, s1, k + 1);
    }
    const A = grid[s][rows - 1];
    const B = grid[s1][rows - 1];
    const flat = new Vector3().crossVectors(B.clone().sub(A), tip.clone().sub(A)).normalize();
    for (const [v, h] of [[A, rimH[s]], [B, rimH[s1]], [tip, rimH[s]]] as Array<[Vector3, number]>) {
      pos.push(v.x, v.y, v.z);
      nrm.push(flat.x, flat.y, flat.z);
      rh.push(h);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
  g.setAttribute('aRimH', new BufferAttribute(new Float32Array(rh), 1));
  return g;
}

/**
 * The meadow hanging over the rim (the very same grass as on top), then the
 * earth: a painted cross-section of wavy soil layers — warm browns and ochres
 * near the top, dusty plum-browns deeper down, every layer lit along its top
 * edge with a broken ink line under it, stones stuck in it, and dark wet
 * streaks where the waterfalls run down. All edges crisp and anti-aliased.
 */
function createUndersideMaterial(grass: Texture) {
  const falls = fallAngles();
  return createToonMaterial({
    lit: '#ffffff',
    shade: '#c2bdd6',
    rim: 0,
    uniforms: {
      ...meadowUniforms(grass),
      uFall: { value: falls.map(([a, w]) => new Vector2(a, w)) },
    },
    vertexPars: /* glsl */ `
      attribute float aRimH;
      varying float vRimH;
    `,
    vertexChunk: /* glsl */ `
      vRimH = aRimH;
    `,
    fragPars: MEADOW_GLSL + /* glsl */ `
      uniform vec2 uFall[${falls.length}];
      varying float vRimH;
      float qInk = 0.0;
      float crisp(float s) { float w = fwidth(s); return smoothstep(-w, w, s); }
      float edgeLine(float s, float px) { float w = fwidth(s); return 1.0 - smoothstep(w * px * 0.5, w * px, abs(s)); }
    `,
    albedoChunk: /* glsl */ `
      float y = vQWorld.y;
      float ang = atan(vQWorld.z, vQWorld.x);
      float dr = vRimH - y;                                         // depth below the grass rim
      vec3 wn = normalize(cross(dFdx(vQWorld), dFdy(vQWorld)));
      // gentle waves on the boundaries (whole frequencies, so there is no seam)
      float wav = 0.07 * sin(ang * 9.0 + 1.0) + 0.05 * sin(ang * 21.0 + 0.3) + 0.035 * sin(ang * 47.0 + 2.0);

      // ---- soil layers: thicker and darker with depth
      // (measured from a fixed height, not from the rim, so the layers run straight
      //  on beneath the dips where the streams cut through)
      float uy = -0.05 - y;
      float u = max(uy, 0.0) + 0.25 * sin(ang * 6.0 + 1.0) + 0.15 * sin(ang * 15.0) + 0.08 * sin(ang * 37.0 + y * 0.8);
      float lb = 7.0 * log(1.0 + max(u, 0.0) / 2.2);
      float layer = floor(lb);
      float lf = fract(lb);                                         // 0 = top of the layer
      float lh = fract(sin(layer * 12.9898 + 4.1) * 43758.5453);
      float deep = smoothstep(1.0, 16.0, dr);
      vec3 soilC = mix(mix(vec3(0.55, 0.38, 0.24), vec3(0.66, 0.48, 0.30), lh),
                       mix(vec3(0.42, 0.30, 0.27), vec3(0.53, 0.40, 0.34), lh), deep);
      soilC = mix(soilC, soilC * 0.74, step(0.8, lh));               // now and then a dark layer
      soilC = mix(soilC, vec3(0.74, 0.62, 0.46), step(lh, 0.12) * 0.6); // ... or a pale, sandy one
      soilC *= mix(1.12, 0.84, smoothstep(0.0, 1.0, lf));           // lit along the top of each layer
      soilC *= 1.0 + 0.08 * (1.0 - smoothstep(0.0, 0.07, lf));
      // rich dark topsoil right under the grass
      soilC = mix(vec3(0.37, 0.27, 0.2), soilC, smoothstep(0.85, 1.25, dr + wav * 1.5));
      float lineK = step(0.32, qNoise(vec2(ang * 40.0, layer * 3.1)));  // broken, hand-drawn lines
      // (no layer lines above the first layer, where the layers would stand on end)
      float layerInk = (edgeLine(lf, 1.5) + edgeLine(lf - 1.0, 1.5)) * lineK * step(1.0, dr) * smoothstep(0.15, 0.6, uy);

      // ---- stones stuck in the earth (more of them deeper down)
      vec2 sq = vec2(ang * 25.0 * 0.55, y * 1.0);
      vec2 si = floor(sq);
      float sh = fract(sin(dot(si, vec2(41.3, 289.1))) * 43758.5453);
      vec2 sf = fract(sq) - 0.5 + (vec2(fract(sh * 7.3), fract(sh * 13.1)) - 0.5) * 0.3;
      float has = step(mix(0.94, 0.88, deep), sh) * step(1.3, dr);
      float stoneD = length(sf * vec2(1.0, 1.5)) - (0.17 + 0.1 * fract(sh * 29.0));
      float stone = (1.0 - crisp(stoneD)) * has;
      vec3 stoneC = vec3(0.72, 0.69, 0.76) * (0.9 + 0.15 * fract(sh * 3.7)) * mix(0.84, 1.08, smoothstep(-0.2, 0.2, sf.y));
      soilC = mix(soilC, stoneC, stone);

      // ---- dark, wet streaks where the waterfalls run down
      float wet = 0.0;
      for (int i = 0; i < ${falls.length}; i++) {
        float da = atan(sin(ang - uFall[i].x), cos(ang - uFall[i].x));
        wet = max(wet, exp(-pow(da / uFall[i].y, 2.0)));
      }
      soilC = mix(soilC, soilC * vec3(0.62, 0.66, 0.74), wet * smoothstep(0.3, 1.2, dr) * 0.85);

      vec3 c = soilC;
      // stone outlines thin out with distance so far away they don't read as holes
      float far = smoothstep(18.0, 60.0, length(cameraPosition - vQWorld));
      float ink = max(layerInk * 0.5 * (1.0 - stone), edgeLine(stoneD, 1.2) * has * (1.0 - far * 0.7));

      // ---- the meadow rolls over the rim (same grass as on top)
      float sGrass = 0.48 + wav - dr;
      // no grass where the water runs over the rim: it is worn down to wet earth there
      float worn = smoothstep(0.35, 0.7, wet);
      float noLine = smoothstep(0.08, 0.35, wet);   // the edge line fades out before the notch
      float grassK = crisp(sGrass) * (1.0 - worn);
      if (grassK > 0.0) {
        vec2 wxz = pow(abs(wn.xz), vec2(4.0));
        vec3 gc = mix(qMeadow(vQWorld.xz, vQWorld.zy), qMeadow(vQWorld.xz, vQWorld.xy), wxz.y / (wxz.x + wxz.y + 1e-4));
        gc *= mix(0.92, 1.0, smoothstep(0.45, 0.05, dr));
        c = mix(c, gc, grassK);
        ink *= 1.0 - grassK;
      }
      ink = max(ink, edgeLine(sGrass, 2.0) * (1.0 - noLine));
      ink *= 1.0 - noLine * smoothstep(3.5, 1.5, dr);   // no lines at all right under the waterfalls
      qInk = clamp(ink, 0.0, 1.0);
      diffuseColor.rgb = c;
    `,
    postChunk: /* glsl */ `
      outgoingLight = mix(outgoingLight, uInk * mix(vec3(1.0), uShadeTint, 0.5), qInk);
    `,
  });
}
