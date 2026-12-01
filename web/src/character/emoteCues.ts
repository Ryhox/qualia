import type { Body } from '../engine/body';
import { worldState } from '../engine/worldState';
import type { Behavior } from './behavior';
import { EMOTION_LOOK, isEmotion } from './emotions';
import type { Emotes } from './emotes';

/**
 * Her face, so to speak: makes visible what goes on in her. It reads numbers
 * the body and the mind came up with (how painful, how surprising, how
 * frightening) and shows more of it the stronger it is. Emotions (love, pout,
 * yummy, …) only ever come from herself: the language model picks them.
 */
export class EmoteCues {
  private quiet = 0;
  private next = { sleep: 0, wet: 0, cold: 0, fear: 0 };

  constructor(private emotes: Emotes, private body: Body, private behavior: Behavior) {
    worldState.on('seen', (e) => {
      // one at a time: she cannot wonder about everything at once
      if (!e.unknown || this.quiet > 0) return;
      this.quiet = 3;
      emotes.show('question');
    });
    worldState.on('asks', () => emotes.show('question', 1));
    worldState.on('named', () => emotes.show('surprise'));
    const contact = (e: Record<string, unknown>) => this.contact(e.sensed as string[], e.pain as number, e.surprise as number);
    worldState.on('touched', contact);
    worldState.on('ate', contact);
    worldState.on('emotion', (e) => {
      const look = isEmotion(e.emotion) ? EMOTION_LOOK[e.emotion] : null;
      if (look) emotes.show(look.kind, look.count);
    });
  }

  update(dt: number): void {
    this.quiet -= dt;
    const asleep = this.behavior.asleep;
    const s = this.body.state;
    this.repeat('sleep', dt, asleep, 1.9, () => this.emotes.show('sleep'));
    this.repeat('wet', dt, s.wet > 0.25, 0.5, () => this.emotes.show('drop', 2));
    this.repeat('cold', dt, s.cold > 0.25, 0.8, () => this.emotes.show('snow', 2));
    this.repeat('fear', dt, !asleep && s.fear > 0.3, 1.9 - s.fear, () => this.emotes.show('sweat', 2));
  }

  private contact(sensed: string[], pain: number, surprise: number): void {
    if (pain > 0.15) {
      this.emotes.show('ouch', Math.round(3 + pain * 6));
      if (sensed.includes('hot')) this.emotes.show('steam', 3);
    } else if (surprise > 0.5) this.emotes.show('surprise');
  }

  private repeat(key: keyof EmoteCues['next'], dt: number, on: boolean, every: number, show: () => void): void {
    this.next[key] -= dt;
    if (!on || this.next[key] > 0) return;
    this.next[key] = every;
    show();
  }
}
