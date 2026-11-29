"""Hand-drawn 2D textures rendered from Blender as crisp vector shapes.

All are channel-encoded (Raw view) so the web shaders can recolour them for the
day/night cycle:
  grass_tufts.png  (1024x256, 4 tufts)  R = blade fill value, G = ink, A = coverage
  ground_ticks.png (1024x1024, tileable) R = light stroke, B = dark stroke, G = ink, A
"""
import bpy
import math
import os
from mathutils import Vector
import qcommon as C
import draw2d as D

INK = (0.0, 1.0, 0.0, 1.0)


# ---------------------------------------------------------------- grass tufts
# blade: (angle° from vertical, +right), length (cell units), bend°, base x offset
TUFTS = [
    [(-32, 0.55, 18, -0.05), (-14, 0.80, 10, -0.02), (2, 0.95, 6, 0.0), (16, 0.75, 12, 0.02), (34, 0.50, 18, 0.05)],
    [(-18, 0.70, 10, -0.03), (0, 0.98, 6, 0.0), (20, 0.65, 12, 0.03)],
    [(-45, 0.35, 15, -0.07), (-25, 0.50, 12, -0.04), (-8, 0.60, 8, -0.01), (10, 0.55, 8, 0.02), (28, 0.45, 12, 0.05), (48, 0.30, 15, 0.08)],
    [(8, 0.80, 14, 0.0), (22, 0.65, 16, 0.03), (36, 0.45, 18, 0.06), (-10, 0.55, 10, -0.03)],
]


def _blade_path(bx, by, angle, length, bend, n=8):
    sgn = 1.0 if angle >= 0 else -1.0
    pts = [(bx, by)]
    x, y = bx, by
    step = length / (n - 1)
    for i in range(1, n):
        t = i / (n - 1)
        th = math.radians(90.0 - angle - sgn * bend * t)
        x += math.cos(th) * step
        y += math.sin(th) * step
        pts.append((x, y))
    return pts


def grass_tufts(path=None):
    path = path or os.path.join(C.TEXTURES, "grass_tufts.png")
    sc = C.fresh_scene("GrassTex")
    m_ink = D.mat("tex_ink", INK)
    m_back = D.mat("tex_fill_back", (0.72, 0.0, 0.0, 1.0))
    m_front = D.mat("tex_fill_front", (1.0, 0.0, 0.0, 1.0))
    ink_w = 0.022
    for ci, blades in enumerate(TUFTS):
        cx = -1.5 + ci
        # draw side blades first (they sit behind), the tallest last
        order = sorted(range(len(blades)), key=lambda k: blades[k][1])
        for rank, k in enumerate(order):
            ang, ln, bend, off = blades[k]
            pts = _blade_path(cx + off, -0.02, ang, ln, bend)
            n = len(pts)
            widths = [0.075 * (1.0 - i / (n - 1)) ** 0.85 + 0.004 for i in range(n)]
            z = rank * 0.02
            D.stroke(f"t{ci}_{k}_ink", pts, [w + 2 * ink_w for w in widths], z, m_ink, cap=False)
            D.stroke(f"t{ci}_{k}_fill", pts, widths, z + 0.01, m_front if rank >= len(order) - 2 else m_back, cap=False)
    C.setup_ortho_render(sc, 1024, 256, 4.0, center=(0.0, 0.5), raw=True, samples=32)
    C.render_to(sc, path)
    return path


# ---------------------------------------------------------------- ground ticks
# Small ink marks like the ones scattered on the ground in the reference.
GLYPHS = [
    # (polyline points in glyph units, ink?)  — "ʌʌ", "\|/", "~", "ʌ", "/"
    [[(-0.5, 0.0), (-0.3, 0.45), (-0.12, 0.05), (0.08, 0.5), (0.3, 0.02)]],
    [[(-0.3, 0.0), (-0.42, 0.42)], [(0.0, 0.0), (0.02, 0.55)], [(0.28, 0.0), (0.42, 0.4)]],
    [[(-0.45, 0.1), (-0.2, 0.22), (0.05, 0.08), (0.3, 0.2), (0.45, 0.12)]],
    [[(-0.25, 0.0), (0.0, 0.45), (0.22, 0.0)]],
    [[(-0.1, 0.0), (0.15, 0.4)], [(0.1, 0.0), (0.32, 0.3)]],
]


def ground_ticks(path=None):
    path = path or os.path.join(C.TEXTURES, "ground_ticks.png")
    sc = C.fresh_scene("TicksTex")
    m_ink = D.mat("tex_ink", INK)
    m_light = D.mat("tex_light", (1.0, 0.0, 0.0, 1.0))
    m_dark = D.mat("tex_dark", (0.0, 0.0, 1.0, 1.0))
    g = 1.32471795724474602596  # plastic number -> R2 sequence (no visible rows)
    a1, a2 = 1.0 / g, 1.0 / (g * g)
    count = 46
    idx = 0
    for k in range(count):
        # low-discrepancy layout (golden-ratio lattice): even, never clumpy
        u = (0.5 + a1 * (k + 1)) % 1.0
        v = (0.5 + a2 * (k + 1)) % 1.0
        glyph = GLYPHS[(k * 3) % len(GLYPHS)]
        size = 0.028 + 0.012 * ((k * 7) % 5) / 4
        kind = k % 6
        mat = m_ink if kind < 4 else (m_light if kind == 4 else m_dark)
        width = 0.0032 if mat is m_ink else 0.006
        for dx in (-1.0, 0.0, 1.0):
            for dy in (-1.0, 0.0, 1.0):
                cx, cy = u + dx - 0.5, v + dy - 0.5
                if not (-0.56 < cx < 0.56 and -0.56 < cy < 0.56):
                    continue
                for line in glyph:
                    pts = [(cx + px * size, cy + py * size) for px, py in line]
                    widths = [width * (1.0 - 0.5 * i / max(len(pts) - 1, 1)) for i in range(len(pts))]
                    D.stroke(f"tk{idx}", pts, widths, 0.01 * (mat is m_ink), mat)
                    idx += 1
    C.setup_ortho_render(sc, 1024, 1024, 1.0, center=(0.0, 0.0), raw=True, samples=32)
    C.render_to(sc, path)
    return path


def build_all():
    return [grass_tufts(), ground_ticks()]
