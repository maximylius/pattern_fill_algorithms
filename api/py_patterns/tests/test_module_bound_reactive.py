"""A reactive smart shape bound to a cell in a module chain must read its own value in every cell of the pattern (not the fallback / the first cell's).

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_module_bound_reactive.py -v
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


def _gradient_layer():
    pix = np.zeros((60, 60, 3), np.uint8)
    for x in range(60):
        pix[:, x] = int(255 * x / 59)  # black left -> white right
    buf = io.BytesIO()
    Image.fromarray(pix).save(buf, 'PNG')
    return {'anchor': [-150, -150], 'resolution': [5.0, 5.0], 'dataUrl': 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()}


def _vertex_count(cell):
    return sum(len(ring) for poly in cell['polygons'] for ring in poly)


class TestModuleBoundReactive(unittest.TestCase):
    def test_each_cell_reads_its_own_brightness(self):
        client = app.test_client()
        lat_args = {'nrows': 3, 'ncols': 3, 'scale': 100, 'anchor_x': 0, 'anchor_y': 0}
        lattice = {'name': 'Quadrilateral Lattice', 'args': lat_args, 'row_index': 1, 'col_index': 1, 'el_index': 0}
        lat = client.post('/api/load-interface/lattice-elements/generate', json=lattice).get_json()
        centre = lat['polygons'][lat['centered_index']]
        channel = {'id': 'ch1', 'name': 'brightness', 'kind': 'reactive',
                   'source': {'rel': 'pixel', 'subtype': 'unit', 'geo_ref': 'cell', 'layer_id': 'L1', 'color': None, 'progress': 1.0,
                              'default': 0.5, 'res_order': 1.0, 'anchor': [0, 0], 'kwargs': {}}}
        binding = {'__channelBinding__': True, 'channelId': 'ch1', 'start_val': 3, 'factor': 12, 'easing_fun': 'none',
                   'easing_kwargs': {'lowerbound': 0, 'upperbound': 1}, 'default': 0.5, 'res_order': 1}
        shapes = {
            'cell': {'id': 'cell', 'label': 'cell', 'shapeClass': 'dumb-shape', 'geom': [centre]},
            'rays': {'id': 'rays', 'label': 'rays', 'shapeClass': 'smart-shape', 'center': [0, 0],
                     'origin': {'type': 'smart', 'shapeName': 'Circle Rays', 'args': {'n': binding, 'radius': 40.0}}},
            'mod': {'id': 'mod', 'label': 'mod', 'shapeClass': 'smart-shape',
                    'origin': {'type': 'module', 'chainNode': {'id': 'n0', 'shapes': ['rays'], 'ops': [
                        {'id': 'o1', 'operation': 'bind_to_cell', 'params': {}, 'paramModes': {},
                         'secondaryInput': {'id': 's', 'shapes': ['cell'], 'ops': []}}]}}},
        }
        body = {'lattice': lattice, 'face_element_repetition': ['mod'], 'proj_meth': 'auto', 'seed': 1, 'repetition_group': 'p1',
                'custom_transforms': {}, 'shapes': shapes, 'channels': {'ch1': channel}, 'input_layers': {'L1': _gradient_layer()},
                'output_layer_assignment': {}}
        data = client.post('/api/create-pattern', json=body).get_json()
        counts = []
        for layer in data['geoms_by_layer'].values():
            counts = [_vertex_count(c) for c in layer['cells']]
        self.assertEqual(len(counts), 9)
        columns = [counts[0::3], counts[1::3], counts[2::3]]  # rows share a brightness, columns do not
        self.assertEqual([len(set(c)) for c in columns], [1, 1, 1])
        self.assertLess(columns[0][0], columns[1][0])
        self.assertLess(columns[1][0], columns[2][0])


if __name__ == '__main__':
    unittest.main()
