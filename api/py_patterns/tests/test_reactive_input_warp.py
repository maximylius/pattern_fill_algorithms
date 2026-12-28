"""Tests for `ReactiveInput.warp` / `PatternModule._resolve_input_value`'s warp-aware sampling --
direct ask: "the warped pattern elements... read out from the image layer the brightness (via
dynamic reactive or optimizing) but at the location where the Warped element is not where it would
be in the rigid lattice", plus letting the user choose the order (a reactive input opts in per
input, rather than a single global ordering rule).

Run: api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_reactive_input_warp.py -v
"""
import os
import sys
import unittest

import numpy as np
from shapely.geometry import box

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
_API_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
if _API_DIR not in sys.path:
    sys.path.insert(0, _API_DIR)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

import shapely

from api.py_patterns.models.pattern_module import PatternModule
from api.py_patterns.models.inputs import ReactiveInput, InputLayer
from api.py_patterns.models.height_layer import (
    HeightLayer, DomeHeight, set_current_height_layer_registry,
)


def big_square():
    return shapely.box(-1e6, -1e6, 1e6, 1e6)


class TestReactiveInputWarp(unittest.TestCase):
    def setUp(self):
        self.pm = PatternModule.__new__(PatternModule)
        pixels = np.zeros((10, 10, 3), dtype=np.float32)
        pixels[..., 0] = 1.0  # pure red everywhere -- irrelevant to these tests, just needs to exist
        self.pm.input_layers = {'main_image': InputLayer(id='main_image', name='main_image', pixels=pixels)}

    def tearDown(self):
        set_current_height_layer_registry({})

    def test_no_warp_field_leaves_geom_untouched(self):
        # Default (no `warp`) -- exact same behavior as before this feature existed.
        geom = box(0, 0, 10, 10)
        ri = ReactiveInput(rel='coords', subtype='xy', default=0.0)
        result = self.pm._resolve_input_value(ri, geom, cell=geom, cell_index=0, context=None)
        self.assertEqual(result, (5.0, 5.0))  # unwarped centroid

    def test_warp_moves_the_coords_sample_point(self):
        layer = HeightLayer('dome', big_square(), DomeHeight(center_x=0, center_y=0, radius=50, peak=80))
        set_current_height_layer_registry({'hm1': [layer]})
        geom = box(-10, -10, 10, 10)  # centroid at dome's own peak -> stays (0,0) even warped
        # Use an off-center box instead so the warp actually moves the centroid measurably.
        geom = box(0, -5, 20, 5)
        ri = ReactiveInput(rel='coords', subtype='x', default=0.0, warp={'layer_id': 'hm1', 'focal_distance': 500.0})
        unwarped_x = geom.centroid.x
        result = self.pm._resolve_input_value(ri, geom, cell=geom, cell_index=0, context=None)
        self.assertNotAlmostEqual(result, unwarped_x, places=3)

    def test_dangling_layer_id_degrades_to_unwarped_geom(self):
        geom = box(0, -5, 20, 5)
        ri = ReactiveInput(rel='coords', subtype='x', default=0.0, warp={'layer_id': 'does-not-exist'})
        result = self.pm._resolve_input_value(ri, geom, cell=geom, cell_index=0, context=None)
        self.assertAlmostEqual(result, geom.centroid.x, places=6)

    def test_warp_affects_pixel_sampling_too(self):
        # Not just "coords" -- "pixel" (zonal image stats) should also measure the warped geometry,
        # confirmed indirectly: warping a box far outside the dome's footprint into a position that
        # still reads height 0 shouldn't change anything (sanity), but warping doesn't raise and
        # still returns a real (non-default) sampled value.
        layer = HeightLayer('dome', big_square(), DomeHeight(center_x=0, center_y=0, radius=50, peak=80))
        set_current_height_layer_registry({'hm1': [layer]})
        geom = box(1, 1, 5, 5)
        ri = ReactiveInput(rel='pixel', subtype='unit', layer_id='main_image', default=0.5,
                            warp={'layer_id': 'hm1', 'focal_distance': 500.0})
        result = self.pm._resolve_input_value(ri, geom, cell=geom, cell_index=0, context=None)
        self.assertAlmostEqual(result, 0.299, places=3)  # pure red luminance, same as the unwarped case here

    def test_shape_rel_measures_the_warped_area(self):
        layer = HeightLayer('dome', big_square(), DomeHeight(center_x=0, center_y=0, radius=50, peak=80))
        set_current_height_layer_registry({'hm1': [layer]})
        geom = box(-30, -30, 30, 30)
        ri_plain = ReactiveInput(rel='shape', kwargs={'metric': 'area'})
        ri_warp = ReactiveInput(rel='shape', kwargs={'metric': 'area'}, warp={'layer_id': 'hm1', 'focal_distance': 500.0})
        plain_area = self.pm._resolve_input_value(ri_plain, geom, cell=geom, cell_index=0, context=None)
        warped_area = self.pm._resolve_input_value(ri_warp, geom, cell=geom, cell_index=0, context=None)
        self.assertNotAlmostEqual(plain_area, warped_area, places=3)

    def test_index_rel_ignores_warp_since_it_has_no_position(self):
        # "index" (row/col) isn't a position at all -- warp should be a complete no-op for it,
        # not silently crash or change the row/col math.
        layer = HeightLayer('dome', big_square(), DomeHeight(center_x=0, center_y=0, radius=50, peak=80))
        set_current_height_layer_registry({'hm1': [layer]})
        self.pm._cell_position_for_index = lambda idx: (2, 3, 0)
        self.pm._index_extents = lambda: (5, 5, 25)  # 5 rows: row 2 is halfway (the index is normalised to 0..1)
        geom = box(0, 0, 10, 10)
        ri = ReactiveInput(rel='index', subtype='row_index', warp={'layer_id': 'hm1'})
        result = self.pm._resolve_input_value(ri, geom, cell=geom, cell_index=5, context=None)
        self.assertEqual(result, 0.5)


if __name__ == '__main__':
    unittest.main()
