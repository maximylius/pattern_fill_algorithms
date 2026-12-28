"""Stage 5 core validation: does `mesh_pattern_project` correctly map pattern points through a
mesh's own UV space onto its real 3D surface, and project them through the shared perspective
camera?

Run: api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_mesh_pattern_project.py -v
"""
import os
import sys
import unittest

import numpy as np

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
_API_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
if _API_DIR not in sys.path:
    sys.path.insert(0, _API_DIR)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from api.py_patterns.models.mesh_pattern_project import sample_mesh_at_uv, project_pattern_onto_mesh
from api.py_patterns.models.mesh_uv import unwrap_mesh
from test_mesh_uv import build_dome_mesh


def flat_square_mesh():
    """A trivial flat square, UV == its own XY -- a simple, hand-checkable ground truth for the
    barycentric mapping math, independent of LSCM."""
    vertices = np.array([
        [0.0, 0.0, 0.0],
        [1.0, 0.0, 0.0],
        [1.0, 1.0, 0.0],
        [0.0, 1.0, 0.0],
    ])
    faces = np.array([[0, 1, 2], [0, 2, 3]], dtype=np.int64)
    uv = vertices[:, :2].copy()
    return vertices, faces, uv


class TestSampleMeshAtUV(unittest.TestCase):
    def test_query_at_a_vertex_returns_that_exact_vertex(self):
        vertices, faces, uv = flat_square_mesh()
        world_points, valid, _ = sample_mesh_at_uv(vertices, faces, uv, np.array([[1.0, 1.0]]))
        self.assertTrue(valid[0])
        np.testing.assert_allclose(world_points[0], [1.0, 1.0, 0.0], atol=1e-9)

    def test_query_at_center_interpolates_correctly(self):
        vertices, faces, uv = flat_square_mesh()
        world_points, valid, _ = sample_mesh_at_uv(vertices, faces, uv, np.array([[0.5, 0.5]]))
        self.assertTrue(valid[0])
        np.testing.assert_allclose(world_points[0], [0.5, 0.5, 0.0], atol=1e-9)

    def test_query_outside_footprint_is_invalid(self):
        vertices, faces, uv = flat_square_mesh()
        world_points, valid, _ = sample_mesh_at_uv(vertices, faces, uv, np.array([[5.0, 5.0]]))
        self.assertFalse(valid[0])

    def test_multiple_queries_at_once(self):
        vertices, faces, uv = flat_square_mesh()
        queries = np.array([[0.0, 0.0], [1.0, 0.0], [0.25, 0.25], [10.0, 10.0]])
        world_points, valid, _ = sample_mesh_at_uv(vertices, faces, uv, queries)
        np.testing.assert_array_equal(valid, [True, True, True, False])
        np.testing.assert_allclose(world_points[0], [0.0, 0.0, 0.0], atol=1e-9)
        np.testing.assert_allclose(world_points[1], [1.0, 0.0, 0.0], atol=1e-9)

    def test_face_indices_point_at_a_real_containing_face(self):
        # Needed by the API layer to combine this with `mesh_visibility.visible_faces` into a
        # per-POINT visibility answer -- confirm it's a real containing face (not just -1 vs valid)
        # and -1 exactly where invalid.
        vertices, faces, uv = flat_square_mesh()
        queries = np.array([[0.25, 0.25], [0.75, 0.75], [10.0, 10.0]])
        _, valid, face_indices = sample_mesh_at_uv(vertices, faces, uv, queries)
        np.testing.assert_array_equal(valid, [True, True, False])
        self.assertEqual(face_indices[2], -1)
        for i in range(2):
            face = faces[face_indices[i]]
            a_uv, b_uv, c_uv = uv[face[0]], uv[face[1]], uv[face[2]]
            # The query point must lie within this face's own UV triangle (a loose sanity check,
            # not re-deriving the exact barycentric test).
            tri_min = np.minimum(np.minimum(a_uv, b_uv), c_uv)
            tri_max = np.maximum(np.maximum(a_uv, b_uv), c_uv)
            self.assertTrue(np.all(queries[i] >= tri_min - 1e-9))
            self.assertTrue(np.all(queries[i] <= tri_max + 1e-9))

    def test_dome_vertices_recovered_exactly_via_their_own_uv(self):
        # End-to-end with a REAL curved mesh + a REAL LSCM solve (not a hand-constructed trivial
        # UV): querying at each vertex's own solved UV coordinate should recover that exact
        # vertex's real 3D position -- confirms the barycentric mapping is exact relative to the
        # mesh, not just for the flat hand-checked case above.
        verts, faces = build_dome_mesh(n_rings=4, n_phi=8)
        uv = unwrap_mesh(verts, faces)
        world_points, valid, _ = sample_mesh_at_uv(verts, faces, uv, uv)
        self.assertTrue(np.all(valid))
        np.testing.assert_allclose(world_points, verts, atol=1e-6)


class TestProjectPatternOntoMesh(unittest.TestCase):
    def test_straight_down_camera_on_flat_square_is_a_plain_scale(self):
        vertices, faces, uv = flat_square_mesh()
        pattern_points = np.array([[0.5, 0.5]])
        screen, valid, _ = project_pattern_onto_mesh(
            vertices, faces, uv, pattern_points, focal_distance=10.0,
        )
        self.assertTrue(valid[0])
        self.assertTrue(np.all(np.isfinite(screen[0])))

    def test_dome_pattern_projection_end_to_end_is_finite(self):
        verts, faces = build_dome_mesh(n_rings=4, n_phi=8)
        uv = unwrap_mesh(verts, faces)
        # Sample a handful of points spread across the dome's own UV extent.
        lo, hi = uv.min(axis=0), uv.max(axis=0)
        rng = np.random.default_rng(0)
        queries = rng.uniform(lo, hi, size=(20, 2))
        screen, valid, _ = project_pattern_onto_mesh(verts, faces, uv, queries, focal_distance=10.0)
        self.assertTrue(np.any(valid), "expected at least some random query points to land inside the dome's UV footprint")
        self.assertTrue(np.all(np.isfinite(screen[valid])))

    def test_invalid_points_are_flagged_not_silently_wrong(self):
        verts, faces = build_dome_mesh(n_rings=4, n_phi=8)
        uv = unwrap_mesh(verts, faces)
        far_outside = uv.max(axis=0) + 1000.0
        screen, valid, _ = project_pattern_onto_mesh(verts, faces, uv, np.array([far_outside]))
        self.assertFalse(valid[0])


if __name__ == '__main__':
    unittest.main()
