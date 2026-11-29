"""Preview studio: toon-ish EEVEE render with ink lines so each asset can be judged
in (roughly) the target look before exporting. Preview materials are only for
Blender; the web app replaces materials by name with its own toon shader."""
import bpy
import math
from mathutils import Vector
from qcommon import hex_lin, link

INK = "#3a3a46"
SKY = "#dde3ee"


def setup(sc, sky_hex=SKY, sun_rot=(52.0, 0.0, 38.0)):
    # World: sky colour for camera rays, no ambient light (toon look comes from the sun only).
    world = bpy.data.worlds.get(sc.name + "_world") or bpy.data.worlds.new(sc.name + "_world")
    try:
        world.use_nodes = True
    except Exception:
        pass
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    lp = nt.nodes.new("ShaderNodeLightPath")
    bg_sky = nt.nodes.new("ShaderNodeBackground")
    bg_sky.inputs["Color"].default_value = hex_lin(sky_hex) + (1.0,)
    bg_dark = nt.nodes.new("ShaderNodeBackground")
    bg_dark.inputs["Color"].default_value = (0.0, 0.0, 0.0, 1.0)
    mixn = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(lp.outputs["Is Camera Ray"], mixn.inputs[0])
    nt.links.new(bg_dark.outputs[0], mixn.inputs[1])
    nt.links.new(bg_sky.outputs[0], mixn.inputs[2])
    nt.links.new(mixn.outputs[0], out.inputs["Surface"])
    sc.world = world

    sun_data = bpy.data.lights.new(sc.name + "_sun", "SUN")
    sun_data.energy = math.pi
    sun_data.angle = math.radians(2.0)
    sun = bpy.data.objects.new(sc.name + "_sun", sun_data)
    sun.rotation_euler = tuple(math.radians(a) for a in sun_rot)
    link(sun, sc)

    r = sc.render
    r.engine = "BLENDER_EEVEE"
    r.resolution_x = 900
    r.resolution_y = 900
    r.film_transparent = False
    r.image_settings.file_format = "PNG"
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"
    try:
        sc.eevee.taa_render_samples = 16
    except Exception:
        pass
    # Ink lines
    r.use_freestyle = True
    r.line_thickness_mode = "ABSOLUTE"
    r.line_thickness = 1.3
    vl = sc.view_layers[0]
    fs = vl.freestyle_settings
    ls = fs.linesets[0] if len(fs.linesets) else fs.linesets.new("ink")
    ls.select_silhouette = True
    ls.select_border = True
    ls.select_crease = False
    ls.linestyle.color = hex_lin(INK)
    ls.linestyle.thickness = 1.3
    return sun


def toon_preview(mat, lit_hex, shade_hex, mid=True):
    """Turn a material into a 2/3-band toon preview (keeps the material name)."""
    try:
        mat.use_nodes = True
    except Exception:
        pass
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    dif = nt.nodes.new("ShaderNodeBsdfDiffuse")
    dif.inputs["Color"].default_value = (1, 1, 1, 1)
    s2r = nt.nodes.new("ShaderNodeShaderToRGB")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "CONSTANT"
    lit = hex_lin(lit_hex) + (1.0,)
    shade = hex_lin(shade_hex) + (1.0,)
    els = ramp.color_ramp.elements
    els[0].position = 0.0
    els[0].color = shade
    els[1].position = 0.45
    els[1].color = lit
    if mid:
        e = els.new(0.2)
        e.color = tuple((a + b) * 0.5 for a, b in zip(lit, shade))
    em = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(dif.outputs[0], s2r.inputs[0])
    nt.links.new(s2r.outputs["Color"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], em.inputs["Color"])
    nt.links.new(em.outputs[0], out.inputs["Surface"])
    mat.diffuse_color = lit
    return mat


def leaf_card_preview(mat, lit_hex, shade_hex, atlas_path, ink_hex=INK):
    """Leaf-card preview: atlas alpha clip, toon ramp on the transferred normals,
    darkened by the baked AO in the 'Data' attribute (mirrors the web shader)."""
    try:
        mat.use_nodes = True
    except Exception:
        pass
    # BLENDED: EEVEE's dithered mode leaves black specks where many cards overlap
    try:
        mat.surface_render_method = "BLENDED"
        mat.use_transparency_overlap = True
    except Exception:
        pass
    nt = mat.node_tree
    nt.nodes.clear()
    L = nt.links.new
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    tex = nt.nodes.new("ShaderNodeTexImage")
    img = bpy.data.images.load(atlas_path, check_existing=True)
    img.reload()
    img.colorspace_settings.name = "Non-Color"
    tex.image = img
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    L(tex.outputs["Color"], sep.inputs["Color"])
    attr = nt.nodes.new("ShaderNodeAttribute")
    attr.attribute_name = "Data"
    asep = nt.nodes.new("ShaderNodeSeparateColor")
    L(attr.outputs["Color"], asep.inputs["Color"])
    aop = nt.nodes.new("ShaderNodeMath")
    aop.operation = "POWER"
    aop.inputs[1].default_value = 0.9
    L(asep.outputs[0], aop.inputs[0])
    dif = nt.nodes.new("ShaderNodeBsdfDiffuse")
    s2r = nt.nodes.new("ShaderNodeShaderToRGB")
    L(dif.outputs[0], s2r.inputs[0])
    lum = nt.nodes.new("ShaderNodeMath")
    lum.operation = "MULTIPLY"
    L(s2r.outputs["Color"], lum.inputs[0])
    L(aop.outputs[0], lum.inputs[1])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "CONSTANT"
    lit = hex_lin(lit_hex) + (1.0,)
    shade = hex_lin(shade_hex) + (1.0,)
    els = ramp.color_ramp.elements
    els[0].position = 0.0
    els[0].color = shade
    els[1].position = 0.42
    els[1].color = lit
    e = els.new(0.2)
    e.color = tuple(a * 0.5 + b * 0.5 for a, b in zip(lit, shade))
    L(lum.outputs[0], ramp.inputs["Fac"])
    # in-card value: 0.82 .. 1.0 from the R channel
    val = nt.nodes.new("ShaderNodeMapRange")
    val.inputs["To Min"].default_value = 0.9
    val.inputs["To Max"].default_value = 1.0
    L(sep.outputs[0], val.inputs["Value"])
    mul = nt.nodes.new("ShaderNodeMix")
    mul.data_type = "RGBA"
    mul.blend_type = "MULTIPLY"
    mul.inputs[0].default_value = 1.0
    L(ramp.outputs["Color"], mul.inputs[6])
    L(val.outputs[0], mul.inputs[7])
    ink = nt.nodes.new("ShaderNodeMix")
    ink.data_type = "RGBA"
    # ink only where the card sits on the silhouette of its bush (facing ~ 1)
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    rim = nt.nodes.new("ShaderNodeMapRange")
    rim.inputs["From Min"].default_value = 0.55
    rim.inputs["From Max"].default_value = 0.8
    L(lw.outputs["Facing"], rim.inputs["Value"])
    inkf = nt.nodes.new("ShaderNodeMath")
    inkf.operation = "MULTIPLY"
    L(sep.outputs[1], inkf.inputs[0])
    L(rim.outputs[0], inkf.inputs[1])
    L(inkf.outputs[0], ink.inputs[0])
    L(mul.outputs[2], ink.inputs[6])
    ink.inputs[7].default_value = hex_lin(ink_hex) + (1.0,)
    em = nt.nodes.new("ShaderNodeEmission")
    L(ink.outputs[2], em.inputs["Color"])
    clip = nt.nodes.new("ShaderNodeMath")
    clip.operation = "GREATER_THAN"
    clip.inputs[1].default_value = 0.5
    L(tex.outputs["Alpha"], clip.inputs[0])
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    mix = nt.nodes.new("ShaderNodeMixShader")
    L(clip.outputs[0], mix.inputs[0])
    L(tr.outputs[0], mix.inputs[1])
    L(em.outputs[0], mix.inputs[2])
    L(mix.outputs[0], out.inputs["Surface"])
    mat.diffuse_color = lit
    return mat


def exclude_from_ink(sc, objs):
    """Freestyle can't see alpha: keep leaf cards out of the preview ink lines."""
    col = bpy.data.collections.get("NoInk") or bpy.data.collections.new("NoInk")
    if col.name not in sc.collection.children:
        sc.collection.children.link(col)
    for o in objs:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        col.objects.link(o)
    ls = sc.view_layers[0].freestyle_settings.linesets[0]
    ls.select_by_collection = True
    ls.collection = col
    ls.collection_negation = "EXCLUSIVE"


def frame_camera(sc, objs, yaw_deg=25.0, pitch_deg=12.0, lens=50.0, margin=1.15, name="preview_cam"):
    cam = sc.objects.get(name)
    if cam is None:
        cd = bpy.data.cameras.new(name)
        cam = bpy.data.objects.new(name, cd)
        link(cam, sc)
    cam.data.lens = lens
    cam.data.clip_start = 0.01
    cam.data.clip_end = 2000.0
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
    center = (lo + hi) * 0.5
    radius = (hi - lo).length * 0.5 * margin
    fov = 2.0 * math.atan(18.0 / lens)
    dist = radius / math.sin(fov * 0.5)
    yaw, pitch = math.radians(yaw_deg), math.radians(pitch_deg)
    d = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    cam.location = center + d * dist
    cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    sc.camera = cam
    return cam


def render_preview(sc, path, objs=None, yaw=25.0, pitch=12.0, lens=50.0, res=900, margin=1.15):
    if objs:
        frame_camera(sc, objs, yaw, pitch, lens, margin)
    sc.render.resolution_x = res
    sc.render.resolution_y = res
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True, scene=sc.name)
    return path
