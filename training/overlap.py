"""How much the written chats repeat each other, within one writer's folder and between writers.

    python overlap.py [folder]      (default: data/written)
"""
import re
import sys
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path

from chats import ROOT, read

sys.stdout.reconfigure(encoding='utf8')
folder = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'data' / 'written'
norm = lambda s: ' '.join(re.findall(r"[a-z']+", s.lower()))
by: dict[str, list] = {}
for d in sorted(p for p in folder.iterdir() if p.is_dir()):
    chats, _ = read(sorted(d.glob('*.txt')))
    if chats:
        by[d.name] = chats
total = sum(len(c) for c in by.values())
print(f'{total} chats:', {k: len(v) for k, v in by.items()})

for who, least in (('her', 4), ('you', 4)):
    where: dict[str, Counter] = defaultdict(Counter)
    n = 0
    for name, chats in by.items():
        for c in chats:
            for t in c.turns:
                s = norm(t.text)
                if t.who == who and len(s.split()) >= least:
                    where[s][name] += 1
                    n += 1
    again = sum(sum(w.values()) - 1 for w in where.values())
    across = sum(len(w) > 1 for w in where.values())
    print(f'\n{who}: {n} lines of {least}+ words, {again} are exact repeats ({again / max(1, n):.1%}), {across} occur with several writers')
    for s, w in sorted(where.items(), key=lambda x: -sum(x[1].values()))[:8]:
        if sum(w.values()) > 1:
            print(f'   {sum(w.values())}x ({len(w)} writers) {s}')

# nearly the same: most of the word pairs of a line occur in another chat's line
pairs = []
index: dict[tuple, set] = defaultdict(set)
for name, chats in by.items():
    for k, c in enumerate(chats):
        for t in c.turns:
            w = norm(t.text).split()
            if t.who == 'her' and len(w) >= 5:
                p = set(zip(w, w[1:]))
                pairs.append((name, (name, k), p, t.text))
                for x in p:
                    index[x].add(len(pairs) - 1)
near_in = near_out = 0
shown = []
for i, (name, chat, p, text) in enumerate(pairs):
    hits = Counter(j for x in p for j in index[x] if pairs[j][1] != chat)
    best = next(((j, n) for j, n in hits.most_common(3) if n / max(len(p), len(pairs[j][2])) >= 0.6), None)
    if best:
        if pairs[best[0]][0] == name:
            near_in += 1
        else:
            near_out += 1
        shown.append((text, pairs[best[0]][3], name, pairs[best[0]][0]))
print(f'\nnearly the same (of {len(pairs)} lines of hers with 5+ words): {near_in} within one writer, {near_out} between writers ({(near_in + near_out) / max(1, len(pairs)):.1%})')
for a, b, x, y in shown[:: max(1, len(shown) // 8)][:8]:
    print(f'   {a}  <->  {b}   ({x}, {y})')

things = Counter()
for name, chats in by.items():
    for n in {label for c in chats for t in c.turns for label, _ in t.sees if 'something' not in label}:
        things[n] += 1
print('\nthings several writers use:', sum(n > 1 for n in things.values()), 'of', len(things), [(s, n) for s, n in things.most_common(15)])
topics = Counter(norm(c.topic) for chats in by.values() for c in chats)
print('same topic:', [(s, n) for s, n in topics.most_common(8) if n > 1])
