/** What was said between you, word for word, and what happened in between (`event`, as she saw it then). */
export interface Line {
  at: number;
  who: 'you' | 'her' | 'event';
  text: string;
  emotion?: string;
}

/** Everything, for a very long time (it is all searched for what she remembers). */
const KEEP = 20000;

export class Conversation {
  private list: Line[] = [];

  get all(): readonly Line[] {
    return this.list;
  }

  add(who: Line['who'], text: string, emotion?: string): void {
    this.list.push({ at: Date.now(), who, text, ...(emotion ? { emotion } : {}) });
    if (this.list.length > KEEP) this.list.shift();
  }

  /** When the last thing was said (events do not count). */
  get lastAt(): number {
    for (let i = this.list.length - 1; i >= 0; i--) if (this.list[i].who !== 'event') return this.list[i].at;
    return 0;
  }

  /** Takes back the newest line (pain right after a touch says more than the touch). */
  dropLast(): void {
    this.list.pop();
  }

  load(list: Line[]): void {
    this.list = list;
  }

  clear(): void {
    this.list = [];
  }
}
