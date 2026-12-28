"""Reactive 'index' inputs (row_index / col_index / cell_index / row_col_index, normalised to 0..1) in the way /api/create-pattern builds a pattern: the lattice is flattened into
ONE group of cells, so the pattern's own (row, col) bookkeeping says (0, 0) for every cell; the real positions come from the frontend's `cell_positions`
([row, col, sub] per cell). The row / column of a cell must come from those.

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_reactive_index_inputs.py -v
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

from api.py_patterns.models.pattern_module import PatternModule  # noqa: E402
from api.py_patterns.models.inputs import ReactiveInput  # noqa: E402


def _pattern(nrows=3, ncols=4, with_positions=True):
    cells = [box(c, r, c + 1, r + 1) for r in range(nrows) for c in range(ncols)]
    positions = [[r, c, 0] for r in range(nrows) for c in range(ncols)] if with_positions else None
    return PatternModule(lattice=[[cells]], face_elements={'A': box(0, 0, 1, 1)}, face_element_repetition=['A'], cell_positions=positions)


class TestIndexInputsOnAFlattenedLattice(unittest.TestCase):
    def _value(self, pm, subtype, n, anchor=(0, 0)):
        ri = ReactiveInput(rel='index', subtype=subtype, anchor=anchor)
        return pm._resolve_input_value(ri, pm._cells_flat[n], cell=pm._cells_flat[n], cell_index=n, context=None)

    def test_row_col_and_cell_index_are_0_to_1(self):
        pm = _pattern()  # 3 rows x 4 columns = 12 cells
        n = 6  # row 1, column 2
        self.assertAlmostEqual(self._value(pm, 'cell_index', n), 6 / 11)
        self.assertAlmostEqual(self._value(pm, 'row_index', n), 1 / 2)
        self.assertAlmostEqual(self._value(pm, 'col_index', n), 2 / 3)
        self.assertEqual(self._value(pm, 'row_col_index', n), (0.5, 2 / 3))

    def test_the_first_is_0_and_the_last_is_1(self):
        pm = _pattern()
        self.assertEqual((self._value(pm, 'row_index', 0), self._value(pm, 'row_index', 11)), (0.0, 1.0))
        self.assertEqual((self._value(pm, 'col_index', 0), self._value(pm, 'col_index', 11)), (0.0, 1.0))
        self.assertEqual((self._value(pm, 'cell_index', 0), self._value(pm, 'cell_index', 11)), (0.0, 1.0))

    def test_every_cell_gets_its_own_row_and_column(self):
        pm = _pattern()
        self.assertEqual({self._value(pm, 'row_index', n) for n in range(12)}, {0.0, 0.5, 1.0})
        self.assertEqual(len({self._value(pm, 'col_index', n) for n in range(12)}), 4)

    def test_a_single_row_or_column_is_0_not_a_division_by_zero(self):
        pm = _pattern(nrows=1, ncols=4)
        self.assertEqual({self._value(pm, 'row_index', n) for n in range(4)}, {0.0})

    def test_the_anchor_is_the_index_counted_as_zero(self):
        pm = _pattern()
        self.assertAlmostEqual(self._value(pm, 'row_index', 6, anchor=(1, 0)), 0.0)  # row 1 is row 0 now


if __name__ == '__main__':
    unittest.main()
