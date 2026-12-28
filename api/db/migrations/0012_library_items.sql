-- 0012_library_items.sql
-- The global library: things the user saved to reuse in ANY project -- 'shape' (a generator or chain with its settings and the channels it
-- uses) and 'pattern' (motif, tiling rules, lattice settings and the channels the motif uses). One table, one JSON payload per item (the
-- payload's shape is owned by the frontend, per kind); name/kind are real columns because the browse UIs search and group by them. No
-- FK to projects on purpose: a library item belongs to the user, not to a project; it carries its own channel definitions.
CREATE TABLE library_items (
    id           TEXT PRIMARY KEY,
    kind         TEXT NOT NULL CHECK (kind IN ('shape', 'pattern')),
    name         TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_library_items_kind ON library_items (kind);
