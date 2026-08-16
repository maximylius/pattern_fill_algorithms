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
from shapely.geometry import Polygon, MultiPolygon, LinearRing, LineString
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


def _sample_reactive_dict(d):
    """Wrap a ``__reactive__`` dict as a ReactiveInput instance."""
    import inspect
    from api.py_patterns.models.inputs import ReactiveInput
    sig = inspect.signature(ReactiveInput.__init__)
    valid_params = {k for k in sig.parameters if k != 'self'}
    kwargs = {k: d[k] for k in valid_params if k in d and d[k] is not None}
    return ReactiveInput(**kwargs)

def apply_classes(param):
    if isinstance(param, dict):
        if param.get('__reactive__'):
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
                # 'realization' is a frontend-only field — never a valid Randomizer kwarg
                kwargs = {k: apply_classes(v) for k, v in param.items() if not k.startswith('_') and k != 'realization' and v is not None and v != ''}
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
            param = {k: apply_classes(v) for k, v in param.items()}
    elif isinstance(param,list):
        param = [apply_classes(el) for el in param]
    return param

def clean_function_args(func, args, set_plot_false=True):
    """Clean and validate function arguments, handling randomizers, reactive inputs, and skipping invalid types."""
    sig = inspect.signature(func)
    clean_args = {k: apply_classes(v) for k, v in args.items() if k in sig.parameters}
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
    load a pattern picture -> detect likely lattice vectors/type. Draft pipeline already existed
    in py_patterns/detect_pattern.py (autocorrelation-based, cv2/scipy/skimage) but was never
    reachable from the frontend -- this route + candidates_to_json() is that wiring. Auto-crop,
    n_reps_vert/hori bounds, and the repetition-pattern checklist from the full roadmap spec are
    NOT implemented here; this is the first slice (upload -> ranked lattice-type candidates)."""
    import base64 as _b64
    try:
        import cv2 as _cv2
        import numpy as _np
        from py_patterns.detect_pattern import run_lattice_pipeline, candidates_to_json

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


@app.route('/api/image/infer-stencil-layers', methods=['POST'])
def infer_stencil_layers_route():
    """Wires up py_patterns/infer_stencil_layers.py (K-means multi-layer graffiti-stencil
    pipeline) -- existed on disk but was never reachable from the frontend until this route.
    Unlike detect-pattern's underlying functions (which were extended to accept an in-memory
    decoded array), process_stencil_pipeline() only takes a file path, and wasn't touched here
    to keep this route additive -- so the decoded upload is written to a NamedTemporaryFile and
    the path handed in, then the file is removed in a finally block either way."""
    import base64 as _b64
    import tempfile as _tempfile
    try:
        from py_patterns.infer_stencil_layers import process_stencil_pipeline

        data = request.get_json()
        image_b64 = data.get('image', '')
        if not image_b64:
            return jsonify({'error': 'Missing image'}), 400

        num_colors = int(data.get('num_colors', 4))
        min_area_pixels = int(data.get('min_area_pixels', 150))
        mode = data.get('mode', 'overlap')
        # Optional roadmap addition: explicit target colors instead of letting K-means pick
        # arbitrary starting centers -- list of [r,g,b] triples, or None/empty to keep the
        # original auto-palette behavior.
        target_colors = data.get('target_colors') or None

        raw = _b64.b64decode(image_b64.split(',')[-1])
        tmp_path = None
        try:
            with _tempfile.NamedTemporaryFile(suffix='.png', delete=False) as tmp:
                tmp.write(raw)
                tmp_path = tmp.name
            payload_json = process_stencil_pipeline(
                tmp_path, num_colors=num_colors, min_area_pixels=min_area_pixels, mode=mode,
                target_colors=target_colors,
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

    try:
        data = request.get_json()
        shape_name = data.get('shape_name')
        args = data.get('args', {})
        scale_xy = data.get('scale', [1, 1])

        func_map = get_smart_shapes_function_map()
        func = func_map.get(shape_name)
        if func is None:
            return jsonify({'error': f'Unknown shape: {shape_name}', 'available_shapes': list(func_map.keys())}), 400

        # Resolve raw arg dicts (Randomizer/ReactiveInput) into Python objects
        clean_args = clean_function_args(func, args)

        # Eagerly run any Randomizer instances so we can:
        #   (a) build with concrete values, and
        #   (b) return the realized values to the frontend for storage.
        realizations: dict = {}
        resolved_args: dict = {}
        for k, v in clean_args.items():
            if isinstance(v, Randomizer):
                realized = _resolve_randomizer_to_native(v)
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
        result = sm.build()

        if result is None or result.is_empty:
            return jsonify({'polygons': [], 'realizations': realizations})
        print("result.area", result.area, flush=True)
        coords = scale_coords(geom_to_coords(result))
        return jsonify({'polygons': coords, 'realizations': realizations})
    except Exception as e:
        import sys
        print(f"Error in generate_smart_shape for {data.get('shape_name')}: {str(e)}", file=sys.stderr)
        traceback.print_exc(file=sys.stderr)
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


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

    try:
        data = request.get_json()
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
      2. unary_union to merge any overlapping parts
      3. optionally smooth_geom (simplify + morphological closing)
    Body: { rings: list[list[ring]], smooth: bool, simplify_tolerance: float, buffer_distance: float }
    Returns: { polygons: list[polygon_rings] }
    """
    import traceback as _tb
    try:
        from py_patterns.geom_helpers.smooth import smooth_geom # TODO maybe replae with shape_operations import
        data = request.get_json()
        raw_rings        = data.get('rings', [])
        do_smooth        = data.get('smooth', True)
        simplify_tol     = float(data.get('simplify_tolerance', 0.5))
        buffer_dist      = float(data.get('buffer_distance', 1.0))
        pen_scale_y      = float(data.get('pen_scale_y', 1.0))
        tip_rotation     = float(data.get('tip_rotation', 0.0))   # degrees

        polys = [rings_to_polygon(r) for r in raw_rings]
        polys = [p for p in polys if p is not None and not p.is_empty]
        if not polys:
            return jsonify({'polygons': []})

        # 1. Fix each part
        polys = [p.buffer(0) if not p.is_valid else p for p in polys]
        # 2. Merge overlapping parts
        geom = ext_unary_union(polys) if len(polys) > 1 else polys[0]
        geom = geom.buffer(0) if not geom.is_valid else geom
        # 3. Optional smooth: scale by y-scale×rotation, buffer, unscale
        if do_smooth:
            import math as _math
            theta   = _math.radians(tip_rotation)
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
                geom = ext_affine_transform(geom, [a, b, b, e, 0, 0])
            geom = smooth_geom(geom, simplify_tolerance=simplify_tol, buffer_distance=buffer_dist)
            if needs_scale:
                # Inverse: scale Y by 1/sy in the tip's rotated frame
                inv_sy  = 1.0 / sy
                a_inv   = cos_t**2 + inv_sy * sin_t**2
                b_inv   = (1 - inv_sy) * sin_t * cos_t
                e_inv   = sin_t**2 + inv_sy * cos_t**2
                geom = ext_affine_transform(geom, [a_inv, b_inv, b_inv, e_inv, 0, 0])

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
            result = skeleton_guess(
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
    """Cut each given shape's polygon(s) along an open LineString (a finalized Vector Path)
    using shapely.ops.split -- the Roadmap "Vector Path as a subtract/split shape" core
    deliverable: a line that fully crosses a polygon's boundary splits it into two (or more)
    separate polygons, rather than the polygon-vs-polygon hole subtraction /api/subtract-hole
    does.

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
        # Multiple inputs in the same field → fold into binary unions
        # union(s1, s2, s3) = union(union(s1, s2), s3)
        current = shapes[0]
        for label in shapes[1:]:
            current = {'shape': current, 'operation': 'union', 'args': [label], 'kwargs': {}, 'skeleton': None, 'shapeClass': 'ShapeModule'}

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
        return {'shape': current, 'operation': None, 'args': [], 'kwargs': {}, 'skeleton': None, 'shapeClass': 'ShapeModule'}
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
    RandomizerValue dicts ({__type__}) become Randomizer instances.
    ReactiveValue dicts ({__reactive__}) become ReactiveInput instances.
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
    resolved_kwargs  = {}
    reactive_inputs  = []
    for k, v in module_data.get('kwargs', {}).items():
        if isinstance(v, dict) and v.get('__reactive__'):
            ri = _sample_reactive_dict(v)
            resolved_kwargs[k] = ri
            reactive_inputs.append(ri)
        elif isinstance(v, dict) and '__type__' in v:
            resolved_kwargs[k] = _build_randomizer_instance(v)
        else:
            resolved_kwargs[k] = v

    # ── Resolve args (may contain nested ShapeModuleData or bare ids) ─────────
    resolved_args = []
    for a in module_data.get('args', []):
        if isinstance(a, dict) and 'operation' in a and 'shape' in a:
            resolved_args.append(_shape_module_data_to_py(a, shapes_data, origin_shapes))
        elif isinstance(a, dict) and a.get('__reactive__'):
            ri = _sample_reactive_dict(a)
            resolved_args.append(ri)
            reactive_inputs.append(ri)
        elif isinstance(a, dict) and '__type__' in a:
            resolved_args.append(_build_randomizer_instance(a))
        elif isinstance(a, str):
            resolved_args.append(_resolve_leaf(a))
        else:
            resolved_args.append(a)

    # Normalise parameter names for operations whose frontend names differ from
    # the underlying ext_* function signatures.
    if operation == 'buffer' and 'quad_segs' in resolved_kwargs:
        resolved_kwargs['resolution'] = resolved_kwargs.pop('quad_segs')

    return ShapeModule(
        shape=primary,
        operation=operation,
        args=resolved_args,
        kwargs=resolved_kwargs,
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
    chain        = data.get('chain', {})
    shapes_full  = data.get('shapes', {})
    # Split into geometry data ({id: rings}) and origin data ({id: entry_with_origin})
    shapes_data   = {k: v['geom']   for k, v in shapes_full.items() if 'geom'   in v}
    origin_shapes = {k: v           for k, v in shapes_full.items() if 'origin' in v}
    print("exec chain1", flush=True)



    try:
        result = _eval_chain_node(chain, shapes_data, origin_shapes)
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
            (stringified) or "row,col", mapping to {"rotation": degrees, "reflect": bool}.
    Returns:
        polygons: list of polygon ring lists
    """
    import traceback as _tb
    try:
        data = request.get_json()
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
                    serialized_cells.append({'cell_id': cell['cell_id'], 'polygons': cell_polys})
            by_layer_grouped[layer_id] = {
                'pattern_id': layer_data.get('pattern_id', ''),
                'cells': serialized_cells,
            }

        # Persist the recipe this pattern was built from (§3/§5 of
        # DATABASE_ROADMAP.md's highest-value near-term win: PatternModule.id was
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