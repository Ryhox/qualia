"""Trains her language model. Every stage can be interrupted and continued.

    python train.py language --size 6M --tokens 260      general language (millions of tokens to read)
    python train.py voice --size 6M --epochs 4           her own dialogues, on top of the finished language stage

Checkpoints: checkpoints/<size>_<stage>.pt (progress) and _<stage>_done.pt.
"""
import argparse
import json
import math
import time
from contextlib import nullcontext
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

from model import GPT, SIZES
from tokenizer import EMOTIONS, load

ROOT = Path(__file__).parent
DATA = ROOT / 'data'
OUT = ROOT / 'checkpoints'
DEV = 'cuda' if torch.cuda.is_available() else 'cpu'
IGNORE = -100
WINDOW = 1024


def optimizer(model: GPT, lr: float, decay: float) -> torch.optim.Optimizer:
    heavy = [p for p in model.parameters() if p.dim() >= 2]
    light = [p for p in model.parameters() if p.dim() < 2]
    return torch.optim.AdamW(
        [{'params': heavy, 'weight_decay': decay}, {'params': light, 'weight_decay': 0.0}],
        lr=lr, betas=(0.9, 0.95), fused=DEV == 'cuda',
    )


class Language:
    """Random windows of the general conversations."""

    def __init__(self, context: int, emotion_ids: list[int], end: int):
        data = np.memmap(DATA / 'language.bin', dtype=np.uint16, mode='r')
        cut = len(data) - min(400_000, len(data) // 50)
        self.parts = {'train': data[:cut], 'val': data[cut:]}
        self.context = context
        # nothing in general talk says what she feels, so it must not teach her that she feels nothing
        self.emotions = torch.tensor(emotion_ids)

    def batch(self, n: int, rng: np.random.Generator, part: str = 'train', length: int = 0) -> tuple[torch.Tensor, torch.Tensor]:
        data = self.parts[part]
        length = length or self.context
        starts = rng.integers(0, len(data) - length - 1, n)
        rows = torch.from_numpy(np.stack([data[s: s + length + 1] for s in starts]).astype(np.int64))
        x, y = rows[:, :-1], rows[:, 1:].clone()
        y[torch.isin(y, self.emotions)] = IGNORE
        return x, y


class Voice:
    """Her dialogues: whole prompts from the first position, loss only on what she says."""

    def __init__(self, context: int, path: Path, seed: int = 0):
        tok = load()
        self.rows: list[tuple[list[int], int]] = []
        for line in path.read_text('utf8').splitlines():
            d = json.loads(line)
            a = tok.encode(d['prompt']).ids
            b = tok.encode(d['reply']).ids
            if len(a) + len(b) <= context:
                self.rows.append((a + b, len(a)))
        self.context = context

    def batches(self, n: int, rng: np.random.Generator):
        """One epoch; prompts of similar length together."""
        noise = rng.random(len(self.rows)) * 40
        order = sorted(range(len(self.rows)), key=lambda i: len(self.rows[i][0]) + noise[i])
        groups = [order[i: i + n] for i in range(0, len(order), n)]
        rng.shuffle(groups)
        for g in groups:
            yield self.stack([self.rows[i] for i in g])

    def stack(self, rows: list[tuple[list[int], int]]) -> tuple[torch.Tensor, torch.Tensor]:
        t = max(len(ids) for ids, _ in rows) - 1
        t = min(self.context, -(-t // 32) * 32)  # few different shapes, so the graphics memory does not fragment
        x = torch.zeros(len(rows), t, dtype=torch.long)
        y = torch.full((len(rows), t), IGNORE, dtype=torch.long)
        for k, (ids, start) in enumerate(rows):
            x[k, : len(ids) - 1] = torch.tensor(ids[:-1])
            y[k, start - 1: len(ids) - 1] = torch.tensor(ids[start:])
        return x, y


def note(size: str, stage: str, **what) -> None:
    """One line of live progress, for localhost:5173/progress."""
    folder = DATA / 'progress'
    folder.mkdir(exist_ok=True)
    with (folder / f'{size}.jsonl').open('a', encoding='utf8') as f:
        f.write(json.dumps({'at': time.time(), 'stage': stage, **what}) + chr(10))


def loss_of(model: GPT, x: torch.Tensor, y: torch.Tensor, at: int = 0) -> torch.Tensor:
    x, y = x.to(DEV, non_blocking=True), y.to(DEV, non_blocking=True)
    with torch.autocast('cuda', torch.bfloat16) if DEV == 'cuda' else nullcontext():
        logits = model(x, at)
        return F.cross_entropy(logits.view(-1, logits.shape[-1]).float(), y.view(-1), ignore_index=IGNORE)


@torch.no_grad()
def check(model: GPT, batches) -> float:
    model.eval()
    values = [loss_of(model, x, y).item() for x, y in batches]
    model.train()
    return sum(values) / max(1, len(values))


def rate(step: int, steps: int, warm: int, top: float) -> float:
    if step < warm:
        return top * (step + 1) / warm
    p = (step - warm) / max(1, steps - warm)
    return top * (0.05 + 0.95 * 0.5 * (1 + math.cos(math.pi * min(1.0, p))))


def save(path: Path, **what) -> None:
    OUT.mkdir(exist_ok=True)
    part = path.with_suffix('.part')
    torch.save(what, part)
    part.replace(path)


def step_once(model: GPT, opt: torch.optim.Optimizer, lr: float, losses) -> float:
    for g in opt.param_groups:
        g['lr'] = lr
    total = 0.0
    for loss, share in losses:
        (loss * share).backward()
        total += loss.item() * share
    torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
    opt.step()
    opt.zero_grad(set_to_none=True)
    return total


def language(a: argparse.Namespace) -> None:
    c = SIZES[a.size]
    tok = load()
    data = Language(c.context, [tok.token_to_id(f'<{e}>') for e in EMOTIONS], tok.token_to_id('<end>'))
    model = GPT(c).to(DEV)
    opt = optimizer(model, a.lr, 0.05)
    per_step = a.batch * a.accumulate * WINDOW
    steps = int(a.tokens * 1e6 / per_step)
    path = OUT / f'{a.size}_language.pt'
    first = 0
    if path.exists():
        saved = torch.load(path, map_location=DEV)
        model.load_state_dict(saved['model'])
        opt.load_state_dict(saved['opt'])
        first = saved['step']
    print(f'{sum(p.numel() for p in model.parameters()) / 1e6:.2f}M parameters, {len(data.parts["train"]) / 1e6:.1f}M tokens, steps {first}..{steps}', flush=True)
    note(a.size, 'language', start=True, step=first, steps=steps, context=c.context)
    val = [data.batch(a.batch, np.random.default_rng(7 + i), 'val', WINDOW) for i in range(8)]
    model.train()
    since, mean = time.time(), 0.0
    for step in range(first, steps):
        rng = np.random.default_rng(step)
        # mostly shorter windows anywhere in the context, every eighth step whole ones
        long = step % 8 == 7
        n, length = (max(1, a.batch * WINDOW // c.context), c.context) if long else (a.batch, WINDOW)
        mean += step_once(model, opt, rate(step, steps, 300, a.lr), (
            (loss_of(model, *data.batch(n, rng, length=length), int(rng.integers(0, c.context - length + 1))), 1 / a.accumulate) for _ in range(a.accumulate)))
        n = step + 1
        if n % 50 == 0:
            took = time.time() - since
            print(f'{n}/{steps} loss {mean / 50:.3f}  {per_step * 50 / took / 1000:.1f}k tokens/s  {took / 50 * (steps - n) / 60:.0f} min left', flush=True)
            note(a.size, 'language', step=n, steps=steps, loss=mean / 50, speed=per_step * 50 / took, left=took / 50 * (steps - n))
            since, mean = time.time(), 0.0
        if n % 250 == 0 or n == steps:
            held = check(model, val)
            note(a.size, 'language', step=n, steps=steps, val=held)
            print(f'{n}/{steps} val {held:.4f}', flush=True)
            save(path, model=model.state_dict(), opt=opt.state_dict(), step=n)
            since = time.time()
    save(OUT / f'{a.size}_language_done.pt', model=model.state_dict())
    note(a.size, 'language', step=steps, steps=steps, done=True)


def voice(a: argparse.Namespace) -> None:
    c = SIZES[a.size]
    tok = load()
    plain = Language(c.context, [tok.token_to_id(f'<{e}>') for e in EMOTIONS], tok.token_to_id('<end>'))
    data = Voice(c.context, DATA / 'voice_train.jsonl')
    held = Voice(c.context, DATA / 'voice_test.jsonl')
    model = GPT(c, dropout=a.dropout).to(DEV)
    model.load_state_dict(torch.load(OUT / f'{a.size}_language_done.pt', map_location=DEV)['model'])
    opt = optimizer(model, a.lr, 0.05)
    steps = a.epochs * math.ceil(len(data.rows) / a.batch)
    path = OUT / f'{a.size}_voice.pt'
    begin = 0
    if path.exists() and not a.fresh:
        saved = torch.load(path, map_location=DEV)
        if saved['epoch'] < a.epochs:
            model.load_state_dict(saved['model'])
            opt.load_state_dict(saved['opt'])
            begin = saved['epoch']
    print(f'{len(data.rows)} dialogues, {len(held.rows)} held back, {steps} steps', flush=True)
    model.train()
    step = begin * math.ceil(len(data.rows) / a.batch)
    note(a.size, 'voice', start=True, step=step, steps=steps, context=c.context)
    began = time.time()
    started = step
    for epoch in range(begin, a.epochs):
        rng = np.random.default_rng(1000 + epoch)
        since, mean, n = time.time(), 0.0, 0
        for x, y in data.batches(a.batch, rng):
            def losses():
                yield loss_of(model, x, y), 1 - a.replay
                # some general talk in between, so she does not forget it
                yield loss_of(model, *plain.batch(max(2, a.batch // 6), rng, length=WINDOW)), a.replay
            mean += step_once(model, opt, rate(step, steps, 200, a.lr), losses())
            step += 1
            n += 1
            if n % 50 == 0:
                each = (time.time() - began) / (step - started)
                note(a.size, 'voice', step=step, steps=steps, loss=mean / n, left=each * (steps - step))
                print(f'  {step}/{steps} loss {mean / n:.3f}', flush=True)
        test = check(model, held.batches(32, np.random.default_rng(0)))
        note(a.size, 'voice', step=step, steps=steps, loss=mean / max(1, n), val=test)
        print(f'epoch {epoch + 1}/{a.epochs} loss {mean / max(1, n):.3f} test {test:.3f}  {time.time() - since:.0f} s', flush=True)
        save(path, model=model.state_dict(), opt=opt.state_dict(), epoch=epoch + 1)
    save(OUT / f'{a.size}_voice_done.pt', model=model.state_dict())
    note(a.size, 'voice', step=steps, steps=steps, done=True)


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('stage', choices=['language', 'voice'])
    p.add_argument('--size', default='6M', choices=list(SIZES))
    p.add_argument('--tokens', type=float, default=260)
    p.add_argument('--epochs', type=int, default=4)
    p.add_argument('--batch', type=int, default=0)
    p.add_argument('--accumulate', type=int, default=4)
    p.add_argument('--lr', type=float, default=0)
    p.add_argument('--dropout', type=float, default=0.1)
    p.add_argument('--replay', type=float, default=0.2)
    p.add_argument('--fresh', action='store_true')
    args = p.parse_args()
    args.batch = args.batch or (8 if args.stage == 'language' else 12)
    args.lr = args.lr or (6e-4 if args.stage == 'language' else 3e-4)
    torch.manual_seed(1)
    torch.set_float32_matmul_precision('high')
    if DEV == 'cuda':
        torch.cuda.set_per_process_memory_fraction(0.85)  # rather fail than spill into the computer's memory
    (language if args.stage == 'language' else voice)(args)
