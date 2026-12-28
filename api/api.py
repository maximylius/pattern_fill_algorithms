from flask import Flask, request, jsonify
from flask_cors import CORS
import json
import sys
import os
import locale
import inspect
import traceback
import time
import threading
from functools import wraps
from shapely.geometry import Polygon, MultiPolygon, LineString, Point
from shapely.ops import split as shapely_split
from api.py_patterns.models.shape_operations import (
    ext_buffer, 
    ext_simplify, 
    ext_rotate, 
    ext_scale, 
    ext_skew, 
    ext_translate, 
    ext_affine_transform,
    ext_unary_union, 
    ext_intersection, 
    ext_union, 
    ext_difference, 
    ext_symmetric_difference,
    ext_convex_hull, 
    ext_envelope, 
    ext_buffer_steps, 
    ext_buffered_envelope_steps, 
    ext_MultiPolygon
)
from api.py_patterns.models.context import Context
from api.py_patterns.models.smart_shape import SmartShape
from api.py_patterns.models.shape_module import ShapeModule
from api.py_patterns.models.pattern_module import PatternModule



# Ensure "." is used as decimal separator everywhere
try:
    locale.setlocale(locale.LC_ALL, 'C')
except locale.Error:
    pass

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

app = Flask(__name__)
CORS(app)

from api.routes.mesh import bp as mesh_bp  # noqa: E402
from api.routes.persistence import bp as persistence_bp  # noqa: E402
from api.routes.image import bp as image_bp  # noqa: E402
from api.routes.height_layers import bp as height_layers_bp  # noqa: E402
from api.routes.shapes import bp as shapes_bp  # noqa: E402
from api.routes.smart_shapes_lattice import bp as smart_shapes_lattice_bp  # noqa: E402
from api.routes.chain_pattern import bp as chain_pattern_bp  # noqa: E402
app.register_blueprint(mesh_bp)
app.register_blueprint(persistence_bp)
app.register_blueprint(image_bp)
app.register_blueprint(height_layers_bp)
app.register_blueprint(shapes_bp)
app.register_blueprint(smart_shapes_lattice_bp)
app.register_blueprint(chain_pattern_bp)
# Re-exported: other code does `import api.api as _api` / `from api.api import ...` (channels.py,
# test_structural_grouping.py) and expects these names here.
from api.routes._shared import (  # noqa: E402,F401
    API_ERROR_LOG_PATH,
    API_ERROR_LOG_MAX_LINES,
    _LOG_WRITE_LOCK,
    _append_error_log,
    API_PERF_LOG_PATH,
    API_PERF_LOG_MAX_LINES,
    _append_perf_log,
    _log_perf,
    SHAPE_SCALE,
    geom_to_coords,
    scale_coords,
    rings_to_polygon,
    rings_list_to_geom,
    set_current_channels_registry,
    set_current_penalty_funs_registry_from_request,
    set_current_reference_geoms_registry_from_request,
    set_current_height_layer_registry_from_request,
    DanglingChannelReference,
    apply_classes,
    clean_function_args,
    _flatten_lattice_result,
    _resolve_randomizer_to_native,
    svg_path_to_shapely,
    shapely_to_svg_path,
    _pts_to_geom,
    _COMBINE_OPS,
    _chain_node_to_module_data,
    _build_randomizer_instance,
    _shape_module_data_to_py,
    _eval_chain_node,
)
from api.routes._shared import _append_error_log  # noqa: E402

# ============================================================================
# Daily soft-delete sweep (ROADMAP_DATABASE.md open question 4's answer: "a
# minute after app start up (s.t. there are no lag spikes at loading) [run] a
# query that deletes all entries that are flagged with soft delete since more
# than x days"). delete_project()'s cascade only soft-deletes resources that
# lost their last project link (see api/db/persistence.py); this sweep is
# what actually purges them later, giving a recovery window in between.
#
# Deliberately simple (a self-rescheduling threading.Timer, not a real job
# scheduler dependency) given the app's single-process/single-user dev-server
# scope — this fires once, a minute after the module loads (i.e. app
# startup), then every 24h after that for as long as the process stays up.
# Started unconditionally at import time (module level, not inside
# `if __name__ == '__main__'`) because this app is normally launched via
# `flask run`, which imports this module directly without ever executing
# that guard. Uses the shared default dev database (api/db/app.sqlite) via
# get_db(); a persistence-layer exception here is logged and swallowed, same
# "never take down the app" convention the rolling error log below follows.
_SOFT_DELETE_SWEEP_DELAY_SECONDS = 60
_SOFT_DELETE_SWEEP_INTERVAL_SECONDS = 24 * 60 * 60
_SOFT_DELETE_SWEEP_DAYS = 7


def _run_soft_delete_sweep_and_reschedule():
    try:
        from api.db.connection import get_db
        from api.db.persistence import sweep_soft_deleted
        conn = get_db()
        try:
            purged = sweep_soft_deleted(conn, days=_SOFT_DELETE_SWEEP_DAYS)
            if any(purged.values()):
                print(f"[soft-delete sweep] purged: {purged}")
        finally:
            conn.close()
    except Exception:
        traceback.print_exc()
    finally:
        # Reschedule regardless of success/failure above -- a single bad sweep
        # (e.g. a locked db file) shouldn't permanently stop future ones.
        t = threading.Timer(_SOFT_DELETE_SWEEP_INTERVAL_SECONDS, _run_soft_delete_sweep_and_reschedule)
        t.daemon = True  # never blocks process shutdown
        t.start()


_initial_sweep_timer = threading.Timer(_SOFT_DELETE_SWEEP_DELAY_SECONDS, _run_soft_delete_sweep_and_reschedule)
_initial_sweep_timer.daemon = True
_initial_sweep_timer.start()


@app.after_request
def _log_5xx_responses(response):
    if response.status_code >= 500:
        data = response.get_json(silent=True) or {}
        _append_error_log(
            f"{request.method} {request.path} -> {response.status_code}\n"
            f"{data.get('error', '(no error field in response)')}\n"
            f"{data.get('traceback', '')}"
        )
    return response



# ============================================================================
# Startup warm-up — investigated a reported "first lattice load is very slow,
# then instant" pattern (see api_perf.log breakdown timing on
# generate_lattice_element). Confirmed it's a per-lattice-*type* first-use
# cost (each of the 6 lattice generators pays its own ~50-500ms warm-up the
# first time it actually runs — numpy/Shapely internal caching, not a single
# app-wide import cost), not something fixable with a one-line code change.
# Paying that cost here, once, while the server is starting up (before
# anyone's watching a spinner for it) instead of on a user's first real
# interaction is the practical fix. Runs synchronously so `flask run` isn't
# "ready" until it's done — a few extra seconds at startup, never during use.
# ============================================================================
def _warm_up_lattice_functions():
    try:
        from api.func_interface import get_lattice_function_map
    except Exception:
        return  # import itself failing here just means the real routes will hit it too
    # get_lattice_function_map() keys each function by BOTH display name and Python function
    # name, so dedupe via .values() first — otherwise every lattice warms up twice.
    for func in {*get_lattice_function_map().values()}:
        try:
            func(ncols=3, nrows=3, return_type='multipolygon')
        except Exception:
            pass  # a given lattice rejecting these exact kwargs shouldn't block the others


_warm_up_lattice_functions()

if __name__ == '__main__':
    app.run(debug=True, port=5000)
