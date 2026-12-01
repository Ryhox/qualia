/** Chooses the next token from the scores of the model: by chance, but only among the likely ones. */
export interface Choice {
  temperature: number;
  topK: number;
  /** How much less likely what she has just said becomes. */
  penalty: number;
}

export const CHOICE: Choice = { temperature: 0.8, topK: 40, penalty: 1.1 };

/** `allowed`: which tokens may come at all; `said`: the tokens of this reply so far. */
export function sample(scores: Float32Array, allowed: (id: number) => boolean, said: number[], o: Choice = CHOICE, random = Math.random): number {
  const before = new Set(said);
  const top: Array<{ id: number; score: number }> = [];
  for (let id = 0; id < scores.length; id++) {
    if (!allowed(id)) continue;
    let score = scores[id];
    if (before.has(id)) score = score > 0 ? score / o.penalty : score * o.penalty;
    if (top.length === o.topK && score <= top[top.length - 1].score) continue;
    let at = top.length;
    while (at > 0 && top[at - 1].score < score) at--;
    top.splice(at, 0, { id, score });
    if (top.length > o.topK) top.pop();
  }
  const weights = top.map((t) => Math.exp((t.score - top[0].score) / o.temperature));
  let r = random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < top.length; i++) {
    r -= weights[i];
    if (r <= 0) return top[i].id;
  }
  return top[0].id;
}
