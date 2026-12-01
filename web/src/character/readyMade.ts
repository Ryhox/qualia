import type { Stroke } from '../draw/strokes';
import type { WearDrawing } from './wardrobe';

/**
 * Ready-made things for her to wear, drawn on the same sheet as your own
 * (512 x 512, see WEAR_VIEW): eyes at about (214 | 298, 321), chin at 425,
 * hair from x 131 to 381 with its top at 166.
 */
const INK = '#3a3a46';
let seed = 900;

type Points = number[];

function ellipse(cx: number, cy: number, rx: number, ry: number, from = 0, to = Math.PI * 2, n = 28): Points {
  const p: Points = [];
  for (let i = 0; i <= n; i++) {
    const a = from + ((to - from) * i) / n;
    p.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
  }
  return p;
}

const fill = (color: string, points: Points): Stroke => ({ tool: 'fill', color, width: 4, points, seed: seed++ });
const line = (points: Points, width = 5, color = INK): Stroke => ({ tool: 'line', color, width, points, seed: seed++ });
/** A filled shape with an ink outline. */
const shape = (color: string, points: Points, width = 5): Stroke[] => [fill(color, points), line([...points, points[0], points[1]], width)];

/** The two sides of her face, mirrored. */
const both = (make: (s: 1 | -1) => Stroke[]): Stroke[] => [...make(-1), ...make(1)];

function flower(x: number, y: number, r: number, color: string): Stroke[] {
  const out: Stroke[] = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
    out.push(...shape(color, ellipse(x + Math.cos(a) * r * 0.62, y + Math.sin(a) * r * 0.62, r * 0.48, r * 0.48, 0, Math.PI * 2, 12), 3.5));
  }
  return [...out, ...shape('#f2d36b', ellipse(x, y, r * 0.36, r * 0.36, 0, Math.PI * 2, 12), 3.5)];
}

const blush: Stroke[] = both((s) => [
  fill('#f3a6ab', ellipse(256 + s * 54, 378, 21, 11)),
  ...[-9, 1, 11].map((d) => line([256 + s * 54 + d + 3, 373, 256 + s * 54 + d - 3, 384], 3, '#d9757b')),
]);

const freckles: Stroke[] = both((s) =>
  [[28, 376], [41, 383], [53, 375], [64, 383]].map(([dx, y]) => line([256 + s * dx, y], 6, '#c98f74')),
);

const glasses: Stroke[] = [
  ...both((s) => [
    line(ellipse(256 + s * 47, 324, 38, 38), 6.5),
    line([256 + s * 85, 316, 256 + s * 118, 306], 6),
    line(ellipse(256 + s * 47, 324, 25, 25, Math.PI * 1.15, Math.PI * 1.4, 6), 3.5, '#fbfaf5'),
  ]),
  line(ellipse(256, 326, 10, 8, Math.PI, Math.PI * 2, 8), 6),
];

const sunglasses: Stroke[] = [
  ...both((s) => [
    ...shape('#4b4658', [256 + s * 8, 296, 256 + s * 92, 292, 256 + s * 90, 330, 256 + s * 74, 354, 256 + s * 34, 354, 256 + s * 14, 334], 5),
    line([256 + s * 66, 306, 256 + s * 46, 334], 5, '#8d88a3'),
    line([256 + s * 92, 298, 256 + s * 120, 294], 6),
  ]),
  line([246, 300, 266, 300], 7),
];

const moustache: Stroke[] = shape('#7b6a60', [
  256, 364, 240, 356, 220, 360, 204, 376, 188, 368, 196, 388, 220, 392,
  242, 384, 256, 374, 270, 384, 292, 392, 316, 388, 324, 368, 308, 376,
  292, 360, 272, 356,
]);

const strawHat: Stroke[] = [
  ...shape('#ecd08a', ellipse(256, 208, 196, 38)),
  ...shape('#f2dc9f', [150, 204, 158, 138, 186, 92, 256, 72, 326, 92, 354, 138, 362, 204, 310, 220, 256, 225, 202, 220]),
  ...shape('#d9757b', [152, 190, 150, 206, 202, 222, 256, 227, 310, 222, 362, 206, 360, 190, 308, 203, 256, 207, 204, 203], 4),
  line([186, 120, 200, 168], 3, '#c9a65c'),
  line([246, 92, 248, 180], 3, '#c9a65c'),
  line([318, 112, 308, 168], 3, '#c9a65c'),
];

const partyHat: Stroke[] = [
  ...shape('#8fa6d8', [174, 206, 256, 30, 338, 206, 298, 219, 256, 223, 214, 219]),
  ...[[232, 178], [282, 188], [258, 128], [246, 84]].flatMap(([x, y]) => [fill('#fbfaf5', ellipse(x, y, 11, 11, 0, Math.PI * 2, 12))]),
  ...shape('#f2d36b', ellipse(256, 30, 21, 21, 0, Math.PI * 2, 14), 4.5),
];

const catEars: Stroke[] = both((s) => [
  ...shape('#4a4552', [256 + s * 40, 178, 256 + s * 104, 74, 256 + s * 130, 208, 256 + s * 90, 196]),
  fill('#f4c7dc', [256 + s * 68, 168, 256 + s * 100, 106, 256 + s * 116, 184]),
]);

const bow: Stroke[] = [
  ...shape('#d9757b', [338, 206, 300, 176, 294, 214, 304, 238]),
  ...shape('#d9757b', [338, 206, 378, 172, 388, 208, 374, 236]),
  ...shape('#e69096', ellipse(339, 207, 15, 17, 0, Math.PI * 2, 14)),
];

const flowerCrown: Stroke[] = [
  line([128, 214, 160, 198, 208, 190, 256, 187, 304, 190, 352, 198, 384, 214], 7, '#6f8f7b'),
  ...flower(138, 212, 25, '#f4c7dc'),
  ...flower(196, 194, 27, '#fbfaf5'),
  ...flower(256, 187, 31, '#f2a58e'),
  ...flower(316, 194, 27, '#fbfaf5'),
  ...flower(374, 212, 25, '#f4c7dc'),
];

export const READY_MADE: WearDrawing[] = [
  { name: 'blush', place: 'face', strokes: blush },
  { name: 'freckles', place: 'face', strokes: freckles },
  { name: 'glasses', place: 'face', strokes: glasses },
  { name: 'sunglasses', place: 'face', strokes: sunglasses },
  { name: 'moustache', place: 'face', strokes: moustache },
  { name: 'bow', place: 'face', strokes: bow },
  { name: 'straw hat', place: 'hat', strokes: strawHat },
  { name: 'party hat', place: 'hat', strokes: partyHat },
  { name: 'cat ears', place: 'hat', strokes: catEars },
  { name: 'flower crown', place: 'hat', strokes: flowerCrown },
].map((w) => ({ ...w, place: w.place as WearDrawing['place'], ready: w.name }));
