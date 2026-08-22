-- 0002_projects.sql
-- Minimal "projects" container (DATABASE_ROADMAP.md §4 / "Prioritized
-- next-session list" item 1). §0's eventual design is one SQLite FILE per
-- project; this migration takes the smaller, lower-risk step explicitly
-- allowed by that same roadmap item's own wording ("a projects table (id,
-- name, db path OR embedded)") — a projects table in the existing shared
-- database, with a nullable project_id column added to every top-level
-- recipe table, rather than a multi-file-per-project rewrite. Splitting into
-- real per-project files (or per-project ATTACHed databases) can happen
-- later without another schema change to the tables below: project_id
-- already scopes every row, a file split just becomes "copy the rows for
-- one project_id into their own file."
--
-- project_id is nullable everywhere (existing rows / existing callers that
-- don't pass one yet keep working unchanged) — becoming NOT NULL later, once
-- every save path actually threads a project id through, is a follow-up
-- migration, not this one.

CREATE TABLE projects (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE smart_shapes ADD COLUMN project_id TEXT REFERENCES projects(id);
ALTER TABLE shape_modules ADD COLUMN project_id TEXT REFERENCES projects(id);
ALTER TABLE pattern_modules ADD COLUMN project_id TEXT REFERENCES projects(id);

CREATE INDEX idx_smart_shapes_project ON smart_shapes (project_id);
CREATE INDEX idx_shape_modules_project ON shape_modules (project_id);
CREATE INDEX idx_pattern_modules_project ON pattern_modules (project_id);
