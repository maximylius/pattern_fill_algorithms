"""Tests for the optimizer-engine upgrade (ROADMAP #41 follow-on):
  - resolve_optimizing_channel now uses scipy.optimize.differential_evolution instead of a blind
    bounded random search (channels.py).
  - resolve_discrete_assignment: exact Hungarian-algorithm assignment (channels.py).
  - PenaltyFun / evaluate_penalty_fun: reusable, composable scoring terms combined via the same
    safe-eval mechanism Calculation already uses (channels.py).

Run with the project venv, from repo root:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_optimizer_engine.py -v
"""
import itertools
import os
import random
import sys
import unittest

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
_API_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
if _API_DIR not in sys.path:
    sys.path.insert(0, _API_DIR)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from api.py_patterns.models.channels import (
    OptimizerRange, PenaltyFun, evaluate_penalty_fun, resolve_discrete_assignment,
    resolve_optimizing_channel, set_current_penalty_funs_registry,
)


class _FakeGeom:
    """A minimal stand-in for a Shapely geometry -- only what _measure_quantities touches."""
    def __init__(self, area, perimeter=1.0, bounds=(0.0, 0.0, 1.0, 1.0)):
        self.area = area
        self.length = perimeter
        self.bounds = bounds
        self.is_empty = False

    @property
    def centroid(self):
        class _C:
            def distance(self, other):
                return 0.0
        return _C()


class TestDifferentialEvolutionSearch(unittest.TestCase):
    """A synthetic build_candidate whose 'geometry' has area peaking at a known candidate value
    (a downward parabola) -- differential_evolution should reliably land close to that peak."""

    def _build_candidate_factory(self, peak=0.63):
        def build_candidate(x):
            area = 1.0 - (x - peak) ** 2
            return _FakeGeom(area=area)
        return build_candidate

    def test_maximize_finds_known_peak(self):
        peak = 0.63
        channel = OptimizerRange(
            id='c1', name='test', bounds=(0.0, 1.0), max_iter=200, mode='maximize',
            objective_expr='area',
        )
        best = resolve_optimizing_channel(
            channel, build_candidate=self._build_candidate_factory(peak),
        )
        self.assertAlmostEqual(best, peak, delta=0.02)

    def test_min_abs_diff_finds_target(self):
        peak = 0.2
        channel = OptimizerRange(
            id='c2', name='test', bounds=(0.0, 1.0), max_iter=200, mode='min_abs_diff',
            objective_expr='area', target=1.0,
        )
        best = resolve_optimizing_channel(
            channel, build_candidate=self._build_candidate_factory(peak),
        )
        self.assertAlmostEqual(best, peak, delta=0.02)

    def test_beats_blind_random_search_at_same_budget(self):
        """At a deliberately tiny max_iter budget, a sharply-peaked objective should be found far
        more reliably by differential_evolution than by naive uniform random draws -- run many
        trials of each and compare how close the best candidate lands to the true peak."""
        peak = 0.777
        build_candidate = self._build_candidate_factory(peak)
        max_iter = 8  # small: naive random search gets only ~8 draws

        de_errors = []
        random_errors = []
        rng = random.Random(12345)
        for _ in range(12):
            channel = OptimizerRange(
                id='c3', name='test', bounds=(0.0, 1.0), max_iter=max_iter, mode='maximize',
                objective_expr='area',
            )
            de_best = resolve_optimizing_channel(channel, build_candidate=build_candidate)
            de_errors.append(abs(de_best - peak))

            # Old algorithm's own logic, replicated here (not calling removed code): max_iter
            # uniform draws, keep the best-scoring one.
            best_val, best_score = None, float('-inf')
            for _ in range(max_iter):
                candidate = rng.uniform(0.0, 1.0)
                score = build_candidate(candidate).area
                if score > best_score:
                    best_score, best_val = score, candidate
            random_errors.append(abs(best_val - peak))

        avg_de = sum(de_errors) / len(de_errors)
        avg_random = sum(random_errors) / len(random_errors)
        self.assertLess(avg_de, avg_random)


class TestDiscreteAssignment(unittest.TestCase):
    def test_matches_brute_force_small_n(self):
        rng = random.Random(7)
        n = 4
        cost_matrix = [[rng.uniform(0, 10) for _ in range(n)] for _ in range(n)]

        result = resolve_discrete_assignment(cost_matrix)
        total_cost = sum(cost_matrix[i][result[i]] for i in range(n))

        best_brute = min(
            sum(cost_matrix[i][perm[i]] for i in range(n))
            for perm in itertools.permutations(range(n))
        )
        self.assertAlmostEqual(total_cost, best_brute, places=9)
        self.assertEqual(sorted(result), list(range(n)))  # a valid permutation

    def test_trivial_identity_assignment(self):
        cost_matrix = [[0, 5, 5], [5, 0, 5], [5, 5, 0]]
        result = resolve_discrete_assignment(cost_matrix)
        self.assertEqual(result, [0, 1, 2])


class TestPenaltyFunComposition(unittest.TestCase):
    def test_single_penalty_fun_matches_plain_expr(self):
        fun = PenaltyFun(id='p1', name='area penalty', expr='area * 2', weight=1.0)
        quantities = {'area': 3.0, 'perimeter': 1.0, 'bbox_w': 1.0, 'bbox_h': 1.0}
        self.assertEqual(evaluate_penalty_fun(fun, quantities, {}), 6.0)

    def test_composite_weighted_sum_via_uses(self):
        area_fun = PenaltyFun(id='area_fun', name='area', expr='area', weight=0.6)
        perim_fun = PenaltyFun(id='perim_fun', name='perimeter', expr='perimeter', weight=0.4)
        composite = PenaltyFun(
            id='composite', name='composite', expr='a_term + p_term',
            uses={'a_term': 'area_fun', 'p_term': 'perim_fun'},
        )
        registry = {'area_fun': area_fun, 'perim_fun': perim_fun, 'composite': composite}
        quantities = {'area': 10.0, 'perimeter': 5.0, 'bbox_w': 1.0, 'bbox_h': 1.0}

        result = evaluate_penalty_fun(composite, quantities, registry)
        expected = 0.6 * 10.0 + 0.4 * 5.0
        self.assertAlmostEqual(result, expected)

    def test_cyclic_reference_raises(self):
        a = PenaltyFun(id='a', name='a', expr='b_term', uses={'b_term': 'b'})
        b = PenaltyFun(id='b', name='b', expr='a_term', uses={'a_term': 'a'})
        registry = {'a': a, 'b': b}
        with self.assertRaises(ValueError):
            evaluate_penalty_fun(a, {}, registry)

    def test_optimizing_channel_via_penalty_fun_id(self):
        """End-to-end: an OptimizerRange referencing a registered PenaltyFun by id (instead of an
        inline objective_expr) drives resolve_optimizing_channel exactly like the plain-expr path."""
        peak = 0.4
        fun = PenaltyFun(id='peak_fun', name='peak', expr='area', weight=1.0)
        set_current_penalty_funs_registry({'peak_fun': fun})
        try:
            channel = OptimizerRange(
                id='c4', name='test', bounds=(0.0, 1.0), max_iter=150, mode='maximize',
                penalty_fun_id='peak_fun',
            )
            def build_candidate(x):
                return _FakeGeom(area=1.0 - (x - peak) ** 2)
            best = resolve_optimizing_channel(channel, build_candidate=build_candidate)
            self.assertAlmostEqual(best, peak, delta=0.02)
        finally:
            set_current_penalty_funs_registry({})


if __name__ == '__main__':
    unittest.main()
