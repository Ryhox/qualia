"""Hand-drawn surface texture for the web map (rendered from Blender, sRGB colour):

  grass_ground.png  1024x1024, seamless, ~4 m of meadow: painted brush dabs in
                    the palette greens (the ground shader adds big patches,
                    ink ticks and lighting on top).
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


def build_all():
    return [grass_ground()]
