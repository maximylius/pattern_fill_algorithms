-- 0011_project_autosaves.sql
-- The autosave of a project: the same snapshot payload the frontend sends to /api/projects/save, kept as ONE JSON blob per project,
-- apart from the real tables. The manual (user-saved) version lives in the normal tables and is never touched by an autosave; a
-- manual save deletes the project's autosave row. No FK to projects: a project may be autosaved before its first manual save.
CREATE TABLE project_autosaves (
    project_id    TEXT PRIMARY KEY,
    snapshot_json TEXT NOT NULL,
    saved_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
