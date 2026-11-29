"""Tiny sculpt toolkit: brush-style operations on bmesh vertices.

Each function mimics a sculpt brush (Grab, Inflate, Flatten, Smooth, Clay-detail)
so assets can be shaped stroke by stroke with hand-placed brush positions.
"""
import bmesh
import math
from mathutils import Vector, noise
from qcommon import smoothstep, clamp


def _falloff(d, r):
    if d >= r:
        return 0.0
    t = d / r
    return (1.0 - t * t) ** 2


def grab(bm, center, radius, delta):
    """Grab brush: drag the vertices around `center` by `delta`."""
    c = Vector(center)
    dv = Vector(delta)
    for v in bm.verts:
        w = _falloff((v.co - c).length, radius)
        if w > 0.0:
            v.co += dv * w


def inflate(bm, center, radius, amount):
    """Inflate brush: push vertices along their normals."""
    bm.normal_update()
    c = Vector(center)
    for v in bm.verts:
        w = _falloff((v.co - c).length, radius)
        if w > 0.0:
            v.co += v.normal * amount * w


def flatten_below(bm, z_plane, softness=0.25, strength=1.0):
    """Flatten brush (planar): squash everything below z_plane toward it."""
    for v in bm.verts:
        if v.co.z < z_plane + softness:
            t = smoothstep(z_plane + softness, z_plane - softness, v.co.z) * strength
            target = z_plane - (z_plane - v.co.z) * 0.25
            v.co.z = v.co.z + (target - v.co.z) * t


def pinch_ring(bm, center, radius, axis, amount):
    """Crease brush: pull vertices toward an axis line through `center` (makes waists)."""
    c = Vector(center)
    a = Vector(axis).normalized()
    for v in bm.verts:
        d = v.co - c
        w = _falloff(d.length, radius)
        if w > 0.0:
            radial = d - a * d.dot(a)
            v.co -= radial * amount * w


def flatten_plane(bm, center, normal, radius, strength=0.8):
    """Planar flatten brush: press the surface near `center` onto a plane (worn facet)."""
    c = Vector(center)
    n = Vector(normal).normalized()
    for v in bm.verts:
        w = _falloff((v.co - c).length, radius)
        if w > 0.0:
            d = (v.co - c).dot(n)
            if d > 0.0:
                v.co -= n * d * w * strength


def groove(bm, path, width, depth):
    """Crack brush: cut a narrow groove along a polyline drawn on the surface."""
    bm.normal_update()
    pts = [Vector(p) for p in path]
    moves = []
    for v in bm.verts:
        best = 1e9
        for a, b in zip(pts, pts[1:]):
            ab = b - a
            t = clamp((v.co - a).dot(ab) / max(ab.length_squared, 1e-9))
            best = min(best, (a + ab * t - v.co).length)
        if best < width:
            k = 1.0 - best / width
            moves.append((v, -v.normal * depth * k * k))
    for v, m in moves:
        v.co += m


def chip(bm, plane_co, plane_no):
    """Chisel brush: slice a corner off along a plane and cap it (a chipped facet)."""
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    res = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=Vector(plane_co),
                                 plane_no=Vector(plane_no), clear_outer=True)
    cut_edges = [e for e in res["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
    if cut_edges:
        bmesh.ops.holes_fill(bm, edges=cut_edges, sides=0)
    return bm


def surface_noise(bm, amp=0.01, freq=8.0, seed=0.0):
    """Fine pitting / weathering over the whole surface."""
    bm.normal_update()
    off = Vector((seed, seed * 1.7, seed * 2.9))
    moves = [(v, v.normal * amp * noise.noise(v.co * freq + off)) for v in bm.verts]
    for v, m in moves:
        v.co += m


def smooth(bm, iterations=1, factor=0.5):
    for _ in range(iterations):
        bmesh.ops.smooth_vert(bm, verts=bm.verts[:], factor=factor,
                              use_axis_x=True, use_axis_y=True, use_axis_z=True)


def leaf_clusters(bm, cell=0.34, amp=0.11, seed=0.0, crease_w=0.22, mask=None):
    """Detail pass: split the surface into cushion-like leaf clusters with creases
    in between (Voronoi F1/F2), like a clay/blob brush pass over the whole mass."""
    bm.normal_update()
    off = Vector((seed * 13.1, seed * 7.7, seed * 3.3))
    f = 1.0 / cell
    moves = []
    for v in bm.verts:
        q = v.co * f + off
        d, _ = noise.voronoi(q, distance_metric="DISTANCE")
        f1, f2 = d[0], d[1]
        # plateau lobes separated by grooves; a hint of dome keeps them soft
        crease = smoothstep(0.0, crease_w, f2 - f1)
        dome = 1.0 - smoothstep(0.05, 0.95, f1)
        h = 0.85 * crease + 0.15 * dome
        k = 1.0 if mask is None else mask(v)
        moves.append((v, v.normal * (amp * (h - 0.85) * k)))
    for v, m in moves:
        v.co += m


def bark_grooves(bm, dir_fn, radius_fn, amp=0.02, freq=6.0, stretch=0.12, seed=1.7):
    """Detail pass: long grooves running along each branch direction."""
    bm.normal_update()
    off = Vector((seed, seed * 2.3, seed * 5.1))
    moves = []
    for v in bm.verts:
        p = v.co
        dvec = dir_fn(p)
        q = p - dvec * (p.dot(dvec) * (1.0 - stretch))
        n = noise.noise(q * freq + off)
        g = smoothstep(0.80, 0.98, 1.0 - abs(n))
        n2 = noise.noise(q * freq * 2.3 + off * 1.9)
        g2 = smoothstep(0.86, 0.99, 1.0 - abs(n2)) * 0.5
        r = radius_fn(p)
        k = clamp(r / 0.2, 0.25, 1.0)
        moves.append((v, v.normal * (-amp * k * (g + g2))))
    for v, m in moves:
        v.co += m
