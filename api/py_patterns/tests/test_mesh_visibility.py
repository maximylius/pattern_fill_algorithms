"""Stage 4 validation: backface culling is exact for convex meshes, and `visible_faces` refuses to
silently claim completeness for a non-convex one.

Run: api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_mesh_visibility.py -v
"""
import os
import sys
import unittest

import numpy as np
import trimesh

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
_API_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
if _API_DIR not in sys.path:
    sys.path.insert(0, _API_DIR)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from api.py_patterns.models.mesh_visibility import backface_cull, is_convex, visible_faces


class TestIsConvex(unittest.TestCase):
    def test_box_is_convex(self):
        box = trimesh.creation.box(extents=[2, 2, 2])
        self.assertTrue(is_convex(np.asarray(box.vertices), np.asarray(box.faces)))

    def test_icosphere_is_convex(self):
        sphere = trimesh.creation.icosphere(radius=1.0)
        self.assertTrue(is_convex(np.asarray(sphere.vertices), np.asarray(sphere.faces)))

    def test_torus_is_not_convex(self):
        torus = trimesh.creation.torus(major_radius=2.0, minor_radius=0.5)
        self.assertFalse(is_convex(np.asarray(torus.vertices), np.asarray(torus.faces)))

    def test_box_with_a_dent_is_not_convex(self):
        # A box with one vertex pulled inward -- a real, if crude, non-convex shape.
        box = trimesh.creation.box(extents=[2, 2, 2])
        verts = np.asarray(box.vertices).copy()
        verts[0] *= 0.1  # pull one corner drastically toward the center
        self.assertFalse(is_convex(verts, np.asarray(box.faces)))


class TestBackfaceCull(unittest.TestCase):
    def test_camera_far_along_x_sees_roughly_half_a_sphere(self):
        sphere = trimesh.creation.icosphere(radius=1.0, subdivisions=3)
        verts, faces = np.asarray(sphere.vertices), np.asarray(sphere.faces)
        visible = backface_cull(verts, faces, camera_position=(100.0, 0.0, 0.0))
        frac_visible = np.mean(visible)
        # For a sphere viewed from far away, roughly (not exactly, since it's not orthographic)
        # half the faces should be front-facing.
        self.assertGreater(frac_visible, 0.35)
        self.assertLess(frac_visible, 0.65)

    def test_camera_inside_a_box_sees_no_faces_as_front_facing(self):
        # From dead center inside a box, every face's outward normal points AWAY from the camera.
        box = trimesh.creation.box(extents=[4, 4, 4])
        verts, faces = np.asarray(box.vertices), np.asarray(box.faces)
        visible = backface_cull(verts, faces, camera_position=(0.0, 0.0, 0.0))
        self.assertFalse(np.any(visible))

    def test_camera_far_outside_a_box_sees_at_most_three_faces(self):
        # From a point far along the diagonal, at most the 3 mutually-visible faces of a cube can
        # be front-facing.
        box = trimesh.creation.box(extents=[2, 2, 2])
        verts, faces = np.asarray(box.vertices), np.asarray(box.faces)
        visible = backface_cull(verts, faces, camera_position=(100.0, 100.0, 100.0))
        visible_face_vertex_sets = {tuple(sorted(f)) for f, v in zip(faces, visible) if v}
        # Each cube face is 2 triangles -- at most 3 real faces * 2 triangles = 6 visible triangles.
        self.assertLessEqual(len(visible_face_vertex_sets), 6)
        self.assertGreater(len(visible_face_vertex_sets), 0)


class TestVisibleFaces(unittest.TestCase):
    def test_convex_mesh_is_accepted_by_default(self):
        box = trimesh.creation.box(extents=[2, 2, 2])
        verts, faces = np.asarray(box.vertices), np.asarray(box.faces)
        result = visible_faces(verts, faces, camera_position=(10.0, 0.0, 0.0))
        self.assertEqual(len(result), len(faces))

    def test_non_convex_mesh_is_refused_by_default(self):
        # Direct test of the design discussion's own conclusion: backface culling alone must not
        # silently masquerade as complete visibility for a non-convex mesh.
        torus = trimesh.creation.torus(major_radius=2.0, minor_radius=0.5)
        verts, faces = np.asarray(torus.vertices), np.asarray(torus.faces)
        with self.assertRaises(ValueError):
            visible_faces(verts, faces, camera_position=(10.0, 0.0, 0.0))

    def test_non_convex_mesh_works_with_explicit_opt_out(self):
        torus = trimesh.creation.torus(major_radius=2.0, minor_radius=0.5)
        verts, faces = np.asarray(torus.vertices), np.asarray(torus.faces)
        result = visible_faces(verts, faces, camera_position=(10.0, 0.0, 0.0), require_convex=False)
        self.assertEqual(len(result), len(faces))


if __name__ == '__main__':
    unittest.main()
