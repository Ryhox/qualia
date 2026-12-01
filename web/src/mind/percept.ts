import { LOOK_SIZE } from '../draw/look';
import { reachOf, SENSATIONS, type Contact, type Sense } from '../engine/things';

/**
 * What she knows about a thing at some moment: how it looks, and for every
 * sensation whether it is there, is not there, or she cannot tell yet.
 */
export interface Percept {
  look: number[];
  /** One per SENSATIONS: 1 there, 0 not there (or anything between), null cannot tell. */
  sensations: Array<number | null>;
}

export const PERCEPT_SIZE = LOOK_SIZE + SENSATIONS.length;
/** What can come of touching or tasting: the sensations, pain, and how much it fills her. */
export const OUTCOME_SIZE = SENSATIONS.length + 2;
export const PAIN = SENSATIONS.length;
export const FOOD = SENSATIONS.length + 1;

const ABSENT = -0.4;

export function perceive(look: number[], attributes: string[], sense: Sense): Percept {
  const reach = reachOf(sense);
  return { look, sensations: SENSATIONS.map((s) => (reach.includes(s) ? Number(attributes.includes(s)) : null)) };
}

/** Fill in from memory what the senses cannot tell right now. */
export function recall(p: Percept, remembered: Array<number | null> | undefined): Percept {
  if (!remembered) return p;
  return { look: p.look, sensations: p.sensations.map((v, i) => v ?? remembered[i]) };
}

export function encode(p: Percept): number[] {
  return [...p.look, ...p.sensations.map((v) => (v === null ? 0 : ABSENT + (1 - ABSENT) * v))];
}

/** null: not found out this time. */
export function outcomeOf(c: Contact): Array<number | null> {
  return [...c.sensations, c.pain, c.food];
}
