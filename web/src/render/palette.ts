import { Color } from 'three';

/** Central colour palette (sRGB hex, matched to reference/stil.webp). */
export const PALETTE = {
  grass: '#c8d29a',
  grassDark: '#b4c184',
  grassLight: '#d3dba6',
  grassLush: '#aebd7e',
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
  petal: { lit: '#fbfaf5', shade: '#d8d5e2' },
  flower_center: { lit: '#f2d36b', shade: '#d6a95c' },
  stem: { lit: '#a3b882', shade: '#6f8a6e' },
  tulip_petal: { lit: '#f2b4b0', shade: '#c88aa0' },
  poppy_petal: { lit: '#f2a58e', shade: '#c77d86' },
  poppy_center: { lit: '#4f4a5a', shade: '#3a3646' },
  bluebell: { lit: '#b6c0ea', shade: '#8e93c6' },
  lavender: { lit: '#b9a7da', shade: '#8b80b4' },
  lavender_stem: { lit: '#a9b596', shade: '#7d8a7a' },
  buttercup: { lit: '#f5dc78', shade: '#d6ad5f' },
  // her skin: divided by the warm daylight, so it arrives on screen as about #f0d9c4 / #cfb0b2
  skin: { lit: '#f0e7ee', shade: '#dcc0b9' },
  cosmos_petal: { lit: '#f4c7dc', shade: '#ca9cbd' },
};


/** Per-channel shade multiplier so that lit * mul == shade (in linear space). */
export function shadeMul(lit: string, shade: string): Color {
  const a = new Color(lit);
  const b = new Color(shade);
  return new Color(b.r / Math.max(a.r, 1e-4), b.g / Math.max(a.g, 1e-4), b.b / Math.max(a.b, 1e-4));
}
