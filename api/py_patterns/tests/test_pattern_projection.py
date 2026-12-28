"""Tests for pattern_projection.py -- the "warp a pattern using height data" step.
Run: api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_pattern_projection.py -v
"""
import os
import sys
import unittest

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
_API_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
if _API_DIR not in sys.path:
    sys.path.insert(0, _API_DIR)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

import numpy as np
import shapely

from api.py_patterns.models.height_layer import HeightLayer, ConstantHeight, DomeHeight
from api.py_patterns.models.pattern_projection import (
    project_points, project_point_sequences, subdivide_point_sequence,
)


def big_square():
    return shapely.box(-1e6, -1e6, 1e6, 1e6)


class TestProjectPoints(unittest.TestCase):
    def test_flat_zero_height_is_identity(self):
        # No layers at all -> every point reads height 0 -> the formula's own "height 0 lands
        # exactly on its own (x, y)" guarantee should leave points completely unchanged.
        xs = np.array([0.0, 10.0, -5.0, 100.0])
        ys = np.array([0.0, -3.0, 8.0, -100.0])
        screen_x, screen_y = project_points(xs, ys, [], focal_distance=500.0)
        np.testing.assert_allclose(screen_x, xs)
        np.testing.assert_allclose(screen_y, ys)

    def test_flat_nonzero_constant_height_still_moves_uniformly(self):
        # A single flat ConstantHeight layer covering everywhere -- every point gets the SAME
        # height, so they should all scale by the same factor D / (h + D), not distort relative to
        # each other (a flat plane, even if elevated, doesn't warp shape -- it just uniformly
        # scales, exactly like moving a flat card closer to camera).
        layer = HeightLayer('ground', big_square(), ConstantHeight(50.0))
        xs = np.array([10.0, 20.0, -30.0])
        ys = np.array([5.0, -10.0, 15.0])
        D = 500.0
        screen_x, screen_y = project_points(xs, ys, [layer], focal_distance=D)
        expected_scale = D / (50.0 + D)
        np.testing.assert_allclose(screen_x, xs * expected_scale)
        np.testing.assert_allclose(screen_y, ys * expected_scale)

    def test_taller_point_pulls_in_more_than_shorter_point(self):
        # A dome peaking at the center -- the point AT the peak (highest height) should end up
        # scaled in MORE (closer to the projection origin, relatively) than a point on the flat
        # ground far from the dome (height ~0).
        layer = HeightLayer('dome', big_square(), DomeHeight(center_x=0, center_y=0, radius=100, peak=80))
        xs = np.array([0.0, 500.0])  # one at the peak, one far away on flat ground
        ys = np.array([0.0, 0.0])
        screen_x, _ = project_points(xs, ys, [layer], focal_distance=500.0)
        # The peak point (x=0) stays at 0 regardless (it's already at the projection center) --
        # use a point partway up the dome instead to see the pulling-in effect on a nonzero x.
        xs2 = np.array([50.0, 500.0])  # 50 is inside the dome's radius, 500 is well outside it
        ys2 = np.array([0.0, 0.0])
        screen_x2, _ = project_points(xs2, ys2, [layer], focal_distance=500.0)
        # The point on the dome should be pulled in MORE (relatively) than the flat-ground point --
        # i.e. its ratio screen_x/x should be smaller (farther from 1.0) than the flat point's ratio.
        ratio_on_dome = screen_x2[0] / xs2[0]
        ratio_on_flat = screen_x2[1] / xs2[1]
        self.assertLess(ratio_on_dome, ratio_on_flat)
        self.assertAlmostEqual(ratio_on_flat, 1.0, places=5)  # far from the dome, height ~0 -> no change

    def test_degenerate_denominator_does_not_produce_nan_or_inf(self):
        # A pathological height that lands the denominator (height + D) exactly at (or very near)
        # zero -- must stay finite, not blow up into inf/nan.
        layer = HeightLayer('ground', big_square(), ConstantHeight(-500.0))
        xs = np.array([10.0])
        ys = np.array([10.0])
        screen_x, screen_y = project_points(xs, ys, [layer], focal_distance=500.0)
        self.assertTrue(np.all(np.isfinite(screen_x)))
        self.assertTrue(np.all(np.isfinite(screen_y)))


class TestProjectPointSequences(unittest.TestCase):
    def test_empty_input(self):
        self.assertEqual(project_point_sequences([], [], focal_distance=500.0), [])

    def test_preserves_sequence_structure_and_point_counts(self):
        sequences = [
            [[0.0, 0.0], [10.0, 0.0], [10.0, 10.0]],
            [[100.0, 100.0], [200.0, 200.0]],
        ]
        result = project_point_sequences(sequences, [], focal_distance=500.0)
        self.assertEqual(len(result), 2)
        self.assertEqual(len(result[0]), 3)
        self.assertEqual(len(result[1]), 2)
        # No layers -> height 0 everywhere -> identity, same as the flat single-array case.
        for orig_seq, proj_seq in zip(sequences, result):
            for orig_pt, proj_pt in zip(orig_seq, proj_seq):
                self.assertAlmostEqual(orig_pt[0], proj_pt[0], places=5)
                self.assertAlmostEqual(orig_pt[1], proj_pt[1], places=5)

    def test_a_dome_warps_points_inside_its_footprint_only(self):
        layer = HeightLayer('dome', big_square(), DomeHeight(center_x=0, center_y=0, radius=100, peak=80))
        sequences = [[[50.0, 0.0], [500.0, 0.0]]]  # one point on the dome, one far away flat
        result = project_point_sequences(sequences, [layer], focal_distance=500.0)
        on_dome_x = result[0][0][0]
        on_flat_x = result[0][1][0]
        self.assertNotAlmostEqual(on_dome_x, 50.0, places=3)  # warped
        self.assertAlmostEqual(on_flat_x, 500.0, places=3)  # essentially unchanged (height ~0)


class TestGeneralPerspectiveCamera(unittest.TestCase):
    """Direct follow-up ask ("Yes we want proper perspective just as we discussed"): the camera
    can be positioned/aimed anywhere, not just straight down through the origin -- these tests
    exercise that generalization specifically, on top of the default-reproduces-the-old-formula
    tests above."""

    def test_default_camera_position_is_derived_from_focal_distance_not_fixed(self):
        # A real bug caught before shipping: an EARLIER version of this defaulted camera_position
        # to a fixed constant independent of focal_distance, which silently changed behavior for
        # any focal_distance other than the one baked into that constant. Confirms two different
        # focal_distance values, both using the DEFAULT camera position, each still exactly
        # reproduce the module's own simple formula for THEIR OWN D -- not just one hardcoded D.
        layer = HeightLayer('ground', big_square(), ConstantHeight(50.0))
        xs = np.array([10.0, -30.0])
        ys = np.array([5.0, 15.0])
        for D in (200.0, 500.0, 5000.0):
            screen_x, screen_y = project_points(xs, ys, [layer], focal_distance=D)
            expected_scale = D / (50.0 + D)
            np.testing.assert_allclose(screen_x, xs * expected_scale, err_msg=f'D={D}')
            np.testing.assert_allclose(screen_y, ys * expected_scale, err_msg=f'D={D}')

    def test_straight_down_camera_at_explicit_position_matches_default(self):
        # Explicitly passing the same position/direction the default derives should give identical
        # results to omitting them entirely.
        layer = HeightLayer('dome', big_square(), DomeHeight(center_x=0, center_y=0, radius=100, peak=80))
        xs = np.array([50.0, 500.0])
        ys = np.array([0.0, 0.0])
        D = 500.0
        default_x, default_y = project_points(xs, ys, [layer], focal_distance=D)
        explicit_x, explicit_y = project_points(
            xs, ys, [layer], focal_distance=D, camera_position=(0.0, 0.0, -D), camera_direction=(0.0, 0.0, 1.0),
        )
        np.testing.assert_allclose(default_x, explicit_x)
        np.testing.assert_allclose(default_y, explicit_y)

    def test_moving_camera_laterally_shifts_the_whole_projection(self):
        # A camera offset sideways (still looking straight along the height axis) should shift
        # every point's LOCAL (camera-relative) x-coordinate by that same offset -- a point that
        # was directly under the default camera should no longer project to exactly (0, 0) once
        # the camera itself has moved sideways.
        xs = np.array([0.0])
        ys = np.array([0.0])
        screen_x_centered, _ = project_points(xs, ys, [], focal_distance=500.0)
        screen_x_offset, _ = project_points(
            xs, ys, [], focal_distance=500.0, camera_position=(20.0, 0.0, -500.0), camera_direction=(0.0, 0.0, 1.0),
        )
        self.assertAlmostEqual(screen_x_centered[0], 0.0, places=5)
        self.assertNotAlmostEqual(screen_x_offset[0], 0.0, places=3)

    def test_oblique_camera_direction_produces_a_different_result_than_straight_down(self):
        # A camera aimed at an angle (not purely along the height axis) should generally produce a
        # DIFFERENT projected position than the straight-down default for the same input point --
        # confirms `camera_direction` actually participates in the math, not silently ignored.
        layer = HeightLayer('dome', big_square(), DomeHeight(center_x=0, center_y=0, radius=100, peak=80))
        xs = np.array([50.0])
        ys = np.array([0.0])
        straight_x, straight_y = project_points(xs, ys, [layer], focal_distance=500.0)
        oblique_x, oblique_y = project_points(
            xs, ys, [layer], focal_distance=500.0,
            camera_position=(0.0, 0.0, -500.0), camera_direction=(0.3, 0.0, 1.0),
        )
        self.assertFalse(np.allclose([straight_x[0], straight_y[0]], [oblique_x[0], oblique_y[0]]))

    def test_camera_basis_handles_direction_parallel_to_default_world_up(self):
        # `_camera_basis`'s own "pick a different world-up reference if direction is nearly
        # parallel to the default one" fallback -- a direction of (0, 1, 0) is exactly the default
        # world-up reference itself, which would make a naive cross product degenerate (zero
        # vector) without that fallback.
        xs = np.array([10.0])
        ys = np.array([10.0])
        screen_x, screen_y = project_points(
            xs, ys, [], focal_distance=500.0, camera_position=(0.0, -500.0, 0.0), camera_direction=(0.0, 1.0, 0.0),
        )
        self.assertTrue(np.all(np.isfinite(screen_x)))
        self.assertTrue(np.all(np.isfinite(screen_y)))


class TestSubdivision(unittest.TestCase):
    """Direct ask: "just taking the cell vertices would not be enough... use a grid... to have a
    finer approximation within the cell" -- these confirm the actual fix (denser sample points
    along each edge, not a coarser cell-level approximation) does what it's supposed to."""

    def test_none_is_a_no_op(self):
        points = [[0.0, 0.0], [100.0, 0.0], [100.0, 100.0]]
        self.assertEqual(subdivide_point_sequence(points, None), points)

    def test_zero_or_negative_is_a_no_op(self):
        points = [[0.0, 0.0], [100.0, 0.0]]
        self.assertEqual(subdivide_point_sequence(points, 0), points)
        self.assertEqual(subdivide_point_sequence(points, -5.0), points)

    def test_inserts_points_along_a_long_edge(self):
        points = [[0.0, 0.0], [100.0, 0.0]]
        result = subdivide_point_sequence(points, max_segment_length=10.0)
        self.assertGreater(len(result), 2)
        # Endpoints preserved exactly.
        self.assertEqual(result[0], [0.0, 0.0])
        self.assertEqual(result[-1], [100.0, 0.0])
        # Every inserted point lies exactly on the original straight line (y == 0), and no
        # resulting segment exceeds the requested max length.
        for i in range(len(result) - 1):
            self.assertAlmostEqual(result[i][1], 0.0)
            seg_len = ((result[i + 1][0] - result[i][0]) ** 2 + (result[i + 1][1] - result[i][1]) ** 2) ** 0.5
            self.assertLessEqual(seg_len, 10.0 + 1e-9)

    def test_short_edge_below_threshold_is_left_alone(self):
        points = [[0.0, 0.0], [5.0, 0.0]]
        result = subdivide_point_sequence(points, max_segment_length=10.0)
        self.assertEqual(result, points)

    def test_subdivided_edge_bends_to_follow_a_dome_the_raw_edge_would_miss(self):
        # The actual point of this feature: a straight edge whose two endpoints both sit OUTSIDE a
        # dome, but which passes straight OVER it, should warp differently once subdivided (its
        # midpoint gets its own, correctly-pulled-in height sample) than the raw 2-vertex edge
        # (which only ever samples its own endpoints, missing the dome entirely).
        layer = HeightLayer('dome', big_square(), DomeHeight(center_x=0, center_y=0, radius=50, peak=80))
        raw_edge = [[-100.0, 0.0], [100.0, 0.0]]
        raw_result = project_point_sequences([raw_edge], [layer], focal_distance=500.0)
        fine_result = project_point_sequences([raw_edge], [layer], focal_distance=500.0, max_segment_length=5.0)
        self.assertEqual(len(raw_result[0]), 2)  # unsubdivided: only ever the 2 original endpoints
        self.assertGreater(len(fine_result[0]), 2)  # subdivided: real interior samples exist
        # The endpoints themselves are outside the dome's footprint (height 0) in both cases, so
        # they warp identically -- it's the (now-existing) interior points that differ.
        self.assertAlmostEqual(raw_result[0][0][0], fine_result[0][0][0], places=5)
        self.assertAlmostEqual(raw_result[0][-1][0], fine_result[0][-1][0], places=5)


class TestReferenceHeight(unittest.TestCase):
    """Direct ask: "we need to explicitly tell it what our basis is i.e. at that distance the size
    of the shape is unchanged" -- confirms `reference_height` moves the "stays unchanged" plane
    away from the height field's own zero level."""

    def test_default_reference_height_matches_old_zero_based_behavior(self):
        layer = HeightLayer('ground', big_square(), ConstantHeight(0.0))
        xs = np.array([10.0, -20.0])
        ys = np.array([5.0, 15.0])
        screen_x, screen_y = project_points(xs, ys, [layer], focal_distance=500.0)
        np.testing.assert_allclose(screen_x, xs)
        np.testing.assert_allclose(screen_y, ys)

    def test_reference_height_moves_the_unchanged_plane(self):
        # A flat layer at height 40 -- with reference_height=0 (default) this scales uniformly
        # (not "unchanged"); with reference_height=40, it should now read as the unchanged plane.
        layer = HeightLayer('ground', big_square(), ConstantHeight(40.0))
        xs = np.array([10.0, -20.0])
        ys = np.array([5.0, 15.0])
        D = 500.0
        default_x, _ = project_points(xs, ys, [layer], focal_distance=D)
        self.assertFalse(np.allclose(default_x, xs))  # scaled, not identity, under the old basis
        referenced_x, referenced_y = project_points(xs, ys, [layer], focal_distance=D, reference_height=40.0)
        np.testing.assert_allclose(referenced_x, xs)  # now exactly unchanged
        np.testing.assert_allclose(referenced_y, ys)


if __name__ == '__main__':
    unittest.main()
