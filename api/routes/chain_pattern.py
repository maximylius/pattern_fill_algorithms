"""Chain execution and create-pattern routes."""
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
from api.py_patterns.models.pattern_module import PatternModule, BuildAborted

bp = Blueprint('chain_pattern', __name__)

# Live-preview requests: only the newest one is worth finishing. The frontend aborts the older fetch, but that never stops the server, so
# superseded previews kept computing (and fought the newest one over the GIL and the module-level request registries). Each preview takes a
# generation number; a build checks it between cells / optimizer trials and stops once a newer preview exists. Inserts (no `preview` flag)
# are never cancelled.
_preview_lock = threading.Lock()
_preview_generation = 0


from api.routes._shared import (
    build_input_layers,
    current_input_layers,
    set_current_input_layers,
    _chain_node_to_module_data,
    _eval_chain_node,
    _log_perf,
    _shape_module_data_to_py,
    smart_shape_at_center,
    clean_function_args,
    geom_to_coords,
    geom_to_coords_fast,
    rings_list_to_geom,
    scale_coords,
    set_current_channels_registry,
    set_current_height_layer_registry_from_request,
    set_current_penalty_funs_registry_from_request,
    set_current_reference_geoms_registry_from_request,
)

@bp.route('/api/chain/execute', methods=['POST'])
def execute_chain():
    import traceback as _tb
    print("exec chain0", flush=True)
    data         = request.get_json()
    # ROADMAP item 41: same channels-registry contract as the other channel-aware routes -- a
    # chain node's own args (leaf shape params, buffer/scale/etc. kwargs) can be channel-bound too.
    set_current_channels_registry(data.get('channels', {}))
    set_current_penalty_funs_registry_from_request(data)
    set_current_reference_geoms_registry_from_request(data)
    set_current_height_layer_registry_from_request(data)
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


def _warp_np(pts, c):
    """The lattices' bend of a flat strip into a circular arc of curvature `c` (the same formula as `warp_points`)."""
    import numpy as np
    pts = np.asarray(pts, dtype=float)
    r_inv = 1.0 / c
    angle = pts[:, 0] * c
    radius = r_inv + pts[:, 1]
    return np.column_stack([radius * np.sin(angle), radius * np.cos(angle) - r_inv])


def _unwarp_np(pts, c):
    """The inverse of `_warp_np`."""
    import numpy as np
    pts = np.asarray(pts, dtype=float)
    r_inv = 1.0 / c
    sgn = 1.0 if r_inv > 0 else -1.0
    dy = pts[:, 1] + r_inv
    radius = sgn * np.hypot(pts[:, 0], dy)
    angle = np.arctan2(pts[:, 0] * sgn, dy * sgn)
    return np.column_stack([angle / c, radius - r_inv])


def _frame_maps(curv, c_warp, c_flat, anchor):
    """(to_flat, to_curved): between the curved lattice's frame (the drawing) and the flat lattice's frame the pattern is built in. A lattice puts its
    centre cell at the anchor: final = raw - centre + anchor, and the bend acts on the raw frame."""
    import numpy as np
    a, cw, cf = np.array(anchor, dtype=float), np.array(c_warp, dtype=float), np.array(c_flat, dtype=float)
    def to_flat(p):
        return _unwarp_np(np.asarray(p, dtype=float) - a + cw, curv) - cf + a
    def to_curved(p):
        return _warp_np(np.asarray(p, dtype=float) - a + cf, curv) - cw + a
    return to_flat, to_curved


def _densify_points(pts, max_seg):
    """The polyline with extra points so no segment is longer than `max_seg` (a straight edge bends with the lattice only if it has points to bend)."""
    import numpy as np
    pts = np.asarray(pts, dtype=float)
    out = [pts[0]]
    for a, b in zip(pts[:-1], pts[1:]):
        n = int(np.ceil(np.hypot(*(b - a)) / max_seg)) if max_seg > 0 else 1
        for k in range(1, max(n, 1) + 1):
            out.append(a + (b - a) * (k / max(n, 1)))
    return np.array(out)


def _map_ring(ring, fn, max_seg):
    return fn(_densify_points(ring, max_seg)).tolist()


def _map_rings_structure(rings_list, fn, max_seg):
    """The `geom` of a request shape ({exterior, holes} per polygon, or [exterior, hole, ...]) with every point mapped."""
    out = []
    for r in rings_list or []:
        if isinstance(r, dict):
            out.append({'exterior': _map_ring(r.get('exterior', []), fn, max_seg) if len(r.get('exterior', [])) > 1 else r.get('exterior', []),
                        'holes': [_map_ring(h, fn, max_seg) for h in r.get('holes', []) if len(h) > 1]})
        else:
            out.append([_map_ring(ring, fn, max_seg) for ring in r if len(ring) > 1])
    return out


class PatternBuildError(Exception):
    """A request that cannot build a pattern (no lattice, no face elements, a lattice that fails): reported as a 400."""


def _apply_face_affine(shapes: dict, aff: dict) -> dict:
    """The face elements moved (and scaled) along with a lattice that was moved (or scaled) after they were made: every point p becomes `to + S * (p - from)`
    with S = (sx, sy), `from` the reference cell's centre in the lattice they were made against and `to` its centre in the lattice now built. A pattern places
    a face element relative to its reference cell, so without this a lattice moved to another place (Stamp, Fill, Fit) got its content in the wrong place.
    Shapes with a recipe (smart shapes, modules) keep their recipe: their live centre moves and `scale_xy` scales them about it."""
    try:
        sx, sy = float(aff.get('sx', 1.0)), float(aff.get('sy', 1.0))
        fx, fy = (float(v) for v in aff['from'])
        tx, ty = (float(v) for v in aff['to'])
    except (KeyError, TypeError, ValueError):
        return shapes

    def pt(p):
        return [tx + sx * (p[0] - fx), ty + sy * (p[1] - fy)]

    def walk(g):
        if isinstance(g, (list, tuple)) and len(g) == 2 and all(isinstance(v, (int, float)) for v in g):
            return pt(g)
        return [walk(x) for x in g]

    out = {}
    for sid, entry in shapes.items():
        e = dict(entry)
        if 'geom' in e:
            e['geom'] = walk(e['geom'])
        if isinstance(e.get('center'), (list, tuple)) and len(e['center']) == 2:
            e['center'] = pt(e['center'])
            e['scale_xy'] = [sx, sy]
        out[sid] = e
    return out


def build_pattern_from_data(data: dict, abort_check=None) -> dict:
    """Everything /api/create-pattern does up to the serialized result: the lattice cells, the face elements, the PatternModule build and the clip box.
    Shared with the 'Saved Pattern' smart shape. The caller has already set the request registries (channels, penalty functions, ...).
    Raises PatternBuildError for a request that cannot build, BuildAborted when `abort_check` says the result is no longer wanted.
    Returns {pm, geoms_by_layer, valid_ids, lattice_recipe, cell_positions, seed, proj_meth, repetition_group, alternate, alternate_axis,
    output_layer_assignment, custom_transforms, shapes_dict}."""
    lattice_recipe = data.get('lattice')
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
    repetition_group = data.get('repetition_group') or 'p1'
    custom_transforms = data.get('custom_transforms') or {}
    print("proj_meth",proj_meth,flush=True)
    shapes_dict: dict = data.get('shapes', {})
    if not isinstance(lattice_recipe, dict) or not lattice_recipe.get('name'):
        raise PatternBuildError('No lattice chosen.')
    if isinstance(data.get('face_element_affine'), dict):
        shapes_dict = _apply_face_affine(shapes_dict, data['face_element_affine'])

    if not repetition_ids:
        raise PatternBuildError('No face elements specified.')

    from api.py_patterns.models.inputs import InputLayer
    from api.py_patterns.models.smart_shape import SmartShape
    from api.py_patterns.models.shape_module import ShapeModule
    from api.py_patterns.models.pattern_module import PatternModule

    EMPTY_ID = '__empty__'

    
    # The image layers of the request: read by the face elements' reactive inputs and by a lattice that an image guides (Voronoi). `input_layers` is
    # {layer_id: {anchor, resolution, dataUrl}}, keyed by the SAME id a reactive input stores as `layer_id`; `image_transform` is the layer Fit Colors reads.
    # A pattern built INSIDE a request that carries the layers already (a saved pattern as a shape) passes none of its own: those stay.
    input_layers_py = build_input_layers(data) if (data.get('input_layers') or data.get('image_transform')) else current_input_layers()
    set_current_input_layers(input_layers_py)

    # Lattice cells from the recipe (the centre cell sits at (0, 0), where the inserted centre element is).
    from api.routes.smart_shapes_lattice import build_lattice_geometry, LatticeError
    try:
        built = build_lattice_geometry(lattice_recipe)
    except LatticeError as le:
        raise PatternBuildError(str(le))
    # A curved lattice (curvature bends the whole tiling around a circle, and every point of a cell with it): the pattern is built on the FLAT lattice,
    # with the motif unbent into that frame, and the result is then bent with the lattice's own curvature, so the motif follows the bend inside the cells
    # too and not only from cell to cell.
    cells_source = built
    warp_ctx = None
    curvature_now = float(built.get('curvature') or 0.0)
    if abs(curvature_now) > 1e-9:
        try:
            flat_recipe = {**lattice_recipe, 'args': {**(lattice_recipe.get('args') or {}), 'curvature': 0.0, 'auto_curvature': False}}
            flat_built = build_lattice_geometry(flat_recipe)
        except LatticeError:
            flat_built = None
        if flat_built is not None and flat_built['cell_positions'] == built['cell_positions']:
            cells_source = flat_built
            warp_ctx = _frame_maps(curvature_now, built['center_raw'], flat_built['center_raw'], built['anchor'])
    lattice_geom = cells_source['offset_geom']
    cells = list(lattice_geom.geoms) if isinstance(lattice_geom, MultiPolygon) else [lattice_geom]
    cell_positions = cells_source['cell_positions']
    max_seg = float(sum(c.area for c in cells) / max(len(cells), 1)) ** 0.5 / 8.0

    shapes_in = shapes_dict
    if warp_ctx is not None:
        to_flat = warp_ctx[0]
        shapes_dict = {}
        for sid, entry in shapes_in.items():
            e = dict(entry)
            if 'geom' in e:
                e['geom'] = _map_rings_structure(e['geom'], to_flat, max_seg)
            if isinstance(e.get('center'), (list, tuple)) and len(e['center']) == 2:
                e['center'] = to_flat([e['center']])[0].tolist()
            shapes_dict[sid] = e

    # Build geometry for simple (geom-bearing) shapes: needed for the fallback
    geom_dict: dict = {}
    for sid, entry in shapes_dict.items():
        if 'geom' in entry:
            g = rings_list_to_geom(entry['geom'])
            if g is not None:
                geom_dict[sid] = g

    # Validate face element IDs
    valid_ids = [sid for sid in repetition_ids
                 if sid == EMPTY_ID or sid in geom_dict or sid in shapes_dict]
    if not valid_ids:
        raise PatternBuildError('No valid face element shapes found.')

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
                    # At the shape's real position (its live bbox centre, sent as `center`): the pattern places a face element relative to its lattice cell,
                    # so a shape left at the generator's origin sat in the wrong place inside every cell as soon as the lattice was not at the origin
                    # (pinned to the inserted centre cell) or the shape had been moved within its cell.
                    face_elements[sid] = smart_shape_at_center(shape_name, clean_args, shapes_dict.get(sid, {}).get('center'), shapes_dict.get(sid, {}).get('scale_xy'))
                else:
                    face_elements[sid] = geom_dict.get(sid, Polygon())
            else:
                face_elements[sid] = geom_dict.get(sid, Polygon())
        else:
            face_elements[sid] = geom_dict.get(sid, Polygon())

    output_layer_assignment = data.get('output_layer_assignment', {})

    # (the image layers were decoded at the start: `input_layers_py`)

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
        target_cell_index=cells_source.get('target_flat'),
    )
    pm.abort_check = abort_check
    pm.target_cell_index = cells_source.get('target_flat')
    geoms_by_layer = pm.build(format='flat', by_layer=True)

    if warp_ctx is not None:
        import shapely
        to_curved = warp_ctx[1]
        for _layer in geoms_by_layer.values():
            for _cell in _layer.get('cells', []):
                _cell['geoms'] = [shapely.transform(shapely.segmentize(_g, max_seg), to_curved) for _g in _cell['geoms'] if _g is not None and not _g.is_empty]

    # Fill insert method with "clip to the box": every part is cut at the dragged box (parts that fall outside vanish).
    clip_box = data.get('clip_box')
    if isinstance(clip_box, (list, tuple)) and len(clip_box) == 4:
        from shapely.geometry import box as _box
        _clip = _box(*[float(v) for v in clip_box])
        for _layer in geoms_by_layer.values():
            for _cell in _layer.get('cells', []):
                _kept = []
                for _g in _cell['geoms']:
                    _cut = _g.intersection(_clip)
                    if _cut.is_empty:
                        continue
                    if _cut.geom_type not in ('Polygon', 'MultiPolygon'):
                        _polys = [_p for _p in getattr(_cut, 'geoms', []) if _p.geom_type in ('Polygon', 'MultiPolygon') and not _p.is_empty]
                        if not _polys:
                            continue
                        from shapely.ops import unary_union as _uu
                        _cut = _uu(_polys)
                    _kept.append(_cut)
                _cell['geoms'] = _kept
    return {
        'pm': pm, 'geoms_by_layer': geoms_by_layer, 'valid_ids': valid_ids, 'lattice_recipe': lattice_recipe, 'cell_positions': cell_positions,
        'seed': seed, 'proj_meth': proj_meth, 'repetition_group': repetition_group, 'alternate': alternate, 'alternate_axis': alternate_axis,
        'output_layer_assignment': output_layer_assignment, 'custom_transforms': custom_transforms, 'shapes_dict': shapes_in,
    }


class _SkipPersist(Exception):
    pass


@bp.route('/api/create-pattern', methods=['POST'])
@_log_perf('create-pattern')
def create_pattern():
    """
    Project face elements into lattice cells using transform_geom_cell_to_cell.
    Body:
        lattice: the lattice recipe `{name, args, scale?, row_index?, col_index?, el_index?}` (same body as
            /api/load-interface/lattice-elements/generate): the pattern owns its lattice, it is never an inserted shape
        face_element_repetition: ordered list of shape IDs (with repetitions)
        proj_meth:Literal['auto', 'homography', 'radial', 'mvc', 'prefer_radial']
        shapes: dict[id, {id, label, shapeClass, geom?:rings, origin?:ShapeOriginData}]
        alternate: bool, default False — mirror the face element left-right in every other
            row (or column) for a checkerboard-like alternating look.
        alternate_axis: 'rows' (default) | 'columns' — which axis to alternate on.
        (cell_positions are derived from the lattice recipe: [[row, col, sub], ...] in the cell order.)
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
        set_current_reference_geoms_registry_from_request(data)
        set_current_height_layer_registry_from_request(data)
        is_preview = bool(data.get('preview', False))
        abort_check = None
        if is_preview:
            global _preview_generation
            with _preview_lock:
                _preview_generation += 1
                my_generation = _preview_generation
            abort_check = lambda: _preview_generation != my_generation
        try:
            built_pattern = build_pattern_from_data(data, abort_check)
        except PatternBuildError as _pbe:
            return jsonify({'error': str(_pbe)}), 400
        except BuildAborted:
            return jsonify({'aborted': True, 'error': 'Superseded by a newer preview.'}), 409
        pm = built_pattern['pm']
        geoms_by_layer = built_pattern['geoms_by_layer']
        valid_ids = built_pattern['valid_ids']
        lattice_recipe = built_pattern['lattice_recipe']
        cell_positions = built_pattern['cell_positions']
        seed = built_pattern['seed']
        proj_meth = built_pattern['proj_meth']
        repetition_group = built_pattern['repetition_group']
        alternate = built_pattern['alternate']
        alternate_axis = built_pattern['alternate_axis']
        output_layer_assignment = built_pattern['output_layer_assignment']
        custom_transforms = built_pattern['custom_transforms']
        shapes_dict = built_pattern['shapes_dict']
        # Serialize: {layer_id: {pattern_id, cells: [{cell_id, polygons}]}}
        by_layer_grouped = {}
        for layer_id, layer_data in geoms_by_layer.items():
            serialized_cells = []
            for cell in layer_data.get('cells', []):
                cell_polys = [
                    part
                    for geom in cell['geoms']
                    for part in geom_to_coords_fast(geom, 3)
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
        # A preview is not a pattern anyone keeps: only inserts are recorded.
        try:
            if is_preview:
                raise _SkipPersist()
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
                lattice_ref=lattice_recipe,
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
        except _SkipPersist:
            pass
        except Exception as _persist_err:
            print(f"[create-pattern] persistence error (non-fatal): {_persist_err}", flush=True)

        from api.routes._shared import get_request_warnings
        return jsonify({
            'pattern_id': pm.id,
            'geoms_by_layer': by_layer_grouped,
            # Broken inputs that fell back to their defaults (missing channel / missing image layer), for the UI to show.
            'warnings': get_request_warnings() + pm.warnings,
        })

    except Exception as e:
        print("e",e,flush=True)
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500
