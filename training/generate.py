"""Lets a helper model write more lines for her (offline, only for the training data).

    python generate.py [--limit 500] [--out data/generated.jsonl] [--show]      (Ollama has to run)

The friend's lines react to hers, so a line in the middle of a chat cannot be replaced: what follows
would no longer fit. A chat is kept up to one of her lines, and only that line is written anew.
Several answers per place; those that break a rule are dropped, the helper picks the best of the rest
or none. Can be stopped and started again at any time.

Each line of the output: {"at": time, "spot": [chat, turn], "round": n, "before": [...], "turns": [her new line]}.
"turns" holds only what is new, so nothing is counted twice.
"""
import argparse
import json
import random
import re
import sys
import time
import urllib.request
from collections import Counter
from dataclasses import asdict
from pathlib import Path

from chats import Chat, Turn, emotions, read

ROOT = Path(__file__).parent
MODEL = 'qwen3-vl:8b-instruct'
ANSWERS = 4
EXAMPLES = 14
"""How many places are written with the same examples (the helper then has them in its cache)."""
SAME_EXAMPLES = 25

RULES = """You write the lines of a girl who lives alone on a small floating island. A friend chats with her from outside and puts things on the island.
How she talks: like a real person chatting. ONE short sentence, sometimes two, rarely more than 10 words. Plain words, normal capitals.
1. First of all she answers what the friend just wrote, directly. If it was a question, she answers it.
2. She only knows what is listed under "knows" and "sees", what was said in this chat, and her island (sky, clouds, wind, light, water, edge, wall). She has no world knowledge. She never guesses what an unknown thing could be like by naming other things; she asks.
3. She has no word for a thing called "something ..." and calls it by how it looks.
4. Cheeky, warm, curious. Only now and then something small and poetic. No metaphors stacked on metaphors. Not every line is a question.
5. No stage directions, no emoji, no *asterisks*, never romantic. Do not repeat what she said before.
The emotion is what she feels while she says it; "none" if it is nothing special."""


def words(text: str) -> list[str]:
    return re.findall(r"[a-z']+", text.lower())


def stems(w: str) -> set[str]:
    """A word and what it may be a form of."""
    out = {w, w.removesuffix("'s"), w.removesuffix('s'), w.removesuffix('es')}
    for end in ('ed', 'ing', 'ly', 'er', 'est'):
        if w.endswith(end) and len(w) > len(end) + 2:
            cut = w[: -len(end)]
            out |= {cut, cut + 'e', cut[:-1] if cut[-1] == cut[-2] else cut}
    return out


def heard(before: list[Turn], now: Turn) -> set[str]:
    """Every word that is there at this moment: said, seen or remembered."""
    text = ' '.join([t.text for t in before] + [label for label, _ in now.sees] + [*now.memory, *now.memory.values(), now.doing])
    return set(words(text))


def own_words(chats: list[Chat]) -> set[str]:
    """What she says without having just heard it: the words that are hers anyway."""
    out: set[str] = set()
    for c in chats:
        for i, t in enumerate(c.turns):
            if t.who == 'her':
                there = heard(c.turns[:i], t)
                out |= {w for w in words(t.text) if not stems(w) & there}
    return out


def talk(turns: list[Turn]) -> str:
    said = {'you': 'friend: ', 'event': 'what happens: '}
    return '\n'.join(said[t.who] + t.text if t.who != 'her' else f'her ({t.emotion}): {t.text or "(stays quiet)"}' for t in turns)


def moment(now: Turn) -> str:
    sees = ', '.join(label + (f' ({place})' if place else '') for label, place in now.sees) or 'nothing'
    body = ', '.join(f'{k} {v}' for k, v in now.state.items()) or 'nothing special'
    return f'time: {now.time}. she is: {now.doing}. body: {body}.\nsees: {sees}\nknows: {" ".join(now.memory.values()) or "nothing yet."}'


def ask(messages: list[dict], schema: dict, temperature: float, seed: int, length: int) -> dict:
    body = {'model': MODEL, 'stream': False, 'messages': messages, 'format': schema, 'keep_alive': '15m',
            'options': {'temperature': temperature, 'top_p': 0.95, 'num_ctx': 4096, 'num_predict': length, 'seed': seed}}
    r = urllib.request.Request('http://127.0.0.1:11434/api/chat', json.dumps(body).encode(), {'Content-Type': 'application/json'})
    return json.loads(json.load(urllib.request.urlopen(r, timeout=600))['message']['content'])


def problem(say: str, before: list[Turn], now: Turn, hers: set[str], used: Counter) -> str:
    """Why this answer is not taken ('' if nothing is wrong with it)."""
    if not say or re.search(r'[*<>\[\]()_:;]|[^\x00-\x7f]', say):
        return 'odd characters'
    if not say[0].isupper() or say[-1] not in '.!?':
        return 'not a sentence'
    if len(words(say)) > 18 or len(re.findall(r'[.!?]+', say)) > 3:
        return 'too long'
    there = heard(before, now) | hers
    unknown = [w for w in words(say) if not stems(w) & there]
    if unknown:
        return f'cannot know: {", ".join(unknown)}'
    mine = words(say)
    if used[' '.join(mine)] >= (1 if len(mine) > 3 else 4):
        return 'was written before'
    pairs = set(zip(mine, mine[1:]))
    for t in before:
        old = words(t.text)
        if t.who == 'her' and (mine == old or (len(pairs) > 2 and len(pairs & set(zip(old, old[1:]))) / len(pairs) > 0.5)):
            return 'repeats herself'
        if t.who == 'you' and len(mine) > 3 and mine == old:
            return 'repeats the friend'
    return ''


def write(examples: str, before: list[Turn], now: Turn, seed: int) -> list[dict]:
    schema = {'type': 'object', 'required': ['answers'], 'properties': {'answers': {
        'type': 'array', 'minItems': ANSWERS, 'maxItems': ANSWERS,
        'items': {'type': 'object', 'required': ['say', 'emotion'], 'properties': {'say': {'type': 'string', 'maxLength': 110}, 'emotion': {'enum': emotions()}}}}}}
    task = f'{moment(now)}\n\n{talk(before) or "(nothing was said yet)"}\nher: ?\n\nWrite {ANSWERS} different lines she could say here, each on its own.'
    system = f'{RULES}\n\nChats that sound exactly right:\n\n{examples}'
    return ask([{'role': 'system', 'content': system}, {'role': 'user', 'content': task}], schema, 0.9, seed, 260)['answers']


def choose(before: list[Turn], now: Turn, answers: list[dict]) -> int:
    """Which one is best (-1: none is good)."""
    schema = {'type': 'object', 'required': ['best'], 'properties': {'best': {'enum': [0, *range(1, len(answers) + 1)]}}}
    listed = '\n'.join(f'{i + 1}. {a["say"]}' for i, a in enumerate(answers))
    task = (f'{moment(now)}\n\n{talk(before) or "(nothing was said yet)"}\n\nPossible next lines for her:\n{listed}\n\n'
            'Which one answers the last line most directly, makes sense here, and sounds like a real person chatting? '
            'Nothing made up, no nonsense. Give its number, or 0 if none of them does.')
    return ask([{'role': 'system', 'content': 'You judge lines of a chat. You are strict.'}, {'role': 'user', 'content': task}], schema, 0, 1, 12)['best'] - 1


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument('--limit', type=int, default=500)
    p.add_argument('--out', type=Path, default=ROOT / 'data' / 'generated.jsonl')
    p.add_argument('--show', action='store_true', help='print every answer and why it was dropped')
    a = p.parse_args()
    sys.stdout.reconfigure(encoding='utf8', line_buffering=True)
    chats, wrong = read()
    if wrong:
        sys.exit('\n'.join(wrong))
    hers = own_words(chats)
    used = Counter(' '.join(words(t.text)) for c in chats for t in c.turns if t.who == 'her')
    done: set[tuple] = set()
    made = 0
    if a.out.exists():
        for line in a.out.read_text(encoding='utf8').splitlines():
            d = json.loads(line)
            done.add((*d['spot'], d['round']))
            used[' '.join(words(d['turns'][-1]['text']))] += 1
            made += 1
    spots = [(c, i) for c in chats for i, t in enumerate(c.turns) if t.who == 'her' and t.text]
    why: Counter = Counter()
    for n in range(1, 100):
        rnd = random.Random(n)
        rnd.shuffle(spots)
        examples, of = '', set()
        for k, (c, i) in enumerate(spots):
            if made >= a.limit:
                print(f'{made} written. dropped: {dict(why.most_common())}')
                return
            if k % SAME_EXAMPLES == 0 or c.where in of:
                # never from the chats that are being written: their real lines would be in there
                soon = {x.where for x, _ in spots[k:k + SAME_EXAMPLES]}
                some = rnd.sample([x for x in chats if x.where not in soon and len(x.turns) <= 12], EXAMPLES)
                of = {x.where for x in some}
                examples = '\n\n'.join(talk(x.turns) for x in some)
            if (c.where, i, n) in done:
                continue
            before, now = c.turns[:i], c.turns[i]
            try:
                answers = write(examples, before, now, n * 10000 + k)
            except (ValueError, KeyError):
                why['unreadable'] += 1
                continue
            good = []
            for x in answers:
                x['say'] = x['say'].strip().replace('’', "'")
                bad = problem(x['say'], before, now, hers, used)
                why[bad.split(':')[0]] += bool(bad)
                if a.show:
                    print('   ', x['emotion'], '|', x['say'], '|', bad or 'ok')
                if not bad and x['say'] not in [g['say'] for g in good]:
                    good.append(x)
            best = choose(before, now, good) if good else -1
            if best < 0:
                why['none good enough'] += 1
                continue
            line = Turn('her', good[best]['say'], good[best]['emotion'], now.time, now.doing, now.state, now.sees, now.memory)
            used[' '.join(words(line.text))] += 1
            made += 1
            with a.out.open('a', encoding='utf8') as f:
                f.write(json.dumps({'at': time.time(), 'spot': [c.where, i], 'round': n, 'before': [asdict(t) for t in before], 'turns': [asdict(line)]}) + '\n')
            print(f'{made}/{a.limit} {before[-1].text if before else "-"} -> <{line.emotion}> {line.text}   (by hand: {now.text})')


if __name__ == '__main__':
    main()
