"""
3D → 2D vector projection round-trip: project a 2D pattern onto a 3D mesh, then trace the result
back out as real 2D polygons in the original pattern's coordinate space.

This is a from-scratch, real implementation for the 3D editor's "project a live 2D shapes layer
onto a 3D object, then get the warped 2D geometry back" feature -- NOT built on top of
`pattern_3d_projection_pipeline.py` (that file is the user's own early idea sketch, kept as-is and
untouched).

Built out phase by phase (see ROADMAP_R3F.md):
  Phase A: load a mesh sent from the frontend as glTF/GLB, and build the orthographic camera
    matching the 3D editor's existing Decal projection box, so the bridge between frontend and
    backend is real and verifiable before the harder work.
  Phase B/C (this pass, collapsed into one mechanism -- see ROADMAP_R3F.md's write-up of why):
    originally scoped as image-based ID-color rendering + multi-pass occlusion handling +
    `cv2.findContours` extraction (mirroring `pattern_3d_projection_pipeline.py`'s technique).
    Switched to DIRECT PER-VERTEX RAYCASTING instead: each polygon edge is subdivided finely, every
    resulting point is raycast individually from the projection box onto the mesh, and the hit's
    interpolated mesh-UV coordinate becomes the new 2D point. This is strictly better for this use
    case: occlusion is handled for free (a ray only ever returns its nearest hit, so two
    overlapping shapes can never contaminate each other's traced boundary the way adjacent regions
    in a rasterized ID-color image can), there is no image resolution to trade off against
    precision, and it reuses each object's own UV coordinates (native or `uvProjection`-generated)
    as the natural 2D output space instead of needing a separate unwrapping step.
"""

import base64
import io
from typing import Optional

import numpy as np
import trimesh


def load_mesh_from_glb_base64(glb_base64: str) -> trimesh.Trimesh:
    """Decodes a base64-encoded .glb (binary glTF) buffer -- as produced by the frontend's
    `GLTFExporter` (`Scene/ExportHandler.tsx`, binary mode) -- into a single trimesh.Trimesh.
    `force='mesh'` merges a multi-primitive glTF scene into one mesh, which is fine here since we
    only ever export a single object at a time."""
    data = base64.b64decode(glb_base64)
    mesh = trimesh.load(io.BytesIO(data), file_type='glb', force='mesh')
    if not isinstance(mesh, trimesh.Trimesh):
        raise ValueError(f'Expected a single mesh after loading, got {type(mesh)}')
    return mesh


class OrthoDecalCamera:
    """Matches three.js/drei's `<Decal>` orthographic box projection exactly, so the backend's
    projection is geometrically identical to what the 3D editor's live preview already shows (per
    the "match existing orthographic Decal" decision -- not a true perspective projector).

    A Decal's `position`/`rotation`/`scale` (all in the TARGET MESH's local space) define a box:
    centered at `position`, oriented by `rotation`, with half-extents `scale/2` along its own
    local X/Y/Z. Projection happens along local +Z through -Z (from the box's "front" face to its
    "back" face) -- X/Y are the projected image's U/V plane, Z is depth/near-far.
    """

    def __init__(self, position: np.ndarray, rotation_euler_xyz: np.ndarray, scale: np.ndarray):
        self.position = np.asarray(position, dtype=np.float64)
        self.rotation_euler_xyz = np.asarray(rotation_euler_xyz, dtype=np.float64)
        self.scale = np.asarray(scale, dtype=np.float64)

    def basis(self) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Returns (right, up, forward) unit vectors in mesh-local space, built from the same
        XYZ-order Euler rotation three.js uses by default (`THREE.Euler`'s default order is 'XYZ':
        R = Rz @ Ry @ Rx applied to the base axes)."""
        rx, ry, rz = self.rotation_euler_xyz

        def rot_x(a):
            c, s = np.cos(a), np.sin(a)
            return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])

        def rot_y(a):
            c, s = np.cos(a), np.sin(a)
            return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])

        def rot_z(a):
            c, s = np.cos(a), np.sin(a)
            return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])

        r = rot_z(rz) @ rot_y(ry) @ rot_x(rx)
        right = r @ np.array([1.0, 0.0, 0.0])
        up = r @ np.array([0.0, 1.0, 0.0])
        forward = r @ np.array([0.0, 0.0, 1.0])
        return right, up, forward

    def half_extents(self) -> np.ndarray:
        return self.scale / 2.0

    def bounds_check(self, world_point: np.ndarray) -> Optional[np.ndarray]:
        """Projects one world-space point into the decal box's local (u, v, depth) space, where u
        and v are normalized to [-1, 1] across the box's X/Y half-extents and depth is the
        signed distance along local Z (also normalized to the Z half-extent). Returns None if the
        point falls entirely outside the box on any axis; the caller uses this to know which mesh
        faces/vertices actually fall inside the projector's box, the same way the live `<Decal>`
        preview only shows on the surface it actually hits."""
        right, up, forward = self.basis()
        half = self.half_extents()
        rel = world_point - self.position
        local = np.array([np.dot(rel, right), np.dot(rel, up), np.dot(rel, forward)])
        if half[0] == 0 or half[1] == 0 or half[2] == 0:
            return None
        normalized = local / half
        if np.any(np.abs(normalized) > 1.0):
            return None
        return normalized


def mesh_summary(mesh: trimesh.Trimesh) -> dict:
    """Basic stats used to verify the frontend->backend mesh bridge actually works end to end,
    before any of the harder rendering/tracing phases build on top of it."""
    return {
        'numVertices': int(mesh.vertices.shape[0]),
        'numFaces': int(mesh.faces.shape[0]),
        'bounds': mesh.bounds.tolist(),
    }


def raycast_uv_point(mesh: trimesh.Trimesh, camera: 'OrthoDecalCamera', u: float, v: float) -> Optional[dict]:
    """Casts one ray through the projection box at normalized box-local (u, v) -- both in
    [-1, 1] -- starting at the box's near face (local z = -halfExtentZ) and travelling along the
    box's forward (+Z) axis, taking the mesh's NEAREST intersection (occlusion handled for free:
    a ray can only ever hit the first surface in its path). Returns None if the ray misses the mesh
    entirely, or hits beyond the box's far face (outside the decal's own depth range -- matches the
    live preview's behavior of only projecting onto what's actually inside the box).

    The returned `meshUV` is the hit face's own UV coordinate, barycentric-interpolated from the
    mesh's `visual.uv` (present whenever the source object had 'native' UVs or a generated
    `uvProjection` wrap) -- this IS the new 2D output coordinate; `world` (the 3D hit point) is
    included for diagnostics/debugging, not meant as the actual round-trip output."""
    right, up_vec, forward = camera.basis()
    half = camera.half_extents()
    origin = camera.position + right * u * half[0] + up_vec * v * half[1] - forward * half[2]

    locations, _index_ray, index_tri = mesh.ray.intersects_location(
        ray_origins=[origin], ray_directions=[forward], multiple_hits=False,
    )
    if len(locations) == 0:
        return None

    # `intersects_location` with multiple_hits=False can still return more than one entry when
    # several rays are cast at once; here there's exactly one ray, so take its first (only) hit.
    hit = locations[0]
    tri_index = int(index_tri[0])

    depth = np.dot(hit - camera.position, forward)
    if depth > half[2] + 1e-9:
        return None

    mesh_uv = None
    uv_attr = getattr(mesh.visual, 'uv', None)
    if uv_attr is not None:
        tri_vertex_indices = mesh.faces[tri_index]
        tri_verts = mesh.vertices[tri_vertex_indices]
        tri_uvs = uv_attr[tri_vertex_indices]
        bary = trimesh.triangles.points_to_barycentric(tri_verts[None, :, :], hit[None, :])[0]
        mesh_uv = (bary[:, None] * tri_uvs).sum(axis=0)

    return {
        'world': hit.tolist(),
        'meshUV': mesh_uv.tolist() if mesh_uv is not None else None,
    }


def _pattern_point_to_box_uv(point: tuple[float, float], pattern_bounds: dict) -> tuple[float, float]:
    """Maps a point in the 2D pattern's own coordinate space to the projection box's normalized
    (u, v) in [-1, 1] -- centered on the pattern's bounding box, each axis scaled independently by
    its own half-extent (NOT a single uniform scale), so a non-square pattern bbox stretches to
    fill the box's own x/y scale exactly the way the existing texture-based Decal preview already
    stretches its canvas image across the box -- keeps the raycast round-trip geometrically
    consistent with what's visually shown."""
    min_x, min_y, max_x, max_y = pattern_bounds['minX'], pattern_bounds['minY'], pattern_bounds['maxX'], pattern_bounds['maxY']
    cx, cy = (min_x + max_x) / 2, (min_y + max_y) / 2
    half_w, half_h = max((max_x - min_x) / 2, 1e-9), max((max_y - min_y) / 2, 1e-9)
    x, y = point
    return (x - cx) / half_w, (y - cy) / half_h


def _subdivide_ring(ring: list[tuple[float, float]], max_segment: float) -> list[tuple[float, float]]:
    """Inserts intermediate points along each edge of `ring` (already in box-uv space) so no
    segment is longer than `max_segment` -- needed because a straight edge in the flat 2D pattern
    may need to bend across a curved 3D surface; raycasting only the original vertices would
    connect the warped result with straight lines that cut across any curvature between them."""
    if len(ring) < 2:
        return ring
    result: list[tuple[float, float]] = []
    n = len(ring)
    for i in range(n):
        p0 = ring[i]
        p1 = ring[(i + 1) % n]
        result.append(p0)
        dist = ((p1[0] - p0[0]) ** 2 + (p1[1] - p0[1]) ** 2) ** 0.5
        steps = max(1, int(dist / max_segment))
        for s in range(1, steps):
            t = s / steps
            result.append((p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t))
    return result


def warp_ring(
    ring: list[tuple[float, float]],
    mesh: trimesh.Trimesh,
    camera: 'OrthoDecalCamera',
    pattern_bounds: dict,
    max_segment_uv: float = 0.05,
) -> Optional[list[tuple[float, float]]]:
    """Warps one polygon ring (a list of (x, y) points in pattern space) through the projector
    onto the mesh, returning the traced-back ring in mesh-UV space, or None if fewer than 3 of its
    raycast points actually landed on the mesh (too little of the ring survived to form a usable
    polygon). Points whose ray misses the mesh/box are simply dropped -- the ring may come back
    smaller than what went in if part of it fell outside the projector's reach, matching how the
    live Decal preview itself only shows what it actually hits."""
    box_uv_ring = [_pattern_point_to_box_uv(p, pattern_bounds) for p in ring]
    subdivided = _subdivide_ring(box_uv_ring, max_segment_uv)

    warped: list[tuple[float, float]] = []
    for u, v in subdivided:
        hit = raycast_uv_point(mesh, camera, u, v)
        if hit is not None and hit['meshUV'] is not None:
            warped.append((hit['meshUV'][0], hit['meshUV'][1]))

    if len(warped) < 3:
        return None
    return warped


def warp_pattern_shapes(
    shapes: list[dict],
    mesh: trimesh.Trimesh,
    camera: 'OrthoDecalCamera',
    pattern_bounds: dict,
    max_segment_uv: float = 0.05,
) -> list[dict]:
    """Warps a whole set of shapes (each `{"id": str, "rings": [{"exterior": [[x,y],...],
    "holes": [[[x,y],...], ...]}, ...]}`, matching the frontend's plain `ShapeRings` shape) through
    the projector. Returns one entry per input shape: `{"id", "rings": [...] | None}` -- `rings` is
    None for a shape that didn't land on the mesh at all (fully outside the projector's box, or
    every ring degenerated below 3 points)."""
    results = []
    for shape in shapes:
        warped_rings = []
        for ring in shape['rings']:
            exterior = warp_ring(ring['exterior'], mesh, camera, pattern_bounds, max_segment_uv)
            if exterior is None:
                continue
            holes = []
            for hole in ring.get('holes', []):
                warped_hole = warp_ring(hole, mesh, camera, pattern_bounds, max_segment_uv)
                if warped_hole is not None:
                    holes.append(warped_hole)
            warped_rings.append({'exterior': exterior, 'holes': holes})
        results.append({'id': shape['id'], 'rings': warped_rings if warped_rings else None})
    return results
