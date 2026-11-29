import { Color } from 'three';

/** Central colour palette (sRGB hex, matched to reference/stil.webp). */
export const PALETTE = {
  ink: '#3a3a46',
  sky: '#dde3ee',
  cloud: '#f7f3ea',
  cloudShade: '#e4dfe0',
  grass: '#c8d29a',
  grassDark: '#b4c184',
  grassLight: '#d3dba6',
  grassLush: '#aebd7e',
  leafLight: '#c3d39a',
  leafDark: '#6f8f7b',
  barkLight: '#a88a6a',
  barkDark: '#7b6a60',
  stone: '#d2cbcc',
  stoneShade: '#a9a4b6',
  hills: '#a7b4a8',
  petal: '#fbfaf5',
  flowerCenter: '#f2d36b',
  water: '#a9cdd8',
  waterDeep: '#8db7c9',
  waterLine: '#e9f4f4',
  foam: '#fbfaf5',
} as const;

/** Lit / shade colour pairs per material name (names come from the Blender files). */
export const MATERIALS: Record<string, { lit: string; shade: string }> = {
  bark: { lit: '#a88a6a', shade: '#7b6a60' },
  bark_pine: { lit: '#9a7f6a', shade: '#6e5d58' },
  bark_dark: { lit: '#8e7a74', shade: '#6a5c62' },
  birch_bark: { lit: '#ece7df', shade: '#b9b3c1' },
  leaves: { lit: '#c3d39a', shade: '#6f8f7b' },
  needles: { lit: '#a9b98c', shade: '#5f7d6e' },
  birch_leaves: { lit: '#d4dca4', shade: '#8aa486' },
  blossom: { lit: '#f4e2e3', shade: '#c9b2c4' },
  stone: { lit: '#d2cbcc', shade: '#a9a4b6' },
  wallstone: { lit: '#cbc5d3', shade: '#a29db4' },
  petal: { lit: '#fbfaf5', shade: '#d8d5e2' },
  flower_center: { lit: '#f2d36b', shade: '#d6a95c' },
  stem: { lit: '#a3b882', shade: '#6f8a6e' },
};

export function col(hex: string): Color {
  return new Color(hex);
}

/** Per-channel shade multiplier so that lit * mul == shade (in linear space). */
export function shadeMul(lit: string, shade: string): Color {
  const a = new Color(lit);
  const b = new Color(shade);
  return new Color(b.r / Math.max(a.r, 1e-4), b.g / Math.max(a.g, 1e-4), b.b / Math.max(a.b, 1e-4));
}
