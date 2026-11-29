"""Hand-drawn surface textures for the web map (rendered from Blender, sRGB colour):

  grass_ground.png  1024x1024, seamless, ~4 m of meadow: painted brush dabs in
                    the palette greens (the ground shader adds big patches,
                    ink ticks and lighting on top).
  wall_stone.png    1024x512, seamless, 2 m x 1 m of old wall: rows of
                    irregular blocks, mortar joints, ink outlines, chips, cracks.
"""
import bpy
import math
import os
from mathutils import Vector
import qcommon as C
import draw2d as D

G_PLASTIC = 1.32471795724474602596


def _r2(k, o1=0.5, o2=0.5):
    a1, a2 = 1.0 / G_PLASTIC, 1.0 / (G_PLASTIC * G_PLASTIC)
    return (o1 + a1 * (k + 1)) % 1.0, (o2 + a2 * (k + 1)) % 1.0


def _flat_mat(name, hex_):
    return D.mat(name, C.hex_lin(hex_) + (1.0,))


# ---------------------------------------------------------------- grass ground
DAB_COLOURS = ["#bfca8f", "#d0d9a4", "#b8c489", "#c4ce95", "#d6dcab", "#b2be84"]


def grass_ground(path=None):
    path = path or os.path.join(C.TEXTURES, "grass_ground.png")
    sc = C.fresh_scene("GrassGroundTex")
    base = _flat_mat("gg_base", "#c8d29a")
    mats = [_flat_mat(f"gg_dab{i}", h) for i, h in enumerate(DAB_COLOURS)]
    D.polygon("gg_bg", [(-0.6, -0.6), (0.6, -0.6), (0.6, 0.6), (-0.6, 0.6)], -0.1, base)
    count = 520
    for k in range(count):
        u, v = _r2(k, 0.21, 0.67)
        ang = math.radians((k * 47.0) % 180.0 - 90.0) * 0.55 + math.radians(75)  # mostly upright strokes
        ln = 0.018 + 0.03 * (((k * 13) % 7) / 6.0)
        wd = ln * (0.32 + 0.18 * ((k * 5) % 3) / 2.0)
        mat = mats[(k * 7) % len(mats)]
        z = 0.0001 * k
        for dx in (-1.0, 0.0, 1.0):
            for dy in (-1.0, 0.0, 1.0):
                cx, cy = u - 0.5 + dx, v - 0.5 + dy
                if not (-0.56 < cx < 0.56 and -0.56 < cy < 0.56):
                    continue
                d = Vector((math.cos(ang), math.sin(ang)))
                pts = [(cx - d.x * ln * 0.5, cy - d.y * ln * 0.5), (cx, cy), (cx + d.x * ln * 0.5, cy + d.y * ln * 0.5)]
                D.stroke(f"gg{k}_{dx}_{dy}", pts, [wd * 0.5, wd, wd * 0.35], z, mat)
    C.setup_ortho_render(sc, 1024, 1024, 1.0, center=(0.0, 0.0), raw=False, samples=24)
    sc.render.film_transparent = False
    C.render_to(sc, path)
    return path


# ---------------------------------------------------------------- wall masonry
# Rows of the wall (bottom to top) in tile units (tile = 2.0 wide x 1.0 high).
# Each row: (height, [block widths...]) — widths sum to 2.0 so the tile repeats.
WALL_ROWS = [
    (0.36, [0.62, 0.48, 0.55, 0.35]),
    (0.30, [0.30, 0.58, 0.44, 0.40, 0.28]),
    (0.34, [0.50, 0.36, 0.66, 0.48]),
]
STONE_COLS = ["#cbc5d3", "#c2bccb", "#d2ccd8", "#bdb6c8", "#c7c1cf", "#d6d0da"]
MORTAR = "#9d97ab"
WALL_INK = "#4a4656"


def _rounded_rect(x0, y0, x1, y1, r, wob, seed, n_corner=5):
    """Hand-cut block outline: rounded corners with a slight wobble."""
    pts = []
    corners = [(x1 - r, y0 + r, -90), (x1 - r, y1 - r, 0), (x0 + r, y1 - r, 90), (x0 + r, y0 + r, 180)]
    k = 0
    for cx, cy, a0 in corners:
        for i in range(n_corner + 1):
            a = math.radians(a0 + 90.0 * i / n_corner)
            w = wob * math.sin(seed * 3.1 + k * 1.7)
            pts.append((cx + (r + w) * math.cos(a), cy + (r + w) * math.sin(a)))
            k += 1
    return pts


def wall_stone(path=None):
    path = path or os.path.join(C.TEXTURES, "wall_stone.png")
    sc = C.fresh_scene("WallTex")
    m_mortar = _flat_mat("ws_mortar", MORTAR)
    m_ink = _flat_mat("ws_ink", WALL_INK)
    m_stones = [_flat_mat(f"ws_stone{i}", h) for i, h in enumerate(STONE_COLS)]
    m_light = _flat_mat("ws_light", "#ddd8e2")
    m_dark = _flat_mat("ws_crack", "#8f889f")
    D.polygon("ws_bg", [(-1.2, -0.6), (1.2, -0.6), (1.2, 0.6), (-1.2, 0.6)], -0.2, m_mortar)
    y = -0.5
    blk = 0
    gap = 0.018
    ink_w = 0.006
    for ri, (h, widths) in enumerate(WALL_ROWS):
        offset = [0.0, 0.27, 0.11][ri]
        x = -1.0 + offset
        for wi, w in enumerate(widths):
            for rep in (-2.0, 0.0, 2.0):     # wrap horizontally so the tile is seamless
                x0, x1 = x + rep + gap, x + w + rep - gap
                y0, y1 = y + gap, y + h - gap
                if x1 < -1.1 or x0 > 1.1:
                    continue
                r = min(0.06, (x1 - x0) * 0.3, (y1 - y0) * 0.3)
                outline = _rounded_rect(x0, y0, x1, y1, r, 0.006, blk + rep)
                D.polygon(f"ws_ink{blk}_{rep}", _rounded_rect(x0 - ink_w, y0 - ink_w, x1 + ink_w, y1 + ink_w, r + ink_w, 0.006, blk + rep), 0.0, m_ink)
                D.polygon(f"ws_st{blk}_{rep}", outline, 0.01, m_stones[blk % len(m_stones)])
                # weathered light top edge and a darker chipped corner on some blocks
                D.polygon(f"ws_hl{blk}_{rep}", [(x0 + r, y1 - 0.035), (x1 - r, y1 - 0.035), (x1 - r * 1.4, y1 - 0.012), (x0 + r * 1.4, y1 - 0.012)], 0.02, m_light)
                if blk % 3 == 1:
                    D.polygon(f"ws_chip{blk}_{rep}", [(x1 - 0.002, y0 + 0.05), (x1 - 0.002, y0 + 0.002), (x1 - 0.07, y0 + 0.002)], 0.03, m_mortar)
                if blk % 4 == 2:   # a hairline crack
                    cx0 = x0 + (x1 - x0) * 0.35
                    D.stroke(f"ws_cr{blk}_{rep}", [(cx0, y1 - 0.01), (cx0 + 0.03, y0 + h * 0.55), (cx0 + 0.012, y0 + h * 0.3)],
                             [0.006, 0.004, 0.002], 0.03, m_dark)
            x += w
            blk += 1
        y += h
    C.setup_ortho_render(sc, 1024, 512, 2.0, center=(0.0, 0.0), raw=False, samples=24)
    sc.render.film_transparent = False
    C.render_to(sc, path)
    return path


# ---------------------------------------------------------------- wall coping (top)
# Long flat cap slabs (tile = 2.0 m along the wall x 1.0 m across), soft moss patches.
CAP_SLABS = [0.55, 0.7, 0.45, 0.3]
MOSS = [(-0.72, 0.12, 0.16, 0.07), (-0.2, -0.18, 0.2, 0.08), (0.35, 0.2, 0.14, 0.06), (0.8, -0.08, 0.18, 0.07),
        (0.05, 0.28, 0.1, 0.05), (-0.95, -0.25, 0.09, 0.05)]


def wall_top(path=None):
    path = path or os.path.join(C.TEXTURES, "wall_top.png")
    sc = C.fresh_scene("WallTopTex")
    m_mortar = _flat_mat("wt_mortar", MORTAR)
    m_ink = _flat_mat("wt_ink", WALL_INK)
    m_slab = [_flat_mat(f"wt_slab{i}", h) for i, h in enumerate(["#d4cfda", "#ccc6d4", "#d9d4de", "#c8c2d1"])]
    m_moss = _flat_mat("wt_moss", "#b8c48c")
    m_moss2 = _flat_mat("wt_moss2", "#c7d09a")
    D.polygon("wt_bg", [(-1.2, -0.6), (1.2, -0.6), (1.2, 0.6), (-1.2, 0.6)], -0.2, m_mortar)
    x = -1.0
    gap, ink_w = 0.016, 0.006
    for i, w in enumerate(CAP_SLABS):
        for rep in (-2.0, 0.0, 2.0):
            x0, x1 = x + rep + gap, x + w + rep - gap
            if x1 < -1.1 or x0 > 1.1:
                continue
            y0, y1 = -0.47, 0.47
            D.polygon(f"wt_ink{i}_{rep}", _rounded_rect(x0 - ink_w, y0 - ink_w, x1 + ink_w, y1 + ink_w, 0.05, 0.004, i + rep), 0.0, m_ink)
            D.polygon(f"wt_sl{i}_{rep}", _rounded_rect(x0, y0, x1, y1, 0.045, 0.004, i + rep), 0.01, m_slab[i % len(m_slab)])
        x += w
    for k, (mx, my, rx, ry) in enumerate(MOSS):
        for rep in (-2.0, 0.0, 2.0):
            cx = mx + rep
            if cx + rx < -1.1 or cx - rx > 1.1:
                continue
            pts = [(cx + rx * math.cos(a) * (1 + 0.18 * math.sin(a * 3 + k)), my + ry * math.sin(a) * (1 + 0.2 * math.cos(a * 4 + k)))
                   for a in [math.tau * j / 28 for j in range(28)]]
            D.polygon(f"wt_moss{k}_{rep}", pts, 0.02, m_moss)
            inner = [(cx - rx * 0.15 + (px - cx) * 0.55, my + ry * 0.12 + (py - my) * 0.55) for px, py in pts]
            D.polygon(f"wt_moss2_{k}_{rep}", inner, 0.03, m_moss2)
    C.setup_ortho_render(sc, 1024, 512, 2.0, center=(0.0, 0.0), raw=False, samples=24)
    sc.render.film_transparent = False
    C.render_to(sc, path)
    return path


# ---------------------------------------------------------------- underside rock
# Horizontal strata (tile = 4 m x 4 m): (thickness, colour) bottom to top, sums to 1.
STRATA = [(0.12, "#c6bfcc"), (0.07, "#b6afc3"), (0.16, "#cdc7d3"), (0.05, "#a9a2b8"), (0.13, "#c2bbca"),
          (0.09, "#d0cad6"), (0.06, "#b1aabf"), (0.14, "#c8c1ce"), (0.08, "#bab3c6"), (0.1, "#ccc5d2")]


def rock_cliff(path=None):
    path = path or os.path.join(C.TEXTURES, "rock_cliff.png")
    sc = C.fresh_scene("RockTex")
    m_line = _flat_mat("rc_line", "#8d869d")
    m_crack = _flat_mat("rc_crack", "#7e7790")
    m_peb = _flat_mat("rc_peb", "#d8d2dd")
    y = -0.5
    for i, (h, hexc) in enumerate(STRATA):
        m = _flat_mat(f"rc_band{i}", hexc)
        n = 48
        top = [(-0.6 + 1.2 * j / n, y + h + 0.012 * math.sin(j * 0.9 + i * 2.1)) for j in range(n + 1)]
        # bands wrap vertically: the last band ends exactly at +0.5
        if i == len(STRATA) - 1:
            top = [(px, 0.5) for px, _ in top]
        D.polygon(f"rc_b{i}", [(-0.6, y - 0.02)] + top + [(0.6, y - 0.02)], 0.001 * i, m)
        D.stroke(f"rc_l{i}", top, [0.004] * len(top), 0.05, m_line, cap=False)
        y += h
    # short vertical cracks and a few pebbles, laid out with the R2 sequence (seamless)
    for k in range(26):
        u, v = _r2(k, 0.31, 0.77)
        for dx in (-1.0, 0.0, 1.0):
            for dy in (-1.0, 0.0, 1.0):
                cx, cy = u - 0.5 + dx, v - 0.5 + dy
                if not (-0.56 < cx < 0.56 and -0.56 < cy < 0.56):
                    continue
                if k % 3 == 0:
                    pts = [(cx + 0.004 * math.sin(j * 1.7 + k), cy - 0.012 * j) for j in range(5)]
                    D.stroke(f"rc_c{k}_{dx}_{dy}", pts, [0.004, 0.0035, 0.003, 0.0025, 0.002], 0.06, m_crack)
                else:
                    r = 0.006 + 0.004 * (k % 4)
                    D.circle(f"rc_p{k}_{dx}_{dy}", cx, cy, r, 0.06, m_peb, segs=16)
    C.setup_ortho_render(sc, 1024, 1024, 1.0, center=(0.0, 0.0), raw=False, samples=24)
    sc.render.film_transparent = False
    C.render_to(sc, path)
    return path


def build_all():
    return [grass_ground(), wall_stone(), wall_top(), rock_cliff()]
