import { FEELING, isEmotion } from '../character/emotions';
import { load, save } from '../engine/storage';
import { SENSATIONS, type Thing } from '../engine/things';
import { worldState } from '../engine/worldState';
import type { Mind } from '../mind/mind';
import { FOOD, PAIN } from '../mind/percept';
import { Conversation, type Line } from './conversation';
import { Facts, type Fact } from './facts';
import { describe, Happenings, type Happening } from './happenings';
import { parse, type Claim, type Naming, type Referent } from './parse';

/** Where and what she is paying attention to when you speak. */
export interface Attention {
  inSight: Thing[];
  focus: Thing | null;
}

export interface MemoryData {
  facts: Fact[];
  conversation: Line[];
  lastVisit: number;
}

const KEY = 'memory';
/** For how long (seconds) something is what you mean by "this". */
const ASKED = 25;
const ASKED_IN_WORDS = 90;
const SHOWN = 90;
const TALKED = 60;
/** You were away. */
const AWAY = 10 * 60 * 1000;

/**
 * What she was told and what was said, next to what she lived through (the
 * mind's kinds and episodes). Listens to you, works out what you mean by
 * "this", and passes on what it says about the world to her foresight.
 */
export class Memory {
  readonly facts = new Facts();
  readonly conversation = new Conversation();
  readonly happenings = new Happenings();
  private lastVisit = 0;
  /** What you were just talking about. */
  private topic: { kind: string; at: number } | null = null;
  private saving = 0;
  /** Set while a backup is being put back: nothing may be written over it. */
  frozen = false;

  /** What she asked about in her own words (a line of hers that was a question), and when. */
  private askedInWords: { kind: string; at: number } | null = null;

  private constructor(private mind: Mind) {
    const found = (e: Record<string, unknown>) => this.foundOut(e.thing as string, e.outcome as Array<number | null>);
    worldState.on('touched', found);
    worldState.on('ate', found);
    this.happenings.listen((h) => this.logEvent(h));
  }

  /** What happens goes into the conversation, in order, as she saw it then. */
  private logEvent(h: Happening): void {
    if (h.what === 'learned') return; // the word itself is in what you said
    const text = describe(this.mind, h);
    const all = this.conversation.all;
    const last = all[all.length - 1];
    if (last?.who === 'event' && last.text === text && h.at - last.at < 20000) return;
    const k = h.kind ? this.mind.kinds.get(h.kind) : undefined;
    if ((h.what === 'hurt' || h.what === 'overate') && last?.who === 'event' && k && h.at - last.at < 1500 && /^i (touched|ate) /.test(last.text) && last.text.endsWith(describe(this.mind, { ...h, what: 'touched' }).slice(10))) {
      this.conversation.dropLast(); // "cactus hurt me" says it all
      const before = this.conversation.all[this.conversation.all.length - 1];
      if (before?.who === 'event' && before.text === text && h.at - before.at < 20000) {
        this.save();
        return; // the same again: once is enough
      }
    }
    this.conversation.add('event', text);
    this.save();
  }

  static async wake(mind: Mind): Promise<Memory> {
    const m = new Memory(mind);
    const saved = await load<MemoryData>(KEY);
    if (saved) {
      m.facts.load(saved.facts);
      m.conversation.load(saved.conversation);
      m.lastVisit = saved.lastVisit;
    }
    if (m.lastVisit && Date.now() - m.lastVisit > AWAY) m.happenings.add('back');
    return m;
  }

  // ------------------------------------------------------------ listening

  /** You put something into the world. */
  shown(thing: Thing): void {
    this.happenings.add('shown', thing.kind);
  }

  /** Kinds that are the topic right now, most pressing first. */
  topics(a: Attention): string[] {
    const now = Date.now();
    // the newest of what she asked about, what was talked about and what you showed comes first
    const asked = this.askedAbout();
    const shown = this.happenings.latest('shown', SHOWN);
    const timed: Array<{ kind?: string; at: number }> = [
      { kind: asked, at: asked && this.askedInWords?.kind === asked ? this.askedInWords.at : (this.happenings.latest('asked', ASKED)?.at ?? 0) },
      this.topic && now - this.topic.at < TALKED * 1000 ? this.topic : { at: 0 },
      { kind: shown?.kind, at: shown?.at ?? 0 },
    ];
    const list = [...timed.sort((x, y) => y.at - x.at).map((t) => t.kind), a.focus?.kind];
    return [...new Set(list.filter((k): k is string => !!k && !!this.mind.kinds.get(k)))];
  }

  /** You said something: keep it, and learn from it what can be learned. */
  listen(text: string, a: Attention): void {
    const asked = this.askedAbout();
    this.conversation.add('you', text);
    for (const s of parse(text, { words: this.mind.kinds.words, asked: !!asked })) {
      if (s.type === 'name') this.name(s, a, asked);
      else this.claim(s, a);
    }
    // her question is answered by your next line, not by one much later ("bye" is no name)
    this.askedInWords = null;
    this.save();
  }

  /** What she has just asked about, by her body (turning to you) or in words; if nothing has a word for it yet. */
  askedAbout(): string | undefined {
    const byBody = this.happenings.last('asked', ASKED);
    const inWords = this.askedInWords && Date.now() - this.askedInWords.at < ASKED_IN_WORDS * 1000 ? this.askedInWords.kind : undefined;
    const kind = inWords ?? byBody;
    return kind && !this.mind.kinds.get(kind)?.word ? kind : byBody;
  }

  /**
   * She said something. If she asked what a thing without a word is, your next line may be just its name.
   * Only a question about what it is: after "Why?" or "Are you tired?" a bare word is no name.
   */
  said(text: string, emotion: string, a?: Attention): void {
    this.conversation.add('her', text, emotion);
    this.askedInWords = null;
    if (a && text.trim().endsWith('?') && /what(?:'s|s)?|called|name/i.test(text)) {
      const unnamed = (k: string) => !this.mind.kinds.get(k)?.word;
      const kind = this.topics(a).find(unnamed) ?? this.onlyOne(a);
      if (kind) this.askedInWords = { kind, at: Date.now() };
    }
    if (a) this.feel(text, emotion, a);
    this.save();
  }

  /**
   * What she feels while she talks about something she has touched or tasted
   * becomes what she thinks of it, a little more with every line (the mind keeps
   * it only for things she knows by name and has been in contact with).
   */
  private feel(text: string, emotion: string, a: Attention): void {
    const feeling = isEmotion(emotion) ? FEELING[emotion] : undefined;
    if (feeling === undefined) return;
    const kind = this.about(text, a);
    if (!kind) return;
    const old = this.mind.kinds.get(kind)?.opinion;
    this.mind.formOpinion(kind, old === null || old === undefined ? feeling * 0.7 : old * 0.6 + feeling * 0.4);
  }

  /** The thing a line of hers is about: named in it, or just felt, or the topic. */
  private about(text: string, a: Attention): string | undefined {
    const said = ` ${text.toLowerCase().replace(/[^a-z\s]/g, ' ')} `;
    const near = [...new Set([...this.topics(a), ...a.inSight.map((t) => t.kind)])];
    const named = near.find((k) => {
      const word = this.mind.kinds.get(k)?.word;
      return !!word && said.includes(` ${word.toLowerCase()} `);
    });
    if (named) return named;
    for (const what of ['hurt', 'ate', 'touched'] as const) {
      const felt = this.happenings.last(what, 25);
      if (felt) return felt;
    }
    return this.topics(a)[0];
  }

  private name(s: Naming, a: Attention, asked: string | undefined): void {
    if (s.of.kind === 'you' || s.of.kind === 'her') {
      this.facts.setName(s.of.kind, s.names[0]);
      return;
    }
    for (const name of s.names) {
      // something in sight that you drew under this name: that is what you mean
      const drawn = a.inSight.filter((t) => t.name.toLowerCase() === name && this.mind.kinds.get(t.kind) && !this.mind.kinds.get(t.kind)!.word);
      const kind = drawn.find((t) => t.kind === asked)?.kind ?? drawn[0]?.kind ?? (s.names.length === 1 ? this.resolve(s.of, a) : undefined);
      const k = kind ? this.mind.kinds.get(kind) : undefined;
      if (!kind || !k) continue;
      this.topic = { kind, at: Date.now() };
      // "a fruit" about something that has a name already says what sort of thing it is
      if (k.word && k.word !== name && !s.explicit) this.facts.add(`kind ${kind}`, `is a ${name}`, null, 1);
      else if (k.word !== name) this.mind.learnWord(kind, name);
    }
  }

  private claim(s: Claim, a: Attention): void {
    const { about, text, part, amount } = s;
    if (about.kind === 'you' || about.kind === 'her') {
      this.facts.add(about.kind, text, null, 1);
      return;
    }
    if (about.kind === 'all') {
      this.facts.add(`all ${about.sensation}`, text, part, amount);
      if (part) this.mind.hear({ sensation: about.sensation }, part, amount);
      return;
    }
    const kind = this.resolve(about, a);
    if (kind) this.topic = { kind, at: Date.now() };
    else if (about.kind !== 'word') return; // no idea what you mean
    const key = kind ? `kind ${kind}` : `word ${(about as { word: string }).word}`;
    const fact = this.facts.add(key, text, part, amount);
    if (!kind || !part) return;
    // she may know better already
    const k = this.mind.kinds.get(kind)!;
    this.facts.check([key], (p) => this.known(p, k.mouth) ?? this.known(p, k.touch));
    if (fact.status === 'told') this.mind.hear({ kind }, part, amount);
  }

  /** Which kind of thing you mean. */
  private resolve(r: Referent, a: Attention): string | undefined {
    if (r.kind === 'this') return this.topics(a)[0] ?? this.onlyOne(a);
    if (r.kind !== 'word') return undefined;
    const keys = this.mind.kinds.entries.filter(([, k]) => k.word === r.word).map(([key]) => key);
    return keys.find((key) => a.inSight.some((t) => t.kind === key)) ?? keys[0];
  }

  /** The single kind in sight that she has no word for. */
  private onlyOne(a: Attention): string | undefined {
    const unnamed = new Set(a.inSight.filter((t) => !this.mind.kinds.get(t.kind)?.word).map((t) => t.kind));
    return unnamed.size === 1 ? [...unnamed][0] : undefined;
  }

  // ------------------------------------------------------------ finding out

  private known(part: string, outcome: Array<number | null> | null): number | undefined {
    const i = part === 'pain' ? PAIN : part === 'food' ? FOOD : SENSATIONS.indexOf(part);
    return outcome?.[i] ?? undefined;
  }

  /** She touched or tasted it herself: does what you said hold? */
  private foundOut(kind: string, outcome: Array<number | null>): void {
    const word = this.mind.kinds.get(kind)?.word;
    const changed = this.facts.check([`kind ${kind}`, ...(word ? [`word ${word}`] : [])], (p) => this.known(p, outcome));
    if (changed.length) this.save();
  }

  // ------------------------------------------------------------ keeping

  get data(): MemoryData {
    return { facts: [...this.facts.all], conversation: [...this.conversation.all], lastVisit: Date.now() };
  }

  /** Soon (several changes become one write). */
  save(): void {
    window.clearTimeout(this.saving);
    this.saving = window.setTimeout(() => this.saveNow(), 400);
  }

  saveNow(): void {
    window.clearTimeout(this.saving);
    if (!this.frozen) void save(KEY, this.data);
  }

  /** Forget everything that was ever said. */
  reset(): void {
    this.facts.clear();
    this.conversation.clear();
    this.happenings.clear();
    this.topic = null;
    this.askedInWords = null;
    this.saveNow();
  }

  static async restore(data: MemoryData): Promise<void> {
    await save(KEY, data);
  }
}
