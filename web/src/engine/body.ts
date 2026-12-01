import { SENSATIONS, type Contact } from './things';

/** What she is busy with, as far as her body cares. */
export type Activity = 'rest' | 'sleep' | 'walk' | 'stand';

export const BODY_KEYS = ['pain', 'fear', 'happy', 'curious', 'tired', 'hungry', 'wet', 'cold', 'sticky'] as const;
export type BodyKey = (typeof BODY_KEYS)[number];
export type BodyState = Record<BodyKey, number>;

const BIRTH: BodyState = { pain: 0, fear: 0, happy: 0.4, curious: 0.5, tired: 0.1, hungry: 0.3, wet: 0, cold: 0, sticky: 0 };

/** Where something settles by itself, and the seconds it needs to get half way there. */
const SETTLE: Partial<Record<BodyKey, { rest: number; half: number }>> = {
  pain: { rest: 0, half: 12 },
  fear: { rest: 0, half: 20 },
  happy: { rest: 0.4, half: 90 },
  wet: { rest: 0, half: 10 },
  cold: { rest: 0, half: 8 },
  sticky: { rest: 0, half: 10 },
};

/** Change per second. */
const TIRED: Record<Activity, number> = { walk: 1 / 700, stand: 1 / 1200, rest: -1 / 300, sleep: -1 / 120 };
const TIRED_NIGHT = 1 / 140;
/** Nobody is fully awake in the dark: sleep does not take her tiredness below this at night. */
const NIGHT_FLOOR = 0.35;
const DROWSY = 1 / 400;
/** Nobody can fall asleep wide awake, or stay awake beyond exhaustion. */
const SLEEPY = 0.15;
const EXHAUSTED = 0.97;
const HUNGRY = 1 / 420;
const BOREDOM = 1 / 320;
/** What one mouthful does. */
const MEAL = 0.35;
/** Eating on a full stomach hurts a little. */
const FULL = 0.08;
const STOMACH_ACHE = 0.3;

/** The needs she is born with, and how strong each is. They only go away if she does something about them. */
const NEEDS = { hungry: 1.4, tired: 1.2, curious: 1 };
/** What feels bad while it lasts (per second); it fades by itself. */
const SUFFERING: Partial<Record<BodyKey, number>> = { pain: 0.05, fear: 0.015, cold: 0.01 };
/** How bad the moment of pain is, and how much suffering follows it. */
const HURT = 1;
const AFTER_PAIN = 0.85;
/** How much of her curiosity something entirely new satisfies. */
const NEWS = 0.35;
/** A question that stays open nags. */
const NAG = 0.12;

/** Her body: needs and traces of what she touched, all 0..1. Physiology only; no decisions. */
export class Body {
  readonly state: BodyState = { ...BIRTH };

  add(key: BodyKey, d: number): void {
    this.state[key] = Math.min(1, Math.max(0, this.state[key] + d));
  }

  /** How far from well she is. Getting closer to well is what feels rewarding. */
  get need(): number {
    const s = this.state;
    return NEEDS.hungry * s.hungry ** 2 + NEEDS.tired * s.tired ** 2 + NEEDS.curious * s.curious ** 2;
  }

  /** How much better she would be off with `food` (0..1) in her stomach right now. */
  reliefFrom(food: number): number {
    const { hungry } = this.state;
    const after = Math.max(0, hungry - MEAL * food);
    const ache = hungry < FULL ? this.harmOf(STOMACH_ACHE * food) : 0;
    return NEEDS.hungry * (hungry ** 2 - after ** 2) - ache;
  }

  /** How much better she would feel having found out something this new (0..1). */
  reliefFromNews(news: number): number {
    const c = this.state.curious;
    return NEEDS.curious * (c ** 2 - Math.max(0, c - NEWS * news) ** 2);
  }

  /** How bad this much pain is, all in all. */
  harmOf(pain: number): number {
    return pain * (HURT + AFTER_PAIN);
  }

  /** How bad the moment itself is. */
  hurtOf(pain: number): number {
    return pain * HURT;
  }

  /** What she suffers right now, per second. */
  get suffering(): number {
    let n = 0;
    for (const k of BODY_KEYS) n += (SUFFERING[k] ?? 0) * this.state[k];
    return n;
  }

  /** She found out something this new (0..1). */
  learned(news: number): void {
    this.add('curious', -NEWS * news);
  }

  /** Nobody answered her. */
  unanswered(): void {
    this.add('curious', NAG);
  }

  get canSleep(): boolean {
    return this.state.tired > SLEEPY;
  }

  get exhausted(): boolean {
    return this.state.tired > EXHAUSTED;
  }

  /** How fast she can walk compared to normal. */
  get pace(): number {
    const s = this.state;
    const drag = Math.max(0, s.tired - 0.5) * 0.6 + s.sticky * 0.45 + s.pain * 0.25;
    return Math.max(0.45, 1 + s.fear * 0.3 + Math.max(0, s.happy - 0.5) * 0.25 - drag);
  }

  /** What touching or tasting something does to her. Returns how much it hurt. */
  contact(c: Contact): number {
    const felt = (name: string) => c.sensations[SENSATIONS.indexOf(name)] ?? 0;
    let pain = c.pain;
    this.add('wet', felt('wet'));
    this.add('cold', felt('cold'));
    this.add('sticky', felt('sticky'));
    if (c.food) {
      if (this.state.hungry < FULL) pain += STOMACH_ACHE * c.food;
      this.add('hungry', -MEAL * c.food);
    }
    this.add('pain', pain);
    this.add('fear', pain * 0.5);
    return pain;
  }

  update(dt: number, activity: Activity, night: boolean): void {
    const s = this.state;
    for (const k of BODY_KEYS) {
      const to = SETTLE[k];
      if (to) s[k] = to.rest + (s[k] - to.rest) * 2 ** (-dt / to.half);
    }
    const asleep = activity === 'sleep';
    let tired = night && !asleep ? TIRED_NIGHT : TIRED[activity];
    if (night && asleep && s.tired < NIGHT_FLOOR) tired = DROWSY;
    this.add('tired', dt * tired);
    this.add('hungry', dt * HUNGRY * (activity === 'sleep' ? 0.4 : 1));
    this.add('curious', dt * BOREDOM * (activity === 'sleep' ? 0.2 : 1));
  }

  load(saved: Partial<Record<string, unknown>>): void {
    for (const k of BODY_KEYS) {
      const v = saved[k];
      if (typeof v === 'number' && Number.isFinite(v)) this.state[k] = Math.min(1, Math.max(0, v));
    }
  }

  reset(): void {
    Object.assign(this.state, BIRTH);
  }
}
