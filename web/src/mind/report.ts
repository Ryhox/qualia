import { SENSATIONS, type Thing } from '../engine/things';
import { sensedIn, type Episode } from './episodes';
import { foodOf, painOf, type KindMemory } from './kinds';
import type { Mind } from './mind';
import { encode, FOOD, PAIN, type Percept } from './percept';

/**
 * Puts her mind into the lines the language model will be prompted with
 * ([state], [memory]). It only reads out what the networks and the memory
 * hold; it never says anything for her. The training data must use exactly
 * the format of these functions.
 */
function level(v: number): string {
  if (v > 0.6) return 'high';
  return v > 0.3 ? 'medium' : 'low';
}

export function dayPart(t: number): string {
  if (t < 0.22 || t > 0.8) return 'night';
  if (t < 0.4) return 'morning';
  return t < 0.66 ? 'day' : 'evening';
}

/** "pain: high, fear: medium, time: evening" (only what is worth mentioning). */
export function stateLine(mind: Mind, timeOfDay: number): string {
  const s = mind.body.state;
  const parts = Object.entries(s)
    .filter(([k, v]) => v > 0.3 && !(k === 'happy' && v < 0.55))
    .map(([k, v]) => `${k}: ${level(v)}`);
  if (s.happy < 0.25) parts.push('happy: low');
  return [...parts, `time: ${dayPart(timeOfDay)}`].join(', ');
}

const COLORS: Array<[string, number, number, number]> = [
  ['red', 0.8, 0.25, 0.25], ['pink', 0.93, 0.65, 0.72], ['orange', 0.93, 0.6, 0.35], ['yellow', 0.94, 0.82, 0.4],
  ['green', 0.5, 0.68, 0.42], ['blue', 0.5, 0.65, 0.85], ['purple', 0.66, 0.55, 0.82], ['brown', 0.48, 0.38, 0.32],
  ['white', 0.96, 0.95, 0.93], ['grey', 0.65, 0.65, 0.66], ['black', 0.2, 0.2, 0.24],
];

/** What she sees of it: "something small and red". */
function appearance(look: number[]): string {
  const rgb = look.slice(0, 3).map((v) => v / 2 + 0.65);
  let best = '';
  let least = Infinity;
  for (const [name, r, g, b] of COLORS) {
    const d = (rgb[0] - r) ** 2 + (rgb[1] - g) ** 2 + (rgb[2] - b) ** 2;
    if (d < least) [best, least] = [name, d];
  }
  const size = look[6] < -0.35 ? 'small and ' : look[6] > 0.6 ? 'big and ' : '';
  return `something ${size}${best}`;
}

/** Her word for it, or what it looks like. */
export function labelOf(k: KindMemory): string {
  return k.word ?? appearance(k.look);
}

/** "cactus, something small and red" */
export function surroundingsLine(mind: Mind, inSight: Thing[]): string {
  const words = inSight.map((t) => {
    const k = mind.kinds.get(t.kind);
    return k ? labelOf(k) : appearance(t.look);
  });
  return [...new Set(words)].slice(0, 6).join(', ') || 'nothing';
}

/** Her own opinion, once she has one. */
function opinion(v: number | null): string {
  if (v === null) return '';
  if (v > 0.6) return 'i love it';
  if (v > 0.2) return 'i like it';
  if (v < -0.6) return 'i hate it';
  return v < -0.2 ? 'i do not like it' : '';
}

const sentence = (parts: string[]) => `${parts.filter(Boolean).join('. ')}.`;

/** What she has felt of it herself. */
export function knownSensations(k: KindMemory): string[] {
  return [...new Set([...(k.touch ? sensedIn(k.touch) : []), ...(k.mouth ? sensedIn(k.mouth) : [])])];
}

/** "cactus: sharp. it hurt me." */
export function kindLine(k: KindMemory): string {
  const name = labelOf(k);
  if (!k.touched && !k.eaten) return `${name}: i only saw it.`;
  const known = knownSensations(k);
  const hurts = painOf(k.touch) > 0.2 || painOf(k.mouth) > 0.2;
  let food = '';
  if (k.mouth) food = foodOf(k.mouth) > 0.5 ? 'i can eat it' : 'it is no food';
  return sentence([
    `${name}: ${known.join(', ') || 'nothing special'}`,
    hurts ? 'it hurt me' : '',
    food,
    opinion(k.opinion),
  ]);
}

/**
 * Rules she has come to by herself: how much a sensation changes what her
 * foresight expects, over all the looks she knows.
 */
export function beliefs(mind: Mind): string[] {
  const kinds = mind.kinds.all.filter((k) => k.touched + k.eaten > 0);
  const out: string[] = [];
  SENSATIONS.forEach((name, i) => {
    // only what she has felt in person
    const met = kinds.filter((k) => (k.touch?.[i] ?? k.mouth?.[i] ?? 0) > 0.5);
    if (!met.length) return;
    const mouth = met.every((k) => (k.touch?.[i] ?? null) === null);
    let pain = 0;
    let food = 0;
    let doubt = 0;
    for (const k of kinds) {
      const at = (v: number): Percept => ({ look: k.look, sensations: SENSATIONS.map((_, n) => (n === i ? v : null)) });
      const yes = mind.foresight.predict(encode(at(1)), mouth);
      const no = mind.foresight.predict(encode(at(0)), mouth);
      pain += (yes.mean[PAIN] - no.mean[PAIN]) / kinds.length;
      food += (yes.mean[FOOD] - no.mean[FOOD]) / kinds.length;
      doubt += yes.doubt[PAIN] / kinds.length;
    }
    if (pain > 0.25 && doubt < pain) out.push(`${name} things hurt`);
    if (mouth && food > 0.4) out.push(`${name} things are food`);
  });
  return out;
}

/** "i touched the cactus. it was sharp. it hurt." */
export function episodeLine(mind: Mind, e: Episode): string {
  if (e.deed === 'wore') return 'i wore something.';
  const k = mind.kinds.get(e.kind);
  const what = k?.word ? `the ${k.word}` : k ? labelOf(k) : 'something';
  const sensed = sensedIn(e.outcome);
  return sentence([
    `i ${e.deed} ${what}`,
    sensed.length ? `it was ${sensed.join(' and ')}` : '',
    painOf(e.outcome) > 0.2 ? 'it hurt' : '',
  ]);
}
