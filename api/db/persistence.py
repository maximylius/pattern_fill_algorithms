"""
Persistence helpers for the vertical slice wired into /api/create-pattern
(save on build, reload via GET /api/patterns/<id>).

Scope/caveat (be honest about what this does and doesn't do yet): what's saved
here is the *request recipe* PatternModule was built from (lattice shape id,
face_element_repetition, output_layer_assignment, proj_meth, seed, etc.) plus
its returned `id` — NOT a fully re-buildable, self-contained recipe. In
particular `lattice_json` today stores the raw lattice-shape id the frontend
sent, not a lattice-generator name + params (per ROADMAP_DATABASE.md §1.4,
there is no persisted "Lattice" object anywhere in the codebase yet — a lattice
is a pure function of its params, and the /api/create-pattern route receives
already-built lattice cell geometry, not generator params). So GET
/api/patterns/<id> returns the stored recipe JSON for inspection/round-trip
verification, but does NOT yet re-run PatternModule.build() end-to-end
automatically — full round-trip-to-geometry needs the lattice generator params
to also be threaded through from the frontend, noted as follow-up work.

Every function here takes an explicit sqlite3.Connection — callers (routes,
tests) own connection lifecycle via api/db/connection.py.
"""
import json
import sqlite3
from typing import Any, Optional


# ---------------------------------------------------------------------------
# projects (§4 / 0002_projects.sql) — minimal container row. §0's eventual
# design is one SQLite FILE per project; this is the smaller, lower-risk
# "projects table in the shared DB, nullable project_id column on every
# top-level recipe table" step the roadmap item's own wording explicitly
# allowed for. Every save_* function above/below accepts an optional
# project_id to scope its row to one of these.
# ---------------------------------------------------------------------------

def _extras_out(d: dict) -> dict:
    """Turn a row's raw `extras_json` into the parsed `extras` key (None when never stored)."""
    raw = d.pop('extras_json', None)
    d['extras'] = json.loads(raw) if raw else None
    return d


def _extras_in(extras: Optional[dict]) -> Optional[str]:
    return json.dumps(extras) if extras else None


def save_project(conn: sqlite3.Connection, *, project_id: str, name: str, props: Optional[dict] = None) -> str:
    """Insert-or-replace a projects row. Returns project_id.

    props (0005_layers.sql) holds New-Project-modal metadata (workspace
    dimensions, base material/thickness) -- reference-only fields, per §0's
    JSON-bag convention. Omitting it on an update leaves existing props
    untouched (merge, not replace) -- only an explicit props={} clears them.
    """
    if props is None:
        existing = get_project(conn, project_id)
        props = existing['props'] if existing is not None else {}
    conn.execute(
        """
        INSERT INTO projects (id, name, props_json, updated_at) VALUES (?, ?, ?, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, props_json=excluded.props_json, updated_at=datetime('now')
        """,
        (project_id, name, json.dumps(props)),
    )
    conn.commit()
    return project_id


def get_project(conn: sqlite3.Connection, project_id: str) -> Optional[dict]:
    row = conn.execute('SELECT * FROM projects WHERE id = ?', (project_id,)).fetchone()
    if row is None:
        return None
    d = dict(row)
    d['props'] = json.loads(d.pop('props_json'))
    return d


def list_projects(conn: sqlite3.Connection) -> list:
    rows = conn.execute('SELECT * FROM projects ORDER BY updated_at DESC').fetchall()
    result = []
    for row in rows:
        d = dict(row)
        d['props'] = json.loads(d.pop('props_json'))
        result.append(d)
    return result


def delete_project(conn: sqlite3.Connection, project_id: str) -> bool:
    """Delete a project and unlink it from every resource it references
    (0004_project_resources.sql, answering ROADMAP_DATABASE.md open question
    4: "we want multiple projects to point to the same resources -- deleting
    a project should only delete ITS OWN resources"). A resource still
    linked to another project after this unlink survives untouched; a
    resource that just lost its LAST link is soft-deleted (deleted_at set),
    not hard-deleted immediately -- sweep_soft_deleted() purges it later,
    giving a recovery window. Returns True if the project row existed."""
    linked = conn.execute(
        'SELECT resource_type, resource_id FROM project_resources WHERE project_id = ?',
        (project_id,),
    ).fetchall()
    conn.execute('DELETE FROM project_resources WHERE project_id = ?', (project_id,))
    for row in linked:
        resource_type, resource_id = row['resource_type'], row['resource_id']
        table = _RESOURCE_TABLES.get(resource_type)
        if table is None:
            continue
        still_linked = conn.execute(
            'SELECT 1 FROM project_resources WHERE resource_type = ? AND resource_id = ? LIMIT 1',
            (resource_type, resource_id),
        ).fetchone()
        if still_linked is None:
            conn.execute(
                f"UPDATE {table} SET deleted_at = datetime('now') WHERE id = ? AND deleted_at IS NULL",
                (resource_id,),
            )
    # project_id columns (0002) still carry an FK to projects.id -- null them out for any
    # resource that pointed at this project, whether or not it's being soft-deleted above, so
    # the project row itself can actually be deleted without violating that constraint. Safe
    # now that project_resources (not this column) is authoritative for scoping.
    for table in _RESOURCE_TABLES.values():
        conn.execute(f'UPDATE {table} SET project_id = NULL WHERE project_id = ?', (project_id,))
    # layers (0005_layers.sql) are NOT shared across projects the way a smart_shape/shape_module
    # can be -- there's no project_resources-style many-to-many for them, a layer belongs to
    # exactly one project by construction (layers.project_id is NOT NULL, unlike the resource
    # tables' nullable project_id -- a layer literally cannot exist "unscoped"). So a project's
    # layers are hard-deleted here, immediately, along with everything on them -- no soft-delete
    # recovery window for layers specifically, since there's no valid orphaned state to soft-
    # delete them INTO. This is a real, deliberate difference from the resource-table cascade
    # above, not an inconsistency: those tables can survive without a project, layers cannot.
    layer_ids = [r['id'] for r in conn.execute('SELECT id FROM layers WHERE project_id = ?', (project_id,)).fetchall()]
    for layer_id in layer_ids:
        for table in ('dumb_shapes', 'lattices', 'smart_shapes', 'shape_modules'):
            conn.execute(f'DELETE FROM {table} WHERE layer_id = ?', (layer_id,))
    if layer_ids:
        placeholders = ','.join('?' for _ in layer_ids)
        conn.execute(f'DELETE FROM layers WHERE id IN ({placeholders})', layer_ids)
    # channels (0007_channels.sql) are project-scoped (channels.project_id is NOT NULL REFERENCES
    # projects(id), no ON DELETE CASCADE) but were never cleaned up here at all -- a pre-existing
    # gap predating this function's docstring, not something 0007 itself broke on purpose. Like
    # layers, a channel belongs to exactly one project by construction (deliberately NOT shared
    # across projects the way a smart_shape/shape_module resource can be, per 0007's own comment),
    # so there's no project_resources-style "still referenced elsewhere" check to make first --
    # just a direct hard-delete of every channel row still pointing at this project, same as
    # layers above. This was the actual root cause of "FOREIGN KEY constraint failed" when
    # deleting a project that had any channels rows (e.g. a group_color_rule bound to a channel).
    conn.execute('DELETE FROM channels WHERE project_id = ?', (project_id,))
    conn.execute('DELETE FROM project_autosaves WHERE project_id = ?', (project_id,))
    cur = conn.execute('DELETE FROM projects WHERE id = ?', (project_id,))
    conn.commit()
    return cur.rowcount > 0


# Maps project_resources.resource_type -> its own table name. Not a SQL FK
# (project_resources.resource_id has no cross-table foreign key, same
# reasoning as dependencies.dependency_type in 0001_init.sql) -- this dict is
# the single place that mapping is defined, so a new resource type only
# needs adding here plus its own soft-delete column, not touching every
# call site that currently only knows about these three.
_RESOURCE_TABLES = {
    'smart_shape': 'smart_shapes',
    'shape_module': 'shape_modules',
    'pattern_module': 'pattern_modules',
}


def link_project_resource(conn: sqlite3.Connection, *, project_id: str, resource_type: str, resource_id: str) -> None:
    """Records that `project_id` references the given resource (0004). One
    resource can be linked to any number of projects -- this is what makes
    "multiple projects point to the same resource" actually representable,
    unlike the single project_id column from 0002. Also un-soft-deletes the
    resource if it had been marked for cleanup (recovery path: linking a
    resource to a project again before the sweep runs rescues it)."""
    conn.execute(
        """
        INSERT INTO project_resources (project_id, resource_type, resource_id)
        VALUES (?, ?, ?)
        ON CONFLICT(project_id, resource_type, resource_id) DO NOTHING
        """,
        (project_id, resource_type, resource_id),
    )
    table = _RESOURCE_TABLES.get(resource_type)
    if table is not None:
        conn.execute(f'UPDATE {table} SET deleted_at = NULL WHERE id = ?', (resource_id,))
    conn.commit()


def unlink_project_resource(conn: sqlite3.Connection, *, project_id: str, resource_type: str, resource_id: str) -> None:
    """Inverse of link_project_resource -- does NOT soft-delete the resource
    even if this was its last link (that cascade only happens inside
    delete_project(), which unlinks a project's ENTIRE resource set at once;
    unlinking one resource at a time here is a lower-level primitive callers
    can use without triggering GC semantics, e.g. "move this shape to a
    different project")."""
    conn.execute(
        'DELETE FROM project_resources WHERE project_id = ? AND resource_type = ? AND resource_id = ?',
        (project_id, resource_type, resource_id),
    )
    conn.commit()


def get_project_resources(conn: sqlite3.Connection, project_id: str) -> list:
    rows = conn.execute(
        'SELECT resource_type, resource_id FROM project_resources WHERE project_id = ? ORDER BY resource_type, resource_id',
        (project_id,),
    ).fetchall()
    return [dict(r) for r in rows]


def get_resource_projects(conn: sqlite3.Connection, *, resource_type: str, resource_id: str) -> list:
    """Every project currently linked to one resource -- an empty list means
    the resource is unreferenced (a GC candidate, whether or not it's
    already been soft-deleted by a prior delete_project() call)."""
    rows = conn.execute(
        'SELECT project_id FROM project_resources WHERE resource_type = ? AND resource_id = ? ORDER BY project_id',
        (resource_type, resource_id),
    ).fetchall()
    return [r['project_id'] for r in rows]


def sweep_soft_deleted(conn: sqlite3.Connection, *, days: int = 7) -> dict:
    """Hard-deletes any smart_shapes/shape_modules/pattern_modules row
    soft-deleted (deleted_at set by delete_project()'s cascade) more than
    `days` ago, plus its dependencies/project_resources leftovers. Per the
    roadmap answer: run this once a day, a minute after app startup so it
    doesn't add to cold-start latency (scheduling itself is an api.py
    concern, not this function's -- this is just the query). Returns a
    per-table count of rows actually purged, for logging/testing."""
    cutoff = f"datetime('now', '-{int(days)} days')"
    purged = {}
    for resource_type, table in _RESOURCE_TABLES.items():
        rows = conn.execute(
            f"SELECT id FROM {table} WHERE deleted_at IS NOT NULL AND deleted_at < {cutoff}"
        ).fetchall()
        ids = [r['id'] for r in rows]
        for rid in ids:
            conn.execute('DELETE FROM dependencies WHERE dependent_id = ? OR dependency_id = ?', (rid, rid))
            conn.execute('DELETE FROM project_resources WHERE resource_type = ? AND resource_id = ?', (resource_type, rid))
        if ids:
            placeholders = ','.join('?' for _ in ids)
            conn.execute(f'DELETE FROM {table} WHERE id IN ({placeholders})', ids)
        purged[resource_type] = len(ids)
    conn.commit()
    return purged


def save_pattern_module(
    conn: sqlite3.Connection,
    *,
    pattern_id: str,
    label: str = '_Pattern_',
    seed: Optional[int] = None,
    proj_meth: str = 'auto',
    repetition_group: str = 'p1',
    lattice_ref: Any = None,
    face_elements: dict,
    face_element_repetition: list,
    output_layer_assignment: dict,
    cell_positions: Any = None,
    custom_transforms: Any = None,
    alternate: bool = False,
    alternate_axis: str = 'rows',
    project_id: Optional[str] = None,
) -> str:
    """Insert-or-replace a pattern_modules row. Returns pattern_id.

    face_elements is stored as-received (already JSON-safe: dicts describing
    origin type/args, or plain shape ids) — the raw request shape, not a
    resolved Python object graph.

    project_id (§4/0002_projects.sql) is optional/nullable — no caller is
    required to have a project yet.
    """
    conn.execute(
        """
        INSERT INTO pattern_modules (
            id, label, seed, proj_meth, repetition_group,
            lattice_json, face_elements_json, face_element_repetition_json,
            output_layer_assignment_json, cell_positions_json, custom_transforms_json,
            alternate, alternate_axis, project_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
            label=excluded.label, seed=excluded.seed, proj_meth=excluded.proj_meth,
            repetition_group=excluded.repetition_group, lattice_json=excluded.lattice_json,
            face_elements_json=excluded.face_elements_json,
            face_element_repetition_json=excluded.face_element_repetition_json,
            output_layer_assignment_json=excluded.output_layer_assignment_json,
            cell_positions_json=excluded.cell_positions_json,
            custom_transforms_json=excluded.custom_transforms_json,
            alternate=excluded.alternate, alternate_axis=excluded.alternate_axis,
            project_id=excluded.project_id, updated_at=datetime('now')
        """,
        (
            pattern_id, label, seed, proj_meth, repetition_group,
            json.dumps(lattice_ref), json.dumps(face_elements),
            json.dumps(face_element_repetition), json.dumps(output_layer_assignment),
            json.dumps(cell_positions), json.dumps(custom_transforms),
            1 if alternate else 0, alternate_axis, project_id,
        ),
    )
    conn.commit()
    if project_id is not None:
        link_project_resource(conn, project_id=project_id, resource_type='pattern_module', resource_id=pattern_id)
    return pattern_id


def save_pattern_dependencies(conn: sqlite3.Connection, pattern_id: str, face_element_ids: list):
    """Record one dependencies edge per unique face-element id referenced by a
    pattern (dependency_type='pattern_module.face_element'). Idempotent: safe
    to call again after an update (old edges for this pattern are replaced)."""
    conn.execute("DELETE FROM dependencies WHERE dependent_id = ? AND dependency_type = ?",
                 (pattern_id, 'pattern_module.face_element'))
    seen = set()
    for fe_id in face_element_ids:
        if fe_id is None or fe_id in seen:
            continue
        seen.add(fe_id)
        conn.execute(
            """
            INSERT OR IGNORE INTO dependencies (dependent_id, dependency_id, dependency_type)
            VALUES (?, ?, ?)
            """,
            (pattern_id, str(fe_id), 'pattern_module.face_element'),
        )
    conn.commit()


def get_pattern_module(conn: sqlite3.Connection, pattern_id: str) -> Optional[dict]:
    row = conn.execute('SELECT * FROM pattern_modules WHERE id = ?', (pattern_id,)).fetchone()
    if row is None:
        return None
    d = dict(row)
    for key in (
        'lattice_json', 'face_elements_json', 'face_element_repetition_json',
        'output_layer_assignment_json', 'cell_positions_json', 'custom_transforms_json',
    ):
        raw = d.pop(key)
        new_key = key[:-5]  # strip "_json"
        d[new_key] = json.loads(raw) if raw is not None else None
    d['alternate'] = bool(d['alternate'])
    return d


def get_dependencies(conn: sqlite3.Connection, dependent_id: str) -> list:
    rows = conn.execute(
        'SELECT dependency_id, dependency_type FROM dependencies WHERE dependent_id = ?',
        (dependent_id,),
    ).fetchall()
    return [dict(r) for r in rows]


# ---------------------------------------------------------------------------
# smart_shapes (§1.2) — ROADMAP_DATABASE.md "Prioritized next-session list" #2.
# Schema-ready since 0001_init.sql; this is the first read/write code for it.
# ---------------------------------------------------------------------------

def save_smart_shape(
    conn: sqlite3.Connection,
    *,
    shape_id: str,
    func: str,
    label: Optional[str] = None,
    path: Optional[str] = None,
    seed: Optional[int] = None,
    args: dict,
    project_id: Optional[str] = None,
    layer_id: Optional[str] = None,
    group_color_rule: Optional[dict] = None,
    resolved_colors: Optional[dict] = None,
    bbox: Optional[dict] = None,
    extras: Optional[dict] = None,
) -> str:
    """Insert-or-replace a smart_shapes row. Returns shape_id.

    args is stored as-received (already JSON-safe) — same "raw request shape,
    not a resolved Python object graph" convention save_pattern_module uses,
    so embedded Randomizer/ReactiveInput/Calculation dicts ride along in
    args_json unchanged, per §0/§3's "these are values, not entities" rule.

    project_id (§4/0002_projects.sql) is optional/nullable. layer_id
    (0005_layers.sql) is the more specific home when the caller has one --
    "save it to the layer, and the layer to the project" per the user's own
    preference over project_id alone.

    group_color_rule/resolved_colors (0008_smart_shape_group_colors.sql, Phase 5 of the
    per-polygon color/optimization architecture) ride the SAME save path as everything else here --
    None (the default) means "no color rule", stored as a real SQL NULL rather than the string
    "null", so a plain shape's row stays exactly as small as before this phase.

    bbox (0009_shape_bbox.sql) -- same convention as `save_dumb_shape`'s own `bbox` param, see
    that function's doc comment.
    """
    conn.execute(
        """
        INSERT INTO smart_shapes (id, label, func, path, seed, args_json, project_id, layer_id,
                                   group_color_rule_json, resolved_colors_json, bbox_json, extras_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
            label=excluded.label, func=excluded.func, path=excluded.path,
            seed=excluded.seed, args_json=excluded.args_json, project_id=excluded.project_id,
            layer_id=excluded.layer_id, group_color_rule_json=excluded.group_color_rule_json,
            resolved_colors_json=excluded.resolved_colors_json, bbox_json=excluded.bbox_json,
            extras_json=excluded.extras_json, updated_at=datetime('now'), deleted_at=NULL
        """,
        (
            shape_id, label, func, path, seed, json.dumps(args), project_id, layer_id,
            json.dumps(group_color_rule) if group_color_rule is not None else None,
            json.dumps(resolved_colors) if resolved_colors is not None else None,
            json.dumps(bbox) if bbox is not None else None,
            _extras_in(extras),
        ),
    )
    conn.commit()
    if project_id is not None:
        link_project_resource(conn, project_id=project_id, resource_type='smart_shape', resource_id=shape_id)
    return shape_id


def get_smart_shape(conn: sqlite3.Connection, shape_id: str) -> Optional[dict]:
    row = conn.execute('SELECT * FROM smart_shapes WHERE id = ?', (shape_id,)).fetchone()
    if row is None:
        return None
    d = dict(row)
    d['args'] = json.loads(d.pop('args_json'))
    d['group_color_rule'] = json.loads(d.pop('group_color_rule_json')) if d.get('group_color_rule_json') else None
    d['resolved_colors'] = json.loads(d.pop('resolved_colors_json')) if d.get('resolved_colors_json') else None
    d['bbox'] = json.loads(d.pop('bbox_json')) if d.get('bbox_json') else None
    return _extras_out(d)


# ---------------------------------------------------------------------------
# shape_modules (§1.3) — same "Prioritized next-session list" #2 item.
# ---------------------------------------------------------------------------

def save_shape_module(
    conn: sqlite3.Connection,
    *,
    module_id: str,
    label: Optional[str] = None,
    operation: str = 'simplify',
    path: Optional[str] = None,
    seed: Optional[int] = None,
    args: Optional[list] = None,
    kwargs: Optional[dict] = None,
    shape_ref: Any = None,
    skeleton_ref: Any = None,
    project_id: Optional[str] = None,
    layer_id: Optional[str] = None,
    chain_node: Any = None,
    leaf_shapes: Optional[dict] = None,
    bbox: Optional[dict] = None,
    extras: Optional[dict] = None,
) -> str:
    """Insert-or-replace a shape_modules row. Returns module_id.

    shape_ref/skeleton_ref are stored as-received JSON (e.g.
    {"type": "shape_module"|"smart_shape"|"dumb_shape", "id": "..."}) per the
    0001_init.sql column comments — they are NOT SQL foreign keys (a leaf can
    be a dumb shape with no row of its own), the actual graph edge lives in
    `dependencies` instead. Call save_shape_module_dependencies alongside this
    to record that edge — this function only writes the module's own row.

    project_id (§4/0002_projects.sql) and layer_id (0005_layers.sql) are both
    optional/nullable; layer_id is the more specific home when present.

    chain_node/leaf_shapes (0006_shape_module_recipe.sql) are the actual
    regeneratable recipe -- see that migration's own comment for why this,
    not a generalized recursive dependency graph, is what's stored: the
    frontend's ChainNodeData is already fully self-contained recursively
    (every nested op's secondaryInput is a complete ChainNodeData), so the
    only external data needed is the resolved leaf shapes it references by
    id (each either {geom: rings} or {origin: {...}}), matching exactly what
    POST /api/chain/execute already expects for its own `shapes` field. Both
    optional/nullable -- a module saved without them round-trips its
    args/kwargs/shape_ref as before but can't be rebuilt into fresh geometry.
    """
    conn.execute(
        """
        INSERT INTO shape_modules (
            id, label, operation, path, seed, args_json, kwargs_json,
            shape_ref_json, skeleton_ref_json, project_id, layer_id,
            chain_node_json, leaf_shapes_json, bbox_json, extras_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
            label=excluded.label, operation=excluded.operation, path=excluded.path,
            seed=excluded.seed, args_json=excluded.args_json, kwargs_json=excluded.kwargs_json,
            shape_ref_json=excluded.shape_ref_json, skeleton_ref_json=excluded.skeleton_ref_json,
            project_id=excluded.project_id, layer_id=excluded.layer_id,
            chain_node_json=excluded.chain_node_json, leaf_shapes_json=excluded.leaf_shapes_json,
            bbox_json=excluded.bbox_json, extras_json=excluded.extras_json,
            updated_at=datetime('now'), deleted_at=NULL
        """,
        (
            module_id, label, operation, path, seed,
            json.dumps(args if args is not None else []),
            json.dumps(kwargs if kwargs is not None else {}),
            json.dumps(shape_ref) if shape_ref is not None else None,
            json.dumps(skeleton_ref) if skeleton_ref is not None else None,
            project_id, layer_id,
            json.dumps(chain_node) if chain_node is not None else None,
            json.dumps(leaf_shapes) if leaf_shapes is not None else None,
            json.dumps(bbox) if bbox is not None else None,
            _extras_in(extras),
        ),
    )
    conn.commit()
    if project_id is not None:
        link_project_resource(conn, project_id=project_id, resource_type='shape_module', resource_id=module_id)
    return module_id


def get_shape_module(conn: sqlite3.Connection, module_id: str) -> Optional[dict]:
    row = conn.execute('SELECT * FROM shape_modules WHERE id = ?', (module_id,)).fetchone()
    if row is None:
        return None
    d = dict(row)
    d['args'] = json.loads(d.pop('args_json'))
    d['kwargs'] = json.loads(d.pop('kwargs_json'))
    shape_ref_raw = d.pop('shape_ref_json')
    skeleton_ref_raw = d.pop('skeleton_ref_json')
    d['shape_ref'] = json.loads(shape_ref_raw) if shape_ref_raw is not None else None
    d['skeleton_ref'] = json.loads(skeleton_ref_raw) if skeleton_ref_raw is not None else None
    chain_node_raw = d.pop('chain_node_json')
    leaf_shapes_raw = d.pop('leaf_shapes_json')
    d['chain_node'] = json.loads(chain_node_raw) if chain_node_raw is not None else None
    d['leaf_shapes'] = json.loads(leaf_shapes_raw) if leaf_shapes_raw is not None else None
    bbox_raw = d.pop('bbox_json')
    d['bbox'] = json.loads(bbox_raw) if bbox_raw is not None else None
    return _extras_out(d)


def save_shape_module_dependencies(conn: sqlite3.Connection, module_id: str, refs: list):
    """Record one dependencies edge per nested reference a shape_module holds
    (its `.shape`, `.skeleton`, and any nested shape refs found in args/kwargs
    for binary ops). Mirrors save_pattern_dependencies' idempotent
    delete-then-insert pattern — old edges for this module are replaced, not
    accumulated, on every call.

    refs: list of {"id": <referenced row id>, "type": <dependency_type suffix,
    e.g. "shape", "skeleton", "args">}. dependency_type is stored as
    "shape_module.<type>" to match save_pattern_dependencies'
    "pattern_module.face_element" naming convention.
    """
    conn.execute("DELETE FROM dependencies WHERE dependent_id = ? AND dependency_type LIKE 'shape_module.%'",
                 (module_id,))
    seen = set()
    for ref in refs:
        ref_id = ref.get('id')
        ref_type = ref.get('type')
        if ref_id is None or ref_type is None:
            continue
        key = (ref_id, ref_type)
        if key in seen:
            continue
        seen.add(key)
        conn.execute(
            """
            INSERT OR IGNORE INTO dependencies (dependent_id, dependency_id, dependency_type)
            VALUES (?, ?, ?)
            """,
            (module_id, str(ref_id), f'shape_module.{ref_type}'),
        )
    conn.commit()


# ---------------------------------------------------------------------------
# presets (§1.11) — ROADMAP_DATABASE.md "Prioritized next-session list" #7.
# Schema mirrors SmartShapeForm.tsx's frontend `Preset` type field-for-field
# ({id, name, shapeName, args, modes}) so a future migration off localStorage
# is a straight mapping, not a redesign.
# ---------------------------------------------------------------------------

def save_preset(
    conn: sqlite3.Connection,
    *,
    preset_id: str,
    name: str,
    shape_name: str,
    args: dict,
    modes: Optional[dict] = None,
    project_id: Optional[str] = None,
) -> str:
    """Insert-or-replace a presets row. Returns preset_id."""
    conn.execute(
        """
        INSERT INTO presets (id, name, shape_name, args_json, modes_json, project_id, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
            name=excluded.name, shape_name=excluded.shape_name, args_json=excluded.args_json,
            modes_json=excluded.modes_json, project_id=excluded.project_id, updated_at=datetime('now')
        """,
        (
            preset_id, name, shape_name, json.dumps(args),
            json.dumps(modes) if modes is not None else None,
            project_id,
        ),
    )
    conn.commit()
    return preset_id


def get_preset(conn: sqlite3.Connection, preset_id: str) -> Optional[dict]:
    row = conn.execute('SELECT * FROM presets WHERE id = ?', (preset_id,)).fetchone()
    if row is None:
        return None
    d = dict(row)
    d['args'] = json.loads(d.pop('args_json'))
    modes_raw = d.pop('modes_json')
    d['modes'] = json.loads(modes_raw) if modes_raw is not None else None
    return d


def list_presets(conn: sqlite3.Connection, *, shape_name: Optional[str] = None, project_id: Optional[str] = None) -> list:
    """List presets, optionally filtered by shape_name and/or project_id (matches
    SmartShapeForm.tsx's own search/filter UI — filtering by shape is the common case)."""
    query = 'SELECT * FROM presets WHERE 1=1'
    params: list = []
    if shape_name is not None:
        query += ' AND shape_name = ?'
        params.append(shape_name)
    if project_id is not None:
        query += ' AND project_id = ?'
        params.append(project_id)
    query += ' ORDER BY updated_at DESC'
    rows = conn.execute(query, params).fetchall()
    result = []
    for row in rows:
        d = dict(row)
        d['args'] = json.loads(d.pop('args_json'))
        modes_raw = d.pop('modes_json')
        d['modes'] = json.loads(modes_raw) if modes_raw is not None else None
        result.append(d)
    return result


def delete_preset(conn: sqlite3.Connection, preset_id: str) -> bool:
    cur = conn.execute('DELETE FROM presets WHERE id = ?', (preset_id,))
    conn.commit()
    return cur.rowcount > 0


# ---------------------------------------------------------------------------
# layers / dumb_shapes / lattices (0005_layers.sql) -- "everything on canvas"
# persistence: a project owns layers, a layer owns shapes (dumb_shapes,
# lattices, and now-layer-scoped smart_shapes/shape_modules via their own
# layer_id column). Mirrors the smart_shapes/shape_modules helper shape
# (insert-or-replace + JSON-column round trip) throughout for consistency.
# ---------------------------------------------------------------------------

def save_layer(
    conn: sqlite3.Connection,
    *,
    layer_id: str,
    project_id: str,
    kind: str,
    name: str,
    position: int = 0,
    visible: bool = True,
    opacity: float = 1.0,
    props: Optional[dict] = None,
) -> str:
    """Insert-or-replace a layers row. Returns layer_id.

    kind: 'shapes' | 'image'. props is the kind-specific volatile bag (color/
    opacity extras for a shapes layer; svgX/Y/W/H/rotation/dataUrl for an
    image layer) -- stored as-received, not validated against kind here.
    """
    conn.execute(
        """
        INSERT INTO layers (id, project_id, kind, name, position, visible, opacity, props_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
            project_id=excluded.project_id, kind=excluded.kind, name=excluded.name,
            position=excluded.position, visible=excluded.visible, opacity=excluded.opacity,
            props_json=excluded.props_json, updated_at=datetime('now'), deleted_at=NULL
        """,
        (layer_id, project_id, kind, name, position, 1 if visible else 0, opacity, json.dumps(props or {})),
    )
    conn.commit()
    return layer_id


def get_layer(conn: sqlite3.Connection, layer_id: str) -> Optional[dict]:
    row = conn.execute('SELECT * FROM layers WHERE id = ?', (layer_id,)).fetchone()
    if row is None:
        return None
    d = dict(row)
    d['visible'] = bool(d['visible'])
    d['props'] = json.loads(d.pop('props_json'))
    return d


def list_layers(conn: sqlite3.Connection, project_id: str) -> list:
    """Every non-deleted layer in a project, in canvas z-order (position)."""
    rows = conn.execute(
        'SELECT * FROM layers WHERE project_id = ? AND deleted_at IS NULL ORDER BY position',
        (project_id,),
    ).fetchall()
    result = []
    for row in rows:
        d = dict(row)
        d['visible'] = bool(d['visible'])
        d['props'] = json.loads(d.pop('props_json'))
        result.append(d)
    return result


def delete_layer(conn: sqlite3.Connection, layer_id: str) -> bool:
    """Soft-deletes a layer and everything on it (dumb_shapes/lattices/
    layer-scoped smart_shapes/shape_modules) in one step -- unlike
    delete_project()'s cascade, a layer's contents aren't shared across
    layers the way a resource can be shared across projects, so there's no
    "is this still referenced elsewhere" check to make first, just a direct
    soft-delete of the layer plus everything with a matching layer_id."""
    now_clause = "deleted_at = datetime('now')"
    for table in ('dumb_shapes', 'lattices', 'smart_shapes', 'shape_modules'):
        conn.execute(f"UPDATE {table} SET {now_clause} WHERE layer_id = ? AND deleted_at IS NULL", (layer_id,))
    cur = conn.execute(f"UPDATE layers SET {now_clause} WHERE id = ? AND deleted_at IS NULL", (layer_id,))
    conn.commit()
    return cur.rowcount > 0


def save_dumb_shape(
    conn: sqlite3.Connection,
    *,
    shape_id: str,
    layer_id: str,
    rings: list,
    label: Optional[str] = None,
    style_override: Optional[dict] = None,
    bbox: Optional[dict] = None,
    extras: Optional[dict] = None,
) -> str:
    """Insert-or-replace a dumb_shapes row. Returns shape_id.

    rings is ShapeRings' own shape: [{"exterior": [[x,y],...], "holes": [[[x,y],...],...]}, ...] --
    stored as-received JSON, geometry is the only source of truth for a dumb shape (§1.1), no
    recipe to keep in sync with it.

    bbox (0009_shape_bbox.sql, direct ask: "store for each shape what its bounds are... store it
    to the database aswell") -- {"minX":.., "maxX":.., "minY":.., "maxY":..}, the frontend's own
    already-computed value (`getShapeBoundingBox`), passed through as-received like every other
    volatile JSON bag here rather than recomputed server-side. None (the default/older rows) means
    "not stored" -- the frontend recomputes locally on load in that case, same as before this
    migration existed.
    """
    conn.execute(
        """
        INSERT INTO dumb_shapes (id, layer_id, label, rings_json, style_override_json, bbox_json, extras_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
            layer_id=excluded.layer_id, label=excluded.label, rings_json=excluded.rings_json,
            style_override_json=excluded.style_override_json, bbox_json=excluded.bbox_json,
            extras_json=excluded.extras_json, updated_at=datetime('now'), deleted_at=NULL
        """,
        (
            shape_id, layer_id, label, json.dumps(rings),
            json.dumps(style_override) if style_override is not None else None,
            json.dumps(bbox) if bbox is not None else None,
            _extras_in(extras),
        ),
    )
    conn.commit()
    return shape_id


def get_dumb_shape(conn: sqlite3.Connection, shape_id: str) -> Optional[dict]:
    row = conn.execute('SELECT * FROM dumb_shapes WHERE id = ?', (shape_id,)).fetchone()
    if row is None:
        return None
    d = dict(row)
    d['rings'] = json.loads(d.pop('rings_json'))
    style_raw = d.pop('style_override_json')
    d['style_override'] = json.loads(style_raw) if style_raw is not None else None
    bbox_raw = d.pop('bbox_json')
    d['bbox'] = json.loads(bbox_raw) if bbox_raw is not None else None
    return _extras_out(d)


def list_dumb_shapes(conn: sqlite3.Connection, layer_id: str) -> list:
    rows = conn.execute(
        'SELECT * FROM dumb_shapes WHERE layer_id = ? AND deleted_at IS NULL ORDER BY created_at',
        (layer_id,),
    ).fetchall()
    result = []
    for row in rows:
        d = dict(row)
        d['rings'] = json.loads(d.pop('rings_json'))
        style_raw = d.pop('style_override_json')
        d['style_override'] = json.loads(style_raw) if style_raw is not None else None
        bbox_raw = d.pop('bbox_json')
        d['bbox'] = json.loads(bbox_raw) if bbox_raw is not None else None
        result.append(_extras_out(d))
    return result


def save_lattice(
    conn: sqlite3.Connection,
    *,
    lattice_id: str,
    layer_id: str,
    func: str,
    args: dict,
    label: Optional[str] = None,
    center_only: bool = False,
    extras: Optional[dict] = None,
) -> str:
    """Insert-or-replace a lattices row (a Lattice-tab insertion specifically
    -- see 0005_layers.sql's own comment for why this is a separate table
    from smart_shapes rather than a shared one with a source flag). Returns
    lattice_id."""
    conn.execute(
        """
        INSERT INTO lattices (id, layer_id, label, func, args_json, center_only, extras_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
            layer_id=excluded.layer_id, label=excluded.label, func=excluded.func,
            args_json=excluded.args_json, center_only=excluded.center_only, extras_json=excluded.extras_json,
            updated_at=datetime('now'), deleted_at=NULL
        """,
        (lattice_id, layer_id, label, func, json.dumps(args), 1 if center_only else 0, _extras_in(extras)),
    )
    conn.commit()
    return lattice_id


def get_lattice(conn: sqlite3.Connection, lattice_id: str) -> Optional[dict]:
    row = conn.execute('SELECT * FROM lattices WHERE id = ?', (lattice_id,)).fetchone()
    if row is None:
        return None
    d = dict(row)
    d['args'] = json.loads(d.pop('args_json'))
    d['center_only'] = bool(d['center_only'])
    return _extras_out(d)


def list_lattices(conn: sqlite3.Connection, layer_id: str) -> list:
    rows = conn.execute(
        'SELECT * FROM lattices WHERE layer_id = ? AND deleted_at IS NULL ORDER BY created_at',
        (layer_id,),
    ).fetchall()
    result = []
    for row in rows:
        d = dict(row)
        d['args'] = json.loads(d.pop('args_json'))
        d['center_only'] = bool(d['center_only'])
        result.append(_extras_out(d))
    return result


def save_channel(
    conn: sqlite3.Connection,
    *,
    channel_id: str,
    project_id: str,
    name: str,
    kind: str,
    data: dict,
) -> str:
    """Insert-or-replace a channels row. Returns channel_id. `data` is the kind-specific payload
    (distribution/source/bounds+objective/value+min+max -- see types.ts's AnyChannel), stored
    whole as JSON, same one-JSON-bag convention as dumb_shapes.rings_json/layers.props_json."""
    conn.execute(
        """
        INSERT INTO channels (id, project_id, name, kind, data_json, updated_at)
        VALUES (?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
            name=excluded.name, kind=excluded.kind, data_json=excluded.data_json,
            updated_at=datetime('now')
        """,
        (channel_id, project_id, name, kind, json.dumps(data)),
    )
    conn.commit()
    return channel_id


def list_channels_for_project(conn: sqlite3.Connection, project_id: str) -> list:
    rows = conn.execute(
        'SELECT * FROM channels WHERE project_id = ? AND deleted_at IS NULL ORDER BY created_at',
        (project_id,),
    ).fetchall()
    result = []
    for row in rows:
        d = dict(row)
        data = json.loads(d.pop('data_json'))
        # Reconstruct the frontend's AnyChannel shape directly (id/name/kind at top level, the
        # kind-specific fields spread in) rather than leaving `data` as a nested sub-object --
        # matches types.ts's RandomChannel/ReactiveChannel/OptimizingChannel/ManualChannel shape
        # exactly, so the frontend can use a loaded channel with zero translation.
        result.append({'id': d['id'], 'name': d['name'], 'kind': d['kind'], **data})
    return result


def save_autosave(conn: sqlite3.Connection, project_id: str, snapshot: dict) -> str:
    """Insert-or-replace the project's autosave (0011_project_autosaves.sql): the raw save payload as one JSON blob, saved_at = now
    (UTC, same text format as projects.updated_at, so the two compare as strings). Returns saved_at."""
    conn.execute(
        """
        INSERT INTO project_autosaves (project_id, snapshot_json, saved_at) VALUES (?, ?, datetime('now'))
        ON CONFLICT(project_id) DO UPDATE SET snapshot_json=excluded.snapshot_json, saved_at=datetime('now')
        """,
        (project_id, json.dumps(snapshot)),
    )
    conn.commit()
    return conn.execute('SELECT saved_at FROM project_autosaves WHERE project_id = ?', (project_id,)).fetchone()['saved_at']


def get_autosave_info(conn: sqlite3.Connection, project_id: str) -> Optional[dict]:
    """{'saved_at'} of the project's autosave without loading the blob, or None."""
    row = conn.execute('SELECT saved_at FROM project_autosaves WHERE project_id = ?', (project_id,)).fetchone()
    return {'saved_at': row['saved_at']} if row else None


def delete_autosave(conn: sqlite3.Connection, project_id: str) -> bool:
    cur = conn.execute('DELETE FROM project_autosaves WHERE project_id = ?', (project_id,))
    conn.commit()
    return cur.rowcount > 0


def get_autosave_snapshot(conn: sqlite3.Connection, project_id: str) -> Optional[dict]:
    """The autosave in the SAME shape `get_project_snapshot` returns (what the frontend's Open reads): the stored save payload
    re-keyed ({project, layers[{id, ...}], channels}), plus 'saved_at'. None when there is no autosave."""
    row = conn.execute('SELECT snapshot_json, saved_at FROM project_autosaves WHERE project_id = ?', (project_id,)).fetchone()
    if row is None:
        return None
    payload = json.loads(row['snapshot_json'])
    layers = [{**layer, 'id': layer['layer_id']} for layer in payload.get('layers', [])]
    return {
        'project': {'id': project_id, 'name': payload.get('name', 'Untitled'), 'props': payload.get('props') or {}, 'updated_at': row['saved_at']},
        'layers': layers,
        'channels': payload.get('channels', {}) or {},
        'saved_at': row['saved_at'],
    }


def get_project_snapshot(conn: sqlite3.Connection, project_id: str) -> dict:
    """Everything needed to rebuild a project's canvas: every layer, and every
    dumb_shape/lattice/layer-scoped-smart_shape/layer-scoped-shape_module on
    each one, in layer z-order. This is the "Open Project" read -- the single
    call a future load route/frontend needs, rather than N+1 separate calls
    per layer. Deleted (soft-deleted) rows are excluded throughout."""
    layers = list_layers(conn, project_id)
    for layer in layers:
        layer_id = layer['id']
        # Each helper's row dict comes back keyed 'id' (raw `SELECT * FROM <table>`) -- rekey to
        # the shape_id/lattice_id/module_id contract documented above (and expected by the
        # frontend's openProjectFromBackend) so ids round-trip instead of reading as undefined.
        layer['dumb_shapes'] = [{**d, 'shape_id': d.pop('id')} for d in list_dumb_shapes(conn, layer_id)]
        layer['lattices'] = [{**d, 'lattice_id': d.pop('id')} for d in list_lattices(conn, layer_id)]
        layer['smart_shapes'] = [
            {**d, 'shape_id': d.pop('id')}
            for d in (
                get_smart_shape(conn, r['id'])
                for r in conn.execute(
                    'SELECT id FROM smart_shapes WHERE layer_id = ? AND deleted_at IS NULL', (layer_id,)
                ).fetchall()
            )
        ]
        layer['shape_modules'] = [
            {**d, 'module_id': d.pop('id')}
            for d in (
                get_shape_module(conn, r['id'])
                for r in conn.execute(
                    'SELECT id FROM shape_modules WHERE layer_id = ? AND deleted_at IS NULL', (layer_id,)
                ).fetchall()
            )
        ]
    channels = {c['id']: c for c in list_channels_for_project(conn, project_id)}
    return {'project': get_project(conn, project_id), 'layers': layers, 'channels': channels}


def save_project_snapshot(conn: sqlite3.Connection, snapshot: dict) -> str:
    """The "Save Project" write -- inverse of get_project_snapshot(): takes a
    full nested payload (project meta + every layer + everything on each
    layer) and persists all of it in one call, rather than making the
    frontend/route issue one request per shape. Expected shape:

        {
          "project_id": str, "name": str, "props": dict (optional),
          "channels": {channel_id: {"id", "name", "kind", ...kind-specific fields}, ...} (optional,
                       item 41 -- project-scoped, reconciled independently of layers below),
          "layers": [
            {
              "layer_id": str, "kind": "shapes"|"image", "name": str,
              "position": int, "visible": bool (optional), "opacity": float (optional),
              "props": dict (optional),
              "dumb_shapes": [{"shape_id", "rings", "label"?, "style_override"?, "bbox"?}, ...],
              "lattices": [{"lattice_id", "func", "args", "label"?, "center_only"?}, ...],
              "smart_shapes": [{"shape_id", "func", "args", "label"?, "path"?, "seed"?, "bbox"?}, ...],
              "shape_modules": [{"module_id", "operation"?, "path"?, "seed"?, "args"?, "kwargs"?,
                                  "shape_ref"?, "skeleton_ref"?, "bbox"?}, ...]
            }, ...
          ]
        }

    Every nested list is optional (an empty/omitted list is a no-op for that
    category, not an error) -- a caller saving only shapes-layer content
    doesn't need to pass empty lattices/smart_shapes arrays. Returns the
    project_id.

    RECONCILES deletions (confirmed, real bug -- previously this docstring
    said the opposite and left it as "a separate concern, not attempted
    here": deleting a layer on canvas, saving, then reloading the project
    brought the deleted layer right back, since nothing ever told the
    backend it was gone -- the frontend has no per-layer delete call at all,
    only this full-snapshot save). This function IS the full snapshot, so it
    now soft-deletes whatever used to exist for this project/layer but isn't
    in the payload anymore: any layer under `project_id` not present in
    `snapshot['layers']` is soft-deleted via `delete_layer()` (which already
    cascades to that layer's own dumb_shapes/lattices/smart_shapes/
    shape_modules); within each surviving layer, any dumb_shape/lattice/
    smart_shape/shape_module row still attached to that `layer_id` but not
    present in this save's own list for it is soft-deleted the same way.
    """
    project_id = snapshot['project_id']
    save_project(conn, project_id=project_id, name=snapshot.get('name', 'Untitled'), props=snapshot.get('props'))

    # Channels (item 41) -- project-scoped, not layer-scoped, so saved/reconciled independently of
    # the layers loop below. `snapshot['channels']` is a {id: AnyChannel} dict (frontend's own
    # Zustand shape, matching what get_project_snapshot returns) -- id/name/kind are pulled out to
    # their own columns, everything else in the channel object is the kind-specific `data` bag.
    channels_in = snapshot.get('channels', {}) or {}
    for channel_id, channel in channels_in.items():
        data = {k: v for k, v in channel.items() if k not in ('id', 'name', 'kind')}
        save_channel(conn, channel_id=channel_id, project_id=project_id, name=channel['name'], kind=channel['kind'], data=data)
    _reconcile_deleted_rows_by_project(conn, 'channels', project_id, set(channels_in.keys()))

    kept_layer_ids = {layer['layer_id'] for layer in snapshot.get('layers', [])}
    existing_layer_ids = {
        row[0] for row in conn.execute(
            'SELECT id FROM layers WHERE project_id = ? AND deleted_at IS NULL', (project_id,),
        ).fetchall()
    }
    for stale_layer_id in existing_layer_ids - kept_layer_ids:
        delete_layer(conn, stale_layer_id)

    for layer in snapshot.get('layers', []):
        layer_id = layer['layer_id']
        save_layer(
            conn, layer_id=layer_id, project_id=project_id, kind=layer['kind'], name=layer['name'],
            position=layer.get('position', 0), visible=layer.get('visible', True),
            opacity=layer.get('opacity', 1.0), props=layer.get('props'),
        )
        for ds in layer.get('dumb_shapes', []):
            save_dumb_shape(
                conn, shape_id=ds['shape_id'], layer_id=layer_id, rings=ds['rings'],
                label=ds.get('label'), style_override=ds.get('style_override'), bbox=ds.get('bbox'),
                extras=ds.get('extras'),
            )
        _reconcile_deleted_rows(conn, 'dumb_shapes', layer_id, {ds['shape_id'] for ds in layer.get('dumb_shapes', [])})

        for lat in layer.get('lattices', []):
            save_lattice(
                conn, lattice_id=lat['lattice_id'], layer_id=layer_id, func=lat['func'],
                args=lat.get('args', {}), label=lat.get('label'), center_only=lat.get('center_only', False),
                extras=lat.get('extras'),
            )
        _reconcile_deleted_rows(conn, 'lattices', layer_id, {lat['lattice_id'] for lat in layer.get('lattices', [])})

        for ss in layer.get('smart_shapes', []):
            save_smart_shape(
                conn, shape_id=ss['shape_id'], func=ss['func'], args=ss.get('args', {}),
                label=ss.get('label'), path=ss.get('path'), seed=ss.get('seed'),
                project_id=project_id, layer_id=layer_id,
                group_color_rule=ss.get('group_color_rule'), resolved_colors=ss.get('resolved_colors'),
                bbox=ss.get('bbox'), extras=ss.get('extras'),
            )
        _reconcile_deleted_rows(conn, 'smart_shapes', layer_id, {ss['shape_id'] for ss in layer.get('smart_shapes', [])})

        for sm in layer.get('shape_modules', []):
            save_shape_module(
                conn, module_id=sm['module_id'], label=sm.get('label'),
                operation=sm.get('operation', 'simplify'), path=sm.get('path'), seed=sm.get('seed'),
                args=sm.get('args'), kwargs=sm.get('kwargs'),
                shape_ref=sm.get('shape_ref'), skeleton_ref=sm.get('skeleton_ref'),
                project_id=project_id, layer_id=layer_id,
                chain_node=sm.get('chain_node'), leaf_shapes=sm.get('leaf_shapes'),
                bbox=sm.get('bbox'), extras=sm.get('extras'),
            )
        _reconcile_deleted_rows(conn, 'shape_modules', layer_id, {sm['module_id'] for sm in layer.get('shape_modules', [])})

    # A manual save supersedes the autosave: it goes away (it would only be older than what was just saved).
    delete_autosave(conn, project_id)
    return project_id


def _reconcile_deleted_rows_by_project(conn: sqlite3.Connection, table: str, project_id: str, keep_ids: set) -> None:
    """Same reconciliation as _reconcile_deleted_rows below, scoped by project_id instead of
    layer_id -- for project-scoped tables (currently just `channels`, item 41) rather than
    layer-scoped ones (dumb_shapes/lattices/smart_shapes/shape_modules)."""
    if keep_ids:
        placeholders = ','.join('?' for _ in keep_ids)
        conn.execute(
            f"UPDATE {table} SET deleted_at = datetime('now') "
            f"WHERE project_id = ? AND deleted_at IS NULL AND id NOT IN ({placeholders})",
            (project_id, *keep_ids),
        )
    else:
        conn.execute(
            f"UPDATE {table} SET deleted_at = datetime('now') WHERE project_id = ? AND deleted_at IS NULL",
            (project_id,),
        )
    conn.commit()


def _reconcile_deleted_rows(conn: sqlite3.Connection, table: str, layer_id: str, keep_ids: set) -> None:
    """Soft-delete any non-deleted row in `table` still attached to `layer_id` whose id ISN'T in
    `keep_ids` -- the per-layer half of save_project_snapshot()'s deletion reconciliation (a shape
    removed from canvas since the last save shouldn't keep reappearing on load, same bug class as
    a whole deleted layer coming back)."""
    if keep_ids:
        placeholders = ','.join('?' for _ in keep_ids)
        conn.execute(
            f"UPDATE {table} SET deleted_at = datetime('now') "
            f"WHERE layer_id = ? AND deleted_at IS NULL AND id NOT IN ({placeholders})",
            (layer_id, *keep_ids),
        )
    else:
        conn.execute(
            f"UPDATE {table} SET deleted_at = datetime('now') WHERE layer_id = ? AND deleted_at IS NULL",
            (layer_id,),
        )
    conn.commit()


# ---------------------------------------------------------------------------
# global library (0012_library_items.sql): saved shapes and patterns, usable in any project
# ---------------------------------------------------------------------------

def save_library_item(conn: sqlite3.Connection, *, item_id: str, kind: str, name: str, payload: dict) -> str:
    """Insert-or-replace a library item. `kind` is 'shape' or 'pattern'; `payload` is the frontend-owned JSON. Returns item_id."""
    conn.execute(
        """
        INSERT INTO library_items (id, kind, name, payload_json, updated_at)
        VALUES (?, ?, ?, ?, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
            kind=excluded.kind, name=excluded.name, payload_json=excluded.payload_json, updated_at=datetime('now')
        """,
        (item_id, kind, name, json.dumps(payload)),
    )
    conn.commit()
    return item_id


def _library_row_to_dict(row, with_payload: bool = True) -> dict:
    d = dict(row)
    raw = d.pop('payload_json')
    if with_payload:
        d['payload'] = json.loads(raw)
    return d


def get_library_item(conn: sqlite3.Connection, item_id: str) -> Optional[dict]:
    row = conn.execute('SELECT * FROM library_items WHERE id = ?', (item_id,)).fetchone()
    return None if row is None else _library_row_to_dict(row)


def list_library_items(conn: sqlite3.Connection, *, kind: Optional[str] = None) -> list:
    """All items (newest first), optionally of one kind. The payload is included: items are small and the browse UIs need it."""
    if kind is None:
        rows = conn.execute('SELECT * FROM library_items ORDER BY updated_at DESC, rowid DESC').fetchall()
    else:
        rows = conn.execute('SELECT * FROM library_items WHERE kind = ? ORDER BY updated_at DESC, rowid DESC', (kind,)).fetchall()
    return [_library_row_to_dict(r) for r in rows]


def delete_library_item(conn: sqlite3.Connection, item_id: str) -> bool:
    cur = conn.execute('DELETE FROM library_items WHERE id = ?', (item_id,))
    conn.commit()
    return cur.rowcount > 0
