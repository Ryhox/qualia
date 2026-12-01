/**
 * What she was told. Weaker than what she lived through: a told fact is
 * confirmed or disproved as soon as she finds out for herself.
 */
export type FactStatus = 'told' | 'confirmed' | 'wrong';

export interface Fact {
  /** 'you', 'her', 'kind <key>', 'word <word>' or 'all <sensation>' */
  about: string;
  /** "is hot" */
  text: string;
  /** What it says about contact ('pain', 'food', a sensation), if anything. */
  part: string | null;
  amount: 0 | 1;
  status: FactStatus;
  /** How often she heard it. */
  times: number;
  firstAt: number;
  lastAt: number;
}

const KEEP = 1000;
const bare = (text: string) => text.replace(/\b(not|never|does|do) ?/g, '').replace(/\bhurt\b/, 'hurts').trim();

export class Facts {
  private list: Fact[] = [];

  get all(): readonly Fact[] {
    return this.list;
  }

  about(...keys: string[]): Fact[] {
    return this.list.filter((f) => keys.includes(f.about));
  }

  /** A newer claim replaces the opposite one. */
  add(about: string, text: string, part: string | null, amount: 0 | 1): Fact {
    const now = Date.now();
    const same = this.list.find((f) => f.about === about && f.text === text);
    if (same) {
      same.times++;
      same.lastAt = now;
      return same;
    }
    this.list = this.list.filter((f) => f.about !== about || (bare(f.text) !== bare(text) && !(part && f.part === part && f.amount !== amount)));
    const fact: Fact = { about, text, part, amount, status: 'told', times: 1, firstAt: now, lastAt: now };
    this.list.push(fact);
    if (this.list.length > KEEP) this.list.shift();
    return fact;
  }

  /** There is only one name. */
  setName(about: 'you' | 'her', name: string): void {
    this.list = this.list.filter((f) => f.about !== about || !f.text.startsWith('name is '));
    this.add(about, `name is ${name}`, null, 1);
  }

  nameOf(about: 'you' | 'her'): string | null {
    return this.about(about).find((f) => f.text.startsWith('name is '))?.text.slice(8) ?? null;
  }

  /** She found out: `value` per part (undefined: not found out this time). */
  check(keys: string[], value: (part: string) => number | undefined): Fact[] {
    const changed: Fact[] = [];
    for (const f of this.about(...keys)) {
      const v = f.part ? value(f.part) : undefined;
      if (v === undefined) continue;
      const status: FactStatus = v > 0.2 === f.amount > 0 ? 'confirmed' : 'wrong';
      if (status === f.status) continue;
      f.status = status;
      changed.push(f);
    }
    return changed;
  }

  load(list: Fact[]): void {
    this.list = list;
  }

  clear(): void {
    this.list = [];
  }
}
