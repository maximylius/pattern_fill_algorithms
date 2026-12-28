"""mesh_pattern_project.py -- the core of Stage 5 (per-triangle vector projection) in the
arbitrary-mesh pattern-wrap pipeline: given a mesh's own per-vertex UV coordinates (from
`mesh_uv.unwrap_mesh`), map a flat pattern's own points from UV space onto the mesh's REAL 3D
surface (via each containing triangle's own exact affine map -- a triangle is flat, so barycentric
interpolation between its 3 known 3D vertices is exact relative to the mesh, not an approximation),
then project those real 3D points through ONE shared perspective camera (`pattern_projection.py`'s
`project_xyz`) into final 2D screen coordinates.

Deliberately NOT yet handling: occlusion/backface culling (Stage 4 -- a point can be correctly
placed on the mesh's surface and still need to be hidden if something else is in front of it; this
module answers "where does this pattern point land," not "should it actually be visible").
"""

import numpy as np

from .pattern_projection import project_xyz, DEFAULT_FOCAL_DISTANCE, DEFAULT_CAMERA_DIRECTION, DEFAULT_CAMERA_POSITION


def _triangle_uv_bounds(uv: np.ndarray, faces: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Per-face (min, max) UV bounding box -- a cheap broad-phase filter before the exact
    barycentric containment test, so a query point only gets tested against faces whose UV bounds
    could plausibly contain it."""
    tri_uv = uv[faces]  # (F, 3, 2)
    return tri_uv.min(axis=1), tri_uv.max(axis=1)


def _barycentric(p: np.ndarray, a: np.ndarray, b: np.ndarray, c: np.ndarray) -> tuple[float, float, float]:
    """Standard barycentric coordinates of point `p` relative to triangle (a, b, c), all 2D."""
    v0, v1, v2 = b - a, c - a, p - a
    d00, d01, d11 = np.dot(v0, v0), np.dot(v0, v1), np.dot(v1, v1)
    d20, d21 = np.dot(v2, v0), np.dot(v2, v1)
    denom = d00 * d11 - d01 * d01
    if abs(denom) < 1e-15:
        return -1.0, -1.0, -1.0  # degenerate (zero-area) UV triangle -- never a valid containing match
    v = (d11 * d20 - d01 * d21) / denom
    w = (d00 * d21 - d01 * d20) / denom
    u = 1.0 - v - w
    return u, v, w


def sample_mesh_at_uv(
    vertices: np.ndarray, faces: np.ndarray, uv: np.ndarray, query_points: np.ndarray,
    tolerance: float = 1e-6,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """For each 2D `query_points[i]` (a pattern point, in the SAME UV space `uv` is expressed in),
    finds the mesh triangle whose UV footprint contains it and returns the corresponding REAL 3D
    surface position (via that triangle's own exact barycentric interpolation of its 3 real
    vertices -- exact relative to the mesh, see module doc comment).

    Returns (world_points, valid_mask, face_indices): `world_points[i]` is only meaningful where
    `valid_mask[i]` is True -- a query point outside the mesh's own UV footprint entirely (the
    pattern extends beyond where this object's surface was unwrapped to) has no defined mapping,
    same "outside the footprint = no data" convention `sample_height_field_grid` already
    established for the height-field pipeline, not an error. `face_indices[i]` (-1 where invalid)
    is the containing face, needed by callers to combine this with `mesh_visibility`'s own
    per-face result into a per-POINT visibility answer."""
    vertices = np.asarray(vertices, dtype=np.float64)
    faces = np.asarray(faces, dtype=np.int64)
    uv = np.asarray(uv, dtype=np.float64)
    query_points = np.asarray(query_points, dtype=np.float64)

    tri_min, tri_max = _triangle_uv_bounds(uv, faces)
    world_points = np.zeros((len(query_points), 3), dtype=np.float64)
    valid = np.zeros(len(query_points), dtype=bool)
    face_indices = np.full(len(query_points), -1, dtype=np.int64)

    for i, p in enumerate(query_points):
        # Broad phase: only faces whose UV bbox could plausibly contain p.
        candidates = np.where(
            (tri_min[:, 0] - tolerance <= p[0]) & (p[0] <= tri_max[:, 0] + tolerance)
            & (tri_min[:, 1] - tolerance <= p[1]) & (p[1] <= tri_max[:, 1] + tolerance)
        )[0]
        for f_idx in candidates:
            face = faces[f_idx]
            a_uv, b_uv, c_uv = uv[face[0]], uv[face[1]], uv[face[2]]
            u, v, w = _barycentric(p, a_uv, b_uv, c_uv)
            if u >= -tolerance and v >= -tolerance and w >= -tolerance:
                a_xyz, b_xyz, c_xyz = vertices[face[0]], vertices[face[1]], vertices[face[2]]
                world_points[i] = u * a_xyz + v * b_xyz + w * c_xyz
                valid[i] = True
                face_indices[i] = f_idx
                break

    return world_points, valid, face_indices


def project_pattern_onto_mesh(
    vertices: np.ndarray, faces: np.ndarray, uv: np.ndarray, pattern_points: np.ndarray,
    focal_distance: float = DEFAULT_FOCAL_DISTANCE,
    camera_position: tuple[float, float, float] | None = DEFAULT_CAMERA_POSITION,
    camera_direction: tuple[float, float, float] = DEFAULT_CAMERA_DIRECTION,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """The end-to-end Stage 5 core (minus occlusion, see module doc comment): maps flat pattern
    points through the mesh's own UV space onto its real 3D surface, then projects through ONE
    shared perspective camera -- the same camera model `pattern_projection.py`'s height-field
    pipeline uses, reused rather than reimplemented.

    Returns (screen_points, valid_mask, face_indices) -- `screen_points[i]` is only meaningful
    where `valid_mask[i]` is True (see `sample_mesh_at_uv`'s own doc comment for what "invalid"
    means here); `face_indices[i]` lets a caller combine this with `mesh_visibility.visible_faces`
    for a per-point visibility answer."""
    world_points, valid, face_indices = sample_mesh_at_uv(vertices, faces, uv, pattern_points)
    if camera_position is None:
        camera_position = (0.0, 0.0, -focal_distance)
    screen_x, screen_y = project_xyz(
        world_points[:, 0], world_points[:, 1], world_points[:, 2],
        focal_distance, camera_position, camera_direction,
    )
    return np.stack([screen_x, screen_y], axis=1), valid, face_indices
