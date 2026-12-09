import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

/**
 * localhost:5173/sort — a random selection of the written chats, to be sorted into
 * good and bad by hand. Verdicts go to training/data/sorted.jsonl (the last one
 * about a chat counts). Dev server only; nothing is published.
 */
interface Chat {
  id: string;
  topic: string;
  lines: string[];
}
interface Verdict {
  id: string;
  verdict: 'good' | 'bad' | 'open';
  note: string;
}

/** So many per writer (a folder of data/written). */
const EACH = 5;
const VERDICTS = ['good', 'bad', 'open'];

/** The same selection every time, as long as the files are the same. */
function random(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function shuffled<T>(list: T[], rnd: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function chatsOf(folder: string, writer: string): Chat[] {
  return readdirSync(join(folder, writer)).filter((f) => f.endsWith('.txt')).sort().flatMap((f) =>
    `\n${readFileSync(join(folder, writer, f), 'utf8').replace(/\r/g, '')}`.split('\n# ').slice(1).map((block, i) => {
      const [topic, ...lines] = block.trim().split('\n');
      return { id: `${writer}/${f}#${i + 1}`, topic, lines };
    }),
  );
}

function selection(folder: string): Chat[] {
  if (!existsSync(folder)) return [];
  const writers = readdirSync(folder, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  return shuffled(writers.flatMap((w, i) => shuffled(chatsOf(folder, w), random(7 + i)).slice(0, EACH)), random(3));
}

function verdicts(file: string): Map<string, Verdict> {
  const out = new Map<string, Verdict>();
  for (const line of existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []) {
    if (!line.trim()) continue;
    const v = JSON.parse(line) as Verdict;
    out.set(v.id, v);
  }
  return out;
}

function body(req: IncomingMessage): Promise<string> {
  return new Promise((done, fail) => {
    let text = '';
    req.on('data', (part: Buffer) => {
      text += part.toString('utf8');
      if (text.length > 5000) req.destroy();
    });
    req.on('end', () => done(text));
    req.on('error', fail);
    req.on('close', () => fail(new Error('too long')));
  });
}

export function devSort(): Plugin {
  const data = resolve(import.meta.dirname, '..', 'training', 'data');
  const file = join(data, 'sorted.jsonl');
  return {
    name: 'qualia-sort',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0];
        if (path === '/sort' || path === '/sort/') req.url = '/sort.html';
        if (path !== '/sort.json') return next();
        res.setHeader('content-type', 'application/json');
        res.setHeader('cache-control', 'no-store');
        const chats = selection(join(data, 'written'));
        if (req.method !== 'POST') {
          const known = verdicts(file);
          res.end(JSON.stringify(chats.map((c) => ({ ...c, verdict: known.get(c.id)?.verdict ?? 'open', note: known.get(c.id)?.note ?? '' }))));
          return;
        }
        body(req).then(
          (text) => {
            const v = JSON.parse(text) as Verdict;
            if (!VERDICTS.includes(v.verdict) || !chats.some((c) => c.id === v.id)) throw new Error('no such chat');
            appendFileSync(file, `${JSON.stringify({ at: Date.now() / 1000, id: v.id, verdict: v.verdict, note: String(v.note ?? '').slice(0, 500) })}\n`);
            res.end('{"ok":true}');
          },
        ).catch(() => {
          res.statusCode = 400;
          res.end('{"ok":false}');
        });
      });
    },
  };
}
