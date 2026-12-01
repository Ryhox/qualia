import { drawStroke, drawStrokes, SHEET, type Stroke } from './strokes';

/**
 * The paint bucket: floods the area under the cursor and turns it into a
 * vector shape (so that it boils like everything else), slipped in underneath
 * the lines round it.
 */
const N = SHEET;
/** Gaps in a line up to about twice this wide (sheet units) do not leak. */
const GAP = 3;
/** How far the paint reaches under the lines. */
const UNDER = 3;
const TOLERANCE = 36;
const SMALL = 128;

export type BucketResult = { strokes: Stroke[] } | { problem: string };

function canvas(size: number): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c.getContext('2d', { willReadFrequently: true })!;
}

/** Distance (steps) of every pixel to the nearest marked one; chamfer 3-4, divided by 3. */
function distanceTo(mark: Uint8Array): Float32Array {
  const d = new Float32Array(N * N);
  for (let i = 0; i < d.length; i++) d[i] = mark[i] ? 0 : 1e6;
  const relax = (i: number, x: number, y: number, dx: number, dy: number, w: number) => {
    const a = x + dx;
    const b = y + dy;
    if (a >= 0 && b >= 0 && a < N && b < N) d[i] = Math.min(d[i], d[b * N + a] + w);
  };
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      relax(i, x, y, -1, 0, 1);
      relax(i, x, y, 0, -1, 1);
      relax(i, x, y, -1, -1, 1.4);
      relax(i, x, y, 1, -1, 1.4);
    }
  }
  for (let y = N - 1; y >= 0; y--) {
    for (let x = N - 1; x >= 0; x--) {
      const i = y * N + x;
      relax(i, x, y, 1, 0, 1);
      relax(i, x, y, 0, 1, 1);
      relax(i, x, y, 1, 1, 1.4);
      relax(i, x, y, -1, 1, 1.4);
    }
  }
  return d;
}

function flood(start: number, open: (i: number) => boolean): Uint8Array {
  const out = new Uint8Array(N * N);
  const stack = [start];
  out[start] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % N;
    const visit = (j: number) => {
      if (!out[j] && open(j)) {
        out[j] = 1;
        stack.push(j);
      }
    };
    if (x > 0) visit(i - 1);
    if (x < N - 1) visit(i + 1);
    if (i >= N) visit(i - N);
    if (i < N * (N - 1)) visit(i + N);
  }
  return out;
}

/** Outlines of a mask as closed loops (outer edges and holes). */
function trace(mask: Uint8Array): number[][] {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < N && y < N && mask[y * N + x] === 1;
  const W = N + 1;
  // directed edges between pixel corners, the filled side always on the right
  const next = new Map<number, number[]>();
  const edge = (x0: number, y0: number, x1: number, y1: number) => {
    const a = y0 * W + x0;
    const list = next.get(a);
    if (list) list.push(y1 * W + x1);
    else next.set(a, [y1 * W + x1]);
  };
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (!on(x, y)) continue;
      if (!on(x, y - 1)) edge(x, y, x + 1, y);
      if (!on(x + 1, y)) edge(x + 1, y, x + 1, y + 1);
      if (!on(x, y + 1)) edge(x + 1, y + 1, x, y + 1);
      if (!on(x - 1, y)) edge(x, y + 1, x, y);
    }
  }
  const loops: number[][] = [];
  for (const start of next.keys()) {
    while (next.get(start)?.length) {
      const loop: number[] = [];
      let a = start;
      do {
        loop.push(a % W, Math.floor(a / W));
        a = next.get(a)!.pop()!;
      } while (a !== start && next.get(a)?.length);
      loops.push(loop);
    }
  }
  return loops;
}

function area(p: number[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    s += p[i] * p[j + 1] - p[j] * p[i + 1];
  }
  return Math.abs(s / 2);
}

/** Fewer points for the same outline: steps are averaged out, then straight runs thinned. */
function simplify(p: number[]): number[] {
  const n = p.length / 2;
  const smooth: number[] = [];
  for (let i = 0; i < n; i++) {
    let x = 0;
    let y = 0;
    for (let k = -3; k <= 3; k++) {
      const j = (i + k + n) % n;
      x += p[j * 2];
      y += p[j * 2 + 1];
    }
    smooth.push(x / 7, y / 7);
  }
  const keep = new Uint8Array(n);
  const ranges: Array<[number, number]> = [[0, Math.floor(n / 2)], [Math.floor(n / 2), n - 1]];
  while (ranges.length) {
    const [a, b] = ranges.pop()!;
    keep[a] = keep[b] = 1;
    const dx = smooth[b * 2] - smooth[a * 2];
    const dy = smooth[b * 2 + 1] - smooth[a * 2 + 1];
    const len = Math.hypot(dx, dy) || 1;
    let far = 0.8;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((smooth[i * 2] - smooth[a * 2]) * dy - (smooth[i * 2 + 1] - smooth[a * 2 + 1]) * dx) / len;
      if (d > far) {
        far = d;
        at = i;
      }
    }
    if (at >= 0) ranges.push([a, at], [at, b]);
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(Math.round(smooth[i * 2] * 10) / 10, Math.round(smooth[i * 2 + 1] * 10) / 10);
  return out;
}

/** The topmost line right under the cursor, if any. */
function lineAt(strokes: Stroke[], x: number, y: number): number {
  for (let i = strokes.length - 1; i >= 0; i--) {
    const s = strokes[i];
    if (s.tool !== 'line') continue;
    const r = s.width / 2 + 0.5;
    const p = s.points;
    for (let k = 0; k < p.length; k += 2) {
      const ex = k + 2 < p.length ? p[k + 2] : p[k];
      const ey = k + 2 < p.length ? p[k + 3] : p[k + 1];
      const dx = ex - p[k];
      const dy = ey - p[k + 1];
      const t = Math.min(1, Math.max(0, ((x - p[k]) * dx + (y - p[k + 1]) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(p[k] + dx * t - x, p[k + 1] + dy * t - y) < r) return i;
    }
  }
  return -1;
}

/** Where in the drawing order the paint belongs: over whatever it covers, under the lines round it. */
function layerFor(strokes: Stroke[], region: Uint8Array, near: Float32Array): number {
  const samples: number[] = [];
  const inside: number[] = [];
  for (let i = 0; i < region.length; i++) if (region[i]) inside.push(i);
  for (let k = 0; k < 60; k++) samples.push(inside[Math.floor((k / 60) * inside.length)]);
  const ctx = canvas(SMALL);
  const scale = SMALL / N;
  let covered = 0;
  let border = strokes.length;
  strokes.forEach((s, idx) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, SMALL, SMALL);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawStroke(ctx, s.tool === 'erase' ? { ...s, tool: 'line' } : s, 0);
    const data = ctx.getImageData(0, 0, SMALL, SMALL).data;
    const hits = samples.filter((i) => {
      const x = Math.floor((i % N) * scale);
      const y = Math.floor(Math.floor(i / N) * scale);
      return data[(y * SMALL + x) * 4 + 3] > 120;
    }).length;
    if (hits > samples.length * 0.15) covered = idx + 1;
    else if (s.tool === 'line' && border === strokes.length) {
      for (let k = 0; k < s.points.length; k += 2) {
        const x = Math.min(N - 1, Math.round(s.points[k]));
        const y = Math.min(N - 1, Math.round(s.points[k + 1]));
        if (near[y * N + x] < s.width / 2 + GAP + 5) {
          border = idx;
          break;
        }
      }
    }
  });
  return Math.max(covered, border);
}

/** Pour `color` in at (x, y). Returns the new list of strokes, or why it did not work. */
export function pour(strokes: Stroke[], x: number, y: number, color: string, seed: number): BucketResult {
  const line = lineAt(strokes, x, y);
  if (line >= 0) return { strokes: strokes.map((s, i) => (i === line ? { ...s, color } : s)) };

  const ctx = canvas(N);
  drawStrokes(ctx, strokes, 0);
  const px = ctx.getImageData(0, 0, N, N).data;
  const start = Math.min(N - 1, Math.floor(y)) * N + Math.min(N - 1, Math.floor(x));
  const at = start * 4;
  const wall = new Uint8Array(N * N);
  const clear = px[at + 3] < 100;
  for (let i = 0; i < N * N; i++) {
    const k = i * 4;
    const same = clear
      ? px[k + 3] < 100
      : px[k + 3] >= 100 &&
        Math.abs(px[k] - px[at]) < TOLERANCE &&
        Math.abs(px[k + 1] - px[at + 1]) < TOLERANCE &&
        Math.abs(px[k + 2] - px[at + 2]) < TOLERANCE;
    wall[i] = same ? 0 : 1;
  }
  const toWall = distanceTo(wall);
  // keep away from the walls so that small gaps are shut (in tight corners, just fill what is there)
  let reach = GAP;
  if (toWall[start] <= GAP) reach = 0;
  const region = flood(start, (i) => toWall[i] > reach);
  for (let k = 0; k < N; k++) {
    if (region[k] || region[(N - 1) * N + k] || region[k * N] || region[k * N + N - 1]) return { problem: 'that shape is open somewhere' };
  }
  const near = distanceTo(region);
  const paint = new Uint8Array(N * N);
  for (let i = 0; i < paint.length; i++) paint[i] = near[i] <= reach + UNDER ? 1 : 0;
  const loops = trace(paint)
    .filter((l) => area(l) > 30)
    .sort((a, b) => area(b) - area(a))
    .map(simplify)
    .filter((l) => l.length >= 8);
  if (!loops.length) return { problem: 'there is nothing to fill' };
  const stroke: Stroke = { tool: 'bucket', color, width: 4, points: loops[0], loops, seed };
  const layer = layerFor(strokes, region, near);
  return { strokes: [...strokes.slice(0, layer), stroke, ...strokes.slice(layer)] };
}
