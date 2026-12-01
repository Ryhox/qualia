import type { BodyState } from '../engine/body';
import { SENSATIONS } from '../engine/things';

/** Something she lived through, kept as it was. */
export interface Episode {
  at: number;
  timeOfDay: number;
  deed: 'touched' | 'ate' | 'wore';
  kind: string;
  name: string;
  /** Outcome as felt: sensations, pain, food (null: not found out). */
  outcome: Array<number | null>;
  /** How good or bad it was for her body, -1..1 (not an opinion). */
  effect: number;
  /** How unexpected it was, 0..1. */
  surprise: number;
  body: BodyState;
}

const KEEP = 2000;

export class Episodes {
  private list: Episode[] = [];

  get all(): readonly Episode[] {
    return this.list;
  }

  add(e: Episode): void {
    this.list.push(e);
    if (this.list.length > KEEP) this.list.shift();
  }

  load(list: Episode[]): void {
    this.list = list;
  }
}

/** Names of the sensations in an outcome. */
export function sensedIn(outcome: Array<number | null>): string[] {
  return SENSATIONS.filter((_, i) => (outcome[i] ?? 0) > 0.5);
}
