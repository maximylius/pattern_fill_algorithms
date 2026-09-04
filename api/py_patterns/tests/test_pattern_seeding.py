"""Tests for the Phase 2 seeding fix in PatternModule/channels.py/inputs.py (see
react-with-flask/ROADMAP.md and CHANGELOG.md for the full writeup). Covers:

  1. Reproducibility: the same pattern-level seed + an unseeded random face element produces
     byte-identical (WKT-equal) geometry across two independent build() calls.
  2. Isolation: resolving an optimizing channel in between two builds of the SAME pattern/seed
     does not change the pattern's own (non-optimized) output -- this is the case that broke
     under the old global-np.random-stream mechanism (draws consumed by the optimizer's trials
     shifted every subsequent per-cell seed) and must hold now that seeds are pre-assigned via a
     pure random.Random(parent_seed) pass instead.
  3. Home-cell fix: a face element bound to a non-zero-index lattice cell (via bind_to_cell)
     reproduces its "natural"/standalone (unseeded) realization at THAT cell, not at flat index 0
     -- the literal bug described in the task (`n == 0` assumed the home cell was always index 0).
  4. _find_ref_cell's new tie-break cascade: containment -> nearest-centroid -> largest-overlap-
     area -> first-in-iteration-order, covering (at least) the overlap-area tier.

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_pattern_seeding.py -v
or directly:
    api/patterns/Scripts/python.exe api/py_patterns/tests/test_pattern_seeding.py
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

from shapely.geometry import Polygon

from api.py_patterns.models.pattern_module import PatternModule
from api.py_patterns.models.shape_module import ShapeModule
from api.py_patterns.models.smart_shape import SmartShape
from api.py_patterns.models.randomizer import RandomizerRandint
from api.py_patterns.models.channels import OptimizingChannel, resolve_optimizing_channel


def _square(x, y, s=100.0):
    return Polygon([(x, y), (x + s, y), (x + s, y + s), (x, y + s)])


def _make_lattice(n_cells=3, s=100.0):
    """A trivial lattice of `n_cells` side-by-side square cells, one row/col-group/cell each --
    flat index n corresponds to the n-th cell left to right."""
    cells = [_square(i * s, 0.0, s) for i in range(n_cells)]
    lattice = [[[c]] for c in cells]
    return lattice, cells


def _random_face_element(seed=None):
    """A ShapeModule wrapping a random N-Sided-Polygon SmartShape (n vertices drawn from a
    RandomizerRandint) -- ShapeModule wrapping is what gives it a real .cell/.bind_to_cell (a
    bare SmartShape has neither), matching how PatternModule/api.py actually constructs
    face elements in practice."""
    smart = SmartShape(
        'N-Sided Polygon',
        {'n': RandomizerRandint(low=3, high=9), 'scale': 40.0},
    )
    return ShapeModule(shape=smart, operation=None, args=[], kwargs={}, seed=seed)


class TestReproducibility(unittest.TestCase):
    def test_same_pattern_seed_reproduces_identical_geometry(self):
        # Construct the face element / PatternModule ONCE (an unseeded face element's OWN
        # "natural" seed is drawn once, at construction time, from whatever the ambient RNG
        # state happens to be then -- it is NOT re-derived from pattern.seed, by design: the
        # home cell is meant to always reproduce that element's standalone/SVG-preview
        # realization). Reproducibility is about calling .build() repeatedly on the SAME
        # pattern instance producing IDENTICAL output every time, not about two independently
        # *constructed* face elements (whose own natural seeds would differ) happening to match.
        lattice, _ = _make_lattice(4)
        fe = _random_face_element()
        pattern = PatternModule(
            lattice=lattice,
            face_elements={'fe': fe},
            face_element_repetition=['fe'],
            seed=123,
        )

        result_a = pattern.build(by_layer=True)
        result_b = pattern.build(by_layer=True)

        cells_a = next(iter(result_a.values()))['cells']
        cells_b = next(iter(result_b.values()))['cells']
        self.assertEqual(len(cells_a), len(cells_b))
        self.assertGreater(len(cells_a), 0)
        for ca, cb in zip(cells_a, cells_b):
            wkt_a = [g.wkt for g in ca['geoms']]
            wkt_b = [g.wkt for g in cb['geoms']]
            self.assertEqual(wkt_a, wkt_b)


class TestOptimizerIsolation(unittest.TestCase):
    def test_resolving_optimizing_channel_does_not_perturb_pattern_output(self):
        # Same pattern INSTANCE for both builds (see TestReproducibility's note: an unseeded face
        # element's own natural seed is fixed once at construction, not re-derived from
        # pattern.seed, so reproducibility is about repeated .build() calls on one instance).
        lattice, _ = _make_lattice(4)
        fe = _random_face_element()
        pattern = PatternModule(
            lattice=lattice,
            face_elements={'fe': fe},
            face_element_repetition=['fe'],
            seed=77,
        )

        baseline = pattern.build(by_layer=True)
        baseline_cells = next(iter(baseline.values()))['cells']
        baseline_wkt = [[g.wkt for g in c['geoms']] for c in baseline_cells]

        # Now run an optimizing-channel resolve on cell 0's face element IN BETWEEN the two
        # builds -- this is exactly the kind of extra ambient randomness consumption (many trial
        # builds) that broke the old sequential np.random.randint-off-the-global-stream
        # mechanism (it would have shifted every subsequent per-cell seed draw).
        channel = OptimizingChannel(
            id='opt1', name='test', bounds=(0.0, 1.0), max_iter=15, mode='maximize',
            objective_expr='area',
        )
        fe0 = pattern.face_elements['fe']
        full_key = (0, 'fe', fe0.path if fe0.path is not None else (0,), 0)
        resolve_optimizing_channel(channel, pattern=pattern, full_key=full_key, context=pattern.context)

        after_optimize = pattern.build(by_layer=True)
        after_cells = next(iter(after_optimize.values()))['cells']
        after_wkt = [[g.wkt for g in c['geoms']] for c in after_cells]

        self.assertEqual(baseline_wkt, after_wkt)


class TestHomeCellFix(unittest.TestCase):
    def test_face_element_bound_to_nonzero_cell_reproduces_natural_realization_there(self):
        lattice, cells = _make_lattice(3)

        fe = _random_face_element()
        # Explicitly bind to the SECOND cell (flat index 1) BEFORE handing to PatternModule, so
        # PatternModule.__init__ skips its own _find_ref_cell() call (geom.cell is not None) and
        # the "home" cell is unambiguously flat index 1, not 0.
        fe.bind_to_cell(cells[1])

        # The "natural"/standalone realization: build the SAME face element, seeded with its own
        # .seed, completely outside of any PatternModule (mirrors what its standalone SVG preview
        # would have shown).
        natural = _random_face_element(seed=None)
        natural.seed = fe.seed
        natural._seed_user_set = False
        import numpy as np
        np.random.seed(natural.seed)
        natural_geom = natural.build()

        pattern = PatternModule(
            lattice=lattice,
            face_elements={'fe': fe},
            face_element_repetition=['fe'],
            seed=999,
        )
        # The auto-resolved ref-cell index must be 1, not 0 (the literal bug).
        self.assertEqual(pattern._ref_cell_index.get('fe'), 1)

        result = pattern.build(by_layer=True)
        cells_out = next(iter(result.values()))['cells']
        # cells_out is in flat-index order (n=0,1,2 in that order).
        home_cell_geoms = cells_out[1]['geoms']
        other_cell_geoms = cells_out[0]['geoms']

        # The home cell (flat index 1) must match the natural/standalone realization's polygon
        # SHAPE (compare vertex count as the cheap, robust proxy -- the natural build and the
        # pattern's cell-1 build both use the same seed and the same base shape, so their vertex
        # counts -- driven by the randomized `n` -- must agree; the projected coordinates differ
        # because the pattern projects into a cell of a different size/position).
        self.assertEqual(len(home_cell_geoms), 1)
        self.assertEqual(
            len(list(home_cell_geoms[0].exterior.coords)),
            len(list(natural_geom.exterior.coords)),
        )
        # Sanity: cell 0 (NOT the home cell) should have been built from a DIFFERENT seed than
        # cell 1's, so its face element realization need not match the natural one -- assert only
        # that the seeds actually used differ between cell 0 and cell 1 in the recorded output.
        self.assertNotEqual(cells_out[0]['seed'], cells_out[1]['seed'])
        self.assertEqual(cells_out[1]['seed'], fe.seed)


class TestFindRefCellTieBreak(unittest.TestCase):
    def test_overlap_area_tiebreak(self):
        """Two adjacent cells whose centroids are EQUIDISTANT from geom's centroid (a tie at the
        nearest-centroid tier) must be broken by largest overlap area with geom."""
        pattern = PatternModule.__new__(PatternModule)
        # Two 100x100 cells side by side: [0,100]x[0,100] and [100,200]x[0,100]. Their centroids
        # are (50,50) and (150,50) -- symmetric around x=100.
        cell_a = _square(0.0, 0.0, 100.0)
        cell_b = _square(100.0, 0.0, 100.0)
        pattern._cells_flat = [cell_a, cell_b]

        # A shape centered exactly at x=100 (equidistant from both centroids) but skewed to
        # overlap cell_b much more than cell_a.
        geom = Polygon([(90, 20), (150, 20), (150, 80), (90, 80)])
        # Sanity: centroid of geom's bounding shape sits near x=120, NOT necessarily equidistant
        # -- force an exact equidistant case by constructing geom whose centroid.x == 100.
        geom = Polygon([(70, 20), (130, 20), (130, 80), (70, 80)])  # centroid at (100, 50)
        self.assertAlmostEqual(geom.centroid.x, 100.0)
        dist_a = cell_a.centroid.distance(geom.centroid)
        dist_b = cell_b.centroid.distance(geom.centroid)
        self.assertAlmostEqual(dist_a, dist_b)

        # geom overlaps cell_b [100,130]x[20,80] = 30x60=1800, cell_a [70,100]x[20,80]=30x60=1800
        # -- symmetric, so make it asymmetric by shifting right.
        geom = Polygon([(80, 20), (150, 20), (150, 80), (80, 80)])
        # This is no longer centroid-equidistant, so instead directly unit-test the cascade via a
        # synthetic case where centroid distance IS tied by construction (two cells reflected
        # around the geom's centroid) and overlap differs.
        cell_a = _square(0.0, 0.0, 100.0)      # centroid (50, 50)
        cell_b = _square(100.0, 0.0, 20.0)     # centroid (110, 10) -- NOT tied in general;
        # instead place cell_b so its centroid is the mirror image of cell_a's around geom's
        # centroid (100, 50): cell_a centroid (50,50) -> mirror is (150,50).
        cell_b = _square(120.0, 20.0, 60.0)    # centroid (150, 50)
        pattern._cells_flat = [cell_a, cell_b]
        geom = Polygon([(70, 20), (130, 20), (130, 80), (70, 80)])  # centroid (100, 50)

        dist_a = cell_a.centroid.distance(geom.centroid)
        dist_b = cell_b.centroid.distance(geom.centroid)
        self.assertAlmostEqual(dist_a, dist_b)

        overlap_a = cell_a.intersection(geom).area
        overlap_b = cell_b.intersection(geom).area
        self.assertNotAlmostEqual(overlap_a, overlap_b)

        ref = pattern._find_ref_cell(geom)
        expected = cell_a if overlap_a > overlap_b else cell_b
        self.assertIs(ref, expected)

    def test_unique_containment_short_circuits(self):
        pattern = PatternModule.__new__(PatternModule)
        cell_a = _square(0.0, 0.0, 100.0)
        cell_b = _square(200.0, 0.0, 100.0)
        pattern._cells_flat = [cell_a, cell_b]
        geom = _square(10.0, 10.0, 10.0)  # centroid at (15,15), inside cell_a only
        self.assertIs(pattern._find_ref_cell(geom), cell_a)


if __name__ == '__main__':
    unittest.main()
