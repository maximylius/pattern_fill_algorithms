-- 0004_project_resources.sql
-- Answers DATABASE_ROADMAP.md open question 4 ("should delete_project
-- cascade?"): "we want multiple projects to point to the same resources.
-- So deleting a project would only imply that only its own resources would
-- need to be deleted [...] also it would be nice to have this as a soft
-- delete [...] once a day [...] run a query that deletes all entries that
-- are flagged with soft delete since more than x days."
--
-- 0002_projects.sql modeled project scoping as a single nullable project_id
-- column per resource table -- a one-project-owns-many-resources model. That
-- doesn't fit "multiple projects point to the same resource": a smart_shape
-- reused across two projects can't have two different project_id values in
-- one column. Replaced with a many-to-many join table instead. The
-- project_id columns from 0002 are kept and still written (backward-compat:
-- existing callers/tests read row['project_id'] as "which project this was
-- originally created under") but are no longer authoritative for scoping/
-- cascade decisions -- a resource can now be linked to additional projects
-- via project_resources without its own project_id column changing.
-- delete_project()/GC logic must always go through project_resources, never
-- the project_id column, since project_id can only ever reflect one project.
--
-- Cascade semantics implemented in persistence.py's delete_project(), not
-- SQL ON DELETE (a resource losing its last link needs an explicit "is this
-- now completely unreferenced by any project" check, not a blind cascade):
-- unlink the target project from every resource it references, then for any
-- resource that just lost its LAST remaining link, soft-delete it (this is
-- the mark-and-sweep GC design from DATABASE_ROADMAP.md §0, applied at
-- project-delete time rather than only as a periodic sweep). A resource
-- still linked to another project survives untouched.

CREATE TABLE project_resources (
    project_id     TEXT NOT NULL REFERENCES projects(id),
    resource_type  TEXT NOT NULL,   -- 'smart_shape' | 'shape_module' | 'pattern_module'
    resource_id    TEXT NOT NULL,   -- id within that resource's own table (no cross-table SQL FK,
                                     -- same reasoning as dependencies.dependency_type in 0001_init.sql)
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (project_id, resource_type, resource_id)
);

CREATE INDEX idx_project_resources_resource ON project_resources (resource_type, resource_id);

-- Soft-delete support: a resource that lost its last project link is marked
-- here instead of being deleted immediately, so a delete_project() mistake
-- (or a resource getting re-linked to a new project shortly after) is
-- recoverable up until the sweep actually purges it. NULL = not deleted.
ALTER TABLE smart_shapes ADD COLUMN deleted_at TEXT;
ALTER TABLE shape_modules ADD COLUMN deleted_at TEXT;
ALTER TABLE pattern_modules ADD COLUMN deleted_at TEXT;

CREATE INDEX idx_smart_shapes_deleted ON smart_shapes (deleted_at);
CREATE INDEX idx_shape_modules_deleted ON shape_modules (deleted_at);
CREATE INDEX idx_pattern_modules_deleted ON pattern_modules (deleted_at);
