"""Hand-modelled stones: box-modelled cages -> subdivision -> sculpted facets,
chips and cracks. Three prop boulders (spawnable) and eight old wall stones.

Blender coordinates (Z up, metres). Ground is z = 0; bottoms sink slightly.
"""
import bpy
import bmesh
import math
from mathutils import Vector
import qcommon as C
import sculpt as S
import studio

STONE_LIT, STONE_SHADE = "#d2cbcc", "#a9a4b6"
WALL_LIT, WALL_SHADE = "#cbc5d3", "#a29db4"


def rect_ring(w, d, z, dx=0.0, dy=0.0, ch=0.3, sx=0.0, sy=0.0):
    """Chamfered rectangle ring (8 verts, CCW from above). sx/sy tilt the ring."""
    hw, hd = w * 0.5, d * 0.5
    cx, cy = hw * (1.0 - ch), hd * (1.0 - ch)
    pts = [(hw, -cy), (hw, cy), (cx, hd), (-cx, hd), (-hw, cy), (-hw, -cy), (-cx, -hd), (cx, -hd)]
    return [(x + dx, y + dy, z + x * sx + y * sy) for x, y in pts]


# ------------------------------------------------------------- prop boulders
# rings: list of rings; each ring a list of (x, y, z) CCW from above
PROPS = {
    "stone_round": dict(
        rings=[
            [(0.50, 0.02, -0.06), (0.26, 0.38, -0.06), (-0.24, 0.37, -0.06), (-0.52, 0.00, -0.06), (-0.26, -0.36, -0.06), (0.25, -0.37, -0.06)],
            [(0.53, 0.03, 0.18), (0.28, 0.41, 0.19), (-0.26, 0.40, 0.21), (-0.52, 0.02, 0.22), (-0.28, -0.39, 0.20), (0.28, -0.39, 0.18)],
            [(0.27, 0.02, 0.40), (0.12, 0.24, 0.44), (-0.22, 0.25, 0.47), (-0.38, 0.00, 0.46), (-0.20, -0.22, 0.45), (0.14, -0.22, 0.41)],
        ],
        crease_bottom=0.9, crease_top=0.0,
        grabs=[((-0.12, 0.00, 0.47), 0.32, (0.00, 0.00, 0.05))],
        flats=[((0.47, -0.20, 0.20), (0.80, -0.55, 0.15), 0.26, 0.7)],
        chips=[],
        cracks=[([(0.14, -0.33, 0.25), (0.08, -0.14, 0.42), (0.12, 0.06, 0.46), (0.06, 0.22, 0.43)], 0.035, 0.022)],
        pits=0.002,
    ),
    "stone_flat": dict(
        rings=[
            [(0.56, 0.05, -0.05), (0.30, 0.42, -0.05), (-0.28, 0.40, -0.05), (-0.56, -0.02, -0.05), (-0.30, -0.40, -0.05), (0.28, -0.42, -0.05)],
            [(0.53, 0.05, 0.19), (0.29, 0.39, 0.23), (-0.26, 0.38, 0.29), (-0.53, -0.02, 0.30), (-0.29, -0.38, 0.27), (0.27, -0.39, 0.21)],
            [(0.36, 0.04, 0.25), (0.18, 0.26, 0.29), (-0.18, 0.25, 0.34), (-0.36, -0.02, 0.35), (-0.18, -0.25, 0.33), (0.18, -0.26, 0.27)],
        ],
        crease_bottom=0.9, crease_top=0.35,
        grabs=[],
        flats=[((-0.05, 0.00, 0.35), (0.10, 0.00, 1.00), 0.45, 0.6)],
        chips=[((0.43, 0.30, 0.18), (0.62, 0.62, 0.48))],
        cracks=[([(-0.42, 0.10, 0.32), (-0.15, 0.04, 0.34), (0.05, 0.12, 0.31)], 0.03, 0.018)],
        pits=0.002,
    ),
    "stone_small": dict(
        rings=[
            [(0.25, 0.00, -0.04), (0.13, 0.20, -0.04), (-0.12, 0.20, -0.04), (-0.25, 0.00, -0.04), (-0.12, -0.19, -0.04), (0.13, -0.20, -0.04)],
            [(0.27, 0.01, 0.15), (0.14, 0.22, 0.16), (-0.13, 0.21, 0.17), (-0.24, 0.01, 0.16), (-0.12, -0.20, 0.16), (0.14, -0.21, 0.15)],
            [(0.17, 0.02, 0.30), (0.10, 0.11, 0.31), (-0.03, 0.10, 0.30), (-0.08, 0.00, 0.28), (-0.03, -0.10, 0.29), (0.10, -0.11, 0.31)],
        ],
        crease_bottom=0.9, crease_top=0.0,
        grabs=[((0.06, 0.00, 0.31), 0.18, (0.02, 0.00, 0.03))],
        flats=[((-0.22, 0.02, 0.12), (-1.0, 0.1, 0.2), 0.16, 0.8)],
        chips=[],
        cracks=[],
        pits=0.002,
    ),
}

# ---------------------------------------------------------------- wall stones
# rings via rect_ring(w, d, z, dx, dy, chamfer)
WALL = {
    "ws_tall_a": dict(
        rings=[rect_ring(1.00, 0.66, -0.15), rect_ring(1.04, 0.68, 0.50, 0.02),
               rect_ring(0.96, 0.62, 1.10, 0.05, 0.01, 0.35), rect_ring(0.80, 0.50, 1.38, 0.07, 0.0, 0.3, sx=-0.16, sy=0.05)],
        crease_bottom=0.6, crease_top=0.75,
        grabs=[((0.25, 0.0, 1.40), 0.30, (0.0, 0.0, 0.05))],
        flats=[((0.0, -0.33, 0.70), (0.0, -1.0, 0.0), 0.50, 0.5)],
        chips=[((-0.38, -0.22, 1.30), (-0.6, -0.5, 0.65)), ((0.44, 0.26, 0.15), (0.7, 0.6, -0.4))],
        cracks=[([(0.10, -0.36, 0.20), (0.18, -0.35, 0.55), (0.12, -0.34, 0.85), (0.22, -0.31, 1.15)], 0.05, 0.045)],
        pits=0.003,
    ),
    "ws_tall_b": dict(
        rings=[rect_ring(0.82, 0.60, -0.15), rect_ring(0.86, 0.62, 0.45),
               rect_ring(0.80, 0.58, 0.95, -0.03, 0.0, 0.35), rect_ring(0.62, 0.46, 1.20, -0.06, 0.02, 0.35, sx=0.22)],
        crease_bottom=0.6, crease_top=0.75,
        grabs=[],
        flats=[((0.42, 0.0, 0.60), (1.0, 0.0, 0.05), 0.40, 0.6)],
        chips=[((0.30, 0.22, 1.10), (0.5, 0.6, 0.6)), ((-0.36, -0.24, 1.0), (-0.6, -0.55, 0.55))],
        cracks=[([(-0.42, -0.10, 0.30), (-0.43, 0.05, 0.62), (-0.40, 0.12, 0.90)], 0.045, 0.04)],
        pits=0.003,
    ),
    "ws_mid_a": dict(
        rings=[rect_ring(1.40, 0.74, -0.15, 0, 0, 0.25), rect_ring(1.44, 0.76, 0.40, 0, 0, 0.25),
               rect_ring(1.34, 0.70, 0.78, 0, 0, 0.30), rect_ring(1.15, 0.58, 0.92, 0.04, 0, 0.3, sx=0.08, sy=-0.06)],
        crease_bottom=0.6, crease_top=0.75,
        grabs=[((-0.45, 0.0, 0.92), 0.35, (0.0, 0.0, 0.04))],
        flats=[],
        chips=[((0.62, -0.30, 0.82), (0.55, -0.55, 0.6)), ((-0.66, 0.30, 0.20), (-0.6, 0.7, -0.2))],
        cracks=[([(-0.10, -0.39, 0.10), (-0.05, -0.38, 0.40), (0.08, -0.37, 0.70)], 0.05, 0.042),
                ([(-0.30, -0.20, 0.93), (-0.10, 0.00, 0.94), (-0.15, 0.22, 0.92)], 0.03, 0.02)],
        pits=0.003,
    ),
    "ws_mid_b": dict(
        rings=[rect_ring(1.20, 0.70, -0.15), rect_ring(1.22, 0.72, 0.35),
               rect_ring(1.10, 0.66, 0.66, -0.04, 0, 0.35), rect_ring(0.92, 0.52, 0.78, -0.06, 0, 0.3, sx=-0.18)],
        crease_bottom=0.6, crease_top=0.75,
        grabs=[((0.40, 0.0, 0.78), 0.40, (0.0, 0.0, -0.10))],   # slanted, weathered top
        flats=[((0.0, 0.36, 0.40), (0.0, 1.0, 0.0), 0.45, 0.5)],
        chips=[((0.50, -0.30, 0.62), (0.55, -0.6, 0.6))],
        cracks=[([(0.35, -0.36, 0.15), (0.30, -0.36, 0.45)], 0.045, 0.04)],
        pits=0.003,
    ),
    "ws_low_a": dict(
        rings=[rect_ring(1.60, 0.80, -0.12, 0, 0, 0.25), rect_ring(1.62, 0.82, 0.25, 0, 0, 0.25),
               rect_ring(1.45, 0.70, 0.48, 0.03, 0, 0.28, sx=0.06, sy=0.08)],
        crease_bottom=0.6, crease_top=0.75,
        grabs=[((-0.40, 0.0, 0.50), 0.40, (0.0, 0.0, 0.05))],
        flats=[],
        chips=[((0.74, 0.30, 0.42), (0.6, 0.5, 0.6))],
        cracks=[([(-0.55, -0.20, 0.49), (-0.35, -0.02, 0.52), (-0.42, 0.20, 0.50)], 0.035, 0.022)],
        pits=0.003,
    ),
    "ws_low_b": dict(
        rings=[rect_ring(1.10, 0.70, -0.12), rect_ring(1.12, 0.72, 0.22), rect_ring(0.95, 0.60, 0.44, -0.02, 0, 0.3, sx=-0.12)],
        crease_bottom=0.6, crease_top=0.75,
        grabs=[],
        flats=[((0.0, -0.35, 0.22), (0.0, -1.0, 0.1), 0.40, 0.5)],
        chips=[((-0.48, -0.26, 0.40), (-0.55, -0.55, 0.6)), ((0.45, 0.28, 0.36), (0.5, 0.6, 0.65))],
        cracks=[],
        pits=0.003,
    ),
    "ws_cap_a": dict(
        rings=[rect_ring(0.92, 0.60, 0.00, 0, 0, 0.35), rect_ring(0.96, 0.62, 0.18, 0, 0, 0.35),
               rect_ring(0.80, 0.50, 0.34, 0.02, 0, 0.32, sx=0.1)],
        crease_bottom=0.7, crease_top=0.75,
        grabs=[],
        flats=[],
        chips=[((0.40, 0.25, 0.30), (0.6, 0.6, 0.5))],
        cracks=[([(-0.25, -0.31, 0.06), (-0.20, -0.30, 0.26)], 0.03, 0.02)],
        pits=0.003,
    ),
    "ws_cap_b": dict(
        rings=[rect_ring(0.72, 0.55, 0.00, 0, 0, 0.40), rect_ring(0.74, 0.56, 0.15, 0, 0, 0.40),
               rect_ring(0.60, 0.44, 0.30, -0.02, 0, 0.36, sy=0.12)],
        crease_bottom=0.7, crease_top=0.75,
        grabs=[((0.10, 0.0, 0.30), 0.25, (0.0, 0.0, 0.03))],
        flats=[],
        chips=[((-0.30, 0.2, 0.26), (-0.6, 0.6, 0.55))],
        cracks=[],
        pits=0.003,
    ),
}


def build_stone(name, d, mat):
    rings = d["rings"]
    n = len(rings[0])
    verts = [Vector(p) for ring in rings for p in ring]
    faces = [tuple(reversed(range(n)))]
    for k in range(len(rings) - 1):
        for i in range(n):
            a, b = k * n + i, k * n + (i + 1) % n
            faces.append((a, b, (k + 1) * n + (i + 1) % n, (k + 1) * n + i))
    top = len(rings) - 1
    faces.append(tuple(top * n + i for i in range(n)))
    bm = bmesh.new()
    bv = [bm.verts.new(v) for v in verts]
    for f in faces:
        bm.faces.new([bv[i] for i in f])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    cl = bm.edges.layers.float.get("crease_edge") or bm.edges.layers.float.new("crease_edge")
    for e in bm.edges:
        zs = [v.co.z for v in e.verts]
        idx = [bv.index(v) for v in e.verts]
        if all(i < n for i in idx):
            e[cl] = d["crease_bottom"]
        elif all(i >= top * n for i in idx):
            e[cl] = d["crease_top"]
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    C.link(ob)
    sub = ob.modifiers.new("sub", "SUBSURF")
    sub.levels = 3
    sub.render_levels = 3
    C.apply_modifiers(ob)
    # sculpt passes
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    for c, r, dl in d["grabs"]:
        S.grab(bm, c, r, dl)
    for c, nrm, r, s in d["flats"]:
        S.flatten_plane(bm, c, nrm, r, s)
    for co, no in d["chips"]:
        S.chip(bm, co, no)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    S.smooth(bm, 1, 0.25)
    for path, w, dep in d["cracks"]:
        S.groove(bm, path, w, dep)
    S.surface_noise(bm, d["pits"], 9.0, seed=len(name))
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.shade_smooth()
    ob.data.materials.append(mat)
    return ob


def _ground_occluder():
    me = bpy.data.meshes.new("_ground_occ")
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=2, y_segments=2, size=4.0)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("_ground_occ", me)
    C.link(ob)
    return ob


def bake_data(objs):
    occ = _ground_occluder()
    for ob in objs:
        saved = ob.location.copy()
        ob.location = (0.0, 0.0, 0.0)
        bpy.context.view_layer.update()
        ao = C.bake_vertex_ao([ob], rays=16, dist=0.8, extra_occluders=[occ])[ob.name]
        C.set_color_attr(ob.data, "Data", [(a, 0.0, 0.0, 1.0) for a in ao])
        ob.location = saved
    bpy.data.objects.remove(occ, do_unlink=True)


def build():
    sc = C.fresh_scene("Rocks")
    studio.setup(sc)
    m_stone = C.material("stone", STONE_LIT)
    m_wall = C.material("wallstone", WALL_LIT)
    props = [build_stone(k, v, m_stone) for k, v in PROPS.items()]
    walls = [build_stone(k, v, m_wall) for k, v in WALL.items()]
    bake_data(props + walls)
    studio.toon_preview(m_stone, STONE_LIT, STONE_SHADE)
    studio.toon_preview(m_wall, WALL_LIT, WALL_SHADE)
    # preview layout: props in front row, wall stones behind
    for i, ob in enumerate(props):
        ob.location = (-1.6 + i * 1.5, -1.4, 0.0)
    for i, ob in enumerate(walls):
        ob.location = (-5.25 + i * 1.5, 1.0, 0.0)
    info = {ob.name: len(ob.data.polygons) for ob in props + walls}
    return info
