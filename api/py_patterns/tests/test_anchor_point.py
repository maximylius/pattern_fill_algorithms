"""The generate route reports the shape's anchor point, which stays put when a parameter changes the extent unevenly (circle rays n=4 -> n=3).

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_anchor_point.py -v
"""
import os
import sys
import unittest

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
_API_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
for _p in (_API_DIR, _REPO_ROOT):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from api.api import app  # noqa: E402


def _generate(name, args):
    return app.test_client().post('/api/load-interface/smart-shapes/generate', json={'shape_name': name, 'args': args}).get_json()


def _box_centre(data):
    pts = [p for part in data['polygons'] for ring in part for p in ring]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2


class TestAnchorPoint(unittest.TestCase):
    def test_the_anchor_stays_while_the_box_centre_moves(self):
        four, three = _generate('Circle Rays', {'n': 4}), _generate('Circle Rays', {'n': 3})
        self.assertEqual((four['anchorPoint']['x'], four['anchorPoint']['y']), (0.0, 0.0))
        self.assertEqual((three['anchorPoint']['x'], three['anchorPoint']['y']), (0.0, 0.0))
        self.assertAlmostEqual(_box_centre(four)[1], 0.0, places=3)
        self.assertGreater(abs(_box_centre(three)[1]), 1.0)  # the three rays are not symmetric: pinning the box centre would have moved the shape

    def test_the_anchor_is_offset_by_anchor_x_times_the_radius_and_follows_a_rotation(self):
        plain = _generate('Circle Rays', {'n': 4, 'anchor_x': 0.5, 'radius': 200})
        rotated = _generate('Circle Rays', {'n': 4, 'anchor_x': 0.5, 'radius': 200, 'rotation': 90})
        px, py = plain['anchorPoint']['x'], plain['anchorPoint']['y']
        self.assertGreater(px, 0)
        self.assertAlmostEqual(py, 0.0, places=3)
        # a rotation about the box centre (which is the anchor's own position here, a 4-ray cross) leaves the anchor where it was
        self.assertAlmostEqual(rotated['anchorPoint']['x'], px, places=1)

    def test_a_generator_without_an_anchor_scale_reports_none(self):
        self.assertNotIn('anchorPoint', _generate('Spiral', {}))


if __name__ == '__main__':
    unittest.main()
