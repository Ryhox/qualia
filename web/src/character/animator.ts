import { AnimationAction, AnimationClip, AnimationMixer, LoopOnce, LoopRepeat, Object3D } from 'three';
import { CLIPS, type ClipKey } from './clips';

export interface PlayOptions {
  /** Cross-fade time in seconds. */
  fade?: number;
  /** Repeat forever (default), or play `times` times and hold the last frame. */
  loop?: boolean;
  times?: number;
}

/** Plays one clip at a time with soft cross-fades. Only knows clips, no behaviour. */
export class Animator {
  private mixer: AnimationMixer;
  private actions = new Map<string, AnimationAction>();
  private current: AnimationAction | null = null;
  private done = false;

  constructor(root: Object3D, private clips: AnimationClip[]) {
    this.mixer = new AnimationMixer(root);
    for (const [key, name] of Object.entries(CLIPS)) {
      if (!clips.some((c) => c.name === name)) console.warn(`character: no clip "${name}" for "${key}"`);
    }
    this.mixer.addEventListener('finished', (e) => {
      if (e.action === this.current) this.done = true;
    });
  }

  /** Names of every clip in the file. */
  get names(): string[] {
    return this.clips.map((c) => c.name);
  }

  /** True once a non-looping clip has reached its end. */
  get finished(): boolean {
    return this.done;
  }

  play(key: ClipKey, o: PlayOptions = {}): void {
    this.playClip(CLIPS[key], o);
  }

  /** Play a clip by its name in the file. */
  playClip(name: string, { fade = 0.3, loop = true, times = 1 }: PlayOptions = {}): void {
    const next = this.action(name);
    if (!next) {
      this.done = true; // a missing clip must never block the behaviour
      return;
    }
    const prev = this.current;
    if (prev === next && loop) return;
    this.done = false;
    next.reset();
    if (loop) next.setLoop(LoopRepeat, Infinity);
    else if (times > 1) next.setLoop(LoopRepeat, times);
    else next.setLoop(LoopOnce, 1);
    next.clampWhenFinished = !loop;
    next.setEffectiveTimeScale(1);
    next.setEffectiveWeight(1);
    next.play();
    if (prev && prev !== next && fade > 0) prev.crossFadeTo(next, fade, false);
    else if (prev && prev !== next) prev.stop();
    this.current = next;
  }

  /** Playback speed of the running clip. */
  setSpeed(s: number): void {
    this.current?.setEffectiveTimeScale(s);
  }

  update(dt: number): void {
    this.mixer.update(dt);
  }

  private action(name: string): AnimationAction | null {
    let a = this.actions.get(name);
    if (!a) {
      const clip = this.clips.find((c) => c.name === name);
      if (!clip) return null;
      a = this.mixer.clipAction(clip);
      this.actions.set(name, a);
    }
    return a;
  }
}
