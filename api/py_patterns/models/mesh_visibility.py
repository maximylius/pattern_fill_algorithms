"""mesh_visibility.py -- Stage 4 (visibility) of the arbitrary-mesh pattern-wrap pipeline.

Backface culling is EXACT and SUFFICIENT for a convex mesh (or a convex part of one): a convex
surface never occludes itself, so "front-facing" and "visible" are the same set there -- no
further work needed, confirmed directly in the design discussion this implements.

For a NON-CONVEX mesh or multiple separate objects, backface culling alone is NECESSARY but NOT
SUFFICIENT -- a front-facing triangle can still be hidden behind a different, nearer, front-facing
triangle. Exact hidden-surface removal for that case needs a real polygon-clipping algorithm
(Weiler-Atherton) or a BSP tree for provably-correct ordering -- a separate, NOT YET BUILT piece,
named explicitly here rather than silently pretending backface culling alone is a complete answer.
"""

import numpy as np


def backface_cull(vertices: np.ndarray, faces: np.ndarray, camera_position: tuple[float, float, float]) -> np.ndarray:
    """Per-face boolean mask: True where the face's own normal points TOWARD the camera (front-
    facing), False where it points away. EXACT and COMPLETE visibility for a convex mesh (see
    module doc comment); for a non-convex mesh this is only a NECESSARY pre-filter -- a face that
    passes this check may still be occluded by a different, nearer front-facing face (not detected
    here, see module doc comment for what would be needed)."""
    vertices = np.asarray(vertices, dtype=np.float64)
    faces = np.asarray(faces, dtype=np.int64)
    camera_position = np.asarray(camera_position, dtype=np.float64)

    v0, v1, v2 = vertices[faces[:, 0]], vertices[faces[:, 1]], vertices[faces[:, 2]]
    normals = np.cross(v1 - v0, v2 - v0)
    norms = np.linalg.norm(normals, axis=1, keepdims=True)
    norms = np.where(norms < 1e-15, 1.0, norms)  # degenerate zero-area face -- direction is meaningless either way
    normals = normals / norms

    centroids = (v0 + v1 + v2) / 3.0
    view_dir = camera_position[None, :] - centroids
    # Front-facing: the face's own outward normal has a POSITIVE component toward the camera.
    return np.einsum('ij,ij->i', normals, view_dir) > 0


def is_convex(vertices: np.ndarray, faces: np.ndarray, tolerance: float = 1e-6) -> bool:
    """A mesh is convex iff every vertex lies on or behind every face's own plane (no vertex pokes
    out in front of any face). Used to decide whether `backface_cull` alone is a COMPLETE answer
    for a given mesh, or only a necessary-but-not-sufficient pre-filter (see module doc comment) --
    lets a caller make an informed choice (or at least get an honest warning) rather than silently
    assuming completeness for a mesh that doesn't actually have it."""
    vertices = np.asarray(vertices, dtype=np.float64)
    faces = np.asarray(faces, dtype=np.int64)
    v0, v1, v2 = vertices[faces[:, 0]], vertices[faces[:, 1]], vertices[faces[:, 2]]
    normals = np.cross(v1 - v0, v2 - v0)
    norms = np.linalg.norm(normals, axis=1, keepdims=True)
    norms = np.where(norms < 1e-15, 1.0, norms)
    normals = normals / norms

    for i in range(len(faces)):
        # Signed distance of every vertex from this face's own plane -- for convexity, none should
        # be (meaningfully) positive, i.e. in front of the plane.
        d = np.einsum('j,ij->i', normals[i], vertices - v0[i])
        if np.any(d > tolerance):
            return False
    return True


def visible_faces(
    vertices: np.ndarray, faces: np.ndarray, camera_position: tuple[float, float, float],
    require_convex: bool = True,
) -> np.ndarray:
    """The Stage 4 entry point actually meant to be called: backface-culls, but REFUSES to silently
    claim completeness for a non-convex mesh unless the caller explicitly opts out
    (`require_convex=False`, acknowledging the result is only a pre-filter, not exact visibility --
    see module doc comment for what's genuinely missing in that case)."""
    if require_convex and not is_convex(vertices, faces):
        raise ValueError(
            "Mesh is not convex -- backface culling alone is NOT a complete visibility answer for "
            "it (a front-facing face can still be hidden behind another nearer one; exact hidden-"
            "surface removal for this case needs Weiler-Atherton clipping or a BSP tree, not yet "
            "built). Pass require_convex=False to acknowledge this and use backface culling as a "
            "pre-filter only."
        )
    return backface_cull(vertices, faces, camera_position)
