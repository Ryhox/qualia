import { worldState } from '../engine/worldState';
import type { Attention, Memory } from '../memory/memory';
import { retrieve, tokens } from '../memory/retrieval';
import type { Happening } from '../memory/happenings';
import type { Mind } from '../mind/mind';
import { labelOf, stateLine, surroundingsLine } from '../mind/report';

/**
 * The text the language model will continue. What changes least comes first,
 * so most of it can stay in the model's cache. Training data must have exactly
 * this shape.
 */
const HISTORY = 130;
/** A conversation this old (ms) is over. */
const OVER = 30 * 60 * 1000;

function eventText(mind: Mind, h: Happening): string {
  const k = h.kind ? mind.kinds.get(h.kind) : undefined;
  const it = k ? labelOf(k) : 'something';
  switch (h.what) {
    case 'shown':
      return `you show: ${it}`;
    case 'removed':
      return `you took away: ${it}`;
    case 'touched':
      return `i touched ${it}`;
    case 'ate':
      return `i ate ${it}`;
    case 'hurt':
      return `${it} hurt me`;
    case 'asked':
      return `i asked you about ${it}`;
    case 'learned':
      return `you told me the word: ${it}`;
    case 'dressed':
      return 'you put something on my head';
    case 'back':
      return 'you came back';
  }
}

/** Nothing that is said can pass for a marker of the prompt. */
const plain = (text: string) => text.replace(/[[\]<>\s]+/g, ' ').trim();

/** Earlier lines of this conversation (without the one being answered). */
function history(memory: Memory, text: string): string[] {
  const now = Date.now();
  const lines = memory.conversation.all.filter((l) => now - l.at < OVER);
  const last = lines[lines.length - 1];
  const before = last?.who === 'you' && last.text === text ? lines.slice(0, -1) : lines;
  const out: string[] = [];
  let used = 0;
  for (const l of [...before].reverse()) {
    const line = l.who === 'you' ? `[you] ${plain(l.text)}` : `[her]<${l.emotion ?? 'none'}> ${plain(l.text)}<end>`;
    used += tokens(line);
    if (used > HISTORY) break;
    out.unshift(line);
  }
  return out;
}

export function buildPrompt(mind: Mind, memory: Memory, attention: Attention, text: string): string {
  const { inSight } = attention;
  const topics = memory.topics(attention);
  const known = retrieve(mind, memory.facts, memory.conversation, { text, inSight, topics });
  const events = memory.happenings.recent.map((h) => eventText(mind, h));
  return [
    `[memory] ${known.join(' ') || 'nothing yet.'}`,
    ...history(memory, text),
    ...(events.length ? [`[event] ${events.join('. ')}`] : []),
    `[state] ${stateLine(mind, worldState.timeOfDay)}, sees: ${surroundingsLine(mind, inSight)}`,
    `[you] ${plain(text)}`,
    '[her]',
  ].join('\n');
}
