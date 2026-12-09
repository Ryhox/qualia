import type { Activity } from '../engine/body';
import type { Thing } from '../engine/things';
import { worldState } from '../engine/worldState';
import type { Mind, Option } from '../mind/mind';
import type { Animator } from './animator';
import { WALK_GROUND_SPEED, type ActionName, type ClipKey } from './clips';
import type { Movement } from './movement';

export type Pose = 'stand' | 'walk' | 'inspect' | 'touch' | 'eat' | 'ask' | 'sit' | 'sleep' | 'action' | 'demo';

/** The things around her, as far as her body deals with them. */
export interface Surroundings {
  things(): Thing[];
  /** She would rather keep this far away from it (metres). */
  respect(thing: Thing, metres: number): void;
  /** She took a bite. */
  bitten(thing: Thing): void;
  /** Where you are. */
  you(): { x: number; z: number };
}

const GENTLE_SLOPE = 0.22;
/** How long she stays with you after you said something (seconds). */
const TALK_TIME = 9;
/** Distance from a thing's edge she stands at to touch it. */
const ARM = 0.52;
const REACH = ARM + 0.4;
/** When her hand arrives in the touch clip (seconds). */
const CONTACT = 0.45;
/** How many kinds of things she can weigh up at once, and how far she sees. */
const MIND_SPAN = 12;
const SIGHT = 8;
/** Near enough to ask about, and how long she waits for an answer. */
const POINT = 3;
const WAIT = 5;
const SENSE_EVERY = 0.4;
const RESTED = 0.06;
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * Her motor side: offers the mind everything her body could do right now and
 * carries out what the mind picks. It makes no choices of its own; it only
 * knows what is physically possible and how it looks.
 */
export class Behavior {
  pose: Pose = 'stand';
  /** Set while a clip has to end first (sitting down, getting up, …): the pose that follows. */
  private next: Pose | null = null;
  private timer = 2.5;
  private talk = 0;
  private queued: ActionName | null = null;
  /** Where to turn once she is on her feet. */
  private faceTo: { x: number; z: number } | null = null;

  /** What she is dealing with, and what she wants to do with it. */
  private thing: Thing | null = null;
  private intent: 'touch' | 'eat' | null = null;
  /** She has had a close look at it already. */
  private inspected: Thing | null = null;
  private contactMade = false;
  /** Things she could not get to, and for how long she gives up on them. */
  private givenUp = new Map<Thing, number>();
  private seen = new Set<Thing>();
  private senseIn = 0;
  /** The one-off clip being played, and whether she is walking away from something. */
  private action: ActionName | null = null;
  private retreating = false;

  constructor(
    private anim: Animator,
    private move: Movement,
    private scale: number,
    private isNight: () => boolean,
    private mind: Mind,
    private world: Surroundings,
  ) {
    anim.play('idle', { fade: 0 });
  }

  /** Sitting or lying (or on the way there). */
  get grounded(): boolean {
    const p = this.next ?? this.pose;
    return p === 'sit' || p === 'sleep';
  }

  get asleep(): boolean {
    return (this.next ?? this.pose) === 'sleep';
  }

  get talking(): boolean {
    return this.talk > 0;
  }

  /** Seconds she has been waiting for an answer. */
  get asked(): number {
    return WAIT - this.timer;
  }

  /** Things she can see right now. */
  get inSight(): Thing[] {
    return this.world.things().filter((t) => this.gap(t) < SIGHT);
  }

  /** What holds her attention. */
  get focus(): Thing | null {
    return this.thing;
  }

  /** Metres from her to its edge. */
  distanceTo(t: Thing): number {
    return this.gap(t);
  }

  /** What she is doing and what it is about (for the prompt). */
  get doing(): { pose: Pose; thing: Thing | null; action: ActionName | null; away: boolean } {
    const pose = this.next ?? this.pose;
    return { pose, thing: this.thing, action: pose === 'action' ? this.action : null, away: this.retreating };
  }

  private get activity(): Activity {
    if (this.pose === 'sit') return 'rest';
    return this.pose === 'sleep' || this.pose === 'walk' ? this.pose : 'stand';
  }

  /** Someone at (x, z) talks to her: she stops, wakes up, turns round. */
  addressed(x: number, z: number): void {
    this.talk = TALK_TIME;
    this.faceTo = { x, z };
    if (this.next) return; // finish sitting down / getting up first
    if (this.pose === 'walk' || this.pose === 'inspect' || this.pose === 'ask' || this.pose === 'demo') this.enter('stand');
    else if (this.pose === 'stand') this.turnToSpeaker();
    else if (this.pose === 'sleep') this.through('wakeUp', 'stand');
  }

  /** Something new stands in the world: she looks at it, and thinks again about what to do. */
  notice(thing: Thing): void {
    if (this.asleep) return;
    this.see(thing);
    if (this.next || this.talking) return;
    if (this.pose !== 'stand' && this.pose !== 'walk' && this.pose !== 'sit') return; // one after the other
    if (this.pose === 'walk') this.enter('stand');
    this.thing = thing;
    if (this.pose === 'stand') this.move.face(thing.position.x, thing.position.z);
    this.timer = 1.6;
  }

  /** It is gone. */
  forget(thing: Thing): void {
    this.givenUp.delete(thing);
    this.seen.delete(thing);
    if (this.thing !== thing) return;
    this.thing = null;
    if (this.pose === 'walk' || this.pose === 'inspect' || this.pose === 'ask') this.enter('stand');
  }

  /** Debug: play a one-off action as soon as she is on her feet. */
  act(name: ActionName): void {
    this.queued = name;
    if (this.pose === 'demo') this.enter('stand');
  }

  /** Debug: loop any clip of the file until she is addressed or told to carry on. */
  demo(clip: string): void {
    this.move.stop();
    this.next = null;
    this.queued = null;
    this.thing = null;
    this.pose = 'demo';
    this.anim.playClip(clip);
  }

  /** Debug: back to normal life. */
  carryOn(): void {
    this.next = null;
    this.enter('stand');
  }

  /** Debug: sit down / lie down now. */
  rest(pose: 'sit' | 'sleep'): void {
    if (this.next || this.grounded) return;
    this.thing = null;
    this.through(pose === 'sit' ? 'sitDown' : 'lieDown', pose);
  }

  update(dt: number): void {
    this.mind.update(dt, this.activity, this.isNight());
    this.move.pace = this.mind.body.pace;
    this.talk = Math.max(0, this.talk - dt);
    for (const [t, left] of this.givenUp) {
      if (left <= dt) this.givenUp.delete(t);
      else this.givenUp.set(t, left - dt);
    }
    this.senseIn -= dt;
    if (this.senseIn <= 0 && !this.asleep) this.lookAround();

    if (this.next) {
      if (!this.anim.finished) return;
      const pose = this.next;
      this.next = null;
      this.enter(pose);
      return;
    }
    this.timer -= dt;
    switch (this.pose) {
      case 'stand':
        if (this.queued) this.perform(this.queued);
        else if (!this.talking && this.timer <= 0) this.decide();
        break;
      case 'walk':
        if (this.queued) this.enter('stand');
        else if (!this.move.walking) this.arrive();
        else this.anim.setSpeed(Math.max(0.55, this.move.speed / (WALK_GROUND_SPEED * this.scale)));
        break;
      case 'inspect':
        if (this.queued) this.enter('stand');
        else if (this.timer <= 0) this.decide(this.thing); // now that she sees it from close by
        break;
      case 'ask':
        if (this.queued) this.enter('stand');
        else if (this.timer <= 0) {
          this.mind.body.unanswered();
          this.enter('stand');
        }
        break;
      case 'touch':
      case 'eat':
        if (!this.contactMade && this.timer <= 0) this.contact();
        else if (this.anim.finished) this.enter('stand');
        break;
      case 'sit':
        if (this.queued || (!this.talking && this.timer <= 0)) this.through('standUp', 'stand');
        break;
      case 'sleep': {
        const rested = this.timer <= 0 && this.mind.body.state.tired < RESTED;
        if (this.queued || this.talking || rested) this.through('wakeUp', 'stand');
        break;
      }
      case 'action':
        if (this.anim.finished) this.enter('stand');
        break;
      case 'demo':
        break;
    }
  }

  // ------------------------------------------------------------ deciding

  /** `about`: she stands in front of it; go on, or leave it? */
  private decide(about: Thing | null = null): void {
    const chosen = this.mind.decide(about ? this.optionsWith(about) : this.options(), this.isNight());
    const before = this.thing;
    this.thing = null;
    this.intent = null;
    switch (chosen.deed) {
      case 'stand':
        this.enter('stand', rand(2, 5));
        break;
      case 'stroll':
        this.enter(this.move.wander() ? 'walk' : 'stand');
        break;
      case 'sit':
        this.through('sitDown', 'sit');
        break;
      case 'sleep':
        this.through('lieDown', 'sleep');
        break;
      case 'hop':
        this.perform('happy');
        break;
      case 'ask':
        this.ask(chosen.thing!);
        break;
      case 'backOff':
        this.thing = before;
        this.backOff(chosen.thing!);
        break;
      case 'touch':
      case 'eat':
        this.goFor(chosen.thing!, chosen.deed);
        break;
    }
  }

  /** Everything her body could do right now. */
  private options(): Option[] {
    const { body } = this.mind;
    if (body.exhausted) return [{ deed: 'sleep', distance: 0 }];
    const out: Option[] = [
      { deed: 'stand', distance: 0 },
      { deed: 'stroll', distance: 0 },
      { deed: 'hop', distance: 0 },
    ];
    if (this.move.slope() < GENTLE_SLOPE) {
      out.push({ deed: 'sit', distance: 0 });
      if (body.canSleep) out.push({ deed: 'sleep', distance: 0 });
    }
    const near = this.world
      .things()
      .filter((t) => this.seen.has(t) && !this.givenUp.has(t)) // what she never saw does not exist for her
      .map((thing) => ({ thing, distance: this.gap(thing) }))
      .sort((a, b) => a.distance - b.distance)
      .filter((a, i, all) => all.findIndex((o) => o.thing.kind === a.thing.kind) === i) // one of each kind
      .slice(0, MIND_SPAN);
    const unknown = near.find((a) => a.distance < POINT && !this.mind.kinds.get(a.thing.kind)?.word);
    if (unknown) out.push({ deed: 'ask', ...unknown });
    for (const { thing, distance } of near) {
      out.push({ deed: 'touch', thing, distance }, { deed: 'eat', thing, distance });
      if (distance < 2) out.push({ deed: 'backOff', thing, distance });
    }
    return out;
  }

  private optionsWith(thing: Thing): Option[] {
    const distance = this.gap(thing);
    const out: Option[] = [
      { deed: 'touch', thing, distance },
      { deed: 'eat', thing, distance },
      { deed: 'backOff', thing, distance },
    ];
    if (!this.mind.kinds.get(thing.kind)?.word) out.push({ deed: 'ask', thing, distance });
    return out;
  }

  private gap(t: Thing): number {
    return Math.max(0, this.move.distanceTo(t.position) - t.radius);
  }

  private goFor(t: Thing, intent: 'touch' | 'eat'): void {
    this.thing = t;
    this.intent = intent;
    this.world.respect(t, 0); // she has made up her mind
    if (this.inspected === t && this.gap(t) < REACH) {
      this.reachFor(t, intent);
      return;
    }
    this.inspected = null;
    if (this.gap(t) < REACH) this.enter('inspect');
    else if (this.move.approach(t.position, t.radius + ARM)) this.enter('walk');
    else {
      this.givenUp.set(t, 45);
      this.thing = null;
      this.enter('stand', 0.8);
    }
  }

  private arrive(): void {
    const t = this.thing;
    if (!t || !this.intent) {
      this.enter('stand');
      return;
    }
    if (this.gap(t) < REACH) {
      this.enter('inspect');
      return;
    }
    this.givenUp.set(t, 12); // got stuck on the way: try again later
    this.thing = null;
    this.enter('stand');
  }

  /** She turns to you and wants to know what this is. (The words will come from the language model.) */
  private ask(t: Thing): void {
    this.thing = t;
    const you = this.world.you();
    this.move.face(you.x, you.z);
    this.pose = 'ask';
    this.timer = WAIT;
    this.anim.play('idle', { fade: 0.3 });
    worldState.emit('asks', { id: t.id, thing: t.kind, name: t.name });
  }

  private backOff(t: Thing): void {
    const away = this.move.retreat(t.position, t.radius + 2.4);
    this.thing = away ? t : null;
    this.enter(away ? 'walk' : 'stand');
    this.retreating = away;
  }

  private reachFor(t: Thing, how: 'touch' | 'eat'): void {
    this.pose = how;
    this.contactMade = false;
    this.timer = CONTACT;
    this.move.face(t.position.x, t.position.z);
    this.anim.play(how, { loop: false, fade: 0.2 });
  }

  /** Her hand is on it, or it is in her mouth. */
  private contact(): void {
    this.contactMade = true;
    const t = this.thing;
    if (!t || !this.world.things().includes(t)) return;
    const eating = this.pose === 'eat';
    const felt = this.mind.contact(t, eating ? 'mouth' : 'touch');
    if (eating && t.attributes.includes('edible')) this.world.bitten(t);
    if (felt.pain > 0.15) this.perform('ouch'); // a reflex, not a decision
  }

  // ------------------------------------------------------------ perceiving

  private lookAround(): void {
    this.senseIn = SENSE_EVERY;
    const around = this.world.things().map((thing) => ({ thing, distance: this.gap(thing) }));
    const inSight = around.filter((a) => a.distance < SIGHT);
    for (const { thing } of inSight) {
      if (!this.seen.has(thing)) this.see(thing);
    }
    this.mind.sense(inSight);
    for (const { thing } of around) {
      if (thing !== this.thing) this.world.respect(thing, this.mind.respectFor(thing));
    }
  }

  private see(thing: Thing): void {
    this.seen.add(thing);
    this.mind.notice(thing);
  }

  // ------------------------------------------------------------ poses

  private turnToSpeaker(): void {
    if (this.talking && this.faceTo) this.move.face(this.faceTo.x, this.faceTo.z);
  }

  private perform(name: ActionName): void {
    this.queued = null;
    this.action = name;
    this.pose = 'action';
    this.move.stop();
    this.anim.play(name, { loop: false, times: name === 'happy' ? 2 : 1, fade: 0.2 });
  }

  /** Play a clip to its end, then be in `next`. */
  private through(clip: ClipKey, next: Pose): void {
    this.move.stop();
    this.next = next;
    this.anim.play(clip, { loop: false, fade: 0.25 });
  }

  private enter(pose: Pose, seconds = 0.7): void {
    this.pose = pose;
    this.retreating = false;
    if (pose !== 'inspect' && pose !== 'stand') this.inspected = null;
    switch (pose) {
      case 'stand':
        this.move.stop();
        this.timer = seconds;
        if (this.talking) this.turnToSpeaker();
        this.anim.play(Math.random() < 0.75 ? 'idle' : 'idleAlt', { fade: 0.35 });
        break;
      case 'walk':
        this.anim.play('walk', { fade: 0.3 });
        break;
      case 'inspect':
        this.timer = rand(1.4, 2.2);
        this.inspected = this.thing;
        if (this.thing) this.move.face(this.thing.position.x, this.thing.position.z);
        this.anim.play('idle', { fade: 0.3 });
        break;
      case 'sit':
        this.timer = rand(10, 22);
        this.anim.play('sit', { fade: 0.25 });
        break;
      case 'sleep':
        this.timer = 10;
        this.anim.play('sleep', { fade: 0.25 });
        break;
      default:
        break;
    }
  }
}
