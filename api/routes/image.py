"""Image analysis routes (local file, pattern detection, tile crop, edge extend, stencil inference, palette preview, pixel color score)."""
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

bp = Blueprint('image', __name__)


_PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))

@bp.route('/api/image/local-file', methods=['GET'])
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


@bp.route('/api/image/detect-pattern', methods=['POST'])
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


@bp.route('/api/image/detect-pattern/crop-tile', methods=['POST'])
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


@bp.route('/api/image/edge-extend', methods=['POST'])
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


@bp.route('/api/image/infer-stencil-layers', methods=['POST'])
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


@bp.route('/api/image/infer-stencil-palette-preview', methods=['POST'])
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


@bp.route('/api/image/pixel-color-score', methods=['POST'])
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
