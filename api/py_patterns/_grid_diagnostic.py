import sys
sys.path.insert(0, '.')
import numpy as np
import cv2
import time
from api.py_patterns.detect_pattern_new import (
    preprocess_image, extract_translation_candidates, deduplicate_translation_candidates,
    refine_translation_candidates, generate_lattice_candidates, score_candidates_tiled,
    _shared_origin_pool,
)


def make_tile(h, w, seed, correlated):
    rng = np.random.default_rng(seed)
    raw = rng.integers(0, 255, (h, w, 3)).astype(np.float32)
    if correlated:
        raw = cv2.GaussianBlur(raw, (0, 0), sigmaX=1.5, sigmaY=1.5)
    return np.clip(raw, 0, 255).astype(np.uint8)


def run_one(tile_size, correlated, use_refinement, seed=1, reps=None):
    if reps is None:
        # Keep the overall image size roughly constant (~350-400px) as tile size grows, instead
        # of letting the image balloon to 700x700+ at tile=100 with a fixed rep count -- keeps
        # runtime sane and matches "a reasonably-sized photo" better than an ever-growing canvas.
        reps = max(4, round(380 / tile_size))
    tile = make_tile(tile_size, tile_size, seed, correlated)
    img = np.tile(tile, (reps, reps, 1))
    structural = preprocess_image(img)
    h, w = structural.shape

    correlation, translations = extract_translation_candidates(structural, max_peaks=50, min_correlation=0.20)
    if use_refinement:
        translations = refine_translation_candidates(correlation, h - 1, w - 1, translations)
    translations = deduplicate_translation_candidates(translations)
    candidates = generate_lattice_candidates(translations, structural, max_candidates=150)

    if not candidates:
        return None, None, 0

    # OLD-style ranking: sort by reconstruction_error (already computed by _build_candidate
    # regardless of which final scoring is used downstream).
    old_winner = min(candidates, key=lambda c: c["reconstruction_error"])

    # NEW tiled scoring.
    pool = _shared_origin_pool(h, w, n=3)
    scored = score_candidates_tiled(structural, [dict(c) for c in candidates], pool)
    new_winner = min(scored, key=lambda c: c["tiled_reconstruction_error"]) if scored else None

    return old_winner, new_winner, len(candidates)


def describe(winner, true_size):
    if winner is None:
        return "NONE"
    l1, l2 = np.hypot(*winner["v1"]), np.hypot(*winner["v2"])
    ok = abs(l1 - true_size) < 3 and abs(l2 - true_size) < 3 and winner["geometry"]["axis_error"] < 3
    return f"{'CORRECT' if ok else 'wrong  '} v1_len={l1:6.1f} v2_len={l2:6.1f} type={winner['lattice_type']}"


if __name__ == "__main__":
    for tile_size in (60, 70, 80, 90, 100):
        for correlated in (False, True):
            for use_refinement in (False, True):
                t0 = time.time()
                old_w, new_w, n = run_one(tile_size, correlated, use_refinement)
                elapsed = time.time() - t0
                reps_used = max(4, round(380 / tile_size))
                label = f"tile={tile_size}px reps={reps_used} correlated={correlated} refine={use_refinement}"
                print(f"[{label}] n_candidates={n} elapsed={elapsed:.1f}s")
                print(f"   OLD (reconstruction_error): {describe(old_w, tile_size)}")
                print(f"   NEW (tiled_reconstruction) : {describe(new_w, tile_size)}")
                print()
