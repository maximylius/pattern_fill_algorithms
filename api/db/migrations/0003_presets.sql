-- 0003_presets.sql
-- Presets (§1.11 / "Prioritized next-session list" item 7): the closest thing to real,
-- deliberately-named, user-persisted data in the app today, currently frontend-only
-- (`localStorage`, key "smart-shape-presets", see SmartShapeForm.tsx's `Preset` type). Schema
-- mirrors that frontend shape exactly ({id, name, shapeName, args, modes}) so a future migration
-- off localStorage is a straight field-for-field mapping, not a redesign.
--
-- Same structural-columns/one-JSON-bag split as every other table here (§0): id/name/shape_name
-- are real columns (name is searched/filtered in the existing SmartShapeForm UI), args/modes stay
-- as JSON since they're the same "volatile, generator-specific" bag every other table already
-- treats this way.

CREATE TABLE presets (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    shape_name  TEXT NOT NULL,          -- registered smart-shape generator key (func_interface.py)
    args_json   TEXT NOT NULL DEFAULT '{}',
    modes_json  TEXT,                    -- optional per-param ParamMode overrides (nullable --
                                          -- frontend's own `modes?` field is optional too)
    project_id  TEXT REFERENCES projects(id),
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_presets_shape_name ON presets (shape_name);
CREATE INDEX idx_presets_project ON presets (project_id);
