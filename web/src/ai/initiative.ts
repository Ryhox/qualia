import type { Happening } from '../memory/happenings';

/**
 * When she may start to speak by herself: something new stands there, she
 * asks about something, she gets hurt, you come back. This only decides that
 * she gets the chance; whether she says anything, and what, comes from the
 * language model (an empty line is quiet).
 */
export interface Chance {
  /** Can she speak at all right now (voice ready, awake, not speaking, you not typing)? */
  free(): boolean;
  /** Seconds since anything was said between you. */
  sinceTalk(): number;
  speak(): void;
}

/** Seconds to wait after it happened (she looks first), and how pressing it is. */
const AFTER: Partial<Record<Happening['what'], { wait: number; rank: number }>> = {
  asked: { wait: 0.3, rank: 5 },
  hurt: { wait: 0.8, rank: 4 },
  overate: { wait: 1.2, rank: 3 },
  shown: { wait: 1.8, rank: 3 },
  back: { wait: 2.5, rank: 3 },
  dressed: { wait: 1.2, rank: 2 },
  ate: { wait: 1.5, rank: 1 },
  touched: { wait: 1.5, rank: 1 },
  removed: { wait: 1.5, rank: 1 },
};
/** Small things only when you two are not talking anyway (seconds since the last line). */
const QUIET_FOR = 20;
/** Seconds between two lines she starts; how long a chance stays open. */
const GAP = 7;
const STALE = 12;

export class Initiative {
  private due: { at: number; rank: number; until: number } | null = null;
  private last = -Infinity;
  private clock = 0;

  constructor(private chance: Chance) {}

  heard(h: Happening): void {
    const a = AFTER[h.what];
    if (!a) return;
    if (a.rank <= 1 && this.chance.sinceTalk() < QUIET_FOR) return;
    if (this.due && this.due.rank > a.rank) return;
    this.due = { at: this.clock + a.wait, rank: a.rank, until: this.clock + a.wait + STALE };
  }

  /** You said something: that is answered instead. */
  answered(): void {
    this.due = null;
    this.last = this.clock;
  }

  update(dt: number): void {
    this.clock += dt;
    const d = this.due;
    if (!d || this.clock < d.at) return;
    if (this.clock > d.until) {
      this.due = null;
      return;
    }
    // something pressing may come sooner after the last line
    if (this.clock - this.last < (d.rank >= 4 ? 2 : GAP) || !this.chance.free()) return;
    this.due = null;
    this.last = this.clock;
    this.chance.speak();
  }
}
