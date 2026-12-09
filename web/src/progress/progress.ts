import './progress.css';
import { BOIL_FPS, BOIL_FRAMES } from '../draw/strokes';

/** The live view of her training: one bar for what is done once, then one per model (dev server only, see devProgress.ts). */
type State = 'waiting' | 'running' | 'stopped' | 'done';
interface Stage {
  name: string;
  state: State;
  step: number;
  steps: number;
  left?: number;
  /** Seconds it took so far, without breaks (missing in older reports). */
  spent?: number;
}
interface Model {
  size: string;
  stages: Stage[];
  testing: { state: State; checked: number; passed: number; total: number; spent?: number };
  exported: boolean;
  bytes: number;
}
interface Report {
  /** When this was true (seconds). */
  now: number;
  /** Seconds between updates on average (only in what is published). */
  every?: number;
  /** Guesses of how long each step takes (missing in older reports). */
  minutes?: Record<string, number | Record<string, number>>;
  chats?: { chats: number; lines: number; target: number; state: State; spent?: number };
  generated: { lines: number; target: number; perMinute: number; state: State; left?: number; spent?: number };
  tokenizer: { vocab: number; spent?: number } | null;
  models: Model[];
}
/** Every bar has its own pencil. */
const PENCIL: Record<string, string> = { once: '#4a6fc4', '6M': '#c9861a', '30M': '#8a5cc0', '60M': '#3f9a56' };

/** A dot on the bar, and the stretch that leads to it. */
interface Checkpoint {
  name: string;
  state: State;
  /** 0..1 */
  part: number;
  facts: string[];
  spent?: number;
  left?: number;
  /** Guess of how long it takes (minutes). */
  guess?: number;
}

/** How often it looks at the disk on the dev server (ms). */
const EVERY = 500;
/** Online: the PC publishes this often (seconds) ... */
const PUBLISHED = 5 * 60;
/** ... and it takes a moment until it can be read. */
const ARRIVES = 20;
/** An answer that takes longer (ms) does not come. */
const GIVE_UP = 15_000;
/** Never ask GitHub more often than this (seconds): it answers 60 times an hour. */
const PATIENCE = 90;
const STAGE: Record<string, string> = { language: 'training', voice: 'her voice' };
const STATE: Record<State, string> = { waiting: 'not started', running: 'working on it', stopped: 'paused', done: 'done' };

const $ = (id: string) => document.getElementById(id)!;
const number = (n: number) => Math.round(n).toLocaleString('en');

function duration(seconds: number): string {
  if (seconds < 90) return `${Math.max(1, Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 90 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** The same scribble every time for the same thing. */
function random(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Full percents (a rounding error must not cost one). */
const whole = (part: number) => Math.floor(part * 100 + 1e-6);

/** With one decimal: a long step should be seen moving. */
const fine = (part: number) => (Math.floor(part * 1000 + 1e-6) / 10).toFixed(1);

/** How long it took, or takes so far. */
const took = (c: Checkpoint) => (c.spent ? [`${c.state === 'done' ? 'took' : 'so far'} ${duration(c.spent)}`] : []);

const left = (s: { state: State; left?: number }) => (s.state === 'running' && s.left ? [`${duration(s.left)} left`] : []);

/** A step needs at least this share of the bar, or its dot and words would cover the next. */
const LEAST = 0.12;

/** How much of the bar each step gets: as long as it took, or will take. */
function shares(list: Checkpoint[]): number[] {
  const time = list.map((c) => {
    const spent = c.spent ?? 0;
    if (c.state === 'done' && spent) return spent;
    return c.left ? spent + c.left : Math.max(spent, (c.guess ?? 0) * 60);
  });
  const total = time.reduce((a, b) => a + b, 0);
  if (!total) return list.map(() => 1 / list.length);
  // the short ones get the least, the others share the rest
  let small = new Set<number>();
  for (;;) {
    const rest = 1 - small.size * LEAST;
    const long = time.reduce((n, t, i) => (small.has(i) ? n : n + t), 0);
    const part = time.map((t, i) => (small.has(i) ? LEAST : (t / long) * rest));
    const more = new Set(part.flatMap((p, i) => (p <= LEAST ? [i] : [])));
    if (more.size === small.size || more.size === list.length) return part;
    small = more;
  }
}

/** Done once, for all models. */
function shared(r: Report): Checkpoint[] {
  const guess = (what: string) => r.minutes?.[what] as number | undefined;
  const g = r.generated;
  const c = r.chats;
  return [
    ...(c ? [{ name: 'by hand', state: c.state, part: c.state === 'done' ? 1 : c.chats / Math.max(1, c.target), facts: [`${number(c.chats)} chats`, `${number(c.lines)} lines`], spent: c.spent, guess: guess('chats') }] : []),
    { name: 'dialogues', state: g.state, part: g.lines / Math.max(1, g.target), facts: [`${number(g.lines)} of ${number(g.target)} lines`, ...left(g)], spent: g.spent, left: g.left, guess: guess('dialogues') },
    { name: 'tokenizer', state: r.tokenizer ? 'done' : 'waiting', part: r.tokenizer ? 1 : 0, facts: [r.tokenizer ? `${number(r.tokenizer.vocab)} word pieces` : STATE.waiting], spent: r.tokenizer?.spent, guess: guess('tokenizer') },
  ];
}

function own(m: Model, r: Report): Checkpoint[] {
  const guess = (what: string) => (r.minutes?.[m.size] as Record<string, number> | undefined)?.[what];
  const t = m.testing;
  // a model that has not passed is not finished, even if its file is there
  const ready = m.exported && t.state === 'done';
  return [
    ...m.stages.map((s) => ({
      name: STAGE[s.name] ?? s.name,
      state: s.state,
      part: s.state === 'done' ? 1 : s.steps ? s.step / s.steps : 0,
      facts: [s.steps ? `${number(s.step)} of ${number(s.steps)} steps` : STATE[s.state], ...left(s)],
      spent: s.spent,
      left: s.left,
      guess: guess(s.name),
    })),
    {
      name: 'testing',
      state: t.state,
      part: t.total ? t.passed / t.total : 0,
      facts: [`${t.passed} of ${t.total} passed`, ...(t.state === 'running' ? [`${t.checked} checked`] : t.state === 'stopped' ? ['not good enough yet'] : [])],
      spent: t.spent,
      guess: guess('testing'),
    },
    { name: 'in the app', state: ready ? 'done' : 'waiting', part: ready ? 1 : 0, facts: [ready ? `${(m.bytes / 1e6).toFixed(1)} MB` : STATE.waiting], guess: guess('app') },
  ];
}

const MARK: Record<State, string> = {
  waiting: '',
  running: '<path d="M8 24l2-7 9-9 5 5-9 9z"/>',
  stopped: '<path d="M12 10v12M20 10v12"/>',
  done: '<path d="M9 17l5 6L24 10"/>',
};

function dot(c: Checkpoint, at: number): string {
  return `<svg class="dot ${c.state}" style="left:${at}%" viewBox="0 0 32 32" role="img" aria-label="${c.name}: ${STATE[c.state]}">
    <path class="ring" d="M16 2.5C25 2 30 8.5 29.5 16.5S23.5 30 15.5 29.5 2 23.5 2.5 15 8 3 17.5 2.8"/>${MARK[c.state]}</svg>`;
}

/** When one step is done, the next one is what is worked on. */
function inWork(list: Checkpoint[]): Checkpoint[] {
  return list.map((c, i) =>
    i > 0 && list[i - 1].state === 'done' && c.state === 'waiting' ? { ...c, state: 'running', facts: c.facts.map((f) => (f === STATE.waiting ? 'next' : f)) } : c,
  );
}

function view(title: string, about: string, list: Checkpoint[], seed: number): string {
  const W = 1000;
  const H = 44;
  const rnd = random(seed);
  const share = shares(list);
  /** Where each step begins (0..1). */
  const from = share.map((_, i) => share.slice(0, i).reduce((a, b) => a + b, 0));
  let hatch = '';
  const filled = list.map((c, i): [number, number] => [from[i] * 100, (from[i] + Math.min(1, c.part) * share[i]) * 100]);
  // one stroke for every percent; the one being worked on grows
  for (let k = 0; k < 100; k++) {
    const x = k * (W / 100) + 3;
    const [low, high, lean] = [H - 8 - rnd() * 3, 8 + rnd() * 3, 13 + rnd() * 7];
    const much = filled.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, k + 1) - Math.max(a, k)), 0);
    if (much > 0.02) hatch += `M${x.toFixed(1)} ${low.toFixed(1)}L${Math.min(W - 6, x + lean * much).toFixed(1)} ${(low + (high - low) * much).toFixed(1)}`;
  }
  const part = filled.reduce((n, [a, b]) => n + b - a, 0) / 100;
  const total = list.reduce((n, c) => n + (c.spent ?? 0), 0);
  const below = [about, ...(total ? [`${duration(total)} of work so far`] : [])].filter(Boolean).join(', ');
  const percent = whole(part);
  return `<article style="--pencil:${PENCIL[title] ?? '#5f7d6e'}"><header><h2>${title}</h2><p>${below}</p><strong>${percent} %</strong></header>
    <div class="track" role="progressbar" aria-label="${title}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}">
      <svg class="bar fill" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${hatch}" vector-effect="non-scaling-stroke"/></svg>
      <svg class="bar line" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <path d="M7 5Q260 2 520 4T${W - 6} 3Q${W + 1} ${H / 2} ${W - 4} ${H - 4}Q700 ${H - 1} 480 ${H - 3}T5 ${H - 4}Q-1 ${H / 2} 7 5Z" vector-effect="non-scaling-stroke"/>
      </svg>${list.map((c, i) => dot(c, (from[i] + share[i]) * 100)).join('')}
    </div>
    <ol style="--steps:${share.map((s) => `${(s * 100).toFixed(1)}fr`).join(' ')}">${list.map((c) => `<li class="${c.state}"><b>${c.name}</b>${[...(c.part > 0 && c.part < 1 ? [`${fine(c.part)} %`] : []), ...c.facts, ...took(c)].map((f) => `<span>${f}</span>`).join('')}</li>`).join('')}</ol></article>`;
}

let shownFor = '';
/** On the dev server the numbers come from the disk, online from what the PC last published. */
const SOURCES = import.meta.env.DEV
  ? ['/progress.json']
  : [
      // always the newest; the second one is up to five minutes old, but answers without a limit
      'https://api.github.com/repos/Ryhox/qualia/contents/progress.json?ref=progress',
      'https://raw.githubusercontent.com/Ryhox/qualia/progress/progress.json',
    ];

async function read(): Promise<Report> {
  let problem: unknown;
  for (const source of SOURCES) {
    try {
      const answer = await fetch(source, { cache: 'no-store', signal: AbortSignal.timeout(GIVE_UP), headers: source.includes('api.github') ? { accept: 'application/vnd.github.raw+json' } : {} });
      if (!answer.ok) throw new Error(String(answer.status));
      return (await answer.json()) as Report;
    } catch (err) {
      problem = err;
    }
  }
  throw problem;
}

/** "today, 09:32" */
function clock(seconds: number, exact = false): string {
  const d = new Date(seconds * 1000);
  const time = d.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', ...(exact ? { second: '2-digit' } : {}), hourCycle: 'h23' });
  const day = d.toDateString() === new Date().toDateString() ? 'today' : d.toLocaleDateString('en', { month: 'short', day: 'numeric' });
  return `${day}, ${time}`;
}

/** How fresh the numbers are. */
function freshness(r: Report): string {
  // on the dev server the seconds run: every one is a new look at the disk
  if (import.meta.env.DEV) return `<b>${clock(r.now, true)}</b>`;
  const every = r.every ? `${duration(r.every)} on average` : '5 min';
  return `<b>${clock(r.now)}</b><span>updates about every ${every}</span>`;
}

/** Seconds until the news are old. */
const OLD = 20 * 60;
let timer = 0;
let busyLooking = false;
/** When to look again (ms since 1970). */
let due = 0;

/** Seconds until there should be something new. */
function wait(now?: number): number {
  if (import.meta.env.DEV) return EVERY / 1000;
  const next = now === undefined ? 0 : now + PUBLISHED + ARRIVES - Date.now() / 1000;
  return Math.max(PATIENCE, Math.min(next, PUBLISHED + ARRIVES));
}

async function look(): Promise<void> {
  if (busyLooking) return;
  busyLooking = true;
  window.clearTimeout(timer);
  let seen: number | undefined;
  try {
    const r = await read();
    seen = r.now;
    const once = inWork(shared(r));
    const html = [view('once', 'for all three models', once, 41), ...r.models.map((m) => view(m.size, '', inWork(own(m, r)), 97 + parseInt(m.size, 10)))].join('');
    if (html !== shownFor) $('models').innerHTML = shownFor = html;
    if ($('fresh').innerHTML !== freshness(r)) $('fresh').innerHTML = freshness(r);
    const busy = r.models.flatMap((m) => m.stages.filter((s) => s.state === 'running').map((s) => `${m.size} ${STAGE[s.name]}`));
    if (r.generated.state === 'running') busy.unshift(`writing dialogues, ${number(r.generated.perMinute)} lines a minute`);
    if (r.chats?.state === 'running') busy.unshift('writing chats by hand');
    const next = [once, ...r.models.map((m) => inWork(own(m, r)))].flat().find((c) => c.state === 'running')?.name;
    const away = Date.now() / 1000 - r.now;
    $('live').textContent = away > OLD ? `last news ${duration(away)} ago` : busy.join(', ') || (next ? `next: ${next}` : 'nothing is running right now');
  } catch {
    $('fresh').replaceChildren();
    $('live').textContent = import.meta.env.DEV ? 'no connection to the dev server' : 'no news from the PC yet';
  }
  busyLooking = false;
  const seconds = wait(seen);
  due = Date.now() + seconds * 1000;
  timer = window.setTimeout(() => void look(), seconds * 1000);
}
void look();
// a tab in the background sleeps: catch up as soon as it is looked at again
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && Date.now() >= due) void look();
});

// the pencil lines boil like drawings do
const turbulence = document.querySelector('#boil feTurbulence')!;
let frame = 0;
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  window.setInterval(() => {
    frame = (frame + 1) % BOIL_FRAMES;
    turbulence.setAttribute('seed', String(frame + 1));
  }, 1000 / BOIL_FPS);
}
