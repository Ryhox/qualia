/**
 * The world engine's event bus and the time of day. Things and their physics
 * are in things.ts, her body in body.ts, her mind in ../mind.
 */
export type WorldEvent =
  | 'time'
  | 'night_came'
  | 'day_came'
  | 'object_added'
  | 'object_removed'
  | 'objects_cleared'
  | 'seen'
  | 'touched'
  | 'ate'
  | 'opinion'
  | 'emotion'
  | 'asks'
  | 'named'
  | 'hurt'
  | 'dressed'
  | 'player_said';

type Handler = (payload: Record<string, unknown>) => void;

class WorldState {
  /** Time of day 0..1 (0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset). */
  timeOfDay = 0.42;
  isNight = false;
  private handlers = new Map<WorldEvent, Set<Handler>>();

  on(ev: WorldEvent, h: Handler): () => void {
    if (!this.handlers.has(ev)) this.handlers.set(ev, new Set());
    this.handlers.get(ev)!.add(h);
    return () => this.handlers.get(ev)?.delete(h);
  }

  emit(ev: WorldEvent, payload: Record<string, unknown>): void {
    this.handlers.get(ev)?.forEach((h) => h(payload));
  }

  setTime(t: number): void {
    this.timeOfDay = ((t % 1) + 1) % 1;
    const night = this.timeOfDay < 0.23 || this.timeOfDay > 0.79;
    if (night !== this.isNight) {
      this.isNight = night;
      this.emit(night ? 'night_came' : 'day_came', { time: this.timeOfDay });
    }
  }
}

export const worldState = new WorldState();
