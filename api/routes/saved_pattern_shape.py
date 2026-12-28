"""The 'Saved Pattern' smart shape: a pattern kept in the library, rebuilt from its saved motif on a lattice.

It is not listed among the generators (it needs a saved pattern to mean anything): the Insert Shape panel offers saved patterns under Browse > Patterns and
inserts them as this shape, so Edit Shape, the project file and reloading all work like for any other smart shape. The motif (the face elements and
whatever they are built from, with their channels) comes from the library by `pattern_id`; the lattice, its size and the tiling rule can be changed per
inserted shape; the channels' values are the project's (the pattern's manual inputs are sliders in the form).
"""
from typing import Annotated

from shapely.geometry import MultiPolygon, Polygon


def _motif_shapes_for_request(motif_shapes: list) -> dict:
    """The saved motif shapes as /api/create-pattern wants its `shapes`: a recipe (smart / module) with its live centre, plain geometry otherwise."""
    out: dict = {}
    for m in motif_shapes:
        origin = m.get('origin')
        rings = m.get('rings') or []
        if isinstance(origin, dict) and origin.get('type') in ('smart', 'module'):
            xs = [pt[0] for r in rings for pt in r.get('exterior', [])]
            ys = [pt[1] for r in rings for pt in r.get('exterior', [])]
            entry = {'id': m['id'], 'label': m.get('label') or m['id'], 'shapeClass': m.get('shapeClass', ''), 'origin': origin}
            if xs and ys:
                entry['center'] = [(min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2]
            out[m['id']] = entry
        else:
            out[m['id']] = {
                'id': m['id'], 'label': m.get('label') or m['id'], 'shapeClass': m.get('shapeClass', ''),
                'geom': [[r.get('exterior', []), *r.get('holes', [])] for r in rings],
            }
    return out


def create_saved_pattern(
    pattern_id: Annotated[str, "Id of the pattern in the library"] = '',
    lattice_name: Annotated[str, "Lattice to tile on (empty: the one the pattern was saved with)"] = '',
    lattice_args: Annotated[dict, "Generator parameters of that lattice (empty: as saved)"] = None,
    row_index: Annotated[int, "Row of the cell the lattice is centred on (-1: as saved)"] = -1,
    col_index: Annotated[int, "Column of the cell the lattice is centred on (-1: as saved)"] = -1,
    el_index: Annotated[int, "Sub-element of that cell"] = 0,
    repetition_group: Annotated[str, "Wallpaper group (empty: as saved)"] = '',
    proj_meth: Annotated[str, "Projection into the cells (empty: as saved)"] = '',
    pattern_seed: Annotated[int, "Seed of the pattern's random inputs (-1: as saved)"] = -1,
    input_values: Annotated[dict, "Value of each manual input of the pattern, for this shape only (channel id -> value)"] = None,
    size_factor: Annotated[float, "Uniform size of the result around the origin (1: the size the pattern was saved at)"] = 1.0,
):
    import api.routes._shared as shared
    from api.db.connection import get_db
    from api.db.persistence import get_library_item
    from api.routes.chain_pattern import build_pattern_from_data, PatternBuildError

    conn = get_db()
    try:
        item = get_library_item(conn, pattern_id)
    finally:
        conn.close()
    if not item or item.get('kind') != 'pattern':
        raise ValueError(f'The saved pattern {pattern_id!r} is not in the library.')
    payload = item['payload']
    saved_lattice = payload.get('lattice')
    if not saved_lattice:
        raise ValueError('This pattern was saved without a lattice.')
    tiling = payload.get('tiling') or {}
    motif = payload.get('motif') or {}

    # The lattice as the Create Pattern panel places it for a loaded pattern: where the motif sits (anchor) and at the size it was pinned at.
    args = dict(lattice_args) if lattice_args else dict(saved_lattice.get('args') or {})
    pinned = saved_lattice.get('pinned')
    anchor_x = float(pinned['anchor_x']) if pinned else 0.0
    anchor_y = float(pinned['anchor_y']) if pinned else 0.0
    args['anchor_x'], args['anchor_y'] = anchor_x, anchor_y
    if pinned and isinstance(args.get('scale'), (int, float)):
        args['scale'] = args['scale'] * float(pinned.get('scaleRatio', 1.0))
    recipe = {
        'name': lattice_name or saved_lattice['name'], 'args': args,
        'row_index': row_index if row_index >= 0 else saved_lattice.get('row_index', 0),
        'col_index': col_index if col_index >= 0 else saved_lattice.get('col_index', 0),
        'el_index': el_index,
    }
    group = repetition_group or tiling.get('repetition_group') or 'p1'
    custom = {}
    if group == 'custom':
        for t in tiling.get('custom_transforms') or []:
            ref = str(t.get('cellRef', '')).strip().lstrip('#')
            if ref:
                custom[ref] = {'rotation': float(t.get('rotation') or 0), 'reflect_angle': t.get('reflectAngle')}
    seed = pattern_seed if pattern_seed >= 0 else tiling.get('seed')
    data = {
        'lattice': recipe,
        'face_element_repetition': motif.get('repetition') or [],
        'proj_meth': proj_meth or tiling.get('proj_meth') or 'auto',
        'seed': seed,
        'repetition_group': group,
        'custom_transforms': custom,
        'shapes': _motif_shapes_for_request(motif.get('shapes') or []),
        'output_layer_assignment': {},
    }

    # The motif's channels: the project's own (their values are what the user set) win over the definitions saved with the pattern.
    merged = {**(payload.get('channels') or {}), **(shared._current_channels_registry or {})}
    # This shape's own values for the pattern's manual inputs win over every other definition: two inserted copies of a pattern never share a value.
    for cid, value in (input_values or {}).items():
        ch = merged.get(cid)
        if isinstance(ch, dict) and ch.get('kind') == 'manual':
            merged[cid] = {**ch, 'value': value}
    shared._current_channels_registry = merged

    try:
        built = build_pattern_from_data(data)
    except PatternBuildError as e:
        raise ValueError(str(e))

    parts = []
    for layer in built['geoms_by_layer'].values():
        for cell in layer.get('cells', []):
            for g in cell['geoms']:
                if g is None or g.is_empty:
                    continue
                for poly in (g.geoms if hasattr(g, 'geoms') else [g]):
                    if isinstance(poly, Polygon) and not poly.is_empty:
                        parts.append(poly)
    if not parts:
        return None
    # A smart shape is generated around the origin (the insert puts it where the view is): the lattice's centre cell sits at the anchor.
    from shapely import affinity
    shape = MultiPolygon(parts)
    if anchor_x or anchor_y:
        shape = affinity.translate(shape, -anchor_x, -anchor_y)
    if size_factor and size_factor != 1.0:
        shape = affinity.scale(shape, xfact=size_factor, yfact=size_factor, origin=(0, 0))
    return shape
