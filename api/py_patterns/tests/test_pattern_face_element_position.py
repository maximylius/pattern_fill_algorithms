"""A smart shape used directly as a pattern's face element is placed where the shape really is (its `center`), not at the generator's origin.

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_pattern_face_element_position.py -v
"""
import base64
import io
import os
import sys
import unittest

import numpy as np
from PIL import Image

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
_API_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
for _p in (_API_DIR, _REPO_ROOT):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from api.api import app  # noqa: E402


def _union_centre(data):
    xs, ys = [], []
    for layer in data['geoms_by_layer'].values():
        for cell in layer['cells']:
            for poly in cell['polygons']:
                for ring in poly:
                    for x, y in ring:
                        xs.append(x); ys.append(y)
    return (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2


def _pattern(center, anchor=(0, 0)):
    lat_args = {'nrows': 3, 'ncols': 3, 'scale': 100, 'anchor_x': anchor[0], 'anchor_y': anchor[1]}
    entry = {'id': 'rays', 'label': 'rays', 'shapeClass': 'smart-shape',
             'origin': {'type': 'smart', 'shapeName': 'Circle Rays', 'args': {'n': 4, 'radius': 20.0}}}
    if center is not None:
        entry['center'] = list(center)
    body = {'lattice': {'name': 'Quadrilateral Lattice', 'args': lat_args, 'row_index': 1, 'col_index': 1, 'el_index': 0},
            'face_element_repetition': ['rays'], 'proj_meth': 'auto', 'seed': 1, 'repetition_group': 'p1', 'custom_transforms': {},
            'shapes': {'rays': entry}, 'output_layer_assignment': {}}
    return app.test_client().post('/api/create-pattern', json=body).get_json()


class TestFaceElementPosition(unittest.TestCase):
    def test_a_smart_face_element_keeps_the_position_it_has_in_its_cell(self):
        without = _union_centre(_pattern(None))
        moved = _union_centre(_pattern((20, 10)))
        self.assertAlmostEqual(without[0], 0.0, delta=1.0)
        self.assertAlmostEqual(moved[0] - without[0], 20.0, delta=1.0)
        self.assertAlmostEqual(moved[1] - without[1], 10.0, delta=1.0)


def _reactive_pattern(row_index, col_index, offset=(20, 10)):
    """A circle-rays face element whose `n` is bound to image brightness (so it is built per cell), moved by `offset` from the lattice's reference cell."""
    pix = np.zeros((60, 60, 3), np.uint8)
    for x in range(60):
        pix[:, x] = int(255 * x / 59)
    buf = io.BytesIO(); Image.fromarray(pix).save(buf, 'PNG')
    layers = {'L1': {'anchor': [-300, -300], 'resolution': [10.0, 10.0], 'dataUrl': 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()}}
    channel = {'id': 'ch1', 'name': 'b', 'kind': 'reactive', 'source': {'rel': 'pixel', 'subtype': 'unit', 'geo_ref': 'cell', 'layer_id': 'L1', 'color': None,
                                                                    'progress': 1.0, 'default': 0.5, 'res_order': 1.0, 'anchor': [0, 0], 'kwargs': {}}}
    binding = {'__channelBinding__': True, 'channelId': 'ch1', 'start_val': 4, 'factor': 0, 'easing_fun': 'none', 'easing_kwargs': {'lowerbound': 0, 'upperbound': 1},
               'default': 0.5, 'res_order': 1}
    recipe = {'name': 'Quadrilateral Lattice', 'args': {'nrows': 3, 'ncols': 3, 'scale': 100, 'anchor_x': 0, 'anchor_y': 0}, 'row_index': row_index, 'col_index': col_index, 'el_index': 0}
    client = app.test_client()
    lat = client.post('/api/load-interface/lattice-elements/generate', json=recipe).get_json()
    ref = lat['polygons'][lat['centered_index']][0][:-1]
    centre = (sum(p[0] for p in ref) / len(ref) + offset[0], sum(p[1] for p in ref) / len(ref) + offset[1])
    entry = {'id': 'r', 'label': 'r', 'shapeClass': 'smart-shape', 'center': list(centre),
             'origin': {'type': 'smart', 'shapeName': 'Circle Rays', 'args': {'n': binding, 'radius': 15.0}}}
    body = {'lattice': recipe, 'face_element_repetition': ['r'], 'proj_meth': 'auto', 'seed': 1, 'repetition_group': 'p1', 'custom_transforms': {},
            'shapes': {'r': entry}, 'output_layer_assignment': {}, 'channels': {'ch1': channel}, 'input_layers': layers}
    data = client.post('/api/create-pattern', json=body).get_json()
    cell_centres = [(sum(p[0] for p in poly[0][:-1]) / (len(poly[0]) - 1), sum(p[1] for p in poly[0][:-1]) / (len(poly[0]) - 1)) for poly in lat['polygons']]
    out = []
    for layer in data['geoms_by_layer'].values():
        for k, cell in enumerate(layer['cells']):
            pts = [p for poly in cell['polygons'] for ring in poly for p in ring]
            xs, ys = [p[0] for p in pts], [p[1] for p in pts]
            out.append(((min(xs) + max(xs)) / 2 - cell_centres[k][0], (min(ys) + max(ys)) / 2 - cell_centres[k][1]))
    return out


class TestReactiveFaceElementHome(unittest.TestCase):
    def test_a_reactive_face_element_is_placed_relative_to_the_reference_cell_not_the_first_cell(self):
        for row_index, col_index in ((1, 1), (2, 0), (0, 2)):
            offsets = _reactive_pattern(row_index, col_index)
            self.assertEqual(len(offsets), 9)
            for dx, dy in offsets:
                self.assertAlmostEqual(dx, 20.0, delta=1.0, msg=(row_index, col_index))
                self.assertAlmostEqual(dy, 10.0, delta=1.0, msg=(row_index, col_index))


def _offsets_with_affine(anchor, affine, extra_lattice_args=None):
    la = {'nrows': 3, 'ncols': 3, 'scale': 100, 'anchor_x': anchor[0], 'anchor_y': anchor[1], **(extra_lattice_args or {})}
    recipe = {'name': 'Quadrilateral Lattice', 'args': la, 'row_index': 1, 'col_index': 1, 'el_index': 0}
    entry = {'id': 'r', 'label': 'r', 'shapeClass': 'smart-shape', 'center': [20, 10],
             'origin': {'type': 'smart', 'shapeName': 'Circle Rays', 'args': {'n': 4, 'radius': 15.0}}}
    body = {'lattice': recipe, 'face_element_repetition': ['r'], 'proj_meth': 'auto', 'seed': 1, 'repetition_group': 'p1', 'custom_transforms': {},
            'shapes': {'r': entry}, 'output_layer_assignment': {}, **({'face_element_affine': affine} if affine else {})}
    client = app.test_client()
    data = client.post('/api/create-pattern', json=body).get_json()
    lat = client.post('/api/load-interface/lattice-elements/generate', json=recipe).get_json()
    cell_centres = [(sum(p[0] for p in poly[0][:-1]) / (len(poly[0]) - 1), sum(p[1] for p in poly[0][:-1]) / (len(poly[0]) - 1)) for poly in lat['polygons']]
    out = set()
    for layer in data['geoms_by_layer'].values():
        for k, cell in enumerate(layer['cells']):
            pts = [p for poly in cell['polygons'] for ring in poly for p in ring]
            xs, ys = [p[0] for p in pts], [p[1] for p in pts]
            out.add((round((min(xs) + max(xs)) / 2 - cell_centres[k][0]), round((min(ys) + max(ys)) / 2 - cell_centres[k][1])))
    return out


class TestFaceElementAffine(unittest.TestCase):
    def test_a_moved_lattice_takes_its_face_elements_along(self):
        # without the affine the content of a lattice moved to (500, 300) lies far from its cells; with it the offset inside the cell is what it was
        self.assertNotEqual(_offsets_with_affine((500, 300), None), {(20, 10)})
        self.assertEqual(_offsets_with_affine((500, 300), {'from': [0, 0], 'to': [500, 300], 'sx': 1, 'sy': 1}), {(20, 10)})

    def test_a_scaled_lattice_scales_its_face_elements_with_it(self):
        self.assertEqual(_offsets_with_affine((0, 0), {'from': [0, 0], 'to': [0, 0], 'sx': 2, 'sy': 1}, {'scale_x': 2.0}), {(40, 10)})


if __name__ == '__main__':
    unittest.main()
