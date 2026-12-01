import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadEnv, type Plugin } from 'vite';

/**
 * localhost:5173/progress — how far she is. Everything is read from what the
 * training writes; nothing is made up. With PROGRESS_URL and PROGRESS_SECRET in
 * web/.env.local, the same numbers are sent to the published site (api/progress.ts)
 * for as long as the dev server runs.
 */
interface Event {
  at: number;
  stage: string;
  step: number;
  steps: number;
  context?: number;
  speed?: number;
  left?: number;
  start?: boolean;
  done?: boolean;
}

const SIZES = ['6M', '30M', '60M'];
const STAGES = ['language', 'voice'];
/** How often the published site gets news (ms). */
const SEND_EVERY = 20_000;
/** Seconds without news until something counts as stopped. */
const SILENT = 240;
/** The window of the current recipe; runs with another one are old versions. */
const CONTEXT = 2048;
const text = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : '');

function parse<T>(line: string): T[] {
  try {
    return line.trim() ? [JSON.parse(line) as T] : [];
  } catch {
    return []; // being written right now
  }
}

/** Runs of a size, each from its first event to its last, newest last. */
function runs(all: Event[]): Event[][] {
  const out: Event[][] = [];
  for (const e of all) {
    const now = out[out.length - 1];
    const context = now?.find((x) => x.context)?.context;
    if (!now || (e.start && e.context !== context)) out.push([e]);
    else now.push(e);
  }
  return out;
}

function stage(name: string, all: Event[]) {
  let run: Event[] = [];
  for (const e of all.filter((x) => x.stage === name)) {
    // a run that is taken up again goes on from where it was saved
    if (e.start) run = run.filter((x) => x.step <= e.step && !x.done);
    run.push(e);
  }
  const last = run[run.length - 1];
  if (!last) return { name, state: 'waiting', step: 0, steps: 0 };
  const news = [...run].reverse();
  return {
    name,
    state: last.done ? 'done' : Date.now() / 1000 - last.at < SILENT ? 'running' : 'stopped',
    step: last.step,
    steps: last.steps,
    speed: news.find((x) => x.speed)?.speed,
    left: last.done ? 0 : news.find((x) => x.left !== undefined)?.left,
  };
}

/** What the model has to pass before it counts (the list in CLAUDE.md), as the test writes it. */
interface Test {
  at: number;
  checked: number;
  passed: number;
  total: number;
}
/** How many tests there are while none has run. */
const TESTS = 7;

function testing(file: string, trained: number) {
  const t = parse<Test>(text(file))[0];
  // a test of an older model says nothing about this one
  if (!t || t.at < trained) return { state: 'waiting', checked: 0, passed: 0, total: TESTS };
  const running = t.checked < t.total && Date.now() / 1000 - t.at < SILENT;
  const state = t.passed === t.total ? 'done' : running ? 'running' : 'stopped';
  return { state, checked: t.checked, passed: t.passed, total: t.total };
}

/** Counts generated lines; only reads what was added since the last look. */
class Generated {
  private read = 0;
  private rest = '';
  private lines = 0;
  private dialogues = 0;
  private recent: Array<[number, number]> = [];

  constructor(private file: string) {}

  look(target: number) {
    const size = existsSync(this.file) ? statSync(this.file).size : 0;
    if (size < this.read) [this.read, this.rest, this.lines, this.dialogues, this.recent] = [0, '', 0, 0, []]; // started over
    if (size > this.read) {
      const buffer = Buffer.alloc(size - this.read);
      const fd = openSync(this.file, 'r');
      const n = readSync(fd, buffer, 0, buffer.length, this.read);
      closeSync(fd);
      // whole lines only (a newline byte never is part of a character)
      const end = buffer.subarray(0, n).lastIndexOf(10) + 1;
      for (const line of buffer.subarray(0, end).toString('utf8').split('\n')) {
        for (const d of parse<{ turns?: unknown[]; at?: number }>(line)) {
          this.lines += d.turns?.length ?? 0;
          this.dialogues++;
          if (d.at) this.recent.push([d.at, d.turns?.length ?? 0]);
        }
      }
      this.read += end;
    }
    const now = Date.now() / 1000;
    this.recent = this.recent.filter(([at]) => now - at < 600).slice(-4000);
    const span = this.recent.length ? Math.max(30, now - this.recent[0][0]) : 0;
    const perMinute = span ? (this.recent.reduce((s, r) => s + r[1], 0) * 60) / span : 0;
    const running = this.recent.length > 0 && now - this.recent[this.recent.length - 1][0] < SILENT;
    const state = this.lines >= target ? 'done' : running ? 'running' : this.lines ? 'stopped' : 'waiting';
    return { lines: this.lines, target, dialogues: this.dialogues, perMinute, state, left: perMinute ? ((target - this.lines) / perMinute) * 60 : undefined };
  }
}

export function devProgress(): Plugin {
  const root = resolve(import.meta.dirname, '..');
  const data = join(root, 'training', 'data');
  const generated = new Generated(join(data, 'generated.jsonl'));

  function report() {
    const plan = parse<{ lines: number }>(text(join(root, 'training', 'plan.json')))[0] ?? { lines: 0 };
    const tokenizer = parse<{ vocab: number; lines: number }>(text(join(data, 'progress', 'tokenizer.json')))[0] ?? null;
    return {
      now: Date.now() / 1000,
      generated: generated.look(plan.lines),
      tokenizer,
      models: SIZES.map((size) => {
        const all = text(join(data, 'progress', `${size}.jsonl`)).split('\n').flatMap((l) => parse<Event>(l));
        const list = runs(all).map((events) => ({ context: events.find((x) => x.context)?.context ?? 0, stages: STAGES.map((s) => stage(s, events)) }));
        const last = list[list.length - 1];
        const now = last?.context === CONTEXT ? last : null;
        const file = join(root, 'web', 'public', 'models', `model-${size.toLowerCase()}.bin`);
        const bytes = existsSync(file) ? statSync(file).size : 0;
        // the file in the app belongs to the current recipe only if it was exported after its training began
        const began = now ? all.find((e) => e.context === CONTEXT)?.at ?? Infinity : Infinity;
        return {
          size,
          context: CONTEXT,
          stages: now?.stages ?? STAGES.map((s) => stage(s, [])),
          testing: testing(join(data, 'progress', `${size}.test.json`), now ? all[all.length - 1].at : Infinity),
          exported: bytes > 0 && statSync(file).mtimeMs / 1000 > began,
          bytes,
        };
      }),
    };
  }

  return {
    name: 'qualia-progress',
    apply: 'serve',
    configureServer(server) {
      const env = loadEnv('development', join(root, 'web'), 'PROGRESS_');
      if (env.PROGRESS_URL && env.PROGRESS_SECRET) {
        let failed = false;
        const send = async () => {
          try {
            const r = await fetch(env.PROGRESS_URL, {
              method: 'POST',
              headers: { 'content-type': 'application/json', authorization: `Bearer ${env.PROGRESS_SECRET}` },
              body: JSON.stringify(report()),
            });
            if (!r.ok) throw new Error(String(r.status));
            failed = false;
          } catch (err) {
            if (!failed) server.config.logger.warn(`progress could not be sent: ${err instanceof Error ? err.message : String(err)}`);
            failed = true;
          }
        };
        const timer = setInterval(() => void send(), SEND_EVERY);
        server.httpServer?.once('close', () => clearInterval(timer));
        void send();
      }
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0];
        if (path === '/progress.json') {
          res.setHeader('content-type', 'application/json');
          res.setHeader('cache-control', 'no-store');
          res.end(JSON.stringify(report()));
          return;
        }
        if (path === '/progress' || path === '/progress/') req.url = '/progress.html';
        next();
      });
    },
  };
}
