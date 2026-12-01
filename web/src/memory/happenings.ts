import { worldState } from '../engine/worldState';

/** Something that just happened, for the [event] line. Things are kept by kind: words are looked up when it is read. */
export interface Happening {
  at: number;
  what: 'shown' | 'removed' | 'touched' | 'ate' | 'hurt' | 'asked' | 'dressed' | 'back' | 'learned';
  kind?: string;
}

/** Seconds an event stays news, and how many of them. */
const NEWS = 120;
const KEEP = 12;
const TOLD = 3;

export class Happenings {
  private list: Happening[] = [];

  constructor() {
    const on = (event: 'touched' | 'ate' | 'hurt' | 'asks' | 'object_removed' | 'dressed' | 'named', what: Happening['what']) =>
      worldState.on(event, (e) => this.add(what, e.thing as string | undefined));
    on('touched', 'touched');
    on('ate', 'ate');
    on('hurt', 'hurt');
    on('asks', 'asked');
    on('object_removed', 'removed');
    on('dressed', 'dressed');
    on('named', 'learned');
  }

  add(what: Happening['what'], kind?: string): void {
    // pain says more than the touch that caused it
    if (what === 'hurt') this.list = this.list.filter((h) => h.kind !== kind || Date.now() - h.at > 1000);
    // and a word is the answer to the question
    if (what === 'learned') this.list = this.list.filter((h) => h.what !== 'asked' || h.kind !== kind);
    this.list = this.list.filter((h) => h.what !== what || h.kind !== kind);
    this.list.push({ at: Date.now(), what, kind });
    if (this.list.length > KEEP) this.list.shift();
  }

  /** What is still news, oldest first. */
  get recent(): Happening[] {
    const now = Date.now();
    return this.list.filter((h) => now - h.at < NEWS * 1000).slice(-TOLD);
  }

  /** The kind this last happened with, if it was within `seconds`. */
  last(what: Happening['what'], seconds: number): string | undefined {
    const h = [...this.list].reverse().find((x) => x.what === what);
    return h && Date.now() - h.at < seconds * 1000 ? h.kind : undefined;
  }

  clear(): void {
    this.list = [];
  }
}
