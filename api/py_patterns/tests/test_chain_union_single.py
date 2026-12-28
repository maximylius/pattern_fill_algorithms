"""A union in a module chain needs no second shape (unlike difference): alone it merges the shape's own overlapping / touching parts.

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_chain_union_single.py -v
"""
import os
import sys
import unittest

from shapely.geometry import box

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
_API_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
for _p in (_API_DIR, _REPO_ROOT):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from api.api import _chain_node_to_module_data, _shape_module_data_to_py  # noqa: E402


def _chain(operation, secondary_shapes):
    return {'id': 'n', 'shapes': ['A'], 'ops': [{'id': 'o', 'operation': operation, 'params': {}, 'paramModes': {},
                                                  'secondaryInput': {'id': 's', 'shapes': secondary_shapes, 'ops': []}}]}


class TestUnionOfOneShape(unittest.TestCase):
    def test_an_empty_union_becomes_the_unary_union_and_a_difference_stays_binary(self):
        union = _chain_node_to_module_data(_chain('union', []))
        self.assertEqual((union['operation'], union['args']), ('unary_union', []))
        both = _chain_node_to_module_data(_chain('union', ['B']))
        self.assertEqual(both['operation'], 'union')
        diff = _chain_node_to_module_data(_chain('difference', []))
        self.assertEqual(diff['operation'], 'difference')  # still needs its second shape

    def test_the_overlapping_parts_of_one_shape_are_merged(self):
        boxes = [box(0, 0, 10, 10), box(5, 0, 15, 10), box(30, 0, 40, 10)]
        parts = [[[list(c) for c in b.exterior.coords]] for b in boxes]  # a leaf shape as the wire gives it: [[exterior, holes...], ...]
        module = _shape_module_data_to_py(_chain_node_to_module_data(_chain('union', [])), {'A': parts}, {})
        merged = module.build()
        geoms = list(getattr(merged, 'geoms', [merged]))
        self.assertEqual(len(geoms), 2)  # the two overlapping squares became one; the far one stays
        self.assertAlmostEqual(merged.area, 15 * 10 + 10 * 10)


if __name__ == '__main__':
    unittest.main()
