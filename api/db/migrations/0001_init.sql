-- 0001_init.sql
-- First persistence migration. Covers the highest-value, best-understood types
-- per DATABASE_ROADMAP.md §1: PatternModule (§1.5 — has a real uuid id already,
-- never persisted; the "single highest-value near-term change" per §3),
-- ShapeModule (§1.3) and SmartShape (§1.2) as the core recursive shape-recipe
-- types, and the cross-object `dependencies` table (§0/§2's relationship map).
--
-- Schema philosophy (§0): structural columns (ids, FKs, label, timestamps,
-- anything joined/queried on) are real typed columns; the volatile
-- generator-specific param bag (args/kwargs/etc.) is a single JSON column per
-- table. Randomizer/ReactiveInput/Calculation (§1.6-1.8) are NOT separate
-- tables — they're values, not entities (no stable id, live embedded wherever
-- a param accepts one) — they ride along inside the JSON param bag of whatever
-- row embeds them, exactly as §0/§3 direct.

-- smart_shapes (§1.2): a single parametric shape (func + args). Nested inside
-- a shape_module's `shape`/args/kwargs, or referenced standalone as a
-- pattern_module face element.
CREATE TABLE smart_shapes (
    id          TEXT PRIMARY KEY,          -- caller-assigned or generated uuid
    label       TEXT,
    func        TEXT NOT NULL,             -- registered smart-shape generator key (func_interface.py)
    path        TEXT,                      -- position in parent tree, if nested (nullable)
    seed        INTEGER,
    args_json   TEXT NOT NULL DEFAULT '{}',-- volatile param bag: args (incl. embedded
                                            -- Randomizer/ReactiveInput/Calculation values)
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- shape_modules (§1.3): an operation-chain node. `shape` may nest another
-- shape_module or reference a smart_shape/dumb-shape leaf by id/label — that
-- reference is NOT a SQL FK (a leaf can be a dumb shape with no row of its
-- own at all yet, per §1.1) — it is modeled instead via the `dependencies`
-- table below, matching §0's "everything is a dependencies edge" design.
CREATE TABLE shape_modules (
    id             TEXT PRIMARY KEY,
    label          TEXT,
    operation      TEXT NOT NULL DEFAULT 'simplify', -- free-string per §3 (SHAPE_OPERATIONS
                                                       -- vocabulary not yet modeled as a lookup table)
    path           TEXT,
    seed           INTEGER,
    args_json      TEXT NOT NULL DEFAULT '[]',   -- args list (scalars | nested refs | embedded values)
    kwargs_json    TEXT NOT NULL DEFAULT '{}',   -- kwargs dict, same rules as args_json
    shape_ref_json TEXT,                          -- {"type": "shape_module"|"smart_shape"|"dumb_shape",
                                                    --  "id": "..."} describing `.shape` (nullable —
                                                    -- leaf dumb-shape geometry has no row to point at)
    skeleton_ref_json TEXT,                        -- same shape as shape_ref_json, for `.skeleton`
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- pattern_modules (§1.5): lattice + face_elements + assignment rules "recipe".
-- Uses PatternModule's own uuid `id` — see DATABASE_ROADMAP.md §3, "the single
-- highest-value near-term change ... start actually storing/returning this id."
CREATE TABLE pattern_modules (
    id                       TEXT PRIMARY KEY,   -- PatternModule.id (uuid4)
    label                    TEXT NOT NULL DEFAULT '_Pattern_',
    seed                     INTEGER,
    proj_meth                TEXT NOT NULL DEFAULT 'auto',
    repetition_group         TEXT NOT NULL DEFAULT 'p1',
    -- Structural-ish but still free-form enough (varies per caller/route) to keep as JSON per §0:
    lattice_json             TEXT,   -- params/reference describing how the lattice cells were produced
                                      -- (today: the raw request's lattice shape id + cell geometry are
                                      -- NOT re-derivable from a generator alone in the /api/create-pattern
                                      -- path — see api/db/persistence.py docstring for the current caveat)
    face_elements_json       TEXT NOT NULL DEFAULT '{}',      -- {face_element_id: shape ref | inline}
    face_element_repetition_json TEXT NOT NULL DEFAULT '[]',
    output_layer_assignment_json TEXT NOT NULL DEFAULT '{}',
    cell_positions_json      TEXT,
    custom_transforms_json   TEXT,
    alternate                INTEGER NOT NULL DEFAULT 0,  -- boolean (0/1)
    alternate_axis           TEXT NOT NULL DEFAULT 'rows',
    created_at               TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at               TEXT NOT NULL DEFAULT (datetime('now'))
);

-- dependencies (§0/§2): one row per cross-object reference edge, the
-- substrate for fast recursive load + mark-and-sweep GC from project roots.
-- dependency_type disambiguates same-id collisions across different tables
-- AND doubles as context for why the edge exists (e.g.
-- "pattern_module.face_element", "shape_module.shape", "shape_module.skeleton").
CREATE TABLE dependencies (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    dependent_id     TEXT NOT NULL,     -- the row that HOLDS the reference
    dependency_id    TEXT NOT NULL,     -- the row being referenced
    dependency_type  TEXT NOT NULL,     -- e.g. 'pattern_module.face_element', 'shape_module.shape'
    created_at       TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (dependent_id, dependency_id, dependency_type)
);

CREATE INDEX idx_dependencies_dependent  ON dependencies (dependent_id);
CREATE INDEX idx_dependencies_dependency ON dependencies (dependency_id);
