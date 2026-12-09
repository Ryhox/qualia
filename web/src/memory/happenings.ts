import { worldState } from '../engine/worldState';
import type { Mind } from '../mind/mind';
import { labelOf } from '../mind/report';

/** Something that just happened. Things are kept by kind: words are looked up when it is described. */
export interface Happening {
  at: number;
  what: 'shown' | 'removed' | 'touched' | 'ate' | 'hurt' | 'overate' | 'asked' | 'dressed' | 'back' | 'learned';
  kind?: string;
}

/** Seconds an event stays news, and how many of them. */
const NEWS = 120;
const KEEP = 12;
const TOLD = 3;

/** As the prompt says it, from her side: "you show: something small and red". */
export function describe(mind: Mind, h: Happening): string {
  const k = h.kind ? mind.kinds.get(h.kind) : undefined;
  const it = k ? labelOf(k) : 'something';
  switch (h.what) {
    case 'shown':
      return `you show: ${it}`;
    case 'removed':
      return `you took away: ${it}`;
    case 'touched':
      return `i touched ${it}`;
    case 'ate':
      return `i ate ${it}`;
    case 'hurt':
      return `${it} hurt me`;
    case 'overate':
      return `i ate too much ${it}, my belly hurts`;
    case 'asked':
      return `i asked you about ${it}`;
    case 'learned':
      return `you told me the word: ${it}`;
    case 'dressed':
      return 'you put something on my head';
    case 'back':
      return 'you came back';
  }
}

export class Happenings {
  private list: Happening[] = [];
  private listeners: Array<(h: Happening) => void> = [];

  constructor() {
    const on = (event: 'touched' | 'ate' | 'asks' | 'object_removed' | 'dressed' | 'named', what: Happening['what']) =>
      worldState.on(event, (e) => this.add(what, e.thing as string | undefined));
    on('touched', 'touched');
    on('ate', 'ate');
    // a stomach ache from eating when full is not the thing's fault
    worldState.on('hurt', (e) => this.add(e.belly ? 'overate' : 'hurt', e.thing as string | undefined));
    on('asks', 'asked');
    on('object_removed', 'removed');
    on('dressed', 'dressed');
    on('named', 'learned');
  }

  add(what: Happening['what'], kind?: string): void {
    // pain says more than the touch that caused it
    if (what === 'hurt' || what === 'overate') this.list = this.list.filter((h) => h.kind !== kind || Date.now() - h.at > 1000);
    // and a word is the answer to the question
    if (what === 'learned') this.list = this.list.filter((h) => h.what !== 'asked' || h.kind !== kind);
    this.list = this.list.filter((h) => h.what !== what || h.kind !== kind);
    const h: Happening = { at: Date.now(), what, kind };
    this.list.push(h);
    if (this.list.length > KEEP) this.list.shift();
    for (const l of this.listeners) l(h);
  }

  /** Be told of everything that happens, as it happens. */
  listen(fn: (h: Happening) => void): void {
    this.listeners.push(fn);
  }

  /** What is still news, oldest first. */
  get recent(): Happening[] {
    const now = Date.now();
    return this.list.filter((h) => now - h.at < NEWS * 1000).slice(-TOLD);
  }

  /** The kind this last happened with, if it was within `seconds`. */
  /** The newest happening of this sort, if it is at most `seconds` old. */
  latest(what: Happening['what'], seconds: number): Happening | undefined {
    const h = [...this.list].reverse().find((x) => x.what === what);
    return h && Date.now() - h.at < seconds * 1000 ? h : undefined;
  }

  last(what: Happening['what'], seconds: number): string | undefined {
    const h = [...this.list].reverse().find((x) => x.what === what);
    return h && Date.now() - h.at < seconds * 1000 ? h.kind : undefined;
  }

  clear(): void {
    this.list = [];
  }
}
