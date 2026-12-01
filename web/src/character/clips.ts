/**
 * Which clip of qualia.glb plays for what. All clips are in place (no root
 * motion); she is moved by code. The file has 59 clips — everything she does
 * not need yet (fighting, shields, …) is simply not listed here.
 */
export const CLIPS = {
  idle: 'idle_a',
  idleAlt: 'idle_b',
  walk: 'walk_b',
  sitDown: 'sit_floor_start_a',
  sit: 'sit_floor_idle_a',
  standUp: 'sit_floor_end_a',
  lieDown: 'sleep_start_a',
  sleep: 'sleep_idle_a',
  wakeUp: 'sleep_end_a',
  touch: 'pickup_a',
  eat: 'pickup_b',
  ouch: 'hit_a',
  happy: 'cheer_idle_b',
} as const;

export type ClipKey = keyof typeof CLIPS;

/** Ground speed (model units per second) the feet of the walk cycle are animated for. */
export const WALK_GROUND_SPEED = 1.9;

/** Actions the world can ask her to play once (Phase 2 triggers these from events). */
export type ActionName = 'touch' | 'ouch' | 'happy';
