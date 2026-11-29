"""More flowers for the meadow, each modelled by hand with the same building
blocks as the daisy (flower.py): sheet petals and leaves, lathed bells,
curved stems. Every number below was set per species.

  flower_tulip      six upright cupped petals in two rings, two broad leaves
  flower_poppy      four broad petals, dark seed capsule, wavy stem
  flower_bluebell   arching stem with four hanging bells (six-lobed rims)
  flower_lavender   five stems with whorled bud spikes, narrow leaves
  flower_buttercup  branching stem with three small yellow flowers
  flower_cosmos     tall thin stem, eight slender pink petals

Blender coordinates (Z up, metres). Each flower stands on z = 0.
"""
import bpy
import bmesh
import math
import os
from mathutils import Vector, Matrix
import qcommon as C
import studio
from flower import _sheet

PAL = {
    "tulip_petal": ("#f2b4b0", "#c88aa0"),
    "poppy_petal": ("#f2a58e", "#c77d86"),
    "poppy_center": ("#4f4a5a", "#3a3646"),
    "bluebell": ("#b6c0ea", "#8e93c6"),
    "lavender": ("#b9a7da", "#8b80b4"),
    "lavender_stem": ("#a9b596", "#7d8a7a"),
    "buttercup": ("#f5dc78", "#d6ad5f"),
    "cosmos_petal": ("#f4c7dc", "#ca9cbd"),
    "flower_center": ("#f2d36b", "#d6a95c"),
    "stem": ("#a3b882", "#6f8a6e"),
}


# ------------------------------------------------------------------ building blocks
def head_frame(pos, tilt_x=0.0, tilt_y=0.0):
    return (Matrix.Translation(Vector(pos)) @ Matrix.Rotation(math.radians(tilt_x), 4, "X")
            @ Matrix.Rotation(math.radians(tilt_y), 4, "Y"))


def petal(bm, frame, az, length, width, lift, cup, shape="spoon", base_r=0.0, thick=0.003):
    """One petal. shape: spoon (daisy), tulip (tall, round tip), round (poppy), thin (cosmos)."""
    a, l = math.radians(az), math.radians(lift)
    centre = {"spoon": 0.56, "tulip": 0.5, "round": 0.55, "thin": 0.5}[shape]
    half = 1.0 - centre

    def fn(u, v):
        e = (u - centre) / half
        w = width * 0.5 * math.sqrt(max(0.0, 1.0 - e * e))
        if shape == "thin":
            w = width * 0.5 * math.sin(math.pi * min(u, 0.999)) ** 0.6
        if u < centre:
            w = max(w, width * (0.18 if shape == "round" else 0.08))
        x = base_r + u * length
        y = v * w
        z = cup * (v * v) + 0.6 * cup * u * u
        x, z = x * math.cos(l) - z * math.sin(l), x * math.sin(l) + z * math.cos(l)
        p = Vector((x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a), z))
        return frame @ p, (frame.to_3x3() @ Vector((0, 0, 1))).normalized()

    _sheet(bm, 12, 6, fn, thick)


def leaf(bm, base, az, length, width, lift, arch, strap=False):
    a, l = math.radians(az), math.radians(lift)
    b = Vector(base)

    def fn(u, v):
        if strap:
            w = width * 0.5 * (1.0 - 0.85 * u ** 1.6)
        else:
            w = width * 0.5 * math.sin(math.pi * u) ** 0.75 * (1.0 - 0.35 * u)
        x = u * length
        y = v * w
        z = -abs(v) * w * 0.35 + arch * math.sin(math.pi * u * 0.9) - 0.6 * arch * u * u
        x, z = x * math.cos(l) - z * math.sin(l), x * math.sin(l) + z * math.cos(l)
        return b + Vector((x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a), z)), Vector((0, 0, 1))

    _sheet(bm, 9, 4, fn, 0.0025)


def stem(bm, ctrl, r0, r1, segs=7):
    pts = []
    P = [Vector(p) for p in ctrl]
    for i in range(len(P) - 1):
        for s in range(6):
            pts.append(P[i].lerp(P[i + 1], s / 6))
    pts.append(P[-1])
    radii = [C.mix(r0, r1, i / (len(pts) - 1)) for i in range(len(pts))]
    C.add_tube(bm, pts, radii, segs=segs, cap_end=True, cap_start=True)


def blob(bm, centre, radii, subdiv=1, frame=None):
    tmp = bmesh.new()
    bmesh.ops.create_icosphere(tmp, subdivisions=subdiv, radius=1.0)
    for v in tmp.verts:
        p = Vector((v.co.x * radii[0], v.co.y * radii[1], v.co.z * radii[2]))
        v.co = (frame @ p) if frame is not None else (Vector(centre) + p)
    me = bpy.data.meshes.new("_blob")
    tmp.to_mesh(me)
    tmp.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)


def bell(bm, frame, length, radius, lobes=6, lobe_amp=0.18, segs=36, rings=8):
    """A hanging bell (lathe) whose rim flares out into `lobes` round tips. Opens toward -Z of the frame."""
    verts = []
    for i in range(rings + 1):
        t = i / rings
        z = -t * length
        r = radius * (0.35 + 0.65 * math.sin(math.pi * 0.5 * min(1.0, t * 1.4))) + radius * 0.35 * t ** 4
        row = []
        for s in range(segs):
            th = math.tau * s / segs
            lobe = 1.0 + lobe_amp * t ** 3 * math.cos(lobes * th)
            zz = z - lobe_amp * 0.6 * radius * t ** 3 * (math.cos(lobes * th) - 1.0) * -0.5
            row.append(bm.verts.new(frame @ Vector((math.cos(th) * r * lobe, math.sin(th) * r * lobe, zz))))
        verts.append(row)
    top = bm.verts.new(frame @ Vector((0, 0, 0.002)))
    for s in range(segs):
        s1 = (s + 1) % segs
        bm.faces.new((top, verts[0][s1], verts[0][s]))
        for i in range(rings):
            bm.faces.new((verts[i][s], verts[i][s1], verts[i + 1][s1], verts[i + 1][s]))


def curve_point(ctrl, t):
    """Point at parameter t (0..1) along a polyline of control points."""
    P = [Vector(p) for p in ctrl]
    lens = [(P[i + 1] - P[i]).length for i in range(len(P) - 1)]
    total = sum(lens)
    d = t * total
    for i, L in enumerate(lens):
        if d <= L or i == len(lens) - 1:
            return P[i].lerp(P[i + 1], min(1.0, d / max(L, 1e-9)))
        d -= L
    return P[-1]


# ------------------------------------------------------------------ species
def build_tulip(parts):
    ctrl = [(0, 0, -0.02), (0.004, 0, 0.1), (0.012, -0.003, 0.2), (0.01, -0.004, 0.27)]
    stem(parts["stem"], ctrl, 0.0045, 0.0035)
    f = head_frame((0.01, -0.004, 0.268), -6, 4)
    for az in (0, 120, 240):
        petal(parts["tulip_petal"], f, az, 0.062, 0.05, 78, 0.022, "tulip", base_r=0.002)
    for az in (60, 180, 300):
        petal(parts["tulip_petal"], f, az, 0.058, 0.046, 84, 0.02, "tulip", base_r=0.0)
    leaf(parts["stem"], (0, 0, 0.01), 20, 0.17, 0.045, 62, 0.02)
    leaf(parts["stem"], (0, 0, 0.01), 200, 0.15, 0.04, 58, 0.018)


def build_poppy(parts):
    ctrl = [(0, 0, -0.02), (0.006, 0.004, 0.08), (-0.004, 0.002, 0.16), (0.008, -0.003, 0.24), (0.01, -0.004, 0.262)]
    stem(parts["stem"], ctrl, 0.0032, 0.0026)
    f = head_frame((0.01, -0.004, 0.262), -10, 0)
    for az in (10, 100, 190, 280):
        petal(parts["poppy_petal"], f, az, 0.048, 0.062, 32, 0.016, "round", base_r=0.004)
    blob(parts["poppy_center"], None, (0.016, 0.016, 0.004), 2, f @ Matrix.Translation((0, 0, 0.006)))
    blob(parts["poppy_center"], None, (0.009, 0.009, 0.011), 2, f @ Matrix.Translation((0, 0, 0.012)))
    leaf(parts["stem"], (0, 0, 0.01), 60, 0.09, 0.022, 35, 0.012)
    leaf(parts["stem"], (0, 0, 0.01), 250, 0.08, 0.02, 40, 0.01)


def build_bluebell(parts):
    ctrl = [(0, 0, -0.02), (0.004, 0, 0.1), (0.02, 0, 0.19), (0.05, 0, 0.235), (0.085, 0, 0.24), (0.11, 0, 0.225)]
    stem(parts["stem"], ctrl, 0.003, 0.0022)
    for t, s in ((0.55, 1.0), (0.7, 0.93), (0.84, 0.84), (0.98, 0.72)):
        p = curve_point(ctrl, t)
        bottom = p + Vector((0.004, 0, -0.014))
        stem(parts["stem"], [p, p + Vector((0.003, 0, -0.007)), bottom], 0.0012, 0.001, segs=5)
        f = Matrix.Translation(bottom) @ Matrix.Rotation(math.radians(12), 4, "Y")
        bell(parts["bluebell"], f, 0.026 * s, 0.009 * s)
    leaf(parts["stem"], (0, 0, 0.008), 10, 0.16, 0.012, 50, 0.03, strap=True)
    leaf(parts["stem"], (0, 0, 0.008), 130, 0.14, 0.011, 45, 0.028, strap=True)
    leaf(parts["stem"], (0, 0, 0.008), 250, 0.15, 0.012, 52, 0.03, strap=True)


def build_lavender(parts):
    stems = [(0, 0.34, 10), (72, 0.31, 14), (144, 0.36, 8), (216, 0.30, 16), (288, 0.33, 12)]
    for az, ln, lean in stems:
        a, l = math.radians(az), math.radians(lean)
        tip = Vector((math.cos(a) * math.sin(l) * ln, math.sin(a) * math.sin(l) * ln, math.cos(l) * ln))
        ctrl = [(0, 0, -0.015), tip * 0.35, tip * 0.7, tip]
        stem(parts["lavender_stem"], ctrl, 0.0022, 0.0016, segs=5)
        axis = tip.normalized()
        side = axis.cross(Vector((0, 0, 1)) if abs(axis.z) < 0.99 else Vector((1, 0, 0))).normalized()
        side2 = axis.cross(side)
        for k in range(10):
            t = 0.64 + 0.36 * k / 9
            c = tip * t
            r = 0.0046 * (1.0 - 0.4 * k / 9)
            for j in range(5):
                th = math.tau * j / 5 + k * 0.7
                off = (side * math.cos(th) + side2 * math.sin(th)) * r * 0.75
                blob(parts["lavender"], c + off, (r * 0.85, r * 0.85, r * 1.55), 2)
        blob(parts["lavender"], tip * 1.03, (0.0032, 0.0032, 0.0055), 2)
    for k in range(8):
        leaf(parts["lavender_stem"], (0, 0, 0.004), k * 45 + 10, 0.06, 0.006, 50, 0.008, strap=True)


def build_buttercup(parts):
    main = [(0, 0, -0.02), (0.002, 0, 0.09), (0.006, 0, 0.16), (0.008, 0, 0.2)]
    b1 = [(0.002, 0, 0.09), (0.03, 0.01, 0.14), (0.045, 0.015, 0.165)]
    b2 = [(0.006, 0, 0.15), (-0.025, 0, 0.175), (-0.035, -0.004, 0.19)]
    for ctrl in (main, b1, b2):
        stem(parts["stem"], ctrl, 0.0022, 0.0017, segs=5)
        f = head_frame(ctrl[-1], -12, 0)
        for k in range(5):
            petal(parts["buttercup"], f, k * 72 + 15, 0.016, 0.016, 30, 0.004, "round", base_r=0.002, thick=0.002)
        blob(parts["flower_center"], None, (0.004, 0.004, 0.003), 1, f @ Matrix.Translation((0, 0, 0.002)))
    for az in (30, 150, 270):
        for d in (-25, 0, 25):
            leaf(parts["stem"], (0, 0, 0.006), az + d, 0.035, 0.016, 25, 0.004)


def build_cosmos(parts):
    ctrl = [(0, 0, -0.02), (0.006, 0, 0.12), (0.0, 0.004, 0.24), (0.008, 0, 0.33), (0.01, -0.002, 0.345)]
    stem(parts["stem"], ctrl, 0.0026, 0.002, segs=6)
    f = head_frame((0.01, -0.002, 0.345), -12, 5)
    for k in range(8):
        petal(parts["cosmos_petal"], f, k * 45 + 8, 0.042, 0.02, 14, 0.004, "thin", base_r=0.004, thick=0.0025)
    blob(parts["flower_center"], None, (0.008, 0.008, 0.005), 2, f @ Matrix.Translation((0, 0, 0.003)))
    leaf(parts["stem"], (0.003, 0.002, 0.12), 40, 0.07, 0.006, 30, 0.01, strap=True)
    leaf(parts["stem"], (0.002, 0.003, 0.18), 220, 0.06, 0.006, 35, 0.01, strap=True)


SPECIES = {
    "flower_tulip": build_tulip,
    "flower_poppy": build_poppy,
    "flower_bluebell": build_bluebell,
    "flower_lavender": build_lavender,
    "flower_buttercup": build_buttercup,
    "flower_cosmos": build_cosmos,
}


def build_species(name, fn):
    parts = {k: bmesh.new() for k in PAL}
    fn(parts)
    objs = []
    for mat_name, bm in parts.items():
        if len(bm.verts) == 0:
            bm.free()
            continue
        ob = C.obj_from_bmesh(f"{name}_{mat_name}", bm)
        ob.data.materials.append(C.material(mat_name, PAL[mat_name][0]))
        objs.append(ob)
    flower = C.join_objects(objs, name)
    top = max(v.co.z for v in flower.data.vertices)
    C.set_color_attr(flower.data, "Data", [(1.0, C.clamp(v.co.z / top) ** 1.5, 0.0, 1.0) for v in flower.data.vertices])
    return flower


def build(export=True):
    sc = C.fresh_scene("Flowers")
    studio.setup(sc, sun_rot=(50.0, 0.0, -40.0))
    out = []
    for i, (name, fn) in enumerate(SPECIES.items()):
        ob = build_species(name, fn)
        out.append(ob)
    for nm, (lit, shade) in PAL.items():
        m = bpy.data.materials.get(nm)
        if m:
            studio.toon_preview(m, lit, shade)
    size = 0
    if export:
        size = C.export_glb(os.path.join(C.MODELS, "flowers.glb"), out)
    for i, ob in enumerate(out):
        ob.location = (-0.55 + i * 0.22, 0.0, 0.0)
    return out, size
