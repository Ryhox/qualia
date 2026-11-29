"""The white flower from the reference: five cupped petals with a notched tip,
a domed yellow centre, a gently curved stem and two folded leaves.

Blender coordinates (Z up, metres). The flower stands on z = 0.
"""
import bpy
import bmesh
import math
from mathutils import Vector, Matrix
import qcommon as C
import studio

PETAL = ("petal", "#fbfaf5", "#d8d5e2")
CENTER = ("flower_center", "#f2d36b", "#d6a95c")
STEM = ("stem", "#a3b882", "#6f8a6e")

HEAD = Vector((0.010, -0.004, 0.185))          # top of the stem
HEAD_TILT = (math.radians(-14), math.radians(6))  # nod toward the viewer (-Y) and slightly right

# Five petals, each tuned by hand: (azimuth°, length, width, lift°, cup)
PETALS = [
    (8, 0.060, 0.046, 9, 0.006),
    (80, 0.057, 0.044, 12, 0.007),
    (152, 0.061, 0.047, 7, 0.006),
    (226, 0.056, 0.043, 11, 0.007),
    (298, 0.059, 0.045, 13, 0.006),
]

# Two leaves: (azimuth°, length, width, lift°, arch)
LEAVES = [
    (35, 0.085, 0.026, 30, 0.016),
    (205, 0.078, 0.024, 36, 0.014),
]


def _sheet(bm, nu, nv, fn, thick):
    """Build a thin closed sheet from a parametric surface fn(u, v) -> (pos, normal)."""
    top, bot = [], []
    for i in range(nu + 1):
        rt, rb = [], []
        for j in range(nv + 1):
            p, n = fn(i / nu, j / nv * 2.0 - 1.0)
            rt.append(bm.verts.new(p + n * thick * 0.5))
            rb.append(bm.verts.new(p - n * thick * 0.5))
        top.append(rt)
        bot.append(rb)
    for i in range(nu):
        for j in range(nv):
            bm.faces.new((top[i][j], top[i + 1][j], top[i + 1][j + 1], top[i][j + 1]))
            bm.faces.new((bot[i][j], bot[i][j + 1], bot[i + 1][j + 1], bot[i + 1][j]))
    for i in range(nu):  # side walls
        bm.faces.new((top[i][0], bot[i][0], bot[i + 1][0], top[i + 1][0]))
        bm.faces.new((top[i][nv], top[i + 1][nv], bot[i + 1][nv], bot[i][nv]))
    for j in range(nv):
        bm.faces.new((top[nu][j], bot[nu][j], bot[nu][j + 1], top[nu][j + 1]))
        bm.faces.new((top[0][j], top[0][j + 1], bot[0][j + 1], bot[0][j]))


def _petal(bm, frame, az, length, width, lift, cup):
    a, l = math.radians(az), math.radians(lift)

    def fn(u, v):
        # outline: a narrow claw at the base opening into a round, wide spoon
        e = (u - 0.56) / 0.44
        w = width * 0.5 * math.sqrt(max(0.0, 1.0 - e * e))
        if u < 0.5:
            w = max(w, width * 0.08)  # the claw at the base
        x = u * length
        y = v * w
        z = cup * (v * v) + 0.6 * cup * u * u          # cupped across, curling up at the tip
        x, z = x * math.cos(l) - z * math.sin(l), x * math.sin(l) + z * math.cos(l)
        p = Vector((x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a), z))
        return frame @ p, (frame.to_3x3() @ Vector((0, 0, 1))).normalized()

    _sheet(bm, 12, 6, fn, 0.0035)


def _leaf(bm, az, length, width, lift, arch):
    a, l = math.radians(az), math.radians(lift)
    base = Vector((0.0, 0.0, 0.012))

    def fn(u, v):
        w = width * 0.5 * math.sin(math.pi * u) ** 0.75 * (1.0 - 0.35 * u)
        x = u * length
        y = v * w
        z = -abs(v) * w * 0.35 + arch * math.sin(math.pi * u * 0.9) - 0.6 * arch * u * u   # midrib fold + droop
        x, z = x * math.cos(l) - z * math.sin(l), x * math.sin(l) + z * math.cos(l)
        p = base + Vector((x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a), z))
        return p, Vector((0, 0, 1))

    _sheet(bm, 9, 4, fn, 0.003)


def build():
    sc = C.fresh_scene("Flower")
    studio.setup(sc, sun_rot=(50.0, 0.0, -40.0))
    m_petal = C.material(PETAL[0], PETAL[1])
    m_center = C.material(CENTER[0], CENTER[1])
    m_stem = C.material(STEM[0], STEM[1])

    frame = Matrix.Translation(HEAD) @ Matrix.Rotation(HEAD_TILT[0], 4, "X") @ Matrix.Rotation(HEAD_TILT[1], 4, "Y")

    # petals
    bm = bmesh.new()
    for az, ln, wd, lift, cup in PETALS:
        _petal(bm, frame, az, ln, wd, lift, cup)
    petals = C.obj_from_bmesh("flower_petals", bm)
    petals.data.materials.append(m_petal)

    # centre: a domed disc with a soft rim
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=10, radius=1.0)
    for v in bm.verts:
        z = v.co.z * (0.55 if v.co.z > 0 else 0.3)
        v.co = frame @ Vector((v.co.x * 0.021, v.co.y * 0.021, z * 0.021 + 0.005))
    center = C.obj_from_bmesh("flower_center", bm)
    center.data.materials.append(m_center)

    # stem: gentle S toward the head + two leaves
    bm = bmesh.new()
    ctrl = [Vector((0.0, 0.0, -0.02)), Vector((0.003, 0.002, 0.055)), Vector((0.008, -0.001, 0.115)),
            Vector((0.011, -0.004, 0.16)), HEAD + Vector((0.0, 0.0, 0.002))]
    pts = []
    for i in range(len(ctrl) - 1):
        for s in range(6):
            pts.append(ctrl[i].lerp(ctrl[i + 1], s / 6))
    pts.append(ctrl[-1])
    radii = [C.mix(0.0034, 0.0026, i / (len(pts) - 1)) for i in range(len(pts))]
    C.add_tube(bm, pts, radii, segs=8, cap_end=False, cap_start=True)
    for az, ln, wd, lift, arch in LEAVES:
        _leaf(bm, az, ln, wd, lift, arch)
    stem = C.obj_from_bmesh("flower_stem", bm)
    stem.data.materials.append(m_stem)

    flower = C.join_objects([petals, center, stem], "flower")
    top = max(v.co.z for v in flower.data.vertices)
    C.set_color_attr(flower.data, "Data", [(1.0, C.clamp(v.co.z / top) ** 1.5, 0.0, 1.0) for v in flower.data.vertices])
    studio.toon_preview(m_petal, PETAL[1], PETAL[2])
    studio.toon_preview(m_center, CENTER[1], CENTER[2])
    studio.toon_preview(m_stem, STEM[1], STEM[2])
    return flower
