/** What was said between you, word for word. */
export interface Line {
  at: number;
  who: 'you' | 'her';
  text: string;
  emotion?: string;
}

const KEEP = 400;

export class Conversation {
  private list: Line[] = [];

  get all(): readonly Line[] {
    return this.list;
  }

  add(who: Line['who'], text: string, emotion?: string): void {
    this.list.push({ at: Date.now(), who, text, ...(emotion ? { emotion } : {}) });
    if (this.list.length > KEEP) this.list.shift();
  }

  get lastAt(): number {
    return this.list[this.list.length - 1]?.at ?? 0;
  }

  load(list: Line[]): void {
    this.list = list;
  }

  clear(): void {
    this.list = [];
  }
}
