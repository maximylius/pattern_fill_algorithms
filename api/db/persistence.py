"""
Persistence helpers for the vertical slice wired into /api/create-pattern
(save on build, reload via GET /api/patterns/<id>).

Scope/caveat (be honest about what this does and doesn't do yet): what's saved
here is the *request recipe* PatternModule was built from (lattice shape id,
face_element_repetition, output_layer_assignment, proj_meth, seed, etc.) plus
its returned `id` — NOT a fully re-buildable, self-contained recipe. In
particular `lattice_json` today stores the raw lattice-shape id the frontend
sent, not a lattice-generator name + params (per DATABASE_ROADMAP.md §1.4,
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
) -> str:
    """Insert-or-replace a pattern_modules row. Returns pattern_id.

    face_elements is stored as-received (already JSON-safe: dicts describing
    origin type/args, or plain shape ids) — the raw request shape, not a
    resolved Python object graph.
    """
    conn.execute(
        """
        INSERT INTO pattern_modules (
            id, label, seed, proj_meth, repetition_group,
            lattice_json, face_elements_json, face_element_repetition_json,
            output_layer_assignment_json, cell_positions_json, custom_transforms_json,
            alternate, alternate_axis, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
            label=excluded.label, seed=excluded.seed, proj_meth=excluded.proj_meth,
            repetition_group=excluded.repetition_group, lattice_json=excluded.lattice_json,
            face_elements_json=excluded.face_elements_json,
            face_element_repetition_json=excluded.face_element_repetition_json,
            output_layer_assignment_json=excluded.output_layer_assignment_json,
            cell_positions_json=excluded.cell_positions_json,
            custom_transforms_json=excluded.custom_transforms_json,
            alternate=excluded.alternate, alternate_axis=excluded.alternate_axis,
            updated_at=datetime('now')
        """,
        (
            pattern_id, label, seed, proj_meth, repetition_group,
            json.dumps(lattice_ref), json.dumps(face_elements),
            json.dumps(face_element_repetition), json.dumps(output_layer_assignment),
            json.dumps(cell_positions), json.dumps(custom_transforms),
            1 if alternate else 0, alternate_axis,
        ),
    )
    conn.commit()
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
