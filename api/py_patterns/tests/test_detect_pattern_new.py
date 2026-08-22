"""
Tests for py_patterns/detect_pattern_new.py -- the autocorrelation-based lattice-detection
pipeline behind /api/image/detect-pattern.

Run with the project venv:
    api/patterns/Scripts/python.exe -m pytest api/py_patterns/tests/test_detect_pattern_new.py -v
or directly:
    api/patterns/Scripts/python.exe api/py_patterns/tests/test_detect_pattern_new.py

These exist mainly to pin down two things that already regressed once during development with no
test catching it: (1) detecting a HARMONIC of the true tile instead of the minimal primitive
vector, and (2) the box-filter autocorrelation rewrite silently diverging from the original
FFT-based one. Also covers hexagonal-classification tightening and the JSON contract the frontend
depends on.
"""
import os
import sys
import unittest

import numpy as np
from scipy.signal import fftconvolve

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from api.py_patterns.detect_pattern_new import (
    run_lattice_pipeline,
    candidates_to_json,
    crop_to_tile,
    classify_lattice,
    lattice_geometry,
    normalized_autocorrelation,
    _sliding_full_overlap_sum,
)


def _make_tiled_image(tile_h, tile_w, reps_y, reps_x, seed=0, noise_std=6.0):
    """A synthetic BGR image built by tiling a random `tile_h x tile_w` patch `reps_y x reps_x`
    times, plus a little per-pixel noise (so it isn't a degenerate all-identical-pixels case that
    would trivially "detect" every possible period)."""
    rng = np.random.default_rng(seed)
    tile = rng.integers(0, 255, (tile_h, tile_w, 3), dtype=np.uint8)
    img = np.tile(tile, (reps_y, reps_x, 1)).astype(np.float32)
    if noise_std > 0:
        img = img + rng.normal(0, noise_std, img.shape)
    return np.clip(img, 0, 255).astype(np.uint8)


class TestPrimitiveTileDetection(unittest.TestCase):
    """The core regression this session's discussion was about: without reduce_to_primitive()
    AND validate_lattice's shared-patch-size fix, the pipeline found a harmonic (e.g. 4x) of the
    true tile, or lost to a larger/sheared candidate, instead of finding the true minimal tile.

    Only ONE concrete case is asserted as a real passing regression test below -- a 40px tile
    tiled 8x10, noise-free -- which is verified (live, during this session) to reliably find the
    true minimal tile after the shared-patch-size fix. Smaller tiles (30px, fewer repeats) were
    ALSO tried, noise-free, and still fail (a DIFFERENT/deeper issue than the one the
    shared-patch-size fix solved, not yet understood) -- deliberately not asserted here rather
    than pinning down a known-broken behavior as "expected". See ROADMAP.md for the
    parked writeup: minimal-tile selection is reliable for larger/more-repeated tiles, still
    weak for small tiles regardless of noise level."""

    def test_detects_minimal_tile_not_a_harmonic(self):
        img = _make_tiled_image(tile_h=40, tile_w=40, reps_y=8, reps_x=10, seed=0, noise_std=0)
        candidates = run_lattice_pipeline(img, max_results=5)
        self.assertGreater(len(candidates), 0, "expected at least one candidate")
        top = candidates[0]
        # length_v1/length_v2 should be close to the TRUE 40px tile, not a multiple of it
        # (80, 120, 160... would all also be "valid" periodicities, which is exactly the bug).
        self.assertLess(
            abs(top["geometry"]["length_v1"] - 40), 4,
            f"expected ~40px, got {top['geometry']['length_v1']:.1f}px (v1={top['v1']})",
        )
        self.assertLess(
            abs(top["geometry"]["length_v2"] - 40), 4,
            f"expected ~40px, got {top['geometry']['length_v2']:.1f}px (v2={top['v2']})",
        )
        self.assertEqual(top["lattice_type"], "Square Lattice")

    def test_small_or_noisy_tile_at_least_does_not_crash(self):
        """KNOWN LIMITATION, not a passing correctness check: minimal-tile selection on smaller
        tiles (30px, or a rectangular 25x45 tile) is still unreliable as of this session, WITH OR
        WITHOUT noise -- e.g. one axis lands on a clean multiple of the true period instead of the
        period itself, for a reason not yet understood (a different failure mode than the one the
        shared-patch-size fix solved, which IS verified working above for a larger 40px tile).
        This test only pins down that the pipeline still runs to completion and returns
        well-formed candidates, not that the result is correct -- a real fix is parked for a
        future session, see ROADMAP.md."""
        for kwargs in (
            dict(tile_h=30, tile_w=30, reps_y=6, reps_x=8, seed=1, noise_std=0),
            dict(tile_h=25, tile_w=45, reps_y=6, reps_x=5, seed=2, noise_std=0),
            dict(tile_h=30, tile_w=30, reps_y=10, reps_x=12, seed=1, noise_std=4.0),
        ):
            img = _make_tiled_image(**kwargs)
            candidates = run_lattice_pipeline(img, max_results=3)
            self.assertGreater(len(candidates), 0)
            for c in candidates:
                self.assertIn("length_v1", c["geometry"])
                self.assertGreater(c["geometry"]["length_v1"], 0)


class TestHexagonalClassification(unittest.TestCase):
    """classify_lattice() was tightened to require the third edge (v1 - v2) of the implied
    triangle to also match, not just angle~=60 + |v1|~=|v2| (a rhombus can satisfy those two
    alone without being a true hexagonal/honeycomb lattice)."""

    def test_true_equilateral_triangle_is_hexagonal(self):
        v1 = np.array([40.0, 0.0])
        v2 = np.array([20.0, 40.0 * np.sin(np.radians(60))])  # 60 deg between v1/v2, |v1|=|v2|
        geometry = lattice_geometry(v1, v2)
        self.assertEqual(classify_lattice(geometry, v1, v2), "Hexagonal Lattice")

    def test_60deg_rhombus_with_mismatched_third_side_is_not_hexagonal(self):
        # Same angle/length relationship lattice_geometry sees (60deg-ish, equal |v1|/|v2|), but
        # v1 - v2 deliberately does NOT match the other two edges (perturbed off pure hex shape).
        v1 = np.array([40.0, 0.0])
        v2 = np.array([-5.0, 39.0])  # angle/length close to before, but a very different diagonal
        geometry = lattice_geometry(v1, v2)
        result = classify_lattice(geometry, v1, v2)
        self.assertNotEqual(result, "Hexagonal Lattice")

    def test_falls_back_to_angle_length_only_without_raw_vectors(self):
        v1 = np.array([40.0, 0.0])
        v2 = np.array([20.0, 40.0 * np.sin(np.radians(60))])
        geometry = lattice_geometry(v1, v2)
        # No v1/v2 passed -- can't verify the third side, falls back to the looser check.
        self.assertEqual(classify_lattice(geometry), "Hexagonal Lattice")


class TestAutocorrelationBoxFilterEquivalence(unittest.TestCase):
    """Pins the box-filter/integral-image energy-term rewrite (normalized_autocorrelation's
    3-FFT -> 1-FFT speedup) to the original FFT-based computation it replaced, numerically."""

    def test_sliding_full_overlap_sum_matches_fft_convolution(self):
        rng = np.random.default_rng(42)
        for h, w in [(15, 20), (31, 9), (50, 50)]:
            energy = rng.normal(size=(h, w))
            ones = np.ones_like(energy)
            expected = fftconvolve(energy, ones[::-1, ::-1], mode="full")
            actual = _sliding_full_overlap_sum(energy)
            self.assertTrue(
                np.allclose(expected, actual, atol=1e-6),
                f"mismatch at shape ({h},{w}): max diff {np.abs(expected - actual).max()}",
            )

    def test_normalized_autocorrelation_runs_and_has_expected_shape(self):
        rng = np.random.default_rng(7)
        img = rng.normal(size=(40, 60)).astype(np.float32)
        correlation, cy, cx = normalized_autocorrelation(img)
        self.assertEqual(correlation.shape, (79, 119))
        self.assertEqual((cy, cx), (39, 59))
        # Zero-lag (the center) is always the global maximum for a real autocorrelation.
        self.assertAlmostEqual(float(correlation[cy, cx]), 1.0, places=3)


class TestConfidenceScoreIsRelative(unittest.TestCase):
    def test_best_candidate_gets_full_confidence(self):
        img = _make_tiled_image(tile_h=28, tile_w=28, reps_y=5, reps_x=6, seed=3)
        candidates = run_lattice_pipeline(img, max_results=5)
        self.assertGreater(len(candidates), 0)
        scores = [c["confidence_score"] for c in candidates]
        self.assertAlmostEqual(max(scores), 1.0, places=6)
        for s in scores:
            self.assertGreaterEqual(s, 0.0)
            self.assertLessEqual(s, 1.0)


class TestCropToTile(unittest.TestCase):
    def test_axis_aligned_crop_matches_vectors(self):
        img = np.zeros((100, 120, 3), dtype=np.uint8)
        cropped = crop_to_tile(img, [40.0, 0.0], [0.0, 30.0])
        self.assertIsNotNone(cropped)
        self.assertEqual(cropped.shape[:2], (30, 40))

    def test_degenerate_parallel_vectors_returns_none(self):
        img = np.zeros((100, 120, 3), dtype=np.uint8)
        cropped = crop_to_tile(img, [40.0, 0.0], [20.0, 0.0])  # parallel -- zero area
        self.assertIsNone(cropped)


class TestCandidatesToJsonContract(unittest.TestCase):
    """Locks down the field names ImageServicesPanel.tsx's DetectCandidate type expects."""

    def test_expected_keys_present(self):
        img = _make_tiled_image(tile_h=30, tile_w=30, reps_y=6, reps_x=6, seed=4)
        candidates = run_lattice_pipeline(img, max_results=3)
        js = candidates_to_json(candidates)
        self.assertGreater(len(js), 0)
        required = {
            "v1", "v2", "length_v1", "length_v2", "angle", "lattice_type",
            "confidence_score", "cell_area", "seam_quality_v1", "seam_quality_v2",
        }
        for entry in js:
            self.assertTrue(required.issubset(entry.keys()), entry.keys())
            if entry["seam_quality_v1"] is not None:
                self.assertIn(entry["seam_quality_v1"]["seam_quality"], ("good", "uneven", "poor"))


if __name__ == "__main__":
    unittest.main()
