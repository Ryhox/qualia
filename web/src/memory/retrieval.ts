import type { Thing } from '../engine/things';
import { SENSATIONS } from '../engine/things';
import type { Mind } from '../mind/mind';
import { painOf, type KindMemory } from '../mind/kinds';
import { beliefs, episodeLine, kindLine, knownSensations } from '../mind/report';
import type { Conversation } from './conversation';
import { singular } from './parse';
import type { Fact, Facts } from './facts';

/**
 * Finds what is worth having in mind right now: by words in what you say, by
 * what is around her, by how recent and how strong it is. Symbolic search, no
 * embeddings. Fills a token budget, best first.
 */
export interface Situation {
  /** What you are saying. */
  text: string;
  inSight: Thing[];
  /** Kinds that are the topic: what she deals with, asked about, or was just shown. */
  topics: string[];
}

interface Candidate {
  line: string;
  score: number;
}

const BUDGET = 150;
const WORTH = 1;
const RECENT = 2 * 60 * 1000;
const DAY = 24 * 3600 * 1000;

/** Roughly how many tokens a text will be (until the tokenizer exists). */
export function tokens(text: string): number {
  return Math.ceil(Math.max(text.length / 4, text.split(/\s+/).length * 1.25));
}

/** All words of a text, and their singulars. */
export function wordsOf(text: string): Set<string> {
  const list = text.toLowerCase().match(/[a-z'-]+/g) ?? [];
  return new Set([...list, ...list.map(singular)]);
}

function mentions(words: Set<string>, name: string): boolean {
  return name.split(' ').every((w) => words.has(w));
}

function toldLine(facts: Fact[]): string {
  const told = facts.filter((f) => f.status === 'told').map((f) => `it ${f.text}`);
  const wrong = facts.filter((f) => f.status === 'wrong').map((f) => `you said it ${f.text}, but i found out it is not so`);
  return [told.length ? `you said ${told.join(', ')}` : '', ...wrong].filter(Boolean).join('. ');
}

function when(at: number): string {
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / DAY);
  if (days <= 0) return Date.now() - at < 5 * 60 * 1000 ? 'just now' : 'today';
  return days === 1 ? 'yesterday' : 'some days ago';
}

/** Everything about you and herself that was said. */
function people(facts: Facts, words: Set<string>): Candidate[] {
  const out: Candidate[] = [];
  const you = facts.nameOf('you');
  const her = facts.nameOf('her');
  if (you) out.push({ line: `your name is ${you}.`, score: 3 });
  if (her) out.push({ line: `my name is ${her}.`, score: 3 });
  for (const who of ['you', 'her'] as const) {
    for (const f of facts.about(who)) {
      if (f.text.startsWith('name is ')) continue;
      const hit = [...wordsOf(f.text)].some((w) => w.length > 3 && words.has(w));
      const age = (Date.now() - f.lastAt) / DAY;
      out.push({ line: `you said: ${who === 'you' ? 'i' : 'you'} ${f.text}.`, score: (hit ? 3 : 0.6) + Math.exp(-age) + Math.min(1, f.times * 0.2) });
    }
  }
  return out;
}

export function retrieve(mind: Mind, facts: Facts, conversation: Conversation, s: Situation, budget = BUDGET): string[] {
  const now = wordsOf(s.text);
  const before = wordsOf(conversation.all.slice(-4).map((l) => l.text).join(' '));
  const sight = new Set(s.inSight.map((t) => t.kind));
  const out: Candidate[] = people(facts, now);

  // ---- things
  const felt = new Set<string>();
  const told = new Set<string>();
  const scoreOf = (key: string, k: KindMemory, about: Fact[]): number => {
    let score = 0;
    if (k.word && mentions(now, k.word)) score += 5;
    else if (k.word && mentions(before, k.word)) score += 2.5;
    if (s.topics.includes(key)) score += 4;
    if (sight.has(key)) score += 0.7;
    if (k.touched + k.eaten > 0) score += 0.3 + Math.max(painOf(k.touch), painOf(k.mouth)) + Math.abs(k.opinion ?? 0);
    if (about.length) score += 0.5;
    return score + 0.6 * Math.exp(-(Date.now() - k.lastMet) / DAY);
  };
  for (const [key, k] of mind.kinds.entries) {
    const about = facts.about(`kind ${key}`, ...(k.word ? [`word ${k.word}`] : []));
    if (k.word) told.add(k.word);
    if (!k.word && !k.touched && !k.eaten && !s.topics.includes(key)) continue; // nothing to say about it
    const score = scoreOf(key, k, about);
    out.push({ line: [kindLine(k).replace(/\.$/, ''), toldLine(about)].filter(Boolean).join('. ') + '.', score });
    if (score > 2) for (const x of knownSensations(k)) felt.add(x);
  }
  // ---- things she only heard of
  const heard = new Map<string, Fact[]>();
  for (const f of facts.all) {
    if (!f.about.startsWith('word ') || told.has(f.about.slice(5))) continue;
    heard.set(f.about.slice(5), [...(heard.get(f.about.slice(5)) ?? []), f]);
  }
  for (const [word, about] of heard) {
    out.push({ line: `${word}: i never saw it. ${toldLine(about)}.`, score: mentions(now, word) ? 5 : mentions(before, word) ? 2 : 0.4 });
  }

  // ---- rules: found by herself, and told
  const relevant = (sensation: string) => (felt.has(sensation) || now.has(sensation) ? 2.2 : 0.5);
  for (const rule of beliefs(mind)) out.push({ line: `${rule}.`, score: relevant(SENSATIONS.find((x) => rule.startsWith(x)) ?? '') + 0.3 });
  for (const f of facts.all) {
    if (f.about.startsWith('all ')) out.push({ line: `you said: ${f.about.slice(4)} things ${f.text.replace(/^hurts\b/, 'hurt').replace(/^is\b/, 'are')}.`, score: relevant(f.about.slice(4)) });
  }

  // ---- what she lived through
  // (what just happened is in [event])
  const notable = mind.episodes.all.filter((e) => Date.now() - e.at > RECENT && Math.abs(e.effect) > 0.2).slice(-30);
  notable.forEach((e, i) => {
    const k = mind.kinds.get(e.kind);
    const hit = (k?.word && mentions(now, k.word)) || s.topics.includes(e.kind);
    const last = !notable.slice(i + 1).some((x) => x.kind === e.kind && x.deed === e.deed);
    if (last) out.push({ line: `${when(e.at)}, ${episodeLine(mind, e)}`, score: (hit ? 2.5 : 0.4) + 0.5 * Math.abs(e.effect) + (i / notable.length) * 0.5 });
  });

  const lines: string[] = [];
  let used = 0;
  for (const c of out.sort((a, b) => b.score - a.score)) {
    if (c.score < WORTH) break;
    const n = tokens(c.line);
    if (used + n > budget || lines.includes(c.line)) continue;
    lines.push(c.line);
    used += n;
  }
  return lines;
}
