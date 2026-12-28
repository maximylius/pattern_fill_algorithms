"""Tests for the Height Map / Distortion Layer system's core model (models/height_layer.py).
Full design writeup: react-with-flask/ROADMAP_HEIGHTMAPS.md.

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_height_layer.py -v
or directly:
    api/patterns/Scripts/python.exe api/py_patterns/tests/test_height_layer.py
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
from shapely.geometry import Point, Polygon

from api.py_patterns.models.height_layer import (
    ConstantHeight, DomeHeight, RampHeight, NoiseHeight, CalcHeight, StrokeHeight, GridHeight,
    HeightLayer, sample_height_field, sample_height_field_grid, height_fn_from_dict,
    preset_sphere, preset_box, preset_cylinder, preset_cone, preset_torus, preset_plane,
    height_layers_from_spec, height_layer_stack_from_specs, stroke_to_sweep_mesh,
)


def circle(cx, cy, r, holes=None):
    return Point(cx, cy).buffer(r, quad_segs=32) if holes is None else Polygon(
        Point(cx, cy).buffer(r, quad_segs=32).exterior, holes)


class TestBaseHeight(unittest.TestCase):
    def test_base_height_offsets_any_height_fn(self):
        layer = HeightLayer('l1', circle(0, 0, 50), ConstantHeight(10.0), base_height=100.0)
        self.assertEqual(sample_height_field([layer], 0, 0), 110.0)

    def test_base_height_defaults_to_zero(self):
        layer = HeightLayer('l1', circle(0, 0, 50), ConstantHeight(10.0))
        self.assertEqual(sample_height_field([layer], 0, 0), 10.0)

    def test_base_height_applies_on_grid_path_too(self):
        layer = HeightLayer('l1', circle(0, 0, 50), DomeHeight(0, 0, 50, peak=20), base_height=5.0)
        xs, ys = np.meshgrid(np.linspace(-10, 10, 5), np.linspace(-10, 10, 5))
        grid = sample_height_field_grid([layer], xs, ys)
        point = sample_height_field([layer], 0, 0)
        self.assertAlmostEqual(grid[2, 2], point, places=6)
        self.assertAlmostEqual(point, 25.0, places=6)  # dome peak (20) + base_height (5)


class TestHeightFunctions(unittest.TestCase):
    def test_constant_scalar_and_array(self):
        fn = ConstantHeight(5.0)
        self.assertEqual(fn.evaluate(0, 0), 5.0)
        arr = fn.evaluate(np.array([0.0, 1.0]), np.array([0.0, 1.0]))
        np.testing.assert_array_equal(arr, [5.0, 5.0])

    def test_dome_hemisphere_peak_and_edge(self):
        fn = DomeHeight(center_x=0, center_y=0, radius=100, peak=50, profile='hemisphere')
        self.assertAlmostEqual(fn.evaluate(0, 0), 50.0, places=6)
        self.assertAlmostEqual(fn.evaluate(100, 0), 0.0, places=6)
        # Beyond the radius, height clamps to 0 rather than going negative/imaginary.
        self.assertAlmostEqual(fn.evaluate(200, 0), 0.0, places=6)

    def test_dome_power_profile_cone(self):
        fn = DomeHeight(center_x=0, center_y=0, radius=10, peak=10, profile='power', exponent=1.0)
        # A linear cone: height at half-radius is half the peak.
        self.assertAlmostEqual(fn.evaluate(5, 0), 5.0, places=6)

    def test_ramp(self):
        fn = RampHeight(slope_x=2.0, slope_y=-1.0, offset=3.0)
        self.assertAlmostEqual(fn.evaluate(1, 1), 2 * 1 - 1 * 1 + 3, places=6)

    def test_noise_deterministic_for_same_seed(self):
        a = NoiseHeight(seed=42, frequency=0.01, amplitude=10, octaves=2)
        b = NoiseHeight(seed=42, frequency=0.01, amplitude=10, octaves=2)
        xs = np.linspace(0, 100, 20)
        ys = np.linspace(0, 100, 20)
        np.testing.assert_array_almost_equal(a.evaluate(xs, ys), b.evaluate(xs, ys))

    def test_noise_different_seed_differs(self):
        a = NoiseHeight(seed=1, frequency=0.01, amplitude=10)
        b = NoiseHeight(seed=2, frequency=0.01, amplitude=10)
        xs = np.linspace(0, 100, 20)
        ys = np.linspace(0, 100, 20)
        self.assertFalse(np.allclose(a.evaluate(xs, ys), b.evaluate(xs, ys)))

    def test_noise_stays_within_amplitude_bounds(self):
        fn = NoiseHeight(seed=7, frequency=0.02, amplitude=25, octaves=4)
        xs, ys = np.meshgrid(np.linspace(0, 500, 60), np.linspace(0, 500, 60))
        vals = fn.evaluate(xs, ys)
        self.assertLessEqual(vals.max(), 25.0 + 1e-6)
        self.assertGreaterEqual(vals.min(), -25.0 - 1e-6)

    def test_calc_height_basic_expr(self):
        fn = CalcHeight('sin(x) + y')
        import math
        self.assertAlmostEqual(fn.evaluate(0, 5), math.sin(0) + 5, places=6)

    def test_stroke_height_hemisphere_along_straight_segment(self):
        # A straight horizontal stroke from (0,0) to (100,0), radius 20, peak 30.
        fn = StrokeHeight(points=[(0, 0), (100, 0)], radius=20, peak=30, profile='hemisphere')
        # On the centerline, anywhere along the segment -> full peak.
        self.assertAlmostEqual(fn.evaluate(50, 0), 30.0, places=6)
        # 10 units off the centerline (t=0.5) -> peak * sqrt(1 - 0.25).
        self.assertAlmostEqual(fn.evaluate(50, 10), 30.0 * (1 - 0.25) ** 0.5, places=6)
        # Exactly at the edge (t=1) -> 0.
        self.assertAlmostEqual(fn.evaluate(50, 20), 0.0, places=6)
        # Beyond the stroke's own endpoint (not perpendicular to any segment) -- distance is to
        # the nearest ENDPOINT, not an infinite extension of the line.
        self.assertAlmostEqual(fn.evaluate(150, 0), 0.0, places=6)  # 50 units past the end, clamped to 0

    def test_stroke_height_flat_profile(self):
        fn = StrokeHeight(points=[(0, 0), (100, 0)], radius=20, peak=15, profile='flat')
        self.assertAlmostEqual(fn.evaluate(50, 0), 15.0, places=6)
        self.assertAlmostEqual(fn.evaluate(50, 10), 15.0, places=6)  # flat -- same height off-center
        self.assertAlmostEqual(fn.evaluate(50, 20), 15.0, places=6)  # ...right up to the very edge

    def test_stroke_height_custom_profile(self):
        fn = StrokeHeight(points=[(0, 0), (100, 0)], radius=20, peak=10, profile='custom', custom_expr='1 - t')
        # Linear ramp from peak at center to 0 at edge.
        self.assertAlmostEqual(fn.evaluate(50, 0), 10.0, places=6)
        self.assertAlmostEqual(fn.evaluate(50, 10), 5.0, places=6)

    def test_stroke_height_curve_profile_matches_a_linear_two_point_curve(self):
        # Direct ask ("the best is to be able to let the user define a custom curve... adjust
        # that line or curve freely"): the default two-point curve [(0,1),(1,0)] should behave
        # identically to the linear 'custom' expr '1 - t' above -- a straight line between two
        # points is the simplest, most direct sanity check for the spline math.
        fn = StrokeHeight(points=[(0, 0), (100, 0)], radius=20, peak=10, profile='curve',
                           curve_points=[(0.0, 1.0), (1.0, 0.0)])
        self.assertAlmostEqual(fn.evaluate(50, 0), 10.0, places=6)
        self.assertAlmostEqual(fn.evaluate(50, 10), 5.0, places=6)
        self.assertAlmostEqual(fn.evaluate(50, 20), 0.0, places=6)

    def test_stroke_height_curve_profile_passes_through_every_control_point(self):
        # A curve with an interior "shelf" control point -- the spline must pass through it
        # exactly, not just approximate it, since these are draggable points, not a fitted curve.
        fn = StrokeHeight(points=[(0, 0), (100, 0)], radius=20, peak=10, profile='curve',
                           curve_points=[(0.0, 1.0), (0.5, 0.8), (1.0, 0.0)])
        self.assertAlmostEqual(fn.evaluate(50, 0), 10.0, places=6)    # t=0 -> control point (0,1)
        self.assertAlmostEqual(fn.evaluate(50, 10), 8.0, places=6)    # t=0.5 -> control point (0.5,0.8)
        self.assertAlmostEqual(fn.evaluate(50, 20), 0.0, places=6)    # t=1 -> control point (1,0)

    def test_stroke_height_curve_profile_defaults_to_a_simple_falloff_when_unset(self):
        fn = StrokeHeight(points=[(0, 0), (100, 0)], radius=20, peak=10, profile='curve')
        self.assertAlmostEqual(fn.evaluate(50, 0), 10.0, places=6)
        self.assertAlmostEqual(fn.evaluate(50, 20), 0.0, places=6)

    def test_stroke_height_bends_with_a_multi_segment_path(self):
        # An L-shaped stroke: (0,0) -> (100,0) -> (100,100). A point near the corner should be
        # close to the corner regardless of which segment "claims" it.
        fn = StrokeHeight(points=[(0, 0), (100, 0), (100, 100)], radius=10, peak=20)
        self.assertAlmostEqual(fn.evaluate(100, 0), 20.0, places=6)  # exactly at the corner

    def test_stroke_height_elliptical_tip_squashes_perpendicular_falloff(self):
        # Direct ask ("to change the tip size and height and angle"): tip_height_percent=50 halves
        # the ellipse's semi-axis PERPENDICULAR to the (unrotated, horizontal) centerline, so a
        # point that would sit exactly at the edge (t=1) for a circular tip of the same radius is
        # now well OUTSIDE (t clamped to 1, height 0) for a squashed tip half as tall.
        circular = StrokeHeight(points=[(0, 0), (100, 0)], radius=20, peak=30, profile='hemisphere')
        squashed = StrokeHeight(points=[(0, 0), (100, 0)], radius=20, peak=30, profile='hemisphere',
                                 tip_height_percent=50.0)
        self.assertAlmostEqual(circular.evaluate(50, 10), 30.0 * (1 - 0.25) ** 0.5, places=6)
        self.assertAlmostEqual(squashed.evaluate(50, 10), 0.0, places=6)
        # Still full peak exactly on the centerline regardless of squashing.
        self.assertAlmostEqual(squashed.evaluate(50, 0), 30.0, places=6)

    def test_stroke_height_tip_angle_rotates_the_ellipse(self):
        # A 90-degree tip_angle swaps which world axis the squash applies to: squashing "height"
        # then rotating 90 degrees means the squash now falls along X (the stroke's own direction)
        # instead of Y (perpendicular) -- so the point that went to 0 above is now back at the
        # circular-tip value once rotated back onto the perpendicular axis.
        fn = StrokeHeight(points=[(0, 0), (100, 0)], radius=20, peak=30, profile='hemisphere',
                           tip_height_percent=50.0, tip_angle=90.0)
        self.assertAlmostEqual(fn.evaluate(50, 0), 30.0, places=6)  # centerline unaffected by rotation
        # Perpendicular offset (10, i.e. along what was the squashed axis pre-rotation) now behaves
        # like the FULL-radius axis post-rotation -- same value as the plain circular tip.
        self.assertAlmostEqual(fn.evaluate(50, 10), 30.0 * (1 - 0.25) ** 0.5, places=6)


class TestStrokeLayerSpec(unittest.TestCase):
    def test_stroke_spec_builds_a_real_buffered_footprint(self):
        spec = {
            'kind': 'stroke', 'id': 's1', 'points': [[0, 0], [100, 0]],
            'radius': 20, 'peak': 30, 'profile': 'hemisphere',
        }
        layers = height_layers_from_spec(spec)
        self.assertEqual(len(layers), 1)
        layer = layers[0]
        # Centerline point is covered and at full peak.
        self.assertAlmostEqual(sample_height_field([layer], 50, 0), 30.0, places=6)
        # Well outside the buffered stroke (radius 20) -> uncovered.
        self.assertIsNone(sample_height_field([layer], 50, 100))

    def test_stroke_spec_requires_at_least_two_points(self):
        spec = {'kind': 'stroke', 'id': 's2', 'points': [[0, 0]], 'radius': 10, 'peak': 10}
        with self.assertRaises(ValueError):
            height_layers_from_spec(spec)

    def test_mask_geom_intersects_the_layers_own_footprint(self):
        # Direct ask ("the user shall be able to draw which parts of the height maps shall be
        # active. ie drawing a shape and the height map is intersected with this shape(s)"): a
        # `mask_geom` should shrink a stroke's own buffered footprint to whatever overlaps it, not
        # replace or ignore the stroke's own shape.
        spec = {
            'kind': 'stroke', 'id': 's3', 'points': [[0, 0], [200, 0]],
            'radius': 20, 'peak': 30, 'profile': 'flat',
        }
        # Mask covers only the LEFT half of the stroke (x < 100).
        mask = shapely.box(-100, -100, 100, 100)
        layers = height_layers_from_spec(spec, mask_geom=mask)
        self.assertEqual(len(layers), 1)
        # Still covered on the masked (left) side.
        self.assertAlmostEqual(sample_height_field(layers, 50, 0), 30.0, places=6)
        # No longer covered on the right side, even though the stroke's OWN footprint reaches
        # there -- the mask genuinely intersects, it doesn't just clip the mask to the footprint.
        self.assertIsNone(sample_height_field(layers, 150, 0))

    def test_mask_geom_can_fully_exclude_a_layer(self):
        spec = {'kind': 'stroke', 'id': 's4', 'points': [[0, 0], [100, 0]], 'radius': 10, 'peak': 10}
        mask = shapely.box(1000, 1000, 1100, 1100)  # nowhere near the stroke
        layers = height_layers_from_spec(spec, mask_geom=mask)
        self.assertIsNone(sample_height_field(layers, 50, 0))

    def test_height_layer_stack_from_specs_applies_masks_by_spec_id(self):
        spec_a = {'kind': 'stroke', 'id': 'a', 'points': [[0, 0], [100, 0]], 'radius': 20, 'peak': 10, 'profile': 'flat'}
        spec_b = {'kind': 'stroke', 'id': 'b', 'points': [[0, 200], [100, 200]], 'radius': 20, 'peak': 20, 'profile': 'flat'}
        masks = {'a': shapely.box(-100, -100, 40, 100)}  # only masks layer 'a', not 'b'
        layers = height_layer_stack_from_specs([spec_a, spec_b], masks=masks)
        self.assertIsNone(sample_height_field(layers, 80, 0))       # 'a', outside its mask
        self.assertAlmostEqual(sample_height_field(layers, 20, 0), 10.0, places=6)   # 'a', inside its mask
        self.assertAlmostEqual(sample_height_field(layers, 80, 200), 20.0, places=6)  # 'b', unmasked

    def test_stroke_spec_elliptical_tip_shrinks_the_footprint_perpendicular_to_the_stroke(self):
        # Same direct ask as the elliptical StrokeHeight tests above, but for the FOOTPRINT this
        # time (`_elliptical_stroke_footprint`): a squashed tip's buffered footprint should no
        # longer cover a point that a plain circular tip of the same radius does cover.
        spec = {
            'kind': 'stroke', 'id': 's3', 'points': [[0, 0], [100, 0]],
            'radius': 20, 'peak': 30, 'profile': 'hemisphere', 'tipHeightPercent': 50.0,
        }
        layers = height_layers_from_spec(spec)
        self.assertIsNone(sample_height_field(layers, 50, 15))  # covered at radius 20, not at 10
        self.assertIsNotNone(sample_height_field(layers, 50, 5))  # still well within the squashed tip


class TestLayerTransform(unittest.TestCase):
    """Direct ask ("the Strokes and inserted element shall get an outline and shall be clickable
    and editable like our shapes (rotation, skew, resize)"): a spec's `transform` field
    (offsetX/offsetY/rotationDeg/scaleX/scaleY) should move/rotate/scale a layer as a whole,
    pivoted at its own centroid, without changing the underlying footprint/height math."""
    def test_offset_moves_the_whole_layer(self):
        spec = {'kind': 'preset', 'preset': 'box', 'id': 'b1', 'centerX': 0, 'centerY': 0,
                'halfWidth': 50, 'halfDepth': 50, 'height': 20,
                'transform': {'offsetX': 200, 'offsetY': 0}}
        layers = height_layers_from_spec(spec)
        self.assertIsNone(sample_height_field(layers, 0, 0))       # no longer at the original spot
        self.assertAlmostEqual(sample_height_field(layers, 200, 0), 20.0, places=6)  # now here

    def test_rotation_pivots_around_the_layers_own_centroid(self):
        # A box off-center from the world origin, rotated 90 degrees -- its own centroid should
        # stay fixed (pivot), while the box's footprint orientation visibly changes: a box that
        # was wider in X (half_width=80, half_depth=20) rotated 90 degrees becomes wider in Y.
        spec = {'kind': 'preset', 'preset': 'box', 'id': 'b2', 'centerX': 300, 'centerY': 300,
                'halfWidth': 80, 'halfDepth': 20, 'height': 10,
                'transform': {'rotationDeg': 90}}
        layers = height_layers_from_spec(spec)
        # Centroid (300, 300) itself is unaffected by rotation around itself.
        self.assertAlmostEqual(sample_height_field(layers, 300, 300), 10.0, places=6)
        # Before rotation this point (300+70, 300) would be covered (half_width=80); after a
        # 90-degree rotation the box is now narrow in X (half_depth=20) at that offset.
        self.assertIsNone(sample_height_field(layers, 370, 300))
        # ...but now covered 70 units along Y instead (the box's long axis rotated into Y).
        self.assertAlmostEqual(sample_height_field(layers, 300, 370), 10.0, places=6)

    def test_scale_resizes_around_the_layers_own_centroid(self):
        spec = {'kind': 'preset', 'preset': 'box', 'id': 'b3', 'centerX': 0, 'centerY': 0,
                'halfWidth': 50, 'halfDepth': 50, 'height': 5,
                'transform': {'scaleX': 2.0, 'scaleY': 2.0}}
        layers = height_layers_from_spec(spec)
        self.assertAlmostEqual(sample_height_field(layers, 0, 0), 5.0, places=6)
        self.assertIsNone(sample_height_field([HeightLayer('b3', shapely.box(-50, -50, 50, 50), ConstantHeight(5.0))], 90, 0))
        self.assertAlmostEqual(sample_height_field(layers, 90, 0), 5.0, places=6)  # covered after 2x scale, wasn't before

    def test_mask_applies_correctly_to_a_transformed_layer(self):
        # Direct correctness check for the transform<->mask coordinate-space interaction: the mask
        # is drawn in WORLD space, but a transformed layer's own footprint lives in LOCAL space --
        # `to_local_geom` must convert the mask before intersecting, or this silently masks the
        # wrong region.
        spec = {'kind': 'preset', 'preset': 'box', 'id': 'b4', 'centerX': 200, 'centerY': 0,
                'halfWidth': 50, 'halfDepth': 50, 'height': 15,
                'transform': {'offsetX': -200, 'offsetY': 0}}  # moved back to center on the origin
        mask = shapely.box(-1000, -1000, 0, 1000)  # only the LEFT half of world space
        layers = height_layers_from_spec(spec, mask_geom=mask)
        # The box now sits at world (0,0) (moved there by the offset) -- its right half (x>0)
        # should be masked away, left half (x<0) should remain.
        self.assertIsNone(sample_height_field(layers, 30, 0))
        self.assertAlmostEqual(sample_height_field(layers, -30, 0), 15.0, places=6)

    def test_world_footprint_reflects_the_transform(self):
        spec = {'kind': 'preset', 'preset': 'box', 'id': 'b5', 'centerX': 0, 'centerY': 0,
                'halfWidth': 50, 'halfDepth': 50, 'height': 1,
                'transform': {'offsetX': 500, 'offsetY': 0}}
        layer = height_layers_from_spec(spec)[0]
        wf = layer.world_footprint()
        self.assertAlmostEqual(wf.centroid.x, 500.0, places=6)
        self.assertAlmostEqual(wf.centroid.y, 0.0, places=6)


class TestHeightFieldCompositing(unittest.TestCase):
    def test_donut_hole_reveals_ground_layer(self):
        """The core scenario motivating masked stacked layers: an annulus (donut) layer sits
        above a ground layer; a point inside the donut's hole must fall through to the ground."""
        ground = HeightLayer('ground', circle(0, 0, 200), ConstantHeight(0.0), label='ground')
        ring_footprint = circle(0, 0, 100, holes=[circle(0, 0, 40).exterior])
        ring = HeightLayer('ring', ring_footprint, ConstantHeight(30.0), label='ring')
        layers = [ring, ground]  # ring on top

        # Inside the ring's solid part -> ring height.
        self.assertEqual(sample_height_field(layers, 70, 0), 30.0)
        # Inside the hole -> falls through to ground.
        self.assertEqual(sample_height_field(layers, 0, 0), 0.0)
        # Outside the ring entirely but still on the ground -> ground.
        self.assertEqual(sample_height_field(layers, 150, 0), 0.0)
        # Outside everything -> None (undefined).
        self.assertIsNone(sample_height_field(layers, 300, 0))

    def test_topmost_layer_wins_when_overlapping(self):
        bottom = HeightLayer('bottom', circle(0, 0, 50), ConstantHeight(1.0))
        top = HeightLayer('top', circle(0, 0, 30), ConstantHeight(9.0))
        # Order matters: topmost (first in list) wins where both cover a point.
        self.assertEqual(sample_height_field([top, bottom], 0, 0), 9.0)
        self.assertEqual(sample_height_field([bottom, top], 0, 0), 1.0)

    def test_grid_sampling_matches_pointwise(self):
        ground = HeightLayer('ground', circle(0, 0, 200), ConstantHeight(0.0))
        dome = HeightLayer('dome', circle(0, 0, 80),
                            DomeHeight(0, 0, 80, peak=40, profile='hemisphere'))
        layers = [dome, ground]

        xs, ys = np.meshgrid(np.linspace(-150, 150, 15), np.linspace(-150, 150, 15))
        grid = sample_height_field_grid(layers, xs, ys)

        for i in range(xs.shape[0]):
            for j in range(xs.shape[1]):
                expected = sample_height_field(layers, xs[i, j], ys[i, j])
                actual = grid[i, j]
                if expected is None:
                    self.assertTrue(np.isnan(actual))
                else:
                    self.assertAlmostEqual(actual, expected, places=6)

    def test_grid_sampling_uncovered_point_is_nan(self):
        layer = HeightLayer('only', circle(0, 0, 10), ConstantHeight(5.0))
        xs, ys = np.meshgrid(np.linspace(-20, 20, 5), np.linspace(-20, 20, 5))
        grid = sample_height_field_grid([layer], xs, ys)
        self.assertTrue(np.isnan(grid).any())
        self.assertTrue((grid[~np.isnan(grid)] == 5.0).all())


class TestBlendModes(unittest.TestCase):
    """Direct ask ("what happens when you draw a cross. is the intersection point always at max
    height or even additive - in the final version we would like to toggle between those modes"):
    `blend_mode` controls how OVERLAPPING layers combine, independent of stack order for
    max/min/add (only 'override' -- the pre-existing default -- cares about order)."""
    def _crossing_layers(self):
        # Two overlapping circles, like two brush strokes crossing -- 'a' is listed FIRST (on top)
        # so 'override' behavior is unambiguous to assert against.
        a = HeightLayer('a', circle(0, 0, 50), ConstantHeight(10.0), label='a')
        b = HeightLayer('b', circle(20, 0, 50), ConstantHeight(30.0), label='b')
        return [a, b]

    def test_override_mode_is_unchanged_default_behavior(self):
        layers = self._crossing_layers()
        # Overlap region (covered by both) -> topmost ('a') wins, same as no blend_mode arg at all.
        self.assertEqual(sample_height_field(layers, 10, 0), 10.0)
        self.assertEqual(sample_height_field(layers, 10, 0, blend_mode='override'), 10.0)

    def test_max_mode_takes_the_taller_layer_regardless_of_order(self):
        layers = self._crossing_layers()
        self.assertEqual(sample_height_field(layers, 10, 0, blend_mode='max'), 30.0)
        # Order-independent -- reversing the stack doesn't change the result, unlike 'override'.
        self.assertEqual(sample_height_field(list(reversed(layers)), 10, 0, blend_mode='max'), 30.0)
        # Outside the overlap (only 'a' covers x=-40 -- 'b' is centered at x=20, radius 50, so its
        # own reach stops at x=-30), still just whichever single layer covers the point.
        self.assertEqual(sample_height_field(layers, -40, 0, blend_mode='max'), 10.0)

    def test_min_mode_takes_the_shorter_layer(self):
        layers = self._crossing_layers()
        self.assertEqual(sample_height_field(layers, 10, 0, blend_mode='min'), 10.0)

    def test_add_mode_sums_every_covering_layer(self):
        layers = self._crossing_layers()
        self.assertEqual(sample_height_field(layers, 10, 0, blend_mode='add'), 40.0)
        # A point covered by only one layer just gets that layer's own height (nothing to add to).
        self.assertEqual(sample_height_field(layers, -40, 0, blend_mode='add'), 10.0)

    def test_uncovered_point_is_none_in_every_mode(self):
        layers = self._crossing_layers()
        for mode in ('override', 'max', 'min', 'add'):
            self.assertIsNone(sample_height_field(layers, 500, 500, blend_mode=mode))

    def test_grid_blend_modes_match_pointwise_sampling(self):
        layers = self._crossing_layers()
        xs, ys = np.meshgrid(np.linspace(-60, 80, 15), np.linspace(-60, 60, 15))
        for mode in ('override', 'max', 'min', 'add'):
            grid = sample_height_field_grid(layers, xs, ys, blend_mode=mode)
            for i in range(xs.shape[0]):
                for j in range(xs.shape[1]):
                    expected = sample_height_field(layers, xs[i, j], ys[i, j], blend_mode=mode)
                    actual = grid[i, j]
                    if expected is None:
                        self.assertTrue(np.isnan(actual), msg=f'mode={mode} at ({xs[i,j]},{ys[i,j]})')
                    else:
                        self.assertAlmostEqual(actual, expected, places=6, msg=f'mode={mode}')


class TestPresets(unittest.TestCase):
    def test_sphere_peak_and_edge(self):
        layer = preset_sphere('s1', 0, 0, 50)
        self.assertAlmostEqual(sample_height_field([layer], 0, 0), 50.0, places=6)
        # Just inside the boundary (Shapely's `contains` excludes the exact boundary itself) --
        # a hemisphere's sqrt profile has a vertical tangent at the rim, so height there is still
        # small but not exactly 0; a point much closer to dead-center-of-the-edge-region confirms
        # the overall falloff shape without relying on an exact boundary value.
        self.assertLess(sample_height_field([layer], 49.99, 0), 2.0)
        self.assertAlmostEqual(sample_height_field([layer], 30, 0), 50 * (1 - 0.6 ** 2) ** 0.5, places=5)
        self.assertIsNone(sample_height_field([layer], 100, 0))

    def test_sphere_with_base_z_platform(self):
        layer = preset_sphere('s2', 0, 0, 50, base_z=20)
        self.assertAlmostEqual(sample_height_field([layer], 0, 0), 70.0, places=6)

    def test_box_flat_top(self):
        layer = preset_box('b1', 0, 0, half_width=10, half_depth=5, height=30)
        self.assertEqual(sample_height_field([layer], 0, 0), 30.0)
        self.assertEqual(sample_height_field([layer], 9, 4), 30.0)
        self.assertIsNone(sample_height_field([layer], 20, 0))

    def test_plane_flat_at_base_z(self):
        layer = preset_plane('p1', 0, 0, half_width=10, half_depth=5)
        self.assertEqual(sample_height_field([layer], 0, 0), 0.0)
        self.assertEqual(sample_height_field([layer], 9, 4), 0.0)
        self.assertIsNone(sample_height_field([layer], 20, 0))

    def test_plane_with_base_z_platform(self):
        layer = preset_plane('p2', 0, 0, half_width=10, half_depth=5, base_z=42)
        self.assertEqual(sample_height_field([layer], 0, 0), 42.0)

    def test_cylinder_flat_top_to_the_rim(self):
        layer = preset_cylinder('c1', 0, 0, radius=20, height=15)
        self.assertEqual(sample_height_field([layer], 0, 0), 15.0)
        self.assertAlmostEqual(sample_height_field([layer], 19.9, 0), 15.0, places=6)

    def test_cone_apex_and_linear_falloff(self):
        layer = preset_cone('k1', 0, 0, radius=10, height=100)
        self.assertAlmostEqual(sample_height_field([layer], 0, 0), 100.0, places=6)
        self.assertAlmostEqual(sample_height_field([layer], 5, 0), 50.0, places=5)
        self.assertAlmostEqual(sample_height_field([layer], 9.99, 0), 0.0, places=0)

    def test_torus_hole_reveals_ground_and_tube_peaks_at_centerline(self):
        ground = HeightLayer('ground', circle(0, 0, 200), ConstantHeight(0.0))
        torus_layers = preset_torus('t1', 0, 0, major_radius=60, tube_radius=20)
        layers = torus_layers + [ground]

        # Dead center of the donut hole (well inside inner_r=40) -> falls through to ground.
        self.assertAlmostEqual(sample_height_field(layers, 0, 0), 0.0, places=6)
        # On the tube's own centerline (distance 60 from center) -> peak tube height (=tube_radius).
        self.assertAlmostEqual(sample_height_field(layers, 60, 0), 20.0, places=5)
        # At the tube's inner/outer edge (distance 40 or 80) -> tapers to ~0.
        self.assertAlmostEqual(sample_height_field(layers, 40, 0), 0.0, places=4)
        self.assertAlmostEqual(sample_height_field(layers, 80, 0), 0.0, places=4)
        # Well outside the whole torus but still on the ground plane.
        self.assertAlmostEqual(sample_height_field(layers, 150, 0), 0.0, places=6)


class TestStrokeSweepMesh(unittest.TestCase):
    """Direct ask ("basically take the cross section... each of those height points perfectly
    follow the path that is drawn... this way we maybe get around the sampling all together") --
    verifies `stroke_to_sweep_mesh` produces geometrically correct vertex heights (matching
    `StrokeHeight.evaluate` exactly, since it calls that function directly) and a sane, watertight
    triangle count, for a simple straight stroke."""
    def test_straight_stroke_ring_heights_match_evaluate(self):
        stroke = StrokeHeight(points=[(0, 0), (100, 0)], radius=10, peak=50, profile='hemisphere')
        mesh = stroke_to_sweep_mesh(stroke, cross_section_segments=4)
        ring_size = 5  # cross_section_segments + 1
        # 2 rings x 5 verts + 2 cap apexes = 12 verts, 3 floats each.
        self.assertEqual(len(mesh['position']), (2 * ring_size + 2) * 3)
        # Centerline vertex (u=0, the middle column of each ring) must equal `peak` exactly --
        # hemisphere profile at t=0 is `peak * sqrt(1) = peak`.
        # `stroke_to_sweep_mesh` stores each vertex as (x, height, z) -- see its own doc comment on
        # matching `buildHeightMapGeometryData`'s (x, height, z) convention.
        centerline_idx = 2  # j=2 is u=0 for ring_size=5 (segments=4)
        cx, ch, cz = mesh['position'][centerline_idx * 3:centerline_idx * 3 + 3]
        self.assertAlmostEqual(cx, 0.0, places=6)
        self.assertAlmostEqual(cz, 0.0, places=6)
        self.assertAlmostEqual(ch, 50.0, places=5)
        # Outer edge (u=+-1) must be ~0 for a hemisphere profile (tapers to 0 at t=1).
        edge_idx = 0  # j=0 is u=-1
        _, edge_h, _ = mesh['position'][edge_idx * 3:edge_idx * 3 + 3]
        self.assertAlmostEqual(edge_h, 0.0, places=4)

    def test_straight_stroke_triangle_count_is_watertight(self):
        stroke = StrokeHeight(points=[(0, 0), (50, 0), (100, 0)], radius=10, peak=30, profile='flat')
        mesh = stroke_to_sweep_mesh(stroke, cross_section_segments=6)
        n_rings, ring_size = 3, 7
        # Body: (n_rings - 1) * segments quads * 2 triangles each; caps: segments triangles each x2.
        expected_tris = (n_rings - 1) * 6 * 2 + 6 * 2
        self.assertEqual(len(mesh['index']) // 3, expected_tris)
        # No index should reference past the actual vertex count.
        n_verts = len(mesh['position']) // 3
        self.assertTrue(all(0 <= i < n_verts for i in mesh['index']))
        _ = ring_size  # (documents the ring layout only, unused beyond that)

    def test_too_few_points_returns_empty_mesh(self):
        stroke = StrokeHeight(points=[(0, 0)], radius=10, peak=30)
        mesh = stroke_to_sweep_mesh(stroke)
        self.assertEqual(mesh, {'position': [], 'index': []})

    def test_jittery_centerline_produces_smooth_ring_orientation(self):
        # BUG FIX regression (live catch: "hm but now i got the teeth back again" -- a DIFFERENT
        # sawtooth than the earlier grid one, this time from raw-capture jitter): a densely-sampled,
        # noisy straight-line stroke (small perpendicular wobble per point, smaller than the
        # `radius` smoothing scale) must still produce nearly-IDENTICAL ring normals throughout --
        # an immediate-neighbor tangent would instead oscillate per point, producing a visibly
        # jagged strip. 60 points along a 200-unit line with a small alternating wobble.
        rng_wobble = [((-1) ** i) * 1.5 for i in range(60)]
        points = [(i * 200 / 59, rng_wobble[i]) for i in range(60)]
        stroke = StrokeHeight(points=points, radius=15, peak=20, profile='hemisphere')
        mesh = stroke_to_sweep_mesh(stroke, cross_section_segments=6)
        pos = np.array(mesh['position'], dtype=float).reshape(-1, 3)
        ring_size = 7
        # The RING'S OWN ORIENTATION (outer-edge vertex minus that ring's own centerline point,
        # i.e. the normal direction actually used) must stay consistently sideways (its own X
        # component near 0) despite the wobble baked into the raw centerline positions themselves
        # (which the ring's base position legitimately follows -- only the ORIENTATION should be
        # smoothed, not the position). An immediate-neighbor tangent would make this offset vector
        # swing to point mostly ALONG the line (large X component) at every wobble flip instead.
        n_rings = 60
        body = pos[:n_rings * ring_size]  # exclude the 2 cap-apex vertices appended after the rings
        centerline_x = body[3::ring_size, 0]  # each ring's own j=3 (u=0, centerline) vertex X
        edge_offset_x = body[0::ring_size, 0] - centerline_x  # outer-edge X minus centerline X
        # Smoothed: this offset's X component should stay small relative to the offset's own
        # magnitude (~radius=15) throughout -- i.e. the ring stays genuinely SIDEWAYS, not swung
        # into the travel direction by chasing per-point noise.
        self.assertTrue(np.all(np.abs(edge_offset_x) < 5.0),
                         f'ring orientation swings into the travel direction (jitter not smoothed): {edge_offset_x}')
        # BUG FIX regression (live catch, found AFTER the orientation-only fix above still showed
        # visible teeth live: "hm but now i got the teeth back again" persisted): the ring's own
        # POSITION (not just its orientation) must also be smoothed. Checked via AMPLITUDE, not
        # sign-flip count -- a perfectly-alternating input sits exactly at the point-sampling's own
        # Nyquist frequency, where no linear smoothing filter can fully null the sign alternation
        # (only shrink its magnitude); a sign-flip-count assertion would fail forever regardless of
        # how well-smoothed the result actually is. The real, visually-relevant question is whether
        # the residual wobble has shrunk to negligible relative to the original -- here it should
        # drop by at least 50x (raw wobble amplitude was 1.5).
        centerline_z = body[3::ring_size, 2]
        interior = centerline_z[5:-5]  # excludes the un-smoothed few points right at each open end
        self.assertLess(np.max(np.abs(interior)), 1.5 / 50,
                         f'centerline position noise barely attenuated: {interior}')

    def test_body_triangles_face_up(self):
        # BUG FIX regression (live catch: "i can only see the inside walls" -- the winding was
        # backward): every BODY triangle's face normal (right-hand rule) must have a positive Y
        # component -- i.e. face generally upward, not into the mesh.
        stroke = StrokeHeight(points=[(0, 0), (50, 30), (100, 0)], radius=10, peak=20, profile='hemisphere')
        mesh = stroke_to_sweep_mesh(stroke, cross_section_segments=6)
        pos = np.array(mesh['position'], dtype=float).reshape(-1, 3)
        ring_size, n_rings = 7, 3
        n_body_tris = (n_rings - 1) * 6 * 2
        for t in range(n_body_tris):
            i0, i1, i2 = mesh['index'][t * 3:t * 3 + 3]
            v0, v1, v2 = pos[i0], pos[i1], pos[i2]
            normal_y = np.cross(v1 - v0, v2 - v0)[1]
            self.assertGreater(normal_y, 0, f'triangle {t} faces downward (inside-out)')

    def test_to_world_points_matches_manual_transform(self):
        # A transformed layer's sweep mesh needs forward-transforming into world space
        # (`HeightLayer.to_world_points`) -- verify it agrees with the same rotate+scale+translate
        # math `world_footprint` already applies to geometries, for plain point arrays instead.
        stroke = StrokeHeight(points=[(0, 0), (10, 0)], radius=5, peak=10)
        layer = HeightLayer('s1', circle(0, 0, 1), stroke)
        layer.set_transform(offset_x=100, offset_y=50, rotation_deg=90, scale_x=2, scale_y=2)
        wx, wy = layer.to_world_points(np.array([1.0]), np.array([0.0]))
        # Pivot is the UNTRANSFORMED footprint's own centroid (0, 0) for this circle -- local
        # (1, 0) scales to (2, 0), rotates 90 deg CCW to (0, 2), then offsets by (100, 50).
        self.assertAlmostEqual(wx[0], 100.0, places=5)
        self.assertAlmostEqual(wy[0], 52.0, places=5)

    def test_height_fn_override_lets_sweep_mesh_respect_blend_mode(self):
        # Direct follow-up ask ("i realize that the 3d version does not yet respect the overlap
        # mode. is there an easy way to solve that?"): `height_fn` lets a caller substitute a
        # full-layer-stack sample (with a real blend mode) for a stroke's own isolated `evaluate()`
        # -- verify the override is actually used, and that omitting it keeps the original
        # (isolated, `base_height`-adding) behavior for backward compatibility.
        stroke = StrokeHeight(points=[(0, 0), (100, 0)], radius=10, peak=50, profile='flat')
        # Default (no override): flat profile everywhere in-footprint == peak + base_height.
        default_mesh = stroke_to_sweep_mesh(stroke, base_height=5.0, cross_section_segments=4)
        default_pos = np.array(default_mesh['position']).reshape(-1, 3)
        self.assertAlmostEqual(default_pos[2, 1], 55.0, places=5)  # centerline vertex of ring 0

        # Override: pretend the "full stack" always returns a constant 999 regardless of (x, y) --
        # every ring vertex's height must come from THIS function now, not `stroke.evaluate()`.
        overridden_mesh = stroke_to_sweep_mesh(
            stroke, cross_section_segments=4,
            height_fn=lambda x, y: np.full(np.shape(x), 999.0),
        )
        overridden_pos = np.array(overridden_mesh['position']).reshape(-1, 3)
        self.assertTrue(np.all(overridden_pos[:, 1] == 999.0))


class TestGridHeight(unittest.TestCase):
    """New for the `HeightFieldCapture` pivot (see ROADMAP_SDF_BLEND.md) -- a captured 3D-scene
    grid flows through the pipeline as an ordinary `kind: 'custom'` layer whose `heightFn` is
    `kind: 'grid'`; these tests cover the bilinear-interpolation `HeightFunction` itself."""

    def test_exact_grid_points_return_exact_values(self):
        data = [[0.0, 10.0], [20.0, 30.0]]
        fn = GridHeight(data=data, origin_x=0.0, origin_y=0.0, cell_size=1.0)
        self.assertAlmostEqual(fn.evaluate(0.0, 0.0), 0.0)
        self.assertAlmostEqual(fn.evaluate(1.0, 0.0), 10.0)
        self.assertAlmostEqual(fn.evaluate(0.0, 1.0), 20.0)
        self.assertAlmostEqual(fn.evaluate(1.0, 1.0), 30.0)

    def test_bilinear_interpolation_at_center(self):
        data = [[0.0, 10.0], [20.0, 30.0]]
        fn = GridHeight(data=data, origin_x=0.0, origin_y=0.0, cell_size=1.0)
        # Center of the 2x2 cell -- the plain average of all four corners.
        self.assertAlmostEqual(fn.evaluate(0.5, 0.5), 15.0)

    def test_origin_and_cell_size_offset_the_query_coordinates(self):
        data = [[0.0, 10.0], [20.0, 30.0]]
        fn = GridHeight(data=data, origin_x=100.0, origin_y=50.0, cell_size=2.0)
        # World point (102, 52) maps to grid cell (1, 1) given origin (100, 50) and cellSize 2.
        self.assertAlmostEqual(fn.evaluate(102.0, 52.0), 30.0)

    def test_outside_grid_bounds_returns_zero(self):
        data = [[10.0, 10.0], [10.0, 10.0]]
        fn = GridHeight(data=data, origin_x=0.0, origin_y=0.0, cell_size=1.0)
        self.assertEqual(fn.evaluate(-5.0, -5.0), 0.0)
        self.assertEqual(fn.evaluate(50.0, 50.0), 0.0)

    def test_vectorized_grid_evaluation(self):
        data = [[0.0, 10.0], [20.0, 30.0]]
        fn = GridHeight(data=data, origin_x=0.0, origin_y=0.0, cell_size=1.0)
        xs = np.array([0.0, 1.0, 0.5])
        ys = np.array([0.0, 1.0, 0.5])
        result = fn.evaluate(xs, ys)
        np.testing.assert_allclose(result, [0.0, 30.0, 15.0])

    def test_height_fn_from_dict_dispatches_grid_kind(self):
        fn = height_fn_from_dict({
            'kind': 'grid', 'data': [[0.0, 10.0], [20.0, 30.0]],
            'originX': 0.0, 'originY': 0.0, 'cellSize': 1.0,
        })
        self.assertIsInstance(fn, GridHeight)
        self.assertAlmostEqual(fn.evaluate(0.5, 0.5), 15.0)

    def test_grid_layer_flows_through_full_custom_spec_pipeline(self):
        # Proves a captured grid works end to end as an ordinary layer, not just as a standalone
        # HeightFunction -- footprint containment, base_height, and grid sampling all compose.
        spec = {
            'kind': 'custom', 'id': 'captured', 'baseHeight': 5.0,
            'footprint': {'exterior': [[0, 0], [1, 0], [1, 1], [0, 1]]},
            'heightFn': {'kind': 'grid', 'data': [[0.0, 10.0], [20.0, 30.0]],
                         'originX': 0.0, 'originY': 0.0, 'cellSize': 1.0},
        }
        layers = height_layers_from_spec(spec)
        self.assertEqual(len(layers), 1)
        self.assertAlmostEqual(layers[0].height_at(0.5, 0.5), 15.0 + 5.0)


if __name__ == '__main__':
    unittest.main()
