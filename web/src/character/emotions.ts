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

/**
 * How good or bad an emotion is, for what it is felt about (-1..1); missing:
 * says nothing either way. Only the language model picks the emotion; this is
 * only what it means, so an opinion she forms still comes from her words.
 */
export const FEELING: Partial<Record<Emotion, number>> = {
  love: 1,
  yummy: 0.8,
  happy: 0.6,
  laugh: 0.4,
  grin: 0.3,
  proud: 0.3,
  yuck: -0.9,
  dislike: -0.8,
  angry: -0.6,
  hurt: -0.6,
  scared: -0.5,
  sad: -0.3,
  pout: -0.3,
};
