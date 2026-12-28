"""Helpers shared by the route modules under api/routes (and re-exported by api/api.py).

Module-level request-scoped state (`_current_channels_registry`) lives here, next to the
functions that read/write it; read it as `_shared._current_channels_registry` from other
modules (a `from ... import` of the name would capture a stale binding)."""
from flask import request, jsonify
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

# ============================================================================
# Rolling error log — last N lines of every 5xx response, regardless of which
# route produced it. Lets you tail api_errors.log instead of scrolling terminal
# history to find where a given HTTP 500 actually came from.
# ============================================================================
API_ERROR_LOG_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'api_errors.log')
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

# ============================================================================
# Rolling perf log — round-trip timing for a handful of routes flagged as
# possibly slow (roadmap "App sometimes gets slow/unresponsive"). Not a general
# instrumentation layer, just @_log_perf('label') on the specific routes worth
# watching for now: lattice load, create-pattern, line post-process.
# ============================================================================
API_PERF_LOG_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'api_perf.log')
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
                # Splice the timing into the serialized object instead of parsing and re-encoding it: a big response (a pattern of
                # thousands of parts) used to be encoded, decoded and encoded again just to add this one key.
                if body.mimetype == 'application/json':
                    raw = body.get_data().rstrip()
                    if raw.startswith(b'{') and raw.endswith(b'}'):
                        has_keys = bool(raw[1:-1].strip())
                        body.set_data(raw[:-1] + (b', ' if has_keys else b'') + b'"_perf_ms": ' + str(round(elapsed_ms, 1)).encode() + b'}')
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

def geom_to_coords_fast(geom, ndigits=None):
    """The same structure as `geom_to_coords` ([[exterior, hole1, ...], ...] per polygon part), built from shapely's coordinate arrays instead of
    per-point Python lists, optionally rounded to `ndigits` decimals (shorter numbers also encode to JSON faster): for the big pattern responses."""
    import numpy as np
    import shapely
    if geom is None or geom.is_empty:
        return []
    parts = list(geom.geoms) if hasattr(geom, 'geoms') else [geom]
    out = []
    for p in parts:
        if isinstance(p, MultiPolygon) or hasattr(p, 'geoms'):
            out.extend(geom_to_coords_fast(p, ndigits))
            continue
        if not isinstance(p, Polygon) or p.is_empty:
            continue
        rings = [p.exterior, *p.interiors]
        out.append([(np.round(c, ndigits) if ndigits is not None else c).tolist() for c in (shapely.get_coordinates(r) for r in rings)])
    return out

# Image layers the CURRENT request carries (`input_layers`: {layer_id: {anchor, resolution, dataUrl}}), decoded to InputLayer objects: read by the Voronoi
# lattice (an image layer guides its cells) and by the pattern's reactive inputs. Module state like the channel registry above.
_current_input_layers: dict = {}
_decoded_pixels: dict = {}  # decoded pixels by the data URL's hash: the same image is re-sent with every request of a session
_DECODED_PIXELS_MAX = 6


def build_input_layers(data: dict) -> dict:
    """{layer_id: InputLayer} from the request's `input_layers` (and `image_transform`, kept under 'main_image')."""
    import base64, io
    import numpy as np
    from PIL import Image
    from api.py_patterns.models.inputs import InputLayer

    def one(layer_id, spec):
        anchor = tuple(spec.get('anchor', [0.0, 0.0]))
        resolution = tuple(spec.get('resolution', [1.0, 1.0]))
        pixels = None
        data_url = spec.get('dataUrl')
        if data_url and ',' in data_url:
            try:
                key = hash(data_url)
                pixels = _decoded_pixels.get(key)
                if pixels is None:
                    _, b64 = data_url.split(',', 1)
                    pixels = np.array(Image.open(io.BytesIO(base64.b64decode(b64))).convert('RGB'), dtype=np.float32) / 255.0
                    if len(_decoded_pixels) >= _DECODED_PIXELS_MAX:
                        _decoded_pixels.pop(next(iter(_decoded_pixels)))
                    _decoded_pixels[key] = pixels
            except Exception as e:
                print(f"[input layers] image layer {layer_id} decode error: {e}", flush=True)
        return InputLayer(id=str(layer_id), name=str(layer_id), anchor=anchor, resolution=resolution, pixels=pixels)

    layers = {str(lid): one(lid, spec) for lid, spec in (data.get('input_layers') or {}).items()}
    if data.get('image_transform'):
        layers['main_image'] = one('main_image', data['image_transform'])
    return layers


def set_current_input_layers(layers: dict) -> None:
    global _current_input_layers
    _current_input_layers = layers or {}


def set_current_input_layers_from_request(data: dict) -> None:
    _request_warnings.clear()  # a new request: the warnings of the previous one are gone
    set_current_input_layers(build_input_layers(data) if (data.get('input_layers') or data.get('image_transform')) else {})


def current_input_layers() -> dict:
    """All image layers of the current request (for a builder invoked inside a request that already carries them, e.g. a saved pattern)."""
    return dict(_current_input_layers)


def get_input_layer(layer_id):
    """The current request's image layer of that id (an InputLayer with `.pixels`), or None."""
    return _current_input_layers.get(str(layer_id)) if layer_id is not None else None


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

# Broken inputs met while serving ONE request (a binding to a channel that is not in the request, ...): the request degrades to the
# parameter's default instead of failing, and the route reports these so the UI can tell the user. Cleared whenever a channel-aware
# request starts (set_current_channels_registry), module state like the registry itself.
_request_warnings: list = []


def add_request_warning(code: str, message: str, **extra) -> None:
    entry = {'code': code, 'message': message, **extra}
    if entry not in _request_warnings:
        _request_warnings.append(entry)


def get_request_warnings() -> list:
    return list(_request_warnings)


def set_current_channels_registry(channels: dict) -> None:
    global _current_channels_registry
    _current_channels_registry = channels or {}
    _request_warnings.clear()

def set_current_penalty_funs_registry_from_request(data: dict) -> None:
    """Mirrors set_current_channels_registry above, for the optimizer-engine upgrade's
    PenaltyFun registry (channels.py) -- a request carrying `penalty_funs: {id: PenaltyFun-dict}`
    alongside `channels` populates channels.py's own module-level registry so an OptimizerRange's
    `penalty_fun_id` can be resolved by `resolve_optimizing_channel`. No-op (empty registry) for
    any request that doesn't send one, same as channels."""
    from api.py_patterns.models.channels import set_current_penalty_funs_registry
    set_current_penalty_funs_registry(data.get('penalty_funs', {}))

def set_current_reference_geoms_registry_from_request(data: dict) -> None:
    """ROADMAP ("Optimizing channel's reference-shape comparison is fully stubbed"): mirrors
    set_current_penalty_funs_registry_from_request above -- a request carrying
    `reference_shapes: {shapeId: rings}` (the frontend's own `ShapeRings`/list-of-rings wire
    format, same as any other shape-geometry payload in this app) populates channels.py's own
    module-level registry, keyed by raw shape id, so `resolve_optimizing_channel` can build real
    Shapely geometries for whichever ids a channel's own `reference_shape_ids` names. No-op (empty
    registry) for any request that doesn't send one -- an OptimizingChannel with no reference
    shapes configured, or a build that doesn't involve one at all, is completely unaffected."""
    from api.py_patterns.models.channels import set_current_reference_geoms_registry
    raw = data.get('reference_shapes', {}) or {}
    geoms = {}
    for shape_id, rings in raw.items():
        try:
            poly = rings_to_polygon(rings)
        except Exception:
            poly = None
        if poly is not None and not poly.is_empty:
            geoms[shape_id] = poly
    set_current_reference_geoms_registry(geoms)

def set_current_height_layer_registry_from_request(data: dict) -> None:
    """The "Warp by Height Map" chain op (`ext_warp_height_map`, shape_operations.py) needs an
    ALREADY-RESOLVED `list[HeightLayer]` stack per height-map-layer id at op-execution time --
    same "populate once per request, keyed by id" convention as
    `set_current_reference_geoms_registry_from_request` above, for the identical shaped problem
    (a chain op needing to look up something by a real-shape/layer id it can't resolve itself, see
    `height_layer.py`'s own doc comment on why this resolution belongs in api.py, not there).

    A request carrying `height_map_layers: {layerId: [...layer specs, same shape
    `/api/height-layers/preview` accepts...]}` gets each entry's masks resolved the SAME way
    `/api/pattern-projection/warp`'s own route already does (a mask node references real 2D-editor
    shapes by id via `_eval_chain_node`, needing this request's own `shapes` dict), then built into
    a real `HeightLayer` stack via `height_layer_stack_from_specs`. No-op (empty registry) for any
    request that doesn't send one -- a chain with no warp op, or one whose height-map-layer id
    isn't in the registry, degrades to an empty stack (height 0 everywhere), not an error."""
    from api.py_patterns.models.height_layer import height_layer_stack_from_specs, set_current_height_layer_registry
    raw = data.get('height_map_layers', {}) or {}
    if not raw:
        set_current_height_layer_registry({})
        return
    shapes_full = data.get('shapes', {})
    shapes_data = {k: v['geom'] for k, v in shapes_full.items() if 'geom' in v}
    origin_shapes = {k: v for k, v in shapes_full.items() if 'origin' in v}
    registry = {}
    for height_map_layer_id, layer_specs in raw.items():
        masks = {}
        for spec in layer_specs:
            mask_node = spec.get('mask')
            spec_id = spec.get('id')
            if not mask_node or not spec_id:
                continue
            try:
                mask_geom = _eval_chain_node(mask_node, shapes_data, origin_shapes)
            except Exception:
                mask_geom = None
            masks[spec_id] = mask_geom if mask_geom is not None else Polygon()
        registry[height_map_layer_id] = height_layer_stack_from_specs(layer_specs, masks=masks)
    set_current_height_layer_registry(registry)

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


def _resolve_seq_part(v):
    """start/stop/num of a Seq chip may be bound to a channel: `apply_classes` turns that into a ChannelBinding, which has to become a number
    HERE, while the list is expanded (a Seq's length cannot wait for a per-cell value). Random/manual/calc channels resolve as they are; a
    reactive one needs a pattern cell, so its own default stands in."""
    from api.py_patterns.models.channels import ChannelBinding
    if isinstance(v, ChannelBinding):
        try:
            return v.resolve()
        except Exception:
            if v.default is None:
                raise ValueError('a reactive channel has no value outside a pattern cell and no default')
            return v.default
    return v


def apply_classes(param):
    if isinstance(param, dict):
        if param.get('__channelBinding__'):
            from api.py_patterns.models.channels import channel_binding_from_dict
            try:
                param = channel_binding_from_dict(param, _current_channels_registry)
            except ValueError as e:
                print(f"[apply_classes] dropping param -- {e}", flush=True)
                add_request_warning('missing_channel', f"An input is bound to a channel that does not exist ({param.get('channelId')}); its default is used.",
                                    channel_id=param.get('channelId'))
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
                # start/stop/num may each be a channel-bound (Dynamic) value: resolve to a number first.
                try:
                    start, stop, num = (_resolve_seq_part(apply_classes(el.get(k, 0))) for k in ('start', 'stop', 'num'))
                    num = int(round(num))
                except (DanglingChannelReference, TypeError, ValueError):
                    continue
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
            elif (isinstance(el, dict) and el.get('__channelBinding__')
                  and isinstance(el.get('n'), (int, float)) and el['n'] > 1):
                # One list entry bound to a channel that stands for n values: a random channel gives n independent draws (made here, at expansion,
                # since a channel normally yields one shared value), any other channel n copies of its value.
                n = int(el['n'])
                rest = {k: v for k, v in el.items() if k != 'n'}
                try:
                    probe = apply_classes(rest)
                    if probe.channel.kind == 'random':
                        expanded.extend(_resolve_seq_part(apply_classes(rest)) for _ in range(n))
                    else:
                        expanded.extend(apply_classes(rest) for _ in range(n))
                except DanglingChannelReference:
                    pass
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


def _resolve_randomizer_to_native(rand):
    """Run a single Randomizer instance and return a JSON-serialisable Python value."""
    import numpy as _np
    result = rand.run()
    if isinstance(result, _np.ndarray):
        return result.item() if result.size == 1 else result.tolist()
    return result.item() if hasattr(result, 'item') else result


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
        secondary_node = op.get('secondaryInput') or {'shapes': [], 'ops': []}
        secondary = _chain_node_to_module_data(secondary_node)
        # A union with nothing to union WITH (unlike difference, say) is the union of the shape's own parts: it merges what overlaps or touches
        if operation == 'union' and not secondary_node.get('shapes') and not secondary_node.get('ops'):
            current = {'shape': current, 'operation': 'unary_union', 'args': [], 'kwargs': params, 'skeleton': None, 'shapeClass': 'ShapeModule'}
            continue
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


def smart_shape_at_center(shape_name, clean_args, center, scale_xy=None):
    """A smart shape regenerates at raw (origin-centred) coordinates, but the real shape sits elsewhere (inserted at the view centre, maybe moved since): build
    it now and move it onto its live bbox centre `center`, so what is made of it (a chain, a pattern's face element, which is placed relative to its lattice
    cell) lands where the shape really is. Without a `center` it stays at the raw coordinates. `scale_xy`: the shape is also scaled by that factor about its own
    centre (a pattern whose lattice was scaled scales its face elements with it)."""
    from api.py_patterns.models.smart_shape import SmartShape
    from api.py_patterns.models.shape_module import ShapeModule
    live = SmartShape(shape_name, clean_args)
    if not (center and len(center) == 2):
        return live
    built = SmartShape(shape_name, clean_args).build(context=Context())
    if built is None or getattr(built, 'is_empty', True):
        return live
    from shapely import affinity
    minx, miny, maxx, maxy = built.bounds
    dx, dy = center[0] - (minx + maxx) / 2, center[1] - (miny + maxy) / 2
    scaled = bool(scale_xy) and (abs(scale_xy[0] - 1.0) > 1e-12 or abs(scale_xy[1] - 1.0) > 1e-12)
    if scaled:
        built = affinity.scale(built, xfact=scale_xy[0], yfact=scale_xy[1], origin='center')
    if live.is_dependent or live.is_random:
        if scaled:
            live = ShapeModule(shape=live, operation='scale', args=[], kwargs={'xfact': scale_xy[0], 'yfact': scale_xy[1], 'origin': 'center'})
        # A shape with reactive / random inputs must stay LIVE: built here it would be frozen (every reactive input at its default, one random draw), and a
        # pattern would then repeat that one frozen shape in every cell. The move onto the real centre is a translate step on top of it, with the offset the
        # default build gave.
        return ShapeModule(shape=live, operation='translate', args=[], kwargs={'xoff': dx, 'yoff': dy})
    return affinity.translate(built, dx, dy)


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
                    return smart_shape_at_center(shape_name, clean_args, entry.get('center'), entry.get('scale_xy'))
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
    # `meld=False` -- circle_sectors/circle_rays always compute group_keys now (circle_segments
    # was consolidated into circle_sectors(n=1) and deleted), so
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
