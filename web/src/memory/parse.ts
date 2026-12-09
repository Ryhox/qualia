import { SENSATIONS } from '../engine/things';

/**
 * Picks out what can be remembered from a sentence: names ("this is a plonk")
 * and claims ("fire is hot", "it hurts"). It only decides what to store, never
 * what she answers or thinks of it. Everything it does not understand is still
 * kept, as conversation.
 */
export type Referent =
  | { kind: 'this' }
  | { kind: 'you' }
  | { kind: 'her' }
  | { kind: 'word'; word: string }
  | { kind: 'all'; sensation: string };

export interface Naming {
  type: 'name';
  of: Referent;
  names: string[];
  /** "is called": the name itself, not just what sort of thing it is. */
  explicit: boolean;
}

export interface Claim {
  type: 'claim';
  about: Referent;
  /** "is hot", "can fly", "does not hurt" */
  text: string;
  /** What it says about touching or tasting it, if anything. */
  part: string | null;
  amount: 0 | 1;
}

export type Statement = Naming | Claim;

export interface ParseContext {
  /** Words she has for things. */
  words: string[];
  /** She has just asked what something is: a bare word is an answer. */
  asked: boolean;
}

const CONTRACTIONS: Array<[RegExp, string]> = [
  [/\bcan't\b|\bcannot\b/g, 'can not'],
  [/\bwon't\b/g, 'will not'],
  [/\b(is|are|was|were|do|does|did|has|have|would|should|could)n't\b/g, '$1 not'],
  [/\bi'm\b/g, 'i am'],
  [/\b(you|they|we)'re\b/g, '$1 are'],
  [/\b(it|that|this|he|she|there)'s\b/g, '$1 is'],
  // typed without the apostrophe ("its a cactus", "thats hot"): the possessive "its" is rare in chat
  [/\b(it|that|what|there)s\b/g, '$1 is'],
  [/\bim\b/g, 'i am'],
  [/\bdont\b/g, 'do not'],
  [/\bcant\b/g, 'can not'],
  [/\b(i|you|they|we)'ve\b/g, '$1 have'],
];

const FILLER = /^(?:(?:hi|hello|hey|oh|ah|yes|yeah|no|well|so|and|but|ok|okay|now|also|because|then|look|see|listen|remember|actually|careful|watch out|i think|i know|i guess|you know|you see|know),? )+(?:that (?=the |a |an |it |you |i ))?/;
const QUESTION = /^(what|who|whose|where|when|why|how|which|do|does|did|is|are|am|was|were|can|could|will|would|should|shall|may|have|has)\b/;
const NOT_A_NAME = new Set('yes no yeah nope ok okay hello hi hey thanks sorry maybe nothing it this that them me you i good bad fine great nice cool wow please stop come wait'.split(' '));
/** Said instead of an answer. */
const NO_ANSWER = new Set('idea clue lol lmao haha hehe hmm hm um uh idk dunno sure nah nope yep yup ya yeah ok okay k guess secret'.split(' '));
/** Where a name ends and an explanation begins. */
const NAME_END = / (?:that|which|who|for|with|to|from|in|on|at|of|because|like|made|it|you|i|so|but|over|near|next)\b.*$/;
const VERB = /^(is|are|was|were|can|could|has|have|had|will|does|do|did|never|always|only|hurts?|bites?|burns?|stings?|smells?|tastes?|feels?|looks?|sounds?|grows?|makes?|likes?|loves?|needs?|lives?|comes?|goes|eats?|sleeps?|moves?|flies|fly|falls?|gives?|helps?|means?|belongs?|wants?)\b/;

const SYNONYMS: Record<string, string> = {
  spiky: 'sharp', pointy: 'sharp', prickly: 'sharp', burning: 'hot', freezing: 'cold', icy: 'cold', fluffy: 'soft',
  'smells good': 'smells nice', 'smell good': 'smells nice', 'smell nice': 'smells nice',
};

export function singular(word: string): string {
  if (/[^aeiou]ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (/(s|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2);
  return /[^sui]s$/.test(word) ? word.slice(0, -1) : word;
}

function sensationOf(words: string): string | null {
  if (SENSATIONS.includes(words)) return words;
  return SYNONYMS[words] ?? null;
}

const isNegative = (text: string) => /\b(not|never)\b/.test(text);

/** What a claim says about contact. */
function partOf(text: string): { part: string | null; amount: 0 | 1 } {
  const amount = isNegative(text) ? 0 : 1;
  const plain = text.replace(/\b(not|never|always|very|really|so|too|quite|a bit|a little|does|do)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(hurts?|bites?|burns?|stings?)\b|^is (painful|dangerous|harmful)\b|^can (hurt|burn|sting|bite)\b/.test(plain)) return { part: 'pain', amount };
  if (/^is (food|edible)\b|^can be eaten\b/.test(plain)) return { part: 'food', amount };
  return { part: sensationOf(plain) ?? sensationOf(plain.replace(/^(is|feels?|tastes?|smells?) /, '')), amount };
}

function claims(about: Referent, rest: string): Claim[] {
  const text = rest.replace(/^(are|were)\b/, 'is').replace(/^was\b/, 'is').replace(/ (too|as well|though|now)$/, '').trim();
  const list = /^(is(?: not)?|feels?|tastes?) (.+)$/.exec(text);
  const each = list && !/^(a|an|the) /.test(list[2]) ? list[2].split(/ and |, /).map((x) => `${list[1]} ${x}`) : [text];
  return each.map((t) => ({ type: 'claim', about, text: t, ...partOf(t) }));
}

/** "a soft red plonk that rolls": the name, and the sensations said with it. */
function nounPhrase(np: string): { name: string; also: string[] } | null {
  let words = np.replace(NAME_END, '').replace(/^(a|an|the|my|your|our|some) /, '').split(' ');
  const also: string[] = [];
  while (words.length > 1) {
    if (/^(very|really|so)$/.test(words[0])) words = words.slice(1);
    const s = sensationOf(words[0]);
    if (!s) break;
    also.push(s);
    words = words.slice(1);
  }
  const name = words.join(' ');
  if (!name || words.length > 3 || NOT_A_NAME.has(words[0])) return null;
  return { name, also };
}

function naming(of: Referent, np: string, explicit: boolean, plural: boolean): Statement[] {
  const names: string[] = [];
  const out: Statement[] = [];
  for (const part of np.split(/ and (?=a |an |the )|, (?=a |an |the )/)) {
    const n = nounPhrase(part.trim());
    if (!n) continue;
    names.push(plural ? singular(n.name) : n.name);
    for (const s of n.also) out.push({ type: 'claim', about: of, text: s.startsWith('smells') ? s : `is ${s}`, part: s, amount: 1 });
  }
  return names.length ? [{ type: 'name', of, names, explicit }, ...out] : [];
}

function parseClause(c: string, ctx: ParseContext): Statement[] {
  let m: RegExpExecArray | null;
  // ---- names of you and her
  if ((m = /^(?:my name is|i am called|(?:you can )?call me) ([a-z][a-z' -]{0,24})$/.exec(c))) return [{ type: 'name', of: { kind: 'you' }, names: [m[1]], explicit: true }];
  if ((m = /^(?:your name is|you are called|i (?:will |want to |am going to )?(?:call|name) you) ([a-z][a-z' -]{0,24})$/.exec(c))) return [{ type: 'name', of: { kind: 'her' }, names: [m[1]], explicit: true }];
  // ---- names of things
  if ((m = /^(?:this|that|it|these|those|they) (?:is|are) (?:called|named) (.+)$/.exec(c))) return naming({ kind: 'this' }, m[1], true, /^(these|those|they)/.test(c));
  if ((m = /^(?:we |i |people |you )?(?:can )?call (?:it|this|that|these|them) (.+)$/.exec(c))) return naming({ kind: 'this' }, m[1], true, false);
  if ((m = /^(?:its name|the name(?: of (?:this|it|that))?) is (.+)$/.exec(c))) return naming({ kind: 'this' }, m[1], true, false);
  if ((m = /^(?:this|that|it) is ((?:a|an|the|my|your|our) .+)$/.exec(c))) return naming({ kind: 'this' }, m[1], false, false);
  if ((m = /^(?:these|those) are ([a-z ]*[a-z]s)$/.exec(c)) && !sensationOf(m[1])) return naming({ kind: 'this' }, m[1], false, true);
  if (ctx.asked && (m = /^((?:a |an |the )?[a-z'-]+(?: [a-z'-]+)?)$/.exec(c)) && !VERB.test(m[1]) && !sensationOf(m[1])) return naming({ kind: 'this' }, m[1], true, false);
  // ---- what can be eaten
  if ((m = /^you can (not )?eat (?:the |a |an |this |that )?([a-z' -]+)$/.exec(c))) {
    const about: Referent = /^(it|this|that|them|these|those|things?)$/.test(m[2]) ? { kind: 'this' } : { kind: 'word', word: singular(m[2]) };
    return [{ type: 'claim', about, text: m[1] ? 'can not be eaten' : 'can be eaten', part: 'food', amount: m[1] ? 0 : 1 }];
  }
  // ---- rules
  if ((m = /^(?:all |every |any )?([a-z]+(?: nice)?) (?:things?|stuff|objects?) (.+)$/.exec(c))) {
    const sensation = sensationOf(m[1]);
    if (sensation && VERB.test(m[2])) return claims({ kind: 'all', sensation }, m[2].replace(/^hurt\b/, 'hurts'));
  }
  // ---- claims about you and her
  if (/^i (do not|did not) (know|care|mind|understand)\b/.test(c)) return [];
  if ((m = /^i ((?:am|like|love|hate|have|live|want|need|can|do|was|will|made|feel)\b.+)$/.exec(c))) return [{ type: 'claim', about: { kind: 'you' }, text: m[1], part: null, amount: 1 }];
  if ((m = /^you ((?:are|look|like|can|have|live|were)\b.+)$/.exec(c))) return [{ type: 'claim', about: { kind: 'her' }, text: m[1], part: null, amount: 1 }];
  // ---- claims about things
  if ((m = /^(?:this|that|it|they|these|those) (.+)$/.exec(c)) && VERB.test(m[1])) return claims({ kind: 'this' }, m[1]);
  const subject = c.replace(/^(the|a|an|my|your|our|this|that|these|those|every|all) /, '');
  for (const w of [...ctx.words].sort((a, b) => b.length - a.length)) {
    for (const form of [w, `${w}s`, `${w}es`, w.replace(/y$/, 'ies')]) {
      if (subject.startsWith(`${form} `) && VERB.test(subject.slice(form.length + 1))) return claims({ kind: 'word', word: w }, subject.slice(form.length + 1));
    }
  }
  if ((m = /^([a-z'-]+(?: [a-z'-]+)?) ((?:is|are|can|has|have|hurts?|bites?|burns?|stings?|smells?|tastes?|feels?|does|never|always)\b.+|hurts?)$/.exec(subject)) && !/^(there|here|he|she|we|everything|nothing|something|someone|i|you)\b/.test(m[1])) {
    return claims({ kind: 'word', word: singular(m[1]) }, m[2]);
  }
  return [];
}

/**
 * She has just asked what something is: short answers name it, even unsure
 * ones or ones put as a question ("grass?", "maybe a plonka", "i think it is a
 * zorble", "you mean the bramble?").
 */
function answer(t: string): Statement[] | null {
  const c = t.replace(/[^a-z0-9' ?-]/g, ' ').replace(/\s+/g, ' ').trim();
  const m =
    /^(?:(?:um+|uh+|hm+|erm|well|oh|ah|so|lol|haha|idk|i dunno)\s+)*(?:(?:do )?you mean |(?:i think |i guess |maybe |probably |prob |perhaps )*(?:(?:(?:it|this|that) is|its|thats) (?:called )?)?(?:maybe |probably |i think |like )?)((?:a |an |the )?[a-z'-]+(?: [a-z'-]+)?)(?: maybe| i think| probably)?(?: \?+|\?+)?$/.exec(c);
  if (!m) return null;
  const name = m[1].replace(/^(a|an|the) /, '');
  const words = name.split(' ');
  // "no idea", "what?", "you tell me": an answer, but no name
  if (words.some((w) => NOT_A_NAME.has(w) || NO_ANSWER.has(w)) || QUESTION.test(name)) return [];
  if (VERB.test(name) || sensationOf(name) || (words.length === 2 && /^(is|it|this|that|you|i)$/.test(words[0]))) return null;
  return naming({ kind: 'this' }, m[1], true, false);
}

export function parse(text: string, ctx: ParseContext): Statement[] {
  let t = ` ${text.toLowerCase().replace(/[’`]/g, "'")} `;
  for (const [from, to] of CONTRACTIONS) t = t.replace(from, to);
  if (ctx.asked) {
    const named = answer(t);
    if (named) return named;
  }
  const out: Statement[] = [];
  for (const s of t.match(/[^.!?;\n]+[.!?;\n]*/g) ?? []) {
    if (s.includes('?')) continue;
    for (const clause of s.split(/[.!;\n]|, (?!a |an |the )| but | and (?=(?:it|this|that|they|these|those|the|you|i|my|your) )/)) {
      const c = clause.replace(/[^a-z0-9' ,-]/g, ' ').replace(/\s+/g, ' ').trim().replace(FILLER, '').trim();
      if (c && !QUESTION.test(c)) out.push(...parseClause(c, ctx));
    }
  }
  return out;
}
