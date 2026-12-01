import { inFord } from '../world/fords';
import { distToStream, heightAt, POND, STREAMS } from '../world/terrainShape';

export interface Obstacle {
  x: number;
  z: number;
  r: number;
}

export interface Spot {
  x: number;
  z: number;
}

const BODY_R = 0.45;
const REACH = 21;
const CELL = 0.5;
const N = Math.ceil((REACH * 2) / CELL) + 1;

const cellOf = (v: number) => Math.round((v + REACH) / CELL);
const posOf = (c: number) => c * CELL - REACH;

/** Dry land inside the wall, or stepping stones (does not know about obstacles). */
function dry(x: number, z: number, shrink = 0): boolean {
  if (inFord(x, z, shrink)) return true;
  if (Math.hypot(x, z) > REACH) return false;
  if (heightAt(x, z) < 0.12) return false;
  if (Math.hypot(x - POND.x, z - POND.z) < POND.r + 0.8) return false;
  return !STREAMS.some((s) => distToStream(x, z, s).d < s.width * 0.5 + 0.7);
}

/** Where she can walk and how to get there (A* on a coarse grid, then straightened). */
export class Nav {
  private land = new Uint8Array(N * N);

  constructor(private obstacles: Obstacle[]) {
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) this.land[j * N + i] = dry(posOf(i), posOf(j), 0.14) ? 1 : 0;
    }
  }

  /** Something she stands too close to already only blocks getting closer, so she can always walk away. */
  private unblocked(x: number, z: number, from: Spot | null, margin: number): boolean {
    return !this.obstacles.some((o) => {
      let r = o.r + BODY_R + margin;
      if (from) r = Math.min(r, Math.hypot(from.x - o.x, from.z - o.z) - 1e-3);
      return Math.hypot(x - o.x, z - o.z) < r;
    });
  }

  /** May she stand at (x, z), coming from `from`? */
  free(x: number, z: number, from: Spot | null = null, margin = 0): boolean {
    return (dry(x, z) || (!!from && !dry(from.x, from.z))) && this.unblocked(x, z, from, margin);
  }

  lineClear(a: Spot, b: Spot, origin: Spot = a): boolean {
    const n = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.25));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      if (!this.free(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, origin, 0.04)) return false;
    }
    return true;
  }

  /** Waypoints from a to b (without a), or null if there is no way. */
  findPath(a: Spot, b: Spot): Spot[] | null {
    if (!this.free(b.x, b.z, a)) return null;
    if (this.lineClear(a, b)) return [b];
    const start = cellOf(a.z) * N + cellOf(a.x);
    const goalI = cellOf(b.x);
    const goalJ = cellOf(b.z);
    const goal = goalJ * N + goalI;
    const g = new Float32Array(N * N).fill(Infinity);
    const came = new Int32Array(N * N).fill(-1);
    const closed = new Uint8Array(N * N);
    const h = (c: number) => Math.hypot((c % N) - goalI, Math.floor(c / N) - goalJ);
    const open = new Map<number, number>([[start, h(start)]]);
    g[start] = 0;
    while (open.size) {
      let cur = -1;
      let best = Infinity;
      for (const [c, f] of open) {
        if (f < best) {
          best = f;
          cur = c;
        }
      }
      if (cur === goal) return this.straighten(a, b, came, cur);
      open.delete(cur);
      closed[cur] = 1;
      const ci = cur % N;
      const cj = Math.floor(cur / N);
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const i = ci + di;
          const j = cj + dj;
          if ((!di && !dj) || i < 0 || j < 0 || i >= N || j >= N) continue;
          const c = j * N + i;
          if (closed[c]) continue;
          if (c !== goal && (!this.land[c] || !this.unblocked(posOf(i), posOf(j), a, 0.06))) continue;
          const cost = g[cur] + Math.hypot(di, dj);
          if (cost >= g[c]) continue;
          g[c] = cost;
          came[c] = cur;
          open.set(c, cost + h(c));
        }
      }
    }
    return null;
  }

  private straighten(a: Spot, b: Spot, came: Int32Array, end: number): Spot[] {
    const cells: Spot[] = [b];
    for (let c = came[end]; c >= 0 && came[c] >= 0; c = came[c]) cells.unshift({ x: posOf(c % N), z: posOf(Math.floor(c / N)) });
    const out: Spot[] = [];
    let from = a;
    let i = 0;
    while (i < cells.length) {
      let far = i;
      for (let k = cells.length - 1; k > i; k--) {
        if (this.lineClear(from, cells[k], a)) {
          far = k;
          break;
        }
      }
      out.push(cells[far]);
      from = cells[far];
      i = far + 1;
    }
    return out;
  }
}
