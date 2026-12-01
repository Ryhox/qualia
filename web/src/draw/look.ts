import { boundsOf, SHEET, type Stroke } from './strokes';

/**
 * Her eyes: boils a drawing down to a few numbers about colour and shape.
 * Roughly -1..1 each: red, green, blue, how colourful, how much is filled,
 * wide or tall, how big, how pointed its lines are.
 */
export const LOOK_SIZE = 8;

const SAMPLE = 14;

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Roughly how much of the sheet a stroke covers. */
function area(s: Stroke): number {
  const p = s.points;
  if (s.tool !== 'line') {
    let cross = 0;
    for (let i = 0; i < p.length; i += 2) {
      const j = (i + 2) % p.length;
      cross += p[i] * p[j + 1] - p[j] * p[i + 1];
    }
    return Math.abs(cross) / 2;
  }
  let length = s.width;
  for (let i = 2; i < p.length; i += 2) length += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return length * s.width;
}

/** Points about SAMPLE apart, so the drawing speed does not matter. */
function coarse(p: number[]): number[] {
  const out = p.slice(0, 2);
  for (let i = 2; i < p.length; i += 2) {
    if (Math.hypot(p[i] - out[out.length - 2], p[i + 1] - out[out.length - 1]) >= SAMPLE) out.push(p[i], p[i + 1]);
  }
  return out;
}

/** Sharp corners per metre of line, so to speak. */
function corners(strokes: Stroke[]): number {
  let sharp = 0;
  let all = 1;
  for (const s of strokes) {
    const p = coarse(s.points);
    for (let i = 4; i < p.length; i += 2) {
      const a = Math.atan2(p[i - 1] - p[i - 3], p[i - 2] - p[i - 4]);
      const b = Math.atan2(p[i + 1] - p[i - 1], p[i] - p[i - 2]);
      const turn = Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
      if (turn > 1) sharp++;
      all++;
    }
  }
  return sharp / all;
}

/** `size`: metres the full sheet is tall in the world. */
export function lookOf(drawing: Stroke[], size: number): number[] {
  const strokes = drawing.filter((s) => s.tool !== 'erase');
  const box = boundsOf(strokes) ?? { w: 1, h: 1 };
  const mean = [0, 0, 0];
  const parts: Array<{ c: number[]; a: number }> = [];
  let all = 0;
  for (const s of strokes) {
    const part = { c: rgb(s.color), a: area(s) + 1 };
    parts.push(part);
    all += part.a;
    part.c.forEach((v, k) => (mean[k] += v * part.a));
  }
  for (let k = 0; k < 3; k++) mean[k] /= Math.max(all, 1);
  const spread = parts.reduce((sum, p) => sum + p.a * Math.hypot(...p.c.map((v, k) => v - mean[k])), 0) / Math.max(all, 1);
  return [
    (mean[0] - 0.65) * 2,
    (mean[1] - 0.65) * 2,
    (mean[2] - 0.65) * 2,
    spread * 3 - 0.5,
    Math.min(1, all / (box.w * box.h)) * 2 - 1,
    Math.tanh(Math.log(box.w / box.h)),
    Math.tanh((box.h * size) / SHEET - 1),
    Math.min(1, corners(strokes) * 5) * 2 - 1,
  ];
}
