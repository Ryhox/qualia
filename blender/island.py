"""The floating island: terrain, pond & streams, rocky underside with hanging
roots, the strange circular wall, a painted ground colour map, and the side
files the web app needs (heightmap + layout JSON).

Layout data is authored in three.js space (x, z on the ground, y up) and
converted with to_b() for Blender.
"""
import bpy
import bmesh
import json
import math
import os
import numpy as np
from mathutils import Vector, Matrix, Quaternion
import qcommon as C
from qcommon import to_b

R = 25.0            # rim radius
RW = 23.4           # wall radius (perfect circle)
WATER = 0.0
POND = dict(x=-3.5, z=2.0, r=3.6, bed=-0.6)
STREAM_BED = -0.32
EXTENT = 26.0       # heightmap / ground map cover [-26, 26]

# Hills: hand-placed sculpt strokes (x, z, radius, height)
HILLS = [(-9.0, -8.0, 6.0, 1.0), (8.0, -9.0, 5.5, 0.75), (-1.0, -14.5, 5.0, 0.6),
         (12.5, -1.5, 4.0, 0.45), (-14.0, -3.0, 4.5, 0.55), (4.0, 12.5, 4.0, 0.35),
         (-6.0, 11.0, 3.5, 0.3), (15.0, -10.0, 3.0, 0.35)]

# Streams: hand-placed control points (x, z), width
STREAMS = [
    dict(name="east", width=1.5, ctrl=[(-0.5, 2.6), (3.0, 4.6), (7.0, 5.6), (11.0, 6.4), (15.0, 8.3),
                                      (18.5, 9.9), (20.7, 11.0), (22.4, 11.9), (26.2, 13.9)]),
    dict(name="west", width=1.1, ctrl=[(-6.7, 2.8), (-10.0, 4.2), (-13.5, 4.6), (-17.0, 5.6),
                                      (-20.0, 7.1), (-22.0, 8.0), (-25.8, 9.4)]),
]

# Underside sculpt: bulges (angle°, depth, amount, angular spread°, depth spread)
BULGES = [(40, 4.0, 0.08, 30, 2.0), (130, 7.0, 0.12, 40, 2.5), (220, 3.0, 0.07, 25, 1.5),
          (300, 8.0, 0.1, 35, 2.5), (175, 10.0, 0.14, 30, 2.0), (80, 9.5, 0.09, 25, 2.0)]
LEDGES = [1.6, 3.8, 6.5]

# Hanging roots: (angle°, start depth, length, sway°, thickness)
ROOTS = [(15, 1.0, 3.2, 40, 0.09), (52, 2.2, 4.5, -20, 0.11), (88, 0.8, 2.4, 10, 0.07),
         (121, 3.0, 5.5, 30, 0.12), (160, 1.4, 2.8, -35, 0.08), (196, 4.2, 6.0, 15, 0.13),
         (233, 1.1, 3.0, 25, 0.08), (268, 2.6, 4.0, -15, 0.1), (300, 0.9, 2.2, 45, 0.07),
         (334, 3.4, 5.0, -25, 0.11)]

# The wall: a mason's sequence of stones laid around the ring.
# (model, yaw°, tilt_x°, tilt_z°, gap after (m), stacked cap: (model, gap) or None)
WALL_SEQ = [
    ("ws_mid_a", 2, 2, -1, 0.10, None),
    ("ws_tall_b", 8, -3, 2, 0.14, None),
    ("ws_low_a", -5, 1, 3, 0.08, ("ws_cap_b", 0.0)),
    ("ws_mid_b", 4, 4, -2, 0.12, None),
    ("ws_tall_a", -6, -2, 1, 0.16, None),
    ("ws_low_b", 10, 2, 2, 0.10, ("ws_cap_a", 0.07)),
    ("ws_mid_a", 176, -2, -3, 0.12, None),
    ("ws_low_a", 183, 3, -1, 0.09, None),
    ("ws_tall_b", 172, 2, -2, 0.13, ("ws_cap_b", 0.0)),
    ("ws_mid_b", 186, -3, 2, 0.11, None),
    ("ws_low_b", -8, -2, -3, 0.15, ("ws_cap_b", 0.0)),
    ("ws_tall_a", 178, 3, 2, 0.10, None),
    ("ws_mid_a", -3, -1, 4, 0.12, ("ws_cap_a", 0.0)),
]
DRY_GAPS = [96.0, 238.0, 318.0]   # degrees (three.js atan2(z, x))
GAP_HALF = 0.45                                    # metres of arc
STREAM_GAP_HALF = 1.7

# colours (sRGB hex)
SOIL = "#b49a86"
ROCK = "#c6bfcc"
ROCK_BAND = "#afa7bc"
ROCK_DEEP = "#b8b0c4"
LIP = "#b9c58c"
ROOT = ("root", "#8f7668", "#665a5c")


# ------------------------------------------------------------------ helpers
def _ss(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _catmull2d(ctrl, step=0.3):
    P = [np.array(p, dtype=float) for p in ctrl]
    ext = [P[0] * 2 - P[1]] + P + [P[-1] * 2 - P[-2]]
    out = []
    for i in range(len(P) - 1):
        p0, p1, p2, p3 = ext[i], ext[i + 1], ext[i + 2], ext[i + 3]
        n = max(2, int(np.linalg.norm(p2 - p1) / step))
        for s in range(n):
            t = s / n
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    out.append(P[-1])
    return np.array(out)


POLYS = [_catmull2d(s["ctrl"]) for s in STREAMS]


def _dist_poly(X, Z, poly):
    A = poly[:-1]
    B = poly[1:]
    best = np.full(X.shape, 1e9)
    for a, b in zip(A, B):
        ab = b - a
        l2 = max(float(ab @ ab), 1e-9)
        t = np.clip(((X - a[0]) * ab[0] + (Z - a[1]) * ab[1]) / l2, 0.0, 1.0)
        dx = a[0] + ab[0] * t - X
        dz = a[1] + ab[1] * t - Z
        best = np.minimum(best, np.sqrt(dx * dx + dz * dz))
    return best


def base_height(X, Z):
    h = 0.45 + 0.10 * np.sin(X * 0.21 + 1.3) * np.cos(Z * 0.17 - 0.4) + 0.07 * np.sin(X * 0.11 - 0.6 + Z * 0.09)
    for hx, hz, hr, hh in HILLS:
        h = h + hh * np.exp(-((X - hx) ** 2 + (Z - hz) ** 2) / (hr * hr))
    r = np.hypot(X, Z)
    t = _ss(18.0, 24.6, r)
    return h * (1 - t) + 0.42 * t


def pond_radius(ang):
    return POND["r"] * (1 + 0.12 * np.sin(3 * ang + 0.7) + 0.07 * np.sin(5 * ang + 2.1))


def height(X, Z):
    X = np.asarray(X, dtype=float)
    Z = np.asarray(Z, dtype=float)
    h = base_height(X, Z)
    ang = np.arctan2(Z - POND["z"], X - POND["x"])
    dp = np.hypot(X - POND["x"], Z - POND["z"]) / pond_radius(ang)
    s = _ss(0.55, 1.3, dp)
    h = POND["bed"] + (h - POND["bed"]) * s
    for st, poly in zip(STREAMS, POLYS):
        d = _dist_poly(X, Z, poly)
        w = st["width"]
        s = _ss(w * 0.3, w * 0.5 + 0.9, d)
        h = np.minimum(h, STREAM_BED + (h - STREAM_BED) * s)
    return h


# ------------------------------------------------------------------ terrain
NR, NS = 84, 320


def build_top():
    rings = [R * ((i / NR) ** 0.85) for i in range(1, NR + 1)]
    angs = np.linspace(0.0, math.tau, NS, endpoint=False)
    xs, zs = [0.0], [0.0]
    for r in rings:
        xs += list(r * np.cos(angs))
        zs += list(r * np.sin(angs))
    X, Z = np.array(xs), np.array(zs)
    H = height(X, Z)
    bm = bmesh.new()
    verts = [bm.verts.new(to_b(x, y, z)) for x, y, z in zip(X, H, Z)]
    for s in range(NS):
        bm.faces.new((verts[0], verts[1 + (s + 1) % NS], verts[1 + s]))
    for i in range(NR - 1):
        a0, a1 = 1 + i * NS, 1 + (i + 1) * NS
        for s in range(NS):
            s1 = (s + 1) % NS
            bm.faces.new((verts[a0 + s], verts[a0 + s1], verts[a1 + s1], verts[a1 + s]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    ob = C.obj_from_bmesh("island_top", bm)
    ob.data.materials.append(C.material("ground", "#c8d29a"))
    rim = H[1 + (NR - 1) * NS:]
    return ob, rim, angs, X, Z, H


# ------------------------------------------------------------------ underside
def _depth_max(theta):
    return 12.5 + 1.8 * math.cos(2 * theta + 0.6) + 1.0 * math.cos(3 * theta - 1.2)


def _bulge(theta_deg, d):
    s = 0.0
    for a, dc, amp, spread, dsp in BULGES:
        da = (theta_deg - a + 180.0) % 360.0 - 180.0
        s += amp * math.exp(-(da / spread) ** 2 - ((d - dc) / dsp) ** 2)
    return s


def _ledge(d):
    s = 0.0
    for L in LEDGES:
        s += 0.35 * math.exp(-((d - L) / 0.25) ** 2) - 0.15 * math.exp(-((d - L - 0.5) / 0.35) ** 2)
    return s


def underside_radius(theta, d):
    D = _depth_max(theta)
    t = min(max((d - 0.95) / (D - 0.95), 0.0), 1.0)
    base = (R - 0.3) * (1.0 - t ** 1.7) ** 0.65
    return max(0.6, base * (1.0 + _bulge(math.degrees(theta), d)) + _ledge(d))


def build_under(rim, angs):
    K = 18
    bm = bmesh.new()
    col_layer = []
    rings = []
    for j, th in enumerate(angs):
        h_rim = float(rim[j])
        prof = [(R, h_rim, LIP), (R + 0.18, h_rim - 0.1, LIP), (R + 0.08, h_rim - 0.55, SOIL), (R - 0.15, -0.95, SOIL)]
        D = _depth_max(th)
        for k in range(1, K + 1):
            t = k / K
            d = 0.95 + t ** 1.25 * (D - 0.95)
            rr = underside_radius(th, d)
            band = min(abs(d - L) for L in LEDGES)
            col = ROCK_BAND if band < 0.35 else (ROCK_DEEP if d > 7.0 else ROCK)
            prof.append((rr, -d, col))
        rings.append(prof)
    n_prof = len(rings[0])
    vgrid = []
    cols = []
    for j, th in enumerate(angs):
        c, s = math.cos(th), math.sin(th)
        row = []
        for rr, y, col in rings[j]:
            row.append(bm.verts.new(to_b(rr * c, y, rr * s)))
            cols.append(C.hex_lin(col) + (1.0,))
        vgrid.append(row)
    tip = bm.verts.new(to_b(0.4, -_depth_max(0.0) - 1.6, -0.3))
    cols.append(C.hex_lin(ROCK_DEEP) + (1.0,))
    NSa = len(angs)
    for j in range(NSa):
        j1 = (j + 1) % NSa
        for k in range(n_prof - 1):
            bm.faces.new((vgrid[j][k], vgrid[j][k + 1], vgrid[j1][k + 1], vgrid[j1][k]))
        bm.faces.new((vgrid[j][n_prof - 1], tip, vgrid[j1][n_prof - 1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new("island_under")
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    ob = bpy.data.objects.new("island_under", me)
    C.link(ob)
    C.set_color_attr(me, "Col", cols)
    me.materials.append(C.material("rock", ROCK))
    return ob


def build_roots():
    bm = bmesh.new()
    for ang, d0, length, sway, thick in ROOTS:
        th = math.radians(ang)
        out = Vector((math.cos(th), 0.0, math.sin(th)))
        side = Vector((-math.sin(th), 0.0, math.cos(th)))
        r0 = underside_radius(th, d0) - 0.15
        p = Vector((out.x * r0, -d0, out.z * r0))
        sw = math.radians(sway)
        pts = [p.copy()]
        p = p + out * 0.35 + Vector((0, -0.25, 0))
        pts.append(p.copy())
        n = 6
        for k in range(1, n + 1):
            t = k / n
            drift = out * (0.18 * (1 - t)) + side * (math.sin(sw + t * 2.2) * 0.22)
            p = p + drift + Vector((0, -length / n, 0))
            pts.append(p.copy())
        # curl at the end
        pts.append(p + side * 0.12 * math.copysign(1.0, sway) + Vector((0, -0.12, 0)) + out * 0.08)
        radii = [thick * (1.0 - 0.85 * (i / (len(pts) - 1)) ** 0.8) for i in range(len(pts))]
        C.add_tube(bm, [to_b(v.x, v.y, v.z) for v in pts], radii, segs=7, cap_end=True, cap_start=False)
    ob = C.obj_from_bmesh("island_roots", bm)
    ob.data.materials.append(C.material(ROOT[0], ROOT[1]))
    return ob


# ------------------------------------------------------------------ wall
def stone_widths():
    w = {}
    for nm in ("ws_tall_a", "ws_tall_b", "ws_mid_a", "ws_mid_b", "ws_low_a", "ws_low_b", "ws_cap_a", "ws_cap_b"):
        me = bpy.data.scenes["Rocks"].objects[nm].data   # the stones modelled in rocks.py
        xs = [v.co.x for v in me.vertices]
        zs = [v.co.z for v in me.vertices]
        w[nm] = (max(xs) - min(xs), max(zs), me)
    return w


def _stream_exit_angles():
    out = []
    for poly in POLYS:
        r = np.hypot(poly[:, 0], poly[:, 1])
        i = int(np.argmax(r >= RW))
        out.append(math.degrees(math.atan2(poly[i, 1], poly[i, 0])) % 360.0)
    return out


def layout_wall():
    widths = stone_widths()
    stream_angs = _stream_exit_angles()
    circ = math.tau * RW
    placements = []
    s_arc = 0.0
    i = 0
    float_id = 0
    while s_arc < circ - 0.6:
        model, yaw, tx, tz, gap_after, stack = WALL_SEQ[i % len(WALL_SEQ)]
        w, hgt, me = widths[model]
        center_arc = s_arc + w * 0.5
        ang = math.degrees(center_arc / RW) % 360.0
        blocked = False
        for sa in stream_angs:
            da = abs((ang - sa + 180.0) % 360.0 - 180.0)
            if da * math.pi / 180.0 * RW < STREAM_GAP_HALF + w * 0.5:
                blocked = True
        for ga in DRY_GAPS:
            da = abs((ang - ga + 180.0) % 360.0 - 180.0)
            if da * math.pi / 180.0 * RW < GAP_HALF + w * 0.3:
                blocked = True
        if blocked:
            s_arc += 0.25
            continue
        th = math.radians(ang)
        x, z = RW * math.cos(th), RW * math.sin(th)
        y = float(height(np.array([x]), np.array([z]))[0]) - 0.12
        # orientation: stone's local X along the tangent, then hand tilts
        tangent_yaw = -th + math.pi / 2  # three.js rotation about +Y
        q = (Quaternion((0, 1, 0), tangent_yaw + math.radians(yaw))
             @ Quaternion((1, 0, 0), math.radians(tx)) @ Quaternion((0, 0, 1), math.radians(tz)))
        placements.append(dict(model=model, pos=[x, y, z], quat=[q.x, q.y, q.z, q.w], float=False, phase=0.0))
        if stack:
            cap, gap = stack
            cw, ch, _ = widths[cap]
            top = Vector((0.0, hgt, 0.0))
            top.rotate(q)
            cy = y + top.y + gap + 0.02
            cq = q @ Quaternion((0, 1, 0), math.radians(12.0 + 9.0 * (i % 3)))
            placements.append(dict(model=cap, pos=[x + top.x * 0.3, cy, z + top.z * 0.3],
                                   quat=[cq.x, cq.y, cq.z, cq.w], float=gap > 0.0,
                                   phase=round(float_id * 1.37 % 6.28, 3)))
            if gap > 0.0:
                float_id += 1
        s_arc += w + gap_after
        i += 1
    return placements, stream_angs


def preview_wall(placements):
    """Linked duplicates of the stone meshes, for looking at the wall in Blender."""
    widths = stone_widths()
    objs = []
    for k, p in enumerate(placements):
        me = widths[p["model"]][2]
        ob = bpy.data.objects.new(f"wall_{k:03d}", me)
        C.link(ob)
        x, y, z = p["pos"]
        qx, qy, qz, qw = p["quat"]
        # three.js quaternion -> Blender: vector part (x, y, z)_three -> (x, -z, y)_blender
        qb = Quaternion((qw, qx, -qz, qy))
        ob.rotation_mode = "QUATERNION"
        # the stone meshes are authored in Blender space (Z up)
        ob.rotation_quaternion = qb
        ob.location = to_b(x, y, z)
        objs.append(ob)
    return objs


# ------------------------------------------------------------------ ground colour map
def _ground_paint_material():
    mat = bpy.data.materials.get("ground_paint") or bpy.data.materials.new("ground_paint")
    try:
        mat.use_nodes = True
    except Exception:
        pass
    nt = mat.node_tree
    nt.nodes.clear()
    L = nt.links.new
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    attr = nt.nodes.new("ShaderNodeAttribute")
    attr.attribute_name = "Mask"
    msep = nt.nodes.new("ShaderNodeSeparateColor")
    L(attr.outputs["Color"], msep.inputs[0])

    def noise(scale, detail, w):
        n = nt.nodes.new("ShaderNodeTexNoise")
        n.noise_dimensions = "4D"
        n.inputs["W"].default_value = w
        n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = detail
        n.inputs["Roughness"].default_value = 0.5
        L(tc.outputs["Object"], n.inputs["Vector"])
        return n

    def ramp(src, a, b):
        r = nt.nodes.new("ShaderNodeValToRGB")
        r.color_ramp.elements[0].position = a
        r.color_ramp.elements[1].position = b
        L(src, r.inputs["Fac"])
        return r

    def mix(fac_socket, col_a_socket, col_b_hex, amount=1.0):
        m = nt.nodes.new("ShaderNodeMix")
        m.data_type = "RGBA"
        mul = nt.nodes.new("ShaderNodeMath")
        mul.operation = "MULTIPLY"
        mul.inputs[1].default_value = amount
        L(fac_socket, mul.inputs[0])
        L(mul.outputs[0], m.inputs[0])
        if isinstance(col_a_socket, str):
            m.inputs[6].default_value = C.hex_lin(col_a_socket) + (1.0,)
        else:
            L(col_a_socket, m.inputs[6])
        m.inputs[7].default_value = C.hex_lin(col_b_hex) + (1.0,)
        return m.outputs[2]

    # painted patches: big darker meadow patches, smaller sunny patches (soft but defined edges)
    dark = ramp(noise(0.07, 2.0, 1.3).outputs["Fac"], 0.47, 0.53)
    light = ramp(noise(0.12, 1.5, 7.9).outputs["Fac"], 0.585, 0.615)
    fine = ramp(noise(0.55, 2.0, 3.3).outputs["Fac"], 0.56, 0.6)
    c = mix(dark.outputs["Color"], "#c8d29a", "#b4c184", 0.85)
    c = mix(light.outputs["Color"], c, "#d2daa5", 0.75)
    c = mix(fine.outputs["Color"], c, "#bdc98c", 0.35)
    c = mix(msep.outputs[0], c, "#a9b97b", 0.8)     # lush banks
    c = mix(msep.outputs[1], c, "#bcc496", 0.65)    # worn band at the wall foot
    c = mix(msep.outputs[2], c, "#b6c18c", 0.7)     # rim
    em = nt.nodes.new("ShaderNodeEmission")
    L(c, em.inputs["Color"])
    L(em.outputs[0], out.inputs["Surface"])
    return mat


def render_ground_map(top, X, Z, H):
    sc_main = bpy.context.scene
    sc = C.fresh_scene("GroundMap")
    me = top.data.copy()
    me.name = "ground_paint_mesh"
    ob = bpy.data.objects.new("ground_paint", me)
    C.link(ob, sc)
    # flatten so nothing occludes the top-down view
    for v in me.vertices:
        v.co.z = 0.0
    r = np.hypot(X, Z)
    bank = _ss(0.45, 0.05, H)
    wall = np.exp(-((r - RW) / 1.3) ** 2)
    rim = _ss(23.9, 25.0, r)
    C.set_color_attr(me, "Mask", [(float(a), float(b), float(c), 1.0) for a, b, c in zip(bank, wall, rim)])
    me.materials.clear()
    me.materials.append(_ground_paint_material())
    C.setup_ortho_render(sc, 2048, 2048, EXTENT * 2.0, center=(0.0, 0.0), raw=False, samples=16)
    sc.render.film_transparent = False
    sc.world = bpy.data.worlds.new("gm_world")
    path = os.path.join(C.TEXTURES, "ground_color.png")
    C.render_to(sc, path)
    bpy.context.window_manager.windows[0].scene = sc_main
    return path


# ------------------------------------------------------------------ export
def export_side_files(placements, stream_angs):
    n = 257
    g = np.linspace(-EXTENT, EXTENT, n)
    GX, GZ = np.meshgrid(g, g)          # row = z, col = x
    HM = height(GX, GZ).astype(np.float32)
    hm_path = os.path.join(C.MODELS, "island_height.bin")
    HM.tofile(hm_path)
    streams = []
    for st, poly, ang in zip(STREAMS, POLYS, stream_angs):
        r = np.hypot(poly[:, 0], poly[:, 1])
        i = int(np.argmax(r >= R - 0.02))
        tan = poly[min(i + 1, len(poly) - 1)] - poly[max(i - 1, 0)]
        tan = tan / np.linalg.norm(tan)
        # half width of the water surface at the rim (where the bank crosses the water level)
        w = st["width"]
        bank_h = 0.42
        f = (WATER - STREAM_BED) / (bank_h - STREAM_BED)
        tt = 0.5
        for _ in range(30):  # invert smoothstep
            tt -= (tt * tt * (3 - 2 * tt) - f) / max(6 * tt * (1 - tt), 1e-3) * 0.5
        half = w * 0.3 + tt * (w * 0.2 + 0.9)
        streams.append(dict(name=st["name"], width=w, points=[[round(float(x), 3), round(float(z), 3)] for x, z in poly],
                            exit=dict(x=float(poly[i, 0]), z=float(poly[i, 1]), dx=float(tan[0]), dz=float(tan[1]),
                                      halfWidth=float(half), wallAngle=float(ang))))
    data = dict(
        radius=R, wallRadius=RW, waterLevel=WATER, streamBed=STREAM_BED,
        pond=dict(x=POND["x"], z=POND["z"], r=POND["r"], bed=POND["bed"]),
        streams=streams,
        heightmap=dict(file="island_height.bin", size=n, extent=EXTENT),
        groundMap=dict(file="ground_color.png", extent=EXTENT),
        undersideDepth=_depth_max(0.0) + 1.6,
        wall=placements,
    )
    with open(os.path.join(C.MODELS, "island.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)
    return hm_path


def build():
    sc = C.fresh_scene("Island")
    top, rim, angs, X, Z, H = build_top()
    under = build_under(rim, angs)
    roots = build_roots()
    # AO for the underside & roots (Data attribute), wind none
    placements, stream_angs = layout_wall()
    export_side_files(placements, stream_angs)
    size = C.export_glb(os.path.join(C.MODELS, "island.glb"), [top, under, roots])
    wall_objs = preview_wall(placements)
    gpath = render_ground_map(top, X, Z, H)
    return dict(stones=len(placements), floating=sum(1 for p in placements if p["float"]),
                glb_kb=round(size / 1024), top_verts=len(top.data.vertices), ground=gpath)
