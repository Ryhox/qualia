"""Reads the hand-written chats (dialogues/chats_*.txt) and checks them.

    python chats.py            counts, mistakes, her longest lines, lines that occur twice

A chat starts with `# topic`. Then, in the order things happen:
  t: night                       time (night, morning, day, evening; day if not given)
  s: tired high, hungry medium   her body from here on
  d: sitting                     what she is doing (standing if not given)
  sees: pond (far); something small and red (new, close)
  m: plonka: soft. it hurt me.   a memory line; a newer one about the same thing replaces it
  e: you show: plonka            something happens
  Y: what the friend says        H happy: what she answers       Q  she stays quiet
  > something small and red = plonka     from here on she has this word for it
"""
import re
import sys
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).parent
TIMES = ('night', 'morning', 'day', 'evening')
BODY = ('pain', 'fear', 'happy', 'curious', 'tired', 'hungry', 'wet', 'cold', 'sticky')
LEVELS = ('low', 'medium', 'high')
EVENT = re.compile(r'(you show: .+|you took away: .+|i touched .+|i ate .+|.+ hurt me|i asked you about .+|you told me the word: .+|you put something on my head|you came back)$')
PLACE = re.compile(r'(.+?)(?: \(([a-z, ]+)\))?$')


def emotions() -> list[str]:
    """The same list as the app's."""
    text = (ROOT.parent / 'web/src/character/emotions.ts').read_text(encoding='utf8')
    return re.findall(r"'(\w+)'", text[text.index('EMOTIONS = ['):text.index('] as const')])


@dataclass
class Turn:
    """One thing in a chat; for her lines, with everything she knows at that moment."""
    who: str  # 'you', 'her' or 'event'
    text: str
    emotion: str = ''
    time: str = 'day'
    doing: str = 'standing'
    state: dict[str, str] = field(default_factory=dict)
    sees: list[tuple[str, str]] = field(default_factory=list)
    memory: dict[str, str] = field(default_factory=dict)


@dataclass
class Chat:
    topic: str
    where: str
    turns: list[Turn] = field(default_factory=list)


def topic_of(line: str) -> str:
    """What a memory line is about: "plonka: soft." -> plonka; "your name is sam." -> your name."""
    name = re.match(r'(your|my) name is ', line)
    return name[0] if name else line.split(':')[0] if re.match(r'(?!you said|today|yesterday)[a-z ]+: ', line) else line


def read(files: list[Path] | None = None) -> tuple[list[Chat], list[str]]:
    chats: list[Chat] = []
    wrong: list[str] = []
    known = emotions()
    for file in files or sorted((ROOT / 'dialogues').glob('chats_*.txt')):
        chat, now = None, Turn('her', '')
        for n, line in enumerate(file.read_text(encoding='utf8').splitlines(), 1):
            where = f'{file.name}:{n}'
            if not line.strip():
                continue
            if line.startswith('# '):
                chat, now = Chat(line[2:], where), Turn('her', '')
                chats.append(chat)
                continue
            if chat is None:
                wrong.append(f'{where} before the first chat')
                continue
            key, _, rest = line.partition(':')
            rest = rest.strip()
            if key == 't':
                now.time = rest
                if rest not in TIMES:
                    wrong.append(f'{where} no such time: {rest}')
            elif key == 's':
                now.state = dict(part.strip().split(' ') for part in rest.split(','))
                if any(k not in BODY or v not in LEVELS for k, v in now.state.items()):
                    wrong.append(f'{where} no such state: {rest}')
            elif key == 'd':
                now.doing = rest
            elif key == 'sees':
                now.sees = [(p[1], p[2] or '') for p in (PLACE.match(x.strip()) for x in rest.split(';')) if p and p[1] != 'nothing']
            elif key == 'm':
                # several memories on one line: "a: soft. b: cold."
                for one in re.split(r'(?<=\.) (?=[a-z ]+: |today,|yesterday,)', rest):
                    now.memory = {**now.memory, topic_of(one): one}
            elif key == 'e':
                if not EVENT.match(rest):
                    wrong.append(f'{where} no such event: {rest}')
                chat.turns.append(Turn('event', rest))
            elif key == 'Y':
                chat.turns.append(Turn('you', rest))
            elif line.strip() == 'Q' or key.startswith('H '):
                emotion = 'none' if line.strip() == 'Q' else key[2:]
                if emotion not in known:
                    wrong.append(f'{where} no such emotion: {emotion}')
                chat.turns.append(Turn('her', '' if line.strip() == 'Q' else rest, emotion, now.time, now.doing, now.state, now.sees, now.memory))
            elif line.startswith('> '):
                old, new = (x.strip() for x in line[2:].split(' = '))
                if not any(label == old for label, _ in now.sees):
                    wrong.append(f'{where} she does not see "{old}"')
                now.sees = [(new if label == old else label, place) for label, place in now.sees]
                memory = {}
                for k, v in now.memory.items():
                    memory[new if k == old else k] = new + v[len(old):] if k == old else v
                now.memory = memory if new in memory else {**memory, new: f'{new}: i only saw it.'}
            else:
                wrong.append(f'{where} what is this: {line}')
    for c in chats:
        if not any(t.who == 'her' for t in c.turns):
            wrong.append(f'{c.where} she never speaks')
        for a, b in zip(c.turns, c.turns[1:]):
            if a.who == b.who and a.who != 'event':
                wrong.append(f'{c.where} two lines of {a.who} in a row: {b.text}')
        for t in c.turns:
            if t.who == 'her' and re.search(r'[*<>\[\]—–…]|[^\x00-\x7f]', t.text):
                wrong.append(f'{c.where} odd character: {t.text}')
    return chats, wrong


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf8')
    chats, wrong = read()
    her = [t for c in chats for t in c.turns if t.who == 'her']
    you = [t for c in chats for t in c.turns if t.who == 'you']
    print(f'{len(chats)} chats, {len(her)} lines of hers ({sum(not t.text for t in her)} quiet), {len(you)} of the friend')
    print(f'she starts {sum(next((t.who for t in c.turns if t.who != "event"), "") == "her" for c in chats)} chats')
    print('emotions:', ', '.join(f'{e} {n}' for e, n in Counter(t.emotion for t in her).most_common()))
    print('ends with a question:', f'{sum(t.text.endswith("?") for t in her) / len(her):.0%}')
    print('words per line:', f'{sum(len(t.text.split()) for t in her) / len(her):.1f}')
    print('longest:', *sorted((t.text for t in her), key=len)[-4:], sep='\n  ')
    print('twice:', [(s, n) for s, n in Counter(t.text for t in her if len(t.text) > 14).most_common(12) if n > 1])
    print(*(wrong or ['no mistakes']), sep='\n')
