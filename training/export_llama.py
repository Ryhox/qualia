"""Writes the fine-tuned ready-made model (finetune.py) for the browser, in the format
web/src/ai/load.ts reads ('QGPT', header, arrays), with "arch": "llama".

    python export_llama.py [--bits 8] [--check]

Order of the arrays: embedding (also the output), then per layer: norm1, norm2
(weight and 0, interleaved), qkv (q rows, then k, then v), proj, up (gate rows,
then up rows), down; then the last norm. Matrices: small integers, one scale per row.
Also writes the tokenizer (qualia-tokenizer.json), the manifest entry, and
data/reference_llama.json (what PyTorch computes with exactly these rounded
weights) for web/tests/llama.ts.
--check: held-out loss of the rounded model next to the full one.
"""
import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

import numpy as np
import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

from export_weights import pack, quantize

ROOT = Path(__file__).parent
SOURCE = ROOT / 'data/pretrained/qualia-135M'
MODELS = ROOT.parent / 'web' / 'public' / 'models'
NAME = '135M'
CONTEXT = 4096
PART = 40 * 1024 * 1024


def tokenizer_data(path: Path) -> dict:
    """The tokenizer as web/src/ai/tokenizer.ts reads it: every token by id, which are special, merges as id pairs."""
    raw = json.loads((path / 'tokenizer.json').read_text('utf8'))
    model = raw['model']
    assert model['type'] == 'BPE' and not model.get('byte_fallback')
    pre = raw['pre_tokenizer']
    steps = pre['pretokenizers'] if pre['type'] == 'Sequence' else [pre]
    kinds = [p['type'] for p in steps]
    assert kinds in (['Digits', 'ByteLevel'], ['ByteLevel']), kinds
    assert all(p.get('use_regex', True) and not p.get('add_prefix_space') for p in steps if p['type'] == 'ByteLevel')
    digits = kinds[0] == 'Digits'
    assert not digits or steps[0]['individual_digits']
    assert raw['normalizer'] is None
    vocab = dict(model['vocab'])
    special = []
    for t in raw['added_tokens']:
        vocab[t['content']] = t['id']
        special.append(t['content'])
    tokens = [''] * (max(vocab.values()) + 1)
    for t, i in vocab.items():
        tokens[i] = t
    merges = []
    for m in model['merges']:
        a, b = m.split(' ') if isinstance(m, str) else m
        merges += [vocab[a], vocab[b]]
    return {
        'ordered': True,
        'digits': digits,
        'special': special,
        # the expression of the ByteLevel pre-tokenizer (GPT-2's)
        'split': r"'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+",
        'vocab': tokens,
        'merges': merges,
    }


def main() -> None:
    sys.stdout.reconfigure(encoding='utf8')
    p = argparse.ArgumentParser()
    p.add_argument('--bits', type=int, default=8, choices=[4, 8])
    p.add_argument('--check', action='store_true')
    p.add_argument('--size', default='135M', choices=['135M', '360M'])
    a = p.parse_args()
    global SOURCE, NAME
    NAME = a.size
    SOURCE = ROOT / f'data/pretrained/qualia-{NAME}'
    tok = AutoTokenizer.from_pretrained(SOURCE)
    model = AutoModelForCausalLM.from_pretrained(SOURCE, dtype=torch.float32, use_kernels=False).eval()
    cfg = model.config
    assert cfg.tie_word_embeddings and cfg.head_dim == 64 if hasattr(cfg, 'head_dim') else True
    chunks: list[bytes] = []

    @torch.no_grad()
    def matrix(weight: torch.Tensor) -> None:
        w = weight.numpy()
        q, s = quantize(w, a.bits)
        chunks.append(pack(q, a.bits))
        pairs = np.zeros((len(w), 2), dtype=np.float32)
        pairs[:, 0] = s[:, 0] * (127 if a.bits == 8 else 1)
        chunks.append(pairs.tobytes())
        weight.copy_(torch.from_numpy(q.astype(np.float32) * s))

    def norm(weight: torch.Tensor) -> None:
        w = weight.detach().numpy()
        chunks.append(np.stack([w, np.zeros_like(w)], axis=1).astype(np.float32).tobytes())

    with torch.no_grad():
        full = None
        if a.check:
            import finetune
            chats = finetune.all_chats()
            _, test = finetune.split(chats)
            model.cuda()
            full = finetune.held_out_loss(model, tok, test)
            model.cpu()
        inner = model.model
        matrix(inner.embed_tokens.weight.data)
        for layer in inner.layers:
            at, mlp = layer.self_attn, layer.mlp
            norm(layer.input_layernorm.weight)
            norm(layer.post_attention_layernorm.weight)
            qkv = torch.cat([at.q_proj.weight, at.k_proj.weight, at.v_proj.weight]).clone()
            matrix(qkv)
            q, k, v = qkv.split([at.q_proj.weight.shape[0], at.k_proj.weight.shape[0], at.v_proj.weight.shape[0]])
            at.q_proj.weight.copy_(q)
            at.k_proj.weight.copy_(k)
            at.v_proj.weight.copy_(v)
            matrix(at.o_proj.weight.data)
            up = torch.cat([mlp.gate_proj.weight, mlp.up_proj.weight]).clone()
            matrix(up)
            g, u = up.split(mlp.gate_proj.weight.shape[0])
            mlp.gate_proj.weight.copy_(g)
            mlp.up_proj.weight.copy_(u)
            matrix(mlp.down_proj.weight.data)
        norm(inner.norm.weight)
        if a.check:
            model.cuda()
            rounded = finetune.held_out_loss(model, tok, test)
            model.cpu()
            print(f'held-out loss: full {full:.4f}, {a.bits} bit {rounded:.4f}')

    config = {
        'arch': 'llama', 'name': NAME, 'vocab': cfg.vocab_size, 'd': cfg.hidden_size, 'layers': cfg.num_hidden_layers,
        'heads': cfg.num_attention_heads, 'kvHeads': cfg.num_key_value_heads, 'ffn': cfg.intermediate_size,
        'context': CONTEXT, 'bits': a.bits, 'ropeTheta': cfg.rope_parameters['rope_theta'] if hasattr(cfg, 'rope_parameters') and cfg.rope_parameters else cfg.rope_theta,
        'eps': cfg.rms_norm_eps,
    }
    head = json.dumps(config).encode()
    head += b' ' * (-len(head) % 4)
    data = b'QGPT' + struct.pack('<I', len(head)) + head + b''.join(chunks)
    out = MODELS / f'qualia-{NAME.lower()}.bin'
    for old in MODELS.glob(out.name + '*'):
        old.unlink()
    # in parts: no file of the site (or of git) may be too large
    parts = [data[i : i + PART] for i in range(0, len(data), PART)]
    for i, part in enumerate(parts):
        (MODELS / f'{out.name}.{i}').write_bytes(part)
    tdata = tokenizer_data(SOURCE)
    tfile = MODELS / 'qualia-tokenizer.json'
    tfile.write_text(json.dumps(tdata, ensure_ascii=False, separators=(',', ':')), 'utf8')
    extra = json.loads((SOURCE / 'qualia.json').read_text('utf8'))
    entry = {
        'file': out.name, 'parts': len(parts), 'bytes': len(data), 'id': hashlib.sha256(data).hexdigest()[:12],
        'tokenizer': tfile.name, 'format': 'chat', 'system': extra['system'],
    }
    # the other ready-made sizes stay (the browser takes the largest that is fast enough); the smallest first
    manifest_file = MODELS / 'models.json'
    old = json.loads(manifest_file.read_text('utf8')) if manifest_file.exists() else {}
    manifest = {k: v for k, v in old.items() if v.get('format') == 'chat' and k != NAME}
    manifest[NAME] = entry
    manifest = dict(sorted(manifest.items(), key=lambda kv: int(kv[0].rstrip('M'))))
    manifest_file.write_text(json.dumps(manifest, indent=1), 'utf8')
    print(f'{out.name}: {len(data) / 1e6:.1f} MB in {len(parts)} parts, {a.bits} bit; {config}')

    # what the browser engines must compute
    prompt = '<|im_start|>system\n' + extra['system'] + '<|im_end|>\n<|im_start|>memory\ncactus: sharp. it hurt me.<|im_end|>\n<|im_start|>state\nfear: medium, time: day, doing: standing, sees: cactus (close)<|im_end|>\n<|im_start|>user\ndo you want to touch it again? 42<|im_end|>\n<|im_start|>assistant\n'
    ids = tok.encode(prompt, add_special_tokens=False)
    with torch.no_grad():
        logits = model(torch.tensor([ids])).logits[0].numpy()
    texts = [prompt, 'Hello  world!\n\n  123 4567 ok?? don\'t   STOP. Ünïcödé 😀 tabs\tand  spaces   ', ' grass?', 'lol what', "i'm   tired 2day..."]
    (ROOT / 'data' / ('reference_llama.json' if NAME == '135M' else f'reference_llama_{NAME}.json')).write_text(json.dumps({
        'ids': ids,
        # the last token, and one in the middle, as the cache must give the same
        'last': [round(float(v), 4) for v in logits[-1]],
        'middle': {'at': len(ids) // 2, 'logits': [round(float(v), 4) for v in logits[len(ids) // 2]]},
        'texts': [{'text': t, 'ids': tok.encode(t, add_special_tokens=False)} for t in texts],
    }), 'utf8')


if __name__ == '__main__':
    main()
