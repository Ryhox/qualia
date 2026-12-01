import type { Stroke, Tool } from './strokes';

/** The little pictures round her head, drawn like everything else you draw. */
export type EmoteKind =
  | 'heart'
  | 'sparkle'
  | 'yummy'
  | 'yuck'
  | 'gloom'
  | 'grin'
  | 'laugh'
  | 'proud'
  | 'shy'
  | 'pout'
  | 'sad'
  | 'angry'
  | 'ouch'
  | 'sweat'
  | 'question'
  | 'surprise'
  | 'drop'
  | 'snow'
  | 'steam'
  | 'sleep';

type Point = [number, number];

const INK = '#3a3a46';
const PINK = '#e58a95';
const BLUE = '#8fb4d8';
let seed = 500;

const stroke = (tool: Tool, color: string, width: number, points: number[]): Stroke => ({ tool, color, width, points, seed: seed++ });

const line = (points: number[], color = INK, width = 13): Stroke => stroke('line', color, width, points);

function curve(at: (t: number) => Point, color = INK, width = 13, n = 32): Stroke {
  const points: number[] = [];
  for (let i = 0; i <= n; i++) points.push(...at(i / n));
  return line(points, color, width);
}

/** A closed curve (t from 0 to a full turn): filled, with an ink outline. */
function shape(color: string, at: (t: number) => Point, ink = 13): Stroke[] {
  const points: number[] = [];
  for (let i = 0; i <= 64; i++) points.push(...at((i / 64) * Math.PI * 2));
  return [stroke('fill', color, 8, points), line(points, INK, ink)];
}

const oval = (color: string, x: number, y: number, rx: number, ry: number, ink = 13) =>
  shape(color, (t) => [x + Math.cos(t) * rx, y + Math.sin(t) * ry], ink);

function star(color: string, spikes: number, outer: number, inner: number): Stroke[] {
  const corner = (i: number): Point => {
    const a = (i / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 ? inner : outer;
    return [256 + Math.cos(a) * r, 256 + Math.sin(a) * r];
  };
  const points: number[] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const [x, y] = corner(i);
    const [nx, ny] = corner(i + 1);
    for (let k = 0; k < 8; k++) points.push(x + ((nx - x) * k) / 8, y + ((ny - y) * k) / 8);
  }
  points.push(points[0], points[1]);
  return [stroke('fill', color, 8, points), line(points)];
}

const teardrop = (color: string) =>
  shape(color, (t) => {
    const r = 1 - Math.cos(t); // 0 at the tip
    return [256 + Math.sin(t) * 46 * r, 110 + r * 140];
  });

const arc = (x: number) => curve((t) => [x + t * 64, 222 - Math.sin(t * Math.PI) * 36]);

function snowflake(): Stroke[] {
  return [0, 1, 2].flatMap((k) => {
    const a = (k / 3) * Math.PI + Math.PI / 2;
    const [x, y] = [Math.cos(a), Math.sin(a)];
    const twig = (d: number, b: number): Point => [256 + x * d + Math.cos(b) * 48, 256 + y * d + Math.sin(b) * 48];
    const fork = (d: number, b: number) => line([...twig(d, b + 0.8), 256 + x * d, 256 + y * d, ...twig(d, b - 0.8)], BLUE, 22);
    return [line([256 - x * 180, 256 - y * 180, 256 + x * 180, 256 + y * 180], BLUE, 26), fork(105, a), fork(-105, a + Math.PI)];
  });
}

/** A round face to put features on. */
const face = (color = '#f6df9a') => oval(color, 256, 256, 180, 180);
const dot = (x: number, y = 226) => line([x, y - 12, x, y + 12], INK, 26);
const blush = (x: number) => curve((t) => [x - 26 + t * 52, 300], PINK, 34, 6);
const brow = (x: number, tilt: number) => line([x - 34, 182 - tilt, x + 34, 182 + tilt], INK, 15);
/** A mouth, curved down (positive: smiling) by `bend`. */
const mouth = (y: number, half: number, bend: number) => curve((t) => [256 - half + t * half * 2, y + Math.sin(t * Math.PI) * bend], INK, 15);

export const EMOTE_ART: Record<EmoteKind, () => Stroke[]> = {
  heart: () =>
    shape(PINK, (t) => [
      256 + 176 * Math.sin(t) ** 3,
      246 - 11 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)),
    ]),
  sparkle: () => star('#f2d36b', 4, 190, 62),
  yummy: () => [
    ...oval('#f6df9a', 256, 256, 180, 180),
    arc(156),
    arc(292),
    ...oval(PINK, 306, 322, 36, 46, 9),
    curve((t) => [158 + t * 196, 276 + Math.sin(t * Math.PI) * 44]),
  ],
  yuck: () => [
    ...oval('#b9c98c', 256, 256, 180, 180),
    line([176, 196, 210, 216, 176, 236]),
    line([336, 196, 302, 216, 336, 236]),
    ...oval('#d9757b', 256, 352, 40, 54, 9),
    curve((t) => [156 + t * 200, 306 + Math.sin(t * Math.PI * 5) * 16]),
  ],
  gloom: () => [curve((t) => [256 + Math.cos(t * 30) * (60 + t * 110), 256 + Math.sin(t * 30) * (40 + t * 70)], '#6d6880', 24, 120)],
  grin: () => [...face(), dot(196), brow(316, 16), arc(284), curve((t) => [176 + t * 170, 310 + Math.sin(t * Math.PI * 0.75) * 40], INK, 15)],
  laugh: () => [...face(), arc(156), arc(292), ...shape('#d9757b', (t) => [256 + Math.cos(t) * 84, 292 + Math.max(0, Math.sin(t)) * 92], 13)],
  proud: () => [...face(), arc(156), arc(292), mouth(296, 64, 34), curve((t) => [452 + t * 34, 120 - t * 44], '#d6a95c', 20), curve((t) => [470 + t * 36, 176 - t * 14], '#d6a95c', 20)],
  shy: () => [...face('#f8dcc4'), line([178, 218, 214, 226], INK, 18), line([334, 218, 298, 226], INK, 18), blush(170), blush(342), curve((t) => [222 + t * 68, 326 + Math.sin(t * Math.PI * 3) * 8], INK, 14)],
  pout: () => [...face('#f8dcc4'), brow(190, -8), brow(322, 8), dot(196), dot(316), blush(150), blush(362), ...oval('#e58a95', 256, 332, 30, 18, 12)],
  sad: () => [...face('#c9d6ea'), brow(190, -14), brow(322, 14), dot(196), dot(316), mouth(346, 60, -38), ...shape('#8fb4d8', (t) => [330 + Math.sin(t) * 16 * (1 - Math.cos(t)), 256 + (1 - Math.cos(t)) * 42], 9)],
  angry: () => [...face('#eba58e'), brow(190, 22), brow(322, -22), dot(196), dot(316), mouth(336, 58, -26)],
  ouch: () => star('#f2a58e', 8, 205, 110),
  sweat: () => teardrop('#9fd0d6'),
  question: () => [
    curve(
      (t) => {
        const a = Math.PI * (1 + t * 1.45);
        return [256 + Math.cos(a) * 84, 170 + Math.sin(a) * 84];
      },
      INK,
      34,
    ),
    line([280, 250, 258, 286, 256, 330], INK, 34),
    line([256, 406], INK, 48),
  ],
  surprise: () => [line([256, 90, 256, 310], INK, 44), line([256, 406], INK, 52)],
  drop: () => teardrop('#8fa6d8'),
  snow: snowflake,
  steam: () => [0, 1, 2].map((k) => curve((t) => [150 + k * 106 + Math.sin(t * Math.PI * 2.4) * 28, 420 - t * 300], '#d9757b', 28)),
  sleep: () => [line([150, 140, 360, 140, 150, 380, 368, 380], '#6f79b0', 40)],
};
