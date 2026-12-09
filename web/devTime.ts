import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * How long things really took: work leaves marks in time (a saved step, a
 * written file), and only the stretches between marks that follow each other
 * closely are counted. Breaks are not work.
 */
export function spent(times: number[], gap: number): number {
  const t = [...times].sort((a, b) => a - b);
  return t.slice(1).reduce((sum, x, i) => (x - t[i] < gap ? sum + x - t[i] : sum), 0);
}

/** Seconds between two marks of one piece of work; a longer silence was a break. */
export const GAP = 5 * 60;

/** Marks of what keeps no log of its own: {"at": <unix time>, "what": "chats"}, one per line. */
export class Marks {
  constructor(private file: string) {}

  of(what: string): number[] {
    if (!existsSync(this.file)) return [];
    const out: number[] = [];
    for (const line of readFileSync(this.file, 'utf8').split('\n')) {
      try {
        const m = JSON.parse(line) as { at: number; what: string };
        if (m.what === what) out.push(m.at);
      } catch {
        // empty, or being written right now
      }
    }
    return out;
  }

  add(what: string, at: number): void {
    mkdirSync(dirname(this.file), { recursive: true });
    appendFileSync(this.file, `${JSON.stringify({ at, what })}\n`);
  }
}

/** The chats written by hand (training/dialogues/chats_*.txt). Saving one of them leaves a mark. */
export class Chats {
  private seen = '';
  private count = { chats: 0, lines: 0 };

  constructor(private folder: string, private marks: Marks) {}

  look(target: number, finished: boolean, silent: number) {
    const files = readdirSync(this.folder).filter((f) => /^chats_.*\.txt$/.test(f)).map((f) => join(this.folder, f));
    const times = files.map((f) => statSync(f).mtimeMs / 1000);
    if (String(times) !== this.seen) {
      this.seen = String(times);
      const lines = files.flatMap((f) => readFileSync(f, 'utf8').split('\n')).map((l) => l.trim());
      this.count = { chats: lines.filter((l) => l.startsWith('# ')).length, lines: lines.filter((l) => /^(H \w+|Y):|^Q$/.test(l)).length };
      const known = Math.max(0, ...this.marks.of('chats'));
      // corrections after the end are not counted
      for (const t of finished ? [] : times) if (t > known) this.marks.add('chats', t);
    }
    const running = Date.now() / 1000 - Math.max(0, ...times) < silent;
    const state = finished ? 'done' : running ? 'running' : this.count.chats ? 'stopped' : 'waiting';
    return { ...this.count, target, state, spent: spent(this.marks.of('chats'), GAP) };
  }
}

/** Seconds over which the speed is measured. */
const RECENT = 10 * 60;

/** Chats that were written for her by a helper (training/data/written, also in folders), counted file by file. */
export class Written {
  private known = new Map<string, { at: number; chats: number; lines: number }>();

  constructor(private folder: string, private marks: Marks) {}

  look() {
    const found = existsSync(this.folder) ? readdirSync(this.folder, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.txt')) : [];
    let last = Math.max(0, ...this.marks.of('dialogues'));
    for (const f of found) {
      const at = statSync(join(this.folder, f)).mtimeMs / 1000;
      if (this.known.get(f)?.at === at) continue;
      const lines = readFileSync(join(this.folder, f), 'utf8').split('\n').map((l) => l.trim());
      this.known.set(f, { at, chats: lines.filter((l) => l.startsWith('# ')).length, lines: lines.filter((l) => /^(H \w+|Y):|^Q$/.test(l)).length });
      if (at > last) this.marks.add('dialogues', (last = at));
    }
    for (const f of this.known.keys()) if (!found.includes(f)) this.known.delete(f);
    const files = [...this.known.values()];
    const now = Date.now() / 1000;
    const fresh = files.filter((f) => now - f.at < RECENT);
    const began = Math.min(now - 60, ...this.marks.of('dialogues').filter((t) => now - t < RECENT));
    return {
      chats: files.reduce((n, f) => n + f.chats, 0),
      lines: files.reduce((n, f) => n + f.lines, 0),
      newest: Math.max(0, ...files.map((f) => f.at)),
      perMinute: (fresh.reduce((n, f) => n + f.lines, 0) * 60) / (now - began),
      spent: spent(this.marks.of('dialogues'), GAP),
    };
  }
}
