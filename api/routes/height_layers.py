"""Height-layer / pattern-projection / 2D-layer warp routes."""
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

bp = Blueprint('height_layers', __name__)

from api.routes._shared import (
    _eval_chain_node,
    geom_to_coords,
)

@bp.route('/api/height-layers/preview', methods=['POST'])
def height_layers_preview():
    """Height Map / Distortion Layer system (react-with-flask/ROADMAP_HEIGHTMAPS.md) -- renders a
    stack of Height Layers as a colormapped preview image, backend-only frontend-facing endpoint
    (no persistence yet, matching this feature's current scaffolding-only status).
    Body: {
      layers: [ {kind: 'custom', id, label?, footprint: {exterior, holes}, heightFn: {...}}
              | {kind: 'preset', preset: 'sphere'|'box'|'cylinder'|'cone'|'torus'|'plane', id, label?, ...} ,
                ... ],  -- top-to-bottom stacking order
      bounds: {minX, minY, maxX, maxY},
      resolution: int (grid cells along the longer axis, default 200),
      cmap: str (matplotlib colormap name, default 'terrain'),
      blendMode: 'override'|'max'|'min'|'add' (default 'override' -- direct ask: "what happens
        when you draw a cross. is the intersection point always at max height or even additive...
        we would like to toggle between those modes"; see `sample_height_field`'s own doc comment
        in height_layer.py for what each mode means),
      shapes: {id: {geom: [[ring,...],...]} | {origin: {...}}} (direct ask: "the user shall be
        able to draw which parts of the height maps shall be active. ie drawing a shape and the
        height map is intersected with this shape(s)") -- ONLY needed when at least one layer spec
        below carries its own "mask" field; same wire format `/api/chain/execute`'s own "shapes"
        field already uses (the frontend already computes this once, `shapesDataForPattern` in
        `useShapesDerivedData.ts` -- reused as-is here, not a second copy of that shape).
      includeImage: bool, default true -- false skips the matplotlib/PIL PNG-encode work entirely
        (`image` comes back null). The embedded per-layer editor (`HeightMapLabPanel.tsx`'s
        `hidePreviewImage`) passes false since that PNG thumbnail duplicated the SAME field
        already rendering live on the main canvas as real `<rect>` cells (direct catch: "we have
        this duplicated image of our heightmap in that floating panel - we dont need that").
    }
    A layer spec (of any kind above) may additionally carry:
      transform: {offsetX, offsetY, rotationDeg, scaleX, scaleY} (all optional, default identity
        -- direct ask: "the Strokes and inserted element shall get an outline and shall be
        clickable and editable like our shapes (rotation, skew, resize)"). Applied around the
        layer's OWN untransformed footprint centroid (`HeightLayer.set_transform`), not the world
        origin -- rotate/scale "in place" the same way this app's regular 2D shapes do. `scaleX !=
        scaleY` reads as a skew/shear once rotated. Response gets a `layerFootprints` field (below)
        so the frontend can draw/click the transformed outline.
      mask: {shapes: [id, ...], ops: [{operation: 'union'|'intersection'|..., params, secondaryInput}]}
        -- a `ChainNodeData` tree (the SAME wire format/resolution pipeline `/api/chain/execute`
        already uses, reused wholesale via `_eval_chain_node` below, not a parallel mechanism)
        referencing real shapes from `shapes` above by id. Resolved to a real geometry and
        intersected with that ONE layer's own computed footprint (`height_layers_from_spec`'s
        `mask_geom` param) -- "this layer is active wherever its own shape says AND wherever the
        mask shape(s) say", per layer (matches this app's current "each stroke is its own layer"
        granularity -- see ROADMAP_HEIGHTMAPS.md). A mask that fails to resolve (e.g. references a
        since-deleted shape) resolves to an EMPTY geometry rather than a hard error -- same
        "stale/dangling reference -> no geometry, not a crash" convention `/api/chain/execute`
        already established for a missing leaf shape (a dangling mask reference hides that one
        layer rather than silently reverting it to fully unmasked, which could surprise more).
    Returns {image: 'data:image/png;base64,...', minHeight, maxHeight, heights, gridWidth,
    gridHeight, layerFootprints} -- `layerFootprints` is {layer_id: geom_to_coords(...)}, each
    layer's own footprint in WORLD space (post-transform), for the frontend's outline/click-
    hit-testing overlay (`SvgHeightMapLayers.tsx`). Cells not covered by any layer render fully
    transparent in `image` (alpha=0,
    "undefined here" stays visually honest rather than some arbitrary color) and `null` in
    `heights`. `heights` is a real, row-major sampling of the underlying CONTINUOUS height
    functions at `gridWidth` x `gridHeight` points (row 0 = `bounds.minY`) -- the model itself
    stays continuous (`DomeHeight`/`NoiseHeight`/etc. are plain math functions, not pixel data);
    this is only ever a finite set of sample points taken FOR rendering, the same relationship a
    smooth curve has to the polyline of samples an SVG `<path>` actually draws. The frontend's
    `SvgHeightMapLayers.tsx` renders these as real `<rect>` grid cells (native SVG, not this
    route's own `image` -- that field exists only for `HeightMapLabPanel`'s own quick-preview
    thumbnail, which can afford a much higher `resolution` since it's just display pixels there)."""
    import base64 as _b64
    import io as _io
    try:
        from PIL import Image as _Image
        import numpy as _np
        import matplotlib.cm as _cm
        from api.py_patterns.models.height_layer import height_layer_stack_from_specs, sample_height_field_grid

        data = request.get_json() or {}
        layer_specs = data.get('layers', [])
        bounds = data.get('bounds')
        resolution = int(data.get('resolution', 200))
        cmap_name = data.get('cmap', 'terrain')
        blend_mode = data.get('blendMode', 'override')

        if not bounds:
            return jsonify({'error': 'bounds is required'}), 400
        if resolution < 2 or resolution > 2000:
            return jsonify({'error': 'resolution must be between 2 and 2000'}), 400
        if blend_mode not in ('override', 'max', 'min', 'add'):
            return jsonify({'error': f'Unknown blendMode: {blend_mode!r}'}), 400

        # Direct ask ("the user shall be able to draw which parts of the height maps shall be
        # active. ie drawing a shape and the height map is intersected with this shape(s)"): a
        # layer spec's own "mask" field (if any) is a `ChainNodeData` tree referencing real 2D
        # shapes by id -- resolved here via the EXACT same pipeline `/api/chain/execute` already
        # uses (`_chain_node_to_module_data` + `_shape_module_data_to_py` + `.build()`), not a
        # parallel mechanism. `shapes_full`/`shapes_data`/`origin_shapes` mirror that route's own
        # variable names/split for the same reason (geometry-bearing shapes vs. SmartShape origins).
        shapes_full = data.get('shapes', {})
        shapes_data = {k: v['geom'] for k, v in shapes_full.items() if 'geom' in v}
        origin_shapes = {k: v for k, v in shapes_full.items() if 'origin' in v}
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
            # Dangling/failed mask reference -> empty geometry (hides this one layer), not "no
            # mask" -- see this route's own docstring for why fail-closed is the safer default here.
            masks[spec_id] = mask_geom if mask_geom is not None else Polygon()

        min_x, min_y, max_x, max_y = bounds['minX'], bounds['minY'], bounds['maxX'], bounds['maxY']
        width, height_span = max(max_x - min_x, 1e-9), max(max_y - min_y, 1e-9)
        # Longer axis gets `resolution` cells; the shorter axis is scaled down proportionally so
        # grid cells stay square (an even grid would otherwise stretch the preview non-uniformly
        # for a non-square bounds rectangle).
        if width >= height_span:
            nx, ny = resolution, max(2, round(resolution * height_span / width))
        else:
            ny, nx = resolution, max(2, round(resolution * width / height_span))

        xs, ys = _np.meshgrid(_np.linspace(min_x, max_x, nx), _np.linspace(min_y, max_y, ny))

        layers = height_layer_stack_from_specs(layer_specs, masks=masks)
        grid = sample_height_field_grid(layers, xs, ys, blend_mode=blend_mode)

        # Direct ask ("the Strokes and inserted element shall get an outline and shall be
        # clickable and editable"): each layer's own footprint, in WORLD space (`world_footprint`
        # applies the layer's rotate/scale/move transform forward -- the inverse of what sampling
        # itself uses), as plain ring coordinates (`geom_to_coords`, the SAME helper
        # `/api/chain/execute` already uses) -- lets the frontend draw a real outline `<path>` per
        # layer and hit-test clicks against it, keyed by `layer.id` (== the spec's own `id`,
        # except a torus preset's single output layer, whose id has `_tube` appended -- the
        # frontend matches on that prefix for torus specifically).
        layer_footprints = {layer.id: geom_to_coords(layer.world_footprint()) for layer in layers}

        covered = ~_np.isnan(grid)
        if covered.any():
            min_h, max_h = float(_np.nanmin(grid)), float(_np.nanmax(grid))
        else:
            min_h, max_h = 0.0, 0.0

        # BUG FIX (direct catch: "we have this duplicated image of our heightmap in that floating
        # panel - we dont need that"): the embedded per-layer editor stopped showing this raster
        # PNG thumbnail (the real composited field already renders live on the main canvas as
        # actual `<rect>` cells) -- `includeImage: false` skips the matplotlib colormap/PIL encode
        # work entirely for that caller rather than computing a base64 PNG nobody displays.
        # Defaults to `true` so the standalone nav-bar "Height Map Lab" (no live canvas of its
        # own) keeps getting its own thumbnail unchanged.
        image_data_url = None
        if data.get('includeImage', True):
            span = max(max_h - min_h, 1e-9)
            normalized = _np.clip((grid - min_h) / span, 0.0, 1.0)
            normalized = _np.nan_to_num(normalized, nan=0.0)

            mapper = _cm.get_cmap(cmap_name)
            rgba = mapper(normalized)
            rgba[..., 3] = covered.astype(float)  # fully transparent wherever no layer covers a cell
            rgba_u8 = (_np.clip(rgba, 0, 1) * 255).astype(_np.uint8)
            # Flip vertically: grid row 0 is min_y (SVG/canvas convention has y increasing downward,
            # but `np.linspace`/`meshgrid` built it increasing upward) -- matches how the frontend's
            # own y-axis is oriented, same flip other pixel/image routes in this file already apply.
            result_img = _Image.fromarray(rgba_u8[::-1], mode='RGBA')

            buf = _io.BytesIO()
            result_img.save(buf, format='PNG')
            b64_out = _b64.b64encode(buf.getvalue()).decode()
            image_data_url = f'data:image/png;base64,{b64_out}'

        # Row-major, row 0 = min_y (matches `xs`/`ys`/`grid`'s own construction above directly --
        # NOT flipped like `image` is, since a `<rect>` grid the frontend builds itself controls
        # its own y-mapping rather than inheriting an image-coordinate convention).
        heights_out = [
            [None if _np.isnan(v) else round(float(v), 4) for v in row]
            for row in grid
        ]

        return jsonify({
            'image': image_data_url, 'minHeight': min_h, 'maxHeight': max_h,
            'heights': heights_out, 'gridWidth': nx, 'gridHeight': ny,
            'layerFootprints': layer_footprints,
        })
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@bp.route('/api/height-layers/sweep-mesh', methods=['POST'])
def height_layers_sweep_mesh():
    """Direct ask ("basically take the cross section: we have a height value... and basically
    each of those height points perfectly follow the path that is drawn... this way we maybe get
    around the sampling all together") -- an alternative to `/api/height-layers/preview`'s grid
    sampling for a composite made ENTIRELY of stroke (Height Brush) layers: builds an exact loft/
    sweep mesh per stroke directly from its own centerline + profile function
    (`stroke_to_sweep_mesh`, height_layer.py), instead of rasterizing the field onto a grid and
    triangulating whatever cells end up fully covered -- the grid approach's real failure mode is a
    visibly sawtoothed silhouette along any diagonal/curved stroke edge, which no amount of extra
    grid resolution fully removes (a genuinely different algorithm, not a resolution bump).

    Body: { layers: [ ...same stroke-kind spec shape `/api/height-layers/preview` accepts... ],
            shapes: {...} (only needed if any layer spec carries a "mask" field -- same as preview) }
    Every non-stroke-kind layer (preset/custom) in `layers` is silently skipped, not an error --
    lets a caller send a whole composite's spec list and get back geometry for just its stroke
    sub-layers, same "render what you can" leniency `/api/height-layers/preview` already has for a
    dangling mask reference.

    Returns { meshes: [ {position: [x, height, z, ...], index: [...]}, ... ] } -- one entry per
    stroke sub-layer, kept SEPARATE (not pre-concatenated) so `InsertMenu.tsx` can CSG-union them
    together into one real watertight solid client-side (direct ask: "a functionality to bake
    strokes into single object?") -- boolean ops only run in the browser (three-bvh-csg), never
    server-side.
    """
    try:
        from api.py_patterns.models.height_layer import (
            height_layer_stack_from_specs, stroke_to_sweep_mesh, StrokeHeight, sample_height_field_grid,
        )
        import numpy as _np

        data = request.get_json() or {}
        layer_specs = data.get('layers', [])
        # Direct follow-up ask ("i realize that the 3d version does not yet respect the overlap
        # mode. is there an easy way to solve that?"): same `blendMode` `/api/height-layers/
        # preview` already accepts -- see `stroke_to_sweep_mesh`'s own `height_fn` doc comment for
        # what this does and does NOT fix (heights blend correctly across overlapping strokes;
        # 'override' still doesn't hide a covered stroke's own geometry, that needs real mesh
        # trimming, not attempted here).
        blend_mode = data.get('blendMode', 'override')

        shapes_full = data.get('shapes', {})
        shapes_data = {k: v['geom'] for k, v in shapes_full.items() if 'geom' in v}
        origin_shapes = {k: v for k, v in shapes_full.items() if 'origin' in v}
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

        layers = height_layer_stack_from_specs(layer_specs, masks=masks)

        # Each stroke's ring heights are sampled against the FULL layer stack (not just that one
        # stroke in isolation), so overlapping strokes correctly ADD/MAX/MIN together per
        # `blend_mode` -- closes over `layer` (the CURRENT stroke) only to forward-transform its
        # own local ring coordinates into world space first (`sample_height_field_grid` expects
        # world coords, same as every other caller of it).
        def make_height_fn(for_layer):
            def _fn(local_x, local_y):
                world_x, world_y = for_layer.to_world_points(local_x, local_y)
                h = sample_height_field_grid(layers, world_x, world_y, blend_mode=blend_mode)
                return _np.nan_to_num(h, nan=0.0)
            return _fn

        # Direct follow-up ask ("a functionality to bake strokes into single object?" -> "yes
        # automatic"): returns each stroke's mesh SEPARATELY (not pre-concatenated into one buffer
        # like before) -- `InsertMenu.tsx` CSG-unions them client-side (three-bvh-csg, the exact
        # same boolean-op machinery the 3D Editor's own Union button already uses) into one real
        # watertight solid before ever adding it to the scene, rather than leaving overlapping
        # strokes as separate interpenetrating surface patches. A single-stroke composite skips
        # that union entirely (nothing to merge) -- see this route's own updated response shape.
        meshes: list = []
        for layer in layers:
            if not isinstance(layer.height_fn, StrokeHeight):
                continue
            mesh = stroke_to_sweep_mesh(layer.height_fn, height_fn=make_height_fn(layer))
            if not mesh['position']:
                continue
            local = _np.array(mesh['position'], dtype=float).reshape(-1, 3)
            world_x, world_z = layer.to_world_points(local[:, 0], local[:, 2])
            position: list = []
            for wx, h, wz in zip(world_x, local[:, 1], world_z):
                position.extend([float(wx), float(h), float(wz)])
            meshes.append({'position': position, 'index': mesh['index']})

        return jsonify({'meshes': meshes})
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@bp.route('/api/pattern-projection/warp', methods=['POST'])
def pattern_projection_warp():
    """The actual "warp a flat pattern using a Height Layer stack" step
    (`react-with-flask/ROADMAP_PATTERN_PROJECTION.md`) -- deliberately the SIMPLER slice actually
    agreed on, not that doc's full postponed scope (a 3-way conformal/equal-area/gore blend,
    backface culling, gore-seam masking are all still NOT built): for each point, look up its
    elevation from the SAME height-layer stack `/api/height-layers/preview` already understands,
    then apply one explicit perspective-camera projection (`pattern_projection.py`'s own doc
    comment has the exact formula and reasoning).

    Body: {
      paths: [[[x, y], ...], ...] -- a pattern's own already-flattened point sequences (one list
        per path/polyline -- curve-to-polyline LINEARIZATION is assumed already done by the
        caller, same "geometry arrives as plain point lists" convention every other route in this
        file already uses for a shape's own `exterior`/`holes` rings).
      layers: [ ...same layer-spec shape `/api/height-layers/preview` accepts... ],
      focalDistance: float, default 1000 -- the camera's own image-plane distance `D`; larger
        values approach a flat/orthographic look (less perspective pull), smaller values exaggerate
        it (closer to fisheye). Independent of `cameraPosition`/`cameraDirection` below -- this is
        a lens/zoom-style knob, not where the camera physically sits.
      cameraPosition: [x, y, height], default [0, 0, -1000] -- a REAL, positionable perspective
        camera, genuinely separate from the 3D Editor's own (orthographic) `HeightFieldCapture`
        viewpoint (direct ask, after confirming this: "Yes we want proper perspective just as we
        discussed"). `height` here is the same third axis `layers` produce elevation on -- this
        camera looks at the ALREADY-FLATTENED (x, y, height) space, not the original 3D scene.
      cameraDirection: [dx, dy, dh], default [0, 0, 1] -- the camera's own look direction in that
        same (x, y, height) space, normalized server-side. The defaults for both together reproduce
        the module's original simple straight-down formula exactly (see `pattern_projection.py`'s
        own doc comment for the derivation) -- only diverges once you actually customize them.
      blendMode: 'override'|'max'|'min'|'add' (default 'override') -- same meaning as everywhere
        else this appears.
      maxSegmentLength: float, default None (no subdivision) -- when set, each path is first
        subdivided (`pattern_projection.py`'s `subdivide_point_sequence`) so no segment exceeds
        this length, before warping. Direct fix for "just taking the cell/shape vertices isn't
        enough" once a shape spans a heterogeneous height region: a straight edge between two
        far-apart corners only ever samples ITS OWN endpoints, missing whatever curvature the
        height field has in between -- this doesn't change the (already-exact, per-point) warp
        math, it just asks it about more points along each edge.
      referenceHeight: float, default 0.0 -- the height at which a point's own lattice size stays
        UNCHANGED after warping. Without this, that "unchanged" plane is silently tied to wherever
        the height field's own zero level happens to sit; setting this explicitly answers "at that
        distance the size of the shape is unchanged" (direct ask) independent of the height field.
      shapes: {...} -- same as `/api/height-layers/preview`, only needed if a layer spec carries
        its own "mask" field.
    }
    Returns { paths: [[[x, y], ...], ...] } -- same structure as the input, each point's (x, y)
    replaced by its warped screen position; a point with no height-layer coverage warps as if its
    height were 0 (an unremarkable flat background, not an error)."""
    try:
        from api.py_patterns.models.height_layer import height_layer_stack_from_specs
        from api.py_patterns.models.pattern_projection import (
            project_point_sequences, DEFAULT_CAMERA_POSITION, DEFAULT_CAMERA_DIRECTION, DEFAULT_FOCAL_DISTANCE,
        )

        data = request.get_json() or {}
        paths = data.get('paths', [])
        layer_specs = data.get('layers', [])
        focal_distance = float(data.get('focalDistance', DEFAULT_FOCAL_DISTANCE))
        # `DEFAULT_CAMERA_POSITION` is `None` (derived from `focal_distance` itself when omitted --
        # see `pattern_projection.py`'s own doc comment) -- only convert to a tuple when the
        # request actually supplied one, rather than `tuple(None)`, which would raise.
        camera_position_raw = data.get('cameraPosition', DEFAULT_CAMERA_POSITION)
        camera_position = tuple(camera_position_raw) if camera_position_raw is not None else None
        camera_direction = tuple(data.get('cameraDirection', DEFAULT_CAMERA_DIRECTION))
        blend_mode = data.get('blendMode', 'override')
        max_segment_length_raw = data.get('maxSegmentLength')
        max_segment_length = float(max_segment_length_raw) if max_segment_length_raw is not None else None
        reference_height = float(data.get('referenceHeight', 0.0))

        shapes_full = data.get('shapes', {})
        shapes_data = {k: v['geom'] for k, v in shapes_full.items() if 'geom' in v}
        origin_shapes = {k: v for k, v in shapes_full.items() if 'origin' in v}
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

        layers = height_layer_stack_from_specs(layer_specs, masks=masks)
        warped_paths = project_point_sequences(
            paths, layers, focal_distance, camera_position, camera_direction, blend_mode=blend_mode,
            max_segment_length=max_segment_length, reference_height=reference_height,
        )

        return jsonify({'paths': warped_paths})
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500

@bp.route('/api/project-2d-layer/warp', methods=['POST'])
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
