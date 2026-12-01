"""Writes a trained model for the browser (the format web/src/ai/load.ts reads).

    python export_weights.py --size 6M --bits 8 [--stage voice]

File: 'QGPT', length of the header (uint32), header (JSON, padded with spaces
to a multiple of 4), then for every array in a fixed order its bytes.
Matrices are small integers with one scale per row (and a bias per row).
Also lists it in models.json, and writes data/reference.json: what PyTorch computes with exactly these
rounded weights, for web/tests/gpt.ts.
"""
import argparse
import hashlib
import json
import struct
from pathlib import Path

import numpy as np
import torch

from model import GPT, SIZES
from tokenizer import load

ROOT = Path(__file__).parent
MODELS = ROOT.parent / 'web' / 'public' / 'models'


def quantize(w: np.ndarray, bits: int) -> tuple[np.ndarray, np.ndarray]:
    """Row by row: integers, and the scale per row (the true value of 1)."""
    top = 127 if bits == 8 else 7
    best_scale = np.abs(w).max(axis=1, keepdims=True) / top
    best_scale[best_scale == 0] = 1
    if bits == 4:
        # a bit of clipping is often better than coarse steps
        best = np.full((len(w), 1), np.inf)
        full = best_scale.copy()
        for part in np.linspace(0.5, 1.0, 26):
            s = full * part
            e = ((np.clip(np.round(w / s), -8, 7) * s - w) ** 2).sum(axis=1, keepdims=True)
            better = e < best
            best = np.where(better, e, best)
            best_scale = np.where(better, s, best_scale)
    low = -127 if bits == 8 else -8
    return np.clip(np.round(w / best_scale), low, top).astype(np.int8), best_scale.astype(np.float32)


def pack(q: np.ndarray, bits: int) -> bytes:
    flat = q.reshape(-1)
    if bits == 8:
        return flat.tobytes()
    u = (flat + 8).astype(np.uint8).reshape(-1, 8)
    return (u[:, :4] | (u[:, 4:] << 4)).tobytes()  # low nibbles of the 4 bytes first


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument('--size', default='6M', choices=list(SIZES))
    p.add_argument('--bits', type=int, default=8, choices=[4, 8])
    p.add_argument('--stage', default='voice')
    a = p.parse_args()
    c = SIZES[a.size]
    model = GPT(c)
    model.load_state_dict(torch.load(ROOT / 'checkpoints' / f'{a.size}_{a.stage}_done.pt', map_location='cpu')['model'])
    model.eval()
    chunks: list[bytes] = []

    @torch.no_grad()
    def matrix(weight: torch.Tensor, bias: torch.Tensor | None) -> None:
        w = weight.numpy()
        q, s = quantize(w, a.bits)
        chunks.append(pack(q, a.bits))
        pairs = np.zeros((len(w), 2), dtype=np.float32)
        # the engines read an 8-bit weight of 127 as 1
        pairs[:, 0] = s[:, 0] * (127 if a.bits == 8 else 1)
        if bias is not None:
            pairs[:, 1] = bias.numpy()
        chunks.append(pairs.tobytes())
        weight.copy_(torch.from_numpy(q.astype(np.float32) * s))

    def norm(n: torch.nn.LayerNorm) -> None:
        chunks.append(np.stack([n.weight.detach().numpy(), n.bias.detach().numpy()], axis=1).astype(np.float32).tobytes())

    matrix(model.embed.weight.data, None)
    chunks.append(model.positions.detach().numpy().astype(np.float32).tobytes())
    for b in model.blocks:
        norm(b.norm1)
        norm(b.norm2)
        for m in (b.qkv, b.proj, b.up, b.down):
            matrix(m.weight.data, m.bias.data)
    norm(model.norm)

    head = json.dumps({'name': c.name, 'vocab': c.vocab, 'd': c.d, 'layers': c.layers, 'heads': c.heads, 'context': c.context, 'bits': a.bits}).encode()
    head += b' ' * (-len(head) % 4)
    out = MODELS / f'model-{c.name.lower()}.bin'
    with out.open('wb') as f:
        f.write(b'QGPT' + struct.pack('<I', len(head)) + head)
        for x in chunks:
            f.write(x)
    # which models there are; the id changes with the weights, so browsers fetch them again
    listing = MODELS / 'models.json'
    known = json.loads(listing.read_text('utf8')) if listing.exists() else {}
    known[c.name] = {'file': out.name, 'bytes': out.stat().st_size, 'id': hashlib.sha256(out.read_bytes()).hexdigest()[:12]}
    listing.write_text(json.dumps(known, indent=1), 'utf8')
    print(f'{out.name}: {out.stat().st_size / 1e6:.1f} MB, {a.bits} bit')

    tok = load()
    prompt = '[memory] cactus: sharp. it hurt me.\n[state] fear: medium, time: day, sees: cactus\n[you] do you want to touch it again?\n[her]'
    ids = tok.encode(prompt).ids
    with torch.no_grad():
        logits = model(torch.tensor([ids]))[0, -1].numpy()
    (ROOT / 'data' / 'reference.json').write_text(json.dumps({'prompt': prompt, 'ids': ids, 'logits': [round(float(v), 5) for v in logits]}), 'utf8')


if __name__ == '__main__':
    main()
