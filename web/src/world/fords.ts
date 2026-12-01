import { heightAt, STREAMS } from './terrainShape';

/**
 * Stepping stones across the streams: the only places where she can get from
 * one half of the island to the other. Walking, placing and the stones
 * themselves all ask this module.
 */
export interface Ford {
  x: number;
  z: number;
  /** Unit direction across the stream. */
  ax: number;
  az: number;
  /** Half the length of the crossing (bank to bank). */
  half: number;
  /** Half the width of the water to be bridged with stones. */
  stones: number;
}

/** Top of the stepping stones (metres above the water). */
export const FORD_TOP = 0.1;
const HALF_WIDTH = 0.55;

/** Roughly where each stream is crossed; snapped to the middle of the water. */
const WHERE: Record<string, [number, number]> = { east: [5.0, 5.2], west: [-12.0, 4.5] };

export const FORDS: Ford[] = STREAMS.map((s) => {
  const [wx, wz] = WHERE[s.name];
  let best = 1;
  for (let i = 1; i < s.points.length - 1; i++) {
    const d = Math.hypot(s.points[i][0] - wx, s.points[i][1] - wz);
    if (d < Math.hypot(s.points[best][0] - wx, s.points[best][1] - wz)) best = i;
  }
  const [x, z] = s.points[best];
  const tx = s.points[best + 1][0] - s.points[best - 1][0];
  const tz = s.points[best + 1][1] - s.points[best - 1][1];
  const l = Math.hypot(tx, tz);
  return { x, z, ax: -tz / l, az: tx / l, half: s.width * 0.5 + 1.2, stones: s.width * 0.5 + 0.4 };
});

/** On a crossing? `shrink` makes it narrower (for planning well inside it). */
export function inFord(x: number, z: number, shrink = 0): boolean {
  return FORDS.some((f) => {
    const dx = x - f.x;
    const dz = z - f.z;
    const along = dx * f.ax + dz * f.az;
    const side = dx * -f.az + dz * f.ax;
    return Math.abs(along) < f.half && Math.abs(side) < HALF_WIDTH - shrink;
  });
}

/** What her feet stand on. */
export function walkHeight(x: number, z: number): number {
  const h = heightAt(x, z);
  return inFord(x, z) ? Math.max(h, FORD_TOP) : h;
}

/** The single stones of a crossing. */
export function fordStones(): Array<{ x: number; z: number; rot: number; scale: number }> {
  return FORDS.flatMap((f) => {
    const n = Math.round((f.stones * 2) / 0.58) + 1;
    return Array.from({ length: n }, (_, i) => {
      const along = -f.stones + (f.stones * 2 * i) / (n - 1);
      const side = (i % 2 ? 1 : -1) * 0.07;
      return { x: f.x + f.ax * along - f.az * side, z: f.z + f.az * along + f.ax * side, rot: i * 1.9 + f.x, scale: 0.6 + 0.06 * ((i * 5) % 3) };
    });
  });
}
