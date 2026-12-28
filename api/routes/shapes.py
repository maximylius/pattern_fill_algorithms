"""Shape-geometry routes (process/delete, transform, skeleton, union/difference, subtract-hole, split-path, line post-process, reroll, color-binding resolution)."""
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

bp = Blueprint('shapes', __name__)

from api.routes._shared import (
    set_current_input_layers_from_request,
    _log_perf,
    _resolve_randomizer_to_native,
    clean_function_args,
    geom_to_coords,
    rings_to_polygon,
    scale_coords,
    set_current_channels_registry,
    set_current_height_layer_registry_from_request,
    set_current_penalty_funs_registry_from_request,
    set_current_reference_geoms_registry_from_request,
)
from api.routes import _shared

@bp.route('/api/process-shapes', methods=['POST'])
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

@bp.route('/api/delete-shapes', methods=['POST'])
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


@bp.route('/api/resolve-color-binding', methods=['POST'])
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
        set_current_reference_geoms_registry_from_request(data)
        set_current_height_layer_registry_from_request(data)
        color = _resolve_color_binding_spec(binding, _shared._current_channels_registry)
        if color is None:
            return jsonify({'error': 'binding resolved to no color'}), 400
        return jsonify({'color': color})
    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        return jsonify({'error': str(e)}), 500


def _apply_image_fit(resolved: dict, group_keys: list, group_geoms: list, image_fit: dict, data: dict) -> dict:
    """`resolved` with the colour of every piece replaced by what the image fit says (see resolve_group_color_rule_route)."""
    from shapely.geometry import Polygon
    from api.py_patterns.pixel_transformer import fit_polygon_colors_to_image, fit_polygon_colors_to_palette
    set_current_input_layers_from_request(data)
    reference = _shared.get_input_layer(image_fit.get('layerId'))
    if reference is None or reference.pixels is None:
        _shared.add_request_warning('missing_image_layer', f"The colour fit reads the image layer '{image_fit.get('layerId')}', which is not available.", layer_id=image_fit.get('layerId'))
        return resolved
    polys = []
    for g in group_geoms:
        try:
            polys.append(Polygon(g['exterior'], g.get('holes') or []).buffer(0))
        except Exception:
            polys.append(Polygon())
    ref = {'pixels': reference.pixels, 'anchor': reference.anchor, 'resolution': reference.resolution}
    entries = []
    for item in image_fit.get('palette') or []:
        if isinstance(item, str):
            entries.append({'color': item})
        elif isinstance(item, dict):
            layer = _shared.get_input_layer(item.get('image_layer'))
            if layer is None or layer.pixels is None:
                _shared.add_request_warning('missing_image_layer', f"A palette colour image '{item.get('image_layer')}' is not available and is left out.", layer_id=item.get('image_layer'))
                continue
            entries.append({'pixels': layer.pixels, 'anchor': layer.anchor, 'resolution': layer.resolution})
    colors = fit_polygon_colors_to_palette(polys, ref, entries) if entries else fit_polygon_colors_to_image(polys, ref['pixels'], ref['anchor'], ref['resolution'])
    out = dict(resolved)
    for gk, color in zip(group_keys, colors):
        out[tuple(gk)] = color
    return out


def _histogram_payload(vals, whole: bool):
    """Histogram + stats of numeric samples (None without finite ones): `{bins, min, max, mean, distinct, samples, values?}`; `values` (value -> count) for whole numbers with at
    most 40 distinct ones. Shared by the value previews of reactive and random inputs."""
    import numpy as np
    vals = np.asarray(vals, dtype=float)
    vals = vals[np.isfinite(vals)]
    if vals.size == 0:
        return None
    lo, hi = float(vals.min()), float(vals.max())
    counts, edges = np.histogram(vals, bins=24, range=(lo, hi if hi > lo else lo + 1.0))
    distinct = np.unique(np.round(vals, 6))
    out = {
        'bins': [{'lo': float(edges[i]), 'hi': float(edges[i + 1]), 'count': int(c)} for i, c in enumerate(counts)],
        'min': lo, 'max': hi, 'mean': float(vals.mean()), 'distinct': int(distinct.size), 'samples': int(vals.size),
    }
    if whole and distinct.size <= 40:
        out['values'] = {str(int(v)): int((vals == v).sum()) for v in distinct}
    return out


@bp.route('/api/random-values', methods=['POST'])
def random_values_route():
    """The distribution of a random channel: `{"distribution": <randomizer wire dict>, "n": 2000 (optional)}` -> the same histogram payload as /api/reactive-values, from `n`
    independent draws. A distribution that does not give plain numbers answers `unavailable`."""
    import numpy as np
    try:
        data = request.get_json() or {}
        from api.api import _build_randomizer_instance
        from api.py_patterns.models.randomizer import resolveRandomizer
        dist = _build_randomizer_instance(data.get('distribution') or {})
        n = int(min(max(int(data.get('n') or 2000), 10), 20000))
        draws = []
        for _ in range(n):
            v = resolveRandomizer(dist)
            if isinstance(v, (int, float, np.integer, np.floating)) and not isinstance(v, bool):
                draws.append(float(v))
        whole = bool(draws) and all(float(d).is_integer() for d in draws)
        payload = _histogram_payload(draws, whole)
        return jsonify(payload or {'unavailable': 'This distribution does not give plain numbers.'})
    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        return jsonify({'error': str(e)}), 500


@bp.route('/api/reactive-values', methods=['POST'])
def reactive_values_route():
    """The distribution of the values an image-reading (pixel) reactive input produces, for inspecting what a field will get.

    Request: `{"reactive": {rel, subtype, layer_id, color, kwargs, start_val, factor, easing_fun, easing_kwargs}, "param_type": "int" | "float" (optional),
    "input_layers": {...}}`. The image is read on a grid (a sample of its pixels), every sample goes through the same `start_val + factor * easing(value)` the
    pattern applies (and is rounded for a whole-number field), and the answer is a histogram plus min / mean / max / the number of distinct values. This is
    what the IMAGE offers: the cells of a pattern read the mean of the pixels under their own outline, which is smoother, so a real pattern spans a narrower
    range. Only the image relation can be previewed without cells; anything else answers `unavailable` with the reason.
    Response: `{"bins": [{"lo", "hi", "count"}], "min", "max", "mean", "distinct", "values": {value: count} (whole numbers, at most 40 distinct)}`.
    """
    import numpy as np
    try:
        data = request.get_json() or {}
        r = data.get('reactive') or {}
        if r.get('rel') != 'pixel':
            return jsonify({'unavailable': 'Only the image relation can be previewed without cells.'})
        set_current_input_layers_from_request(data)
        layer = _shared.get_input_layer(r.get('layer_id'))
        if layer is None or getattr(layer, 'pixels', None) is None:
            return jsonify({'unavailable': 'The image layer is not available (pick one).'})
        from api.py_patterns.pixel_transformer import pixel_channel
        from api.py_patterns.progress_easing import PROGRESS_EASING_FUNCTIONS
        exponent = float((r.get('kwargs') or {}).get('exponent', 1.0))
        chan = pixel_channel(layer.pixels, r.get('subtype') or 'unit', r.get('color'), exponent)
        step = max(1, int(np.sqrt(chan.size / 6000.0)))
        raw = chan[::step, ::step].ravel().astype(float)
        start, factor = float(r.get('start_val') or 0.0), float(r.get('factor') if r.get('factor') is not None else 1.0)
        fun = r.get('easing_fun') or 'linear'
        if fun == 'none':
            vals = start + factor * raw
        else:
            ease = PROGRESS_EASING_FUNCTIONS[fun]
            kw = r.get('easing_kwargs') or {}
            vals = start + factor * np.array([float(ease(float(v), **kw)) for v in raw])
        if data.get('param_type') == 'int':
            vals = np.round(vals)
        return jsonify(_histogram_payload(vals, data.get('param_type') == 'int') or {'unavailable': 'The image gave no values.'})
    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        return jsonify({'error': str(e)}), 500


@bp.route('/api/resolve-group-color-rule', methods=['POST'])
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

    Image fit: a rule carrying `imageFit: {layerId, palette: [hex | {image_layer: id}, ...]}` colours every piece with the image under it (`group_geoms`: one
    `{exterior, holes}` per entry of `group_keys`, in the coordinates of the image layers of `input_layers`): the mean colour of the pixels it covers, or --
    with a palette -- the palette entry (a colour or a colour image) that fits it best (`pixel_transformer.fit_polygon_colors_to_palette`). Pieces the image
    cannot colour keep the rule's own colour.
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
        set_current_reference_geoms_registry_from_request(data)
        set_current_height_layer_registry_from_request(data)
        previous_resolved = data.get('previous_resolved_colors') or {}
        resolved = resolve_group_color_rule(
            group_color_rule, group_by, group_keys,
            _shared._current_channels_registry, previous=previous_resolved,
        )
        image_fit = (group_color_rule or {}).get('imageFit')
        if image_fit and data.get('group_geoms'):
            resolved = _apply_image_fit(resolved, group_keys, data['group_geoms'], image_fit, data)
        resolved_colors = {_json.dumps(list(k), separators=(',', ':')): v for k, v in resolved.items()}
        return jsonify({'resolvedColors': resolved_colors, 'warnings': _shared.get_request_warnings()})
    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        return jsonify({'error': str(e)}), 500


@bp.route('/api/reroll', methods=['POST'])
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
        set_current_reference_geoms_registry_from_request(data)
        set_current_height_layer_registry_from_request(data)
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


@bp.route('/api/pattern-draw/wrap', methods=['POST'])
def pattern_draw_wrap():
    """Pattern Draw mode: fold drawn shapes into the repeating cell so they tile seamlessly.
    Body: {cell: [[x, y], ...] (the cell polygon), t1: [x, y], t2: [x, y] (the translations that tile it),
           shapes: [{id, line: bool, rings: [{exterior, holes}]}]}.
    Returns {shapes: [{id, polygons: [[exterior, hole, ...], ...]} | {id, lines: [[[x, y], ...], ...]}]}."""
    import traceback as _tb
    try:
        from shapely.ops import unary_union as _unary_union
        from api.py_patterns.geom_helpers.pattern_wrap import wrap_into_cell
        data = request.get_json()
        cell = Polygon(data['cell'])
        if not cell.is_valid or cell.is_empty:
            return jsonify({'error': 'The cell is not a valid polygon.'}), 400
        t1, t2 = data['t1'], data['t2']
        out = []
        for sh in data.get('shapes', []):
            if sh.get('line'):
                line = LineString(sh['rings'][0]['exterior'])
                out.append({'id': sh['id'], 'lines': [[list(c) for c in g.coords] for g in wrap_into_cell(line, cell, t1, t2)]})
                continue
            polys = []
            for r in sh['rings']:
                pg = Polygon(r['exterior'], r.get('holes', []))
                polys.append(pg if pg.is_valid else pg.buffer(0))
            geom = _unary_union(polys)
            wrapped = wrap_into_cell(geom, cell, t1, t2)
            out.append({'id': sh['id'], 'polygons': geom_to_coords(wrapped) if not wrapped.is_empty else []})
        return jsonify({'shapes': out})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


@bp.route('/api/shapes/transform', methods=['POST'])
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


@bp.route('/api/line/post-process', methods=['POST'])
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


@bp.route('/api/shapes/skeleton', methods=['POST'])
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


@bp.route('/api/shapes/union', methods=['POST'])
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


@bp.route('/api/shapes/difference', methods=['POST'])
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


@bp.route('/api/subtract-hole', methods=['POST'])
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


@bp.route('/api/split-path', methods=['POST'])
def split_path():
    """AREA split, used by Substract-mode + Vector Path when the target being cut is a CLOSED
    dumb/smart-shape polygon (unchanged v1 behavior). Cutting a LINE-shape target instead uses a
    separate, client-side line-crossing split (`usePerformLineSplit.ts`/`splitLineAtCrossings`,
    no backend round-trip) -- see `useOutlineVectorPathDrawing.ts`'s `dispatchVectorPathSubstract`
    for where the two are told apart. The standalone snap-to-nearest-vertex "Split Path" tool this
    route's docstring used to distinguish itself from (`/api/open-along-path`) was removed as dead
    code once "Split Path == Vector Path + Substract" became the only Split Path behavior; that
    route (and its `_open_ring`/`_bracketing_vertex_distances_along_ring` helpers) has now been
    deleted outright, not just left unreachable, since nothing referenced it. Cuts each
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
