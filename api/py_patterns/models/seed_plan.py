"""seed_plan.py -- deterministic pre-assignment of per-cell face-element seeds.

Part of the Phase 2 seeding fix (see ROADMAP.md / CHANGELOG.md entry): PatternModule.build()
used to draw `per_cell_seeds` sequentially off the shared GLOBAL numpy RNG stream
(`np.random.randint`), which only reproduces correctly as long as nothing else touches that
same global stream in between draws (e.g. a future optimizer, or two builds run back to back
in one process). This module replaces that mechanism with a pure, order-independent
pre-assignment pass: walk the pattern's cells in the same deterministic traversal order
PatternModule.__init__ already establishes (row -> col-group -> cell, i.e. the same order that
produces `self._cells_flat`/`self._cell_positions`), and assign every NOT-explicitly-seeded
slot a concrete integer via a private `random.Random(parent_seed)` instance -- never by mutating
`np.random`'s global state, and never interleaved with any other randomness consumption.

Granularity matches what PatternModule.build() actually consumes today: one seed per cell index
`n` (`dict[int, int]`), keyed by the FLAT cell index used everywhere else in PatternModule
(`self._cells_flat[n]`, `self.face_element_repetition[n]`, ...). This is deliberately coarse --
today only one (random) face element is ever "the" element being built per cell -- but callers
needing finer (cell, fe_id) granularity in the future can key the returned dict by
`(cell_index, fe_id)` instead without changing the traversal logic below.
"""

import random as _random


def build_seed_plan(pattern) -> dict:
    """Return {cell_index: seed} for every cell in `pattern`, deterministically derived from
    `pattern.seed` (or an arbitrary-but-fixed default when no pattern-level seed was given, so
    the plan is still reproducible run-to-run for an otherwise-unseeded pattern).

    `pattern` only needs `.size` (int, total cell count) and `.seed` (int | float | None).
    Traversal order doesn't actually matter for a flat per-index dict (each index gets its own
    independent draw from a seeded stream advanced `n` times), but the RNG is still walked in
    the same 0..size-1 order as PatternModule's row/col-group/cell flattening so the sequence of
    draws is identical no matter how the plan is consumed.
    """
    parent_seed = int(pattern.seed) if isinstance(pattern.seed, (int, float)) else 0
    rng = _random.Random(parent_seed)
    plan: dict = {}
    for n in range(pattern.size):
        plan[n] = rng.randint(0, 2**31 - 1)
    return plan


def seed_for_cell(plan: dict, n: int) -> int:
    """Look up the pre-assigned seed for cell `n`, tolerating an out-of-range index (shouldn't
    happen in practice, but keeps callers from crashing on a plan built against a different
    pattern size)."""
    return plan.get(n)
