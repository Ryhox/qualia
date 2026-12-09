import './sort.css';

/** Sorting the written chats by hand (dev server only, see devSort.ts). */
interface Chat {
  id: string;
  topic: string;
  lines: string[];
  verdict: 'good' | 'bad' | 'open';
  note: string;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const note = $<HTMLInputElement>('note');
let chats: Chat[] = [];
let at = 0;

/** What each line of the file is (see training/chats.py). */
function row(line: string): HTMLElement | null {
  const p = document.createElement('p');
  const [key] = line.split(':', 1);
  const rest = line.slice(key.length + 1).trim();
  if (key === 'Y') p.className = 'you';
  else if (line.startsWith('H ')) {
    p.className = 'her';
    const mood = document.createElement('small');
    mood.textContent = key.slice(2);
    p.append(rest, mood);
    return p;
  } else if (line.trim() === 'Q') {
    p.className = 'event';
    p.textContent = 'she stays quiet';
    return p;
  } else if (key === 'e') p.className = 'event';
  else if (['sees', 'm', 's', 'd', 't'].includes(key)) {
    p.className = 'world';
    p.textContent = `${{ sees: 'sees', m: 'knows', s: 'feels', d: 'is', t: 'time' }[key]}: ${rest}`;
    return p;
  } else if (line.startsWith('> ')) {
    p.className = 'world';
    p.textContent = `new word: ${line.slice(2)}`;
    return p;
  } else return null;
  p.textContent = rest;
  return p;
}

function show(): void {
  const done = chats.filter((c) => c.verdict !== 'open').length;
  const good = chats.filter((c) => c.verdict === 'good').length;
  $('count').textContent = `${done} of ${chats.length} sorted, ${good} good, ${done - good} bad`;
  const c = chats[at];
  if (!c) {
    const p = document.createElement('p');
    p.className = 'event';
    p.textContent = chats.length ? 'all sorted, thank you. tell Claude you are done.' : 'there is nothing to sort yet';
    $('chat').replaceChildren(p);
  } else {
    const h = document.createElement('h2');
    h.textContent = `${at + 1}. ${c.topic}`;
    $('chat').replaceChildren(h, ...c.lines.map(row).filter((x): x is HTMLElement => !!x));
  }
  note.value = c?.note ?? '';
  for (const id of ['good', 'bad']) {
    $<HTMLButtonElement>(id).disabled = !c;
    $(id).classList.toggle('chosen', c?.verdict === id);
  }
  note.disabled = !c;
  $<HTMLButtonElement>('back').disabled = at === 0;
  window.scrollTo(0, 0);
}

async function judge(verdict: 'good' | 'bad'): Promise<void> {
  const c = chats[at];
  if (!c) return;
  const answer = await fetch('/sort.json', { method: 'POST', body: JSON.stringify({ id: c.id, verdict, note: note.value }) }).catch(() => null);
  if (!answer?.ok) {
    $('count').textContent = 'not saved: no connection to the dev server';
    return;
  }
  c.verdict = verdict;
  c.note = note.value;
  at++;
  note.blur();
  show();
}

function back(): void {
  at = Math.max(0, at - 1);
  show();
}

$('good').addEventListener('click', () => void judge('good'));
$('bad').addEventListener('click', () => void judge('bad'));
$('back').addEventListener('click', back);
document.addEventListener('keydown', (e) => {
  if (e.target === note) return; // arrows move in the text there
  if (e.key === 'ArrowRight') void judge('good');
  if (e.key === 'ArrowLeft') void judge('bad');
  if (e.key === 'ArrowUp') back();
});

chats = (await (await fetch('/sort.json')).json()) as Chat[];
at = chats.findIndex((c) => c.verdict === 'open');
if (at < 0) at = chats.length;
show();
