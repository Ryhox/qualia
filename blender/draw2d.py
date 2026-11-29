"""2D vector drawing in Blender for crisp, hand-designed textures.

Shapes are flat meshes in the XY plane seen by an orthographic camera from
above; z decides what is drawn on top. Colours are emission "channel" colours
rendered with the Raw view transform, so a texture can carry masks:
    R = fill value, G = ink line, B = extra mask, A = coverage
"""
import bpy
import bmesh
import math
from mathutils import Vector
import qcommon as C


def mat(name, rgba):
    return C.emission_material(name, rgba)


def circle(name, x, y, r, z, material, segs=72):
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, radius=r, segments=segs)
    for v in bm.verts:
        v.co += Vector((x, y, z))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(material)
    ob = bpy.data.objects.new(name, me)
    C.link(ob)
    return ob


def polygon(name, pts, z, material):
    bm = bmesh.new()
    vs = [bm.verts.new((p[0], p[1], z)) for p in pts]
    bm.faces.new(vs)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(material)
    ob = bpy.data.objects.new(name, me)
    C.link(ob)
    return ob


def stroke(name, pts, widths, z, material, cap=True):
    """Tapered brush stroke along a polyline (widths per point, full width)."""
    P = [Vector((p[0], p[1])) for p in pts]
    left, right = [], []
    for i, p in enumerate(P):
        a = P[max(i - 1, 0)]
        b = P[min(i + 1, len(P) - 1)]
        t = (b - a).normalized()
        n = Vector((-t.y, t.x))
        w = widths[i] * 0.5
        left.append(p + n * w)
        right.append(p - n * w)
    outline = left + list(reversed(right))
    if cap:
        # rounded start cap
        p0, w0 = P[0], widths[0] * 0.5
        t0 = (P[1] - P[0]).normalized()
        n0 = Vector((-t0.y, t0.x))
        capv = [p0 - n0 * w0 * math.cos(a) - t0 * w0 * math.sin(a) for a in
                [math.pi * k / 8 for k in range(1, 8)]]
        outline = outline + capv
    return polygon(name, [(v.x, v.y) for v in outline], z, material)


def lobes_with_ink(prefix, lobes, ox, oy, z0, m_ink, m_fill, m_high, ink_w, high=True):
    """Draw a union of round lobes with one outer ink rim and lit upper-left caps.
    lobes: list of (x, y, r) in local coords."""
    objs = []
    for i, (x, y, r) in enumerate(lobes):
        objs.append(circle(f"{prefix}_ink{i}", ox + x, oy + y, r + ink_w, z0, m_ink))
    for i, (x, y, r) in enumerate(lobes):
        objs.append(circle(f"{prefix}_fill{i}", ox + x, oy + y, r, z0 + 0.01, m_fill))
    if high:
        # The whole cluster is lit, shifted up-left: only a thin shaded crescent
        # remains along its lower-right rim (like the drawn foliage).
        for i, (x, y, r) in enumerate(lobes):
            if r > 0.055:
                objs.append(circle(f"{prefix}_hi{i}", ox + x - 0.02, oy + y + 0.024, r - 0.034, z0 + 0.02, m_high))
    return objs
