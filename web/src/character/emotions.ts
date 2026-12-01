import type { EmoteKind } from '../draw/emoteArt';

/**
 * What she can express while she speaks. The language model picks one per
 * reply, as a token of its own (`<pout>`) that is never shown as text; this
 * only says which picture belongs to it. `none` is as valid as any other.
 */
export const EMOTIONS = [
  'none', 'love', 'happy', 'grin', 'laugh', 'proud', 'shy', 'pout', 'sad', 'angry',
  'scared', 'hurt', 'curious', 'surprised', 'sleepy', 'yummy', 'yuck', 'dislike',
] as const;
export type Emotion = (typeof EMOTIONS)[number];

export const EMOTION_LOOK: Record<Emotion, { kind: EmoteKind; count: number } | null> = {
  none: null,
  love: { kind: 'heart', count: 5 },
  happy: { kind: 'sparkle', count: 5 },
  grin: { kind: 'grin', count: 1 },
  laugh: { kind: 'laugh', count: 1 },
  proud: { kind: 'proud', count: 1 },
  shy: { kind: 'shy', count: 1 },
  pout: { kind: 'pout', count: 1 },
  sad: { kind: 'sad', count: 1 },
  angry: { kind: 'angry', count: 1 },
  scared: { kind: 'sweat', count: 4 },
  hurt: { kind: 'ouch', count: 5 },
  curious: { kind: 'question', count: 1 },
  surprised: { kind: 'surprise', count: 1 },
  sleepy: { kind: 'sleep', count: 2 },
  yummy: { kind: 'yummy', count: 1 },
  yuck: { kind: 'yuck', count: 1 },
  dislike: { kind: 'gloom', count: 1 },
};

export function isEmotion(v: unknown): v is Emotion {
  return typeof v === 'string' && (EMOTIONS as readonly string[]).includes(v);
}
