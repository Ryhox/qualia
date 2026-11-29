"""Hero tree (broad, Ghibli-style): hand-authored branch skeleton + sculpted canopy.

Blender coordinates (Z up, metres). Ground is z = 0; the trunk sinks 0.45 m below.
"""
import bpy
import bmesh
import math
from mathutils import Vector, Matrix
import qcommon as C
import sculpt as S
import studio

NAME = "tree_broad"

BARK_LIT, BARK_SHADE = "#a88a6a", "#7b6a60"
LEAF_LIT, LEAF_SHADE = "#c3d39a", "#7f9a7c"

# ------------------------------------------------------------------ skeleton
# node: (x, y, z, radius)
NODES = {
    # trunk (thick, slightly leaning, like the reference)
    "t0": (0.00, 0.00, -0.45, 0.37),
    "t1": (0.00, 0.00, 0.10, 0.36),
    "t2": (0.03, 0.02, 0.62, 0.29),
    "t3": (0.08, 0.00, 1.15, 0.26),
    "t4": (0.12, -0.03, 1.65, 0.24),
    "t5": (0.16, -0.04, 2.15, 0.225),
    "t6": (0.20, -0.02, 2.55, 0.21),
    # root flare (five buttress roots)
    "r1a": (0.46, 0.13, 0.02, 0.19), "r1b": (0.86, 0.24, -0.16, 0.085),
    "r2a": (0.05, 0.48, 0.02, 0.17), "r2b": (0.07, 0.88, -0.17, 0.080),
    "r3a": (-0.46, 0.17, 0.02, 0.18), "r3b": (-0.84, 0.33, -0.15, 0.085),
    "r4a": (-0.30, -0.39, 0.02, 0.17), "r4b": (-0.56, -0.75, -0.16, 0.080),
    "r5a": (0.25, -0.43, 0.02, 0.17), "r5b": (0.46, -0.82, -0.17, 0.078),
    # limb A: main, up-right
    "a1": (0.58, -0.08, 3.05, 0.160),
    "a2": (0.98, 0.02, 3.55, 0.125),
    "a3": (1.48, 0.05, 3.95, 0.092),
    "a4": (2.05, 0.12, 4.25, 0.064),
    "a5": (2.60, 0.10, 4.42, 0.040),
    "ap1": (1.12, 0.55, 4.12, 0.075), "ap2": (1.22, 0.95, 4.55, 0.052), "ap3": (1.40, 1.30, 4.85, 0.032),
    "aq1": (1.65, -0.45, 4.38, 0.050), "aq2": (1.85, -0.95, 4.70, 0.028),
    # limb B: up-left (limb C branches off it, so the fork is a clean Y)
    "b1": (-0.12, 0.02, 3.10, 0.160),
    "b2": (-0.55, -0.08, 3.70, 0.120),
    "b3": (-1.10, -0.15, 4.15, 0.086),
    "b4": (-1.75, -0.10, 4.45, 0.058),
    "b5": (-2.35, 0.00, 4.55, 0.036),
    "bp1": (-0.52, -0.62, 4.30, 0.072), "bp2": (-0.55, -1.10, 4.75, 0.048), "bp3": (-0.75, -1.45, 5.05, 0.030),
    "bq1": (-1.22, 0.52, 4.60, 0.050), "bq2": (-1.40, 1.00, 4.95, 0.030),
    # limb C: back, up (from limb B)
    "c1": (0.02, 0.45, 3.50, 0.120),
    "c2": (0.12, 0.85, 4.10, 0.090),
    "c3": (0.20, 1.25, 4.70, 0.064),
    "c4": (0.10, 1.60, 5.10, 0.040),
    "cp1": (0.65, 1.10, 4.55, 0.052), "cp2": (1.10, 1.45, 4.90, 0.030),
    # limb D: front
    "d1": (0.38, -0.48, 2.75, 0.110),
    "d2": (0.52, -1.00, 3.30, 0.085),
    "d3": (0.48, -1.55, 3.90, 0.058),
    "d4": (0.40, -1.95, 4.35, 0.036),
    # long low branch reaching right (like the reference)
    "l1": (0.58, -0.05, 2.05, 0.110),
    "l2": (1.18, 0.05, 2.33, 0.088),
    "l3": (1.80, -0.10, 2.60, 0.066),
    "l4": (2.45, -0.05, 2.98, 0.048),
    "l5": (3.05, 0.05, 3.40, 0.032),
    # small bare twig on the left of the trunk (reference has one)
    "w1": (-0.44, 0.10, 1.48, 0.060),
    "w2": (-0.80, 0.06, 1.72, 0.040),
    "w3": (-1.08, 0.00, 2.02, 0.022),
    "w4": (-0.98, 0.32, 1.86, 0.018),
}

CHAINS = [
    ["t0", "t1", "t2", "t3", "t4", "t5", "t6"],
    ["t1", "r1a", "r1b"], ["t1", "r2a", "r2b"], ["t1", "r3a", "r3b"],
    ["t1", "r4a", "r4b"], ["t1", "r5a", "r5b"],
    ["t6", "a1", "a2", "a3", "a4", "a5"],
    ["a2", "ap1", "ap2", "ap3"],
    ["a3", "aq1", "aq2"],
    ["t6", "b1", "b2", "b3", "b4", "b5"],
    ["b2", "bp1", "bp2", "bp3"],
    ["b3", "bq1", "bq2"],
    ["b1", "c1", "c2", "c3", "c4"],
    ["c2", "cp1", "cp2"],
    ["t5", "d1", "d2", "d3", "d4"],
    ["t4", "l1", "l2", "l3", "l4", "l5"],
    ["t3", "w1", "w2", "w3"],
    ["w2", "w4"],
]

# Hand-placed knots on the trunk (inflate strokes): (center, radius, amount)
KNOTS = [
    ((0.17, -0.17, 0.95), 0.10, 0.025),
    ((-0.16, 0.12, 1.55), 0.09, 0.020),
    ((0.05, 0.22, 2.05), 0.08, 0.018),
]

# ------------------------------------------------------------------ canopy
# Each mass: centre, half-size and the brush strokes that sculpt it.
# grab: (offset-from-centre, radius, delta)
MASSES = [
    # core crown, broad and low
    dict(c=(0.20, 0.15, 5.10), s=(1.90, 1.70, 0.80), seed=1,
         grabs=[((-0.90, 0.20, 0.50), 0.90, (-0.20, 0.05, 0.25)),
                ((1.10, -0.30, 0.30), 0.80, (0.30, -0.10, 0.15)),
                ((0.10, 1.10, 0.25), 0.80, (0.00, 0.30, 0.10)),
                ((0.30, -1.00, 0.30), 0.70, (0.05, -0.25, 0.12))]),
    # right wing
    dict(c=(2.15, 0.10, 4.40), s=(1.40, 1.30, 0.72), seed=2,
         grabs=[((0.40, 0.10, 0.45), 0.70, (0.10, 0.00, 0.25)),
                ((1.10, -0.10, -0.05), 0.70, (0.40, 0.00, -0.08)),
                ((-0.10, 0.80, 0.10), 0.60, (-0.05, 0.25, 0.05)),
                ((0.30, -0.85, 0.05), 0.60, (0.05, -0.20, 0.00))]),
    # left wing
    dict(c=(-1.75, -0.05, 4.55), s=(1.40, 1.30, 0.72), seed=4,
         grabs=[((-1.10, 0.10, 0.05), 0.70, (-0.40, 0.00, -0.05)),
                ((-0.30, 0.40, 0.50), 0.70, (0.00, 0.10, 0.25)),
                ((0.20, -0.80, 0.10), 0.60, (0.05, -0.25, 0.05))]),
    # front
    dict(c=(0.45, -1.75, 4.40), s=(1.40, 1.00, 0.72), seed=5,
         grabs=[((0.20, -0.80, 0.10), 0.70, (0.00, -0.30, 0.00)),
                ((-0.60, -0.30, 0.45), 0.60, (-0.15, 0.00, 0.22)),
                ((0.90, -0.20, 0.30), 0.55, (0.20, -0.05, 0.12))]),
    # back
    dict(c=(0.15, 1.70, 4.60), s=(1.40, 1.00, 0.72), seed=6,
         grabs=[((0.10, 0.80, 0.10), 0.70, (0.00, 0.30, 0.00)),
                ((0.80, 0.20, 0.40), 0.60, (0.20, 0.00, 0.20)),
                ((-0.80, 0.10, 0.25), 0.55, (-0.20, 0.05, 0.10))]),
    # end of the long low branch
    dict(c=(3.15, 0.00, 3.55), s=(0.95, 0.90, 0.55), seed=3,
         grabs=[((0.55, 0.15, 0.15), 0.55, (0.25, 0.05, 0.10)),
                ((-0.10, -0.55, 0.20), 0.45, (0.00, -0.15, 0.08))]),
    # top cap clumps (catch the most light)
    dict(c=(0.65, -0.35, 5.70), s=(1.05, 0.95, 0.50), seed=7,
         grabs=[((0.40, -0.30, 0.25), 0.55, (0.12, -0.08, 0.15))]),
    dict(c=(-0.75, 0.55, 5.60), s=(0.95, 0.90, 0.50), seed=8,
         grabs=[((-0.40, 0.30, 0.25), 0.50, (-0.12, 0.08, 0.14))]),
    # filling the diagonals
    dict(c=(-1.05, -1.45, 4.85), s=(1.00, 0.90, 0.60), seed=9,
         grabs=[((-0.45, -0.40, 0.20), 0.50, (-0.15, -0.15, 0.10))]),
    dict(c=(1.65, 1.25, 4.80), s=(1.00, 0.90, 0.60), seed=10,
         grabs=[((0.45, 0.40, 0.20), 0.50, (0.15, 0.15, 0.10))]),
]


# ------------------------------------------------------------------ helpers
def _segments():
    segs = []
    for ch in CHAINS:
        for a, b in zip(ch, ch[1:]):
            pa, pb = NODES[a], NODES[b]
            segs.append((Vector(pa[:3]), Vector(pb[:3]), pa[3], pb[3]))
    return segs


def _nearest(segs, p):
    best = (1e9, None, 0.0)
    for a, b, ra, rb in segs:
        ab = b - a
        t = C.clamp((p - a).dot(ab) / max(ab.length_squared, 1e-9))
        d = (a + ab * t - p).length
        if d < best[0]:
            best = (d, (a, b, ra, rb), t)
    return best


def build_wood():
    names = list(NODES.keys())
    idx = {n: i for i, n in enumerate(names)}
    verts = [Vector(NODES[n][:3]) for n in names]
    edges = []
    for ch in CHAINS:
        for a, b in zip(ch, ch[1:]):
            e = (idx[a], idx[b])
            if e not in edges and (e[1], e[0]) not in edges:
                edges.append(e)
    me = bpy.data.meshes.new(NAME + "_wood")
    me.from_pydata(verts, edges, [])
    ob = bpy.data.objects.new(NAME + "_wood", me)
    C.link(ob)
    skin = ob.modifiers.new("skin", "SKIN")
    skin.branch_smoothing = 0.55
    skin.use_smooth_shade = True
    if len(me.skin_vertices) == 0:
        me.skin_vertices.new()
    sv = me.skin_vertices[0].data
    for n, i in idx.items():
        r = NODES[n][3]
        sv[i].radius = (r, r)
    sv[idx["t0"]].use_root = True
    sub = ob.modifiers.new("sub", "SUBSURF")
    sub.levels = 2
    sub.render_levels = 2
    C.apply_modifiers(ob)

    # Sculpt detail: knots + bark grooves following each branch.
    segs = _segments()
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    for c, r, a in KNOTS:
        S.inflate(bm, c, r, a)

    def dir_fn(p):
        _, s, _ = _nearest(segs, p)
        return (s[1] - s[0]).normalized()

    def rad_fn(p):
        _, s, t = _nearest(segs, p)
        return C.mix(s[2], s[3], t)

    S.bark_grooves(bm, dir_fn, rad_fn, amp=0.022, freq=5.5, stretch=0.10)
    bm.to_mesh(ob.data)
    bm.free()
    C.decimate(ob, 0.4)
    ob.data.shade_smooth()
    ob.data.materials.append(C.material("bark", BARK_LIT))
    return ob


def build_mass(i, m):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=4, radius=1.0)
    c = Vector(m["c"])
    sx, sy, sz = m["s"]
    for v in bm.verts:
        v.co = Vector((v.co.x * sx, v.co.y * sy, v.co.z * sz)) + c
    # Blocking strokes
    for off, r, d in m["grabs"]:
        S.grab(bm, c + Vector(off), r, d)
    # Flatter underside, like a cumulus cushion
    S.flatten_below(bm, c.z - sz * 0.55, softness=sz * 0.35, strength=0.8)
    S.smooth(bm, 2, 0.5)
    me = bpy.data.meshes.new("_mass")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(f"{NAME}_mass{i}", me)
    C.link(ob)
    # Even topology for the detail pass (like dyntopo / voxel remesh in sculpt mode)
    rm = ob.modifiers.new("remesh", "REMESH")
    rm.mode = "VOXEL"
    rm.voxel_size = 0.07
    rm.adaptivity = 0.0
    C.apply_modifiers(ob)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    S.leaf_clusters(bm, cell=0.72, amp=0.24, seed=m["seed"] * 1.37, crease_w=0.10)
    S.smooth(bm, 2, 0.35)
    bm.to_mesh(ob.data)
    bm.free()
    C.decimate(ob, 0.30)
    ob.data.shade_smooth()
    ob.data.materials.append(C.material("leaves", LEAF_LIT))
    return ob


def build(preview_dir=None):
    sc = C.fresh_scene("Tree")
    studio.setup(sc)
    wood = build_wood()
    masses = [build_mass(i, m) for i, m in enumerate(MASSES)]
    leaves = C.join_objects(masses, NAME + "_leaves")

    # Vertex data: R = ambient occlusion, G = wind weight
    ao = C.bake_vertex_ao([wood, leaves], rays=16, dist=1.6)
    for ob in (wood, leaves):
        cols = []
        for v, a in zip(ob.data.vertices, ao[ob.name]):
            wind = C.clamp((v.co.z - 1.2) / 4.2) ** 1.4
            cols.append((a, wind, 0.0, 1.0))
        C.set_color_attr(ob.data, "Data", cols)

    tree = C.join_objects([wood, leaves], NAME)

    # preview materials (names are what the web app uses)
    for mat in tree.data.materials:
        if mat.name.startswith("bark"):
            studio.toon_preview(mat, BARK_LIT, BARK_SHADE)
        elif mat.name.startswith("leaves"):
            studio.toon_preview(mat, LEAF_LIT, LEAF_SHADE)

    ground_me = bpy.data.meshes.new("preview_ground")
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, radius=7.0, segments=64)
    bm.to_mesh(ground_me)
    bm.free()
    ground = bpy.data.objects.new("preview_ground", ground_me)
    C.link(ground)
    gm = C.material("preview_grass", "#c8d29a")
    studio.toon_preview(gm, "#c8d29a", "#b4c184", mid=False)
    ground_me.materials.append(gm)

    info = {
        "verts": len(tree.data.vertices),
        "tris": sum(len(p.vertices) - 2 for p in tree.data.polygons),
        "dims": tuple(round(d, 2) for d in tree.dimensions),
    }
    return info
