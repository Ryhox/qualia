import { worldState } from '../engine/worldState';
import type { Thing } from '../engine/things';
import type { Attention, Memory } from '../memory/memory';
import { retrieve, tokens } from '../memory/retrieval';
import type { Line } from '../memory/conversation';
import type { Mind } from '../mind/mind';
import { dayPart, labelOf } from '../mind/report';
import { BODY_KEYS } from '../engine/body';
import type { Pose } from '../character/behavior';
import type { ActionName } from '../character/clips';
import { block } from './chatFormat';

/**
 * The text the language model continues (training/finetune.py writes its data
 * in exactly this shape). The worker puts the system lines in front.
 *
 *   the conversation, with what happened in between, in order (user / assistant / event)
 *   memory: what she knows that matters now
 *   state: her body, the time, what she does, what she sees
 *   user: what you just said (missing when she speaks by herself)
 *   assistant: <emotion> and her words
 *
 * The conversation only grows at its end and is cut in big blocks, so the
 * model's cache stays valid for most of it.
 */

/**
 * Rough tokens of conversation kept (set from the model's context once it is
 * known); when it gets longer, the older half is dropped at once. What drops out
 * can still come back through her memory (retrieval.ts).
 */
let history_budget = 1150;
/** The rest of the prompt besides memory: system lines, state, your line, her answer, and a margin for the rough count. */
const OTHER = 390;
/** Memory lines, in rough tokens; less on a slow device, where all of them are read again for each answer. */
let memory_budget = 260;

// not "my name is ...": next to "your name is ..." a small model mixes the two up (same line as in training)
const HER_NAME = 'i am qualia.';

export function setContext(tokens: number): void {
  // the conversation is read once and kept (only what follows it is read again for each answer), so it gets
  // everything the context has left; a slow device keeps fewer memory lines, which are read for every answer
  memory_budget = tokens < 1600 ? 140 : 260;
  history_budget = Math.max(300, tokens - OTHER - memory_budget);
}
/** Metres: closer than this is "close". Seconds: a kind met this recently is "new". */
const CLOSE = 3;
const NEW = 120;

/** What she is doing, and where and how close the things are: from her body. */
export interface Situation extends Attention {
  doing?: { pose: Pose; thing: Thing | null; action: ActionName | null; away: boolean };
  distanceTo?: (t: Thing) => number;
}

/** Nothing that is said can pass for a marker of the prompt. */
const plain = (text: string) => text.replace(/<\|[^|]*\|>|[<>]/g, ' ').replace(/\s+/g, ' ').trim();


function lineBlock(l: Line): string {
  if (l.who === 'you') return block('user', plain(l.text));
  if (l.who === 'event') return block('event', l.text);
  return block('assistant', `<${l.emotion ?? 'none'}>${plain(l.text)}`);
}

/** Where the kept conversation starts: moves on in big steps only. */
let start = 0;

/** Earlier lines and events of the conversation (over all visits), without the line being answered; and from when they start. */
function history(memory: Memory, text: string | null): { text: string; from: number } {
  const all = memory.conversation.all;
  // the line being answered comes after memory and state; it is the newest line of yours
  let skip = -1;
  if (text !== null) {
    for (let i = all.length - 1; i >= 0; i--) {
      if (all[i].who === 'her') break;
      if (all[i].who !== 'you') continue;
      if (all[i].text === text) skip = i;
      break;
    }
  }
  if (start > all.length) start = 0;
  const cost = (from: number) => all.slice(from).reduce((n, l) => n + tokens(l.text) + 6, 0);
  if (cost(start) > history_budget) {
    while (start < all.length && cost(start) > history_budget / 2) start++;
    // never start in the middle of an exchange: with something you said, or an event
    while (start < all.length && all[start].who === 'her') start++;
  }
  return {
    text: all
      .slice(start)
      .map((l, i) => (start + i === skip ? '' : lineBlock(l)))
      .join(''),
    from: all[start]?.at ?? Date.now(),
  };
}

function doingText(mind: Mind, s: Situation): string {
  const d = s.doing;
  if (!d) return 'standing';
  const name = (t: Thing | null) => {
    if (!t) return '';
    const k = mind.kinds.get(t.kind);
    return k ? labelOf(k) : 'something';
  };
  switch (d.pose) {
    case 'sit':
      return 'sitting';
    case 'sleep':
      return 'sleeping';
    case 'walk':
      if (d.away && d.thing) return `backing away from ${name(d.thing)}`;
      return d.thing ? `walking to ${name(d.thing)}` : 'walking';
    case 'touch':
      return d.thing ? `touching ${name(d.thing)}` : 'standing';
    case 'eat':
      return d.thing ? `eating ${name(d.thing)}` : 'standing';
    case 'action':
      return d.action === 'happy' ? 'hopping' : 'standing';
    default:
      return 'standing';
  }
}

/** "plonka (new, close), tree (far)": new ones first, then the nearest. */
function seesText(mind: Mind, s: Situation): string {
  const now = Date.now();
  const seen = new Map<string, { label: string; isNew: boolean; distance: number }>();
  for (const t of s.inSight) {
    const k = mind.kinds.get(t.kind);
    if (!k) continue; // what she has not noticed yet does not exist for her
    const distance = s.distanceTo?.(t) ?? 0;
    const label = labelOf(k);
    const known = seen.get(label);
    if (!known || distance < known.distance) seen.set(label, { label, isNew: now - k.firstMet < NEW * 1000, distance });
  }
  const list = [...seen.values()].sort((a, b) => Number(b.isNew) - Number(a.isNew) || a.distance - b.distance).slice(0, 6);
  return list.map((x) => `${x.label} (${[x.isNew ? 'new' : '', x.distance < CLOSE ? 'close' : 'far'].filter(Boolean).join(', ')})`).join(', ') || 'nothing';
}

/** "pain: high, fear: medium, time: evening, doing: sitting, sees: …" (only what is worth mentioning). */
function stateText(mind: Mind, s: Situation): string {
  const level = (v: number) => (v > 0.6 ? 'high' : v > 0.3 ? 'medium' : 'low');
  const body = mind.body.state;
  const parts: string[] = [];
  for (const k of BODY_KEYS) {
    const v = body[k];
    if (k === 'happy') {
      if (v >= 0.55 || v < 0.25) parts.push(`happy: ${level(v)}`);
    } else if (v > 0.3) parts.push(`${k}: ${level(v)}`);
  }
  return [...parts, `time: ${dayPart(worldState.timeOfDay)}`, `doing: ${doingText(mind, s)}`, `sees: ${seesText(mind, s)}`].join(', ');
}

/** `text`: what you just said; null when she speaks by herself. */
export function buildPrompt(mind: Mind, memory: Memory, s: Situation, text: string | null): string {
  const topics = memory.topics(s);
  const past = history(memory, text);
  const known = retrieve(mind, memory.facts, memory.conversation, { text: text ?? '', inSight: s.inSight, topics, forgottenBefore: past.from }, memory_budget);
  return [
    past.text,
    // her memory always begins with her name, as in training
    block('memory', [HER_NAME, ...known].join(' ')),
    block('state', stateText(mind, s)),
    text !== null ? block('user', plain(text)) : '',
    '<|im_start|>assistant\n',
  ].join('');
}
