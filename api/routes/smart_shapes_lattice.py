"""Interface-loading routes plus smart-shape and lattice-element generation."""
from flask import Blueprint, request, jsonify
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

bp = Blueprint('smart_shapes_lattice', __name__)

from api.routes._shared import (
    SHAPE_SCALE,
    _append_perf_log,
    _log_perf,
    _resolve_randomizer_to_native,
    clean_function_args,
    geom_to_coords,
    scale_coords,
    set_current_channels_registry,
    set_current_input_layers_from_request,
    get_request_warnings,
    set_current_height_layer_registry_from_request,
    set_current_penalty_funs_registry_from_request,
    set_current_reference_geoms_registry_from_request,
)
from api.routes import _shared

@bp.route('/api/load-interface/progress-easing/defaults', methods=['GET'])
def get_progress_easing_defaults():
    from api.func_interface import get_default_params_for_funcs_from_progress_easing
    return jsonify(get_default_params_for_funcs_from_progress_easing())

@bp.route('/api/load-interface/progress-easing/descriptions', methods=['GET'])
def get_progress_easing_descriptions():
    """One-line description per easing function, from its docstring -- shown as a tooltip in
    EasingPicker.tsx so users can tell what e.g. 'bias_transformer' actually does without guessing."""
    from api.func_interface import get_progress_easing_descriptions
    return jsonify(get_progress_easing_descriptions())


@bp.route('/api/progress-easing/values', methods=['POST'])
def get_progress_easing_values():
    data = request.get_json()
    func_name = data.get('func_name')
    kwargs = {k: v for k, v in data.get('kwargs', {}).items()}
    import py_patterns.progress_easing as progress_easing
    from api.func_interface import get_vals_non_default_params
    result = get_vals_non_default_params(func_name, progress_easing, kwargs=kwargs)
    return jsonify({'values': result['values']})


@bp.route('/api/load-interface/smart-shapes/generate', methods=['POST'])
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
        set_current_reference_geoms_registry_from_request(data)
        set_current_height_layer_registry_from_request(data)
        set_current_input_layers_from_request(data)

        func_map = get_smart_shapes_function_map()
        func = func_map.get(shape_name)
        if func is None:
            return jsonify({'error': f'Unknown shape: {shape_name}', 'available_shapes': list(func_map.keys())}), 400

        # Resolve raw arg dicts (Randomizer/ReactiveInput/ChannelBinding) into Python objects
        clean_args = clean_function_args(func, args)

        # The randomizers below draw from numpy's global stream: seed it from the shape's seed so the same seed always gives the same shape, and
        # from fresh entropy when none is set (otherwise it continues wherever the previous request left it and repeats a few outcomes).
        import numpy as _np_seed_mod
        _shape_seed = clean_args.get('seed')
        if isinstance(_shape_seed, (int, float)) and not isinstance(_shape_seed, bool):
            _np_seed_mod.random.seed(int(_shape_seed) % (2 ** 32))
        else:
            _np_seed_mod.random.seed(None)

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
        # behind `meld=False` -- circle_sectors/circle_rays always compute it (circle_segments
        # was consolidated into circle_sectors(n=1) and deleted), and
        # SmartShape.build() always picks it up onto sm.group_keys/sm.group_by when the underlying
        # generator returns one (see smart_shape.py's build() docstring). Nothing to request here
        # any more -- just build, then check sm.group_keys below like before.
        result = sm.build()

        if result is None or result.is_empty:
            return jsonify({'polygons': [], 'realizations': realizations})
        print("result.area", result.area, flush=True)
        coords = scale_coords(geom_to_coords(result))
        response = {'polygons': coords, 'realizations': realizations, 'warnings': get_request_warnings()}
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
            if getattr(sm, 'cut_chords', None) is not None:
                response['cutChords'] = sm.cut_chords
        # The shape's own anchor point (see smart_shape_helpers._last_anchor_point): the editor pins it, not the bounding-box centre, when the shape is edited.
        if getattr(sm, 'anchor_point', None) is not None:
            response['anchorPoint'] = {'x': sm.anchor_point[0] * SHAPE_SCALE, 'y': sm.anchor_point[1] * SHAPE_SCALE}
        # The affine matrix applied after the build (size / rotate / skew steps): the on-canvas cut and ring handles are laid out before it.
        if getattr(sm, 'cut_transform', None) is not None:
            a, b, d, e, xo, yo = sm.cut_transform
            response['cutTransform'] = [a, b, d, e, xo * SHAPE_SCALE, yo * SHAPE_SCALE]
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
                _shared._current_channels_registry, previous=previous_resolved,
            )
            response['resolvedColors'] = {_json.dumps(list(k), separators=(',', ':')): v for k, v in resolved.items()}
        return jsonify(response)
    except Exception as e:
        import sys
        print(f"Error in generate_smart_shape for {data.get('shape_name')}: {str(e)}", file=sys.stderr)
        traceback.print_exc(file=sys.stderr)
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@bp.route('/api/load-interface/wiggle-params', methods=['GET'])
def get_wiggle_params():
    from api.func_interface import get_make_wiggly_interface
    return jsonify([{'name': k, **v} for k, v in get_make_wiggly_interface().items() if k != 'coords'])


@bp.route('/api/load-interface/randomizers', methods=['GET'])
def get_randomizers():
    from api.func_interface import get_randomizers as _get_randomizers
    return jsonify(_get_randomizers())


@bp.route('/api/load-interface/smart-shapes', methods=['GET'])
def get_smart_shapes():
    import traceback
    try:
        from api.func_interface import get_smart_shapes as _get_smart_shapes
        return jsonify(_get_smart_shapes())
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@bp.route('/api/load-interface/lattice-elements', methods=['GET'])
def get_lattice_elements():
    import traceback
    try:
        from api.func_interface import get_lattice_interface
        return jsonify(get_lattice_interface())
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500



class LatticeError(ValueError):
    """A lattice request that cannot be built (unknown lattice, empty target cell, ...): reported as HTTP 400."""


def build_lattice_geometry(data: dict) -> dict:
    """One lattice from `{name, args, scale?, row_index?, col_index?, el_index?}`: all cells, scaled and translated so the target (centre)
    cell sits at (0, 0), plus the anchor offset. Shared by the lattice-element route and `/api/create-pattern` (a pattern carries its lattice as
    this recipe; the lattice itself is never an inserted shape). Returns the `offset_geom` MultiPolygon, `target_flat` (index of the centre cell),
    `cell_positions` ([row, col, sub] per cell), `ncols`/`nrows` and the phase timings."""
    from api.func_interface import get_lattice_function_map
    _t_start = time.perf_counter()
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
        raise LatticeError(f'Unknown lattice: {lattice_name}')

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
        import importlib
        _lp = importlib.import_module(func.__module__.rsplit('.', 1)[0] + '.lattice_projections')
        _lp.LAST_WARP_CURVATURE[0] = 0.0
        result_raw = func(**call_kwargs)
        effective_curvature = float(_lp.LAST_WARP_CURVATURE[0])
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
                raise LatticeError('Target cell is empty')
            center_cell_raw = all_polys[target_flat]
        else:
            raise LatticeError('Invalid lattice result format')

        if not center_cell_raw or center_cell_raw.is_empty:
            raise LatticeError('Target cell is empty')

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
            raise LatticeError('Target cell is empty after scaling')

        all_geom = ext_MultiPolygon(processed_polygons)
        center_raw = (float(target_centroid.x), float(target_centroid.y))
        offset_geom = ext_translate(all_geom, xoff=-target_centroid.x, yoff=-target_centroid.y)
        if anchor_x or anchor_y:
            offset_geom = ext_translate(offset_geom, xoff=anchor_x, yoff=anchor_y)
        _t_normalize = time.perf_counter()

    return {
        'offset_geom': offset_geom, 'target_flat': target_flat, 'cell_positions': cell_positions, 'ncols': ncols, 'nrows': nrows,
        'lattice_name': lattice_name, 'timing': (_t_start, _t_setup, _t_generate, _t_normalize),
        # The curvature the lattice was bent with (0: flat) and the frame of `offset_geom`: final = raw - center_raw + anchor (for a lattice scaled 1:1).
        'curvature': effective_curvature, 'center_raw': center_raw, 'anchor': (float(anchor_x), float(anchor_y)),
    }


# Serializes the heavy generate/normalize/scale work in generate_lattice_element below — see the
# comment at its call site for why (concurrent CPU-bound requests thrashing under the GIL).
_LATTICE_GENERATE_LOCK = threading.Lock()


@bp.route('/api/load-interface/lattice-elements/generate', methods=['POST'])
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
        set_current_input_layers_from_request(data)

        try:
            built = build_lattice_geometry(data)
        except LatticeError as e:
            return jsonify({'error': str(e)}), 400
        offset_geom, target_flat, cell_positions = built['offset_geom'], built['target_flat'], built['cell_positions']
        ncols, nrows, lattice_name = built['ncols'], built['nrows'], built['lattice_name']
        _t_start, _t_setup, _t_generate, _t_normalize = built['timing']

        response = jsonify({
            'polygons': geom_to_coords(offset_geom),
            'centered_index': target_flat,
            'warnings': get_request_warnings(),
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


@bp.route('/api/load-interface/lattice-elements/infer-from-polygon', methods=['POST'])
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
