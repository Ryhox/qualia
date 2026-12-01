"""Her language model: a plain GPT decoder, exactly the one web/src/ai/gpt.ts runs.

Pre-norm, learned positions, GELU in its tanh form, tied embedding, heads of
width 64, biases everywhere except the output. Starts from random weights.
"""
import math
from dataclasses import dataclass

import torch
import torch.nn as nn
import torch.nn.functional as F

HEAD = 64


@dataclass
class Config:
    name: str
    vocab: int = 8192
    d: int = 256
    layers: int = 5
    heads: int = 4
    context: int = 2048


SIZES = {
    '60M': Config('60M', d=768, layers=8, heads=12),
    '30M': Config('30M', d=512, layers=8, heads=8),
    '6M': Config('6M', d=256, layers=5, heads=4),
}


class Block(nn.Module):
    def __init__(self, c: Config, dropout: float):
        super().__init__()
        self.heads = c.heads
        self.dropout = dropout
        self.norm1 = nn.LayerNorm(c.d, eps=1e-5)
        self.norm2 = nn.LayerNorm(c.d, eps=1e-5)
        self.qkv = nn.Linear(c.d, 3 * c.d)
        self.proj = nn.Linear(c.d, c.d)
        self.up = nn.Linear(c.d, 4 * c.d)
        self.down = nn.Linear(4 * c.d, c.d)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        b, t, d = x.shape
        q, k, v = (a.view(b, t, self.heads, HEAD).transpose(1, 2) for a in self.qkv(self.norm1(x)).split(d, dim=2))
        drop = self.dropout if self.training else 0.0
        a = F.scaled_dot_product_attention(q, k, v, is_causal=True, dropout_p=drop)
        x = x + F.dropout(self.proj(a.transpose(1, 2).reshape(b, t, d)), drop)
        return x + F.dropout(self.down(F.gelu(self.up(self.norm2(x)), approximate='tanh')), drop)


class GPT(nn.Module):
    def __init__(self, c: Config, dropout: float = 0.0):
        super().__init__()
        self.c = c
        self.embed = nn.Embedding(c.vocab, c.d)
        self.positions = nn.Parameter(torch.zeros(c.context, c.d))
        self.blocks = nn.ModuleList(Block(c, dropout) for _ in range(c.layers))
        self.norm = nn.LayerNorm(c.d, eps=1e-5)
        nn.init.normal_(self.embed.weight, std=0.02)
        nn.init.normal_(self.positions, std=0.02)
        for m in self.modules():
            if isinstance(m, nn.Linear):
                nn.init.normal_(m.weight, std=0.02)
                nn.init.zeros_(m.bias)
        for b in self.blocks:
            for m in (b.proj, b.down):
                nn.init.normal_(m.weight, std=0.02 / math.sqrt(2 * c.layers))

    def forward(self, ids: torch.Tensor, at: int = 0) -> torch.Tensor:
        x = self.embed(ids) + self.positions[at: at + ids.shape[1]]
        for b in self.blocks:
            x = b(x)
        return F.linear(self.norm(x), self.embed.weight)
