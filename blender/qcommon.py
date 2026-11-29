"""Shared helpers for the Qualia Blender asset scripts.

Coordinate convention
---------------------
All layout data is written in three.js space (Y up, metres). Blender is Z up,
so geometry is created with `to_b(x, y, z)` and the glTF exporter (+Y up)
converts it back. JSON/binary side files are written in three.js space too.
"""
import bpy
import bmesh
import math
import os
import random
from mathutils import Vector, Matrix, noise
from mathutils.bvhtree import BVHTree

ROOT = r"C:\Users\Emanuel\Documents\GitHub\qualia"
MODELS = os.path.join(ROOT, "web", "public", "models")
TEXTURES = os.path.join(ROOT, "web", "public", "textures")
os.makedirs(MODELS, exist_ok=True)
os.makedirs(TEXTURES, exist_ok=True)

TAU = math.pi * 2.0


# ---------------------------------------------------------------- math utils
def clamp(x, a=0.0, b=1.0):
    return a if x < a else b if x > b else x


def mix(a, b, t):
    return a + (b - a) * t


def smoothstep(e0, e1, x):
    t = clamp((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def to_b(x, y, z):
    """three.js (Y-up) -> Blender (Z-up)."""
    return Vector((x, -z, y))


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))


def hex_lin(h):
    return tuple(srgb_to_linear(c) for c in hex_rgb(h))


def fbm3(p, octaves=4, lac=2.0, gain=0.5):
    """Fractal Perlin noise, roughly in [-1, 1]."""
    s, amp, norm = 0.0, 1.0, 0.0
    q = Vector(p)
    for _ in range(octaves):
        s += amp * noise.noise(q)
        norm += amp
        amp *= gain
        q = q * lac
    return s / norm


# ------------------------------------------------------------- scene helpers
def fresh_scene(name):
    """Delete a scene of that name (and its objects), create it anew, make it active.
    In background mode (no window) the current scene is emptied and reused."""
    if not bpy.context.window_manager.windows:
        sc = bpy.context.scene
        for o in list(sc.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        sc.name = name
        return sc
    old = bpy.data.scenes.get(name)
    if old is not None:
        for o in list(old.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.scenes.remove(old)
    sc = bpy.data.scenes.new(name)
    bpy.context.window_manager.windows[0].scene = sc
    return sc


def purge():
    try:
        bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
    except Exception:
        pass


def link(obj, sc=None):
    (sc or bpy.context.scene).collection.objects.link(obj)
    return obj


def obj_from_bmesh(name, bm, sc=None, smooth=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        me.shade_smooth()
    ob = bpy.data.objects.new(name, me)
    link(ob, sc)
    return ob


def material(name, color_hex="#cccccc"):
    """A preview material. The web app swaps it for a toon material by *name*."""
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
    try:
        mat.use_nodes = True
    except Exception:
        pass
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    col = hex_lin(color_hex) + (1.0,)
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = col
        bsdf.inputs["Roughness"].default_value = 1.0
    mat.diffuse_color = col
    return mat


def emission_material(name, rgba):
    """Flat emission material (used to render data/mask textures)."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    try:
        mat.use_nodes = True
    except Exception:
        pass
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = rgba
    em.inputs["Strength"].default_value = 1.0
    nt.links.new(em.outputs["Emission"], out.inputs["Surface"])
    return mat


def set_color_attr(me, name, colors):
    """colors: list of (r, g, b, a) per vertex (linear floats)."""
    if name in me.color_attributes:
        me.color_attributes.remove(me.color_attributes[name])
    attr = me.color_attributes.new(name, "FLOAT_COLOR", "POINT")
    flat = [c for col in colors for c in col]
    attr.data.foreach_set("color", flat)
    me.color_attributes.active_color = attr
    try:
        me.color_attributes.render_color_index = me.color_attributes.active_color_index
    except Exception:
        pass
    return attr


def join_objects(objs, name):
    """Join meshes into one object (keeps material slots)."""
    bm = bmesh.new()
    mats = []
    for o in objs:
        me = o.data
        tmp = bmesh.new()
        tmp.from_mesh(me)
        tmp.transform(o.matrix_world)
        remap = []
        for m in me.materials:
            if m not in mats:
                mats.append(m)
            remap.append(mats.index(m))
        for f in tmp.faces:
            if remap:
                f.material_index = remap[f.material_index]
        me2 = bpy.data.meshes.new("_tmp")
        tmp.to_mesh(me2)
        tmp.free()
        bm.from_mesh(me2)
        bpy.data.meshes.remove(me2)
    for o in objs:
        bpy.data.objects.remove(o, do_unlink=True)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    me.shade_smooth()
    ob = bpy.data.objects.new(name, me)
    link(ob)
    return ob


def apply_modifiers(ob):
    """Bake the evaluated (modified) mesh back into the object."""
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
    old = ob.data
    ob.modifiers.clear()
    ob.data = me
    if old.users == 0:
        bpy.data.meshes.remove(old)
    return ob


def decimate(ob, ratio):
    """Collapse-decimate an object's mesh in place (keeps the silhouette)."""
    mod = ob.modifiers.new("decimate", "DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    return apply_modifiers(ob)


def mesh_from_evaluated(ob, name):
    """Create a new mesh object from any evaluated object (metaball, curve...)."""
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev, depsgraph=dg)
    me.name = name
    o = bpy.data.objects.new(name, me)
    link(o)
    o.matrix_world = ob.matrix_world.copy()
    return o


# ----------------------------------------------------------- geometry builders
def add_tube(bm, pts, radii, segs=8, cap_end=True, cap_start=False):
    """Tapered tube along a polyline with parallel-transport frames."""
    n = len(pts)
    tans = []
    for i in range(n):
        a = pts[max(i - 1, 0)]
        b = pts[min(i + 1, n - 1)]
        tans.append((b - a).normalized())
    up = Vector((0, 0, 1)) if abs(tans[0].z) < 0.9 else Vector((1, 0, 0))
    nrm = tans[0].cross(up).normalized()
    rings = []
    for i in range(n):
        if i > 0:
            ax = tans[i - 1].cross(tans[i])
            if ax.length > 1e-6:
                ang = tans[i - 1].angle(tans[i])
                nrm = Matrix.Rotation(ang, 3, ax.normalized()) @ nrm
        bin_ = tans[i].cross(nrm)
        ring = []
        for s in range(segs):
            a = TAU * s / segs
            ring.append(bm.verts.new(pts[i] + (nrm * math.cos(a) + bin_ * math.sin(a)) * radii[i]))
        rings.append(ring)
    for i in range(n - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segs):
            bm.faces.new((r0[s], r0[(s + 1) % segs], r1[(s + 1) % segs], r1[s]))
    if cap_end:
        tip = bm.verts.new(pts[-1] + tans[-1] * radii[-1] * 0.8)
        r = rings[-1]
        for s in range(segs):
            bm.faces.new((r[s], r[(s + 1) % segs], tip))
    if cap_start:
        tip = bm.verts.new(pts[0] - tans[0] * radii[0] * 0.5)
        r = rings[0]
        for s in range(segs):
            bm.faces.new((r[(s + 1) % segs], r[s], tip))
    return rings


def rounded_rock(bm_or_none, size, seed, roundness=0.5, cuts=3, bumps=0.08, matrix=None):
    """Irregular rounded block: subdivided cube -> partly spherified -> noise.
    size = (sx, sy, sz) full extents in Blender axes. Returns a bmesh."""
    bm = bm_or_none or bmesh.new()
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    bmesh.ops.subdivide_edges(tmp, edges=tmp.edges[:], cuts=cuts, use_grid_fill=True)
    rng = random.Random(seed)
    off = Vector((rng.uniform(-50, 50), rng.uniform(-50, 50), rng.uniform(-50, 50)))
    sx, sy, sz = size
    for v in tmp.verts:
        c = v.co.copy()  # in [-0.5, 0.5]^3
        sph = c.normalized() * 0.5
        c = c.lerp(sph * 1.15, roundness)
        n1 = noise.noise(c * 2.2 + off)
        n2 = noise.noise(c * 5.0 + off * 1.7)
        c = c * (1.0 + bumps * n1 + bumps * 0.35 * n2)
        v.co = Vector((c.x * sx, c.y * sy, c.z * sz))
    if matrix is not None:
        tmp.transform(matrix)
    me = bpy.data.meshes.new("_rock")
    tmp.to_mesh(me)
    tmp.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)
    return bm


# ------------------------------------------------------------- ambient occlusion
def _hemisphere_dirs(n):
    dirs = []
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(n):
        z = 1.0 - (i + 0.5) / n  # cosine-ish distribution toward the pole
        r = math.sqrt(max(0.0, 1.0 - z * z))
        a = golden * i
        dirs.append(Vector((math.cos(a) * r, math.sin(a) * r, z)))
    return dirs


def bake_vertex_ao(objs, rays=20, dist=2.0, bias=0.02, extra_occluders=()):
    """Per-vertex ambient occlusion via BVH ray casts. Returns {obj.name: [ao...]}."""
    verts, polys, off = [], [], 0
    for o in list(objs) + list(extra_occluders):
        mw = o.matrix_world
        verts += [mw @ v.co for v in o.data.vertices]
        polys += [[i + off for i in p.vertices] for p in o.data.polygons]
        off += len(o.data.vertices)
    bvh = BVHTree.FromPolygons(verts, polys)
    dirs = _hemisphere_dirs(rays)
    out = {}
    for o in objs:
        mw = o.matrix_world
        nm = mw.to_3x3().inverted().transposed()
        res = []
        for v in o.data.vertices:
            n = (nm @ v.normal).normalized()
            p = mw @ v.co + n * bias
            t = n.orthogonal().normalized()
            b = n.cross(t)
            hits = 0
            for d in dirs:
                wd = t * d.x + b * d.y + n * d.z
                loc, _, _, _ = bvh.ray_cast(p, wd, dist)
                if loc is not None:
                    hits += 1
            res.append(1.0 - hits / len(dirs))
        out[o.name] = res
    return out


# ------------------------------------------------------------------- exporting
def export_glb(path, objects, attributes=False):
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    for o in objects:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        export_attributes=attributes,
        use_active_scene=True,
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_normals=True,
        export_texcoords=True,
        export_materials="EXPORT",
        export_image_format="NONE",
        export_vertex_color="ACTIVE",
        export_all_vertex_colors=False,
        export_extras=True,
        export_animations=False,
    )
    return os.path.getsize(path)


# --------------------------------------------------------------- texture render
def setup_ortho_render(sc, res_x, res_y, ortho_w, center=(0.0, 0.0), raw=True, samples=32):
    cam_data = bpy.data.cameras.new(sc.name + "_cam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = ortho_w
    cam_data.clip_start = 0.01
    cam_data.clip_end = 100.0
    cam = bpy.data.objects.new(sc.name + "_cam", cam_data)
    cam.location = (center[0], center[1], 20.0)
    link(cam, sc)
    sc.camera = cam
    r = sc.render
    r.engine = "BLENDER_EEVEE"
    r.film_transparent = True
    r.resolution_x = res_x
    r.resolution_y = res_y
    r.resolution_percentage = 100
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGBA"
    r.image_settings.color_depth = "8"
    try:
        r.filter_size = 1.2
    except Exception:
        pass
    vs = sc.view_settings
    vs.view_transform = "Raw" if raw else "Standard"
    vs.look = "None"
    vs.exposure = 0.0
    vs.gamma = 1.0
    try:
        sc.eevee.taa_render_samples = samples
    except Exception:
        pass
    return cam


def render_to(sc, path):
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True, scene=sc.name)
    return os.path.getsize(path)
