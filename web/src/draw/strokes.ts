/**
 * Hand-drawn strokes and their "line boil": a drawing is kept as vectors and
 * rendered as a few slightly different frames, as if it had been traced again
 * and again by hand. Cycling through the frames makes the lines live.
 */
export type Tool = 'line' | 'fill' | 'bucket' | 'erase';

export interface Stroke {
  tool: Tool;
  color: string;
  width: number;
  /** x0, y0, x1, y1, … on the sheet (0..SHEET, y down). */
  points: number[];
  /** Bucket fills: all outlines, the biggest (= points) first, then holes. */
  loops?: number[][];
  seed: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const SHEET = 512;
export const BOIL_FRAMES = 4;
export const BOIL_FPS = 6;

/** Distance between points along a resampled stroke. */
const STEP = 6;
/** How long the wobbles along a line are. */
const WAVE = 26;

function hash(n: number): number {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
}

/** Smooth 1D noise, -1..1. */
function noise(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const a = hash(i + seed * 17.17);
  const b = hash(i + 1 + seed * 17.17);
  return (a + (b - a) * u) * 2 - 1;
}

/** Evenly spaced points along a stroke. */
function resample(p: number[]): number[] {
  const out = [p[0], p[1]];
  let carry = 0;
  for (let i = 2; i < p.length; i += 2) {
    const ax = p[i - 2];
    const ay = p[i - 1];
    const dx = p[i] - ax;
    const dy = p[i + 1] - ay;
    const len = Math.hypot(dx, dy);
    let d = STEP - carry;
    while (d <= len) {
      out.push(ax + (dx * d) / len, ay + (dy * d) / len);
      d += STEP;
    }
    carry = len - (d - STEP);
  }
  if (carry > 1) out.push(p[p.length - 2], p[p.length - 1]);
  return out;
}

function wobble(s: Stroke, frame: number, points = s.points): number[] {
  const pts = resample(points);
  const amp = 1.5 + s.width * 0.07;
  const k = s.seed + frame * 31;
  for (let i = 0; i < pts.length; i += 2) {
    const along = ((i / 2) * STEP) / WAVE;
    pts[i] += noise(along, k) * amp;
    pts[i + 1] += noise(along, k + 7.3) * amp;
  }
  return pts;
}

function drawLine(ctx: CanvasRenderingContext2D, s: Stroke, pts: number[], frame: number): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const k = s.seed + frame * 31 + 3.1;
  if (pts.length === 2) {
    ctx.beginPath();
    ctx.arc(pts[0], pts[1], (s.width / 2) * (1 + noise(0.5, k) * 0.15), 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  // piece by piece, so the line swells and thins a little like ink
  let px = pts[0];
  let py = pts[1];
  for (let i = 2; i < pts.length; i += 2) {
    const last = i === pts.length - 2;
    const mx = last ? pts[i] : (pts[i] + pts[i - 2]) / 2;
    const my = last ? pts[i + 1] : (pts[i + 1] + pts[i - 1]) / 2;
    ctx.lineWidth = s.width * (1 + noise((i * STEP) / WAVE / 2, k) * 0.18);
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.quadraticCurveTo(pts[i - 2], pts[i - 1], mx, my);
    ctx.stroke();
    px = mx;
    py = my;
  }
}

/** A smooth closed outline through the points. */
function closedPath(ctx: CanvasRenderingContext2D, pts: number[]): void {
  const n = pts.length;
  ctx.moveTo((pts[n - 2] + pts[0]) / 2, (pts[n - 1] + pts[1]) / 2);
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    ctx.quadraticCurveTo(pts[i], pts[i + 1], (pts[i] + pts[j]) / 2, (pts[i + 1] + pts[j + 1]) / 2);
  }
  ctx.closePath();
}

export function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, frame: number): void {
  if (s.points.length < 2) return;
  const pts = wobble(s, frame);
  ctx.save();
  ctx.fillStyle = s.color;
  ctx.strokeStyle = s.color;
  if (s.tool === 'erase') ctx.globalCompositeOperation = 'destination-out';
  if (s.tool === 'fill' && pts.length > 4) {
    ctx.beginPath();
    closedPath(ctx, pts);
    ctx.fill();
  } else if (s.tool === 'bucket') {
    ctx.beginPath();
    for (const loop of s.loops ?? [s.points]) closedPath(ctx, wobble(s, frame, [...loop, loop[0], loop[1]]));
    ctx.fill('evenodd');
  } else {
    drawLine(ctx, s, pts, frame);
  }
  ctx.restore();
}

export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], frame: number): void {
  for (const s of strokes) drawStroke(ctx, s, frame);
}

/** The part of the sheet that is drawn on (line width and wobble included), or null. */
export function boundsOf(strokes: Stroke[]): Box | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const s of strokes) {
    if (s.tool === 'erase') continue;
    const pad = s.width * 0.65 + 4;
    for (let i = 0; i < s.points.length; i += 2) {
      x0 = Math.min(x0, s.points[i] - pad);
      y0 = Math.min(y0, s.points[i + 1] - pad);
      x1 = Math.max(x1, s.points[i] + pad);
      y1 = Math.max(y1, s.points[i + 1] + pad);
    }
  }
  return x1 > x0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}
