"""Tree building toolkit (no randomness anywhere — every shape is authored).

Wood:    each branch is a smooth Catmull-Rom curve through hand-placed control
         points (x, y, z, radius). All branches are fused into ONE surface with a
         voxel union, then volume-preserving smoothing grows natural crotches at
         the forks (no "glued tubes").
Foliage: leaf clumps are "pillows" — a hand-designed scalloped outline (like
         the drawn leaf clusters in the reference) inflated into a soft cushion.
         Pillows sit like shingles on a dark inner core per crown.
"""
import bpy
import bmesh
import math
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree
import qcommon as C
import sculpt as S

TAU = math.tau

# Lobe-depth patterns for pillow outlines (hand-written, reused by index).
# Each entry is the relative depth of one scallop; the list repeats around the rim.
LOBE_PATTERNS = [
    [1.0, 0.7, 1.0, 0.85, 0.6, 1.0, 0.8],
    [0.9, 1.0, 0.6, 0.9, 1.0, 0.7],
    [1.0, 0.8, 0.95, 0.65, 1.0, 0.9, 0.75, 1.0],
    [0.7, 1.0, 0.85, 1.0, 0.6],
    [1.0, 1.0, 0.75, 0.9, 0.7, 1.0, 0.85, 0.65, 1.0],
]


# ------------------------------------------------------------------ curves
def catmull(points, samples=6):
    """Centripetal-ish Catmull-Rom through (x, y, z, r) control points."""
    pts = [Vector(p[:3]) for p in points]
    rad = [p[3] for p in points]
    if len(pts) == 2:
        out = []
        for i in range(samples + 1):
            t = i / samples
            out.append((pts[0].lerp(pts[1], t), C.mix(rad[0], rad[1], t)))
        return out
    ext = [pts[0] * 2 - pts[1]] + pts + [pts[-1] * 2 - pts[-2]]
    out = []
    for i in range(len(pts) - 1):
        p0, p1, p2, p3 = ext[i], ext[i + 1], ext[i + 2], ext[i + 3]
        for s in range(samples):
            t = s / samples
            t2, t3 = t * t, t * t * t
            p = 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
            out.append((p, C.mix(rad[i], rad[i + 1], t)))
    out.append((pts[-1], rad[-1]))
    return out


def tube_mesh(bm, samples, segs):
    pts = [p for p, _ in samples]
    radii = [r for _, r in samples]
    C.add_tube(bm, pts, radii, segs=segs, cap_end=True, cap_start=True)


def build_wood(name, branches, voxel=0.02, smooth_iter=12, target_tris=7000, mat=None):
    """branches: list of control-point lists. Child branches start inside their parent."""
    bm = bmesh.new()
    for ctrl in branches:
        r0 = ctrl[0][3]
        segs = 16 if r0 > 0.15 else 12 if r0 > 0.07 else 8
        tube_mesh(bm, catmull(ctrl, samples=8), segs)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    C.link(ob)
    rm = ob.modifiers.new("union", "REMESH")
    rm.mode = "VOXEL"
    rm.voxel_size = voxel
    rm.adaptivity = 0.0
    C.apply_modifiers(ob)
    ls = ob.modifiers.new("fillets", "LAPLACIANSMOOTH")
    ls.iterations = smooth_iter
    ls.lambda_factor = 0.8
    ls.use_volume_preserve = True
    ls.use_normalized = True
    C.apply_modifiers(ob)
    tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if tris > target_tris:
        C.decimate(ob, target_tris / tris)
    ob.data.shade_smooth()
    if mat is not None:
        ob.data.materials.append(mat)
    return ob


# ------------------------------------------------------------------ foliage
def _outline_r(theta, lobes, pattern, depth):
    k = theta * lobes / TAU
    i = int(math.floor(k))
    f = k - i
    bump = math.sqrt(max(0.0, 1.0 - (2.0 * f - 1.0) ** 2))  # one scallop = half circle
    a = pattern[i % len(pattern)]
    return 1.0 - depth * a + depth * a * bump


def pillow(bm, center, normal, size, lobes=7, pattern=0, depth=0.18,
           thick=0.42, bottom=0.22, drape=0.18, squash=1.0, twist=0.0,
           rings=6, seg_per_lobe=5):
    """A scalloped leaf cushion. `size` is the outline radius, `normal` its up axis."""
    n = Vector(normal).normalized()
    ref = Vector((0, 0, 1)) if abs(n.z) < 0.95 else Vector((1, 0, 0))
    ax = ref.cross(n).normalized()
    ay = n.cross(ax).normalized()
    rot = Matrix.Rotation(twist, 3, n)
    ax, ay = rot @ ax, rot @ ay
    pat = LOBE_PATTERNS[pattern % len(LOBE_PATTERNS)]
    segs = lobes * seg_per_lobe
    c = Vector(center)

    def place(rho, th, sign):
        rr = _outline_r(th, lobes, pat, depth) * rho * size
        x = math.cos(th) * rr
        y = math.sin(th) * rr * squash
        prof = (1.0 - min(rho, 1.0) ** 2.6) ** 0.5
        h = (thick if sign > 0 else -bottom) * size * prof
        h -= drape * size * rho * rho
        return c + ax * x + ay * y + n * h

    top_c = bm.verts.new(place(0.0, 0.0, 1))
    bot_c = bm.verts.new(place(0.0, 0.0, -1))
    rho_list = [(i / rings) ** 0.75 for i in range(1, rings + 1)]
    top_rings, bot_rings = [], []
    for i, rho in enumerate(rho_list):
        tr, br = [], []
        for s in range(segs):
            th = TAU * s / segs
            if i == len(rho_list) - 1:
                v = bm.verts.new(place(1.0, th, 1))
                tr.append(v)
                br.append(v)
            else:
                tr.append(bm.verts.new(place(rho, th, 1)))
                br.append(bm.verts.new(place(rho, th, -1)))
        top_rings.append(tr)
        bot_rings.append(br)
    for s in range(segs):
        s1 = (s + 1) % segs
        bm.faces.new((top_c, top_rings[0][s], top_rings[0][s1]))
        bm.faces.new((bot_c, bot_rings[0][s1], bot_rings[0][s]))
    for i in range(len(rho_list) - 1):
        for s in range(segs):
            s1 = (s + 1) % segs
            bm.faces.new((top_rings[i][s], top_rings[i + 1][s], top_rings[i + 1][s1], top_rings[i][s1]))
            bm.faces.new((bot_rings[i][s], bot_rings[i][s1], bot_rings[i + 1][s1], bot_rings[i + 1][s]))


def core(bm, center, radii, grabs=(), flatten=0.45):
    """Inner crown volume (stays mostly in shade, fills gaps between pillows)."""
    tmp = bmesh.new()
    bmesh.ops.create_icosphere(tmp, subdivisions=3, radius=1.0)
    c = Vector(center)
    for v in tmp.verts:
        v.co = Vector((v.co.x * radii[0], v.co.y * radii[1], v.co.z * radii[2])) + c
    for off, r, d in grabs:
        S.grab(tmp, c + Vector(off), r, d)
    S.flatten_below(tmp, c.z - radii[2] * flatten, softness=radii[2] * 0.3, strength=0.7)
    S.smooth(tmp, 2, 0.5)
    me = bpy.data.meshes.new("_core")
    tmp.to_mesh(me)
    tmp.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)


def crown_pillows(bm, crown):
    """crown = dict(c, r=(rx, ry, rz), up=bias, pillows=[(az, el, size, lobes, pattern, extra...)])"""
    c = Vector(crown["c"])
    rx, ry, rz = crown["r"]
    defaults = crown.get("opts", {})
    for p in crown["pillows"]:
        az, el, size, lobes, pat = p[:5]
        opts = dict(defaults)
        if len(p) > 5:
            opts.update(p[5])
        up_bias = opts.get("up", crown.get("up", 0.6))
        a, e = math.radians(az), math.radians(el)
        d = Vector((math.cos(e) * math.cos(a), math.cos(e) * math.sin(a), math.sin(e)))
        sink = opts.get("sink", 0.82)
        pos = c + Vector((d.x * rx, d.y * ry, d.z * rz)) * sink
        grad = Vector((d.x / rx, d.y / ry, d.z / rz)).normalized()
        nrm = (grad + Vector((0, 0, up_bias))).normalized()
        twist = math.radians(opts["twist"]) if "twist" in opts else math.radians(az * 0.5 + el)
        pillow(bm, pos, nrm, size, lobes=lobes, pattern=pat,
               depth=opts.get("depth", 0.17), thick=opts.get("thick", 0.42),
               bottom=opts.get("bottom", 0.2), drape=opts.get("drape", 0.2),
               squash=opts.get("squash", 1.0), twist=twist)


def build_foliage(name, crowns, mat=None, target_tris=14000):
    bm = bmesh.new()
    for cr in crowns:
        if cr.get("core", True):
            core(bm, cr["c"], [r * cr.get("core_scale", 0.86) for r in cr["r"]], cr.get("grabs", ()))
        crown_pillows(bm, cr)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    C.link(ob)
    tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if tris > target_tris:
        C.decimate(ob, target_tris / tris)
    ob.data.shade_smooth()
    if mat is not None:
        ob.data.materials.append(mat)
    return ob


# ------------------------------------------------------------- leaf pads
# The reference foliage: flat-ish leaf clusters whose rims are many small round
# scallops (clover / puzzle shapes), with lighter bumps sitting on top.
LOBE_SIZES = [1.0, 0.82, 1.12, 0.9, 1.05, 0.78, 1.0, 0.95, 1.1, 0.86]


def _pad_frame(tilt_dir, tilt, rot):
    td, tl, r = math.radians(tilt_dir), math.radians(tilt), math.radians(rot)
    n = Vector((math.sin(tl) * math.cos(td), math.sin(tl) * math.sin(td), math.cos(tl)))
    ref = Vector((1.0, 0.0, 0.0))
    if abs(n.dot(ref)) > 0.95:
        ref = Vector((0.0, 1.0, 0.0))
    ax = (ref - n * ref.dot(n)).normalized()
    ay = n.cross(ax)
    ax2 = ax * math.cos(r) + ay * math.sin(r)
    return ax2, n.cross(ax2), n


def _blob(bm, center, ax, ay, n, rx, ry, rz, subdiv=2):
    tmp = bmesh.new()
    bmesh.ops.create_icosphere(tmp, subdivisions=subdiv, radius=1.0)
    for v in tmp.verts:
        p = v.co
        v.co = center + ax * (p.x * rx) + ay * (p.y * ry) + n * (p.z * rz)
    me = bpy.data.meshes.new("_blob")
    tmp.to_mesh(me)
    tmp.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)


def _ellipse_points(a, b, spacing):
    """Points at ~equal arc length around an ellipse."""
    samples = [(a * math.cos(TAU * i / 256), b * math.sin(TAU * i / 256)) for i in range(257)]
    lens = [0.0]
    for i in range(1, len(samples)):
        dx = samples[i][0] - samples[i - 1][0]
        dy = samples[i][1] - samples[i - 1][1]
        lens.append(lens[-1] + math.hypot(dx, dy))
    total = lens[-1]
    count = max(3, int(round(total / spacing)))
    out, j = [], 0
    for k in range(count):
        target = total * k / count
        while lens[j + 1] < target:
            j += 1
        out.append(samples[j])
    return out


def leaf_pad(bm, pad, phase=0):
    """pad = (x, y, z, a, b, rot, tilt_dir, tilt, s[, opts])
    a, b: half-size of the cluster; s: scallop (lobe) radius."""
    x, y, z, a, b, rot, tdir, tilt, s = pad[:9]
    opts = pad[9] if len(pad) > 9 else {}
    ax, ay, n = _pad_frame(tdir, tilt, rot)
    c = Vector((x, y, z))
    flat = opts.get("flat", 0.62)
    # body
    _blob(bm, c, ax, ay, n, max(a - 0.45 * s, s * 0.6), max(b - 0.45 * s, s * 0.6), s * 0.62, subdiv=3)
    # scalloped rim
    pts = _ellipse_points(max(a - 0.35 * s, 0.4 * s), max(b - 0.35 * s, 0.4 * s), spacing=1.42 * s)
    for i, (px, py) in enumerate(pts):
        k = LOBE_SIZES[(i + phase) % len(LOBE_SIZES)]
        lift = (0.12 if i % 2 == 0 else -0.04) * s
        _blob(bm, c + ax * px + ay * py + n * lift, ax, ay, n, s * k, s * k, s * k * flat)
    # lighter bumps on top (inset second ring), only for bigger clusters
    if min(a, b) > 2.2 * s and opts.get("top", True):
        ia, ib = (a - 0.35 * s) * 0.55, (b - 0.35 * s) * 0.55
        tpts = _ellipse_points(ia, ib, spacing=1.5 * s)
        for i, (px, py) in enumerate(tpts):
            k = LOBE_SIZES[(i + phase + 3) % len(LOBE_SIZES)] * 1.08
            _blob(bm, c + ax * px + ay * py + n * (0.42 * s), ax, ay, n, s * k, s * k, s * k * flat)
        _blob(bm, c + n * (0.5 * s), ax, ay, n, max(ia, s), max(ib, s), s * 0.7)


def build_pads(name, pads, mat=None, voxel=0.03, smooth_iter=4, target_tris=16000):
    bm = bmesh.new()
    for i, pad in enumerate(pads):
        leaf_pad(bm, pad, phase=i * 3)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    C.link(ob)
    rm = ob.modifiers.new("union", "REMESH")
    rm.mode = "VOXEL"
    rm.voxel_size = voxel
    rm.adaptivity = 0.0
    C.apply_modifiers(ob)
    ls = ob.modifiers.new("soften", "LAPLACIANSMOOTH")
    ls.iterations = smooth_iter
    ls.lambda_factor = 0.5
    ls.use_volume_preserve = True
    ls.use_normalized = True
    C.apply_modifiers(ob)
    tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if tris > target_tris:
        C.decimate(ob, target_tris / tris)
    ob.data.shade_smooth()
    if mat is not None:
        ob.data.materials.append(mat)
    return ob


# ------------------------------------------------------------- leaf cards
# The standard stylized-tree technique: hand-placed "bushes" (emitter volumes)
# covered by alpha leaf cards; the cards take their normals from the bush
# volume (normal transfer) so each bush shades as one soft form.
GOLDEN = math.radians(137.50776)


def _emitter_points(cuts):
    """Evenly spread unit-sphere points from a subdivided, spherified cube."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=cuts, use_grid_fill=True)
    pts = [v.co.normalized() for v in bm.verts]
    bm.free()
    return pts


# Hand-designed bush outlines: (a2, phase2, a3, phase3, top_bulge) — lumpy, not round.
BUSH_SHAPES = [
    (0.22, 0.0, 0.14, 0.5, 0.25),
    (0.12, 1.2, 0.24, 2.0, 0.10),
    (0.26, 2.5, 0.10, 0.3, 0.30),
    (0.06, 0.4, 0.26, 1.1, 0.18),
    (0.18, 3.0, 0.18, 4.0, 0.05),
]
# Card offsets out of the surface (x mean radius) — uneven so the rim is ragged.
INFLATE = [0.05, 0.28, 0.12, 0.34, 0.0, 0.2, 0.08, 0.3]


def _bush_point(d, c, r, flatten, shape, yaw):
    a2, p2, a3, p3, top = shape
    th = math.atan2(d.y, d.x) + yaw
    lump = 1.0 + a2 * math.cos(2 * th + p2) + a3 * math.cos(3 * th + p3)
    z = d.z if d.z > -flatten else -flatten + (d.z + flatten) * 0.35
    z += top * max(0.0, d.z) * math.cos(th * 1.0 + p3)
    return c + Vector((d.x * r[0] * lump, d.y * r[1] * lump, z * r[2]))


def _emitter_mesh(bm, c, r, flatten, shape=BUSH_SHAPES[0], yaw=0.0):
    tmp = bmesh.new()
    bmesh.ops.create_icosphere(tmp, subdivisions=3, radius=1.0)
    for v in tmp.verts:
        v.co = _bush_point(v.co.copy(), c, r, flatten, shape, yaw)
    me = bpy.data.meshes.new("_em")
    tmp.to_mesh(me)
    tmp.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)


def build_bushes(name, bushes, crown_center, mat=None, face_dir=(0.0, -1.0, 0.25),
                 card_scale=1.5, crown_blend=0.35, flatten=0.45, z_mul=0.72):
    """bushes: list of (x, y, z, rx, ry, rz[, card_scale_mul])
    Returns (cards_object, emitters_object). Emitters are only for baking."""
    cc = Vector(crown_center)
    fd = Vector(face_dir).normalized()
    up = Vector((0, 0, 1))
    right = up.cross(fd).normalized() if abs(fd.z) < 0.99 else Vector((1, 0, 0))
    upv = fd.cross(right).normalized()  # right x upv == fd -> cards face the preview camera

    bm = bmesh.new()
    em_bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    centers, offsets, normals, wind_h = [], [], [], []
    card_i = 0
    for bi, b in enumerate(bushes):
        x, y, z, rx, ry, rz = b[:6]
        mul = b[6] if len(b) > 6 else 1.0
        rz = rz * z_mul
        c = Vector((x, y, z))
        mean_r = (rx + ry + rz) / 3.0
        cuts = 2 if mean_r >= 0.45 else 1
        size = card_scale * mean_r * mul
        shape = BUSH_SHAPES[bi % len(BUSH_SHAPES)]
        yaw = bi * 1.9
        _emitter_mesh(em_bm, c, (rx, ry, rz), flatten, shape, yaw)
        for k, d in enumerate(_emitter_points(cuts)):
            p = _bush_point(d, c, (rx, ry, rz), flatten, shape, yaw)
            n_b = Vector((d.x / rx, d.y / ry, d.z / rz)).normalized()
            n_c = (p - cc).normalized()
            n = (n_b * (1.0 - crown_blend) + n_c * crown_blend).normalized()
            p = p + n_b * (INFLATE[(k + bi) % len(INFLATE)] * mean_r)   # ragged inflate
            ang = card_i * GOLDEN
            cell = (card_i * 3 + bi) % 4
            u0, v0 = (cell % 2) * 0.5, 0.5 - (cell // 2) * 0.5
            corners = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
            verts = []
            for cx_, cy_ in corners:
                ox = (cx_ * math.cos(ang) - cy_ * math.sin(ang)) * size * 0.5
                oy = (cx_ * math.sin(ang) + cy_ * math.cos(ang)) * size * 0.5
                verts.append(bm.verts.new(p + right * ox + upv * oy))
                centers.append(p)
                offsets.append((ox, oy))
                normals.append(n)
                wind_h.append(p.z)
            f = bm.faces.new(verts)
            for loop, (cx_, cy_) in zip(f.loops, corners):
                loop[uv_layer].uv = (u0 + (cx_ + 1) * 0.25, v0 + (cy_ + 1) * 0.25)
            card_i += 1

    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    # custom per-vertex data (vertex order == creation order)
    a_c = me.attributes.new("_center", "FLOAT_VECTOR", "POINT")
    # stored in three.js space (Y up) — the exporter does not convert custom attributes
    a_c.data.foreach_set("vector", [q for p in centers for q in (p.x, p.z, -p.y)])
    a_o = me.attributes.new("_offset", "FLOAT2", "POINT")
    a_o.data.foreach_set("vector", [q for o in offsets for q in o])
    me.normals_split_custom_set_from_vertices([tuple(n) for n in normals])
    ob = bpy.data.objects.new(name, me)
    C.link(ob)
    if mat is not None:
        me.materials.append(mat)

    em_me = bpy.data.meshes.new(name + "_emitters")
    em_bm.to_mesh(em_me)
    em_bm.free()
    em = bpy.data.objects.new(name + "_emitters", em_me)
    C.link(em)
    em.hide_render = True
    em.hide_set(True)
    return ob, em, centers, normals


def bake_cards(cards, centers, normals, occluders, top_z, wind_from=1.0, rays=14, dist=1.6):
    """AO per card (rays from the card centre into its hemisphere) + wind weight."""
    verts, polys, off = [], [], 0
    for o in occluders:
        mw = o.matrix_world
        verts += [mw @ v.co for v in o.data.vertices]
        polys += [[i + off for i in p.vertices] for p in o.data.polygons]
        off += len(o.data.vertices)
    bvh = BVHTree.FromPolygons(verts, polys)
    dirs = C._hemisphere_dirs(rays)
    cols = []
    cache = {}
    for p, n in zip(centers, normals):
        key = (round(p.x, 4), round(p.y, 4), round(p.z, 4))
        if key not in cache:
            t = n.orthogonal().normalized()
            b = n.cross(t)
            hits = 0
            for d in dirs:
                wd = t * d.x + b * d.y + n * d.z
                if bvh.ray_cast(p + n * 0.02, wd, dist)[0] is not None:
                    hits += 1
            ao = 1.0 - hits / len(dirs)
            wind = C.clamp((p.z - wind_from) / max(top_z - wind_from, 1.0)) ** 1.4
            cache[key] = (ao, wind, 0.0, 1.0)
        cols.append(cache[key])
    C.set_color_attr(cards.data, "Data", cols)


def finish_tree(name, wood, foliage, wind_from=1.0, wind_span=4.0):
    """Bake AO + wind weight into a 'Data' colour attribute and join into one object."""
    parts = [o for o in (wood, foliage) if o is not None]
    ao = C.bake_vertex_ao(parts, rays=16, dist=1.4)
    for ob in parts:
        cols = []
        for v, a in zip(ob.data.vertices, ao[ob.name]):
            wind = C.clamp((v.co.z - wind_from) / wind_span) ** 1.4
            cols.append((a, wind, 0.0, 1.0))
        C.set_color_attr(ob.data, "Data", cols)
    return C.join_objects(parts, name)
