import { buildPrompt } from '../ai/promptBuilder';
import type { Attention, Memory } from '../memory/memory';
import { tokens } from '../memory/retrieval';
import type { Mind } from '../mind/mind';
import { beliefs, episodeLine, kindLine } from '../mind/report';

const section = (title: string, lines: string[]) => [title, ...(lines.length ? lines : ['—']), ''];

/** What she is weighing up, as text (debug). */
export function describeThoughts(mind: Mind): string {
  const thoughts = [...mind.will.last]
    .sort((a, b) => b.value - a.value)
    .slice(0, 7)
    .map(({ choice: c, value, chance, name }) => {
      const what = name ? `${c.deed} ${name}` : c.deed;
      const why = name ? `  (foreseen ${c.foreseen.toFixed(2)}, new ${c.novelty.toFixed(2)}, pain ${c.pain.toFixed(2)})` : '';
      return `${Math.round(chance * 100)}%  ${what}  ${value.toFixed(2)}${why}`;
    });
  return section('WHAT SHE WEIGHED UP LAST', thoughts).join('\n');
}

/** Everything she knows, and the prompt the language model would get right now (debug). */
export function describeMemory(mind: Mind, memory: Memory, attention: Attention): string {
  const said = [...memory.conversation.all].reverse().find((l) => l.who === 'you')?.text ?? 'hello';
  const prompt = buildPrompt(mind, memory, attention, said);
  const kinds = [...mind.kinds.all].sort((a, b) => b.lastMet - a.lastMet);
  const told = memory.facts.all.slice(-14).reverse();
  return [
    ...section(`PROMPT NOW (about ${tokens(prompt)} tokens)`, [prompt]),
    ...section('THINGS', kinds.slice(0, 14).map(kindLine)),
    ...section('TOLD', told.map((f) => `${f.about.replace(/^(word|all) /, '')}: ${f.text}  (${f.status}${f.times > 1 ? `, ${f.times}x` : ''})`)),
    ...section('RULES SHE FOUND', beliefs(mind)),
    ...section('LATELY', mind.episodes.all.slice(-6).reverse().map((e) => episodeLine(mind, e))),
    ...section('SAID', memory.conversation.all.slice(-6).map((l) => `${l.who}: ${l.text}`)),
  ].join('\n');
}
