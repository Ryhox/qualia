import { Body, type Activity } from '../engine/body';
import { load, save } from '../engine/storage';
import { contactWith, SENSATIONS, type Sense, type Thing } from '../engine/things';
import { worldState } from '../engine/worldState';
import { Episodes, sensedIn, type Episode } from './episodes';
import { Foresight, type ForesightData } from './foresight';
import { foodOf, Kinds, painOf, type KindMemory } from './kinds';
import { encode, FOOD, outcomeOf, PAIN, perceive, recall, type Percept } from './percept';
import { Will, type Choice, type Deed, type WillData } from './will';

/** Something she could do right now. */
export interface Option {
  deed: Deed;
  thing?: Thing;
  /** Metres to walk. */
  distance: number;
}

/** What she expects of a thing. */
export interface Appraisal {
  /** How good it would be, all in all, for her as she is right now. */
  value: number;
  pain: number;
  food: number;
  /** How little she knows about it, 0..1. */
  novelty: number;
}

/** What something that just happened did to her. */
export interface Felt {
  /** How good or bad it was for her body, -1..1. */
  effect: number;
  pain: number;
  surprise: number;
}

interface Expectation {
  pain: number;
  /** How unsure she is about the pain. */
  doubt: number;
  food: number;
  novelty: number;
}

export interface MindData {
  version: number;
  seed: number;
  body: Record<string, number>;
  foresight: ForesightData;
  will: WillData;
  kinds: Array<[string, KindMemory]>;
  episodes: Episode[];
}

const KEY = 'her';
const VERSION = 4;
const SAVE_EVERY = 20;
/** Close enough for her near senses (metres). */
const NEAR = 1.3;
/** How far fear reaches. */
const FEAR_RANGE = 4.5;
/** Benefit of the doubt: how much of what she is unsure about she hopes for the best. */
const HOPE = 0.8;
/** Rehearsals after something happened, and how many of them per frame. */
const THINK = 140;
const PER_FRAME = 2;
/** Seconds between going over her decisions: awake, and dreaming. */
const PONDER = 0.12;
const DREAM = 0.03;

/** How much news it is to hear what something is called. */
const NAME_NEWS = 0.6;

/** Version 3 knew only whether something had a name, and every sort of tree was a kind of its own. */
function upgrade(s: MindData): void {
  s.kinds = s.kinds.filter(([key]) => !key.startsWith('nature '));
  for (const [, k] of s.kinds) k.word = (k as unknown as { named?: boolean }).named ? k.name : null;
  s.version = VERSION;
}

const clamp = (v: number) => Math.min(1, Math.max(-1, v));

/**
 * Her mind. The world tells it what she perceives and what contact does to her
 * body; everything else is learned: foresight (what will come of it) and will
 * (what to do). Kinds and episodes are what she can remember and, later, talk
 * about. She has no opinions of her own accord: forming those takes the
 * language model (see `formOpinion`).
 */
export class Mind {
  readonly body = new Body();
  readonly kinds = new Kinds();
  readonly episodes = new Episodes();
  foresight!: Foresight;
  will!: Will;
  /** Set while a backup is being put back: nothing may be written over it. */
  frozen = false;
  private seed = 0;
  private toLearn = 0;
  private ponder = 0;
  private saveIn = SAVE_EVERY;
  // how it has been going since the last decision
  private seconds = 0;
  private reward = 0;
  private needBefore = 0;
  private cache = new Map<string, Expectation>();
  private cacheVersion = -1;

  /** A newborn (see `wake` for the one who lives here). */
  constructor(seed = Math.floor(Math.random() * 2 ** 31)) {
    this.born(seed);
  }

  /** As she was when you last left, or newborn. */
  static async wake(): Promise<Mind> {
    const s = await load<MindData>(KEY);
    if (s?.version === 3) upgrade(s);
    if (!s || !Mind.readable(s)) return new Mind();
    const mind = new Mind(s.seed);
    mind.body.load(s.body);
    mind.foresight.load(s.foresight);
    mind.will.load(s.will);
    mind.kinds.load(s.kinds);
    mind.episodes.load(s.episodes);
    mind.needBefore = mind.body.need;
    return mind;
  }

  /** Is this a mind this version can load? */
  static readable(s: Partial<MindData> | null | undefined): boolean {
    return s?.version === VERSION && Array.isArray(s.kinds) && Array.isArray(s.episodes) && !!s.foresight?.nets && !!s.will?.net;
  }

  static async restore(data: MindData): Promise<void> {
    await save(KEY, data);
  }

  /** Back to the first day, as somebody else. */
  reset(): void {
    this.body.reset();
    this.kinds.clear();
    this.episodes.load([]);
    this.born(Math.floor(Math.random() * 2 ** 31));
    this.save();
  }

  // ------------------------------------------------------------ expecting

  /** What she perceives and remembers of a thing. */
  percept(thing: Thing, sense: Sense): Percept {
    return recall(perceive(thing.look, thing.attributes, sense), this.kinds.sensations(this.kinds.get(thing.kind)));
  }

  appraise(thing: Thing, mouth: boolean, sense: Sense): Appraisal {
    const e = this.expect(thing, mouth, sense);
    const food = thing.bites > 0 ? e.food : 0;
    const value = this.body.reliefFrom(food) + this.body.reliefFromNews(e.novelty) - this.body.harmOf(Math.max(0, e.pain - HOPE * e.doubt));
    return { value, pain: e.pain, food, novelty: e.novelty };
  }

  /** How far she would rather stay away from it (metres). */
  respectFor(thing: Thing): number {
    return Math.max(0, this.dread(thing, 'eyes') - 0.15) * 1.2;
  }

  // ------------------------------------------------------------ deciding

  decide(options: Option[], night: boolean): Option {
    const choices = options.map((o): Choice => {
      const { deed, thing, distance } = o;
      const sense: Sense = distance < NEAR ? 'near' : 'eyes';
      const a = thing ? this.appraise(thing, deed === 'eat', sense) : { value: 0, novelty: 0, pain: 0, food: 0 };
      if (deed === 'backOff' || deed === 'ask') return { deed, foreseen: 0, novelty: a.novelty, pain: a.pain, food: 0, distance };
      return { deed, foreseen: a.value, novelty: a.novelty, pain: a.pain, food: a.food, distance };
    });
    const need = this.body.need;
    const reward = this.reward + this.needBefore - need;
    const pick = this.will.decide(choices, this.body.state, night, need, reward, this.seconds);
    this.needBefore = need;
    this.reward = 0;
    this.seconds = 0;
    this.will.last.forEach((l, i) => (l.name = options[i].thing?.name));
    return options[pick];
  }

  // ------------------------------------------------------------ living

  /** She sees something stand there that was not there before. */
  notice(thing: Thing): void {
    const unknown = !this.kinds.get(thing.kind);
    this.kinds.meet(thing.kind, thing.name, thing.look);
    const { novelty, pain } = this.appraise(thing, false, 'eyes');
    if (unknown) this.body.add('curious', novelty * 0.5);
    worldState.emit('seen', { id: thing.id, name: thing.name, unknown, novelty, pain });
  }

  /** Her hand is on it, or it is in her mouth. */
  contact(thing: Thing, sense: 'touch' | 'mouth'): Felt {
    const mouth = sense === 'mouth';
    const kind = this.kinds.meet(thing.kind, thing.name, thing.look);
    const expected = this.appraise(thing, mouth, 'near');
    const seen = perceive(thing.look, thing.attributes, 'eyes');
    const near = this.percept(thing, 'near');

    const c = contactWith(thing, sense);
    const outcome = outcomeOf(c);
    const surprise = this.surprise(kind, near, mouth, outcome);

    const relief = this.body.reliefFrom(c.food ?? 0);
    const pain = this.body.contact(c);
    const harm = this.body.harmOf(pain);
    this.body.learned(surprise);
    this.reward -= this.body.hurtOf(pain); // the rest she feels through her needs

    const effect = clamp(relief - harm);
    const key = `${thing.kind} ${sense}`;
    this.foresight.remember(`${key} seen`, encode(seen), mouth, outcome);
    this.foresight.remember(key, encode(near), mouth, outcome);
    this.kinds.contact(kind, mouth, outcome);
    this.toLearn = Math.min(THINK * 2, this.toLearn + THINK);
    this.mood(effect, expected.value);
    this.note(mouth ? 'ate' : 'touched', thing.kind, thing.name, outcome, effect, surprise);

    const event = { id: thing.id, thing: thing.kind, name: thing.name, sensed: sensedIn(outcome), outcome, pain, surprise };
    worldState.emit(mouth ? 'ate' : 'touched', event);
    if (pain > 0) worldState.emit('hurt', { ...event, belly: c.pain <= 0 });
    return { effect, pain, surprise };
  }

  /** You put something on her: it happened, no more. */
  wear(name: string): void {
    this.note('wore', `worn ${name}`, name, [], 0, 0);
    worldState.emit('dressed', { name });
  }

  /** She hears what something is called. */
  learnWord(kind: string, word: string): void {
    const k = this.kinds.get(kind);
    if (!k) return;
    k.word = word;
    this.body.learned(NAME_NEWS);
    worldState.emit('named', { thing: kind, word });
  }

  /**
   * She has made up her mind about a kind of thing (-1..1). The only way an
   * opinion comes about: the language model says so, about something she knows
   * by name and has been in contact with. Nothing else in the code calls this.
   */
  formOpinion(kind: string, value: number): void {
    const k = this.kinds.get(kind);
    if (!k?.word || k.touched + k.eaten === 0) return;
    k.opinion = clamp(value);
    worldState.emit('opinion', { name: k.word, value: k.opinion, ate: k.eaten > 0 });
  }

  /**
   * She hears that one kind of thing, or everything with a sensation, comes with
   * something ("pain", "food" or a sensation). Counts far less than living
   * through it. For the language side: the fact parser calls this.
   */
  hear(about: { kind?: string; sensation?: string }, part: string, amount: number): void {
    const k = part === 'pain' ? PAIN : part === 'food' ? FOOD : SENSATIONS.indexOf(part);
    if (k < 0) return;
    const looks = about.kind ? [this.kinds.get(about.kind)?.look] : this.kinds.all.map((m) => m.look);
    const i = about.sensation ? SENSATIONS.indexOf(about.sensation) : -1;
    const outcome = Array.from({ length: FOOD + 1 }, (_, n) => (n === k ? amount : null));
    for (const look of looks.slice(-8)) {
      if (!look) continue;
      const p: Percept = { look, sensations: SENSATIONS.map((_, n) => (n === i ? 1 : null)) };
      this.foresight.remember(`heard ${about.kind ?? ''} ${about.sensation ?? ''} ${part}`, encode(p), k === FOOD, outcome, 0.3);
    }
    this.toLearn = Math.min(THINK * 2, this.toLearn + THINK);
  }

  /** What is around her right now: what she expects to hurt frightens her, the closer the more. */
  sense(around: Array<{ thing: Thing; distance: number }>): void {
    let fear = 0;
    for (const { thing, distance } of around) {
      if (distance > FEAR_RANGE) continue;
      const dread = this.dread(thing, distance < NEAR ? 'near' : 'eyes');
      fear = Math.max(fear, dread * (1 - distance / FEAR_RANGE));
    }
    const { fear: now } = this.body.state;
    if (fear > now) this.body.add('fear', (fear - now) * 0.4);
  }

  update(dt: number, activity: Activity, night: boolean): void {
    this.body.update(dt, activity, night);
    this.seconds += dt;
    this.reward -= this.body.suffering * dt;
    for (let i = 0; i < PER_FRAME && this.toLearn > 0; i++, this.toLearn--) {
      this.foresight.rehearse();
    }
    const asleep = activity === 'sleep';
    const every = asleep ? DREAM : PONDER;
    this.ponder += dt;
    for (let i = 0; i < PER_FRAME && this.ponder >= every; i++, this.ponder -= every) {
      this.will.rehearse();
      // asleep, she also goes over old memories
      if (asleep && i === 0) this.foresight.rehearse();
    }
    this.ponder = Math.min(this.ponder, every);
    this.saveIn -= dt;
    if (this.saveIn <= 0) this.save();
  }

  save(): void {
    this.saveIn = SAVE_EVERY;
    if (!this.frozen) void save(KEY, this.data);
  }

  get data(): MindData {
    return {
      version: VERSION,
      seed: this.seed,
      body: { ...this.body.state },
      foresight: this.foresight.save(),
      will: this.will.save(),
      kinds: this.kinds.save(),
      episodes: [...this.episodes.all],
    };
  }

  private born(seed: number): void {
    this.seed = seed;
    this.foresight = new Foresight(seed);
    this.will = new Will(seed);
    this.cache.clear();
    this.toLearn = 0;
    this.seconds = 0;
    this.reward = 0;
    this.needBefore = this.body.need;
  }

  /** Pain she is sure to expect. What she does not know does not frighten her. */
  private dread(thing: Thing, sense: Sense): number {
    const e = this.expect(thing, false, sense);
    return Math.max(0, e.pain - HOPE * e.doubt);
  }

  /** General foresight and, the better she knows this kind, what she remembers of it. */
  private expect(thing: Thing, mouth: boolean, sense: Sense): Expectation {
    const kind = this.kinds.get(thing.kind);
    if (this.cacheVersion !== this.foresight.version) {
      this.cache.clear();
      this.cacheVersion = this.foresight.version;
    }
    const key = `${thing.kind} ${mouth} ${sense} ${kind?.touched ?? 0} ${kind?.eaten ?? 0}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const p = this.percept(thing, sense);
    const { mean, doubt } = this.foresight.predict(encode(p), mouth);
    const n = mouth ? (kind?.eaten ?? 0) : (kind?.touched ?? 0);
    const trust = n / (n + 0.4);
    const own = this.kinds.outcome(kind, mouth);
    const mix = (general: number, remembered: number) => general + (remembered - general) * trust;
    const pain = own ? mix(mean[PAIN], painOf(own)) : mean[PAIN];
    const novelty = Math.min(1, (doubt.reduce((a, b) => a + b, 0) / doubt.length) * 2.2) * (1 - trust);
    const e: Expectation = {
      pain,
      doubt: doubt[PAIN] * (1 - trust),
      food: own ? mix(mean[FOOD], foodOf(own)) : mean[FOOD],
      novelty,
    };
    this.cache.set(key, e);
    return e;
  }

  /** How far what happened was from what she expected, 0..1. */
  private surprise(kind: KindMemory, near: Percept, mouth: boolean, outcome: Array<number | null>): number {
    const forecast = this.foresight.predict(encode(near), mouth).mean;
    const own = this.kinds.outcome(kind, mouth);
    let wrong = 0;
    let known = 0;
    outcome.forEach((v, k) => {
      if (v === null) return;
      wrong += Math.abs(v - (own?.[k] ?? forecast[k]));
      known++;
    });
    return Math.min(1, (wrong / Math.max(1, known)) * 3);
  }

  /** Mood follows how things turn out compared to what she expected. */
  private mood(effect: number, expected: number): void {
    this.body.add('happy', (effect - clamp(expected)) * 0.2 + effect * 0.1);
  }

  private note(
    deed: Episode['deed'],
    kind: string,
    name: string,
    outcome: Array<number | null>,
    effect: number,
    surprise: number,
  ): void {
    const { timeOfDay } = worldState;
    this.episodes.add({ at: Date.now(), timeOfDay, deed, kind, name, outcome, effect, surprise, body: { ...this.body.state } });
  }
}
