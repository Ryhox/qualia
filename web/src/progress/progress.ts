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
}
interface Model {
  size: string;
  stages: Stage[];
  testing: { state: State; checked: number; passed: number; total: number };
  exported: boolean;
  bytes: number;
}
interface Report {
  /** When this was true (seconds). */
  now: number;
  /** Seconds between updates on average (only in what is published). */
  every?: number;
  generated: { lines: number; target: number; perMinute: number; state: State; left?: number };
  tokenizer: { vocab: number } | null;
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
}

/** How often it looks (ms): straight from the disk on the dev server, from GitHub online. */
const EVERY = import.meta.env.DEV ? 500 : 60_000;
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

const left = (s: { state: State; left?: number }) => (s.state === 'running' && s.left ? [`${duration(s.left)} left`] : []);

/** Done once, for all models. */
function shared(r: Report): Checkpoint[] {
  const g = r.generated;
  return [
    { name: 'dialogues', state: g.state, part: g.lines / Math.max(1, g.target), facts: [`${number(g.lines)} of ${number(g.target)} lines`, ...left(g)] },
    { name: 'tokenizer', state: r.tokenizer ? 'done' : 'waiting', part: r.tokenizer ? 1 : 0, facts: [r.tokenizer ? `${number(r.tokenizer.vocab)} word pieces` : STATE.waiting] },
  ];
}

function own(m: Model): Checkpoint[] {
  const t = m.testing;
  // a model that has not passed is not finished, even if its file is there
  const ready = m.exported && t.state === 'done';
  return [
    ...m.stages.map((s) => ({
      name: STAGE[s.name] ?? s.name,
      state: s.state,
      part: s.state === 'done' ? 1 : s.steps ? s.step / s.steps : 0,
      facts: [s.steps ? `${number(s.step)} of ${number(s.steps)} steps` : STATE[s.state], ...left(s)],
    })),
    {
      name: 'testing',
      state: t.state,
      part: t.total ? t.passed / t.total : 0,
      facts: [`${t.passed} of ${t.total} passed`, ...(t.state === 'running' ? [`${t.checked} checked`] : t.state === 'stopped' ? ['not good enough yet'] : [])],
    },
    { name: 'in the app', state: ready ? 'done' : 'waiting', part: ready ? 1 : 0, facts: [ready ? `${(m.bytes / 1e6).toFixed(1)} MB` : STATE.waiting] },
  ];
}

const MARK: Record<State, string> = {
  waiting: '',
  running: '<g class="pencil"><path d="M8 24l2-7 9-9 5 5-9 9z"/></g>',
  stopped: '<path d="M12 10v12M20 10v12"/>',
  done: '<path d="M9 17l5 6L24 10"/>',
};

function dot(c: Checkpoint, at: number): string {
  return `<svg class="dot ${c.state}" style="left:${at}%" viewBox="0 0 32 32" role="img" aria-label="${c.name}: ${STATE[c.state]}">
    <path class="ring" d="M16 2.5C25 2 30 8.5 29.5 16.5S23.5 30 15.5 29.5 2 23.5 2.5 15 8 3 17.5 2.8"/>${MARK[c.state]}</svg>`;
}

function view(title: string, about: string, list: Checkpoint[], seed: number): string {
  const W = 1000;
  const H = 44;
  const rnd = random(seed);
  const each = W / list.length;
  let hatch = '';
  list.forEach((c, i) => {
    const end = (i + Math.min(1, c.part)) * each;
    for (let x = i * each + 6; x < end - 4; x += 11) {
      hatch += `M${x.toFixed(1)} ${(H - 8 - rnd() * 3).toFixed(1)}L${Math.min(end, x + 15 + rnd() * 8).toFixed(1)} ${(8 + rnd() * 3).toFixed(1)}`;
    }
  });
  const part = list.reduce((n, c) => n + Math.min(1, c.part), 0) / list.length;
  return `<article style="--pencil:${PENCIL[title] ?? '#5f7d6e'}"><header><h2>${title}</h2><p>${about}</p><strong>${Math.floor(part * 100)} %</strong></header>
    <div class="track" role="progressbar" aria-label="${title}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(part * 100)}">
      <svg class="bar fill" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${hatch}" vector-effect="non-scaling-stroke"/></svg>
      <svg class="bar line" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <path d="M7 5Q260 2 520 4T${W - 6} 3Q${W + 1} ${H / 2} ${W - 4} ${H - 4}Q700 ${H - 1} 480 ${H - 3}T5 ${H - 4}Q-1 ${H / 2} 7 5Z" vector-effect="non-scaling-stroke"/>
      </svg>${list.map((c, i) => dot(c, ((i + 1) / list.length) * 100)).join('')}
    </div>
    <ol>${list.map((c) => `<li class="${c.state}"><b>${c.name}</b>${c.facts.map((f) => `<span>${f}</span>`).join('')}</li>`).join('')}</ol></article>`;
}

let shownFor = '';
/** On the dev server the numbers come from the disk, online from what the PC last published. */
const SOURCE = import.meta.env.DEV ? '/progress.json' : 'https://raw.githubusercontent.com/Ryhox/qualia/progress/progress.json';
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

async function look(): Promise<void> {
  try {
    const answer = await fetch(SOURCE, { cache: 'no-store' });
    if (!answer.ok) throw new Error(String(answer.status));
    const r = (await answer.json()) as Report;
    const html = [view('once', 'for all three models', shared(r), 41), ...r.models.map((m) => view(m.size, '', own(m), 97 + parseInt(m.size, 10)))].join('');
    if (html !== shownFor) $('models').innerHTML = shownFor = html;
    if ($('fresh').innerHTML !== freshness(r)) $('fresh').innerHTML = freshness(r);
    const busy = r.models.flatMap((m) => m.stages.filter((s) => s.state === 'running').map((s) => `${m.size} ${STAGE[s.name]}`));
    if (r.generated.state === 'running') busy.unshift(`writing dialogues, ${number(r.generated.perMinute)} lines a minute`);
    const away = Date.now() / 1000 - r.now;
    $('live').textContent = away > OLD ? `last news ${duration(away)} ago` : busy.join(', ') || 'nothing is running right now';
  } catch {
    $('fresh').replaceChildren();
    $('live').textContent = import.meta.env.DEV ? 'no connection to the dev server' : 'no news from the PC yet';
  }
  window.setTimeout(() => void look(), EVERY);
}
void look();

// the pencil lines boil like drawings do
const turbulence = document.querySelector('#boil feTurbulence')!;
let frame = 0;
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  window.setInterval(() => {
    frame = (frame + 1) % BOIL_FRAMES;
    turbulence.setAttribute('seed', String(frame + 1));
  }, 1000 / BOIL_FPS);
}
