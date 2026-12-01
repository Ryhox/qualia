import { FOOD, PAIN } from './percept';

/** What she remembers about one kind of thing, from her own contact with it. */
export interface KindMemory {
  name: string;
  look: number[];
  touched: number;
  eaten: number;
  /** Outcome of the last contacts, per way of contact (null: never found out). */
  touch: Array<number | null> | null;
  mouth: Array<number | null> | null;
  /** Her word for it, once somebody told her. */
  word: string | null;
  /** What she thinks of it, -1..1. Only she herself (the language model) ever sets this. */
  opinion: number | null;
  firstMet: number;
  lastMet: number;
}

const BLEND = 0.6;

function blend(old: Array<number | null> | null, now: Array<number | null>): Array<number | null> {
  return now.map((v, i) => {
    const before = old?.[i] ?? null;
    if (v === null) return before;
    return before === null ? v : before + (v - before) * BLEND;
  });
}

/** Memory of kinds: the concrete side of what she knows (foresight is the general side). */
export class Kinds {
  private map = new Map<string, KindMemory>();

  get(kind: string): KindMemory | undefined {
    return this.map.get(kind);
  }

  get entries(): Array<[string, KindMemory]> {
    return [...this.map];
  }

  /** Every word she has for things. */
  get words(): string[] {
    return [...new Set(this.all.map((k) => k.word).filter((w): w is string => !!w))];
  }

  get all(): KindMemory[] {
    return [...this.map.values()];
  }

  meet(kind: string, name: string, look: number[]): KindMemory {
    let k = this.map.get(kind);
    if (!k) {
      k = { name, look, touched: 0, eaten: 0, touch: null, mouth: null, word: null, opinion: null, firstMet: Date.now(), lastMet: Date.now() };
      this.map.set(kind, k);
    }
    k.lastMet = Date.now();
    return k;
  }

  contact(k: KindMemory, mouth: boolean, outcome: Array<number | null>): void {
    if (mouth) {
      k.eaten++;
      k.mouth = blend(k.mouth, outcome);
    } else {
      k.touched++;
      k.touch = blend(k.touch, outcome);
    }
  }

  /** Sensations she knows it has, from touching and tasting (null: never found out). */
  sensations(k: KindMemory | undefined): Array<number | null> | undefined {
    const known = k?.mouth ?? k?.touch;
    if (!k || !known) return undefined;
    return known.slice(0, PAIN).map((v, i) => v ?? k.touch?.[i] ?? null);
  }

  /** The last outcome of this way of contact, if any. */
  outcome(k: KindMemory | undefined, mouth: boolean): Array<number | null> | null {
    return (mouth ? k?.mouth : k?.touch) ?? null;
  }

  save(): Array<[string, KindMemory]> {
    return [...this.map];
  }

  load(data: Array<[string, KindMemory]>): void {
    this.map = new Map(data);
  }

  clear(): void {
    this.map.clear();
  }
}

export const painOf = (o: Array<number | null> | null) => o?.[PAIN] ?? 0;
export const foodOf = (o: Array<number | null> | null) => o?.[FOOD] ?? 0;
