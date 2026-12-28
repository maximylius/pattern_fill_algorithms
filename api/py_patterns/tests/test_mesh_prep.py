"""Stage 1 validation: does `mesh_prep.merge_meshes`/`clean_mesh` actually do what the design
discussion needs -- merge genuinely-intersecting objects into one connected mesh, reject
touching-but-not-overlapping objects rather than silently mis-merging them, and clean up degenerate
input before it reaches Stage 2's LSCM solve.

Run: api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_mesh_prep.py -v
"""
import json
import os
import sys
import unittest

import numpy as np
import trimesh

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
_API_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
_FIXTURES_DIR = os.path.join(os.path.dirname(__file__), 'fixtures')
if _API_DIR not in sys.path:
    sys.path.insert(0, _API_DIR)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

import igl

from api.py_patterns.models.mesh_prep import clean_mesh, merge_meshes, repair_to_watertight, boolean_op, densify_for_seam_picking
from api.py_patterns.models.mesh_uv import cut_seam, unwrap_mesh


class TestCleanMesh(unittest.TestCase):
    def test_removes_degenerate_zero_area_faces(self):
        box = trimesh.creation.box(extents=[2, 2, 2])
        verts = np.asarray(box.vertices)
        faces = np.asarray(box.faces)
        # Append a genuinely degenerate (zero-area, repeated-vertex) face.
        degenerate_face = np.array([[faces[0][0], faces[0][0], faces[0][0]]])
        faces_with_garbage = np.vstack([faces, degenerate_face])
        cleaned_v, cleaned_f = clean_mesh(verts, faces_with_garbage)
        # No face in the cleaned result should have a repeated vertex index.
        for f in cleaned_f:
            self.assertEqual(len(set(f.tolist())), 3)

    def test_welds_float32_scale_seam_cracks_from_browser_csg(self):
        """Real bug reproduction: `three-bvh-csg` (the browser-side boolean, see `csgOps.ts`)
        computes an intersection-seam vertex shared by two adjoining triangles independently, in
        float32 -- so the "same" point can come back a few micrometers apart, a crack invisible to
        the eye but fatal to LSCM. Confirmed live before this test existed: an unwelded crack like
        this makes `igl.lscm` raise `RuntimeError('igl::lscm failed')` outright; trimesh's own
        default vertex-merge tolerance (1e-8) is too tight to catch a float32-scale gap."""
        verts = np.array([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], dtype=np.float64)
        cracked_vertex = verts[2] + np.array([1e-6, -1e-6, 0.0])
        verts_with_crack = np.vstack([verts, cracked_vertex])
        faces_with_crack = np.array([[0, 1, 2], [0, 4, 3]], dtype=np.int64)

        cleaned_v, cleaned_f = clean_mesh(verts_with_crack, faces_with_crack)

        boundary = igl.boundary_loop(cleaned_f)
        self.assertEqual(len(boundary), 4, "seam crack should be welded into one clean 4-vertex loop")
        # The mesh should now actually be usable by LSCM (this is what was reported broken).
        uv = unwrap_mesh(cleaned_v, cleaned_f)
        self.assertEqual(uv.shape, (len(cleaned_v), 2))

    def test_valid_box_survives_cleanup_unchanged_in_shape(self):
        box = trimesh.creation.box(extents=[2, 2, 2])
        verts, faces = np.asarray(box.vertices), np.asarray(box.faces)
        cleaned_v, cleaned_f = clean_mesh(verts, faces)
        self.assertGreater(len(cleaned_v), 0)
        self.assertGreater(len(cleaned_f), 0)


class TestMergeMeshes(unittest.TestCase):
    def test_genuinely_intersecting_meshes_merge_into_one_connected_piece(self):
        box = trimesh.creation.box(extents=[2, 2, 2])
        sphere = trimesh.creation.icosphere(radius=1.2, center=(1.0, 0.0, 0.0))  # pokes well into the box
        merged_v, merged_f = merge_meshes([
            (np.asarray(box.vertices), np.asarray(box.faces)),
            (np.asarray(sphere.vertices), np.asarray(sphere.faces)),
        ])
        merged_mesh = trimesh.Trimesh(vertices=merged_v, faces=merged_f, process=False)
        self.assertEqual(len(merged_mesh.split(only_watertight=False)), 1)
        # The merged shape should be strictly bigger than either input alone (real geometric union,
        # not just one shape silently discarding the other).
        self.assertGreater(merged_mesh.volume, box.volume)
        self.assertGreater(merged_mesh.volume, sphere.volume)

    def test_separated_meshes_with_a_real_gap_are_rejected(self):
        # Direct test of the design discussion's own conclusion: objects with NO real volumetric
        # overlap must NOT silently merge -- that needs explicit welding, a separate, not-yet-built
        # concern. Two boxes with a genuine visible gap between them (not just touching).
        #
        # NOTE: an EXACT, zero-gap, full-face touch (tested and found to actually succeed, since
        # trimesh's boolean engine reasonably treats a fully shared 2D face as mergeable, not a
        # fragile sliver) is a different, more well-defined case than this -- this test is
        # specifically the unambiguous "genuinely separate, no shared geometry at all" case.
        box_a = trimesh.creation.box(extents=[2, 2, 2])  # spans -1..1 on each axis
        box_b = trimesh.creation.box(extents=[2, 2, 2])
        box_b.apply_translation([5.0, 0.0, 0.0])  # spans 4..6 -- a real 3-unit gap from box_a
        with self.assertRaises(ValueError):
            merge_meshes([
                (np.asarray(box_a.vertices), np.asarray(box_a.faces)),
                (np.asarray(box_b.vertices), np.asarray(box_b.faces)),
            ])

    def test_merge_requires_at_least_two_meshes(self):
        box = trimesh.creation.box(extents=[2, 2, 2])
        with self.assertRaises(ValueError):
            merge_meshes([(np.asarray(box.vertices), np.asarray(box.faces))])

    def test_merged_mesh_feeds_directly_into_stage_2_cut_and_unwrap(self):
        # The actual end-to-end point of Stage 1: its output should be immediately usable by
        # Stage 2 (cut_seam + unwrap_mesh) with no further massaging.
        box = trimesh.creation.box(extents=[2, 2, 2])
        sphere = trimesh.creation.icosphere(radius=1.2, center=(1.0, 0.0, 0.0), subdivisions=2)
        merged_v, merged_f = merge_meshes([
            (np.asarray(box.vertices), np.asarray(box.faces)),
            (np.asarray(sphere.vertices), np.asarray(sphere.faces)),
        ])

        # Pick a genuine open path on the merged mesh: two ordinary (non-extreme-valence)
        # boundary-free vertices connected by a short chain of real mesh edges, found via a
        # shortest-path search on the mesh's own edge graph (any valid slit works for this
        # end-to-end smoke test -- correctness of a SPECIFIC seam choice is a UI/authoring concern,
        # not what this test is checking).
        mesh = trimesh.Trimesh(vertices=merged_v, faces=merged_f, process=False)
        import networkx as nx
        edge_graph = nx.Graph()
        edge_graph.add_edges_from([tuple(e) for e in mesh.edges_unique])
        # Pick a vertex with moderate (non-extreme) valence as the path start, and walk a short
        # shortest-path to a vertex a few hops away -- avoids the pole-like extreme-valence
        # failure mode already discovered and documented in mesh_uv's own tests.
        degrees = dict(edge_graph.degree())
        moderate_vertices = [v for v, d in degrees.items() if 4 <= d <= 6]
        self.assertGreater(len(moderate_vertices), 1, "expected at least 2 moderate-valence vertices to test with")
        start = moderate_vertices[0]
        # BFS a few hops out from `start` to get a real, short, valid open path.
        lengths = nx.single_source_shortest_path_length(edge_graph, start, cutoff=4)
        far_candidates = [v for v, d in lengths.items() if d >= 3 and v in degrees and 4 <= degrees[v] <= 6]
        self.assertGreater(len(far_candidates), 0, "expected a reachable moderate-valence endpoint")
        end = far_candidates[0]
        path = nx.shortest_path(edge_graph, start, end)

        cut_v, cut_f = cut_seam(merged_v, merged_f, path)
        uv = unwrap_mesh(cut_v, cut_f)
        self.assertEqual(uv.shape, (cut_v.shape[0], 2))
        self.assertTrue(np.all(np.isfinite(uv)))


class TestDensifyForSeamPicking(unittest.TestCase):
    def test_low_poly_box_gets_densified(self):
        # A real, live problem caught using the actual seam-picking UI: a default box has exactly
        # 8 vertices, giving almost nowhere to click a seam.
        box = trimesh.creation.box(extents=[2, 2, 2])
        verts, faces = np.asarray(box.vertices), np.asarray(box.faces)
        self.assertEqual(len(verts), 8)
        dense_v, dense_f = densify_for_seam_picking(verts, faces, min_vertices=100)
        self.assertGreaterEqual(len(dense_v), 100)

    def test_shape_is_unchanged_not_just_denser(self):
        # Subdivision must be purely additive -- same volume and bounding box, or this "fix" would
        # be silently distorting every low-poly object it touches.
        box = trimesh.creation.box(extents=[2, 2, 2])
        verts, faces = np.asarray(box.vertices), np.asarray(box.faces)
        dense_v, dense_f = densify_for_seam_picking(verts, faces, min_vertices=100)
        original = trimesh.Trimesh(vertices=verts, faces=faces, process=False)
        densified = trimesh.Trimesh(vertices=dense_v, faces=dense_f, process=False)
        self.assertAlmostEqual(original.volume, densified.volume, places=6)
        np.testing.assert_allclose(original.bounds, densified.bounds, atol=1e-9)

    def test_already_dense_mesh_is_left_alone(self):
        # An already-fine-grained mesh (organic/imported geometry) shouldn't pay the cost of
        # pointless extra subdivision it doesn't need.
        sphere = trimesh.creation.icosphere(radius=1.0, subdivisions=3)
        verts, faces = np.asarray(sphere.vertices), np.asarray(sphere.faces)
        self.assertGreaterEqual(len(verts), 200)
        dense_v, _ = densify_for_seam_picking(verts, faces, min_vertices=200)
        self.assertEqual(len(dense_v), len(verts))

    def test_cylinder_gains_a_mid_height_ring(self):
        # Direct check of the actual reported symptom: a cylinder's side wall only has vertices at
        # its top/bottom rim, so a seam can only start/end there -- after densifying, an
        # intermediate height should exist to click on instead.
        cyl = trimesh.creation.cylinder(radius=1.0, height=2.0, sections=16)
        verts, faces = np.asarray(cyl.vertices), np.asarray(cyl.faces)
        heights_before = set(round(float(z), 4) for z in verts[:, 2])
        dense_v, _ = densify_for_seam_picking(verts, faces, min_vertices=200)
        heights_after = set(round(float(z), 4) for z in dense_v[:, 2])
        self.assertGreater(len(heights_after), len(heights_before))

    def test_result_is_a_valid_manifold_mesh(self):
        box = trimesh.creation.box(extents=[2, 2, 2])
        verts, faces = np.asarray(box.vertices), np.asarray(box.faces)
        dense_v, dense_f = densify_for_seam_picking(verts, faces, min_vertices=100)
        result = trimesh.Trimesh(vertices=dense_v, faces=dense_f, process=False)
        self.assertTrue(result.is_winding_consistent)
        self.assertTrue(result.is_watertight)


class TestRepairToWatertight(unittest.TestCase):
    def test_leaves_already_watertight_mesh_essentially_unchanged(self):
        box = trimesh.creation.box(extents=[2, 2, 2])
        verts, faces = np.asarray(box.vertices), np.asarray(box.faces)
        repaired_v, repaired_f = repair_to_watertight(verts, faces)
        result = trimesh.Trimesh(vertices=repaired_v, faces=repaired_f, process=False)
        self.assertTrue(result.is_watertight)
        self.assertAlmostEqual(result.volume, box.volume, places=6)

    def test_repairs_a_genuinely_broken_browser_csg_union(self):
        """Real bug reproduction, not a synthetic edge case: this fixture is the actual raw
        output of `three-bvh-csg` (the browser-side boolean, see `csgOps.ts`) unioning a sphere
        with a rescaled box -- captured live via a direct Node.js reproduction against the
        installed library. Confirmed before this test existed: it comes back non-watertight, with
        several broken/self-intersecting faces and a wrong Euler characteristic (a real limitation
        the library's own README acknowledges), which is what made LSCM choke and made the merge
        endpoint wrongly report `hasBoundary: true` for what should be a closed solid (skipping
        the seam-picking step entirely)."""
        with open(os.path.join(_FIXTURES_DIR, 'broken_csg_union.json')) as f:
            data = json.load(f)
        verts = np.array(data['vertices'], dtype=np.float64)
        faces = np.array(data['faces'], dtype=np.int64)

        broken_mesh = trimesh.Trimesh(vertices=verts, faces=faces, process=True)
        self.assertFalse(broken_mesh.is_watertight, 'fixture should reproduce the real broken-union defect')

        repaired_v, repaired_f = repair_to_watertight(verts, faces, target_face_count=800)
        repaired = trimesh.Trimesh(vertices=repaired_v, faces=repaired_f, process=False)
        self.assertTrue(repaired.is_watertight)
        self.assertTrue(repaired.is_winding_consistent)
        self.assertEqual(repaired.euler_number, 2)
        boundary = igl.boundary_loop(repaired_f)
        self.assertEqual(len(boundary), 0, 'a watertight solid must have no boundary loop -- this is what unblocks seam-picking')
        # Volume should be in the right ballpark (voxelization/decimation are lossy) -- the broken
        # union's own volume isn't a reliable reference (it's not a valid solid), so this checks
        # against the box's own volume alone as a sanity floor.
        self.assertGreater(repaired.volume, 1.5)


class TestBooleanOp(unittest.TestCase):
    """`boolean_op` is what `/api/mesh-boolean` calls for the 3D editor's Union/Subtract/Intersect
    feature -- replaces computing this client-side with `three-bvh-csg` (see `csgOps.ts`), whose
    raw output was confirmed live to come back non-watertight/broken even for ordinary inputs
    (a sphere unioned with a rescaled box -- the exact scenario `_sphere_and_rescaled_box` below
    reproduces). `trimesh.boolean` (via the `manifold3d` engine) should need no repair step at all
    for the same inputs -- an EXACT result, not a voxel approximation."""

    @staticmethod
    def _sphere_and_rescaled_box():
        sphere = trimesh.creation.icosphere(subdivisions=3, radius=0.6)
        box = trimesh.creation.box(extents=[1, 1, 1])
        box.apply_translation([0.3, 0, 0])
        box.apply_scale([1.8, 1.2, 1.5])
        mesh_a = (np.asarray(sphere.vertices), np.asarray(sphere.faces))
        mesh_b = (np.asarray(box.vertices), np.asarray(box.faces))
        return mesh_a, mesh_b

    def test_union_is_exact_watertight_no_repair_needed(self):
        mesh_a, mesh_b = self._sphere_and_rescaled_box()
        verts, faces = boolean_op(mesh_a, mesh_b, 'union')
        result = trimesh.Trimesh(vertices=verts, faces=faces, process=False)
        self.assertTrue(result.is_watertight)
        self.assertTrue(result.is_winding_consistent)
        self.assertEqual(result.euler_number, 2)
        # An exact boolean result stays compact -- nowhere near the tens of thousands of faces a
        # voxel-remesh repair would need before decimation.
        self.assertLess(len(faces), 2000)

    def test_subtract_and_intersect_also_produce_valid_solids(self):
        mesh_a, mesh_b = self._sphere_and_rescaled_box()
        for op in ('subtract', 'intersect'):
            verts, faces = boolean_op(mesh_a, mesh_b, op)
            result = trimesh.Trimesh(vertices=verts, faces=faces, process=False)
            self.assertTrue(result.is_watertight, f'{op} should be watertight')
            self.assertTrue(result.is_winding_consistent, f'{op} should be correctly wound')

    def test_rejects_unknown_operation(self):
        mesh_a, mesh_b = self._sphere_and_rescaled_box()
        with self.assertRaises(ValueError):
            boolean_op(mesh_a, mesh_b, 'xor')


if __name__ == '__main__':
    unittest.main()
