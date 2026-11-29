/**
 * The premade map: every tree, stone and flower patch is placed by hand.
 * Coordinates are metres on the island (x right, z toward the default camera).
 * Rotation in degrees around the vertical axis.
 */
export interface Placement {
  variant: string;
  x: number;
  z: number;
  rot: number;
  scale: number;
}

export const TREES: Placement[] = [
  // the hero tree on the big hill at the back left (like the reference)
  { variant: 'oak_broad', x: -9.0, z: -8.5, rot: 30, scale: 1.0 },
  { variant: 'young_round', x: -4.2, z: -13.0, rot: 200, scale: 0.95 },
  // two pines at the back edge
  { variant: 'pine', x: -16.5, z: -9.8, rot: 0, scale: 1.0 },
  { variant: 'pine', x: -13.6, z: -15.0, rot: 70, scale: 0.82 },
  // small grove back right
  { variant: 'poplar_tall', x: 9.5, z: -13.5, rot: 0, scale: 1.0 },
  { variant: 'twin_trunk', x: 14.5, z: -7.0, rot: 120, scale: 1.0 },
  // an old tree leaning out over the western edge
  { variant: 'old_leaning', x: -19.0, z: -1.2, rot: 165, scale: 1.0 },
  // the weeping tree hanging over the stream next to the pond
  { variant: 'weeping', x: -8.2, z: 7.0, rot: 0, scale: 1.0 },
  // the blossom tree in the front right meadow
  { variant: 'blossom', x: 8.5, z: 13.2, rot: 40, scale: 1.0 },
  // a birch with a sapling by the eastern stream
  { variant: 'birch', x: 16.0, z: 2.0, rot: 0, scale: 1.0 },
  { variant: 'sapling', x: 17.9, z: 4.0, rot: 0, scale: 1.0 },
  // front left and front middle
  { variant: 'young_round', x: -13.0, z: 13.5, rot: 90, scale: 0.9 },
  { variant: 'sapling', x: 1.5, z: 10.0, rot: 140, scale: 1.1 },
];

export const STONES: Placement[] = [
  // pond shore
  { variant: 'stone_round', x: -0.4, z: -1.5, rot: 20, scale: 1.1 },
  { variant: 'stone_small', x: 0.6, z: -0.7, rot: 0, scale: 1.0 },
  { variant: 'stone_flat', x: -7.3, z: -1.1, rot: 60, scale: 1.2 },
  // at the foot of the hero hill
  { variant: 'stone_round', x: -6.0, z: -11.6, rot: 140, scale: 0.9 },
  { variant: 'stone_small', x: -5.1, z: -10.7, rot: 0, scale: 0.8 },
  // along the eastern stream
  { variant: 'stone_flat', x: 9.4, z: 3.9, rot: 15, scale: 1.0 },
  { variant: 'stone_small', x: 12.6, z: 9.6, rot: 0, scale: 0.9 },
  // meadows and rim
  { variant: 'stone_round', x: 17.5, z: -12.0, rot: 80, scale: 1.3 },
  { variant: 'stone_flat', x: -3.0, z: 15.0, rot: 0, scale: 1.4 },
  { variant: 'stone_small', x: -2.0, z: 16.1, rot: 30, scale: 0.8 },
  { variant: 'stone_small', x: 10.3, z: 15.6, rot: 0, scale: 0.9 },
  { variant: 'stone_round', x: -20.0, z: 2.6, rot: 0, scale: 1.0 },
  { variant: 'stone_flat', x: 5.0, z: -20.0, rot: 0, scale: 1.1 },
];

/**
 * Flower patches: kind, centre, number of flowers, radius. Each patch grows in
 * a sunflower spiral. Kinds: daisy, tulip, poppy, bluebell, lavender, buttercup, cosmos.
 */
const FLOWER_PATCHES: Array<{ kind: string; x: number; z: number; count: number; radius: number }> = [
  { kind: 'daisy', x: 3.6, z: 1.6, count: 7, radius: 1.0 },            // where she starts
  { kind: 'tulip', x: 0.8, z: -2.4, count: 6, radius: 0.9 },           // by the pond
  { kind: 'bluebell', x: -11.6, z: -4.6, count: 9, radius: 1.4 },      // in the hero tree's shade
  { kind: 'bluebell', x: -6.0, z: 9.6, count: 6, radius: 1.0 },        // under the weeping tree
  { kind: 'poppy', x: 11.0, z: -4.0, count: 7, radius: 1.2 },
  { kind: 'cosmos', x: 6.2, z: 15.6, count: 8, radius: 1.2 },          // below the blossom tree
  { kind: 'lavender', x: -6.5, z: 13.0, count: 5, radius: 1.3 },
  { kind: 'lavender', x: 19.0, z: -4.0, count: 4, radius: 1.0 },
  { kind: 'buttercup', x: -16.0, z: 1.2, count: 7, radius: 1.2 },
  { kind: 'buttercup', x: 13.5, z: 12.0, count: 5, radius: 0.9 },
  { kind: 'daisy', x: 2.0, z: -17.0, count: 6, radius: 1.0 },
  { kind: 'poppy', x: -2.5, z: 12.5, count: 5, radius: 0.9 },
  { kind: 'tulip', x: 15.5, z: -10.5, count: 5, radius: 0.8 },
];

export function flowerPositions(): Placement[] {
  const out: Placement[] = [];
  const golden = (137.50776 * Math.PI) / 180;
  for (const p of FLOWER_PATCHES) {
    for (let i = 0; i < p.count; i++) {
      const r = p.radius * Math.sqrt((i + 0.5) / p.count);
      const a = i * golden;
      out.push({ variant: p.kind, x: p.x + Math.cos(a) * r, z: p.z + Math.sin(a) * r, rot: (i * 97) % 360, scale: 1.15 + 0.25 * ((i * 7) % 3) / 2 });
    }
  }
  return out;
}
