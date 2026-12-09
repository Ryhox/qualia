"""Checks written chats: the format, words she cannot have, repetition.

    python check_trial.py file_or_folder ...
"""
import re
import sys
from collections import Counter
from pathlib import Path

from chats import ROOT, read
from generate import heard, own_words, stems, words

sys.stdout.reconfigure(encoding='utf8')
files = [f for a in sys.argv[1:] for f in (sorted(Path(a).glob('*.txt')) if Path(a).is_dir() else [Path(a)])]
core, _ = read()
chats, wrong = read(files)
hers = own_words(core)
named = {w for c in [*core, *chats] for t in c.turns for label, _ in t.sees if 'something' not in label for w in words(label)}
old = Counter(t.text for c in core for t in c.turns if t.who == 'her')
for c in chats:
    for i, t in enumerate(c.turns):
        if t.who != 'her' or not t.text:
            continue
        there = heard(c.turns[:i], t)
        for w in words(t.text):
            # the name of a thing, but she has not got the word
            if not stems(w) & there and stems(w) & named and w not in hers:
                wrong.append(f'{c.where} she has no word "{w}": {t.text}')
        if len(words(t.text)) > 18:
            wrong.append(f'{c.where} too long: {t.text}')
        if old[t.text] and len(words(t.text)) > 4:
            wrong.append(f'{c.where} copied from the examples: {t.text}')
lines = [t for c in chats for t in c.turns if t.who == 'her' and t.text]
count = Counter(t.text for t in lines if len(words(t.text)) > 3)
new = {w for t in lines for w in words(t.text)}
print(f'{len(chats)} chats, {len(lines)} lines of hers, {sum(t.who == "her" and not t.text for c in chats for t in c.turns)} quiet, '
      f'{sum(next((t.who for t in c.turns if t.who != "event"), "") == "her" for c in chats)} started by her, '
      f'{sum(sum(t.who == "her" for t in c.turns) >= 12 for c in chats)} long')
if lines:
    print(f'words per line {sum(len(words(t.text)) for t in lines) / len(lines):.1f}, questions {sum(t.text.endswith("?") for t in lines) / len(lines):.0%}, '
          f'different words {len(new)}, lines that occur twice {sum(n > 1 for n in count.values())}')
    print('emotions:', ', '.join(f'{e} {n}' for e, n in Counter(t.emotion for t in lines).most_common()))
    starts = Counter(' '.join(words(t.text)[:2]) for t in lines)
    print('common beginnings:', [(s, n) for s, n in starts.most_common(6)])
print(*(wrong or ['no mistakes found']), sep='\n')
