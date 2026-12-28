"""Tests for the Voronoi lattice and the Vein Network (lattices/voronoi_lattice.py) and the image plumbing it shares with the pattern's reactive inputs:
  - the generator: cells tile the area, every cell has a (row, column), a seed makes it reproducible, an image layer makes cells smaller where it is dark,
    a missing layer falls back to the plain density and reports a warning;
  - `pixel_transformer.pixel_channel`: the brightness / colour distance reading both the lattice and `_resolve_pixel_input` use;
  - the generate route: `input_layers` reach the lattice, and a request without them does not keep the layers of an earlier one.

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_voronoi_lattice.py -v
"""
import base64
import io
import os
import sys
import unittest

import numpy as np
from shapely.geometry import Polygon

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
_API_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
for _p in (_API_DIR, _REPO_ROOT):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from py_patterns.lattices import voronoi_lattice as vor
from py_patterns.pixel_transformer import (pixel_channel, sample_image_channel, hex_to_rgb255, image_prominence_map, fit_polygon_colors_to_image,
                                           fit_polygon_colors_to_palette)
from py_patterns.smart_shapes import vein_network as vein
from py_patterns.smart_shapes import voronoi_pattern as vpat


class _Layer:
    def __init__(self, pixels, anchor=(0.0, 0.0), resolution=(1.0, 1.0)):
        self.pixels = pixels
        self.anchor = anchor
        self.resolution = resolution


def _disc_pixels(size=100, radius=30):
    yy, xx = np.mgrid[0:size, 0:size]
    pix = np.ones((size, size, 3))
    pix[(xx - size / 2) ** 2 + (yy - size / 2) ** 2 < radius ** 2] = 0.0
    return pix


def _cells(result):
    """Every polygon of whatever shape the generator returns (nested lists, arrays, multipolygon)."""
    out = []

    def walk(x):
        if isinstance(x, Polygon):
            out.append(x)
        elif hasattr(x, 'geoms'):
            for g in x.geoms:
                walk(g)
        elif isinstance(x, (list, tuple)):
            for g in x:
                walk(g)
    walk(result)
    return out


class TestPixelChannel(unittest.TestCase):
    def test_brightness_is_bt601_luminance(self):
        pix = np.zeros((2, 2, 3)); pix[0, 0] = [1, 0, 0]; pix[1, 1] = 1.0
        ch = pixel_channel(pix, 'unit')
        self.assertAlmostEqual(ch[0, 0], 0.299)
        self.assertAlmostEqual(ch[1, 1], 1.0)
        self.assertAlmostEqual(ch[0, 1], 0.0)

    def test_colour_distance_zero_for_same_colour_one_for_black_vs_white(self):
        pix = np.zeros((1, 2, 3)); pix[0, 1] = 1.0
        ch = pixel_channel(pix, 'rgb', [255, 255, 255])
        self.assertAlmostEqual(ch[0, 1], 0.0, places=6)
        self.assertAlmostEqual(ch[0, 0], 1.0, places=3)

    def test_exponent_dampens(self):
        pix = np.full((1, 1, 3), 0.5)
        plain = pixel_channel(pix, 'rgb', [255, 255, 255])[0, 0]
        self.assertLess(pixel_channel(pix, 'rgb', [255, 255, 255], exponent=2.0)[0, 0], plain)


class TestVoronoiGenerator(unittest.TestCase):
    def setUp(self):
        self._resolver, self._warn = vor.IMAGE_RESOLVER, vor.WARN
        self.warnings = []
        vor.WARN = lambda code, message, **extra: self.warnings.append(code)

    def tearDown(self):
        vor.IMAGE_RESOLVER, vor.WARN = self._resolver, self._warn

    def _make(self, **kw):
        return vor.create_voronoi_lattice(ncols=8, nrows=8, **kw)

    def test_cells_are_valid_polygons_with_the_requested_count(self):
        cells = _cells(self._make(seed=3))
        self.assertEqual(len(cells), 64)
        self.assertTrue(all(c.is_valid and c.area > 0 for c in cells))

    def test_seed_reproduces(self):
        a = [c.wkt for c in _cells(self._make(seed=5))]
        b = [c.wkt for c in _cells(self._make(seed=5))]
        self.assertEqual(a, b)

    def test_image_makes_dark_areas_finer(self):
        vor.IMAGE_RESOLVER = lambda i: _Layer(_disc_pixels())
        with_img = _cells(self._make(seed=1, image_layer='L', image_density=0.9, edge_alignment=0))
        vor.IMAGE_RESOLVER = lambda i: None
        plain = _cells(self._make(seed=1))
        self.assertLess(min(c.area for c in with_img), 0.6 * min(c.area for c in plain))

    def test_missing_layer_warns_and_falls_back(self):
        vor.IMAGE_RESOLVER = lambda i: None
        cells = _cells(self._make(seed=1, image_layer='gone'))
        self.assertEqual(len(cells), 64)
        self.assertEqual(self.warnings, ['missing_image_layer'])


class TestSharedImageReading(unittest.TestCase):
    def test_hex_to_rgb255(self):
        self.assertEqual(hex_to_rgb255('#ff8000'), [255, 128, 0])
        self.assertEqual(hex_to_rgb255('nonsense'), [0, 0, 0])

    def test_sample_covers_the_domain_and_fit_pads_with_the_average(self):
        pix = np.ones((10, 20, 3)); pix[:, :10] = 0.0  # left half black, a wide image
        cover = sample_image_channel(_Layer(pix), 40, 20, 100, 100, 'cover')
        self.assertEqual(cover.shape, (20, 40))
        self.assertAlmostEqual(cover[10, 2], 0.0); self.assertAlmostEqual(cover[10, 37], 1.0)
        fit = sample_image_channel(_Layer(pix), 40, 20, 100, 100, 'fit')
        self.assertAlmostEqual(fit[0, 20], 0.5)  # above the image: its average
        self.assertIsNone(sample_image_channel(_Layer(None), 4, 4, 1, 1))


class TestPaletteAndColourFit(unittest.TestCase):
    def _red_left_blue_right(self, size=40):
        pix = np.zeros((size, size, 3)); pix[:, :size // 2] = [1, 0, 0]; pix[:, size // 2:] = [0, 0, 1]
        return pix

    def test_palette_fit_is_prominent_near_a_palette_colour_not_near_the_background(self):
        pix = np.ones((20, 20, 3)); pix[:, :10] = [1, 0, 0]  # red on a white background
        layer = _Layer(pix)
        prom, lum = image_prominence_map(layer, lambda i: None, 20, 20, 100, 100, 'stretch', 'palette_fit', palette=['#ff0000'], background='#ffffff')
        self.assertGreater(prom[:, :10].mean(), 0.95)
        self.assertLess(prom[:, 10:].mean(), 0.05)
        inv, _ = image_prominence_map(layer, lambda i: None, 20, 20, 100, 100, 'stretch', 'palette_fit', palette=['#ff0000'], background='#ffffff', invert=True)
        self.assertLess(inv[:, :10].mean(), 0.05)

    def test_a_colour_image_as_background_is_compared_where_it_lies(self):
        ref = _Layer(self._red_left_blue_right())
        bg_image = _Layer(self._red_left_blue_right())  # the same picture as background: nothing differs from it -> nothing is prominent
        prom, _ = image_prominence_map(ref, lambda i: bg_image, 20, 20, 100, 100, 'stretch', 'palette_fit', palette=['#00ff00'], background={'image_layer': 'bg'})
        self.assertLess(prom.mean(), 0.05)

    def test_fit_polygons_to_the_palette(self):
        from shapely.geometry import box
        pix = self._red_left_blue_right()
        left, right = box(2, 2, 18, 38), box(22, 2, 38, 38)
        ref = {'pixels': pix, 'anchor': (0, 0), 'resolution': (1, 1)}
        mean = fit_polygon_colors_to_image([left, right], pix, (0, 0), (1, 1))
        self.assertEqual(mean, ['#ff0000', '#0000ff'])
        fixed = fit_polygon_colors_to_palette([left, right], ref, [{'color': '#ee1111'}, {'color': '#2222dd'}])
        self.assertEqual(fixed, ['#ee1111', '#2222dd'])
        # colour IMAGE entries: each polygon gets the colour its entry has there (green on the left, yellow on the right), and the entry that fits the picture wins
        tex = np.zeros((40, 40, 3)); tex[:, :20] = [0, 1, 0]; tex[:, 20:] = [1, 1, 0]
        picked = fit_polygon_colors_to_palette([left, right], ref, [{'pixels': tex, 'anchor': (0, 0), 'resolution': (1, 1)}, {'color': '#0000ff'}])
        self.assertEqual(picked, ['#00ff00', '#0000ff'])  # left: the red picture is nearer the green texture than blue; right: blue fits blue


class TestSeedIsStableUnderBoxChanges(unittest.TestCase):
    """The seed's pattern is tied to world position: a bigger / smaller / taller box shows more / less of the SAME pattern (same seed), another seed differs."""

    @staticmethod
    def _iou(a, b, region):
        a, b = a.intersection(region), b.intersection(region)
        return a.intersection(b).area / max(a.union(b).area, 1e-9)

    def test_voronoi_pattern(self):
        from shapely.geometry import box
        base = vpat.create_voronoi_pattern(seed=7, scale=1200).geom
        self.assertGreater(self._iou(base, vpat.create_voronoi_pattern(seed=7, scale=1600).geom, box(-300, -300, 300, 300)), 0.97)
        self.assertGreater(self._iou(base, vpat.create_voronoi_pattern(seed=7, scale=900).geom, box(-300, -250, 300, 250)), 0.97)
        self.assertGreater(self._iou(base, vpat.create_voronoi_pattern(seed=7, scale=1200, aspect_ratio=1.0).geom, box(-500, -300, 500, 300)), 0.97)
        self.assertLess(self._iou(base, vpat.create_voronoi_pattern(seed=8, scale=1200).geom, box(-300, -300, 300, 300)), 0.7)

    def test_vein_network(self):
        from shapely.geometry import box
        base = vein.create_vein_network(seed=7, scale=1200, invert=False).geom
        self.assertGreater(self._iou(base, vein.create_vein_network(seed=7, scale=1600, invert=False).geom, box(-500, -500, 500, 500)), 0.9)
        self.assertGreater(self._iou(base, vein.create_vein_network(seed=7, scale=900, invert=False).geom, box(-400, -400, 400, 400)), 0.9)
        self.assertLess(self._iou(base, vein.create_vein_network(seed=8, scale=1200, invert=False).geom, box(-500, -500, 500, 500)), 0.5)


class TestImageReadWhereTheShapeLies(unittest.TestCase):
    """With `place_*` the image is read at its real canvas position: moving the shape moves what it reads, resizing the box does not move the image."""

    def setUp(self):
        self._r, self._w = vein.IMAGE_RESOLVER, vein.WARN
        vein.WARN = lambda *a, **k: None
        # a 200x200 px image lying on the canvas from (1000, 0), 4 canvas units per pixel (800 x 800), dark disc of radius 150 px in the middle
        yy, xx = np.mgrid[0:200, 0:200]
        pix = np.ones((200, 200, 3)); pix[(xx - 100) ** 2 + (yy - 100) ** 2 < 40 ** 2] = 0.0
        self.layer = _Layer(pix, anchor=(1000.0, 0.0), resolution=(4.0, 4.0))  # the disc: centre (1400, 400), radius 160
        vein.IMAGE_RESOLVER = lambda i: self.layer

    def tearDown(self):
        vein.IMAGE_RESOLVER, vein.WARN = self._r, self._w

    def _coverage(self, **kw):
        from shapely.geometry import box
        g = vein.create_vein_network(image_layer='L', seed=1, invert=False, scale=800, aspect_ratio=1.0, min_thickness=3, max_thickness=22, **kw).geom
        return g.intersection(box(-150, -150, 150, 150)).area / 90000.0  # the middle of the shape

    def test_moving_the_shape_over_the_dark_disc_changes_what_it_reads(self):
        on_disc = self._coverage(place_x=1400.0, place_y=400.0)    # the shape's origin on the disc's centre
        off_disc = self._coverage(place_x=-600.0, place_y=400.0)   # far to the left of the image
        self.assertGreater(on_disc, 2.0 * off_disc)

    def test_cropping_the_box_keeps_the_image_in_place(self):
        from shapely.geometry import box
        place = dict(place_x=1400.0, place_y=400.0)
        big = vein.create_vein_network(image_layer='L', seed=1, invert=False, scale=1000, min_thickness=3, max_thickness=22, **place).geom
        small = vein.create_vein_network(image_layer='L', seed=1, invert=False, scale=700, min_thickness=3, max_thickness=22, **place).geom
        r = box(-300, -300, 300, 300)
        a, b = big.intersection(r), small.intersection(r)
        self.assertGreater(a.intersection(b).area / a.union(b).area, 0.85)


class TestVeinNetwork(unittest.TestCase):
    def setUp(self):
        self._resolver, self._warn = vein.IMAGE_RESOLVER, vein.WARN
        self.warnings = []
        vein.WARN = lambda code, message, **extra: self.warnings.append(code)

    def tearDown(self):
        vein.IMAGE_RESOLVER, vein.WARN = self._resolver, self._warn

    def test_valid_centred_and_reproducible(self):
        a = vein.create_vein_network(seed=4)
        self.assertTrue(a.is_valid and not a.is_empty)
        minx, miny, maxx, maxy = a.bounds
        self.assertLess(abs((minx + maxx) / 2), 100)
        self.assertTrue(a.geom.equals(vein.create_vein_network(seed=4).geom))
        self.assertFalse(a.geom.equals(vein.create_vein_network(seed=5).geom))

    def test_the_net_is_one_connected_web(self):
        net = vein.create_vein_network(seed=2, min_thickness=6, max_thickness=6, invert=False).geom
        biggest = max(p.area for p in net.geoms)
        self.assertGreater(biggest, 0.9 * net.area)  # one connected web, not loose loops

    def test_image_thickens_veins_where_it_is_dark(self):
        from shapely.geometry import box
        vein.IMAGE_RESOLVER = lambda i: _Layer(_disc_pixels(200, 60))
        g = vein.create_vein_network(image_layer='L', seed=1, min_thickness=3, max_thickness=22, invert=False).geom
        centre = g.intersection(box(-250, -250, 250, 250)).area / 250000.0
        edge = g.intersection(box(-600, -600, 600, -450)).area / (1200.0 * 150.0)
        self.assertGreater(centre, 2.5 * edge)
        self.assertEqual(self.warnings, [])

    def test_invert_is_the_complement_and_is_the_default(self):
        veins = vein.create_vein_network(seed=2, invert=False)
        cells = vein.create_vein_network(seed=2)
        self.assertAlmostEqual(veins.area + cells.area, 1200 * 1200, delta=1200 * 1200 * 1e-6)  # cells + veins fill the frame
        self.assertAlmostEqual(veins.geom.intersection(cells.geom).area, 0.0, delta=1.0)
        self.assertEqual(cells.group_by, ['cell'])

    def test_missing_layer_warns_and_still_builds(self):
        vein.IMAGE_RESOLVER = lambda i: None
        self.assertFalse(vein.create_vein_network(image_layer='gone', seed=1).is_empty)
        self.assertEqual(self.warnings, ['missing_image_layer'])


class TestVoronoiPattern(unittest.TestCase):
    def setUp(self):
        self._resolver, self._warn = vor.IMAGE_RESOLVER, vor.WARN
        vor.WARN = lambda code, message, **extra: None

    def tearDown(self):
        vor.IMAGE_RESOLVER, vor.WARN = self._resolver, self._warn

    def test_cells_are_separated_by_the_gap_and_invert_gives_the_gaps(self):
        cells = vpat.create_voronoi_pattern(seed=3, gap=12.0)
        parts = list(cells.geoms)
        self.assertGreater(len(parts), 100)
        self.assertTrue(all(p.is_valid for p in parts))
        # neighbouring cells never touch: the gap is at least (about) its width
        from shapely.strtree import STRtree
        tree = STRtree(parts)
        closest = min(parts[i].distance(parts[j]) for i in range(0, len(parts), 7) for j in tree.query(parts[i].buffer(20)) if j != i)
        self.assertGreater(closest, 10.0)
        web = vpat.create_voronoi_pattern(seed=3, gap=12.0, invert=True)
        self.assertEqual(len(web.geoms), 1)  # one connected web
        self.assertEqual(len(web.geoms[0].interiors), len(parts))  # every cell is a hole of it
        self.assertEqual((cells.group_by, len(cells.group_keys)), (['cell'], len(parts)))  # one colour group per cell

    def test_size_variation_makes_cells_uneven(self):
        areas = lambda g: np.array([p.area for p in g.geoms])
        even = areas(vpat.create_voronoi_pattern(seed=1, size_variation=0.0))
        uneven = areas(vpat.create_voronoi_pattern(seed=1, size_variation=1.0))
        self.assertGreater(uneven.std() / uneven.mean(), 1.3 * even.std() / even.mean())


class TestGenerateRoute(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from api.api import app
        cls.client = app.test_client()
        from PIL import Image
        buf = io.BytesIO()
        Image.fromarray((_disc_pixels() * 255).astype(np.uint8)).save(buf, 'PNG')
        cls.url = 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()

    def _generate(self, with_layers):
        body = {'name': 'Voronoi Lattice', 'row_index': 6, 'col_index': 6, 'el_index': 0,
                'args': {'image_layer': 'L1', 'image_density': 0.9, 'anchor_x': 0, 'anchor_y': 0}}
        if with_layers:
            body['input_layers'] = {'L1': {'anchor': [0, 0], 'resolution': [1, 1], 'dataUrl': self.url}}
        resp = self.client.post('/api/load-interface/lattice-elements/generate', json=body)
        self.assertEqual(resp.status_code, 200, resp.get_data(as_text=True))
        return resp.get_json()

    def test_layers_reach_the_lattice_and_do_not_leak_into_the_next_request(self):
        areas = lambda d: [Polygon(p[0]).area for p in d['polygons']]
        with_img = self._generate(True)
        self.assertEqual(with_img['warnings'], [])
        without = self._generate(False)
        self.assertEqual([w['code'] for w in without['warnings']], ['missing_image_layer'])
        self.assertLess(min(areas(with_img)), 0.6 * min(areas(without)))


class TestColourFitRoute(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from api.api import app
        from PIL import Image
        cls.client = app.test_client()
        pix = np.zeros((40, 40, 3), np.uint8); pix[:, :20] = [255, 0, 0]; pix[:, 20:] = [0, 0, 255]
        buf = io.BytesIO(); Image.fromarray(pix).save(buf, 'PNG')
        cls.url = 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()

    def _resolve(self, image_fit):
        body = {'group_color_rule': {'groupBy': ['cell'], 'defaultBinding': '#808080', 'imageFit': image_fit}, 'group_by': ['cell'], 'group_keys': [[0], [1]], 'channels': {},
                'group_geoms': [{'exterior': [[2, 2], [18, 2], [18, 38], [2, 38]], 'holes': []}, {'exterior': [[22, 2], [38, 2], [38, 38], [22, 38]], 'holes': []}],
                'input_layers': {'L1': {'anchor': [0, 0], 'resolution': [1, 1], 'dataUrl': self.url}}}
        resp = self.client.post('/api/resolve-group-color-rule', json=body)
        self.assertEqual(resp.status_code, 200, resp.get_data(as_text=True))
        return resp.get_json()

    def test_mean_colour_palette_and_missing_layer(self):
        self.assertEqual(self._resolve({'layerId': 'L1', 'palette': []})['resolvedColors'], {'[0]': '#ff0000', '[1]': '#0000ff'})
        self.assertEqual(self._resolve({'layerId': 'L1', 'palette': ['#101010', '#eeeeee', '#ff2020']})['resolvedColors']['[0]'], '#ff2020')
        gone = self._resolve({'layerId': 'nope', 'palette': []})
        self.assertEqual(gone['resolvedColors'], {'[0]': '#808080', '[1]': '#808080'})  # the rule's own colour stands
        self.assertEqual([w['code'] for w in gone['warnings']], ['missing_image_layer'])


class TestReactiveValuesRoute(unittest.TestCase):
    """/api/reactive-values: what an image-reading input will produce, for inspecting a field before building a pattern."""

    @classmethod
    def setUpClass(cls):
        from api.api import app
        from PIL import Image
        cls.client = app.test_client()
        pix = np.zeros((40, 40, 3), np.uint8)
        for x in range(40):
            pix[:, x] = int(255 * x / 39)  # black on the left to white on the right
        buf = io.BytesIO(); Image.fromarray(pix).save(buf, 'PNG')
        cls.url = 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()

    def _post(self, reactive, **extra):
        body = {'reactive': {'rel': 'pixel', 'subtype': 'unit', 'layer_id': 'L1', 'start_val': 0, 'factor': 1, 'easing_fun': 'none', **reactive},
                'input_layers': {'L1': {'anchor': [0, 0], 'resolution': [1, 1], 'dataUrl': self.url}}, **extra}
        resp = self.client.post('/api/reactive-values', json=body)
        self.assertEqual(resp.status_code, 200, resp.get_data(as_text=True))
        return resp.get_json()

    def test_unmapped_values_are_0_to_1_and_a_whole_number_field_needs_start_and_factor(self):
        raw = self._post({}, param_type='int')
        self.assertEqual(raw['distinct'], 2)  # an `n` between 0 and 1: only 0 and 1 -- the "same number everywhere" trap
        mapped = self._post({'start_val': 3, 'factor': 20}, param_type='int')
        self.assertGreater(mapped['distinct'], 10)
        self.assertGreaterEqual(mapped['min'], 3)
        self.assertLessEqual(mapped['max'], 23)

    def test_no_layer_and_other_relations_say_why(self):
        self.assertIn('unavailable', self._post({'layer_id': None}))
        self.assertIn('unavailable', self._post({'rel': 'index'}))


class TestRandomValuesRoute(unittest.TestCase):
    def test_a_distribution_is_sampled(self):
        from api.api import app
        client = app.test_client()
        resp = client.post('/api/random-values', json={'distribution': {'__type__': 'RandomizerIntStep', 'low': 10, 'high': 36, 'step': 2}, 'n': 500})
        self.assertEqual(resp.status_code, 200, resp.get_data(as_text=True))
        d = resp.get_json()
        self.assertGreaterEqual(d['min'], 10); self.assertLessEqual(d['max'], 36)
        self.assertGreater(d['distinct'], 5)
        self.assertEqual(sum(b['count'] for b in d['bins']), d['samples'])


if __name__ == '__main__':
    unittest.main()
