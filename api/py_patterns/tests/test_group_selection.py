"""Tests for Phase 4 (per-polygon color/optimization architecture, frontend-facing glue):
`resolve_group_selection` in models/shape_operations.py -- mapping a semantic group selection
(wire format: {"groupBy": [...], "keys": [[...], ...]}) against a shape's `group_keys` to a flat,
ascending list of positions for `ext_select_group`'s `indices`.

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_group_selection.py -v
or directly:
    api/patterns/Scripts/python.exe api/py_patterns/tests/test_group_selection.py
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

from api.py_patterns.models.shape_operations import resolve_group_selection


class TestResolveGroupSelection(unittest.TestCase):
    def setUp(self):
        # 2 rings x 3 elements, flattened ring-major: (ring, element)
        self.group_by = ['ring', 'element']
        self.group_keys = [
            (0, 0), (0, 1), (0, 2),
            (1, 0), (1, 1), (1, 2),
        ]

    def test_single_axis_selection(self):
        # "select by one axis value" -- Explode use case: every element of ring 1.
        selection = {"groupBy": ["ring"], "keys": [[1]]}
        result = resolve_group_selection(self.group_keys, self.group_by, selection)
        self.assertEqual(result, [3, 4, 5])

    def test_single_axis_multiple_keys(self):
        selection = {"groupBy": ["element"], "keys": [[0], [2]]}
        result = resolve_group_selection(self.group_keys, self.group_by, selection)
        self.assertEqual(result, [0, 2, 3, 5])

    def test_compound_axis_selection(self):
        selection = {"groupBy": ["ring", "element"], "keys": [[0, 1], [1, 2]]}
        result = resolve_group_selection(self.group_keys, self.group_by, selection)
        self.assertEqual(result, [1, 5])

    def test_compound_axis_default_groupby_full(self):
        # Omitting groupBy means "match the full compound key" (defaults to full group_by).
        selection = {"keys": [[0, 2], [1, 0]]}
        result = resolve_group_selection(self.group_keys, self.group_by, selection)
        self.assertEqual(result, [2, 3])

    def test_no_match_returns_empty(self):
        selection = {"groupBy": ["ring"], "keys": [[9]]}
        result = resolve_group_selection(self.group_keys, self.group_by, selection)
        self.assertEqual(result, [])

    def test_empty_keys_returns_empty(self):
        selection = {"groupBy": ["ring"], "keys": []}
        result = resolve_group_selection(self.group_keys, self.group_by, selection)
        self.assertEqual(result, [])

    def test_cuts_duplicate_key_returns_all_positions(self):
        # A linear cut splitting one structural part duplicates that part's semantic key across
        # the resulting pieces (see apply_linear_cuts in smart_shape_helpers.py) -- selecting that
        # key must return every flat position it now occupies, not just the first.
        group_keys = [
            (0, 0), (0, 0), (0, 0),  # ring 0 / element 0 got cut into 3 pieces
            (0, 1),
            (1, 0),
        ]
        selection = {"groupBy": ["ring", "element"], "keys": [[0, 0]]}
        result = resolve_group_selection(group_keys, self.group_by, selection)
        self.assertEqual(result, [0, 1, 2])

    def test_result_order_is_ascending_regardless_of_key_order(self):
        selection = {"groupBy": ["ring"], "keys": [[1], [0]]}
        result = resolve_group_selection(self.group_keys, self.group_by, selection)
        self.assertEqual(result, sorted(result))
        self.assertEqual(result, [0, 1, 2, 3, 4, 5])


if __name__ == '__main__':
    unittest.main()
