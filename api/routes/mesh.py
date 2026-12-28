"""Mesh-pattern wrap/merge/boolean/unwrap/project routes."""
from flask import Blueprint, request, jsonify
import time
import traceback

bp = Blueprint('mesh', __name__)


@bp.route('/api/mesh-pattern/merge', methods=['POST'])
def mesh_pattern_merge():
    """Stage 1 ONLY (see `py_patterns/models/mesh_prep.py`'s own doc comment) -- merges multiple
    genuinely-intersecting meshes into one connected piece and cleans up degenerate geometry, but
    does NOT cut a seam or unwrap yet. Split out as its own route (not folded into
    `/api/mesh-pattern/unwrap`) specifically so a seam can be picked ON THE ALREADY-MERGED mesh's
    own real vertex indices -- unwrap needs a seam path expressed in terms of the MERGED mesh's own
    vertex numbering (which a boolean union recomputes from scratch, not a simple concatenation of
    the inputs' own indices), so that numbering has to exist and be shown to the user BEFORE a seam
    can be meaningfully specified.

    Body: { meshes: [{vertices: [[x,y,z],...], faces: [[i,j,k],...]}, ...] } -- one mesh (cleaned
      only) or several (merged via boolean union -- only valid for genuinely-intersecting inputs).
      densify: bool, default true -- runs `mesh_prep.densify_for_seam_picking` afterward. Real,
      live UX problem this fixes: seam-picking snaps clicks to actual mesh vertices, so a low-poly
      primitive (a default box has exactly 8) gives almost nowhere to click -- densifying first
      (purely additive subdivision, verified to leave shape/volume/bounds bit-for-bit unchanged)
      gives the user real freedom to route the seam wherever they actually want it. A no-op for an
      already-dense mesh (organic/imported geometry), so this is safe to leave on by default.
      repairVoxelResolution: int, default 96 -- see `mesh_prep.repair_to_watertight`'s own doc
        comment. Only has any effect at all when the input/union genuinely isn't watertight
        (e.g. a messy `three-bvh-csg` boolean result -- see `csgOps.ts`); a no-op otherwise.
        Higher preserves more original shape detail before smoothing/decimation, at real
        O(n^3) memory/time cost.
      repairSmoothingIterations: int, default 12 -- Taubin smoothing passes to remove the
        voxel-grid "blocky" look after the repair's marching-cubes remesh; 0 disables smoothing
        entirely (keeps the raw voxel-stepped look).
      repairTargetFaceCount: int | null, default null (falls back to `max(original face count,
        500)`) -- final triangle count after decimation, once repair has run at all.
    Returns { vertices: [[x,y,z],...], faces: [[i,j,k],...], hasBoundary: bool } -- `hasBoundary`
    tells the caller whether a seam is even needed before `/api/mesh-pattern/unwrap` can run."""
    try:
        from api.py_patterns.models.mesh_prep import merge_meshes, repair_to_watertight, densify_for_seam_picking
        import numpy as _np
        import igl as _igl

        data = request.get_json() or {}
        mesh_specs = data.get('meshes', [])
        if not mesh_specs:
            return jsonify({'error': 'No meshes provided.'}), 400
        densify = bool(data.get('densify', True))
        repair_kwargs = {
            'voxel_resolution': int(data.get('repairVoxelResolution', 96)),
            'smoothing_iterations': int(data.get('repairSmoothingIterations', 12)),
            'target_face_count': data.get('repairTargetFaceCount'),
        }

        mesh_list = [
            (_np.array(m['vertices'], dtype=_np.float64), _np.array(m['faces'], dtype=_np.int64))
            for m in mesh_specs
        ]
        if len(mesh_list) > 1:
            vertices, faces = merge_meshes(mesh_list, **repair_kwargs)
        else:
            vertices, faces = repair_to_watertight(*mesh_list[0], **repair_kwargs)

        if densify:
            vertices, faces = densify_for_seam_picking(vertices, faces)

        boundary = _igl.boundary_loop(faces)
        has_boundary = boundary is not None and len(boundary) > 0

        return jsonify({
            'vertices': vertices.tolist(),
            'faces': faces.tolist(),
            'hasBoundary': has_boundary,
        })
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@bp.route('/api/mesh-boolean', methods=['POST'])
def mesh_boolean():
    """The 3D editor's Union/Subtract/Intersect feature (`BooleanOpsPanel.tsx`) -- computed here via
    `mesh_prep.boolean_op` (`trimesh.boolean`, preferring the `manifold3d` engine) rather than
    client-side with `three-bvh-csg`. See `boolean_op`'s own doc comment for the real bug history:
    the browser library's raw output was confirmed live to come back non-watertight/broken for
    perfectly ordinary inputs, whereas this engine produces an exact, watertight result with no
    voxel-approximation repair needed in the normal case.

    Body: { meshA: {vertices, faces}, meshB: {vertices, faces}, operation: 'union'|'subtract'|
      'intersect' } -- both meshes already in WORLD space (caller bakes each object's current
      `matrixWorld` into its vertex positions before sending, same convention `/api/mesh-pattern/
      merge` uses). repairVoxelResolution/repairSmoothingIterations/repairTargetFaceCount: see
      `/api/mesh-pattern/merge`'s own doc comment -- forwarded to `repair_to_watertight` for the
      (expected-rare) case this engine's own result still isn't watertight.
    Returns { vertices: [[x,y,z],...], faces: [[i,j,k],...] }."""
    try:
        from api.py_patterns.models.mesh_prep import boolean_op
        import numpy as _np

        data = request.get_json() or {}
        operation = data.get('operation')
        mesh_a_spec = data.get('meshA')
        mesh_b_spec = data.get('meshB')
        if not mesh_a_spec or not mesh_b_spec or not operation:
            return jsonify({'error': 'meshA, meshB, and operation are all required.'}), 400

        mesh_a = (_np.array(mesh_a_spec['vertices'], dtype=_np.float64), _np.array(mesh_a_spec['faces'], dtype=_np.int64))
        mesh_b = (_np.array(mesh_b_spec['vertices'], dtype=_np.float64), _np.array(mesh_b_spec['faces'], dtype=_np.int64))
        repair_kwargs = {
            'voxel_resolution': int(data.get('repairVoxelResolution', 96)),
            'smoothing_iterations': int(data.get('repairSmoothingIterations', 12)),
            'target_face_count': data.get('repairTargetFaceCount'),
        }

        vertices, faces = boolean_op(mesh_a, mesh_b, operation, **repair_kwargs)

        return jsonify({
            'vertices': vertices.tolist(),
            'faces': faces.tolist(),
        })
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@bp.route('/api/mesh-pattern/unwrap', methods=['POST'])
def mesh_pattern_unwrap():
    """Stage 2 -- cuts an explicit open-path seam (if the mesh is closed) and solves the LSCM
    unwrap with real-world-unit scale normalization, on an ALREADY-MERGED mesh from
    `/api/mesh-pattern/merge` (its own returned `vertices`/`faces`, fed straight back in here --
    the seam path is expressed in terms of THOSE vertex indices). The expensive, cacheable step of
    the pipeline -- meant to be called once per mesh/seam change, NOT once per frame;
    `/api/mesh-pattern/project` (cheap) is the one meant to be called repeatedly as the user
    adjusts pattern placement or camera.

    Body: {
      vertices: [[x,y,z],...], faces: [[i,j,k],...] -- from `/api/mesh-pattern/merge`'s own response.
      seamPath: [int, ...] | null -- an explicit OPEN path (two distinct endpoints, each
        consecutive pair a real mesh edge) of vertex indices, needed only if the mesh is closed
        (has no boundary at all) -- required for most real solids. Automatic seam placement is a
        genuinely hard, separate problem, not attempted here (v1 uses this explicit hint, same as
        the design discussion concluded).
      correctAreaDistortion: bool, default true -- runs `mesh_uv.correct_uv_area_distortion` after
        the raw LSCM solve (see its own doc comment): trades perfect angle-preservation for real-
        world-accurate SIZE far from the seam/boundary, dumping the unavoidable remainder right
        next to it -- confirmed live that a well-placed seam alone still leaves ~5-6x area
        inflation concentrated at the cut, an intrinsic property of flattening a closed, curved
        surface via a purely conformal map, not something seam placement can fully fix.
      farFraction, anchorStrength: floats, forwarded straight to `correct_uv_area_distortion` (see
        its own doc comment for what each controls) -- real tunables, not fixed constants, since
        the right trade-off depends on the specific mesh/seam.
      paintedWeights: {vertexIndex: weight (0-1)} | null -- forwarded to `correct_uv_area_distortion`'s
        `explicit_weights` (see its own doc comment). Vertex indices are expressed in terms of the
        MERGED mesh (what the frontend's paint UI actually clicks on, before any seam cut) -- for
        any vertex NOT among the seam's own duplicated interior vertices this numbering survives
        `cut_seam` unchanged, so it's passed straight through; painting exactly on a duplicated seam
        vertex is a known, minor edge case (only one of its two post-cut copies gets the override),
        not solved here.
    }
    Returns { vertices: [[x,y,z],...], faces: [[i,j,k],...], uv: [[u,v],...] } -- the prepared,
    unwrapped mesh (vertex count may exceed the input if a seam cut duplicated vertices), ready to
    hand to `/api/mesh-pattern/project` (and to cache client-side, since this is the expensive
    step)."""
    try:
        from api.py_patterns.models.mesh_uv import cut_seam, unwrap_mesh, correct_uv_area_distortion
        import numpy as _np
        import igl as _igl

        data = request.get_json() or {}
        vertices = _np.array(data.get('vertices', []), dtype=_np.float64)
        faces = _np.array(data.get('faces', []), dtype=_np.int64)
        seam_path = data.get('seamPath')
        correct_area_distortion = bool(data.get('correctAreaDistortion', True))
        far_fraction = float(data.get('farFraction', 0.5))
        anchor_strength = float(data.get('anchorStrength', 10.0))
        painted_weights_raw = data.get('paintedWeights') or {}
        painted_weights = {int(k): float(v) for k, v in painted_weights_raw.items()} or None

        boundary = _igl.boundary_loop(faces)
        has_boundary = boundary is not None and len(boundary) > 0
        if not has_boundary:
            if not seam_path:
                return jsonify({
                    'error': 'Mesh is closed (no boundary) -- an explicit seamPath is required to '
                              'cut it open before it can be unwrapped.',
                }), 400
            vertices, faces = cut_seam(vertices, faces, [int(v) for v in seam_path])

        uv = unwrap_mesh(vertices, faces)
        if correct_area_distortion:
            uv = correct_uv_area_distortion(
                vertices, faces, uv, far_fraction=far_fraction, anchor_strength=anchor_strength,
                explicit_weights=painted_weights,
            )

        return jsonify({
            'vertices': vertices.tolist(),
            'faces': faces.tolist(),
            'uv': uv.tolist(),
        })
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@bp.route('/api/mesh-pattern/project', methods=['POST'])
def mesh_pattern_project():
    """The CHEAP step of the arbitrary-mesh pattern-wrap pipeline, meant to be called repeatedly
    as the user drags/resizes the pattern's placement or moves the camera -- takes an ALREADY-
    PREPARED mesh (from `/api/mesh-pattern/unwrap`, cached client-side, not re-solved here) and
    projects a flat pattern's own points through it via ONE shared perspective camera
    (`pattern_projection.py`'s own camera model, reused rather than duplicated).

    Also runs Stage 4 backface culling (`mesh_visibility.py`) -- EXACT and complete for a convex
    mesh, only a pre-filter for a non-convex one (the harder, not-yet-built piece -- real hidden-
    surface removal via polygon clipping/BSP -- is explicitly flagged, not silently pretended away;
    `requireConvex: false` opts into the honest "pre-filter only" behavior for a non-convex mesh).

    Body: {
      vertices: [[x,y,z],...], faces: [[i,j,k],...], uv: [[u,v],...] -- from prepare's own response.
      patternPoints: [[u,v],...] -- the flat pattern's own points, in the SAME uv space.
      focalDistance, cameraPosition, cameraDirection: same convention as
        `/api/pattern-projection/warp` -- see that route's own doc comment.
      requireConvex: bool, default true -- see above.
    }
    Returns { screenPoints: [[x,y],...], valid: [bool,...], visibleFaces: [bool,...],
    faceIndices: [int,...] } -- `valid[i]` is false where `patternPoints[i]` fell outside the
    mesh's own UV footprint entirely (no defined mapping there, same "no data" convention as the
    height-field pipeline, not an error). `faceIndices[i]` (-1 where invalid) is the containing
    face -- combine with `visibleFaces[faceIndices[i]]` for a per-POINT visibility answer; not
    done server-side since the caller may want valid-but-occluded points for other purposes (e.g.
    showing them dimmed rather than dropping them)."""
    try:
        from api.py_patterns.models.mesh_pattern_project import project_pattern_onto_mesh
        from api.py_patterns.models.mesh_visibility import visible_faces
        from api.py_patterns.models.pattern_projection import (
            DEFAULT_CAMERA_POSITION, DEFAULT_CAMERA_DIRECTION, DEFAULT_FOCAL_DISTANCE,
        )
        import numpy as _np

        data = request.get_json() or {}
        vertices = _np.array(data.get('vertices', []), dtype=_np.float64)
        faces = _np.array(data.get('faces', []), dtype=_np.int64)
        uv = _np.array(data.get('uv', []), dtype=_np.float64)
        pattern_points = _np.array(data.get('patternPoints', []), dtype=_np.float64)
        focal_distance = float(data.get('focalDistance', DEFAULT_FOCAL_DISTANCE))
        camera_position_raw = data.get('cameraPosition', DEFAULT_CAMERA_POSITION)
        camera_position = tuple(camera_position_raw) if camera_position_raw is not None else None
        camera_direction = tuple(data.get('cameraDirection', DEFAULT_CAMERA_DIRECTION))
        require_convex = bool(data.get('requireConvex', True))

        if camera_position is None:
            camera_position = (0.0, 0.0, -focal_distance)

        screen_points, valid, face_indices = project_pattern_onto_mesh(
            vertices, faces, uv, pattern_points, focal_distance, camera_position, camera_direction,
        )
        visible = visible_faces(vertices, faces, camera_position, require_convex=require_convex)

        return jsonify({
            'screenPoints': screen_points.tolist(),
            'valid': valid.tolist(),
            'visibleFaces': visible.tolist(),
            'faceIndices': face_indices.tolist(),
        })
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500


@bp.route('/api/mesh-pattern/sample-world-points', methods=['POST'])
def mesh_pattern_sample_world_points():
    """The CAMERA-INDEPENDENT half of what `/api/mesh-pattern/project` does -- just the UV-to-real-
    3D-surface barycentric mapping (`mesh_pattern_project.sample_mesh_at_uv`), with no camera
    projection or visibility test at all.

    NOT currently called by the frontend -- `sample_mesh_at_uv` turned out to be portable to plain
    JS too (a per-point, independent lookup against `unwrapped.vertices`/`faces`/`uv`, which the
    client already has after `/unwrap`, not a global linear solve like LSCM), so
    `MeshPatternWrapPanel`'s `computeMeshWrapWorldPoints` calls the verified TS port in
    `meshSampling.ts` directly instead of this route, removing a backend round-trip entirely for
    the live viewport overlay. Left in place (not deleted) as a reference implementation and in
    case a future server-side consumer needs the same computation without a browser.

    Body: { vertices: [[x,y,z],...], faces: [[i,j,k],...], uv: [[u,v],...], patternPoints: [[u,v],...] }
    Returns { worldPoints: [[x,y,z],...], valid: [bool,...], faceIndices: [int,...] } -- same
    "outside the UV footprint = invalid, not an error" convention as `/project`; `faceIndices[i]`
    (-1 where invalid) lets the client combine this with its own live backface test for per-point
    visibility, the same way `/project` does server-side."""
    try:
        from api.py_patterns.models.mesh_pattern_project import sample_mesh_at_uv
        import numpy as _np

        data = request.get_json() or {}
        vertices = _np.array(data.get('vertices', []), dtype=_np.float64)
        faces = _np.array(data.get('faces', []), dtype=_np.int64)
        uv = _np.array(data.get('uv', []), dtype=_np.float64)
        pattern_points = _np.array(data.get('patternPoints', []), dtype=_np.float64)

        world_points, valid, face_indices = sample_mesh_at_uv(vertices, faces, uv, pattern_points)

        return jsonify({
            'worldPoints': world_points.tolist(),
            'valid': valid.tolist(),
            'faceIndices': face_indices.tolist(),
        })
    except Exception as e:
        traceback.print_exc()
        return jsonify({'error': str(e), 'traceback': traceback.format_exc()}), 500
