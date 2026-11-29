"""Leaf-cluster atlas for the tree leaf cards (2 x 2 cells, 1024 px).

Each cell is one hand-designed, irregular cluster of leaves — puzzle-like
outlines with very different leaf sizes, notches and a few detached leaflets
(like the drawn foliage in the reference, not round "clouds").
Channels (Raw):  R = fill value (0.55 shaded rim, 1.0 lit), G = ink rim, A = coverage.
"""
import os
import qcommon as C
import draw2d as D

INK_W = 0.014

# Cells in local coords (cell spans -0.5..0.5). Lobes: (x, y, r)
CELLS = [
    # A: puzzle cluster with three detached leaflets
    [(-0.12, 0.05, 0.16), (0.10, 0.10, 0.14), (0.00, -0.12, 0.15), (0.20, -0.08, 0.10), (-0.25, -0.10, 0.10),
     (-0.20, 0.22, 0.09), (0.05, 0.27, 0.10), (0.27, 0.15, 0.08), (0.25, -0.25, 0.07), (-0.08, -0.30, 0.08),
     (-0.33, 0.08, 0.07), (0.37, 0.02, 0.06)],
    # B: diagonal spray
    [(-0.28, -0.22, 0.09), (-0.15, -0.12, 0.13), (0.00, 0.00, 0.15), (0.15, 0.10, 0.13), (0.28, 0.22, 0.09),
     (-0.05, -0.22, 0.10), (0.12, -0.10, 0.09), (-0.15, 0.08, 0.10), (0.02, 0.20, 0.10), (0.35, 0.34, 0.065),
     (0.30, -0.05, 0.07)],
    # C: sparse clover with small leaflets around
    [(0.00, 0.15, 0.13), (-0.15, -0.05, 0.13), (0.15, -0.06, 0.12), (0.00, -0.20, 0.09), (-0.25, 0.18, 0.06),
     (0.27, 0.18, 0.08), (0.04, 0.35, 0.065)],
    # D: notched cluster with an inlet on the right
    [(-0.15, 0.00, 0.17), (-0.05, 0.20, 0.13), (0.15, 0.25, 0.11), (-0.05, -0.20, 0.13), (0.15, -0.25, 0.11),
     (-0.32, 0.12, 0.08), (-0.32, -0.14, 0.08), (0.30, 0.30, 0.07), (0.30, -0.30, 0.07)],
]


def build(path=None):
    path = path or os.path.join(C.TEXTURES, "leaf_atlas.png")
    sc = C.fresh_scene("LeafAtlas")
    m_ink = D.mat("tex_ink", (0.0, 1.0, 0.0, 1.0))
    m_fill = D.mat("tex_fill", (0.55, 0.0, 0.0, 1.0))
    m_high = D.mat("tex_high", (1.0, 0.0, 0.0, 1.0))
    for i, lobes in enumerate(CELLS):
        cx = -0.5 + (i % 2)
        cy = 0.5 - (i // 2)
        D.lobes_with_ink(f"leaf{i}", lobes, cx, cy, 0.0, m_ink, m_fill, m_high, INK_W)
    C.setup_ortho_render(sc, 1024, 1024, 2.0, center=(0.0, 0.0), raw=True, samples=32)
    C.render_to(sc, path)
    return path
