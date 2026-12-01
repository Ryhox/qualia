"""Lets her answer the held-back conversations (words she never saw in training).

    python sample.py --size 6M [--n 40] [--temperature 0.8] [--stage voice]
"""
import argparse
import json
import random
from pathlib import Path

import torch

from model import GPT, SIZES
from tokenizer import load

ROOT = Path(__file__).parent
DEV = 'cuda' if torch.cuda.is_available() else 'cpu'


@torch.no_grad()
def reply(model: GPT, tok, prompt: str, temperature: float, top_k: int = 40, penalty: float = 1.1, limit: int = 60) -> str:
    ids = tok.encode(prompt).ids
    start, end = len(ids), tok.token_to_id('<end>')
    first = [tok.token_to_id(f'<{e}>') for e in __import__('tokenizer').EMOTIONS]
    while len(ids) - start < limit and len(ids) < model.c.context:
        logits = model(torch.tensor([ids], device=DEV))[0, -1].float()
        if len(ids) == start:
            mask = torch.full_like(logits, -torch.inf)
            mask[first] = 0
            logits = logits + mask
        else:
            logits[first] = -torch.inf
            for t in set(ids[start + 1:]):
                logits[t] = logits[t] / penalty if logits[t] > 0 else logits[t] * penalty
        if temperature <= 0:
            t = int(logits.argmax())
        else:
            v, i = logits.topk(top_k)
            t = int(i[torch.multinomial((v / temperature).softmax(-1), 1)])
        ids.append(t)
        if t == end:
            break
    return tok.decode(ids[start:], skip_special_tokens=False)


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument('--size', default='6M', choices=list(SIZES))
    p.add_argument('--stage', default='voice')
    p.add_argument('--n', type=int, default=40)
    p.add_argument('--temperature', type=float, default=0.8)
    p.add_argument('--seed', type=int, default=1)
    p.add_argument('--quiet', action='store_true')
    a = p.parse_args()
    torch.manual_seed(a.seed)
    model = GPT(SIZES[a.size]).to(DEV)
    model.load_state_dict(torch.load(ROOT / 'checkpoints' / f'{a.size}_{a.stage}_done.pt', map_location=DEV)['model'])
    model.eval()
    tok = load()
    rows = [json.loads(x) for x in (ROOT / 'data' / 'voice_test.jsonl').read_text('utf8').splitlines()]
    rows = random.Random(a.seed).sample(rows, min(a.n, len(rows)))
    score = {'name': [0, 0], 'sense': [0, 0], 'emotion': [0, 0], 'ended': [0, 0]}

    def count(key: str, ok: bool) -> None:
        score[key][0] += ok
        score[key][1] += 1

    replies: list[str] = []
    for r in rows:
        said = reply(model, tok, r['prompt'], a.temperature)
        replies.append(said)
        low, want = said.lower(), r['reply'].lower()
        for c in r['check'].values():
            # where the written answer uses the (never seen) name or a sensation: does hers?
            name = c['name'].lower()
            if name in want:
                count('name', name in low)
            felt = [s for s in c['sensed'] if s in want]
            if felt:
                count('sense', any(s in low for s in c['sensed']))
        count('emotion', said.split('>')[0] == r['reply'].split('>')[0])
        count('ended', said.endswith('<end>'))
        if not a.quiet:
            print(f"--- {r['scene']}\n{r['prompt']}{said}\n    written: {r['reply']}\n")
    for k, (x, n) in score.items():
        print(f'{k}: {x}/{n} ({x / max(1, n):.0%})')


if __name__ == '__main__':
    main()
