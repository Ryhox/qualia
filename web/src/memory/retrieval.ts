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
  /** Lines said before this (ms) are no longer in the prompt's conversation: they can only be remembered. */
  forgottenBefore?: number;
}

interface Candidate {
  line: string;
  score: number;
  /** A line about one kind of thing: only a few of those fit, a small model loses itself in a long list. */
  thing?: boolean;
}

const BUDGET = 260;
/** At most this many old lines come back at once. */
const RECALLED = 4;
const WORTH = 1;
/** Lines about things, at most (more only if named right now). */
const THINGS = 5;
const NAMED = 5;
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
  // her own name is Qualia, in the system lines; another one would only confuse her
  if (her && her !== 'qualia') out.push({ line: `you call me ${her}.`, score: 1.2 });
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

/**
 * Old lines of the conversation that share words with what is said now, or with
 * what is in view: the rarer a word is in everything ever said, the more it
 * counts (no list of words, the conversation itself says what is rare).
 */
function recall(conversation: Conversation, now: Set<string>, extra: Set<string>, before: number): Candidate[] {
  const all = conversation.all.filter((l) => l.who !== 'event');
  // what was said in the last minutes has just dropped out of view, and would mostly echo it (a question
  // again, or a mistake of hers); her own words of the last hour likewise. What you told her is kept as facts.
  const minutes = Date.now() - 15 * 60 * 1000;
  const hour = Date.now() - 60 * 60 * 1000;
  const old = all.filter((l) => l.at < before && l.text.length > 6 && l.at < (l.who === 'you' ? minutes : hour));
  if (!old.length) return [];
  const df = new Map<string, number>();
  const words = all.map((l) => wordsOf(l.text));
  for (const w of words) for (const x of w) df.set(x, (df.get(x) ?? 0) + 1);
  const rare = (x: string) => Math.log((all.length + 1) / ((df.get(x) ?? 0) + 0.5));
  const scored: Candidate[] = [];
  for (const l of old) {
    let score = 0;
    for (const x of wordsOf(l.text)) {
      if (x.length < 3) continue;
      if (now.has(x)) score += rare(x);
      else if (extra.has(x)) score += rare(x) * 0.4;
    }
    if (score < 2.5) continue;
    const text = l.text.toLowerCase().replace(/\s+/g, ' ').trim().split(' ').slice(0, 22).join(' ').replace(/[.!?]*$/, '');
    scored.push({ line: `${when(l.at)} ${l.who === 'you' ? 'you' : 'i'} said: ${text}.`, score: 1 + score / 3 });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, RECALLED);
}

export function retrieve(mind: Mind, facts: Facts, conversation: Conversation, s: Situation, budget = BUDGET): string[] {
  const now = wordsOf(s.text);
  const before = wordsOf(conversation.all.slice(-4).map((l) => l.text).join(' '));
  const sight = new Set(s.inSight.map((t) => t.kind));
  const out: Candidate[] = people(facts, now);
  if (s.forgottenBefore !== undefined) {
    const inView = new Set(s.topics.flatMap((k) => [...wordsOf(mind.kinds.get(k)?.word ?? '')]));
    out.push(...recall(conversation, now, new Set([...before, ...inView]), s.forgottenBefore));
  }

  // ---- things
  const felt = new Set<string>();
  const told = new Set<string>();
  const scoreOf = (key: string, k: KindMemory, about: Fact[], line: string): number => {
    let score = 0;
    // words of what you say that the line has ("like" finds "i like it", "sweet" finds "sweet"), not the name
    for (const w of wordsOf(line)) if (w.length > 3 && w !== k.word && now.has(w)) score += 1.2;
    if (k.word && mentions(now, k.word)) score += 5;
    else if (k.word && mentions(before, k.word)) score += 2.5;
    if (s.topics.includes(key)) score += 4;
    if (sight.has(key)) score += 0.7;
    // what hurt her and what she loves or hates weigh alike: one is not more worth remembering than the other
    if (k.touched + k.eaten > 0) score += 0.3 + Math.max(painOf(k.touch), painOf(k.mouth), 1.2 * Math.abs(k.opinion ?? 0));
    if (about.length) score += 0.5;
    return score + 0.6 * Math.exp(-(Date.now() - k.lastMet) / DAY);
  };
  for (const [key, k] of mind.kinds.entries) {
    const about = facts.about(`kind ${key}`, ...(k.word ? [`word ${k.word}`] : []));
    if (k.word) told.add(k.word);
    if (!k.word && !k.touched && !k.eaten && !s.topics.includes(key)) continue; // nothing to say about it
    const line = [kindLine(k).replace(/\.$/, ''), toldLine(about)].filter(Boolean).join('. ') + '.';
    const score = scoreOf(key, k, about, line);
    out.push({ line, score, thing: true });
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
    // the line about the kind already says what it did to her; when it happened only matters when it is the topic
    if (!hit && k && k.touched + k.eaten > 0) return;
    if (last) out.push({ line: `${when(e.at)}, ${episodeLine(mind, e)}`, score: (hit ? 2.5 : 0.4) + 0.5 * Math.abs(e.effect) + (i / notable.length) * 0.5 });
  });

  const lines: string[] = [];
  let used = 0;
  let things = 0;
  for (const c of out.sort((a, b) => b.score - a.score)) {
    if (c.score < WORTH) break;
    if (c.thing && things >= THINGS && c.score < NAMED) continue;
    if (c.thing) things++;
    const n = tokens(c.line);
    if (used + n > budget || lines.includes(c.line)) continue;
    lines.push(c.line);
    used += n;
  }
  return lines;
}
