"""Skybox: one painted sky scene rendered as 360° equirectangular panoramas
(Cycles panoramic camera), one per time of day. The game only uses these
textures — there are no cloud objects in the 3D scene.

Mapping (verified with markers): image centre = +X, up = top, Blender +Y is a
quarter turn left. In three.js space (Y up):
    u = 0.5 + atan(d.z, d.x) / 2pi,   v = 0.5 + asin(d.y) / pi   (flipY = true)
Morning sun glow sits at +X (east), evening glow at -X (west).
"""
import bpy
import bmesh
import math
import os
from mathutils import Vector
import qcommon as C

R_SKY = 9000.0          # dome radius
CLOUD_DIST = 4000.0
SEA_Z = -350.0

PALETTES = {
    "day": dict(zenith="#c9d4ea", mid="#d8e0ef", horizon="#e9ecf3", low="#e0e5ef",
                sea_gap="#cdd6e8", sea_shade="#e6e1e3", sea_lit="#f7f3ea", ink="#4a4a58",
                cloud_lit="#f7f3ea", cloud_shade="#e4dfe0", hills="#a7b4a8", island="#b6c0b9",
                glow="#ffffff", glow_amt=0.0, sun=(1.0, 0.0, 0.2), night=False),
    "morning": dict(zenith="#b8c3e0", mid="#d9d3e6", horizon="#f6d8cc", low="#efd8d6",
                    sea_gap="#d9cbd8", sea_shade="#ead6d6", sea_lit="#fbe9df", ink="#544a5e",
                    cloud_lit="#fce9dd", cloud_shade="#e8d0d2", hills="#aaa6b6", island="#bbb3c1",
                    glow="#ffdcbc", glow_amt=0.65, sun=(1.0, 0.25, 0.06), night=False),
    "evening": dict(zenith="#9aa0cf", mid="#c6b5d6", horizon="#f3c3a5", low="#e1bcc2",
                    sea_gap="#b9a8c6", sea_shade="#d9b9c2", sea_lit="#f6d6c4", ink="#4a3f58",
                    cloud_lit="#f7d5c0", cloud_shade="#cdb3c6", hills="#8f89a8", island="#a39ab6",
                    glow="#ffc294", glow_amt=0.75, sun=(-1.0, -0.2, 0.06), night=False),
    "night": dict(zenith="#141a36", mid="#20284e", horizon="#35406c", low="#283056",
                  sea_gap="#1d2446", sea_shade="#343e68", sea_lit="#4a5480", ink="#0e1226",
                  cloud_lit="#56618b", cloud_shade="#38416d", hills="#262e54", island="#2d365e",
                  glow="#9fb0e8", glow_amt=0.0, sun=(-0.3, 0.6, 0.7), night=True),
}

# Hand-placed sky clouds: (azimuth°, elevation°, width°, atlas cell, mirrored)
# azimuth is measured in Blender XY (0 = +X, 90 = +Y)
CLOUD_CARDS = [
    (10, 6, 34, 0, False), (48, 14, 22, 2, True), (75, 4, 28, 1, False), (110, 9, 30, 3, False),
    (150, 18, 20, 2, False), (175, 5, 36, 0, True), (210, 11, 26, 1, True), (245, 3, 30, 3, True),
    (280, 15, 22, 2, False), (305, 7, 32, 1, False), (335, 22, 18, 2, True), (355, 2, 24, 3, False),
    (60, 34, 22, 0, False), (232, 40, 20, 1, True), (128, 28, 16, 2, True),
]

# Distant hills rising out of the cloud sea: (azimuth°, width, top elevation°, bumps)
HILLS = [
    (25, 3200, 2.6, [(0.0, 1.0), (-0.45, 0.55), (0.5, 0.7)]),
    (95, 2600, 1.8, [(0.0, 1.0), (0.4, 0.6)]),
    (200, 3600, 2.2, [(-0.2, 1.0), (0.35, 0.75), (-0.6, 0.5)]),
    (290, 2800, 3.0, [(0.1, 1.0), (-0.4, 0.65)]),
]

# Far floating islands: (azimuth°, distance, elevation°, size)
ISLANDS = [(60, 2600, 1.2, 160), (165, 3200, -0.4, 120), (320, 2400, 2.0, 140)]


def _dir(az, el):
    a, e = math.radians(az), math.radians(el)
    return Vector((math.cos(e) * math.cos(a), math.cos(e) * math.sin(a), math.sin(e)))


def _facing_matrix(pos):
    """Plane in XY rotated so its +Z faces the origin, X horizontal."""
    to_cam = (-pos).normalized()
    return to_cam.to_track_quat("Z", "Y").to_matrix().to_4x4()


def _flat_shape(name, pts2d, pos, mat):
    bm = bmesh.new()
    vs = [bm.verts.new((x, y, 0.0)) for x, y in pts2d]
    bm.faces.new(vs)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    C.link(ob)
    m = _facing_matrix(pos)
    m.translation = pos
    ob.matrix_world = m
    return ob


def _circle_pts(r, n=48, cx=0.0, cy=0.0):
    return [(cx + r * math.cos(math.tau * i / n), cy + r * math.sin(math.tau * i / n)) for i in range(n)]


# ------------------------------------------------------------------ materials
def _emit(name):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    try:
        mat.use_nodes = True
    except Exception:
        pass
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    em.name = "EMIT"
    nt.links.new(em.outputs[0], out.inputs["Surface"])
    return mat


def _dome_material():
    mat = bpy.data.materials.get("sky_dome") or bpy.data.materials.new("sky_dome")
    try:
        mat.use_nodes = True
    except Exception:
        pass
    nt = mat.node_tree
    nt.nodes.clear()
    L = nt.links.new
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    nrm = nt.nodes.new("ShaderNodeVectorMath")
    nrm.operation = "NORMALIZE"
    L(geo.outputs["Position"], nrm.inputs[0])
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    L(nrm.outputs[0], sep.inputs[0])
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.inputs["From Min"].default_value = -1.0
    mr.inputs["From Max"].default_value = 1.0
    L(sep.outputs["Z"], mr.inputs["Value"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.name = "RAMP"
    els = ramp.color_ramp.elements
    els[0].position = 0.0
    els[1].position = 1.0
    for p in (0.44, 0.5, 0.58):
        els.new(p)
    L(mr.outputs[0], ramp.inputs["Fac"])
    # sun glow
    dot = nt.nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    dot.name = "SUNDOT"
    L(nrm.outputs[0], dot.inputs[0])
    gmr = nt.nodes.new("ShaderNodeMapRange")
    gmr.inputs["From Min"].default_value = 0.55
    gmr.inputs["From Max"].default_value = 1.0
    L(dot.outputs["Value"], gmr.inputs["Value"])
    gp = nt.nodes.new("ShaderNodeMath")
    gp.operation = "POWER"
    gp.inputs[1].default_value = 2.2
    L(gmr.outputs[0], gp.inputs[0])
    gm = nt.nodes.new("ShaderNodeMath")
    gm.operation = "MULTIPLY"
    gm.name = "GLOWAMT"
    L(gp.outputs[0], gm.inputs[0])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.name = "GLOWMIX"
    L(gm.outputs[0], mix.inputs[0])
    L(ramp.outputs["Color"], mix.inputs[6])
    em = nt.nodes.new("ShaderNodeEmission")
    L(mix.outputs[2], em.inputs["Color"])
    L(em.outputs[0], out.inputs["Surface"])
    return mat


def _sea_material():
    mat = bpy.data.materials.get("sky_sea") or bpy.data.materials.new("sky_sea")
    try:
        mat.use_nodes = True
    except Exception:
        pass
    nt = mat.node_tree
    nt.nodes.clear()
    L = nt.links.new
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    # round puffs fused with a smooth union (a true distance field -> even ink width)
    vo = nt.nodes.new("ShaderNodeTexVoronoi")
    vo.voronoi_dimensions = "2D"
    vo.feature = "SMOOTH_F1"
    vo.inputs["Scale"].default_value = 0.0062
    vo.inputs["Smoothness"].default_value = 0.45
    vo.inputs["Randomness"].default_value = 0.9
    L(tc.outputs["Object"], vo.inputs["Vector"])
    # second, larger layer decides where the cloud banks are (gaps between them)
    big = nt.nodes.new("ShaderNodeTexVoronoi")
    big.voronoi_dimensions = "2D"
    big.feature = "SMOOTH_F1"
    big.inputs["Scale"].default_value = 0.0011
    big.inputs["Smoothness"].default_value = 1.0
    L(tc.outputs["Object"], big.inputs["Vector"])
    add = nt.nodes.new("ShaderNodeMath")
    add.operation = "MULTIPLY_ADD"
    L(big.outputs["Distance"], add.inputs[0])
    add.inputs[1].default_value = 0.32
    L(vo.outputs["Distance"], add.inputs[2])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.name = "RAMP"
    ramp.color_ramp.interpolation = "CONSTANT"
    els = ramp.color_ramp.elements
    # lit core -> shaded rim -> ink line -> gap
    els[0].position = 0.0
    els[1].position = 0.63
    els.new(0.675)
    els.new(0.69)
    L(add.outputs[0], ramp.inputs["Fac"])
    cam = nt.nodes.new("ShaderNodeCameraData")
    fmr = nt.nodes.new("ShaderNodeMapRange")
    fmr.inputs["From Min"].default_value = 2500.0
    fmr.inputs["From Max"].default_value = 15000.0
    L(cam.outputs["View Distance"], fmr.inputs["Value"])
    fp = nt.nodes.new("ShaderNodeMath")
    fp.operation = "POWER"
    fp.inputs[1].default_value = 0.6
    L(fmr.outputs[0], fp.inputs[0])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.name = "FADE"
    L(fp.outputs[0], mix.inputs[0])
    L(ramp.outputs["Color"], mix.inputs[6])
    em = nt.nodes.new("ShaderNodeEmission")
    L(mix.outputs[2], em.inputs["Color"])
    L(em.outputs[0], out.inputs["Surface"])
    return mat


def _cloud_material(cell, mirrored, atlas):
    name = f"sky_cloud_{cell}_{int(mirrored)}"
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    try:
        mat.use_nodes = True
    except Exception:
        pass
    nt = mat.node_tree
    nt.nodes.clear()
    L = nt.links.new
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    L(tc.outputs["UV"], sep.inputs[0])
    # atlas cell transform: u' = (cellx + (mirrored ? 1-u : u)) / 2 ; v' = (celly + v) / 2
    um = nt.nodes.new("ShaderNodeMath")
    if mirrored:
        um.operation = "SUBTRACT"
        um.inputs[0].default_value = 1.0
        L(sep.outputs["X"], um.inputs[1])
    else:
        um.operation = "ADD"
        um.inputs[1].default_value = 0.0
        L(sep.outputs["X"], um.inputs[0])
    ua = nt.nodes.new("ShaderNodeMath")
    ua.operation = "MULTIPLY_ADD"
    L(um.outputs[0], ua.inputs[0])
    ua.inputs[1].default_value = 0.5
    ua.inputs[2].default_value = (cell % 2) * 0.5
    va = nt.nodes.new("ShaderNodeMath")
    va.operation = "MULTIPLY_ADD"
    L(sep.outputs["Y"], va.inputs[0])
    va.inputs[1].default_value = 0.5
    va.inputs[2].default_value = (1 - cell // 2) * 0.5
    comb = nt.nodes.new("ShaderNodeCombineXYZ")
    L(ua.outputs[0], comb.inputs["X"])
    L(va.outputs[0], comb.inputs["Y"])
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = atlas
    tex.extension = "CLIP"
    L(comb.outputs[0], tex.inputs["Vector"])
    ch = nt.nodes.new("ShaderNodeSeparateColor")
    L(tex.outputs["Color"], ch.inputs[0])
    m1 = nt.nodes.new("ShaderNodeMix")
    m1.data_type = "RGBA"
    m1.name = "LIT"
    L(ch.outputs[0], m1.inputs[0])
    m2 = nt.nodes.new("ShaderNodeMix")
    m2.data_type = "RGBA"
    m2.name = "INK"
    L(ch.outputs[1], m2.inputs[0])
    L(m1.outputs[2], m2.inputs[6])
    em = nt.nodes.new("ShaderNodeEmission")
    L(m2.outputs[2], em.inputs["Color"])
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    ms = nt.nodes.new("ShaderNodeMixShader")
    L(tex.outputs["Alpha"], ms.inputs[0])
    L(tr.outputs[0], ms.inputs[1])
    L(em.outputs[0], ms.inputs[2])
    L(ms.outputs[0], out.inputs["Surface"])
    return mat


# ------------------------------------------------------------------ build
MINIMAL = True   # user wants a very minimal sky: gradient, glow, stars & moon only


def build():
    sc = C.fresh_scene("Sky")
    sc.render.engine = "CYCLES"
    sc.cycles.samples = 24
    try:
        sc.cycles.use_denoising = False
    except Exception:
        pass
    sc.cycles.max_bounces = 0
    sc.cycles.transparent_max_bounces = 32
    sc.render.filter_size = 1.0
    sc.render.resolution_x = 4096
    sc.render.resolution_y = 2048
    sc.render.resolution_percentage = 100
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"
    sc.render.film_transparent = False

    cd = bpy.data.cameras.new("sky_pano")
    cd.type = "PANO"
    try:
        cd.panorama_type = "EQUIRECTANGULAR"
    except Exception:
        cd.cycles.panorama_type = "EQUIRECTANGULAR"
    cd.clip_end = 50000.0
    cam = bpy.data.objects.new("sky_pano", cd)
    cam.rotation_euler = (math.radians(90), 0.0, math.radians(-90))
    C.link(cam, sc)
    sc.camera = cam

    # dome
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=64, v_segments=32, radius=R_SKY)
    dome = C.obj_from_bmesh("sky_dome", bm)
    dome.data.materials.append(_dome_material())

    if MINIMAL:
        _night_sky(sc)
        return sc

    # cloud sea
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, radius=40000.0, segments=128)
    sea = C.obj_from_bmesh("sky_sea", bm, smooth=False)
    sea.location = (0.0, 0.0, SEA_Z)
    sea.data.materials.append(_sea_material())

    # distant hills (silhouettes standing in the cloud sea)
    m_hills = _emit("sky_hills")
    for i, (az, width, top_el, bumps) in enumerate(HILLS):
        dist = 6500.0
        top = dist * math.tan(math.radians(top_el)) - SEA_Z
        pts = []
        n = 40
        for k in range(n + 1):
            x = -1.0 + 2.0 * k / n
            h = 0.0
            for bx, bh in bumps:
                h = max(h, bh * max(0.0, 1.0 - ((x - bx) / 0.6) ** 2) ** 0.7)
            pts.append((x * width * 0.5, h * top))
        pts += [(width * 0.5, -60.0), (-width * 0.5, -60.0)]
        pos = _dir(az, 0.0) * dist
        pos.z = SEA_Z - 40.0
        _flat_shape(f"sky_hill{i}", pts, pos, m_hills)

    # far floating islands
    m_isl = _emit("sky_island")
    for i, (az, dist, el, size) in enumerate(ISLANDS):
        s = size
        outline = [(-1.0, 0.0), (-0.96, 0.08), (-0.7, 0.1),
                   (-0.62, 0.22), (-0.52, 0.3), (-0.4, 0.31), (-0.3, 0.24), (-0.26, 0.12),   # tree 1
                   (0.18, 0.12), (0.22, 0.2), (0.3, 0.27), (0.4, 0.28), (0.48, 0.22), (0.5, 0.11),  # tree 2
                   (0.85, 0.1), (1.0, 0.04), (0.98, -0.06), (0.75, -0.12),
                   (0.5, -0.3), (0.3, -0.5), (0.12, -0.72), (-0.02, -0.62), (-0.2, -0.42), (-0.55, -0.2), (-0.9, -0.08)]
        pts = [(x * s, y * s) for x, y in outline]
        _flat_shape(f"sky_island{i}", pts, _dir(az, el) * dist, m_isl)

    # clouds (painted cut-outs from clouds.png)
    atlas = bpy.data.images.load(os.path.join(C.TEXTURES, "clouds.png"), check_existing=True)
    atlas.reload()
    atlas.colorspace_settings.name = "Non-Color"
    for i, (az, el, wdeg, cell, mir) in enumerate(CLOUD_CARDS):
        w = 2.0 * CLOUD_DIST * math.tan(math.radians(wdeg) * 0.5)
        h = w * 0.5
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new("UVMap")
        vs = [bm.verts.new((-w / 2, -h / 2, 0)), bm.verts.new((w / 2, -h / 2, 0)),
              bm.verts.new((w / 2, h / 2, 0)), bm.verts.new((-w / 2, h / 2, 0))]
        f = bm.faces.new(vs)
        for loop, (u, v) in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
            loop[uv].uv = (u, v)
        me = bpy.data.meshes.new(f"sky_cloud{i}")
        bm.to_mesh(me)
        bm.free()
        me.materials.append(_cloud_material(cell, mir, atlas))
        ob = bpy.data.objects.new(f"sky_cloud{i}", me)
        C.link(ob)
        pos = _dir(az, el) * CLOUD_DIST
        m = _facing_matrix(pos)
        m.translation = pos
        ob.matrix_world = m

    _night_sky(sc)
    return sc


def _night_sky(sc):
    """Stars, sparkles and the moon (excluded in daylight renders)."""
    for old in [c for c in bpy.data.collections if c.name.startswith("sky_night")]:
        bpy.data.collections.remove(old)
    night = bpy.data.collections.new("sky_night")
    sc.collection.children.link(night)
    m_star = _emit("sky_star")
    g = 1.32471795724474602596
    a1, a2 = 1.0 / g, 1.0 / (g * g)
    sizes = [9.0, 12.0, 15.0, 20.0, 11.0, 14.0]
    star_objs = []
    for k in range(380):
        u = (0.5 + a1 * (k + 1)) % 1.0
        v = (0.5 + a2 * (k + 1)) % 1.0
        az = u * 360.0
        el = math.degrees(math.asin(0.1 + 0.9 * v))
        pos = _dir(az, el) * 3800.0
        star_objs.append(_flat_shape(f"star{k}", _circle_pts(sizes[k % len(sizes)], 8), pos, m_star))
    for k in range(14):
        u = (0.21 + a1 * (k + 7) * 3.0) % 1.0
        v = (0.43 + a2 * (k + 7) * 3.0) % 1.0
        pos = _dir(u * 360.0, math.degrees(math.asin(0.2 + 0.75 * v))) * 3800.0
        r1, r2 = 46.0, 9.0
        pts = []
        for j in range(8):
            ang = math.tau * j / 8 + math.pi / 2
            rr = r1 if j % 2 == 0 else r2
            pts.append((rr * math.cos(ang), rr * math.sin(ang)))
        star_objs.append(_flat_shape(f"sparkle{k}", pts, pos, m_star))
    m_moon = _emit("sky_moon")
    m_moon_ink = _emit("sky_moon_ink")
    m_moon_shadow = _emit("sky_moon_shadow")
    mpos = _dir(215.0, 38.0) * 3700.0
    star_objs.append(_flat_shape("moon_ink", _circle_pts(238.0, 64), mpos * 1.002, m_moon_ink))
    star_objs.append(_flat_shape("moon", _circle_pts(228.0, 64), mpos, m_moon))
    star_objs.append(_flat_shape("moon_shadow", _circle_pts(214.0, 64, 100.0, 58.0), mpos * 0.998, m_moon_shadow))
    for o in star_objs:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        night.objects.link(o)


def _set_rgba(node_input, hex_):
    node_input.default_value = C.hex_lin(hex_) + (1.0,)


def apply_palette(sc, name):
    p = PALETTES[name]
    dome = bpy.data.materials["sky_dome"].node_tree
    els = dome.nodes["RAMP"].color_ramp.elements
    for el, key in zip(els, ["low", "low", "horizon", "mid", "zenith"]):
        el.color = C.hex_lin(p[key]) + (1.0,)
    sd = Vector(p["sun"]).normalized()
    dome.nodes["SUNDOT"].inputs[1].default_value = sd
    dome.nodes["GLOWAMT"].inputs[1].default_value = p["glow_amt"]
    _set_rgba(dome.nodes["GLOWMIX"].inputs[7], p["glow"])
    if MINIMAL:
        _night_colours(sc, p)
        return
    sea = bpy.data.materials["sky_sea"].node_tree
    sels = sea.nodes["RAMP"].color_ramp.elements
    for el, key in zip(sels, ["sea_lit", "sea_shade", "ink", "sea_gap"]):
        el.color = C.hex_lin(p[key]) + (1.0,)
    _set_rgba(sea.nodes["FADE"].inputs[7], p["horizon"])
    bpy.data.materials["sky_hills"].node_tree.nodes["EMIT"].inputs["Color"].default_value = C.hex_lin(p["hills"]) + (1.0,)
    bpy.data.materials["sky_island"].node_tree.nodes["EMIT"].inputs["Color"].default_value = C.hex_lin(p["island"]) + (1.0,)
    for mat in bpy.data.materials:
        if mat.name.startswith("sky_cloud_"):
            nt = mat.node_tree
            _set_rgba(nt.nodes["LIT"].inputs[6], p["cloud_shade"])
            _set_rgba(nt.nodes["LIT"].inputs[7], p["cloud_lit"])
            _set_rgba(nt.nodes["INK"].inputs[7], p["ink"])
    _night_colours(sc, p)


def _night_colours(sc, p):
    bpy.data.materials["sky_star"].node_tree.nodes["EMIT"].inputs["Color"].default_value = C.hex_lin("#f3f0e2") + (1.0,)
    bpy.data.materials["sky_moon"].node_tree.nodes["EMIT"].inputs["Color"].default_value = C.hex_lin("#f4efd9") + (1.0,)
    bpy.data.materials["sky_moon_ink"].node_tree.nodes["EMIT"].inputs["Color"].default_value = C.hex_lin("#0e1226") + (1.0,)
    bpy.data.materials["sky_moon_shadow"].node_tree.nodes["EMIT"].inputs["Color"].default_value = C.hex_lin(p["zenith"]) + (1.0,)
    lc = sc.view_layers[0].layer_collection.children.get("sky_night")
    if lc is not None:
        lc.exclude = not p["night"]


def render(sc, name, scale=100, fmt="WEBP"):
    apply_palette(sc, name)
    sc.render.resolution_percentage = scale
    sc.render.image_settings.file_format = fmt
    if fmt == "WEBP":
        sc.render.image_settings.quality = 92
    sc.render.image_settings.color_mode = "RGB"
    ext = "webp" if fmt == "WEBP" else "png"
    path = os.path.join(C.TEXTURES, f"sky_{name}.{ext}")
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True, scene=sc.name)
    return path
