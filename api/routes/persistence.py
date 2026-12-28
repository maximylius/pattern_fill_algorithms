"""Saved-recipe, preset and project persistence routes."""
from flask import Blueprint, request, jsonify
from api.py_patterns.models.pattern_module import PatternModule
from api.py_patterns.models.shape_module import ShapeModule
from api.py_patterns.models.smart_shape import SmartShape
import time
import traceback

bp = Blueprint('persistence', __name__)


@bp.route('/api/patterns/<pattern_id>', methods=['GET'])
def get_pattern(pattern_id):
    """
    Reload a previously-saved PatternModule recipe by id (the id returned as
    `pattern_id` from /api/create-pattern).

    Returns the *stored recipe* JSON (lattice shape id, face elements, repetition,
    output-layer assignment, etc.) plus its `dependencies` edges — NOT a rebuilt
    geometry. See api/db/persistence.py's module docstring: full automatic
    rebuild-to-geometry needs lattice-generator params threaded through from the
    frontend, which /api/create-pattern doesn't receive today (it gets already-built
    lattice cell geometry instead). That's a follow-up, not done in this pass.
    """
    import traceback as _tb
    try:
        from api.db.connection import get_db
        from api.db.persistence import get_pattern_module, get_dependencies
        conn = get_db()
        pattern = get_pattern_module(conn, pattern_id)
        if pattern is None:
            conn.close()
            return jsonify({'error': 'Pattern not found.'}), 404
        deps = get_dependencies(conn, pattern_id)
        conn.close()
        return jsonify({'pattern': pattern, 'dependencies': deps})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/smart-shapes/save', methods=['POST'])
def save_smart_shape_route():
    """
    Explicit save of a SmartShape recipe (ROADMAP_DATABASE.md §1.2 / "Prioritized
    next-session list" item 3 — wire the persistence helpers built last session
    into an actual route). Deliberately its OWN dedicated route rather than
    piggybacked onto /api/load-interface/smart-shapes/generate the way
    save_pattern_module rides along inside /api/create-pattern: that generate
    route fires on every live-preview keystroke (SmartShapeForm's debounced
    fetch), not just on a real insert, so auto-persisting there would write a
    DB row per keystroke. A caller (e.g. a future "Save" action) POSTs here only
    when it actually wants a recipe persisted.

    Body: { shape_id, shape_name, args, label?, seed?, path? }
    Returns: { shape_id }
    """
    import traceback as _tb
    try:
        data = request.get_json()
        shape_id = data.get('shape_id')
        shape_name = data.get('shape_name')
        args = data.get('args', {})
        if not shape_id or not shape_name:
            return jsonify({'error': 'shape_id and shape_name are required'}), 400

        from api.db.connection import get_db
        from api.db.persistence import save_smart_shape
        conn = get_db()
        save_smart_shape(
            conn,
            shape_id=shape_id,
            func=shape_name,
            label=data.get('label'),
            path=data.get('path'),
            seed=data.get('seed'),
            args=args,
        )
        conn.close()
        return jsonify({'shape_id': shape_id})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/smart-shapes/<shape_id>', methods=['GET'])
def get_smart_shape_route(shape_id):
    """Reload a previously-saved SmartShape recipe by id (the id passed to
    POST /api/smart-shapes/save). Returns the stored recipe JSON, not rebuilt
    geometry — same "recipe inspection, not auto-rebuild" contract GET
    /api/patterns/<id> already establishes."""
    import traceback as _tb
    try:
        from api.db.connection import get_db
        from api.db.persistence import get_smart_shape
        conn = get_db()
        shape = get_smart_shape(conn, shape_id)
        conn.close()
        if shape is None:
            return jsonify({'error': 'Smart shape not found.'}), 404
        return jsonify({'smart_shape': shape})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/shape-modules/save', methods=['POST'])
def save_shape_module_route():
    """
    Explicit save of a ShapeModule recipe — same rationale as
    /api/smart-shapes/save (dedicated route, not auto-persisted on every
    build/preview call).

    Body: { module_id, label?, operation?, path?, seed?, args?, kwargs?,
            shape_ref?, skeleton_ref?, dependencies? }
    `dependencies`, if given, is a list of {id, type} used to record
    `dependencies` edges for this module's nested references (see
    save_shape_module_dependencies's docstring for the {id, type} shape).
    Returns: { module_id }
    """
    import traceback as _tb
    try:
        data = request.get_json()
        module_id = data.get('module_id')
        if not module_id:
            return jsonify({'error': 'module_id is required'}), 400

        from api.db.connection import get_db
        from api.db.persistence import save_shape_module, save_shape_module_dependencies
        conn = get_db()
        save_shape_module(
            conn,
            module_id=module_id,
            label=data.get('label'),
            operation=data.get('operation', 'simplify'),
            path=data.get('path'),
            seed=data.get('seed'),
            args=data.get('args'),
            kwargs=data.get('kwargs'),
            shape_ref=data.get('shape_ref'),
            skeleton_ref=data.get('skeleton_ref'),
        )
        deps = data.get('dependencies')
        if deps:
            save_shape_module_dependencies(conn, module_id, deps)
        conn.close()
        return jsonify({'module_id': module_id})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/shape-modules/<module_id>', methods=['GET'])
def get_shape_module_route(module_id):
    """Reload a previously-saved ShapeModule recipe by id, plus its
    `dependencies` edges — same "recipe inspection, not auto-rebuild" contract
    as GET /api/patterns/<id> / GET /api/smart-shapes/<id>."""
    import traceback as _tb
    try:
        from api.db.connection import get_db
        from api.db.persistence import get_shape_module, get_dependencies
        conn = get_db()
        module = get_shape_module(conn, module_id)
        if module is None:
            conn.close()
            return jsonify({'error': 'Shape module not found.'}), 404
        deps = get_dependencies(conn, module_id)
        conn.close()
        return jsonify({'shape_module': module, 'dependencies': deps})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/presets/save', methods=['POST'])
def save_preset_route():
    """
    Explicit save of a smart-shape preset (ROADMAP_DATABASE.md §1.11 / "Prioritized
    next-session list" item 7). Schema mirrors the frontend's own `Preset` type
    (SmartShapeForm.tsx) field-for-field — {id, name, shapeName, args, modes} —
    so this is a straight save of what the frontend already builds, not a
    reshaped payload.

    Body: { preset_id, name, shape_name, args, modes?, project_id? }
    Returns: { preset_id }
    """
    import traceback as _tb
    try:
        data = request.get_json()
        preset_id = data.get('preset_id')
        name = data.get('name')
        shape_name = data.get('shape_name')
        if not preset_id or not name or not shape_name:
            return jsonify({'error': 'preset_id, name and shape_name are required'}), 400

        from api.db.connection import get_db
        from api.db.persistence import save_preset
        conn = get_db()
        save_preset(
            conn,
            preset_id=preset_id,
            name=name,
            shape_name=shape_name,
            args=data.get('args', {}),
            modes=data.get('modes'),
            project_id=data.get('project_id'),
        )
        conn.close()
        return jsonify({'preset_id': preset_id})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/presets', methods=['GET'])
def list_presets_route():
    """List presets, optionally filtered by ?shape_name=...&project_id=... (matches
    SmartShapeForm.tsx's own shape-filtered preset dropdown)."""
    import traceback as _tb
    try:
        from api.db.connection import get_db
        from api.db.persistence import list_presets
        conn = get_db()
        presets = list_presets(
            conn,
            shape_name=request.args.get('shape_name'),
            project_id=request.args.get('project_id'),
        )
        conn.close()
        return jsonify({'presets': presets})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/presets/<preset_id>', methods=['GET'])
def get_preset_route(preset_id):
    """Reload a single previously-saved preset by id."""
    import traceback as _tb
    try:
        from api.db.connection import get_db
        from api.db.persistence import get_preset
        conn = get_db()
        preset = get_preset(conn, preset_id)
        conn.close()
        if preset is None:
            return jsonify({'error': 'Preset not found.'}), 404
        return jsonify({'preset': preset})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/presets/<preset_id>', methods=['DELETE'])
def delete_preset_route(preset_id):
    """Delete a single preset by id."""
    import traceback as _tb
    try:
        from api.db.connection import get_db
        from api.db.persistence import delete_preset
        conn = get_db()
        deleted = delete_preset(conn, preset_id)
        conn.close()
        if not deleted:
            return jsonify({'error': 'Preset not found.'}), 404
        return jsonify({'deleted': True})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


# ============================================================================
# Whole-project save/load (0005_layers.sql / ROADMAP_DATABASE.md's File-menu
# follow-up) -- "everything on canvas": layers, and every dumb shape/lattice/
# smart shape/shape module on each one. GET /api/patterns/<id> and the
# smart-shapes/shape-modules routes above return one recipe at a time; these
# two are the "load a whole project in one request" / "save a whole project
# in one request" routes a File-menu Open/Save action needs, rather than
# making the frontend issue one request per shape.
# ============================================================================

@bp.route('/api/projects', methods=['GET'])
def list_projects_route():
    import traceback as _tb
    try:
        from api.db.connection import get_db
        from api.db.persistence import list_projects
        conn = get_db()
        projects = list_projects(conn)
        conn.close()
        return jsonify({'projects': projects})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/projects/<project_id>', methods=['GET'])
def get_project_snapshot_route(project_id):
    """"Open Project" — the full canvas state for one project: every layer,
    and every dumb_shape/lattice/smart_shape/shape_module on it, in z-order.
    Returns recipe JSON as stored, same "inspection/rebuild data, not a
    server-side rebuild" contract as GET /api/patterns/<id>."""
    import traceback as _tb
    try:
        from api.db.connection import get_db
        from api.db.persistence import get_project, get_project_snapshot
        conn = get_db()
        if get_project(conn, project_id) is None:
            conn.close()
            return jsonify({'error': 'Project not found.'}), 404
        snapshot = get_project_snapshot(conn, project_id)
        # When an autosave exists, its time (the manual version's is snapshot['project']['updated_at']) lets the frontend offer the choice.
        from api.db.persistence import get_autosave_info
        snapshot['autosave'] = get_autosave_info(conn, project_id)
        conn.close()
        return jsonify(snapshot)
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/projects/save', methods=['POST'])
def save_project_snapshot_route():
    """"Save Project" / "Save Project As" — persists the whole payload (project
    meta + every layer + everything on each one) in one request. See
    save_project_snapshot()'s own docstring for the exact expected body shape.
    Body must at minimum have {project_id, name}; layers/their contents are
    all optional (an empty project is a valid save). "Save As" is the same
    route with a fresh project_id — no separate endpoint needed."""
    import traceback as _tb
    try:
        data = request.get_json()
        if not data or not data.get('project_id'):
            return jsonify({'error': 'project_id is required'}), 400

        from api.db.connection import get_db
        from api.db.persistence import save_project_snapshot
        conn = get_db()
        project_id = save_project_snapshot(conn, data)
        conn.close()
        return jsonify({'project_id': project_id})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/projects/<project_id>/autosave', methods=['POST'])
def save_autosave_route(project_id):
    """Autosave: the same body as /api/projects/save, kept as the project's autosave (never touching the manual version).
    A manual save of the project deletes it again."""
    import traceback as _tb
    try:
        data = request.get_json()
        if not data:
            return jsonify({'error': 'snapshot is required'}), 400
        from api.db.connection import get_db
        from api.db.persistence import save_autosave
        conn = get_db()
        saved_at = save_autosave(conn, project_id, data)
        conn.close()
        return jsonify({'saved_at': saved_at})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/projects/<project_id>/autosave', methods=['GET'])
def get_autosave_route(project_id):
    """The project's autosave in the shape GET /api/projects/<id> returns, or 404."""
    import traceback as _tb
    try:
        from api.db.connection import get_db
        from api.db.persistence import get_autosave_snapshot
        conn = get_db()
        snapshot = get_autosave_snapshot(conn, project_id)
        conn.close()
        if snapshot is None:
            return jsonify({'error': 'No autosave.'}), 404
        return jsonify(snapshot)
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/projects/<project_id>', methods=['DELETE'])
def delete_project_route(project_id):
    import traceback as _tb
    try:
        from api.db.connection import get_db
        from api.db.persistence import delete_project
        conn = get_db()
        deleted = delete_project(conn, project_id)
        conn.close()
        if not deleted:
            return jsonify({'error': 'Project not found.'}), 404
        return jsonify({'deleted': True})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


# ============================================================================
# Global library (0012_library_items.sql): saved shapes and patterns, usable in any project.
# ============================================================================

@bp.route('/api/library', methods=['GET'])
def list_library_route():
    """All library items (newest first), optionally ?kind=shape|pattern."""
    import traceback as _tb
    try:
        kind = request.args.get('kind')
        if kind not in (None, 'shape', 'pattern'):
            return jsonify({'error': "kind must be 'shape' or 'pattern'"}), 400
        from api.db.connection import get_db
        from api.db.persistence import list_library_items
        conn = get_db()
        items = list_library_items(conn, kind=kind)
        conn.close()
        return jsonify({'items': items})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/library/save', methods=['POST'])
def save_library_item_route():
    """Body: { item_id, kind: 'shape'|'pattern', name, payload }. Returns { item_id }."""
    import traceback as _tb
    try:
        data = request.get_json() or {}
        item_id, kind, name = data.get('item_id'), data.get('kind'), (data.get('name') or '').strip()
        if not item_id or not name or kind not in ('shape', 'pattern'):
            return jsonify({'error': "item_id, name and kind ('shape' or 'pattern') are required"}), 400
        from api.db.connection import get_db
        from api.db.persistence import save_library_item
        conn = get_db()
        save_library_item(conn, item_id=item_id, kind=kind, name=name, payload=data.get('payload') or {})
        conn.close()
        return jsonify({'item_id': item_id})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/library/<item_id>', methods=['GET'])
def get_library_item_route(item_id):
    import traceback as _tb
    try:
        from api.db.connection import get_db
        from api.db.persistence import get_library_item
        conn = get_db()
        item = get_library_item(conn, item_id)
        conn.close()
        if item is None:
            return jsonify({'error': 'Library item not found.'}), 404
        return jsonify({'item': item})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/library/<item_id>', methods=['DELETE'])
def delete_library_item_route(item_id):
    import traceback as _tb
    try:
        from api.db.connection import get_db
        from api.db.persistence import delete_library_item
        conn = get_db()
        deleted = delete_library_item(conn, item_id)
        conn.close()
        if not deleted:
            return jsonify({'error': 'Library item not found.'}), 404
        return jsonify({'deleted': True})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500
