"""Tests for the Tunnel smart shape (api/py_patterns/smart_shapes/tunnel.py) -- direct ask: "we
want another shape: a tunnel: a round version of it and a rectangular version of it. and we want
to be able to adjust its path (turning left sharply, smoothly, at some point) and length."

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_tunnel.py -v
or directly:
    api/patterns/Scripts/python.exe api/py_patterns/tests/test_tunnel.py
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

from api.py_patterns.smart_shapes.tunnel import create_tunnel, _build_tunnel_centerline


class TestTunnelCenterline(unittest.TestCase):
    def test_straight_path_has_no_turns(self):
        pts = _build_tunnel_centerline([500.0], [], 'smooth', 100.0)
        self.assertEqual(pts, [(0.0, 0.0), (500.0, 0.0)])

    def test_sharp_corner_keeps_the_raw_vertex(self):
        pts = _build_tunnel_centerline([300.0, 300.0], [90.0], 'sharp', 80.0)
        # Sharp corners are never filleted regardless of corner_radius -- the raw walked
        # vertex (300, 0) must be present exactly.
        self.assertIn((300.0, 0.0), [(round(x, 6), round(y, 6)) for x, y in pts])

    def test_smooth_corner_replaces_the_vertex_with_a_tangent_arc(self):
        pts = _build_tunnel_centerline([300.0, 300.0], [90.0], 'smooth', 50.0)
        # The exact sharp vertex (300, 0) should NOT survive -- it's been replaced by an arc
        # whose tangent points sit `r*tan(45deg) = r` back from it along each leg.
        rounded = [(round(x, 3), round(y, 3)) for x, y in pts]
        self.assertNotIn((300.0, 0.0), rounded)
        self.assertIn((250.0, 0.0), rounded)   # tangent point on the incoming leg: 300 - 50*tan(45)
        self.assertIn((300.0, 50.0), rounded)  # tangent point on the outgoing leg

    def test_oversized_fillet_radius_is_shrunk_to_fit(self):
        # A radius far bigger than the adjacent segments would (before clamping) produce a
        # tangent length exceeding the path itself -- must be shrunk, not left to overshoot past
        # the path's own other endpoints.
        pts = _build_tunnel_centerline([100.0, 100.0, 100.0], [45.0, -90.0], 'smooth', 1000.0)
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        # No point should land wildly outside the path's own rough bounding area (a real bug here
        # would send the arc geometry to a huge/nonsensical location).
        self.assertTrue(all(-500 < x < 500 for x in xs))
        self.assertTrue(all(-500 < y < 500 for y in ys))

    def test_no_duplicate_consecutive_points_at_fillet_boundaries(self):
        # BUG FIX regression: fillet insertion used to duplicate the tangent points (once
        # explicitly, once again as the arc's own first/last sample), leaving zero-length
        # segments in the centerline.
        pts = _build_tunnel_centerline([200.0, 200.0], [60.0], 'smooth', 50.0)
        for i in range(len(pts) - 1):
            self.assertNotEqual(pts[i], pts[i + 1], f'duplicate consecutive point at index {i}')


class TestTunnelShape(unittest.TestCase):
    def test_straight_round_tunnel_is_valid_and_reasonably_sized(self):
        poly = create_tunnel(width=100, style='round', segment_lengths=[500])
        self.assertTrue(poly.is_valid)
        # Flat-rectangle-equivalent area (width * length) plus two round end caps -- should sit
        # close to, but a bit more than, the flat-rectangle area (50000).
        self.assertGreater(poly.area, 50000)
        self.assertLess(poly.area, 60000)

    def test_rectangular_style_has_flat_ends_round_style_does_not(self):
        rect = create_tunnel(width=100, style='rectangular', segment_lengths=[500])
        round_ = create_tunnel(width=100, style='round', segment_lengths=[500])
        # A flat-capped straight tunnel is EXACTLY width*length; a round-capped one is larger
        # (two half-circle end caps added on top).
        self.assertAlmostEqual(rect.area, 100 * 500, places=1)
        self.assertGreater(round_.area, rect.area)

    def test_sharp_vs_smooth_l_shape_both_valid(self):
        sharp = create_tunnel(width=100, segment_lengths=[300, 300], turn_angles=[90], corner_style='sharp')
        smooth = create_tunnel(width=100, segment_lengths=[300, 300], turn_angles=[90], corner_style='smooth', corner_radius=80)
        self.assertTrue(sharp.is_valid)
        self.assertTrue(smooth.is_valid)
        # A sharp mitred L-corner should have strictly more area than the same L rounded off by a
        # smooth fillet (the fillet cuts material off the inside AND outside of the corner).
        self.assertGreater(sharp.area, smooth.area)

    def test_zigzag_smooth_rectangular_stays_a_single_valid_polygon(self):
        # Regression coverage for the mitre-spike bug: a multi-turn smooth-cornered rectangular
        # tunnel used to grow a huge spike at each fillet (mitred joins misapplied to the fine
        # near-straight segments of a subdivided arc).
        poly = create_tunnel(width=80, style='rectangular', segment_lengths=[200, 200, 200, 200],
                              turn_angles=[60, -60, 60], corner_style='smooth', corner_radius=50)
        self.assertTrue(poly.is_valid)
        minx, miny, maxx, maxy = poly.bounds
        # A real spike bug previously sent a vertex to y ~ -120 on a path that never goes below
        # y=0 by more than the tunnel's own half-width -- bound the footprint to a sane envelope.
        self.assertGreater(miny, -80)

    def test_default_params_produce_a_valid_polygon(self):
        poly = create_tunnel()
        self.assertTrue(poly.is_valid)
        self.assertGreater(poly.area, 0)

    def test_empty_segment_lengths_falls_back_to_a_default_straight_run(self):
        poly = create_tunnel(segment_lengths=[])
        self.assertTrue(poly.is_valid)
        self.assertGreater(poly.area, 0)


if __name__ == '__main__':
    unittest.main()
