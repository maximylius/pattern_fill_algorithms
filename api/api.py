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
from shapely.geometry import Polygon, MultiPolygon, LinearRing, LineString, Point
from shapely.ops import split as shapely_split, substring, linemerge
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

# ============================================================================
# Rolling error log — last N lines of every 5xx response, regardless of which
# route produced it. Lets you tail api_errors.log instead of scrolling terminal
# history to find where a given HTTP 500 actually came from.
# ============================================================================
API_ERROR_LOG_PATH = os.path.join(os.path.dirname(__file__), 'api_errors.log')
API_ERROR_LOG_MAX_LINES = 200

# Both rolling logs below do a read-modify-write (read whole file, append, truncate, write whole
# file back) with no OS-level file locking. Werkzeug's dev server can handle requests on multiple
# threads, so two concurrent slow requests hitting this at once could interleave their writes and
# corrupt the file (observed directly: a torn line missing its timestamp prefix). One process-wide
# lock serializes these writes — cheap, and log writes are already rare/small enough that
# serializing them costs nothing measurable.
_LOG_WRITE_LOCK = threading.Lock()


def _append_error_log(text: str) -> None:
    import datetime
    ts = datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    entry_lines = [f'[{ts}] {line}' for line in text.splitlines()] or [f'[{ts}]']
    try:
        with _LOG_WRITE_LOCK:
            existing: list = []
            if os.path.exists(API_ERROR_LOG_PATH):
                with open(API_ERROR_LOG_PATH, 'r', encoding='utf-8') as f:
                    existing = f.read().splitlines()
            lines = (existing + entry_lines)[-API_ERROR_LOG_MAX_LINES:]
            with open(API_ERROR_LOG_PATH, 'w', encoding='utf-8') as f:
                f.write('\n'.join(lines) + '\n')
    except Exception:
        pass  # logging must never break a request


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
# Rolling perf log — round-trip timing for a handful of routes flagged as
# possibly slow (roadmap "App sometimes gets slow/unresponsive"). Not a general
# instrumentation layer, just @_log_perf('label') on the specific routes worth
# watching for now: lattice load, create-pattern, line post-process.
# ============================================================================
API_PERF_LOG_PATH = os.path.join(os.path.dirname(__file__), 'api_perf.log')
API_PERF_LOG_MAX_LINES = 200


def _append_perf_log(text: str) -> None:
    import datetime
    ts = datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    entry = f'[{ts}] {text}'
    try:
        with _LOG_WRITE_LOCK:
            existing: list = []
            if os.path.exists(API_PERF_LOG_PATH):
                with open(API_PERF_LOG_PATH, 'r', encoding='utf-8') as f:
                    existing = f.read().splitlines()
            lines = (existing + [entry])[-API_PERF_LOG_MAX_LINES:]
            with open(API_PERF_LOG_PATH, 'w', encoding='utf-8') as f:
                f.write('\n'.join(lines) + '\n')
    except Exception:
        pass  # logging must never break a request


def _log_perf(label: str):
    """Times the wrapped route, appends to api_perf.log, and — when the response is a JSON
    object — embeds the elapsed ms as `_perf_ms` so the frontend can split round-trip time
    into server-compute vs. network+serialization (see perf.ts's `perfFetch`)."""
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            t0 = time.perf_counter()
            result = fn(*args, **kwargs)
            elapsed_ms = (time.perf_counter() - t0) * 1000
            _append_perf_log(f'{label}: {elapsed_ms:.1f}ms')
            try:
                body, status = (result if isinstance(result, tuple) else (result, 200))[:2]
                data = body.get_json(silent=True)
                if isinstance(data, dict):
                    data['_perf_ms'] = round(elapsed_ms, 1)
                    body.set_data(json.dumps(data))
            except Exception:
                pass  # timing must never break a request
            return result
        return wrapper
    return decorator

# ============================================================================
# Utility Functions
# ============================================================================

# Fixed scale applied when converting Python/Shapely coordinates to SVG units.
# 1 Python unit → SHAPE_SCALE SVG units.  Must match the frontend constant.
SHAPE_SCALE = 1#000

def geom_to_coords(geom):
    """Return [[exterior, hole1, ...], ...] — one sub-list per polygon part."""
    if geom is None or geom.is_empty:
        return []
    if isinstance(geom, MultiPolygon):
        return [
            [list(map(list, p.exterior.coords))] + [list(map(list, h.coords)) for h in p.interiors]
            for p in geom.geoms if not p.is_empty
        ]
    if isinstance(geom, Polygon):
        return [
            [list(map(list, geom.exterior.coords))] + [list(map(list, h.coords)) for h in geom.interiors]
        ]
    return []

def scale_coords(coords):
    """Apply SHAPE_SCALE to every coordinate in a geom_to_coords result."""
    return [[[[x * SHAPE_SCALE, y * SHAPE_SCALE] for x, y in ring]
              for ring in part]
             for part in coords]


def rings_to_polygon(rings):
    """Convert rings {exterior, holes} OR [exterior, hole1, ...] to Shapely Polygon."""
    if not rings:
        return None

    # Handle new format: {exterior: [...], holes: [...]}
    if isinstance(rings, dict):
        exterior = rings.get('exterior', [])
        holes = rings.get('holes', [])
        if not isinstance(exterior, list) or len(exterior) < 3:
            return None
        try:
            p = Polygon(exterior, holes)
            return p.buffer(0) if not p.is_valid else p
        except Exception as e:
            print(f"[DEBUG] Error in rings_to_polygon (dict format): {e}", file=sys.stderr)
            return None

    # Handle old format: [exterior, hole1, ...]
    if isinstance(rings, list) and len(rings) == 0:
        return None
    if not isinstance(rings, list):
        print(f"[DEBUG] Unexpected rings type: {type(rings)}, value: {rings}", file=sys.stderr)
        return None

    exterior = rings[0]
    if not isinstance(exterior, list) or len(exterior) < 3:
        return None
    try:
        holes = rings[1:] if len(rings) > 1 else []
        p = Polygon(exterior, holes)
        return p.buffer(0) if not p.is_valid else p
    except Exception as e:
        print(f"[DEBUG] Error in rings_to_polygon (list format): {e}, rings[0] type: {type(rings[0])}", file=sys.stderr)
        return None

def rings_list_to_geom(rings_list):
    polys = [p for p in (rings_to_polygon(r) for r in rings_list) if p is not None and not p.is_empty]
    if not polys:
        return None
    return polys[0] if len(polys) == 1 else ext_MultiPolygon(polys)


# ROADMAP item 41 (channels): the project's channel registry for the CURRENT request, set by
# whichever route received a `channels` dict alongside shape args -- apply_classes below resolves
# a `{'__channelBinding__': True, 'channelId': ...}` dict against this. Module-level rather than
# threaded through apply_classes' signature (which would mean updating all 7 call sites) since
# it's genuinely request-scoped, single-threaded Flask dev usage, same lightweight-global
# convention this file already uses elsewhere for per-build "current" state (Context's own
# current_cell_index/current_shape_seed are the same idea, just per-Context instead of per-module).
_current_channels_registry: dict = {}

def set_current_channels_registry(channels: dict) -> None:
    global _current_channels_registry
    _current_channels_registry = channels or {}

def set_current_penalty_funs_registry_from_request(data: dict) -> None:
    """Mirrors set_current_channels_registry above, for the optimizer-engine upgrade's
    PenaltyFun registry (channels.py) -- a request carrying `penalty_funs: {id: PenaltyFun-dict}`
    alongside `channels` populates channels.py's own module-level registry so an OptimizerRange's
    `penalty_fun_id` can be resolved by `resolve_optimizing_channel`. No-op (empty registry) for
    any request that doesn't send one, same as channels."""
    from api.py_patterns.models.channels import set_current_penalty_funs_registry
    set_current_penalty_funs_registry(data.get('penalty_funs', {}))

class DanglingChannelReference(Exception):
    """Raised (and caught one call-frame up, never allowed to reach a route's own bare `except`)
    when a `ChannelBinding` wire dict names a `channelId` that isn't in the request's own
    `channels` registry -- e.g. the channel was deleted from the project after a shape's stored
    `origin.args` last referenced it. Every OTHER channel-consuming path in this codebase degrades
    gracefully on a dangling reference (`resolve_group_color_rule`/`resolve_hierarchical_color_rule`
    fall back to `previous`'s last-known value, then flat gray) -- `channel_binding_from_dict`
    itself has no such fallback (it doesn't know what a sensible default color/number would even
    be, out of context), so callers that reach it while just CLEANING/building a shape's args (not
    resolving a value) catch this and drop the one offending param instead, letting the shape
    function's own default apply -- exactly Python's normal missing-kwarg behavior, just reached
    via a caught exception instead of the key never being in the dict to begin with. Confirmed live
    to previously crash the whole `/api/create-pattern` request (a 500, no pattern at all) over a
    single stale channel reference on one face element's one param."""
    pass


def apply_classes(param):
    if isinstance(param, dict):
        if param.get('__channelBinding__'):
            from api.py_patterns.models.channels import channel_binding_from_dict
            try:
                param = channel_binding_from_dict(param, _current_channels_registry)
            except ValueError as e:
                print(f"[apply_classes] dropping param -- {e}", flush=True)
                raise DanglingChannelReference(str(e)) from e
        elif param.get('__reactive__'):
            from api.py_patterns.models.inputs import ReactiveInput
            import inspect
            sig = inspect.signature(ReactiveInput.__init__)
            valid_params = {k for k in sig.parameters if k != 'self'}
            kwargs = {k: apply_classes(v) for k, v in param.items()
                      if not k.startswith('_') and k in valid_params and v is not None}
            param = ReactiveInput(**kwargs)
        # Instantiate Calculation from {"__calculation__": true, "tokens": [...]} dicts
        # (CalcPicker.tsx's CalculationValue). Left unconverted before this fix, the raw dict
        # fell through to the generic recursion branch below and was passed straight into the
        # shape function as-is — e.g. n_rays ending up as a dict, crashing inside cycle_list's
        # `n // len(l)` the moment any numeric param used a calc expression.
        elif param.get('__calculation__'):
            from api.py_patterns.models.inputs import Calculation
            tokens = [apply_classes(t) for t in param.get('tokens', [])]
            param = Calculation(tokens)
        # Instantiate Randomizer from {"__type__": "RandomizerUniform", ...} dicts
        elif '__type__' in param:
            import api.py_patterns.models.randomizer as randomizer
            cls = getattr(randomizer, param['__type__'], None)
            if cls is not None:
                # 'realization' and 'size' are frontend-only fields — never valid Randomizer
                # kwargs. 'size' (a sized list-item randomizer with no stored realization) is
                # handled one level up, in the list branch below, which expands it into `size`
                # independent single instances BEFORE this per-item conversion ever runs — by the
                # time a dict reaches here its own 'size' (if any) is stale and must be dropped,
                # not passed through (the Randomizer class itself has no such constructor param).
                kwargs = {k: apply_classes(v) for k, v in param.items() if not k.startswith('_') and k not in ('realization', 'size') and v is not None and v != ''}
                param = cls(**kwargs)
        elif hasattr(param, 'shapeClass'): # only placeholder code. TODO finish.
            if param['shapeClass'] == 'module-shape':
                from api.py_patterns.models.shape_module import ShapeModule
                param['id']
                param['label']
                param['origin']
                pass
            elif param['shapeClass'] == 'smart-shape':
                from api.py_patterns.models.smart_shape import SmartShape
                param['id']
                param['label']
                param['origin']
                pass
            elif param['shapeClass'] == 'dump-shape':
                param = param['geom']
            else:
                pass
        else:
            # A dangling channel reference nested inside an otherwise-plain dict (e.g. one field
            # of `edge_wiggle`/`ring_wiggle`) drops just that one key -- same "let the function's
            # own default fill in" degrade as clean_function_args' top-level loop, just one level
            # deeper, so one stale reference can't wipe an entire sibling structure.
            cleaned = {}
            for k, v in param.items():
                try:
                    cleaned[k] = apply_classes(v)
                except DanglingChannelReference:
                    continue
            param = cleaned
    elif isinstance(param, list):
        # BUG FIX: a list-typed param's items can be "slot-expanding" wire objects that represent
        # MULTIPLE real values, not one -- `{"__seq__": true, start, stop, num}` (a Seq chip,
        # `ListEditor`/`parameterHelpers.ts::flattenListItems` on the frontend) and a sized
        # Randomizer with no stored realization (`{"__type__": ..., "size": N}`, no `realization`)
        # both need to become N list entries, not one. The naive 1:1 `apply_classes(el)` mapping
        # this replaced left an unrecognized `__seq__` dict untouched (no branch above matches it),
        # passing a raw dict straight into the shape function -- crashed live: circle_sectors.py's
        # `pts[-1] > 0` on an unresolved `rings` entry, `'>' not supported between instances of
        # 'dict' and 'int'`, whenever a chain referenced an origin smart shape whose stored
        # (unflattened) `origin.args` still had a Seq chip in a list param. `SmartShapeForm.tsx`'s
        # OWN preview requests never hit this, since `prepareArgsForApi` already flattens client-
        # side there -- but the RAW, unflattened args are what's persisted on `ShapeRecord.origin`
        # (so re-opening the form still shows the original Seq chip), and that's exactly what a
        # chain/pattern later references as an origin shape's args, with no flattening in between.
        # Mirrors `flattenListItems` exactly so both paths agree on what one Seq/sized-item means.
        expanded = []
        for el in param:
            if isinstance(el, dict) and el.get('__seq__'):
                start, stop, num = el.get('start', 0), el.get('stop', 0), el.get('num', 0)
                if num <= 0:
                    continue
                if num == 1:
                    expanded.append(start)
                else:
                    expanded.extend(round(start + (stop - start) * i / (num - 1), 10) for i in range(num))
            elif (isinstance(el, dict) and '__type__' in el
                  and isinstance(el.get('size'), (int, float)) and el['size'] > 0
                  and el.get('realization') in (None, '')):
                size = int(el['size'])
                rest = {k: v for k, v in el.items() if k != 'size'}
                try:
                    expanded.extend(apply_classes(rest) for _ in range(size))
                except DanglingChannelReference:
                    pass  # drop this slot's copies entirely -- nothing sensible to fall back to
            else:
                # A dangling reference on just ONE list entry drops only that entry, not the
                # whole list -- e.g. `rings: [<good>, <stale channel binding>, <good>]` keeps its
                # other two real values instead of the whole param reverting to its function
                # default (which would silently discard perfectly good sibling entries too).
                try:
                    expanded.append(apply_classes(el))
                except DanglingChannelReference:
                    pass
        param = expanded
    return param

def clean_function_args(func, args, set_plot_false=True):
    """Clean and validate function arguments, handling randomizers, reactive inputs, and skipping invalid types."""
    sig = inspect.signature(func)
    # A dangling channel reference (DanglingChannelReference, see apply_classes) on one param
    # drops just that key -- the shape function's own default takes over, same as if the key had
    # never been in `args` to begin with -- instead of crashing the entire request (found live:
    # a single stale channelId on one face element's one param 500'd all of /api/create-pattern).
    clean_args = {}
    for k, v in args.items():
        if k not in sig.parameters:
            continue
        try:
            clean_args[k] = apply_classes(v)
        except DanglingChannelReference:
            continue
    if set_plot_false and 'plot' in sig.parameters and not 'plot' in clean_args:
        clean_args['plot'] = False
    return clean_args

def _flatten_lattice_result(result):
    """Flatten list[list[Polygon|list[Polygon]]] lattice result to a flat list of Polygons."""
    flat = []
    for row in result:
        for cell in row:
            if isinstance(cell, list):
                flat.extend(p for p in cell if p is not None and not p.is_empty)
            elif cell is not None and not cell.is_empty:
                flat.append(cell)
    return flat



_PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))

@app.route('/api/image/local-file', methods=['GET'])
def serve_local_image():
    path = request.args.get('path', '')
    if not path:
        return jsonify({'error': 'File not found'}), 404
    # Restrict to files inside the project directory (e.g. pattern_pngs/) — this endpoint
    # is unauthenticated, so an arbitrary absolute path would otherwise let any client on
    # the local network read any file the server process can see.
    abs_path = os.path.abspath(path)
    if os.path.commonpath([abs_path, _PROJECT_ROOT]) != _PROJECT_ROOT:
        return jsonify({'error': 'File not found'}), 404
    if not os.path.isfile(abs_path):
        return jsonify({'error': 'File not found'}), 404
    path = abs_path
    import base64
    ext = os.path.splitext(path)[1].lower().lstrip('.')
    mime = {'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'png': 'image/png', 'gif': 'image/gif', 'webp': 'image/webp'}.get(ext, 'image/png')
    with open(path, 'rb') as f:
        b64 = base64.b64encode(f.read()).decode()
    return jsonify({'image': f'data:{mime};base64,{b64}'})


@app.route('/api/image/detect-pattern', methods=['POST'])
def detect_pattern_route():
    """Analyze an uploaded/data-URL image for repeating-lattice candidates. Roadmap LOW item:
    load a pattern picture -> detect likely lattice vectors/type. Autocorrelation-based (cv2/
    scipy/skimage) pipeline in py_patterns/detect_pattern_new.py -- a from-scratch rewrite of the
    original detect_pattern.py's draft pipeline (kept alongside, unused, for reference), with
    per-candidate multi-location reconstruction validation (robust_translation_error/
    validate_lattice) instead of single-point peak correlation. Auto-crop is now a second route
    (see detect_pattern_crop_tile_route below); n_reps_vert/hori bounds and the repetition-pattern
    checklist from the full roadmap spec are still NOT implemented."""
    import base64 as _b64
    try:
        import cv2 as _cv2
        import numpy as _np
        from py_patterns.detect_pattern_new import run_lattice_pipeline, candidates_to_json

        data = request.get_json()
        image_b64 = data.get('image', '')
        if not image_b64:
            return jsonify({'error': 'Missing image'}), 400

        raw = _b64.b64decode(image_b64.split(',')[-1])
        img_arr = _cv2.imdecode(_np.frombuffer(raw, dtype=_np.uint8), _cv2.IMREAD_COLOR)
        if img_arr is None:
            return jsonify({'error': 'Could not decode image'}), 400

        candidates = run_lattice_pipeline(img_arr)
        return jsonify({'candidates': candidates_to_json(candidates)})
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@app.route('/api/image/detect-pattern/crop-tile', methods=['POST'])
def detect_pattern_crop_tile_route():
    """Roadmap LOW item "auto-crop to the minimal repeating extent" -- second slice of Detect
    Pattern, on top of the candidate-ranking route above. Crops the uploaded image down to one
    tile's bounding box for a chosen candidate's v1/v2 vectors (see crop_to_tile's own docstring
    for what "bounding box" means for a sheared/rhombic lattice, and what's NOT attempted here
    -- automatic clean-seam origin search, n_reps_vert/hori bounds, the repetition-pattern
    checklist).

    Request: {image: dataURL, v1: [x,y], v2: [x,y], origin?: [x,y]} (v1/v2 straight from a
    candidate this session's own /api/image/detect-pattern call already returned; origin
    defaults to the image's top-left corner if omitted).

    Response: {image: dataURL} (PNG) of the cropped tile, or {error} if the computed crop region
    is degenerate/off-image.
    """
    import base64 as _b64
    try:
        import cv2 as _cv2
        import numpy as _np
        from py_patterns.detect_pattern_new import crop_to_tile

        data = request.get_json()
        image_b64 = data.get('image', '')
        v1 = data.get('v1')
        v2 = data.get('v2')
        origin = data.get('origin')
        if not image_b64 or not v1 or not v2:
            return jsonify({'error': 'Missing image, v1, or v2'}), 400

        raw = _b64.b64decode(image_b64.split(',')[-1])
        img_arr = _cv2.imdecode(_np.frombuffer(raw, dtype=_np.uint8), _cv2.IMREAD_COLOR)
        if img_arr is None:
            return jsonify({'error': 'Could not decode image'}), 400

        cropped = crop_to_tile(img_arr, v1, v2, origin)
        if cropped is None:
            return jsonify({'error': 'Computed crop region is empty or off-image'}), 400

        ok, buf = _cv2.imencode('.png', cropped)
        if not ok:
            return jsonify({'error': 'Failed to encode cropped tile'}), 500
        cropped_b64 = _b64.b64encode(buf.tobytes()).decode()
        return jsonify({'image': f'data:image/png;base64,{cropped_b64}'})
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@app.route('/api/image/edge-extend', methods=['POST'])
def image_edge_extend_route():
    """ROADMAP item 50: "Pixel Extension / Edge Padding" -- buffer-tool equivalent for image
    layers. Extends the uploaded image outward by `pad_px` on all four sides (BORDER_REPLICATE by
    default; optionally shuffled per-edge for an organic, non-repeating fringe instead of a
    perfectly stretched one -- see `extend_image_edges`'s own docstring).

    Request: {image: dataURL, pad_px: int, shuffle?: bool, seed?: int}
    Response: {image: dataURL} (PNG) of the extended image, new dimensions grown by
    2*pad_px in each axis -- the frontend is responsible for repositioning/resizing the image
    layer's own svgX/svgY/svgW/svgH to keep it centered on the same spot after this grows it.
    """
    import base64 as _b64
    try:
        import cv2 as _cv2
        import numpy as _np
        from py_patterns.image_edge_extend import extend_image_edges

        data = request.get_json()
        image_b64 = data.get('image', '')
        pad_px = data.get('pad_px')
        shuffle = bool(data.get('shuffle', False))
        seed = data.get('seed')
        if not image_b64 or not isinstance(pad_px, (int, float)) or pad_px <= 0:
            return jsonify({'error': 'Missing image or a positive pad_px'}), 400

        raw = _b64.b64decode(image_b64.split(',')[-1])
        img_arr = _cv2.imdecode(_np.frombuffer(raw, dtype=_np.uint8), _cv2.IMREAD_UNCHANGED)
        if img_arr is None:
            return jsonify({'error': 'Could not decode image'}), 400

        extended = extend_image_edges(img_arr, int(pad_px), shuffle=shuffle, seed=seed)

        ok, buf = _cv2.imencode('.png', extended)
        if not ok:
            return jsonify({'error': 'Failed to encode extended image'}), 500
        extended_b64 = _b64.b64encode(buf.tobytes()).decode()
        return jsonify({'image': f'data:image/png;base64,{extended_b64}'})
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@app.route('/api/image/infer-stencil-layers', methods=['POST'])
def infer_stencil_layers_route():
    """Wires up py_patterns/infer_stencil_layers_new.py -- the rewritten, more principled stencil
    pipeline (relative/fraction-based thresholds, scored palette candidates, semantic
    must-separate constraints, guaranteed-coverage validation+repair) that replaced the older,
    more ad-hoc py_patterns/infer_stencil_layers.py behind this same route/contract so the
    frontend didn't need to change. The old module is kept on disk (not deleted, still has its
    own __main__ sandbox) but is no longer imported anywhere live.

    Like the old pipeline, process_stencil_pipeline() only takes a file path, so the decoded
    upload is written to a NamedTemporaryFile and the path handed in, then the file is removed in
    a finally block either way.

    Contract differences from the old pipeline that this route papers over:
      - The old pipeline's `min_area_pixels` was an absolute pixel-area cutoff; the new pipeline
        works in `PipelineConfig.min_region_area_fraction` (fraction of image area) instead, so
        it stays meaningful across the new pipeline's own internal downscaling. Converted here by
        dividing by the *original* (pre-downscale) image's pixel area -- an approximation, since
        the new pipeline's own `max_dimension` downscale changes the working resolution the
        fraction actually gets applied at, but close enough for a human-tuned "keep tiny
        speckles or not" knob.
      - 'overlap'/'jigsaw' `mode` maps 1:1 to the new pipeline's own `mode` param (same
        expand-background-layers-under-foreground vs. exact-boundary semantics).
      - The new pipeline's output JSON has additional top-level keys (`palette`, `segmentation`,
        `coverage`, `analysis`) and additional per-layer/per-polygon fields (`area`,
        `vertex_count`, `palette_center_hex`, ...) beyond what the frontend's `StencilResult` type
        reads -- passed through as-is; extra fields are ignored by the frontend, not stripped.
    """
    import base64 as _b64
    import tempfile as _tempfile
    try:
        import cv2 as _cv2
        import numpy as _np
        from py_patterns.infer_stencil_layers_new import (
            process_stencil_pipeline, PipelineConfig,
        )

        data = request.get_json()
        image_b64 = data.get('image', '')
        if not image_b64:
            return jsonify({'error': 'Missing image'}), 400

        num_colors = int(data.get('num_colors', 4))
        min_area_pixels = data.get('min_area_pixels', 150)
        mode = data.get('mode', 'overlap')
        # 'jigsaw' re-enabled: repair_coverage()'s two real bugs (a degenerate-zero-area gate
        # silently dropping 1px-wide/isolated-pixel patches, and hole polygons being subtracted
        # globally per-layer so a valid patch could land inside an unrelated hole and get punched
        # back out) are both fixed -- verified against a real photo, coverage now 99.99%, well
        # within the documented hole-rounding tolerance, previously failed the coverage invariant
        # outright at ~93-98%. See infer_stencil_layers_new.py's repair_coverage() for the story.
        # Optional roadmap addition: explicit target colors instead of letting K-means pick
        # arbitrary starting centers -- list of [r,g,b] triples, or None/empty to keep the
        # original auto-palette behavior.
        target_colors = data.get('target_colors') or None
        # Optional: pick one of the palette candidates surfaced by
        # /api/image/infer-stencil-palette-preview instead of letting the pipeline default to
        # its highest-scoring candidate.
        selected_candidate_id = data.get('selected_candidate_id')
        if selected_candidate_id is not None:
            selected_candidate_id = int(selected_candidate_id)
        # Optional roadmap addition: user-drawn "must not collapse into the same layer" polygons.
        segmentation_constraints = data.get('segmentation_constraints') or None
        # Optional roadmap addition: "this shade and this shade should be one/separate layers,"
        # entered as literal RGB colors (not drawn regions -- see apply_color_group_constraints()'s
        # docstring in infer_stencil_layers_new.py for why these are two distinct mechanisms).
        # [{"id": str, "colors": [[r,g,b], ...]}, ...]. Every entered color across every group is
        # fed into target_colors below (unless the caller already set its own explicit
        # target_colors) so each requested shade gets its own guaranteed-distinct K-means seed --
        # without that, two colors in different groups could still get merged by K-means before
        # this ever runs, and there'd be no way to un-merge them after the fact. num_colors is
        # bumped up to fit every requested color if it wasn't already large enough.
        color_groups = data.get('color_groups') or None
        if color_groups and not target_colors:
            all_group_colors = [c for group in color_groups for c in group.get('colors', [])]
            if all_group_colors:
                target_colors = all_group_colors
                num_colors = max(num_colors, len(all_group_colors))
        # Optional roadmap addition: explicit user-chosen stacking order (list of layer indices).
        explicit_layer_order = data.get('explicit_layer_order') or None

        raw = _b64.b64decode(image_b64.split(',')[-1])

        img_arr = _cv2.imdecode(_np.frombuffer(raw, dtype=_np.uint8), _cv2.IMREAD_COLOR)
        if img_arr is None:
            return jsonify({'error': 'Could not decode image'}), 400
        orig_h, orig_w = img_arr.shape[:2]

        # Advanced PipelineConfig overrides (ROADMAP: expose more of the pipeline's own settings
        # to the UI -- previously only min_area_pixels/mode/num_colors/target_colors were
        # reachable, the rest silently used PipelineConfig's dataclass defaults no matter what).
        # All optional; a field absent from the request keeps that dataclass default, same
        # pattern min_region_area_fraction already used before this change.
        config_kwargs = {
            'min_region_area_fraction': float(min_area_pixels) / float(max(1, orig_w * orig_h)),
        }
        # No max_vertices_per_polygon here -- that field was removed from PipelineConfig
        # entirely after causing a verified coverage-invariant regression on a real photo, see
        # infer_stencil_layers_new.py's PipelineConfig/adaptive_simplify_contour for the story.
        _ADVANCED_INT_FIELDS = ('max_dimension',)
        _ADVANCED_FLOAT_FIELDS = (
            'boundary_smoothing_fraction', 'tiny_region_area_fraction',
            'max_auto_repair_gap_fraction', 'final_coverage_tolerance_fraction',
        )
        _ADVANCED_BOOL_FIELDS = ('smooth_boundaries', 'require_full_coverage', 'repair_coverage_gaps')
        for field in _ADVANCED_INT_FIELDS:
            if data.get(field) is not None:
                config_kwargs[field] = int(data[field])
        for field in _ADVANCED_FLOAT_FIELDS:
            if data.get(field) is not None:
                config_kwargs[field] = float(data[field])
        for field in _ADVANCED_BOOL_FIELDS:
            if data.get(field) is not None:
                config_kwargs[field] = bool(data[field])

        # ROADMAP: paintable per-pixel detail/smoothness maps, one per pipeline parameter -- each
        # an optional grayscale image (any size, resized server-side to whatever working
        # resolution the pipeline actually uses), 128 = neutral. See
        # PipelineConfig.detail_maps's own doc comment for the value semantics and which key
        # drives which stage ('blur', 'min_area', 'simplify').
        def _decode_detail_map(b64: str):
            raw = _b64.b64decode(b64.split(',')[-1])
            return _cv2.imdecode(_np.frombuffer(raw, dtype=_np.uint8), _cv2.IMREAD_GRAYSCALE)

        detail_maps_in = data.get('detail_maps')
        decoded_maps = {}
        if isinstance(detail_maps_in, dict):
            for key, b64 in detail_maps_in.items():
                if not b64:
                    continue
                arr = _decode_detail_map(b64)
                if arr is not None:
                    decoded_maps[key] = arr
        else:
            # Legacy single-map shape: apply the one map to every stage.
            detail_map_b64 = data.get('detail_map')
            if detail_map_b64:
                arr = _decode_detail_map(detail_map_b64)
                if arr is not None:
                    decoded_maps = {'blur': arr, 'min_area': arr, 'simplify': arr}
        if decoded_maps:
            config_kwargs['detail_maps'] = decoded_maps

        # ROADMAP: "a slider for each parameter... default = neutral color, min = smooth color,
        # max = detail color" -- per-parameter user-tunable range overrides. See
        # PipelineConfig.detail_param_ranges's own doc comment for the shape/semantics.
        detail_param_ranges_in = data.get('detail_param_ranges')
        if isinstance(detail_param_ranges_in, dict) and detail_param_ranges_in:
            config_kwargs['detail_param_ranges'] = {
                key: {k: float(v) for k, v in rng.items()}
                for key, rng in detail_param_ranges_in.items()
                if isinstance(rng, dict)
            }

        config = PipelineConfig(**config_kwargs)

        tmp_path = None
        try:
            with _tempfile.NamedTemporaryFile(suffix='.png', delete=False) as tmp:
                tmp.write(raw)
                tmp_path = tmp.name
            payload_json = process_stencil_pipeline(
                tmp_path, num_colors=num_colors, mode=mode,
                target_colors=target_colors,
                segmentation_constraints=segmentation_constraints,
                color_groups=color_groups,
                explicit_layer_order=explicit_layer_order,
                selected_candidate_id=selected_candidate_id,
                config=config,
            )
        finally:
            if tmp_path and os.path.exists(tmp_path):
                os.remove(tmp_path)

        return jsonify(json.loads(payload_json))
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@app.route('/api/image/infer-stencil-palette-preview', methods=['POST'])
def infer_stencil_palette_preview_route():
    """Lightweight companion to /api/image/infer-stencil-layers: runs only image load +
    preprocessing + palette-candidate scoring (py_patterns.infer_stencil_layers_new
    .generate_palette_preview) at the pipeline's smaller preview resolution, without generating
    production geometry. Lets the frontend show selectable palette-candidate cards (plus a
    preview image) before committing to the slower full stencil extraction -- implements the
    FRONTEND TODO on generate_palette_candidates() in infer_stencil_layers_new.py. The frontend
    then passes the chosen candidate's `candidate_id` back as `selected_candidate_id` to the main
    route."""
    import base64 as _b64
    import tempfile as _tempfile
    try:
        from py_patterns.infer_stencil_layers_new import generate_palette_preview

        data = request.get_json()
        image_b64 = data.get('image', '')
        if not image_b64:
            return jsonify({'error': 'Missing image'}), 400

        num_colors = int(data.get('num_colors', 4))
        target_colors = data.get('target_colors') or None

        raw = _b64.b64decode(image_b64.split(',')[-1])
        tmp_path = None
        try:
            with _tempfile.NamedTemporaryFile(suffix='.png', delete=False) as tmp:
                tmp.write(raw)
                tmp_path = tmp.name
            payload_json = generate_palette_preview(
                tmp_path, num_colors=num_colors, target_colors=target_colors,
            )
        finally:
            if tmp_path and os.path.exists(tmp_path):
                os.remove(tmp_path)

        return jsonify(json.loads(payload_json))
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@app.route('/api/image/pixel-color-score', methods=['POST'])
def pixel_color_score():
    import base64 as _b64
    import io as _io
    try:
        from PIL import Image as _Image
        import numpy as _np
        import matplotlib.cm as _cm
        data = request.get_json()
        image_b64 = data.get('image', '')
        colors = data.get('colors', [])       # list of hex strings e.g. ['#ff0000', ...]
        weights = data.get('weights', [])     # list of floats
        sigma = float(data.get('sigma', 15.0))
        cmap = data.get('cmap', 'binary')

        if not image_b64 or not colors or not weights:
            return jsonify({'error': 'Missing image, colors or weights'}), 400

        # Decode base64 image
        raw = _b64.b64decode(image_b64.split(',')[-1])
        img_np = _np.array(_Image.open(_io.BytesIO(raw)).convert('RGB')) / 255.0

        from py_patterns.pixel_transformer import get_pixel_color_score
        score_map = get_pixel_color_score(img_np, colors, weights, default_sigma=sigma)
        # t
        # TODO move this functionality to pixel_transformer
        # Convert score map to image via colormap (same logic as save_score_as_image)
        mapper = _cm.get_cmap(cmap)
        rgba = mapper(score_map)
        rgb = (_np.clip(rgba[..., :3], 0, 1) * 255).astype(_np.uint8)
        result_img = _Image.fromarray(rgb)

        buf = _io.BytesIO()
        result_img.save(buf, format='PNG')
        b64_out = _b64.b64encode(buf.getvalue()).decode()
        return jsonify({'image': f'data:image/png;base64,{b64_out}'})
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@app.route('/api/process-shapes', methods=['POST'])
def process_shapes():
    data = request.get_json()
    operation = data.get('operation')
    shapes = data.get('shapes', [])
    
    if operation == 'CREATE_SHAPES':
        # Process the shapes here
        # For now, just return success
        print(f"Processing {len(shapes)} shapes")
        return jsonify({"status": "success", "message": f"Processed {len(shapes)} shapes"})
    else:
        return jsonify({"error": "Invalid operation"}), 400

@app.route('/api/delete-shapes', methods=['POST'])
def delete_shapes():
    data = request.get_json()
    operation = data.get('operation')
    ids = data.get('ids', [])
    
    if operation == 'DELETE_SHAPES':
        # Delete the shapes here
        print(f"Deleting shapes with ids: {ids}")
        return jsonify({"status": "success", "message": f"Deleted {len(ids)} shapes"})
    else:
        return jsonify({"error": "Invalid operation"}), 400

@app.route('/api/project-2d-layer/warp', methods=['POST'])
def project_2d_layer_warp():
    """The real 3D->2D vector-projection round-trip (Phases B/C collapsed into direct per-vertex
    raycasting -- see `vector_3d_projection.py`'s module docstring for why). Body:
      gltfBase64  : the target object's mesh, same as `project_2d_layer_prepare`
      camera      : {position, rotation, scale} -- the projector/Decal box, same as above
      patternBounds: {minX, minY, maxX, maxY} -- the source 2D layer's own shape-extent bbox
                     (must be computed the same way the frontend's `import2DLayer.ts` does, so the
                     box mapping here matches what the live texture-based Decal preview shows)
      shapes      : [{id, rings: [{exterior: [[x,y],...], holes: [[[x,y],...],...]}, ...]}, ...]
      maxSegmentUv: optional edge-subdivision density (box-uv units, default 0.05)
    Returns {shapes: [{id, rings: [...] | None}, ...]} -- warped rings in mesh-UV space, one entry
    per input shape (None `rings` for a shape that missed the mesh/box entirely)."""
    try:
        from api.py_patterns.vector_3d_projection import load_mesh_from_glb_base64, OrthoDecalCamera, warp_pattern_shapes

        data = request.get_json() or {}
        gltf_base64 = data.get('gltfBase64')
        camera_data = data.get('camera') or {}
        pattern_bounds = data.get('patternBounds')
        shapes = data.get('shapes')
        max_segment_uv = data.get('maxSegmentUv', 0.05)

        if not gltf_base64:
            return jsonify({'error': 'gltfBase64 is required'}), 400
        if not pattern_bounds:
            return jsonify({'error': 'patternBounds is required'}), 400
        if not shapes:
            return jsonify({'error': 'shapes is required'}), 400

        mesh = load_mesh_from_glb_base64(gltf_base64)
        camera = OrthoDecalCamera(
            position=camera_data.get('position', [0, 0, 0]),
            rotation_euler_xyz=camera_data.get('rotation', [0, 0, 0]),
            scale=camera_data.get('scale', [1, 1, 1]),
        )

        result = warp_pattern_shapes(shapes, mesh, camera, pattern_bounds, max_segment_uv)
        return jsonify({'shapes': result})
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e)}), 500


@app.route('/api/load-interface/progress-easing/defaults', methods=['GET'])
def get_progress_easing_defaults():
    from api.func_interface import get_default_params_for_funcs_from_progress_easing
    return jsonify(get_default_params_for_funcs_from_progress_easing())

@app.route('/api/load-interface/progress-easing/descriptions', methods=['GET'])
def get_progress_easing_descriptions():
    """One-line description per easing function, from its docstring -- shown as a tooltip in
    EasingPicker.tsx so users can tell what e.g. 'bias_transformer' actually does without guessing."""
    from api.func_interface import get_progress_easing_descriptions
    return jsonify(get_progress_easing_descriptions())


@app.route('/api/progress-easing/values', methods=['POST'])
def get_progress_easing_values():
    data = request.get_json()
    func_name = data.get('func_name')
    kwargs = {k: v for k, v in data.get('kwargs', {}).items()}
    import py_patterns.progress_easing as progress_easing
    from api.func_interface import get_vals_non_default_params
    result = get_vals_non_default_params(func_name, progress_easing, kwargs=kwargs)
    return jsonify({'values': result['values']})


def _resolve_randomizer_to_native(rand):
    """Run a single Randomizer instance and return a JSON-serialisable Python value."""
    import numpy as _np
    result = rand.run()
    if isinstance(result, _np.ndarray):
        return result.item() if result.size == 1 else result.tolist()
    return result.item() if hasattr(result, 'item') else result


@app.route('/api/load-interface/smart-shapes/generate', methods=['POST'])
def generate_smart_shape():
    from api.py_patterns.models.smart_shape import SmartShape
    from api.func_interface import get_smart_shapes_function_map
    from api.py_patterns.models.randomizer import Randomizer
    from api.py_patterns.models.channels import ChannelBinding

    try:
        data = request.get_json()
        shape_name = data.get('shape_name')
        args = data.get('args', {})
        scale_xy = data.get('scale', [1, 1])
        # ROADMAP item 41: channels are project-scoped and shareable, so the frontend sends
        # along whichever channel dicts this shape's args actually reference (not the whole
        # project registry) -- apply_classes' __channelBinding__ branch resolves against this.
        set_current_channels_registry(data.get('channels', {}))
        set_current_penalty_funs_registry_from_request(data)

        func_map = get_smart_shapes_function_map()
        func = func_map.get(shape_name)
        if func is None:
            return jsonify({'error': f'Unknown shape: {shape_name}', 'available_shapes': list(func_map.keys())}), 400

        # Resolve raw arg dicts (Randomizer/ReactiveInput/ChannelBinding) into Python objects
        clean_args = clean_function_args(func, args)

        # Eagerly run any Randomizer instances (and Random/Manual ChannelBindings, which are
        # just as self-contained -- no positional/cell context needed) so we can:
        #   (a) build with concrete values, and
        #   (b) return the realized values to the frontend for storage.
        realizations: dict = {}
        resolved_args: dict = {}
        for k, v in clean_args.items():
            if isinstance(v, Randomizer):
                realized = _resolve_randomizer_to_native(v)
                realizations[k] = realized
                resolved_args[k] = realized
            elif isinstance(v, ChannelBinding) and v.channel.kind in ('random', 'manual'):
                realized = v.resolve()
                realizations[k] = realized
                resolved_args[k] = realized
            elif isinstance(v, list):
                realized_list = []
                realized_vals = []
                has_rand = False
                for item in v:
                    if isinstance(item, Randomizer):
                        r = _resolve_randomizer_to_native(item)
                        realized_list.append(r)
                        realized_vals.append(r)
                        has_rand = True
                    else:
                        realized_list.append(item)
                        realized_vals.append(None)  # sentinel: not a randomizer
                resolved_args[k] = realized_list
                if has_rand:
                    realizations[k] = realized_vals
            else:
                resolved_args[k] = v

        sm = SmartShape(shape_name, resolved_args, scale_xy)
        # Structural grouping (design correction, post-Phase-4): grouping is no longer gated
        # behind `meld=False` -- circle_sectors/circle_rays/circle_segments always compute it, and
        # SmartShape.build() always picks it up onto sm.group_keys/sm.group_by when the underlying
        # generator returns one (see smart_shape.py's build() docstring). Nothing to request here
        # any more -- just build, then check sm.group_keys below like before.
        result = sm.build()

        if result is None or result.is_empty:
            return jsonify({'polygons': [], 'realizations': realizations})
        print("result.area", result.area, flush=True)
        coords = scale_coords(geom_to_coords(result))
        response = {'polygons': coords, 'realizations': realizations}
        if sm.group_keys is not None:
            response['grouping'] = {
                'groupBy': sm.group_by,
                'groupKeys': [list(k) for k in sm.group_keys],
            }
        # ROADMAP (ngon cut-line UI mismatch, first draft): the pre-cut ring-only polygon's real
        # (possibly asymmetric) bbox + the cut pivot point, so SmartShapeForm.tsx's cut-handle
        # overlay can replicate ngon.py's exact `h_top = miny + cuts_list[i] * (maxy - miny)`
        # formula instead of assuming a symmetric circle. Only set on create_ngon builds that
        # actually have `cuts` -- see smart_shape.py's build().
        if getattr(sm, 'cut_bbox', None) is not None:
            minx, miny, maxx, maxy = sm.cut_bbox
            cx, cy = sm.cut_center
            response['cutBbox'] = {
                'minX': minx * SHAPE_SCALE, 'minY': miny * SHAPE_SCALE,
                'maxX': maxx * SHAPE_SCALE, 'maxY': maxy * SHAPE_SCALE,
            }
            response['cutCenter'] = {'x': cx * SHAPE_SCALE, 'y': cy * SHAPE_SCALE}
        # Phase 5 (per-polygon color/optimization architecture), extended by the "implicit
        # single-group" fix: if this shape carries a groupColorRule, resolve it -- against the
        # FRESH group_keys this build just produced when the shape has REAL structural grouping,
        # or, when it doesn't (`sm.group_keys is None` -- the common case: ngon/rect/etc, or any
        # group-capable shape with meld collapsing everything to one part), against an IMPLICIT
        # single-group representation (`group_by=['shape'], group_keys=[[0]]` -- one slot covering
        # the whole shape) instead of skipping resolution outright. This is what lets an ungrouped
        # shape use the exact same `resolve_group_color_rule`/`exact_assignment`/live-channel
        # machinery a real multi-part grouped shape already gets, with zero special-casing inside
        # that function -- see channels.py's module docstring / api/CLAUDE.md for the full writeup.
        group_color_rule = data.get('group_color_rule')
        if group_color_rule:
            from api.py_patterns.models.channels import resolve_group_color_rule
            import json as _json
            effective_group_by = sm.group_by if sm.group_keys is not None else ['shape']
            effective_group_keys = sm.group_keys if sm.group_keys is not None else [[0]]
            previous_resolved = data.get('previous_resolved_colors') or {}
            resolved = resolve_group_color_rule(
                group_color_rule, effective_group_by, effective_group_keys,
                _current_channels_registry, previous=previous_resolved,
            )
            response['resolvedColors'] = {_json.dumps(list(k), separators=(',', ':')): v for k, v in resolved.items()}
        return jsonify(response)
    except Exception as e:
        import sys
        print(f"Error in generate_smart_shape for {data.get('shape_name')}: {str(e)}", file=sys.stderr)
        traceback.print_exc(file=sys.stderr)
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@app.route('/api/resolve-color-binding', methods=['POST'])
def resolve_color_binding():
    """Color Fill tool's Dynamic mode -- resolve ONE ChannelBinding (or plain hex, degenerate
    Static case) to a single hex color, with no shape/grouping involved at all. Reuses
    `channels.py::_resolve_color_binding_spec` (the exact same per-binding resolution
    `resolve_group_color_rule` calls per group key -- see that function's docstring for how a
    non-Static/non-manual_color binding's resolved float becomes a color via its gradient
    endpoints) rather than duplicating any of that gradient/easing logic here.

    Request: `{"binding": <hex string OR ChannelBinding wire dict>, "channels": {id: dict}}`
    (`channels` mirrors the same project-scoped registry `/smart-shapes/generate` already takes).
    Response: `{"color": "#rrggbb"}`, or `{"error": ...}` (400) if resolution raises -- unlike
    `resolve_group_color_rule`, there's no `previous`/group-key context to fall back to here, so a
    dangling reference is a real error the caller (Color Fill's click handler) should surface
    rather than silently swallow."""
    from api.py_patterns.models.channels import _resolve_color_binding_spec
    try:
        data = request.get_json()
        binding = data.get('binding')
        set_current_channels_registry(data.get('channels', {}))
        set_current_penalty_funs_registry_from_request(data)
        color = _resolve_color_binding_spec(binding, _current_channels_registry)
        if color is None:
            return jsonify({'error': 'binding resolved to no color'}), 400
        return jsonify({'color': color})
    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        return jsonify({'error': str(e)}), 500


@app.route('/api/resolve-group-color-rule', methods=['POST'])
def resolve_group_color_rule_route():
    """Generic `GroupColorRule` resolution with NO shape rebuild -- companion to
    `/api/load-interface/smart-shapes/generate`'s inline resolution (used when a smart shape's own
    geometry is being regenerated anyway) for every caller that ISN'T regenerating a smart shape:
    a dumb shape's Dynamic Color Fill, or an ungrouped smart shape whose geometry hasn't changed
    and doesn't need a full re-POST just to re-resolve its color. Takes `group_by`/`group_keys`
    directly instead of deriving them from a shape build -- for an ungrouped shape this is the same
    implicit single-group representation (`group_by=['shape'], group_keys=[[0]]`) the smart-shape
    route now falls back to when `grouping` is absent (see that route's own comment), so both paths
    go through the exact same `resolve_group_color_rule` with zero special-casing.

    Request: `{"group_color_rule": <GroupColorRule wire dict>, "group_by": [...],
    "group_keys": [[...], ...], "channels": {id: dict}, "penalty_funs": {id: dict} (optional),
    "previous_resolved_colors": {jsonkey: hex} (optional)}`.
    Response: `{"resolvedColors": {jsonkey: hex}}`.
    """
    from api.py_patterns.models.channels import resolve_group_color_rule
    import json as _json
    try:
        data = request.get_json()
        group_color_rule = data.get('group_color_rule')
        group_by = data.get('group_by') or ['shape']
        group_keys = data.get('group_keys') or [[0]]
        set_current_channels_registry(data.get('channels', {}))
        set_current_penalty_funs_registry_from_request(data)
        previous_resolved = data.get('previous_resolved_colors') or {}
        resolved = resolve_group_color_rule(
            group_color_rule, group_by, group_keys,
            _current_channels_registry, previous=previous_resolved,
        )
        resolved_colors = {_json.dumps(list(k), separators=(',', ':')): v for k, v in resolved.items()}
        return jsonify({'resolvedColors': resolved_colors})
    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        return jsonify({'error': str(e)}), 500


@app.route('/api/reroll', methods=['POST'])
def batch_reroll():
    """
    Batch re-roll randomizers for one or more smart shapes in a single request.
    Useful for keeping linked randomizers (same __config_id__) in sync and for
    re-rolling all input shapes of a shape module together.

    Body: { shapes: [{id, shape_name, args, scale?}, ...] }
    Returns: { results: [{id, polygons, realizations}, ...] }
    """
    from api.func_interface import get_smart_shapes_function_map
    from api.py_patterns.models.smart_shape import SmartShape
    from api.py_patterns.models.randomizer import Randomizer
    from api.py_patterns.models.channels import ChannelBinding

    try:
        data = request.get_json()
        # ROADMAP item 41: same channels-registry contract as /api/load-interface/smart-shapes/
        # generate -- a re-roll request can also carry channel-bound args (re-rolling a shared
        # Random channel this way re-draws it for every shape bound to it, not just this one,
        # since they all reference the same channel by id).
        set_current_channels_registry(data.get('channels', {}))
        set_current_penalty_funs_registry_from_request(data)
        shapes_to_reroll = data.get('shapes', [])
        results = []
        for item in shapes_to_reroll:
            sid        = item.get('id', '')
            shape_name = item.get('shape_name', '')
            args       = item.get('args', {})
            scale_xy   = item.get('scale', [1, 1])

            func_map = get_smart_shapes_function_map()
            func     = func_map.get(shape_name)
            if func is None:
                results.append({'id': sid, 'error': f'Unknown shape: {shape_name}', 'polygons': [], 'realizations': {}})
                continue

            clean_args    = clean_function_args(func, args)
            realizations  = {}
            resolved_args = {}
            for k, v in clean_args.items():
                if isinstance(v, Randomizer):
                    realized = _resolve_randomizer_to_native(v)
                    realizations[k] = realized
                    resolved_args[k] = realized
                elif isinstance(v, ChannelBinding) and v.channel.kind in ('random', 'manual'):
                    realized = v.resolve()
                    realizations[k] = realized
                    resolved_args[k] = realized
                elif isinstance(v, list):
                    realized_list = []
                    realized_vals = []
                    has_rand = False
                    for element in v:
                        if isinstance(element, Randomizer):
                            r = _resolve_randomizer_to_native(element)
                            realized_list.append(r)
                            realized_vals.append(r)
                            has_rand = True
                        else:
                            realized_list.append(element)
                            realized_vals.append(None)
                    resolved_args[k] = realized_list
                    if has_rand:
                        realizations[k] = realized_vals
                else:
                    resolved_args[k] = v

            try:
                sm     = SmartShape(shape_name, resolved_args, scale_xy)
                result = sm.build()
                if result is None or result.is_empty:
                    results.append({'id': sid, 'polygons': [], 'realizations': realizations})
                else:
                    coords = scale_coords(geom_to_coords(result))
                    results.append({'id': sid, 'polygons': coords, 'realizations': realizations})
            except Exception as inner_e:
                results.append({'id': sid, 'error': str(inner_e), 'polygons': [], 'realizations': {}})

        return jsonify({'results': results})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@app.route('/api/load-interface/wiggle-params', methods=['GET'])
def get_wiggle_params():
    from api.func_interface import get_make_wiggly_interface
    return jsonify([{'name': k, **v} for k, v in get_make_wiggly_interface().items() if k != 'coords'])


@app.route('/api/load-interface/randomizers', methods=['GET'])
def get_randomizers():
    from api.func_interface import get_randomizers as _get_randomizers
    return jsonify(_get_randomizers())


@app.route('/api/load-interface/smart-shapes', methods=['GET'])
def get_smart_shapes():
    import traceback
    try:
        from api.func_interface import get_smart_shapes as _get_smart_shapes
        return jsonify(_get_smart_shapes())
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@app.route('/api/load-interface/lattice-elements', methods=['GET'])
def get_lattice_elements():
    import traceback
    try:
        from api.func_interface import get_lattice_interface
        return jsonify(get_lattice_interface())
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500



# Serializes the heavy generate/normalize/scale work in generate_lattice_element below — see the
# comment at its call site for why (concurrent CPU-bound requests thrashing under the GIL).
_LATTICE_GENERATE_LOCK = threading.Lock()


@app.route('/api/load-interface/lattice-elements/generate', methods=['POST'])
@_log_perf('lattice-load')
def generate_lattice_element():
    # Fine-grained breakdown on top of @_log_perf's total — investigating a reported "first
    # lattice load is slow, then instant" pattern; want to see which phase actually eats the
    # time on a cold call before guessing at a fix.
    _t_start = time.perf_counter()
    try:
        from flask import request, jsonify
        import traceback
        from api.func_interface import get_lattice_function_map
        data = request.get_json() or {}

        # --- 1. Extraction & Defaults ---
        lattice_name = data.get('name')
        args = data.get('args', {})
        scale_xy = data.get('scale', [SHAPE_SCALE, SHAPE_SCALE])

        # Ensure scale is a pair
        sx = scale_xy[0] if len(scale_xy) > 0 else SHAPE_SCALE
        sy = scale_xy[1] if len(scale_xy) > 1 else SHAPE_SCALE

        # --- 2. Function Mapping ---
        func_map = get_lattice_function_map()
        func = func_map.get(lattice_name)
        if not func:
            return jsonify({'error': f'Unknown lattice: {lattice_name}'}), 400

        clean_args = clean_function_args(func, args)
        nrows = clean_args.get('nrows', 10)
        ncols = clean_args.get('ncols', 10)

        # --- 3. Index Handling ---
        # Default to center if indices are missing; clamp to valid bounds
        row_idx = max(0, min(data.get('row_index', nrows // 2), nrows - 1))
        col_idx = max(0, min(data.get('col_index', ncols // 2), ncols - 1))
        el_idx = data.get('el_index', 0)

        _t_setup = time.perf_counter()
        # --- 4-6. Generate + normalise + scale — serialized via a lock, not run concurrently.
        # Investigated a reported "first lattice load is slow" pattern: api_perf.log showed
        # SEVERAL consecutive slow calls after a restart (not just the first), all three phases
        # inflated together, and even a torn/corrupted log line from two threads writing at once
        # — the signature of genuinely concurrent requests fighting over the GIL, not a one-time
        # per-function warm-up cost (confirmed directly: the same lattice functions run fast on
        # their very first call in an isolated script). The frontend's debounced live-preview
        # aborts a stale fetch client-side when a newer one starts, but abort() never actually
        # stops the SERVER from continuing that now-abandoned request — quickly trying several
        # lattice types (or dragging a slider) can pile up multiple in-flight CPU-bound requests,
        # and Python threads don't parallelize CPU-bound work, they just context-switch and slow
        # each other down. Serializing the heavy part here means requests queue instead of
        # thrashing, which is strictly better wall-clock time for whichever one finishes first.
        with _LATTICE_GENERATE_LOCK:
            # --- 4. Lattice Generation ---
            # Not every lattice function accepts return_type (create_spiral_lattice always
            # returns its own nested-list format and has no such param at all) — only pass it
            # when the function actually declares it, same guard clean_function_args already
            # uses for 'plot'. Previously unconditional, so spiral lattice always 500'd with
            # "unexpected keyword argument 'return_type'".
            call_kwargs = dict(clean_args)
            if 'return_type' in inspect.signature(func).parameters:
                call_kwargs['return_type'] = list
            # anchor_x/anchor_y ("weird for lattices", confirmed): applied as a uniform
            # whole-lattice shift INSIDE the generator, they have zero visible effect -- step 6
            # below always re-centers the target cell to (0,0) by subtracting its own centroid,
            # which shifted by that exact same uniform amount, cancelling it out. Force them to 0
            # in the generator call and apply the user's real values as the actual final placement
            # offset instead, after that re-centering, where they're no longer self-cancelling.
            func_params = inspect.signature(func).parameters
            anchor_x = call_kwargs.pop('anchor_x', 0.0) or 0.0
            anchor_y = call_kwargs.pop('anchor_y', 0.0) or 0.0
            if 'anchor_x' in func_params:
                call_kwargs['anchor_x'] = 0.0
                call_kwargs['anchor_y'] = 0.0
            result_raw = func(**call_kwargs)
            _t_generate = time.perf_counter()

            # --- 5. Normalise result to flat list of polygons + locate target ---
            # All current lattice functions return MultiPolygon (flat); legacy list-of-lists also supported.
            # cell_positions tracks the true (row, col, sub_index) for each entry in all_polys, built
            # in lockstep as polygons are collected -- both branches below filter out empty polygons,
            # which shifts flat-array indices, so a naive `row = index // ncols` on the frontend would
            # silently misalign the moment any cell/sub-element is empty. Shipping the real position
            # per polygon here (instead of just ncols and letting the frontend divide) keeps this
            # correct regardless of how many empties got skipped.
            cell_positions: list = []
            if hasattr(result_raw, 'geoms'):
                # MultiPolygon — polys are in row-major order (r * ncols + c) * n_subs + el
                n_subs_guess = max(1, len(result_raw.geoms) // max(1, nrows * ncols))
                all_polys = []
                for flat_i, p in enumerate(result_raw.geoms):
                    if not p or p.is_empty:
                        continue
                    cell_idx, e_idx = divmod(flat_i, n_subs_guess)
                    r_idx, c_idx = divmod(cell_idx, ncols)
                    cell_positions.append([r_idx, c_idx, e_idx])
                    all_polys.append(p)
                n_subs = n_subs_guess
                el_idx = el_idx % n_subs
                target_flat = None
                for i, (r_idx, c_idx, e_idx) in enumerate(cell_positions):
                    if r_idx == row_idx and c_idx == col_idx and e_idx == el_idx:
                        target_flat = i
                        break
                if target_flat is None:
                    target_flat = min((row_idx * ncols + col_idx) * n_subs + el_idx, len(all_polys) - 1)
                center_cell_raw = all_polys[target_flat]
            elif isinstance(result_raw, list):
                num_elements = len(result_raw[0][0])
                n_subs = num_elements
                el_idx = el_idx % num_elements
                flat_list = []
                target_flat = None
                for r_idx, row in enumerate(result_raw):
                    for c_idx, cell in enumerate(row):
                        for e_idx, poly in enumerate(cell):
                            if poly and not poly.is_empty:
                                if r_idx == row_idx and c_idx == col_idx and e_idx == el_idx:
                                    target_flat = len(flat_list)
                                cell_positions.append([r_idx, c_idx, e_idx])
                                flat_list.append(poly)
                all_polys = flat_list
                if target_flat is None:
                    return jsonify({'error': 'Target cell is empty'}), 400
                center_cell_raw = all_polys[target_flat]
            else:
                return jsonify({'error': 'Invalid lattice result format'}), 400

            if not center_cell_raw or center_cell_raw.is_empty:
                return jsonify({'error': 'Target cell is empty'}), 400

            # --- 6. Scale + translate so target cell sits at (0,0) ---
            origin = center_cell_raw.centroid
            processed_polygons = []
            target_centroid = None
            for i, poly in enumerate(all_polys):
                new_poly = ext_scale(poly, sx, sy, origin=origin) if (sx != 1 or sy != 1) else poly
                processed_polygons.append(new_poly)
                if i == target_flat:
                    target_centroid = new_poly.centroid

            if target_centroid is None:
                return jsonify({'error': 'Target cell is empty after scaling'}), 400

            all_geom = ext_MultiPolygon(processed_polygons)
            offset_geom = ext_translate(all_geom, xoff=-target_centroid.x, yoff=-target_centroid.y)
            if anchor_x or anchor_y:
                offset_geom = ext_translate(offset_geom, xoff=anchor_x, yoff=anchor_y)
            _t_normalize = time.perf_counter()

        response = jsonify({
            'polygons': geom_to_coords(offset_geom),
            'centered_index': target_flat,
            # [row, col, sub_index] per entry in 'polygons', same order/length — lets the frontend
            # tag each inserted lattice cell's DOM element with its real row/col without redoing
            # (and potentially misaligning on) the empty-cell-skipping arithmetic done above.
            'cell_positions': cell_positions,
            'ncols': ncols,
            'nrows': nrows,
        })
        _t_serialize = time.perf_counter()
        _append_perf_log(
            f'lattice-load breakdown ({lattice_name}): '
            f'setup={(_t_setup - _t_start)*1000:.1f}ms, '
            f'generate={(_t_generate - _t_setup)*1000:.1f}ms, '
            f'normalize={(_t_normalize - _t_generate)*1000:.1f}ms, '
            f'serialize={(_t_serialize - _t_normalize)*1000:.1f}ms'
        )
        return response

    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e)}), 500


@app.route('/api/load-interface/lattice-elements/infer-from-polygon', methods=['POST'])
def infer_lattice_from_polygon_route():
    # ROADMAP: "interpret a given polygon as a lattice cell and infer the lattice
    # parameters (assuming a regular lattice)." Body: {"points": [[x, y], ...]} (exterior
    # ring, closing point optional). Response: {"lattice_name": "create_trgl_lattice"|
    # "create_quad_lattice"|"create_hex_lattice", "args": {...params}} -- `args` matches
    # what /api/load-interface/lattice-elements/generate expects for that lattice_name.
    from flask import request, jsonify
    from py_patterns.lattices.lattice_inference import infer_lattice_from_polygon
    try:
        data = request.get_json() or {}
        points = data.get('points', [])
        result = infer_lattice_from_polygon(points)
        name_by_type = {
            'trgl': 'create_trgl_lattice',
            'quad': 'create_quad_lattice',
            'hex': 'create_hex_lattice',
        }
        return jsonify({
            'lattice_name': name_by_type[result['lattice_type']],
            'args': result['params'],
        })
    except ValueError as e:
        return jsonify({'error': str(e)}), 400
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e)}), 500


@app.route('/api/shapes/transform', methods=['POST'])
def transform_shape_geometry():
    from py_patterns.interpolate_poly import remove_collinear_points, densify_polygon, densify_smart
    data = request.get_json()
    operation = data.get('operation')
    shapes_data = data.get('shapes', [])
    kwargs = data.get('kwargs', {})

    results = []
    for shape_data in shapes_data:
        sid = shape_data['id']
        raw_rings = shape_data.get('rings')
        if raw_rings:
            polys = [rings_to_polygon(r) for r in raw_rings]
            polys = [p for p in polys if p is not None and not p.is_empty]
            if not polys:
                results.append({'id': sid, 'polygons': raw_rings})
                continue
            poly = ext_unary_union(polys) if len(polys) > 1 else polys[0]
        else:
            pts = shape_data.get('points', [])
            if len(pts) < 3:
                results.append({'id': sid, 'polygons': [[pts]] if pts else []})
                continue
            try:
                poly = Polygon(pts)
                if not poly.is_valid:
                    poly = poly.buffer(0)
            except Exception as e:
                print(f"Error building polygon for transform {sid}: {e}")
                results.append({'id': sid, 'polygons': [[pts]]})
                continue
        try:
            if operation == 'buffer':
                from api.py_patterns.models.shape_operations import ext_buffer
                result = ext_buffer(poly, float(kwargs.get('distance', 0)))
            elif operation == 'simplify':
                from api.py_patterns.models.shape_operations import ext_simplify
                result = ext_simplify(poly, float(kwargs.get('tolerance', 0)), preserve_topology=bool(kwargs.get('preserve_topology', True)))
            elif operation == 'remove_collinear_points':
                result = remove_collinear_points(poly, tolerance=float(kwargs.get('tolerance', 1e-9)))
            elif operation == 'densify_polygon':
                result = densify_polygon(poly, points_per_segment=int(kwargs.get('points_per_segment', 1)))
            elif operation == 'densify_smart':
                result = densify_smart(poly,
                    iterations=int(kwargs.get('iterations', 3)),
                    curvature_influence=float(kwargs.get('curvature_influence', 0.5)),
                    sharp_corner_threshold=float(kwargs.get('sharp_corner_threshold', 45.0)))
            else:
                results.append({'id': sid, 'polygons': geom_to_coords(poly)})
                continue
            coords = geom_to_coords(result) if not result.is_empty else geom_to_coords(poly)
            results.append({'id': sid, 'polygons': coords})
        except Exception as e:
            print(f"Error transforming shape {sid}: {e}")
            results.append({'id': sid, 'polygons': geom_to_coords(poly)})

    return jsonify({'shapes': results})


@app.route('/api/line/post-process', methods=['POST'])
@_log_perf('line-post-process')
def line_post_process():
    """
    Clean up a freshly drawn line polygon:
      1. buffer(0) to fix self-intersections
      2. optionally open_geom (simplify + morphological OPENING), applied PER INPUT PART
      3. unary_union to merge all parts (opened or not) into the final shape
    Body: { rings: list[list[ring]], smooth: bool, simplify_tolerance: float, buffer_distance: float }
    Returns: { polygons: list[polygon_rings] }

    FEATURE ("segment the brush closing function, split when the path's own bilateral turning
    angle exceeds 45deg"): the frontend now submits a stroke as several SEPARATE per-segment
    parts (split at sharp turns, see useLineBrushDrawing.ts's finishDrawing and
    line-polygon.ts's splitPathByAngle) instead of one single whole-stroke polygon whenever
    smoothing is on. The union step used to run BEFORE smoothing (one closing pass over the
    whole merged shape) -- moved to run AFTER, so each part's own morphological filtering is
    independent of its neighbors: a genuinely sharp corner between two segments stays a hard
    boundary, never smoothed across the join.

    BUG FIX / FOLLOW-UP ("please use morphological filter instead of closing -- it's just to
    smooth the path, not to close the whole inside of a P or the gap in a U"): switched the
    per-segment filter from CLOSING (dilate-then-erode -- smooth_geom) to OPENING
    (erode-then-dilate -- open_geom, geom_helpers/smooth.py). Closing's dilate-first step is
    exactly what bridges two nearby-but-separate parts of a stroke together -- that's its literal
    purpose, and per-segment application does NOT prevent it, since each segment still gets
    buffered outward in every direction and can reach a spatially-close, non-adjacent segment
    regardless of segmentation (a "P"'s loop crossing its own stem, or a "U"'s two nearly-touching
    prongs). Opening can only ever SHRINK a shape before growing it back, so it smooths small
    outward jaggedness along a segment's own boundary but can never newly connect it to anything
    it wasn't already touching. This also just works correctly for the pre-existing non-segmented
    (do_smooth=False, or a single-part) case -- filtering zero or one parts before a now-trivial/
    no-op union is identical to before.
    """
    import traceback as _tb
    try:
        from py_patterns.geom_helpers.smooth import open_geom
        data = request.get_json()
        raw_rings        = data.get('rings', [])
        do_smooth        = data.get('smooth', True)
        simplify_tol     = float(data.get('simplify_tolerance', 0.5))
        buffer_dist      = float(data.get('buffer_distance', 1.0))
        pen_scale_y      = float(data.get('pen_scale_y', 1.0))
        # ROADMAP "rotation vs angle" naming fix: tip_rotation -> tip_angle (a brush tip's own
        # orientation, distinct from this app's "rotation" = whole-shape/whole-layer transform).
        # Old key still accepted -- a request built from a saved shape's origin data (predating
        # this rename) could still be sending it.
        tip_angle        = float(data.get('tip_angle', data.get('tip_rotation', 0.0)))   # degrees

        polys = [rings_to_polygon(r) for r in raw_rings]
        polys = [p for p in polys if p is not None and not p.is_empty]
        if not polys:
            return jsonify({'polygons': []})

        # 1. Fix each part
        polys = [p.buffer(0) if not p.is_valid else p for p in polys]

        # 2. Optional smooth, PER PART: scale by y-scale×rotation, buffer, unscale
        if do_smooth:
            import math as _math
            theta   = _math.radians(tip_angle)
            sy      = pen_scale_y
            cos_t   = _math.cos(theta)
            sin_t   = _math.sin(theta)
            needs_scale = abs(sy - 1.0) > 1e-6
            if needs_scale:
                # Forward: scale Y by sy in the tip's rotated frame
                # Matrix = R(θ) · diag(1,sy) · R(-θ)
                a = cos_t**2 + sy * sin_t**2
                b = (1 - sy) * sin_t * cos_t
                e = sin_t**2 + sy * cos_t**2
                fwd = [a, b, b, e, 0, 0]
                # Inverse: scale Y by 1/sy in the tip's rotated frame
                inv_sy  = 1.0 / sy
                a_inv   = cos_t**2 + inv_sy * sin_t**2
                b_inv   = (1 - inv_sy) * sin_t * cos_t
                e_inv   = sin_t**2 + inv_sy * cos_t**2
                inv = [a_inv, b_inv, b_inv, e_inv, 0, 0]

            def open_one(p):
                if needs_scale:
                    p = ext_affine_transform(p, fwd)
                p = open_geom(p, simplify_tolerance=simplify_tol, buffer_distance=buffer_dist)
                if needs_scale:
                    p = ext_affine_transform(p, inv)
                return p

            polys = [open_one(p) for p in polys]

        # 3. Merge all (closed or not) parts into the final shape
        geom = ext_unary_union(polys) if len(polys) > 1 else polys[0]
        geom = geom.buffer(0) if not geom.is_valid else geom

        return jsonify({'polygons': geom_to_coords(geom)})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@app.route('/api/shapes/skeleton', methods=['POST'])
def skeleton_shape():
    from api.py_patterns.models.shape_operations import generate_skeleton_guess
    data = request.get_json()
    shapes_data = data.get('shapes', [])
    kwargs = data.get('kwargs', {})

    results = []
    for shape_data in shapes_data:
        sid = shape_data['id']
        raw_rings = shape_data.get('rings')
        if raw_rings:
            polys = [rings_to_polygon(r) for r in raw_rings]
            polys = [p for p in polys if p is not None and not p.is_empty]
            if not polys:
                results.append({'id': sid, 'polygons': []})
                continue
            poly = ext_unary_union(polys) if len(polys) > 1 else polys[0]
        else:
            pts = shape_data.get('points', [])
            if len(pts) < 3:
                results.append({'id': sid, 'polygons': []})
                continue
            poly = Polygon(pts)
            if not poly.is_valid:
                poly = poly.buffer(0)
        try:
            if not poly.is_valid:
                poly = poly.buffer(0)
            result = generate_skeleton_guess(
                poly,
                progress=float(kwargs.get('progress', 0.01)),
                hole_bias=float(kwargs.get('hole_bias', 1.0)),
                join_style=int(kwargs.get('join_style', 2)),
                mitre_limit=float(kwargs.get('mitre_limit', 5.0)),
            )
            results.append({'id': sid, 'polygons': geom_to_coords(result)})
        except Exception as e:
            print(f"Error generating skeleton for {sid}: {e}")
            results.append({'id': sid, 'polygons': []})

    return jsonify({'shapes': results})


@app.route('/api/shapes/union', methods=['POST'])
def union_shapes():
    data = request.get_json()
    shapes_data = data.get('shapes', [])

    

    polygons = []
    for shape in shapes_data:
        raw_rings = shape.get('rings')
        if raw_rings:
            for r in raw_rings:
                p = rings_to_polygon(r)
                if p is not None and not p.is_empty:
                    polygons.append(p)
        else:
            pts = shape.get('points', [])
            if len(pts) >= 3:
                try:
                    poly = Polygon(pts)
                    if not poly.is_valid:
                        poly = poly.buffer(0)
                    if not poly.is_empty:
                        polygons.append(poly)
                except Exception as e:
                    print(f"Error building polygon: {e}")

    if not polygons:
        return jsonify({'polygons': []})

    try:
        result = ext_unary_union(polygons)
        if result.is_empty:
            return jsonify({'polygons': []})
        return jsonify({'polygons': geom_to_coords(result)})
    except Exception as e:
        return jsonify({'error': str(e)}), 500


def _shape_data_to_polygons(shape):
    """Same rings/points -> Shapely polygon list parsing union_shapes() above uses."""
    polys = []
    raw_rings = shape.get('rings')
    if raw_rings:
        for r in raw_rings:
            p = rings_to_polygon(r)
            if p is not None and not p.is_empty:
                polys.append(p)
    else:
        pts = shape.get('points', [])
        if len(pts) >= 3:
            try:
                poly = Polygon(pts)
                if not poly.is_valid:
                    poly = poly.buffer(0)
                if not poly.is_empty:
                    polys.append(poly)
            except Exception as e:
                print(f"Error building polygon: {e}")
    return polys


@app.route('/api/shapes/difference', methods=['POST'])
def difference_shapes():
    """pos - union(subtract) — mirrors union_shapes() above. `pos` is a single shape (the
    'difference-left'/'difference-right' primary), `subtract` is the list of shapes to remove
    from it (their union is taken first, so subtracting several overlapping shapes in one call
    behaves the same as subtracting them one at a time)."""
    data = request.get_json()
    pos_data = data.get('pos')
    subtract_data = data.get('subtract', [])

    if not pos_data:
        return jsonify({'error': 'Missing pos shape'}), 400

    pos_polygons = _shape_data_to_polygons(pos_data)
    if not pos_polygons:
        return jsonify({'polygons': []})
    pos_geom = ext_unary_union(pos_polygons) if len(pos_polygons) > 1 else pos_polygons[0]

    subtract_polygons = []
    for shape in subtract_data:
        subtract_polygons.extend(_shape_data_to_polygons(shape))

    try:
        if subtract_polygons:
            subtract_geom = ext_unary_union(subtract_polygons) if len(subtract_polygons) > 1 else subtract_polygons[0]
            result = ext_difference(pos_geom, subtract_geom)
        else:
            result = pos_geom
        if result.is_empty:
            return jsonify({'polygons': []})
        return jsonify({'polygons': geom_to_coords(result)})
    except Exception as e:
        return jsonify({'error': str(e)}), 500


@app.route('/api/subtract-hole', methods=['POST'])
def subtract_hole():
    try:
        data = request.get_json()
        print(f"[DEBUG] Received data: {type(data)}", file=sys.stderr)
        if not data:
            return jsonify({'error': 'No JSON data provided'}), 400

        shapes_data = data.get('shapes', [])
        hole_path = data.get('hole_path', [])

        print(f"[DEBUG] shapes_data count: {len(shapes_data)}, hole_path points: {len(hole_path)}", file=sys.stderr)
        print(f"[DEBUG] First shape: {shapes_data[0] if shapes_data else 'none'}", file=sys.stderr)
        print(f"[DEBUG] hole_path sample: {hole_path[:3] if len(hole_path) > 3 else hole_path}", file=sys.stderr)


        if not hole_path or len(hole_path) < 3:
            return jsonify({'error': 'Hole path must have at least 3 points'}), 400

        # Create the hole polygon
        hole_poly = Polygon(hole_path)
        if not hole_poly.is_valid:
            hole_poly = hole_poly.buffer(0)

        if hole_poly.is_empty:
            return jsonify({'error': 'Hole polygon is empty after validation'}), 400

        results = []

        for shape_data in shapes_data:
            shape_id = shape_data.get('shapeId')
            rings = shape_data.get('rings', [])

            # Convert rings to polygon
            polygons = []
            for ring in rings:
                p = rings_to_polygon(ring)
                if p is not None and not p.is_empty:
                    polygons.append(p)

            if not polygons:
                results.append({'shapeId': shape_id, 'deleted': True})
                continue

            # Perform difference operation for each polygon part
            new_rings = []
            deleted = True

            for poly in polygons:
                try:
                    result = poly.difference(hole_poly)
                    if result.is_empty:
                        continue

                    deleted = False
                    result_coords = geom_to_coords(result)
                    if result_coords:
                        new_rings.extend(result_coords)
                except Exception as e:
                    print(f"Error subtracting hole from polygon: {e}", file=sys.stderr)
                    # If subtraction fails, keep the original
                    new_rings.append(ring)
                    deleted = False

            if deleted:
                results.append({'shapeId': shape_id, 'deleted': True})
            else:
                results.append({'shapeId': shape_id, 'rings': new_rings, 'deleted': False})

        return jsonify({'results': results})
    except Exception as e:
        import traceback
        print(f"[ERROR] Hole subtraction failed: {e}", file=sys.stderr)
        print(traceback.format_exc(), file=sys.stderr)
        return jsonify({'error': str(e), 'type': type(e).__name__}), 500


@app.route('/api/split-path', methods=['POST'])
def split_path():
    """AREA split, used by Substract-mode + Vector Path (not the "Split Path" toggle -- despite
    the similar name, that's a distinct operation, see /api/open-along-path below). Cuts each
    given shape's polygon(s) along an open LineString (a finalized Vector Path) using
    shapely.ops.split: a line that fully crosses a polygon's boundary splits it into two (or
    more) separate closed polygons, rather than the polygon-vs-polygon hole subtraction
    /api/subtract-hole does.

    Request: {shapes: [{shapeId, rings}], path: [[x,y], ...]} (rings in the same
    [exterior, hole1, ...] / {exterior, holes} formats rings_to_polygon already accepts).

    Response: {results: [{shapeId, split: bool, pieces?: [[[exterior, hole1, ...]], ...]}]}
    -- one entry per input shape. When split is true, `pieces` is a list of resulting
    polygon pieces, each already in geom_to_coords' [[exterior, hole1, ...]] format so the
    frontend can feed it straight into backendPolygonsToRings() to build one new shape per
    piece. A shape whose polygon(s) the path never actually crosses (touches/misses, or only
    clips a corner without entering-and-exiting through the boundary) comes back with
    split: false and is left untouched by the caller.

    Note on shapes with multiple disjoint polygon parts (holes aside -- see rings_to_polygon):
    every resulting piece (both the parts the line actually cut, and any of the shape's other
    parts that the line never touched) is returned as its own separate piece/shape. For the
    common case of a single-polygon shape this is exactly "split into two"; for a multi-part
    shape it also fans out untouched parts into their own shapes -- a reasonable v1 tradeoff
    documented here rather than silently surprising, since re-merging the untouched parts back
    into one shape would need shape-level (not polygon-level) bookkeeping this route doesn't have.
    """
    try:
        data = request.get_json()
        if not data:
            return jsonify({'error': 'No JSON data provided'}), 400

        shapes_data = data.get('shapes', [])
        path_points = data.get('path', [])

        if not path_points or len(path_points) < 2:
            return jsonify({'error': 'Split path must have at least 2 points'}), 400

        cut_line = LineString(path_points)
        if not cut_line.is_valid or cut_line.length == 0:
            return jsonify({'error': 'Split path is degenerate'}), 400

        results = []

        for shape_data in shapes_data:
            shape_id = shape_data.get('shapeId')
            rings = shape_data.get('rings', [])

            polygons = []
            for ring in rings:
                p = rings_to_polygon(ring)
                if p is not None and not p.is_empty:
                    polygons.append(p)

            if not polygons:
                results.append({'shapeId': shape_id, 'split': False})
                continue

            pieces = []
            any_split = False

            for poly in polygons:
                try:
                    if not cut_line.intersects(poly.exterior):
                        # Line never crosses this part's boundary -- nothing to split.
                        pieces.append(poly)
                        continue
                    split_result = shapely_split(poly, cut_line)
                    parts = [g for g in split_result.geoms if not g.is_empty and g.area > 1e-9 and isinstance(g, (Polygon, MultiPolygon))]
                    if len(parts) <= 1:
                        # Line touched the boundary (or only clipped a corner) without actually
                        # cutting the polygon into 2+ separate pieces -- leave it whole.
                        pieces.append(poly)
                        continue
                    any_split = True
                    pieces.extend(parts)
                except Exception as e:
                    print(f"Error splitting polygon: {e}", file=sys.stderr)
                    pieces.append(poly)

            if not any_split:
                results.append({'shapeId': shape_id, 'split': False})
                continue

            results.append({
                'shapeId': shape_id,
                'split': True,
                'pieces': [geom_to_coords(piece) for piece in pieces if not piece.is_empty],
            })

        return jsonify({'results': results})
    except Exception as e:
        import traceback
        print(f"[ERROR] Split path failed: {e}", file=sys.stderr)
        print(traceback.format_exc(), file=sys.stderr)
        return jsonify({'error': str(e), 'type': type(e).__name__}), 500


# Two intersection points closer than this (in world units) are treated as the same break point
# -- guards against near-duplicate crossings from floating-point noise or the cut line grazing a
# vertex. Shared by _open_ring below.
_OPEN_RING_MERGE_TOLERANCE = 1e-6


def _bracketing_vertex_distances_along_ring(ring, point):
    """The along-ring distances of the two EXISTING vertices bracketing `point`'s crossing --
    the one just before it and the one just after it (used by Split Path's "don't insert new
    vertices" mode -- ROADMAP: "it would create a gap between the first vertex before and the
    first after the cut ... we don't add new vertices").

    BUG FIX (ROADMAP: "if i cut between vertex 10 and 11, both paths contain vertex 11 and one
    contains vertex 10 -- what i want instead is that only one path contains vertex 10 and only
    one contains vertex 11, creating a gap"): this used to return a SINGLE nearest-vertex distance
    (whichever of the two was geometrically closer), so `_open_ring` cut the ring at that one
    vertex -- both resulting arcs shared it as their common endpoint, exactly the "vertex 11 in
    both paths" bug. Returning the (before, after) PAIR instead lets `_open_ring` drop the whole
    segment between them, so neither vertex is shared -- a real gap, matching the doc comment's
    own always-stated intent, which the single-nearest-vertex implementation never actually
    delivered. Degenerates to `(d, d)` when the crossing lands exactly on an existing vertex (nothing
    to drop, same as before)."""
    coords = list(ring.coords)
    proj = ring.project(point)
    cum = [0.0]
    for i in range(len(coords) - 1):
        cum.append(cum[-1] + Point(coords[i]).distance(Point(coords[i + 1])))
    # cum[i] is vertex i's own along-ring distance; find the segment [cum[i], cum[i+1]]
    # containing the crossing -- its two endpoints are the bracketing vertices.
    for i in range(len(cum) - 1):
        if cum[i] <= proj <= cum[i + 1]:
            return cum[i], cum[i + 1]
    return 0.0, cum[-1]


def _open_ring(ring, cut_line, snap_to_vertices=False):
    """Cuts a single closed LinearRing into open arcs at every point `cut_line` crosses it, via
    shapely.ops.substring -- the core primitive /api/open-along-path applies to both a polygon's
    exterior AND each of its interior (hole) rings, treated identically and independently (see
    that route's own docstring for why holes get the same treatment rather than being dropped).
    Returns a list of LineString arcs (empty if the ring isn't actually cut into 2+ pieces, e.g.
    the cut line only touches/misses it or grazes a single point without crossing through).

    `snap_to_vertices` (ROADMAP "Split Path tool: ... two modes"): False (default) is the precise
    mode -- cuts exactly where the line crosses, inserting a new vertex there if it doesn't land
    on an existing one. True snaps each crossing to the nearest EXISTING vertex instead, so the
    resulting arcs use only original vertices -- the segment between the vertex just before and
    just after the cut is simply dropped, no new points added."""
    if not cut_line.intersects(ring):
        return []
    inter = cut_line.intersection(ring)
    if inter.is_empty:
        return []
    pts = list(inter.geoms) if hasattr(inter, 'geoms') else [inter]
    pts = [g for g in pts if isinstance(g, Point)]
    if not pts:
        # Crossing detected but not as clean points (e.g. an overlapping collinear segment) --
        # leave this ring untouched rather than guess.
        return []

    ring_length = ring.length
    arcs = []

    if snap_to_vertices:
        # Each crossing drops the whole segment between its two bracketing vertices (see
        # `_bracketing_vertex_distances_along_ring`'s own doc comment for the bug this fixes) --
        # an arc runs from one drop's "after" bound to the NEXT drop's "before" bound, not between
        # two single shared points, so no vertex is ever a member of both resulting arcs.
        pairs = sorted({_bracketing_vertex_distances_along_ring(ring, p) for p in pts})
        n = len(pairs)
        for i in range(n):
            d0 = pairs[i][1]  # end of this crossing's dropped segment
            d1 = pairs[(i + 1) % n][0]  # start of the next crossing's dropped segment
            if d1 > d0:
                arc = substring(ring, d0, d1)
            elif d1 < d0:
                # Wraps past the ring's own start/end seam.
                tail = substring(ring, d0, ring_length)
                head = substring(ring, 0, d1)
                arc = linemerge([tail, head]) if d1 > 0 else tail
            else:
                continue  # d0 == d1: adjacent crossings left nothing between them
            if arc.is_empty or arc.length < 1e-9:
                continue
            arcs.append(arc)
        return arcs

    tol = _OPEN_RING_MERGE_TOLERANCE
    distances = sorted({round(ring.project(p) / tol) * tol for p in pts})
    for i in range(len(distances)):
        d0 = distances[i]
        d1 = distances[(i + 1) % len(distances)]
        if d1 > d0:
            arc = substring(ring, d0, d1)
        else:
            # Wraps past the ring's own start/end seam -- stitch the tail and head segments into
            # one continuous arc.
            tail = substring(ring, d0, ring_length)
            head = substring(ring, 0, d1)
            arc = linemerge([tail, head]) if d1 > 0 else tail
        if arc.is_empty or arc.length < 1e-9:
            continue
        arcs.append(arc)
    return arcs


@app.route('/api/open-along-path', methods=['POST'])
def open_along_path():
    """The actual "Split Path" tool deliverable: "opens" a closed polygon into one or more open
    Vector Paths by cutting its boundary ring(s) at the points where a finalized Vector Path
    crosses them -- NOT an area split into closed polygon pieces (that's Substract + Vector Path,
    see /api/split-path above; the two were previously wired to the same backend call, which was
    the actual bug -- Split Path never had its own distinct implementation).

    Geometrically: each polygon part's exterior ring AND every interior (hole) ring is treated as
    its own independent closed LineString and processed through the same _open_ring cut (see
    above) -- every point where the cut line crosses a given ring becomes a break point, and that
    ring is cut into open arcs between consecutive break points (wrapping around from the last
    back to the first). A ring crossed at exactly 2 points (the common case -- a line entering and
    exiting through a shape) yields exactly 2 open arcs, e.g. cutting a circle's boundary with a
    chord gives two arcs. A ring crossed at 1 point yields a single open arc spanning the whole
    original ring (a single "puncture" is enough to stop it auto-closing). A ring the cut line
    never crosses is left untouched (closed) and returned as its own standalone closed piece.

    Holes are NOT dropped (a v1 gap in an earlier version of this route, fixed): once the
    exterior is opened, there is no more well-defined "hole cut out of a filled area" to speak
    of, so each hole ring is treated exactly like the exterior -- opened into its own arc(s) if
    the cut line crosses it too, otherwise returned as its own independent closed ring (visually
    now a standalone loop, not a hole, since nothing is being subtracted from anymore). For a
    MultiPolygon shape, only the parts (and, within a part, only the specific rings) the cut line
    actually crosses are opened; untouched rings come back unchanged (still closed) -- the caller
    is responsible for keeping everything together as one shape's worth of result if desired,
    matching /api/split-path's own multi-part tradeoff.

    Request: {shapes: [{shapeId, rings}], path: [[x,y], ...]} (rings in the same
    [exterior, hole1, ...] / {exterior, holes} formats rings_to_polygon already accepts).

    Response: {results: [{shapeId, opened: bool, paths?: [[x,y],...][], closed_pieces?:
    [[[x,y],...]][]}]} -- one entry per input shape. `paths` are open point-arrays (one per
    resulting Vector Path arc, from either the exterior or a hole ring). `closed_pieces` are any
    untouched rings (exterior or hole), each a single-ring point-array (own standalone loop, no
    longer nested as a hole inside anything). A shape the cut line never crosses at all (no ring
    on any part touched) comes back with opened: false and is left untouched by the caller.
    """
    try:
        data = request.get_json()
        if not data:
            return jsonify({'error': 'No JSON data provided'}), 400

        shapes_data = data.get('shapes', [])
        path_points = data.get('path', [])
        # ROADMAP "Split Path tool: ... two modes" -- False (default) is the precise mode (insert
        # a new vertex exactly where the cut crosses); True snaps to the nearest existing vertex
        # on either side instead, so no new vertices are added (see _open_ring's own doc comment).
        snap_to_vertices = bool(data.get('snap_to_vertices', False))

        if not path_points or len(path_points) < 2:
            return jsonify({'error': 'Split path must have at least 2 points'}), 400

        cut_line = LineString(path_points)
        if not cut_line.is_valid or cut_line.length == 0:
            return jsonify({'error': 'Split path is degenerate'}), 400

        results = []

        for shape_data in shapes_data:
            shape_id = shape_data.get('shapeId')
            rings = shape_data.get('rings', [])

            polygons = []
            for ring in rings:
                p = rings_to_polygon(ring)
                if p is not None and not p.is_empty:
                    polygons.append(p)

            if not polygons:
                results.append({'shapeId': shape_id, 'opened': False})
                continue

            paths = []
            closed_pieces = []
            any_opened = False

            for poly in polygons:
                # Exterior + every hole, each an independent ring to open or leave closed.
                all_rings = [LinearRing(poly.exterior.coords)] + [LinearRing(h.coords) for h in poly.interiors]
                for ring in all_rings:
                    try:
                        arcs = _open_ring(ring, cut_line, snap_to_vertices)
                        if not arcs:
                            closed_pieces.append([list(map(list, ring.coords))])
                            continue
                        any_opened = True
                        for arc in arcs:
                            coords = list(arc.coords) if isinstance(arc, LineString) else list(linemerge(arc).coords)
                            paths.append([list(pt) for pt in coords])
                    except Exception as e:
                        print(f"Error opening polygon ring: {e}", file=sys.stderr)
                        closed_pieces.append([list(map(list, ring.coords))])

            if not any_opened:
                results.append({'shapeId': shape_id, 'opened': False})
                continue

            results.append({
                'shapeId': shape_id,
                'opened': True,
                'paths': paths,
                'closed_pieces': closed_pieces,
            })

        return jsonify({'results': results})
    except Exception as e:
        import traceback
        print(f"[ERROR] Open-along-path failed: {e}", file=sys.stderr)
        print(traceback.format_exc(), file=sys.stderr)
        return jsonify({'error': str(e), 'type': type(e).__name__}), 500


# ---------------------------------------------------------------------------
# Module-level chain execution helpers (reused by execute_chain + create_pattern)
# ---------------------------------------------------------------------------


def svg_path_to_shapely(path_string, resample_distance=1.0):
    from svgpathtools import parse_path
    """
    Konvertiert einen SVG-Pfad-String in ein Shapely Polygon oder MultiPolygon.
    
    :param path_string: Der Inhalt des 'd'-Attributs des SVG-Pfads.
    :param resample_distance: Abstand zwischen Punkten beim Linearisieren von Kurven.
    """
    # 1. SVG-Pfad parsen
    path = parse_path(path_string)
    
    # 2. In geschlossene Sub-Pfade unterteilen (für komplexe Pfade mit Löchern)
    subpaths = path.continuous_subpaths()
    polygons = []

    for sub in subpaths:
        if len(sub) == 0:
            continue
            
        # Kurven in Punkte umwandeln (Linearisierung)
        points = []
        for segment in sub:
            # Anzahl der Segmente basierend auf der Länge berechnen
            num_steps = max(int(segment.length() / resample_distance), 2)
            for i in range(num_steps):
                p = segment.point(i / num_steps)
                points.append((p.real, p.imag))
        
        # Den letzten Punkt hinzufügen, um den Pfad zu schließen
        last_p = sub[-1].point(1)
        points.append((last_p.real, last_p.imag))
        
        if len(points) >= 3:
            polygons.append(Polygon(points))

    if not polygons:
        return None

    # 3. Logik für Löcher: Wir nutzen 'unary_union' oder 'contains'
    # Ein einfacher Weg: Das größte Polygon ist die Hülle, kleinere darin sind Löcher.
    # 'unary_union' mit dem Symmetric Difference Trick funktioniert oft am besten:
    
    combined = polygons[0]
    for poly in polygons[1:]:
        # XOR Operation (Symmetrische Differenz) bildet Löcher korrekt ab
        combined = combined.symmetric_difference(poly)

    return combined


# Beispiel Anwendung:
# d_string = "M 10,10 L 50,10 L 50,50 L 10,50 Z M 20,20 L 40,20 L 40,40 L 20,40 Z"
# shape = svg_path_to_shapely(d_string)


def shapely_to_svg_path(geometry, precision=2):
    """
    Konvertiert ein Shapely Polygon oder MultiPolygon in einen SVG-Pfad-String.
    
    :param geometry: Shapely Polygon oder MultiPolygon Objekt.
    :param precision: Anzahl der Nachkommastellen für die Koordinaten.
    :return: Ein String für das 'd'-Attribut eines SVG <path>.
    """
    if geometry.is_empty:
        return ""

    def format_coords(coords):
        # Erstellt den SVG-Pfad-Teil: M (Move to) gefolgt von L (Line to)
        parts = []
        for i, (x, y) in enumerate(coords):
            cmd = "M" if i == 0 else "L"
            parts.append(f"{cmd}{round(x, precision)},{round(y, precision)}")
        return " ".join(parts) + " Z"

    if isinstance(geometry, Polygon):
        # 1. Außenhülle (Exterior)
        path_str = format_coords(geometry.exterior.coords)
        
        # 2. Löcher (Interiors)
        for interior in geometry.interiors:
            path_str += " " + format_coords(interior.coords)
        return path_str

    elif isinstance(geometry, MultiPolygon):
        # Rekursiv für jedes Polygon im MultiPolygon aufrufen
        return " ".join([shapely_to_svg_path(poly, precision) for poly in geometry.geoms])

    return ""

# Beispiel:
# poly = Polygon([(0, 0), (100, 0), (100, 100), (0, 100)], 
#                holes=[[(20, 20), (20, 40), (40, 40), (40, 20)]])
# svg_d = shapely_to_svg_path(poly)
# print(svg_d) 
# Output: "M0.0,0.0 L100.0,0.0 ... Z M20.0,20.0 L20.0,40.0 ... Z"


def _pts_to_geom(polys_list):
    """[[exterior, hole1, ...], ...] → Polygon | MultiPolygon | None."""
    result = []
    for rings in polys_list:
        if not rings or len(rings[0]) < 3:
            continue
        try:
            p = Polygon(rings[0], rings[1:])
            if not p.is_valid:
                p = p.buffer(0)
            if not p.is_empty:
                result.append(p)
        except Exception:
            pass
    if not result:
        return None
    return result[0] if len(result) == 1 else ext_MultiPolygon(result)


_COMBINE_OPS = frozenset({
    'intersection', 'difference_left', 'difference_right',
    'symmetric_difference', 'union', 'group', 'skeleton_of', 'bind_to_cell',
    'bind_skeleton',
})


def _chain_node_to_module_data(node):
    """
    Python port of the TypeScript chainNodeToShapeModule().
    Converts a ChainNodeData dict into a ShapeModuleData dict (mirrors Python ShapeModule).
    """
    print("chain node 0", flush=True)
    shapes = node.get('shapes', [])
    ops    = node.get('ops', [])
    print("chain node 1", flush=True)

    # Primary shape — single label or a chain of union ops
    if not shapes:
        current = {'shape': '', 'operation': 'passthrough', 'args': [], 'kwargs': {}, 'skeleton': None, 'shapeClass': 'ShapeModule'}
    elif len(shapes) == 1:
        current = shapes[0]           # bare string label
    else:
        # Multiple inputs in the same field → fold into an ordered, unmelded MultiPolygon by
        # default (Phase 3: structural grouping) instead of implicitly unioning them away.
        # group(s1, s2, s3) = group(group(s1, s2), s3). Explicit `union` is still available as an
        # op the user adds on purpose. No migration path needed -- only test/throwaway projects
        # exist right now, so old saved chains relying on the previous implicit-union default are
        # not a backward-compat concern.
        current = shapes[0]
        for label in shapes[1:]:
            current = {'shape': current, 'operation': 'group', 'args': [label], 'kwargs': {}, 'skeleton': None, 'shapeClass': 'ShapeModule'}

    for op in ops:
        operation = op.get('operation')
        if not operation:
            continue
        params    = op.get('params', {})
        secondary = _chain_node_to_module_data(op.get('secondaryInput', {'shapes': [], 'ops': []}))
        if operation in _COMBINE_OPS:
            current = {'shape': current, 'operation': operation, 'args': [secondary], 'kwargs': params, 'skeleton': None, 'shapeClass': 'ShapeModule'}
        else:
            current = {'shape': current, 'operation': operation, 'args': [], 'kwargs': params, 'skeleton': None, 'shapeClass': 'ShapeModule'}

    if isinstance(current, str):
        current = {'shape': current, 'operation': None, 'args': [], 'kwargs': {}, 'skeleton': None, 'shapeClass': 'ShapeModule'}

    # Root-only seed passthrough (ROADMAP 2.46 per-cell seed reuse): `node['seed']` is only ever
    # set on the outermost ChainNodeData (see ShapeOriginData's 'module' variant / ungroupShape),
    # never on a nested `secondaryInput`, so this can't leak onto an inner node.
    if node.get('seed') is not None:
        current['seed'] = node['seed']
    return current


def _build_randomizer_instance(d):
    """Instantiate a Randomizer from a {__type__, ...} dict (keeps it lazy — runs at build time)."""
    import api.py_patterns.models.randomizer as randomizer
    cls    = getattr(randomizer, d['__type__'], None)
    if cls is None:
        return d
    sig = inspect.signature(cls.__init__)
    valid_params = {k for k in sig.parameters if k != 'self'}
    kwargs = {k: v for k, v in d.items() if k in valid_params and v is not None and v != ''}
    return cls(**kwargs)


def _shape_module_data_to_py(module_data, shapes_data, origin_shapes=None):
    """
    Recursively convert a ShapeModuleData dict into a Python ShapeModule tree.

    shapes_data   — {id: rings_list} for simple (geometry-bearing) shapes
    origin_shapes — {id: entry_dict} for shapes that have an origin (smart/module);
                    when a leaf ID is not found in shapes_data, it is looked up here
                    and resolved to a SmartShape if the origin type is 'smart'.

    Leaf nodes (operation=None or bare string id) are resolved to shapely
    geometries or SmartShape objects.  Non-leaf nodes become ShapeModule instances.
    Every kwarg/positional-arg wire value (RandomizerValue `{__type__}`, ReactiveValue
    `{__reactive__}`, ChannelBinding `{__channelBinding__}`, Calculation `{__calculation__}`, plain
    lists/dicts of any of those) goes through `apply_classes` uniformly -- see that function's own
    docstring/comments for the full dispatch and the Seq-chip/sized-randomizer list expansion.
    """
    from api.py_patterns.models.smart_shape import SmartShape
    from api.py_patterns.models.shape_module import ShapeModule

    def _resolve_leaf(id_str):
        """Return geometry, SmartShape, or None for a leaf id."""
        raw = shapes_data.get(id_str)
        if raw:
            return _pts_to_geom(raw)
        # Check if this id is a SmartShape in origin_shapes
        if origin_shapes:
            entry = origin_shapes.get(id_str, {})
            orig = entry.get('origin') if isinstance(entry, dict) else None
            if orig and orig.get('type') == 'smart':
                from api.func_interface import get_smart_shapes_function_map
                shape_name = orig.get('shapeName', '')
                raw_args   = orig.get('args', {})
                func_map   = get_smart_shapes_function_map()
                func       = func_map.get(shape_name)
                if func is not None:
                    clean_args = clean_function_args(func, raw_args)
                    return SmartShape(shape_name, clean_args)
        return None

    # ── Bare string id (leaf reference) ──────────────────────────────────────
    if isinstance(module_data, str):
        return _resolve_leaf(module_data)

    operation   = module_data.get('operation')
    shape_field = module_data.get('shape')

    # ── Leaf: no operation — just resolve the shape ───────────────────────────
    if not operation:
        return _shape_module_data_to_py(shape_field, shapes_data, origin_shapes)

    # ── Resolve primary input ─────────────────────────────────────────────────
    primary = _shape_module_data_to_py(shape_field, shapes_data, origin_shapes)
    if primary is None:
        return None

    # ── Resolve kwargs ────────────────────────────────────────────────────────
    # BUG FIX: this used to hand-check only `__reactive__`/`__type__` dicts, silently passing a
    # `__channelBinding__` (channel-bound) or `__calculation__` (Calc) chain-op kwarg straight
    # through as its raw wire dict -- e.g. a Buffer distance bound to a channel would reach
    # `SHAPE_OPERATIONS['buffer'](geom, distance=<raw dict>)` unresolved. `apply_classes` (this
    # module) already handles every wire shape uniformly (channel/reactive/calc/randomizer,
    # recursing into lists/dicts, including the Seq-chip and sized-randomizer list expansion and
    # the dangling-channel-reference graceful degrade) -- reusing it here closes the gap instead of
    # hand-rolling a second, incomplete copy of the same dispatch.
    resolved_kwargs = {}
    for k, v in module_data.get('kwargs', {}).items():
        try:
            resolved_kwargs[k] = apply_classes(v)
        except DanglingChannelReference:
            continue

    # ── Resolve args (may contain nested ShapeModuleData or bare ids) ─────────
    resolved_args = []
    for a in module_data.get('args', []):
        if isinstance(a, dict) and 'operation' in a and 'shape' in a:
            resolved_args.append(_shape_module_data_to_py(a, shapes_data, origin_shapes))
        elif isinstance(a, str):
            resolved_args.append(_resolve_leaf(a))
        else:
            try:
                resolved_args.append(apply_classes(a))
            except DanglingChannelReference:
                resolved_args.append(a)

    # Normalise parameter names for operations whose frontend names differ from
    # the underlying ext_* function signatures.
    if operation == 'buffer' and 'quad_segs' in resolved_kwargs:
        resolved_kwargs['resolution'] = resolved_kwargs.pop('quad_segs')

    # Phase 4 (per-polygon color/optimization architecture): `select_group` may carry a semantic
    # `groupSelection` ({"groupBy": [...], "keys": [...]}) instead of (or alongside) raw flat
    # `indices` -- this is the additive glue between structural grouping and Phase 2's
    # `select_group` op. Only resolvable when the primary input is a bare (unbuilt) SmartShape --
    # a shape module chain has no group_keys to resolve against, so `groupSelection` is silently
    # ignored there (falls back to `indices` if also given, else selects nothing -- same as an
    # empty `indices` list). Design correction (post-Phase-4): grouping is no longer gated behind
    # `meld=False` -- circle_sectors/circle_rays/circle_segments always compute group_keys now, so
    # "a shape not built with meld=False has no group_keys to resolve" is no longer true; any
    # group-capable shape resolves here regardless of its `meld` setting (compound/fused keys from
    # meld=True are matched by resolve_group_selection same as plain ones).
    # NOTE (flag for next phase): this eagerly builds `primary` right here, with a throwaway
    # Context, purely to read off `.group_keys` -- then reuses that concrete geometry instead of
    # re-building later. For a deterministic (non-random/non-reactive) shape this is exactly
    # equivalent to building it once inside the real chain Context; for a shape with Randomizer/
    # ReactiveInput args it means this resolution happens independently of the chain's real
    # Context/seed sequencing. Not a correctness issue for the common "Explode a concrete shape"
    # case this phase targets, but worth revisiting if grouped shapes upstream of `select_group`
    # need to stay reactive/random.
    group_selection = resolved_kwargs.pop('groupSelection', None)
    if operation == 'select_group' and group_selection and isinstance(primary, SmartShape):
        built = primary.build()
        if primary.group_keys is not None:
            from api.py_patterns.models.shape_operations import resolve_group_selection
            resolved_kwargs['indices'] = resolve_group_selection(
                primary.group_keys, primary.group_by, group_selection
            )
        primary = built

    return ShapeModule(
        shape=primary,
        operation=operation,
        args=resolved_args,
        kwargs=resolved_kwargs,
        # Root-only (see _chain_node_to_module_data): reseeds numpy at construction time so a
        # reconstructed chain reproduces the exact geometry captured for it (ROADMAP 2.46).
        seed=module_data.get('seed'),
    )


def _eval_chain_node(node, shapes_data, origin_shapes=None):
    """
    Evaluate a ChainNodeData dict against shapes_data ({id: rings_list}).
    origin_shapes — optional {id: entry_dict} so SmartShape inputs can be resolved.
    Converts the chain to a ShapeModule tree and calls .build().
    """
    print("eval chain0", flush=True)
    module_data = _chain_node_to_module_data(node)
    print("eval chain1", flush=True)
    module      = _shape_module_data_to_py(module_data, shapes_data, origin_shapes)
    print("eval chain2", flush=True)
    if module is None:
        return None
    print("eval chain3",type(module), flush=True)

    context = Context()
    if isinstance(module, ShapeModule):
        result = module.build(context=context)
    elif isinstance(module, SmartShape):
        # No operations wrapping the SmartShape — build it directly to get geometry
        result = module.build(context=context)
    else:
        result = module  # already a shapely geometry
    print("eval chain4", flush=True)

    if result is not None and hasattr(result, 'is_empty') and not result.is_empty and not result.is_valid:
        result = result.buffer(0)
    print("eval chain5", type(result), flush=True)
    return result


@app.route('/api/chain/execute', methods=['POST'])
def execute_chain():
    import traceback as _tb
    print("exec chain0", flush=True)
    data         = request.get_json()
    # ROADMAP item 41: same channels-registry contract as the other channel-aware routes -- a
    # chain node's own args (leaf shape params, buffer/scale/etc. kwargs) can be channel-bound too.
    set_current_channels_registry(data.get('channels', {}))
    set_current_penalty_funs_registry_from_request(data)
    chain        = data.get('chain', {})
    shapes_full  = data.get('shapes', {})
    # Split into geometry data ({id: rings}) and origin data ({id: entry_with_origin})
    shapes_data   = {k: v['geom']   for k, v in shapes_full.items() if 'geom'   in v}
    origin_shapes = {k: v           for k, v in shapes_full.items() if 'origin' in v}
    print("exec chain1", flush=True)



    try:
        result = _eval_chain_node(chain, shapes_data, origin_shapes)
        # A chain resolving to None (e.g. a leaf shape id that no longer exists -- a stale
        # live-preview request racing a canvas reset, confirmed live) is a legitimate "nothing to
        # build" case, not a server error -- the debug print below used to crash on it
        # (AttributeError: 'NoneType' object has no attribute 'area'), turning an empty result
        # into a spurious 500. Return an empty-polygons response instead.
        if result is None:
            return jsonify({'polygons': [], 'error': 'Chain resolved to no geometry (missing or deleted input shape).'})
        print("result.area",result.area,flush=True)
        return jsonify({'polygons': scale_coords(geom_to_coords(result))})
    except Exception as e:
        print("e",_tb.print_exc(),flush=True)
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@app.route('/api/create-pattern', methods=['POST'])
@_log_perf('create-pattern')
def create_pattern():
    """
    Project face elements into lattice cells using transform_geom_cell_to_cell.
    Body:
        lattice: shape ID used as the lattice (MultiPolygon — one part per cell)
        face_element_repetition: ordered list of shape IDs (with repetitions)
        proj_meth:Literal['auto', 'homography', 'radial', 'mvc', 'prefer_radial']
        shapes: dict[id, {id, label, shapeClass, geom?:rings, origin?:ShapeOriginData}]
        alternate: bool, default False — mirror the face element left-right in every other
            row (or column) for a checkerboard-like alternating look.
        alternate_axis: 'rows' (default) | 'columns' — which axis to alternate on.
        cell_positions: optional [[row, col, sub], ...] matching the lattice's cell order
            (e.g. from the lattice-generate response) — required for `alternate` to know
            each cell's row/col, since PatternModule is built here from a single flattened
            [[cells]] group and can't derive row/col on its own.
        repetition_group: wallpaper-group repetition mode — 'p1' (default, no-op), 'p2'
            (180° rotation on checkerboard-parity cells), 'pm' (mirror reflection
            alternating by column parity), or 'custom' (see custom_transforms). Any other
            value (including the other 14 named wallpaper groups) currently falls back to
            the p1 no-op — see PatternModule._group_transform_for_cell.
        custom_transforms: for repetition_group='custom' — dict keyed by cell index
            (stringified) or "row,col", mapping to {"rotation": degrees, "reflect_angle":
            degrees | None}. reflect_angle is the actual mirror-axis angle (None = no
            reflection) — not a bool at a hardcoded 90° like an earlier version of this.
    Returns:
        polygons: list of polygon ring lists
    """
    import traceback as _tb
    try:
        data = request.get_json()
        # ROADMAP item 41: same channels-registry contract as the other channel-aware routes --
        # a face element's own params can be channel-bound (this is also the route an Optimizing
        # channel resolves through, since it needs a real PatternModule cell context).
        set_current_channels_registry(data.get('channels', {}))
        set_current_penalty_funs_registry_from_request(data)
        lattice_key = data.get('lattice', 'Background Lattice')
        repetition_ids = data.get('face_element_repetition', [])
        proj_meth = data.get('proj_meth', 'auto')
        seed = data.get('seed', None)
        if seed is not None:
            try: seed = int(seed)
            except (TypeError, ValueError): seed = None
        alternate = bool(data.get('alternate', False))
        alternate_axis = data.get('alternate_axis', 'rows')
        if alternate_axis not in ('rows', 'columns'):
            alternate_axis = 'rows'
        cell_positions = data.get('cell_positions')
        repetition_group = data.get('repetition_group') or 'p1'
        custom_transforms = data.get('custom_transforms') or {}
        print("proj_meth",proj_meth,flush=True)
        shapes_dict: dict = data.get('shapes', {})
        if lattice_key == 'Background Lattice':
            return jsonify({'error': 'Background Lattice is not yet supported. Please select a shape as the lattice.'}), 400

        if not repetition_ids:
            return jsonify({'error': 'No face elements specified.'}), 400

        from api.py_patterns.models.inputs import InputLayer
        from api.py_patterns.models.smart_shape import SmartShape
        from api.py_patterns.models.shape_module import ShapeModule
        from api.py_patterns.models.pattern_module import PatternModule

        EMPTY_ID = '__empty__'

        
        # Build geometry for simple (geom-bearing) shapes — needed for lattice + fallback
        geom_dict: dict = {}
        for sid, entry in shapes_dict.items():
            if 'geom' in entry:
                g = rings_list_to_geom(entry['geom'])
                if g is not None:
                    geom_dict[sid] = g

        # Get lattice cells
        lattice_geom = geom_dict.get(lattice_key)
        if lattice_geom is None:
            return jsonify({'error': f'Lattice shape not found or has no geometry.'}), 400

        cells = list(lattice_geom.geoms) if isinstance(lattice_geom, MultiPolygon) else [lattice_geom]

        # Validate face element IDs
        valid_ids = [sid for sid in repetition_ids
                     if sid == EMPTY_ID or sid in geom_dict or sid in shapes_dict]
        if not valid_ids:
            return jsonify({'error': 'No valid face element shapes found.'}), 400

        # Build face_elements dict: live SmartShape/ShapeModule for origin shapes, geom for simple
        face_elements: dict = {}
        for sid in set(valid_ids):
            if sid == EMPTY_ID:
                face_elements[sid] = Polygon()
                continue
            entry = shapes_dict.get(sid, {})
            origin = entry.get('origin')
            if origin:
                origin_type = origin.get('type')
                if origin_type == 'module':
                    chain_node = origin.get('chainNode', {})
                    module_data = _chain_node_to_module_data(chain_node)
                    simple_geoms_by_id = {
                        k: v['geom'] for k, v in shapes_dict.items() if 'geom' in v
                    }
                    # Pass full shapes_dict as origin_shapes so SmartShape inputs resolve
                    sm = _shape_module_data_to_py(module_data, simple_geoms_by_id, shapes_dict)
                    if sm is not None and isinstance(sm, (ShapeModule, SmartShape)):
                        face_elements[sid] = sm
                    else:
                        face_elements[sid] = geom_dict.get(sid, Polygon())
                elif origin_type == 'smart':
                    from api.func_interface import get_smart_shapes_function_map
                    shape_name = origin.get('shapeName', '')
                    raw_args   = origin.get('args', {})
                    func_map   = get_smart_shapes_function_map()
                    func       = func_map.get(shape_name)
                    if func is not None:
                        clean_args = clean_function_args(func, raw_args)
                        face_elements[sid] = SmartShape(shape_name, clean_args)
                    else:
                        face_elements[sid] = geom_dict.get(sid, Polygon())
                else:
                    face_elements[sid] = geom_dict.get(sid, Polygon())
            else:
                face_elements[sid] = geom_dict.get(sid, Polygon())

        output_layer_assignment = data.get('output_layer_assignment', {})

        # Build input_layers from image_transform (anchor + resolution + optional pixel data)
        input_layers_py = {}
        image_transform = data.get('image_transform')
        if image_transform:
            import base64 as _b64
            import io as _io
            from PIL import Image as _PILImage
            import numpy as _np
            anchor = tuple(image_transform.get('anchor', [0.0, 0.0]))
            resolution = tuple(image_transform.get('resolution', [1.0, 1.0]))
            pixels = None
            data_url = image_transform.get('dataUrl')
            if data_url and ',' in data_url:
                try:
                    _, b64 = data_url.split(',', 1)
                    img_pil = _PILImage.open(_io.BytesIO(_b64.b64decode(b64))).convert('RGB')
                    pixels = _np.array(img_pil, dtype=_np.float32) / 255.0
                except Exception as _e:
                    print(f"[create-pattern] image_transform decode error: {_e}", flush=True)
            input_layers_py['main_image'] = InputLayer(
                id='main_image', name='main_image',
                anchor=anchor, resolution=resolution, pixels=pixels,
            )

        # lattice is a list[list[list[Polygon]]]: one row, one col-group, flat cells
        lattice = [[cells]]

        pm = PatternModule(
            lattice=lattice,
            face_elements=face_elements,
            face_element_repetition=valid_ids,
            proj_meth=proj_meth,
            output_layer_assignment=output_layer_assignment,
            input_layers=input_layers_py,
            seed=seed,
            alternate=alternate,
            alternate_axis=alternate_axis,
            cell_positions=cell_positions,
            repetition_group=repetition_group,
            custom_transforms=custom_transforms,
        )
        geoms_by_layer = pm.build(format='flat', by_layer=True)

        # Serialize: {layer_id: {pattern_id, cells: [{cell_id, polygons}]}}
        by_layer_grouped = {}
        for layer_id, layer_data in geoms_by_layer.items():
            serialized_cells = []
            for cell in layer_data.get('cells', []):
                cell_polys = [
                    part
                    for geom in cell['geoms']
                    for part in geom_to_coords(geom)
                ]
                if cell_polys:
                    serialized_cells.append({
                        'cell_id': cell['cell_id'],
                        'polygons': cell_polys,
                        'source_id': cell.get('source_id'),
                        'seed': cell.get('seed'),
                    })
            by_layer_grouped[layer_id] = {
                'pattern_id': layer_data.get('pattern_id', ''),
                'cells': serialized_cells,
            }

        # Persist the recipe this pattern was built from (§3/§5 of
        # ROADMAP_DATABASE.md's highest-value near-term win: PatternModule.id was
        # always assigned but never round-tripped anywhere — now it is). Best-effort:
        # a persistence failure must never break the actual pattern-build response.
        try:
            from api.db.connection import get_db
            from api.db.persistence import save_pattern_module, save_pattern_dependencies
            _db_conn = get_db()
            save_pattern_module(
                _db_conn,
                pattern_id=pm.id,
                label=pm.label,
                seed=seed,
                proj_meth=proj_meth,
                repetition_group=repetition_group,
                lattice_ref={'lattice_shape_id': lattice_key},
                face_elements={sid: shapes_dict.get(sid, {}) for sid in set(valid_ids)},
                face_element_repetition=valid_ids,
                output_layer_assignment=output_layer_assignment,
                cell_positions=cell_positions,
                custom_transforms=custom_transforms,
                alternate=alternate,
                alternate_axis=alternate_axis,
            )
            save_pattern_dependencies(_db_conn, pm.id, list(set(valid_ids)))
            _db_conn.close()
        except Exception as _persist_err:
            print(f"[create-pattern] persistence error (non-fatal): {_persist_err}", flush=True)

        return jsonify({
            'pattern_id': pm.id,
            'geoms_by_layer': by_layer_grouped,
        })

    except Exception as e:
        print("e",e,flush=True)
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@app.route('/api/patterns/<pattern_id>', methods=['GET'])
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


@app.route('/api/smart-shapes/save', methods=['POST'])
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


@app.route('/api/smart-shapes/<shape_id>', methods=['GET'])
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


@app.route('/api/shape-modules/save', methods=['POST'])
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


@app.route('/api/shape-modules/<module_id>', methods=['GET'])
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


@app.route('/api/presets/save', methods=['POST'])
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


@app.route('/api/presets', methods=['GET'])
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


@app.route('/api/presets/<preset_id>', methods=['GET'])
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


@app.route('/api/presets/<preset_id>', methods=['DELETE'])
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

@app.route('/api/projects', methods=['GET'])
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


@app.route('/api/projects/<project_id>', methods=['GET'])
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
        conn.close()
        return jsonify(snapshot)
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@app.route('/api/projects/save', methods=['POST'])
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


@app.route('/api/projects/<project_id>', methods=['DELETE'])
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