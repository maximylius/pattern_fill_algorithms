"""Tests for `PatternModule._resolve_pixel_input` (models/pattern_module.py) -- resolving a
"pixel" ReactiveInput's two subtypes against a real image layer:
  - "unit" ("Brightness" in the UI) -- ITU BT.601 perceptual luminance, no color input.
  - "rgb" ("Color Distance" in the UI) -- LAB-space distance from the sampled area's actual color
    to a target `color` (default white), normalized against the fixed black<->white LAB distance,
    with an optional `kwargs['exponent']` to dampen (>1) or sharpen (<1) the curve.

BUG FIX covered here: `layer.pixels` is a real (H, W, 3) RGB array, but `zonal_stats` only
accepts a single 2D channel -- calling it directly on the 3D array raised ValueError, silently
swallowed by `_resolve_pixel_input`'s own `except Exception: return react_input.default`, so
every real image sample previously just returned the flat default (0.5), never actual pixel data.
DESIGN FIX covered here: "rgb" used to have a `color`-set-means-bypass-the-image debug shortcut
that just returned the raw color itself (or its luminance) -- the original intent (confirmed by
the user) was always a real color-DISTANCE metric, not a bypass; that shortcut is now gone.

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_pixel_reactive_input.py -v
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

from api.py_patterns.models.pattern_module import PatternModule
from api.py_patterns.models.inputs import ReactiveInput, InputLayer


class TestResolvePixelInput(unittest.TestCase):
    def setUp(self):
        self.pm = PatternModule.__new__(PatternModule)
        # A real (H, W, 3) normalised-0-1 RGB layer, matching what api.py actually builds from a
        # decoded image (PIL .convert('RGB') then / 255.0) -- not a pre-reduced 2D array.
        pixels = np.zeros((10, 10, 3), dtype=np.float32)
        pixels[..., 0] = 1.0  # pure red
        self.pm.input_layers = {'main_image': InputLayer(id='main_image', name='main_image', pixels=pixels)}
        self.geom = box(1, 1, 5, 5)

    def test_brightness_subtype_returns_real_luminance_not_default(self):
        ri = ReactiveInput(rel='pixel', subtype='unit', layer_id='main_image', default=0.5)
        result = self.pm._resolve_pixel_input(ri, self.geom)
        # ITU BT.601 luminance of pure red (1,0,0) = 0.299 -- NOT the 0.5 default this silently
        # fell back to before the fix.
        self.assertAlmostEqual(result, 0.299, places=3)

    def test_color_distance_to_matching_color_is_zero(self):
        ri = ReactiveInput(rel='pixel', subtype='rgb', layer_id='main_image', color=[255, 0, 0])
        result = self.pm._resolve_pixel_input(ri, self.geom)
        self.assertAlmostEqual(result, 0.0, places=3)

    def test_color_distance_to_opposite_color_is_near_max(self):
        # Pure red vs. pure white is a large, though not the theoretical maximum (black<->white is
        # the fixed normalization scale, so red<->white lands close to but not exactly 1.0).
        ri = ReactiveInput(rel='pixel', subtype='rgb', layer_id='main_image', color=[255, 255, 255])
        result = self.pm._resolve_pixel_input(ri, self.geom)
        self.assertGreater(result, 0.5)
        self.assertLessEqual(result, 1.0)

    def test_color_distance_defaults_to_white_when_no_color_given(self):
        ri_explicit = ReactiveInput(rel='pixel', subtype='rgb', layer_id='main_image', color=[255, 255, 255])
        ri_default = ReactiveInput(rel='pixel', subtype='rgb', layer_id='main_image', color=None)
        self.assertAlmostEqual(
            self.pm._resolve_pixel_input(ri_default, self.geom),
            self.pm._resolve_pixel_input(ri_explicit, self.geom),
            places=6,
        )

    def test_exponent_above_one_dampens_a_mid_range_distance(self):
        pixels = np.full((10, 10, 3), 0.6, dtype=np.float32)
        self.pm.input_layers['gray'] = InputLayer(id='gray', name='gray', pixels=pixels)
        ri_linear = ReactiveInput(rel='pixel', subtype='rgb', layer_id='gray', color=[255, 255, 255], kwargs={'exponent': 1.0})
        ri_damped = ReactiveInput(rel='pixel', subtype='rgb', layer_id='gray', color=[255, 255, 255], kwargs={'exponent': 3.0})
        linear = self.pm._resolve_pixel_input(ri_linear, self.geom)
        damped = self.pm._resolve_pixel_input(ri_damped, self.geom)
        self.assertLess(damped, linear)

    def test_exponent_below_one_sharpens_a_mid_range_distance(self):
        pixels = np.full((10, 10, 3), 0.6, dtype=np.float32)
        self.pm.input_layers['gray'] = InputLayer(id='gray', name='gray', pixels=pixels)
        ri_linear = ReactiveInput(rel='pixel', subtype='rgb', layer_id='gray', color=[255, 255, 255], kwargs={'exponent': 1.0})
        ri_sharp = ReactiveInput(rel='pixel', subtype='rgb', layer_id='gray', color=[255, 255, 255], kwargs={'exponent': 0.5})
        linear = self.pm._resolve_pixel_input(ri_linear, self.geom)
        sharp = self.pm._resolve_pixel_input(ri_sharp, self.geom)
        self.assertGreater(sharp, linear)

    def test_missing_layer_falls_back_to_default(self):
        ri = ReactiveInput(rel='pixel', subtype='unit', layer_id='does-not-exist', default=0.42)
        result = self.pm._resolve_pixel_input(ri, self.geom)
        self.assertEqual(result, 0.42)

    def test_layer_with_no_pixels_falls_back_to_default(self):
        self.pm.input_layers['empty'] = InputLayer(id='empty', name='empty', pixels=None)
        ri = ReactiveInput(rel='pixel', subtype='unit', layer_id='empty', default=0.42)
        result = self.pm._resolve_pixel_input(ri, self.geom)
        self.assertEqual(result, 0.42)


if __name__ == '__main__':
    unittest.main()
