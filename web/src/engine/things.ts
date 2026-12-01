import type { Vector3 } from 'three';

/**
 * Things you introduce into the world, and the physics of touching and tasting
 * them. Attributes are facts of the world. Nothing in here knows what she likes,
 * fears or does about it.
 */
export const ATTRIBUTES = [
  'soft', 'sharp', 'hot', 'cold', 'wet', 'sticky', 'smells nice', 'sweet', 'sour', 'bitter', 'salty', 'edible',
] as const;

export interface Thing {
  id: number;
  /** Same for all copies of one drawing. */
  kind: string;
  name: string;
  attributes: string[];
  /** What her eyes make of the drawing (see draw/look.ts). */
  look: number[];
  /** Where it stands (on the ground). */
  position: Vector3;
  /** What she cannot walk through (metres). */
  radius: number;
  width: number;
  height: number;
  /** How many bites are left (they grow back). */
  bites: number;
}

export const BITES = 3;

/** Her senses, each telling a little more than the one before. */
export type Sense = 'eyes' | 'near' | 'touch' | 'mouth';

const EYES = ['sharp', 'wet'];
const NEAR = [...EYES, 'hot', 'smells nice'];
const TOUCH = [...NEAR, 'soft', 'cold', 'sticky'];
const MOUTH = [...TOUCH, 'sweet', 'sour', 'bitter', 'salty'];
const REACH: Record<Sense, readonly string[]> = { eyes: EYES, near: NEAR, touch: TOUCH, mouth: MOUTH };

/** Everything a sense can ever tell her ("edible" is not a sensation: she only feels that it fills her). */
export const SENSATIONS: readonly string[] = MOUTH;

/** Which sensations a sense can tell her about at all. */
export function reachOf(sense: Sense): readonly string[] {
  return REACH[sense];
}

/** What contact does to a body. All 0..1. */
export interface Contact {
  /** One per SENSATIONS; null: this sense cannot tell. */
  sensations: Array<number | null>;
  pain: number;
  /** How much it fills her; null if it was not in her mouth. */
  food: number | null;
}

const HARM: Record<string, number> = { sharp: 0.6, hot: 0.8 };

export function contactWith(thing: Pick<Thing, 'attributes' | 'bites'>, sense: 'touch' | 'mouth'): Contact {
  const has = (a: string) => thing.attributes.includes(a);
  const pain = Math.min(1, thing.attributes.reduce((sum, a) => sum + (HARM[a] ?? 0), 0));
  return {
    sensations: SENSATIONS.map((s) => (REACH[sense].includes(s) ? Number(has(s)) : null)),
    pain,
    food: sense === 'mouth' ? Number(has('edible') && thing.bites > 0) : null,
  };
}
