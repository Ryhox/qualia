/**
 * The shape of the island, defined in code: gentle hills, a pond, and two
 * streams that run through openings in the wall and fall off the rim.
 * Everything that needs the ground (terrain mesh, water, grass, spawning,
 * later the character) asks this module.
 */

export const ISLAND_RADIUS = 25;
export const WATER_LEVEL = 0;
export const STREAM_BED = -0.32;

export const POND = { x: -3.5, z: 2.0, r: 3.6, bed: -0.6 };

/** Hand-placed hills: x, z, radius, height. */
const HILLS: Array<[number, number, number, number]> = [
  [-9, -8, 7, 2.6], // the hero hill (the big oak stands on it)
  [8, -9, 6, 1.8],
  [-1, -14.5, 5.5, 1.5],
  [12.5, -1.5, 4.5, 1.1],
  [-14, -3, 5, 1.4],
  [4, 12.5, 4.5, 0.9],
  [-6, 11, 4, 0.8],
  [15, -10, 3.5, 1.2],
  [-17, -12, 4.5, 1.7], // back-left rise toward the edge
  [17, -14, 4, 1.3],
  [-19, 5.5, 3.5, 0.9],
  [19, 3.5, 3, 0.7],
  [-4, -20, 4, 1.1],
];

export interface Stream {
  name: string;
  width: number;
  /** Dense polyline (x, z) from the pond to beyond the rim. */
  points: Array<[number, number]>;
}

const STREAM_CTRL: Array<{ name: string; width: number; ctrl: Array<[number, number]> }> = [
  {
    name: 'east',
    width: 1.5,
    ctrl: [[-0.5, 2.6], [3.0, 4.6], [7.0, 5.6], [11.0, 6.4], [15.0, 8.3], [18.5, 9.9], [20.7, 11.0], [22.4, 11.9], [26.2, 13.9]],
  },
  {
    name: 'west',
    width: 1.1,
    ctrl: [[-6.7, 2.8], [-10.0, 4.2], [-13.5, 4.6], [-17.0, 5.6], [-20.0, 7.1], [-22.0, 8.0], [-25.8, 9.4]],
  },
];

function catmull(ctrl: Array<[number, number]>, step = 0.3): Array<[number, number]> {
  const P = ctrl;
  const ext: Array<[number, number]> = [
    [2 * P[0][0] - P[1][0], 2 * P[0][1] - P[1][1]],
    ...P,
    [2 * P[P.length - 1][0] - P[P.length - 2][0], 2 * P[P.length - 1][1] - P[P.length - 2][1]],
  ];
  const out: Array<[number, number]> = [];
  for (let i = 0; i < P.length - 1; i++) {
    const [p0, p1, p2, p3] = [ext[i], ext[i + 1], ext[i + 2], ext[i + 3]];
    const n = Math.max(2, Math.floor(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let s = 0; s < n; s++) {
      const t = s / n;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(P[P.length - 1]);
  return out;
}

export const STREAMS: Stream[] = STREAM_CTRL.map((s) => ({ name: s.name, width: s.width, points: catmull(s.ctrl) }));

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Distance from (x, z) to a polyline, plus the unit tangent of the closest segment. */
export function distToStream(x: number, z: number, s: Stream): { d: number; tx: number; tz: number } {
  let best = 1e9;
  let tx = 1;
  let tz = 0;
  const p = s.points;
  for (let i = 0; i < p.length - 1; i++) {
    const ax = p[i][0];
    const az = p[i][1];
    const bx = p[i + 1][0] - ax;
    const bz = p[i + 1][1] - az;
    const l2 = bx * bx + bz * bz || 1e-9;
    const t = Math.min(Math.max(((x - ax) * bx + (z - az) * bz) / l2, 0), 1);
    const dx = ax + bx * t - x;
    const dz = az + bz * t - z;
    const d = dx * dx + dz * dz;
    if (d < best) {
      best = d;
      const l = Math.sqrt(l2);
      tx = bx / l;
      tz = bz / l;
    }
  }
  return { d: Math.sqrt(best), tx, tz };
}

export function pondRadius(angle: number): number {
  return POND.r * (1 + 0.12 * Math.sin(3 * angle + 0.7) + 0.07 * Math.sin(5 * angle + 2.1));
}

function baseHeight(x: number, z: number): number {
  let h = 0.5 + 0.18 * Math.sin(x * 0.21 + 1.3) * Math.cos(z * 0.17 - 0.4) + 0.12 * Math.sin(x * 0.11 - 0.6 + z * 0.09)
    + 0.06 * Math.sin(x * 0.43 + 2.1) * Math.sin(z * 0.37 + 0.3);
  for (const [hx, hz, hr, hh] of HILLS) h += hh * Math.exp(-((x - hx) ** 2 + (z - hz) ** 2) / (hr * hr));
  // round the edge off a little (the land curls over the rim) but keep its rise and fall
  const t = smoothstep(ISLAND_RADIUS - 3.5, ISLAND_RADIUS, Math.hypot(x, z));
  return h * (1 - t) + (h * 0.65 + 0.12) * t;
}

/** Terrain height (metres) at x, z. */
export function heightAt(x: number, z: number): number {
  let h = baseHeight(x, z);
  const ang = Math.atan2(z - POND.z, x - POND.x);
  const dp = Math.hypot(x - POND.x, z - POND.z) / pondRadius(ang);
  const sp = smoothstep(0.55, 1.3, dp);
  h = POND.bed + (h - POND.bed) * sp;
  for (const s of STREAMS) {
    const { d } = distToStream(x, z, s);
    const ss = smoothstep(s.width * 0.3, s.width * 0.5 + 0.9, d);
    h = Math.min(h, STREAM_BED + (h - STREAM_BED) * ss);
  }
  return h;
}

/** Water depth at x, z (0 on land). */
export function waterDepth(x: number, z: number): number {
  return Math.max(0, WATER_LEVEL - heightAt(x, z));
}

/** Where each stream leaves the island rim: position, flow direction and water half-width. */
export function streamExits(): Array<{ x: number; z: number; dx: number; dz: number; halfWidth: number }> {
  return STREAMS.map((s) => {
    const i = Math.max(1, s.points.findIndex(([x, z]) => Math.hypot(x, z) >= ISLAND_RADIUS - 0.02));
    const a = s.points[i - 1];
    const b = s.points[Math.min(i + 1, s.points.length - 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    // half width where the bank rises through the water level (inverse of the bank smoothstep)
    const f = (WATER_LEVEL - STREAM_BED) / (0.42 - STREAM_BED);
    let t = 0.5;
    for (let k = 0; k < 30; k++) t -= ((t * t * (3 - 2 * t) - f) / Math.max(6 * t * (1 - t), 1e-3)) * 0.5;
    return {
      x: s.points[i][0],
      z: s.points[i][1],
      dx: (b[0] - a[0]) / l,
      dz: (b[1] - a[1]) / l,
      halfWidth: s.width * 0.3 + t * (s.width * 0.2 + 0.9),
    };
  });
}

// ------------------------------------------------------------ fast height lookups
const GRID = 256;
const GRID_EXT = ISLAND_RADIUS + 1;
let grid: Float32Array | null = null;

/** Height from a cached 256² grid (bilinear) — fast enough for tens of thousands of queries. */
export function heightFast(x: number, z: number): number {
  if (!grid) {
    grid = new Float32Array(GRID * GRID);
    for (let r = 0; r < GRID; r++) {
      const gz = -GRID_EXT + (2 * GRID_EXT * r) / (GRID - 1);
      for (let c = 0; c < GRID; c++) {
        const gx = -GRID_EXT + (2 * GRID_EXT * c) / (GRID - 1);
        grid[r * GRID + c] = heightAt(gx, gz);
      }
    }
  }
  const fx = ((x + GRID_EXT) / (2 * GRID_EXT)) * (GRID - 1);
  const fz = ((z + GRID_EXT) / (2 * GRID_EXT)) * (GRID - 1);
  const c0 = Math.max(0, Math.min(GRID - 2, Math.floor(fx)));
  const r0 = Math.max(0, Math.min(GRID - 2, Math.floor(fz)));
  const tx = Math.min(1, Math.max(0, fx - c0));
  const tz = Math.min(1, Math.max(0, fz - r0));
  const a = grid[r0 * GRID + c0];
  const b = grid[r0 * GRID + c0 + 1];
  const c = grid[(r0 + 1) * GRID + c0];
  const d = grid[(r0 + 1) * GRID + c0 + 1];
  return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
}
