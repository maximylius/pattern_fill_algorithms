"""Tests for the "Warp by Height Map" chain op (`ext_warp_height_map`, shape_operations.py) --
the chain-module wiring that lets an arbitrary shape (not just a tiled pattern sheet) be warped
in place via a Height Map layer, reusing `pattern_projection.py`'s exact per-point math.
Run: api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_warp_height_map_op.py -v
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

import shapely

from api.py_patterns.models.height_layer import (
    HeightLayer, DomeHeight, ConstantHeight, set_current_height_layer_registry,
)
from api.py_patterns.models.shape_operations import ext_warp_height_map


def big_square():
    return shapely.box(-1e6, -1e6, 1e6, 1e6)


class TestWarpHeightMapOp(unittest.TestCase):
    def tearDown(self):
        set_current_height_layer_registry({})

    def test_unset_height_map_id_leaves_shape_unchanged(self):
        # Dangling/unset id -> empty stack -> height 0 everywhere -> identity (documented
        # "degrade gracefully" behavior, same convention as a dangling reference-shape id).
        square = shapely.box(-10, -10, 10, 10)
        result = ext_warp_height_map(square, height_map_layer_id='does-not-exist')
        self.assertTrue(square.equals_exact(result, tolerance=1e-9))

    def test_warps_a_polygon_against_a_registered_dome(self):
        layer = HeightLayer('dome', big_square(), DomeHeight(center_x=0, center_y=0, radius=50, peak=80))
        set_current_height_layer_registry({'hm1': [layer]})
        square = shapely.box(-30, -30, 30, 30)
        result = ext_warp_height_map(square, height_map_layer_id='hm1', focal_distance=500.0)
        self.assertFalse(square.equals_exact(result, tolerance=1e-6))
        self.assertIsInstance(result, shapely.geometry.Polygon)
        # Corners are inside the dome's footprint -- every corner should have moved.
        orig_pts = list(square.exterior.coords)[:-1]
        new_pts = list(result.exterior.coords)[:-1]
        for (ox, oy), (nx, ny) in zip(orig_pts, new_pts):
            self.assertFalse(abs(ox - nx) < 1e-9 and abs(oy - ny) < 1e-9)

    def test_holes_are_preserved_and_warped_too(self):
        layer = HeightLayer('dome', big_square(), DomeHeight(center_x=0, center_y=0, radius=50, peak=80))
        set_current_height_layer_registry({'hm1': [layer]})
        ring_with_hole = shapely.Polygon(
            shell=[(-30, -30), (30, -30), (30, 30), (-30, 30)],
            holes=[[(-10, -10), (10, -10), (10, 10), (-10, 10)]],
        )
        result = ext_warp_height_map(ring_with_hole, height_map_layer_id='hm1', focal_distance=500.0)
        self.assertEqual(len(result.interiors), 1)
        # The hole's own points should have moved too (it's well within the dome's footprint).
        orig_hole_pts = list(ring_with_hole.interiors[0].coords)[:-1]
        new_hole_pts = list(result.interiors[0].coords)[:-1]
        for (ox, oy), (nx, ny) in zip(orig_hole_pts, new_hole_pts):
            self.assertFalse(abs(ox - nx) < 1e-9 and abs(oy - ny) < 1e-9)

    def test_max_segment_length_subdivides_edges(self):
        # Same "cell vertices aren't enough" fix as pattern_projection.py's own subdivision tests
        # -- confirms it's actually threaded through from the chain-op's own params.
        layer = HeightLayer('dome', big_square(), DomeHeight(center_x=0, center_y=0, radius=50, peak=80))
        set_current_height_layer_registry({'hm1': [layer]})
        square = shapely.box(-100, -100, 100, 100)
        result_raw = ext_warp_height_map(square, height_map_layer_id='hm1', focal_distance=500.0)
        result_fine = ext_warp_height_map(
            square, height_map_layer_id='hm1', focal_distance=500.0, max_segment_length=5.0,
        )
        self.assertGreater(len(list(result_fine.exterior.coords)), len(list(result_raw.exterior.coords)))

    def test_flat_camera_params_produce_a_different_result_than_default(self):
        # ChainModulesPanel.tsx's own UI sends flat camera_x/y/z + camera_dir_x/y/z scalars (not a
        # [x,y,z] list) since op.params kwargs pass straight through with no reshaping -- confirms
        # the op actually forwards them into the real oblique-camera math, not silently ignoring them.
        layer = HeightLayer('dome', big_square(), DomeHeight(center_x=0, center_y=0, radius=50, peak=80))
        set_current_height_layer_registry({'hm1': [layer]})
        square = shapely.box(-30, -30, 30, 30)
        default_result = ext_warp_height_map(square, height_map_layer_id='hm1', focal_distance=500.0)
        oblique_result = ext_warp_height_map(
            square, height_map_layer_id='hm1', focal_distance=500.0,
            camera_x=0.0, camera_y=0.0, camera_z=-500.0, camera_dir_x=0.3, camera_dir_y=0.0, camera_dir_z=1.0,
        )
        self.assertFalse(default_result.equals_exact(oblique_result, tolerance=1e-6))

    def test_all_zero_camera_position_derives_default_instead_of_using_world_origin(self):
        # Documented UI convention: all-zero camera_x/y/z means "not specified" (derive the
        # straight-down default from focal_distance), NOT a literal camera at world-origin height 0.
        layer = HeightLayer('ground', big_square(), ConstantHeight(50.0))
        set_current_height_layer_registry({'hm1': [layer]})
        square = shapely.box(-10, -10, 10, 10)
        explicit_default = ext_warp_height_map(square, height_map_layer_id='hm1', focal_distance=500.0)
        all_zero_camera = ext_warp_height_map(
            square, height_map_layer_id='hm1', focal_distance=500.0,
            camera_x=0.0, camera_y=0.0, camera_z=0.0,
        )
        self.assertTrue(explicit_default.equals_exact(all_zero_camera, tolerance=1e-9))

    def test_multipolygon_warps_each_part(self):
        layer = HeightLayer('dome', big_square(), DomeHeight(center_x=0, center_y=0, radius=50, peak=80))
        set_current_height_layer_registry({'hm1': [layer]})
        mp = shapely.MultiPolygon([
            shapely.box(-30, -30, -10, -10),
            shapely.box(10, 10, 30, 30),
        ])
        result = ext_warp_height_map(mp, height_map_layer_id='hm1', focal_distance=500.0)
        self.assertIsInstance(result, shapely.geometry.MultiPolygon)
        self.assertEqual(len(result.geoms), 2)


if __name__ == '__main__':
    unittest.main()
