from flask import Flask, request, jsonify
from flask_cors import CORS
import json
import sys
import os
import locale
import inspect
import traceback
from shapely.affinity import translate, scale
from shapely.geometry import Polygon, MultiPolygon, LinearRing

# Ensure "." is used as decimal separator everywhere
try:
    locale.setlocale(locale.LC_ALL, 'C')
except locale.Error:
    pass

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))

app = Flask(__name__)
CORS(app)

# ============================================================================
# Utility Functions
# ============================================================================

def geometry_to_coords(geom):
    """Convert Shapely geometry to [[exterior, hole1, ...], ...] format."""
    if geom is None or geom.is_empty:
        return []
    if hasattr(geom, 'geoms'):
        return [
            [list(map(list, p.exterior.coords))] + [list(map(list, h.coords)) for h in p.interiors]
            for p in geom.geoms if not p.is_empty
        ]
    if hasattr(geom, 'exterior'):
        return [
            [list(map(list, geom.exterior.coords))] + [list(map(list, h.coords)) for h in geom.interiors]
        ]
    return []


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


def clean_function_args(func, args, set_plot_false=True):
    """Clean and validate function arguments, handling randomizers and skipping invalid types."""
    sig = inspect.signature(func)
    clean_args = {}
    for k, v in args.items():
        if k not in sig.parameters:
            continue
        # Skip repr()-style strings (e.g. "<function linear_transformer …>")
        if isinstance(v, str) and v.startswith('<'):
            continue
        # Instantiate Randomizer from {"__type__": "RandomizerUniform", ...} dicts
        if isinstance(v, dict) and '__type__' in v:
            import py_patterns.randomizer as _rnd
            cls = getattr(_rnd, v['__type__'], None)
            if cls is not None:
                kwargs = {ck: cv for ck, cv in v.items() if ck != '__type__' and cv is not None and cv != ''}
                v = cls(**kwargs)
        clean_args[k] = v
    if set_plot_false:
        clean_args['plot'] = False
    return clean_args


def get_smart_shapes_function_map():
    """Get function map for smart shapes (circles, hexagon, ngon, lattices)."""
    from py_patterns.smart_shapes.circle_rays import create_circle_rays
    from py_patterns.smart_shapes.circle_sectors import create_circle_sectors
    from py_patterns.smart_shapes.module_hex import create_smart_hex
    from py_patterns.smart_shapes.ngon import create_ngon
    from py_patterns.smart_shapes.std_lattice import create_lattice
    from py_patterns.smart_shapes.hex_lattice import create_hex_lattice
    from py_patterns.smart_shapes.kairo_lattice import create_kairo_lattice
    from py_patterns.smart_shapes.octa_sq_lattice import create_octa_sq_lattice

    func_map = {
        'create_circle_rays': create_circle_rays,
        'create_circle_sectors': create_circle_sectors,
        'create_smart_hex': create_smart_hex,
        'create_ngon': create_ngon,
        'Quadrilateral Lattice': create_lattice,
        'Hexagon Lattice': create_hex_lattice,
        'Kairo-Pentagon Lattice': create_kairo_lattice,
        'Octagon Square Lattice': create_octa_sq_lattice,
    }
    return func_map


def get_lattice_function_map():
    """Get function map for lattice elements."""
    from py_patterns.smart_shapes.std_lattice import create_lattice
    from py_patterns.smart_shapes.hex_lattice import create_hex_lattice
    from py_patterns.smart_shapes.kairo_lattice import create_kairo_lattice
    from py_patterns.smart_shapes.octa_sq_lattice import create_octa_sq_lattice
    from py_patterns.smart_shapes.trgl_lattice import create_trgl_lattice

    func_map = {
        'create_lattice': create_lattice,
        'create_hex_lattice': create_hex_lattice,
        'create_kairo_lattice': create_kairo_lattice,
        'create_octa_sq_lattice': create_octa_sq_lattice,
        'create_trgl_lattice': create_trgl_lattice,
        'Quadrilateral Lattice': create_lattice,
        'Hexagon Lattice': create_hex_lattice,
        'Kairo-Pentagon Lattice': create_kairo_lattice,
        'Octagon Square Lattice': create_octa_sq_lattice,
        'Triangle Lattice': create_trgl_lattice,
    }
    return func_map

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
    from py_patterns.func_interface import get_default_params_for_funcs_from_progress_easing
    return jsonify(get_default_params_for_funcs_from_progress_easing())


@app.route('/api/progress-easing/values', methods=['POST'])
def get_progress_easing_values():
    data = request.get_json()
    func_name = data.get('func_name')
    kwargs = {k: v for k, v in data.get('kwargs', {}).items()}
    import py_patterns.progress_easing as progress_easing
    from py_patterns.func_interface import get_vals_non_default_params
    result = get_vals_non_default_params(func_name, progress_easing, kwargs=kwargs)
    return jsonify({'values': result['values']})


@app.route('/api/load-interface/smart-shapes/generate', methods=['POST'])
def generate_smart_shape():
    from shapely.affinity import scale
    try:
        data = request.get_json()
        shape_name = data.get('shape_name')
        args = data.get('args', {})
        scale_xy = data.get('scale', [1, 1])  # Default scale values

        func_map = get_smart_shapes_function_map()
        func = func_map.get(shape_name)
        if func is None:
            return jsonify({'error': f'Unknown shape: {shape_name}', 'available_shapes': list(func_map.keys())}), 400

        clean_args = clean_function_args(func, args)
        result = func(**clean_args)

        # Apply scale if specified
        try:
            scale_x = scale_xy[0] if isinstance(scale_xy, (list, tuple)) and len(scale_xy) > 0 else 1
            scale_y = scale_xy[1] if isinstance(scale_xy, (list, tuple)) and len(scale_xy) > 1 else 1
            if scale_x != 1 or scale_y != 1:
                result = scale(result, scale_x, scale_y)
        except:
            pass

        coords = geometry_to_coords(result)
        return jsonify({'polygons': coords})
    except Exception as e:
        import sys
        print(f"Error in generate_smart_shape for {data.get('shape_name')}: {str(e)}", file=sys.stderr)
        traceback.print_exc(file=sys.stderr)
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@app.route('/api/load-interface/wiggle-params', methods=['GET'])
def get_wiggle_params():
    from py_patterns.func_interface import get_make_wiggly_interface
    return jsonify([{'name': k, **v} for k, v in get_make_wiggly_interface().items() if k != 'coords'])


@app.route('/api/load-interface/randomizers', methods=['GET'])
def get_randomizers():
    from py_patterns.func_interface import get_randomizers as _get_randomizers
    return jsonify(_get_randomizers())


@app.route('/api/load-interface/smart-shapes', methods=['GET'])
def get_smart_shapes():
    import traceback
    try:
        from py_patterns.func_interface import get_smart_shapes as _get_smart_shapes
        return jsonify(_get_smart_shapes())
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@app.route('/api/load-interface/lattice-elements', methods=['GET'])
def get_lattice_elements():
    import traceback
    try:
        from py_patterns.func_interface import get_lattice_interface
        return jsonify(get_lattice_interface())
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@app.route('/api/load-interface/lattice-elements/generate', methods=['POST'])
def generate_lattice_element():
    try:
        data = request.get_json()
        lattice_name = data.get('name')
        args = data.get('args', {})
        row_index = data.get('row_index')
        col_index = data.get('col_index')
        center_on = data.get('center_on')  # 'square' or 'octagon' for octa-sq lattice
        scale_xy = data.get('scale', [1000, 1000])  # Default scale values

        func_map = get_lattice_function_map()
        func = func_map.get(lattice_name)
        if func is None:
            return jsonify({'error': f'Unknown lattice: {lattice_name}'}), 400

        clean_args = clean_function_args(func, args)

        # Handle center_on parameter for octa-sq lattice
        if lattice_name in ['create_octa_sq_lattice', 'Octagon Square Lattice'] and center_on:
            clean_args['center_on'] = center_on

        # Get nrows and ncols from args to compute defaults
        nrows = clean_args.get('nrows', 10)
        ncols = clean_args.get('ncols', 10)

        # Default row_index and col_index to center
        if row_index is None:
            row_index = nrows // 2
        if col_index is None:
            col_index = ncols // 2
        # Generate the full lattice
        try:
            scale_x = scale_xy[0] if isinstance(scale_xy, (list, tuple)) and len(scale_xy) > 0 else 1000
            scale_y = scale_xy[1] if isinstance(scale_xy, (list, tuple)) and len(scale_xy) > 1 else 1000
            result = scale(func(**clean_args), scale_x, scale_y)
        except:
            print("Failed to scale ************")
            result = func(**clean_args)

        # Extract bounds of the centered cell
        if not hasattr(result, 'geoms'):
            return jsonify({'error': 'Invalid lattice result: expected MultiPolygon'}), 400

        cell_index = row_index * ncols + col_index
        
        if lattice_name == 'create_octa_sq_lattice':
            cell_index = cell_index + cell_index%2 - int(center_on=='octagon')
        # Clamp cell_index to valid range
        if cell_index < 0:
            cell_index = 0
        elif cell_index >= len(result.geoms):
            cell_index = len(result.geoms) - 1
        poly = result.geoms[cell_index]
        bounds = poly.bounds  # (minx, miny, maxx, maxy)
        centroid = ((bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2)

        # Offset all geometries so the centered cell is at origin
        offset_x, offset_y = centroid
        offset_geom = translate(result, xoff=-offset_x, yoff=-offset_y)

        return jsonify({
            'polygons': geometry_to_coords(offset_geom),
            'centered_index': cell_index
        })

    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@app.route('/api/shapes/transform', methods=['POST'])
def transform_shape_geometry():
    from shapely.geometry import Polygon, MultiPolygon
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
            from shapely.ops import unary_union as _uu
            polys = [rings_to_polygon(r) for r in raw_rings]
            polys = [p for p in polys if p is not None and not p.is_empty]
            if not polys:
                results.append({'id': sid, 'polygons': raw_rings})
                continue
            poly = _uu(polys) if len(polys) > 1 else polys[0]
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
                result = poly.buffer(float(kwargs.get('distance', 0)))
            elif operation == 'simplify':
                result = poly.simplify(float(kwargs.get('tolerance', 0)), preserve_topology=bool(kwargs.get('preserve_topology', True)))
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
                results.append({'id': sid, 'polygons': geometry_to_coords(poly)})
                continue
            coords = geometry_to_coords(result) if not result.is_empty else geometry_to_coords(poly)
            results.append({'id': sid, 'polygons': coords})
        except Exception as e:
            print(f"Error transforming shape {sid}: {e}")
            results.append({'id': sid, 'polygons': geometry_to_coords(poly)})

    return jsonify({'shapes': results})


@app.route('/api/shapes/skeleton', methods=['POST'])
def skeleton_shape():
    from shapely.geometry import Polygon
    from py_patterns.interpolate_poly import generate_skeleton_guess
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
            from shapely.ops import unary_union
            poly = unary_union(polys) if len(polys) > 1 else polys[0]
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
            results.append({'id': sid, 'polygons': geometry_to_coords(result)})
        except Exception as e:
            print(f"Error generating skeleton for {sid}: {e}")
            results.append({'id': sid, 'polygons': []})

    return jsonify({'shapes': results})


@app.route('/api/shapes/union', methods=['POST'])
def union_shapes():
    from shapely.geometry import Polygon, MultiPolygon
    from shapely.ops import unary_union
    data = request.get_json()
    shapes_data = data.get('shapes', [])

    def to_coords(geom):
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
        result = unary_union(polygons)
        if result.is_empty:
            return jsonify({'polygons': []})
        return jsonify({'polygons': to_coords(result)})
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

        def to_coords(geom):
            """Return [[exterior, hole1, ...], ...] — one sub-list per polygon part."""
            if geom is None or geom.is_empty:
                return None
            if isinstance(geom, MultiPolygon):
                return [
                    [list(map(list, p.exterior.coords))] + [list(map(list, h.coords)) for h in p.interiors]
                    for p in geom.geoms if not p.is_empty
                ]
            if isinstance(geom, Polygon):
                if geom.is_empty:
                    return None
                return [
                    [list(map(list, geom.exterior.coords))] + [list(map(list, h.coords)) for h in geom.interiors]
                ]
            return None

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
                    result_coords = to_coords(result)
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


@app.route('/api/chain/execute', methods=['POST'])
def execute_chain():
    import traceback as _tb
    from shapely.geometry import Polygon, MultiPolygon

    data = request.get_json()
    chain = data.get('chain', {})
    shapes_data = data.get('shapes', {})  # { label: [[[x,y],...], ...] }

    def resolve_randomizer(val):
        if isinstance(val, dict) and '__type__' in val:
            import py_patterns.randomizer as _rnd
            cls = getattr(_rnd, val['__type__'], None)
            if cls is not None:
                kwargs = {k: v for k, v in val.items() if k != '__type__' and v is not None and v != ''}
                return cls(**kwargs).sample()
        return val

    def pts_to_geom(polys_list):
        """[[exterior, hole1, ...], ...] → Polygon or MultiPolygon.
        Each item is a polygon part: first element is exterior, rest are holes."""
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
        if len(result) == 1:
            return result[0]
        return MultiPolygon(result)

    def eval_node(node):
        labels = node.get('shapes', [])
        all_polys = []
        for label in labels:
            shape_pts = shapes_data.get(label, [])  # [[[x,y],...], ...]
            all_polys.extend(shape_pts)
        current = pts_to_geom(all_polys) if all_polys else None

        for op in node.get('ops', []):
            if current is None or (hasattr(current, 'is_empty') and current.is_empty):
                break
            operation = op.get('operation')
            raw_params = op.get('params', {})
            params = {k: resolve_randomizer(v) for k, v in raw_params.items()}
            sec_node = op.get('secondaryInput', {})

            try:
                if operation == 'buffer':
                    cap_map = {'round': 1, 'flat': 2, 'square': 3}
                    join_map = {'round': 1, 'mitre': 2, 'bevel': 3}
                    current = current.buffer(
                        float(params.get('distance', 0)),
                        quad_segs=int(params.get('quad_segs', 16)),
                        cap_style=cap_map.get(str(params.get('cap_style', 'round')), 1),
                        join_style=join_map.get(str(params.get('join_style', 'round')), 1),
                        mitre_limit=float(params.get('mitre_limit', 5.0)),
                        single_sided=bool(params.get('single_sided', False)),
                    )
                elif operation == 'translate':
                    from shapely.affinity import translate
                    current = translate(current,
                        xoff=float(params.get('xoff', 0)),
                        yoff=float(params.get('yoff', 0)),
                    )
                elif operation == 'rotate':
                    from shapely.affinity import rotate
                    current = rotate(current,
                        angle=float(params.get('angle', 0)),
                        origin=str(params.get('origin', 'center')),
                        use_radians=bool(params.get('use_radians', False)),
                    )
                elif operation == 'scale':
                    from shapely.affinity import scale
                    current = scale(current,
                        xfact=float(params.get('xfact', 1)),
                        yfact=float(params.get('yfact', 1)),
                        zfact=float(params.get('zfact', 1)),
                        origin=str(params.get('origin', 'center')),
                    )
                elif operation == 'simplify':
                    current = current.simplify(
                        float(params.get('tolerance', 0.1)),
                        preserve_topology=bool(params.get('preserve_topology', True)),
                    )
                elif operation == 'skew':
                    from shapely.affinity import skew
                    current = skew(current,
                        xs=float(params.get('xs', 0)),
                        ys=float(params.get('ys', 0)),
                        origin=str(params.get('origin', 'center')),
                        use_radians=bool(params.get('use_radians', False)),
                    )
                elif operation == 'generate_skeleton':
                    from py_patterns.interpolate_poly import generate_skeleton_guess
                    join_map = {'round': 1, 'mitre': 2, 'bevel': 3}
                    current = generate_skeleton_guess(
                        current,
                        progress=float(params.get('progress', 0.01)),
                        join_style=join_map.get(str(params.get('join_style', 'mitre')), 2),
                        mitre_limit=float(params.get('mitre_limit', 5.0)),
                        simplify_tolerance=float(params.get('simplify_tolerance', 0.001)),
                    )
                elif operation in ('intersection', 'difference_left', 'difference_right',
                                   'symmetric_difference', 'skeleton_of', 'union', 'group'):
                    secondary = eval_node(sec_node)
                    if secondary is not None and not secondary.is_empty:
                        if operation == 'intersection':
                            current = current.intersection(secondary)
                        elif operation == 'difference_left':
                            current = current.difference(secondary)
                        elif operation == 'difference_right':
                            current = secondary.difference(current)
                        elif operation == 'symmetric_difference':
                            current = current.symmetric_difference(secondary)
                        elif operation == 'skeleton_of':
                            from py_patterns.interpolate_poly import generate_skeleton_guess
                            current = generate_skeleton_guess(secondary)
                        elif operation == 'union':
                            current = current.union(secondary)
                        elif operation == 'group':
                            def _collect(g):
                                return list(g.geoms) if isinstance(g, MultiPolygon) else [g]
                            parts = _collect(current) + _collect(secondary)
                            current = MultiPolygon(parts) if len(parts) > 1 else parts[0]
                if current is not None and not current.is_empty and not current.is_valid:
                    current = current.buffer(0)
            except Exception as e:
                print(f"Chain op '{operation}' error: {e}")
                _tb.print_exc()

        return current

    def to_coords(geom):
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

    try:
        result = eval_node(chain)
        return jsonify({'polygons': to_coords(result)})
    except Exception as e:
        return jsonify({'error': str(e), 'traceback': _tb.format_exc()}), 500


if __name__ == '__main__':
    app.run(debug=True, port=5000)