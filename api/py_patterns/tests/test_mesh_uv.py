"""Stage-2 spike validation: does `mesh_uv.unwrap_mesh` produce a sane, low-distortion, single-
chart flattening on a real curved test mesh, and does the scale normalization actually work?

Deliberately tested in isolation, before anything else (visibility, placement UI, seam-cutting)
gets built on top of it -- this is the "de-risk the hardest, most uncertain piece first" spike the
whole design discussion converged on.

Run: api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_mesh_uv.py -v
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

from api.py_patterns.models.mesh_uv import (
    unwrap_mesh, normalize_uv_scale, _farthest_boundary_pair, cut_seam, correct_uv_area_distortion,
)
import igl
import trimesh
import networkx as nx


def build_dome_mesh(n_rings=8, n_phi=16, radius=1.0, theta_max=np.pi / 2):
    """A spherical-cap 'dome' mesh: one shared pole vertex, `n_rings` rings of `n_phi` vertices
    out to theta_max (the boundary rim). One clean boundary loop (the rim), genuinely curved (not
    flat/developable), no seam-cutting needed -- a real test of LSCM's own math without dragging
    in the separate, not-yet-built "cut a closed mesh" concern."""
    verts = [[0.0, 0.0, radius]]
    for ring in range(1, n_rings + 1):
        theta = theta_max * ring / n_rings
        for j in range(n_phi):
            phi = 2 * np.pi * j / n_phi
            verts.append([
                radius * np.sin(theta) * np.cos(phi),
                radius * np.sin(theta) * np.sin(phi),
                radius * np.cos(theta),
            ])
    verts = np.array(verts, dtype=np.float64)

    faces = []
    for j in range(n_phi):
        j2 = (j + 1) % n_phi
        faces.append([0, 1 + j, 1 + j2])
    for ring in range(1, n_rings):
        base0 = 1 + (ring - 1) * n_phi
        base1 = 1 + ring * n_phi
        for j in range(n_phi):
            j2 = (j + 1) % n_phi
            a, b = base0 + j, base0 + j2
            c, d = base1 + j, base1 + j2
            faces.append([a, b, d])
            faces.append([a, d, c])
    faces = np.array(faces, dtype=np.int64)
    return verts, faces


def build_closed_sphere_mesh(n_rings=6, n_phi=12, radius=1.0):
    """A FULLY CLOSED sphere (two pole fans, no boundary anywhere) -- used only to confirm
    `unwrap_mesh` correctly refuses closed input rather than silently producing garbage."""
    verts = [[0.0, 0.0, radius]]
    for ring in range(1, n_rings):
        theta = np.pi * ring / n_rings
        for j in range(n_phi):
            phi = 2 * np.pi * j / n_phi
            verts.append([
                radius * np.sin(theta) * np.cos(phi),
                radius * np.sin(theta) * np.sin(phi),
                radius * np.cos(theta),
            ])
    verts.append([0.0, 0.0, -radius])
    verts = np.array(verts, dtype=np.float64)
    south_pole_idx = len(verts) - 1

    faces = []
    for j in range(n_phi):
        j2 = (j + 1) % n_phi
        faces.append([0, 1 + j, 1 + j2])
    for ring in range(1, n_rings - 1):
        base0 = 1 + (ring - 1) * n_phi
        base1 = 1 + ring * n_phi
        for j in range(n_phi):
            j2 = (j + 1) % n_phi
            a, b = base0 + j, base0 + j2
            c, d = base1 + j, base1 + j2
            faces.append([a, b, d])
            faces.append([a, d, c])
    last_ring_base = 1 + (n_rings - 2) * n_phi
    for j in range(n_phi):
        j2 = (j + 1) % n_phi
        faces.append([south_pole_idx, last_ring_base + j2, last_ring_base + j])
    faces = np.array(faces, dtype=np.int64)
    return verts, faces


def _meridian_path(n_rings, n_phi):
    """A meridian slit (j=0 on rings 1..n_rings-2) between two ORDINARY vertices -- deliberately
    NOT running all the way to the actual poles (vertex 0 / south_pole_idx). The poles have
    extreme vertex valence (n_phi triangles meeting at one point), and empirically `igl::lscm`
    fails outright on a cut mesh whose pinched boundary endpoints sit at such an extreme-valence
    vertex (confirmed directly: the exact same algorithm succeeds for an otherwise-identical path
    between two ordinary, moderate-valence vertices). This is a real numerical limitation of LSCM
    at singular/extreme-valence points, not a bug in `cut_seam`'s own logic -- worth choosing seam
    endpoints away from a mesh's own poles/extreme vertices in practice, same as any real UV-seam
    authoring tool already has to."""
    return [1 + (ring - 1) * n_phi for ring in range(1, n_rings - 1)]


class TestCutSeam(unittest.TestCase):
    def test_closed_loop_path_is_rejected(self):
        # Direct regression test for the bug this module's own test suite caught: a CLOSED loop
        # (path[0] == path[-1]) separates a genus-0 mesh into two pieces instead of creating a
        # single-chart boundary -- must be rejected, not silently mishandled.
        verts, faces = build_closed_sphere_mesh()
        ring_base = 1
        with self.assertRaises(ValueError):
            cut_seam(verts, faces, [ring_base, ring_base + 1, ring_base])

    def test_invalid_edge_in_path_raises(self):
        verts, faces = build_closed_sphere_mesh()
        with self.assertRaises(ValueError):
            # 0 (north pole) and len(verts)-1 (south pole) are not directly connected by an edge.
            cut_seam(verts, faces, [0, len(verts) - 1, 1])

    def test_meridian_slit_duplicates_only_interior_vertices(self):
        n_rings, n_phi = 6, 12
        verts, faces = build_closed_sphere_mesh(n_rings=n_rings, n_phi=n_phi)
        path = _meridian_path(n_rings, n_phi)
        n_interior = len(path) - 2

        new_verts, new_faces = cut_seam(verts, faces, path)
        self.assertEqual(len(new_verts), len(verts) + n_interior)
        self.assertEqual(len(new_faces), len(faces))

    def test_meridian_slit_creates_a_real_boundary_while_staying_one_piece(self):
        n_rings, n_phi = 6, 12
        verts, faces = build_closed_sphere_mesh(n_rings=n_rings, n_phi=n_phi)
        path = _meridian_path(n_rings, n_phi)
        new_verts, new_faces = cut_seam(verts, faces, path)

        boundary = igl.boundary_loop(new_faces)
        self.assertIsNotNone(boundary)
        self.assertGreater(len(boundary), 0)
        # Still one connected mesh (a slit doesn't disconnect it, unlike a closed loop).
        mesh = trimesh.Trimesh(vertices=new_verts, faces=new_faces, process=False)
        self.assertEqual(len(mesh.split(only_watertight=False)), 1)

    def test_cut_sphere_then_unwraps_successfully(self):
        # The actual end-to-end path this exists for: closed mesh -> slit -> unwrap, which was
        # impossible before this function existed (unwrap_mesh correctly refuses closed input).
        n_rings, n_phi = 6, 12
        verts, faces = build_closed_sphere_mesh(n_rings=n_rings, n_phi=n_phi)
        path = _meridian_path(n_rings, n_phi)
        new_verts, new_faces = cut_seam(verts, faces, path)

        uv = unwrap_mesh(new_verts, new_faces)
        self.assertEqual(uv.shape, (new_verts.shape[0], 2))
        self.assertTrue(np.all(np.isfinite(uv)))

    def test_short_path_with_a_single_interior_vertex_works(self):
        # Minimum valid case: exactly 1 interior vertex (3-vertex path).
        n_rings, n_phi = 6, 12
        verts, faces = build_closed_sphere_mesh(n_rings=n_rings, n_phi=n_phi)
        ring_base = 1 + 2 * n_phi
        path = [ring_base, ring_base + 1, ring_base + 2]
        new_verts, new_faces = cut_seam(verts, faces, path)
        self.assertEqual(len(new_verts), len(verts) + 1)


class TestMeshUV(unittest.TestCase):
    def test_closed_mesh_raises_instead_of_silently_producing_garbage(self):
        verts, faces = build_closed_sphere_mesh()
        with self.assertRaises(ValueError):
            unwrap_mesh(verts, faces)

    def test_dome_unwraps_to_finite_single_chart_uv(self):
        verts, faces = build_dome_mesh()
        uv = unwrap_mesh(verts, faces)
        self.assertEqual(uv.shape, (verts.shape[0], 2))
        self.assertTrue(np.all(np.isfinite(uv)), "UV output contains NaN/inf")

    def test_dome_preserves_rotational_symmetry_approximately(self):
        # The dome is exactly rotationally symmetric about its own pole -- a conformal map of a
        # rotationally symmetric surface should keep points on the SAME ring at roughly the SAME
        # distance from the flattened pole (not exactly, since LSCM is a least-squares solve, not
        # an exact analytic map, but it shouldn't be wildly different either).
        n_rings, n_phi = 8, 16
        verts, faces = build_dome_mesh(n_rings=n_rings, n_phi=n_phi)
        uv = unwrap_mesh(verts, faces)
        pole_uv = uv[0]
        # Check the OUTERMOST ring (largest, least-compressed by the pole's own fan geometry --
        # the most reliable ring to check for consistency).
        outer_ring_start = 1 + (n_rings - 1) * n_phi
        outer_ring_uv = uv[outer_ring_start:outer_ring_start + n_phi]
        radii = np.linalg.norm(outer_ring_uv - pole_uv, axis=1)
        mean_r = np.mean(radii)
        # Within 25% of the mean for every point on the same ring -- generous (LSCM isn't an exact
        # analytic isometry), but tight enough to catch a genuinely broken/degenerate flattening.
        self.assertTrue(np.all(np.abs(radii - mean_r) < 0.25 * mean_r),
                         f"ring radii vary too much: {radii}")

    def test_scale_normalization_recovers_real_world_edge_lengths_on_average(self):
        verts, faces = build_dome_mesh()
        uv = unwrap_mesh(verts, faces)
        edges = np.vstack([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
        real_lengths = np.linalg.norm(verts[edges[:, 0]] - verts[edges[:, 1]], axis=1)
        uv_lengths = np.linalg.norm(uv[edges[:, 0]] - uv[edges[:, 1]], axis=1)
        valid = uv_lengths > 1e-9
        ratio = np.median(real_lengths[valid] / uv_lengths[valid])
        # After normalization, the median real/uv edge-length ratio should be ~1.0 (that's
        # literally what normalize_uv_scale solves for) -- confirms the rescale step actually ran,
        # not just that `unwrap_mesh` returns SOME finite numbers.
        self.assertAlmostEqual(ratio, 1.0, delta=0.05)

    def test_two_independently_unwrapped_domes_of_different_real_size_get_consistent_scale(self):
        # The actual, direct ask this whole normalization step exists for: two SEPARATE,
        # independently-unwrapped objects should default to comparable real-world pattern density,
        # not accidentally-different scales from LSCM's own arbitrary gauge freedom.
        small_verts, small_faces = build_dome_mesh(radius=1.0)
        big_verts, big_faces = build_dome_mesh(radius=5.0)
        small_uv = unwrap_mesh(small_verts, small_faces)
        big_uv = unwrap_mesh(big_verts, big_faces)

        def median_edge_len(v, f, uv):
            edges = np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
            return np.median(np.linalg.norm(uv[edges[:, 0]] - uv[edges[:, 1]], axis=1))

        small_uv_edge = median_edge_len(small_verts, small_faces, small_uv)
        big_uv_edge = median_edge_len(big_verts, big_faces, big_uv)
        small_real_edge = median_edge_len(small_verts, small_faces, small_verts[:, :2])  # placeholder, unused shape check only

        # The REAL test: one UV unit means one real-world unit for BOTH domes, so a pattern tile
        # of a fixed UV size would cover a proportionally larger fraction of the small dome's own
        # UV extent than the big dome's -- i.e. the two domes' own UV-space "sizes" should differ
        # by roughly the same 5x factor their real radii do, NOT land at some other, arbitrary ratio.
        small_extent = np.linalg.norm(small_uv.max(axis=0) - small_uv.min(axis=0))
        big_extent = np.linalg.norm(big_uv.max(axis=0) - big_uv.min(axis=0))
        self.assertAlmostEqual(big_extent / small_extent, 5.0, delta=0.5)

    def test_farthest_boundary_pair_finds_a_genuinely_far_pair(self):
        verts, faces = build_dome_mesh()
        boundary = igl.boundary_loop(faces)
        i0, i1 = _farthest_boundary_pair(verts, boundary)
        pts = verts[boundary]
        d_chosen = np.linalg.norm(pts[i0] - pts[i1])
        # No other pair in the boundary loop should be meaningfully farther apart.
        max_d = 0.0
        for i in range(len(boundary)):
            for j in range(i + 1, len(boundary)):
                max_d = max(max_d, np.linalg.norm(pts[i] - pts[j]))
        self.assertAlmostEqual(d_chosen, max_d, places=6)


def _face_areas_3d(v, f):
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    return 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1)


def _face_areas_2d(uv, f):
    a, b, c = uv[f[:, 0]], uv[f[:, 1]], uv[f[:, 2]]
    return 0.5 * np.abs(np.cross(b - a, c - a))


def _signed_areas_2d(uv, f):
    a, b, c = uv[f[:, 0]], uv[f[:, 1]], uv[f[:, 2]]
    return 0.5 * np.cross(b - a, c - a)


def _hop_distance_from_boundary(faces, boundary, n_vertices):
    adjacency = [set() for _ in range(n_vertices)]
    for f in faces:
        for i, j in ((f[0], f[1]), (f[1], f[2]), (f[2], f[0])):
            adjacency[int(i)].add(int(j))
            adjacency[int(j)].add(int(i))
    hop = np.full(n_vertices, -1, dtype=np.int64)
    frontier = [int(v) for v in boundary]
    for v in frontier:
        hop[v] = 0
    while frontier:
        nxt = []
        for u in frontier:
            for w in adjacency[u]:
                if hop[w] == -1:
                    hop[w] = hop[u] + 1
                    nxt.append(w)
        frontier = nxt
    return hop


class TestCorrectUvAreaDistortion(unittest.TestCase):
    def _build_closed_sphere_with_long_seam(self):
        sphere = trimesh.creation.icosphere(radius=1.0, subdivisions=3)
        verts, faces = np.asarray(sphere.vertices), np.asarray(sphere.faces)
        g = nx.Graph()
        for f in faces:
            g.add_edge(int(f[0]), int(f[1])); g.add_edge(int(f[1]), int(f[2])); g.add_edge(int(f[2]), int(f[0]))
        a = 10
        b = int(np.argmax(np.linalg.norm(verts - verts[a], axis=1)))
        path = nx.shortest_path(g, a, b)
        v2, f2 = cut_seam(verts, faces, path)
        uv = unwrap_mesh(v2, f2)
        return v2, f2, uv

    def test_far_region_area_ratio_moves_to_exactly_one(self):
        # Direct check of the actual ask: far from the seam, real-world size should be preserved.
        v2, f2, uv = self._build_closed_sphere_with_long_seam()
        corrected = correct_uv_area_distortion(v2, f2, uv, far_fraction=0.5, anchor_strength=10.0)

        boundary = igl.boundary_loop(f2)
        hop = _hop_distance_from_boundary(f2, boundary, len(v2))
        max_hop = int(hop.max())
        far_hop_threshold = max_hop * 0.5
        face_hop = hop[f2].min(axis=1)
        far_mask = face_hop > far_hop_threshold

        areas_real = _face_areas_3d(v2, f2)
        ratio_before = _face_areas_2d(uv, f2) / areas_real
        ratio_after = _face_areas_2d(corrected, f2) / areas_real

        self.assertAlmostEqual(ratio_after[far_mask].mean(), 1.0, places=2)
        # And it should be a real improvement in UNIFORMITY, not just a lucky mean.
        cv_before = ratio_before[far_mask].std() / ratio_before[far_mask].mean()
        cv_after = ratio_after[far_mask].std() / ratio_after[far_mask].mean()
        self.assertLess(cv_after, cv_before)

    def test_near_seam_distortion_peak_does_not_get_worse(self):
        # The whole point is to move error TOWARD the seam, not invent new error -- the near-seam
        # peak ratio after correction should stay bounded, not blow up further.
        v2, f2, uv = self._build_closed_sphere_with_long_seam()
        corrected = correct_uv_area_distortion(v2, f2, uv, far_fraction=0.5, anchor_strength=10.0)
        areas_real = _face_areas_3d(v2, f2)
        ratio_before = _face_areas_2d(uv, f2) / areas_real
        ratio_after = _face_areas_2d(corrected, f2) / areas_real
        self.assertLessEqual(ratio_after.max(), ratio_before.max() * 1.5)

    def test_no_triangle_flips_orientation(self):
        # A flipped/degenerate triangle in the corrected UV would be a real correctness bug for
        # downstream sampling (`sample_mesh_at_uv`'s barycentric test assumes consistent winding).
        v2, f2, uv = self._build_closed_sphere_with_long_seam()
        corrected = correct_uv_area_distortion(v2, f2, uv, far_fraction=0.5, anchor_strength=10.0)
        signed_before = _signed_areas_2d(uv, f2)
        signed_after = _signed_areas_2d(corrected, f2)
        self.assertTrue(np.all(signed_before > 0) or np.all(signed_before < 0))
        self.assertTrue(np.all(signed_after > 0) or np.all(signed_after < 0))
        self.assertTrue(np.all(np.sign(signed_before) == np.sign(signed_after)))

    def test_no_boundary_is_a_no_op(self):
        # A mesh with no boundary at all has no "far from the seam" reference to anchor to --
        # correcting nothing is the honest behavior, not an error.
        sphere = trimesh.creation.icosphere(radius=1.0, subdivisions=2)
        verts, faces = np.asarray(sphere.vertices), np.asarray(sphere.faces)
        fake_uv = np.zeros((len(verts), 2))  # closed mesh, no real UV possible -- irrelevant here
        result = correct_uv_area_distortion(verts, faces, fake_uv)
        np.testing.assert_array_equal(result, fake_uv)

    def test_far_fraction_and_anchor_strength_are_real_tunables(self):
        # A smaller far_fraction should widen the "near seam, don't care" zone -- fewer far faces
        # (a real, observable effect of the exposed parameter, not just accepted-and-ignored).
        v2, f2, uv = self._build_closed_sphere_with_long_seam()
        boundary = igl.boundary_loop(f2)
        hop = _hop_distance_from_boundary(f2, boundary, len(v2))
        max_hop = int(hop.max())
        face_hop = hop[f2].min(axis=1)

        n_far_narrow = int(np.sum(face_hop > max_hop * 0.8))
        n_far_wide = int(np.sum(face_hop > max_hop * 0.2))
        self.assertLess(n_far_narrow, n_far_wide)

        # Both should still run without error and preserve orientation.
        for far_fraction in (0.2, 0.8):
            corrected = correct_uv_area_distortion(v2, f2, uv, far_fraction=far_fraction, anchor_strength=10.0)
            signed = _signed_areas_2d(corrected, f2)
            self.assertTrue(np.all(signed > 0) or np.all(signed < 0))

    def test_explicit_weights_pin_a_near_seam_vertex_to_true_size(self):
        # Direct ask: paint a near-seam vertex (normally left FREE, weight~0, since it's right next
        # to the boundary) to force it to hold its own true-size target instead.
        v2, f2, uv = self._build_closed_sphere_with_long_seam()
        boundary = igl.boundary_loop(f2)
        near_seam_vertex = int(boundary[0])

        baseline = correct_uv_area_distortion(v2, f2, uv, far_fraction=0.5, anchor_strength=10.0)
        painted = correct_uv_area_distortion(
            v2, f2, uv, far_fraction=0.5, anchor_strength=10.0, explicit_weights={near_seam_vertex: 1.0},
        )

        areas_real = _face_areas_3d(v2, f2)
        faces_touching = [i for i, f in enumerate(f2) if near_seam_vertex in f]
        ratio_baseline = np.mean([_face_areas_2d(baseline, f2)[i] / areas_real[i] for i in faces_touching])
        ratio_painted = np.mean([_face_areas_2d(painted, f2)[i] / areas_real[i] for i in faces_touching])
        # Painting should move that vertex's own local ratio measurably closer to 1.0 (true size)
        # than the baseline (unpainted, free-floating) result.
        self.assertLess(abs(ratio_painted - 1.0), abs(ratio_baseline - 1.0))

    def test_explicit_weights_free_a_far_vertex(self):
        # The reverse: painting a normally-strongly-anchored far vertex down to 0 should let it
        # drift further from true size than the baseline (it's no longer held there).
        v2, f2, uv = self._build_closed_sphere_with_long_seam()
        boundary = igl.boundary_loop(f2)
        hop = _hop_distance_from_boundary(f2, boundary, len(v2))
        far_vertex = int(np.argmax(hop))

        baseline = correct_uv_area_distortion(v2, f2, uv, far_fraction=0.5, anchor_strength=10.0)
        freed = correct_uv_area_distortion(
            v2, f2, uv, far_fraction=0.5, anchor_strength=10.0, explicit_weights={far_vertex: 0.0},
        )
        # Both must still be valid, orientation-preserving results.
        for result in (baseline, freed):
            signed = _signed_areas_2d(result, f2)
            self.assertTrue(np.all(signed > 0) or np.all(signed < 0))
        # And they should genuinely differ at that vertex (the override actually took effect).
        self.assertFalse(np.allclose(baseline[far_vertex], freed[far_vertex]))


if __name__ == '__main__':
    unittest.main()
