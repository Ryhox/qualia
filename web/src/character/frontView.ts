import { Mesh } from 'three';

const COLS = 41;
const ROWS = 61;
const X0 = -0.6;
const X1 = 0.6;
const Y0 = 1.6;
const Y1 = 2.8;
/** Half width of the curve drawings are bent round. */
const BEND = 0.5;

/** How far her face sticks out at every point, seen from the front (bind pose, model units). */
export class FrontView {
  /** x, y, z of the three corners of each triangle. */
  private tris: number[][] = [];
  /** Smoothed front surface on a grid. */
  private depth: Float32Array = new Float32Array(COLS * ROWS);

  constructor(meshes: Mesh[]) {
    for (const m of meshes) {
      const pos = m.geometry.getAttribute('position');
      const index = m.geometry.getIndex()!;
      for (let i = 0; i < index.count; i += 3) {
        const p: number[] = [];
        for (let k = 0; k < 3; k++) {
          const v = index.getX(i + k);
          p.push(pos.getX(v), pos.getY(v), pos.getZ(v));
        }
        if (Math.max(p[1], p[4], p[7]) >= 1.5) this.tris.push(p);
      }
    }
    this.buildDepth();
    this.tris = [];
  }

  /** How far out (z) a drawing has to lie at (x, y) to stay in front of her. */
  surface(x: number, y: number): number {
    const c = Math.min(COLS - 1.001, Math.max(0, ((x - X0) / (X1 - X0)) * (COLS - 1)));
    const r = Math.min(ROWS - 1.001, Math.max(0, ((y - Y0) / (Y1 - Y0)) * (ROWS - 1)));
    const i = Math.floor(c);
    const j = Math.floor(r);
    const u = c - i;
    const v = r - j;
    const d = (a: number, b: number) => this.depth[b * COLS + a];
    return (d(i, j) * (1 - u) + d(i + 1, j) * u) * (1 - v) + (d(i, j + 1) * (1 - u) + d(i + 1, j + 1) * u) * v;
  }

  private hit(x: number, y: number): number {
    let best = -Infinity;
    for (const p of this.tris) {
      const d = (p[4] - p[7]) * (p[0] - p[6]) + (p[6] - p[3]) * (p[1] - p[7]);
      if (Math.abs(d) < 1e-9) continue;
      const a = ((p[4] - p[7]) * (x - p[6]) + (p[6] - p[3]) * (y - p[7])) / d;
      const b = ((p[7] - p[1]) * (x - p[6]) + (p[0] - p[6]) * (y - p[7])) / d;
      const c = 1 - a - b;
      if (a < 0 || b < 0 || c < 0) continue;
      best = Math.max(best, a * p[2] + b * p[5] + c * p[8]);
    }
    return best;
  }

  private buildDepth(): void {
    const raw = new Float32Array(COLS * ROWS).fill(-Infinity);
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) raw[r * COLS + c] = this.hit(X0 + ((X1 - X0) * c) / (COLS - 1), Y0 + ((Y1 - Y0) * r) / (ROWS - 1));
    }
    // beside and above the head: the foremost point of each row, bent back toward the sides
    const rows = Array.from({ length: ROWS }, (_, r) => Math.max(...raw.subarray(r * COLS, (r + 1) * COLS)));
    let last = rows.find((v) => Number.isFinite(v)) ?? 0.3;
    for (let r = 0; r < ROWS; r++) {
      if (Number.isFinite(rows[r])) last = rows[r];
      else rows[r] = last;
    }
    let field: Float32Array = new Float32Array(COLS * ROWS);
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const i = r * COLS + c;
        const x = X0 + ((X1 - X0) * c) / (COLS - 1);
        const bent = rows[r] * Math.sqrt(Math.max(0, 1 - Math.min(1, Math.abs(x) / BEND) ** 4));
        field[i] = Number.isFinite(raw[i]) ? raw[i] : bent * 0.8;
      }
    }
    // on it: close to the skin and hair, with the steps between them rounded off (never sinking in)
    const around = (src: Float32Array, c: number, r: number, each: (v: number) => void) => {
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const i = r + dr;
          const j = c + dc;
          if (i >= 0 && j >= 0 && i < ROWS && j < COLS) each(src[i * COLS + j]);
        }
      }
    };
    const pass = (f: (c: number, r: number) => number) => {
      const out = new Float32Array(COLS * ROWS);
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) out[r * COLS + c] = f(c, r);
      return out;
    };
    const grown = field;
    const low = pass((c, r) => {
      let m = -Infinity;
      around(grown, c, r, (v) => (m = Math.max(m, v)));
      return m;
    });
    field = low;
    for (let k = 0; k < 2; k++) {
      const src = field;
      field = pass((c, r) => {
        let sum = 0;
        let n = 0;
        around(src, c, r, (v) => {
          sum += v;
          n++;
        });
        return Math.max(low[r * COLS + c], sum / n);
      });
    }
    this.depth = field;
  }
}
