"""mesh_prep.py -- Stage 1 of the arbitrary-mesh pattern-wrap pipeline: merging genuinely-
intersecting objects into one connected mesh, and cleaning up degenerate geometry, before it ever
reaches `mesh_uv.py`'s Stage 2 (LSCM unwrap needs a genuinely valid, non-degenerate mesh -- garbage
in here means silent or hard-to-diagnose failures later).

Direct answer to the design discussion's own "how do multiple objects share one continuous
pattern" question: they need to actually BE one connected mesh first (a real boolean union, only
valid when they genuinely intersect in volume -- confirmed as the deliberate case, not an accident,
for objects meant to share a pattern). Best-practice choice, per that same discussion: reuse a
proven boolean/cleanup library (`trimesh`, already a project dependency) rather than hand-rolling
CSG or repair logic -- this is exactly the class of problem (robust mesh booleans) that's easy to
get subtly wrong from scratch.
"""

import numpy as np
import trimesh

_BOOLEAN_OPS = {
    'union': trimesh.boolean.union,
    'subtract': trimesh.boolean.difference,
    'intersect': trimesh.boolean.intersection,
}


def clean_mesh(vertices: np.ndarray, faces: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Repairs common real-world mesh defects (duplicate/near-duplicate vertices, degenerate
    zero-area faces, inconsistent winding) BEFORE the result ever reaches LSCM, which has no
    tolerance for garbage input. Does not attempt to fix genuinely non-manifold topology (a real,
    separate, harder repair problem) -- raises ValueError if the cleaned result still isn't
    manifold, rather than silently handing broken geometry to the next stage."""
    vertices = np.asarray(vertices, dtype=np.float64)
    faces = np.asarray(faces, dtype=np.int64)
    # `process=True` already merges duplicate/near-duplicate vertices and drops duplicate faces on
    # construction; `update_faces(nondegenerate_faces())` is this trimesh version's own documented
    # way to additionally drop zero-area/repeated-vertex faces (no standalone
    # `remove_degenerate_faces` method in this version).
    mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=True)
    # Extra weld pass at a coarser tolerance (~1e-5) than trimesh's own default (1e-8). Needed for
    # meshes coming from the browser's `three-bvh-csg` boolean (see `csgOps.ts`): three.js buffer
    # geometry is float32, so the SAME intersection-seam point gets computed independently by each
    # adjoining triangle and can land a few micrometers apart -- a hairline crack invisible to the
    # eye but fatal to LSCM (turns one clean boundary loop into several / makes the mesh
    # non-manifold). Confirmed live: a mesh with exactly this kind of duplicated seam vertex makes
    # `igl.lscm` raise `RuntimeError('igl::lscm failed')` outright, and this coarser weld is what
    # fixes it (trimesh's own default 1e-8 tolerance is too tight to catch a float32-scale crack).
    mesh.merge_vertices(digits_vertex=5)
    mesh.update_faces(mesh.nondegenerate_faces())
    mesh.update_faces(mesh.unique_faces())
    mesh.fix_normals()
    if not mesh.is_winding_consistent:
        raise ValueError(
            "Mesh winding is inconsistent even after cleanup -- likely genuinely non-manifold "
            "geometry (a separate, harder repair problem than this function attempts)."
        )
    return np.asarray(mesh.vertices, dtype=np.float64), np.asarray(mesh.faces, dtype=np.int64)


def repair_to_watertight(
    vertices: np.ndarray,
    faces: np.ndarray,
    target_face_count: int | None = None,
    voxel_resolution: int = 96,
    smoothing_iterations: int = 12,
) -> tuple[np.ndarray, np.ndarray]:
    """`clean_mesh` only welds/dedupes/rewinds -- it can't invent a face that's simply missing.
    That's exactly what browser-side `three-bvh-csg` boolean results can have: real holes and
    self-intersecting/broken faces baked into the raw output, a documented limitation of that
    library ("due to numerical precision... resulting geometry may not be correctly... two-
    manifold", per its own README), confirmed live here on a real sphere-union-rescaled-box
    reproduction (came back with actual missing faces, a wrong Euler characteristic, and several
    broken/self-intersecting triangles). `clean_mesh` alone doesn't raise on this (winding was
    still consistent) but silently leaves a non-watertight mesh downstream -- which explains two
    real symptoms at once: LSCM later choking on/rendering the residual bad faces, AND the merge
    endpoint reporting `hasBoundary: true` for what should be a closed solid, silently skipping
    the seam-picking step the user should have been prompted for.

    Only kicks in when `clean_mesh`'s result genuinely isn't watertight (a no-op, extra cost for
    a single `is_watertight` check, otherwise). Voxelizing + marching-cubes remeshing is a real,
    verified way to force ANY input, however broken, back into a valid closed 2-manifold -- but
    marching cubes on its own is visibly blocky/voxel-stepped (the raw grid boundary, not a
    property of the original shape). `voxel_resolution` (voxel count along the mesh's longest
    axis) trades that blockiness for cost: higher keeps more original detail before it ever needs
    smoothing, at a steep O(n^3) memory/time cost. Taubin smoothing afterward is what actually
    removes the voxel-stairstep look -- it alternates a shrink and a compensating inflate pass
    (`lamb`/`nu` of opposite sign) so, unlike plain Laplacian smoothing, it doesn't visibly shrink
    the shape even after many iterations; confirmed live across resolutions 48/64/96 that it stays
    watertight/correctly-wound throughout and volume moves by only ~1-2% after 10 iterations.
    `simplify_quadric_decimation` last brings the (still tens-of-thousands-of-faces) smoothed mesh
    back down to something reasonable for the rest of the pipeline/viewport. Confirmed live: on
    the broken repro above, this whole pipeline produces a mesh that's watertight, correctly
    wound, with the correct Euler characteristic (2), and volume within ~2% of the pre-decimation
    remesh even after cutting from tens of thousands of faces down to a few hundred."""
    vertices, faces = clean_mesh(vertices, faces)
    mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=False)
    if mesh.is_watertight:
        return vertices, faces

    if target_face_count is None:
        target_face_count = max(len(faces), 500)

    pitch = float(mesh.extents.max()) / max(int(voxel_resolution), 1)
    voxelized = mesh.voxelized(pitch=pitch).fill()
    remeshed = voxelized.marching_cubes.copy()
    remeshed.apply_transform(voxelized.transform)

    if smoothing_iterations > 0:
        trimesh.smoothing.filter_taubin(remeshed, lamb=0.5, nu=-0.53, iterations=smoothing_iterations)

    if len(remeshed.faces) > target_face_count:
        remeshed = remeshed.simplify_quadric_decimation(face_count=target_face_count)

    return clean_mesh(np.asarray(remeshed.vertices, dtype=np.float64), np.asarray(remeshed.faces, dtype=np.int64))


def merge_meshes(
    mesh_list: list[tuple[np.ndarray, np.ndarray]],
    target_face_count: int | None = None,
    voxel_resolution: int = 96,
    smoothing_iterations: int = 12,
) -> tuple[np.ndarray, np.ndarray]:
    """Boolean-unions multiple meshes into one connected mesh -- ONLY valid, per the design
    discussion, when they genuinely intersect in volume (confirmed as the deliberate case for
    objects meant to share one continuous pattern, not an accident to guard against here). Raises
    ValueError if the result isn't actually a single connected piece -- i.e. the inputs didn't
    truly intersect (merely touching/adjacent objects need real vertex-welding, a separate,
    not-yet-built concern, not this function's job to paper over silently).

    Each mesh is run through `clean_mesh` first -- feeding raw, possibly-degenerate geometry
    straight into a boolean library is a well-known source of the exact "produces messy garbage
    right at the seam" failure mode this whole design discussion flagged. `target_face_count`/
    `voxel_resolution`/`smoothing_iterations` are forwarded to `repair_to_watertight` (see its own
    doc comment) for the case this union itself comes back non-watertight."""
    if len(mesh_list) < 2:
        raise ValueError("merge_meshes needs at least 2 meshes to union.")

    tri_meshes = []
    for verts, faces in mesh_list:
        cv, cf = clean_mesh(verts, faces)
        tri_meshes.append(trimesh.Trimesh(vertices=cv, faces=cf, process=False))

    unioned = trimesh.boolean.union(tri_meshes)
    result_vertices = np.asarray(unioned.vertices, dtype=np.float64)
    result_faces = np.asarray(unioned.faces, dtype=np.int64)

    result_mesh = trimesh.Trimesh(vertices=result_vertices, faces=result_faces, process=False)
    components = result_mesh.split(only_watertight=False)
    if len(components) != 1:
        raise ValueError(
            f"Expected the union to produce ONE connected mesh (the inputs genuinely intersect in "
            f"volume), got {len(components)} separate pieces -- the objects may only be touching/"
            f"adjacent (no real volumetric overlap), which needs explicit vertex-welding instead "
            f"of a boolean union."
        )

    return repair_to_watertight(
        result_vertices, result_faces,
        target_face_count=target_face_count, voxel_resolution=voxel_resolution, smoothing_iterations=smoothing_iterations,
    )


def boolean_op(
    mesh_a: tuple[np.ndarray, np.ndarray],
    mesh_b: tuple[np.ndarray, np.ndarray],
    operation: str,
    target_face_count: int | None = None,
    voxel_resolution: int = 96,
    smoothing_iterations: int = 12,
) -> tuple[np.ndarray, np.ndarray]:
    """The 3D editor's Union/Subtract/Intersect feature (`BooleanOpsPanel`), computed HERE instead
    of client-side with `three-bvh-csg` (see `csgOps.ts`) -- real bug history behind that move: the
    browser library's own raw output was confirmed live (via a direct Node.js reproduction against
    the installed package) to come back non-watertight, with broken/self-intersecting faces and a
    wrong Euler characteristic for perfectly ordinary inputs (a sphere unioned with a rescaled box)
    -- a documented limitation of that library, not a corner case. `repair_to_watertight`'s voxelize
    + smooth + decimate patch made the result usable again, but only approximately (voxel-scale
    rounding of sharp edges, a real geometric compromise the user noticed and asked about).

    `trimesh.boolean` (this project's existing dependency, already used by `merge_meshes` above for
    the SEPARATE mesh-wrap "merge selected objects" feature) is a fundamentally more robust
    engine -- confirmed live on the EXACT same sphere/rescaled-box reproduction that broke
    `three-bvh-csg`: watertight, correctly wound, correct Euler characteristic (2), with NO repair
    step needed at all, at a fraction of the triangle count (438 vs. tens of thousands pre-
    decimation) and with sharp edges kept exactly sharp (an EXACT boolean result, not a voxel
    approximation). Prefers the `manifold3d` engine (a small, pure pip-installable library -- see
    `package.json`'s `setup-py` script -- no external application dependency, portable across dev
    machines) over trimesh's other option (driving an installed Blender via its Python API), which
    trimesh's own default engine selection already does automatically when `manifold3d` is
    importable.

    `repair_to_watertight` still runs on the result afterward as a defensive fallback (cheap
    no-op via its own `is_watertight` check for the expected case where `trimesh.boolean` already
    returned something clean) -- not because this engine is expected to need it, but because
    trusting any single boolean implementation to NEVER produce a degenerate result on arbitrary
    user-constructed geometry is exactly the kind of assumption that already broke once this
    session."""
    if operation not in _BOOLEAN_OPS:
        raise ValueError(f"Unknown boolean operation {operation!r} -- expected one of {sorted(_BOOLEAN_OPS)}.")

    cleaned_a = clean_mesh(*mesh_a)
    cleaned_b = clean_mesh(*mesh_b)
    tri_a = trimesh.Trimesh(vertices=cleaned_a[0], faces=cleaned_a[1], process=False)
    tri_b = trimesh.Trimesh(vertices=cleaned_b[0], faces=cleaned_b[1], process=False)

    result = _BOOLEAN_OPS[operation]([tri_a, tri_b])
    result_vertices = np.asarray(result.vertices, dtype=np.float64)
    result_faces = np.asarray(result.faces, dtype=np.int64)
    return repair_to_watertight(
        result_vertices, result_faces,
        target_face_count=target_face_count, voxel_resolution=voxel_resolution, smoothing_iterations=smoothing_iterations,
    )


def densify_for_seam_picking(
    vertices: np.ndarray, faces: np.ndarray, min_vertices: int = 200, max_iterations: int = 3,
) -> tuple[np.ndarray, np.ndarray]:
    """Real, live problem caught by actually using the seam-picking UI: a low-poly primitive (a
    default box has exactly 8 vertices, a default cylinder's side wall has vertices only at its top
    and bottom rim) gives the user almost nowhere to click -- the seam can only be routed through
    whichever handful of corners/rim-points happen to already exist, nowhere close to "wherever you
    actually want it." A curved/organic mesh with plenty of natural vertex density doesn't have this
    problem at all, so this only kicks in (and stays a no-op) for meshes that are actually sparse.

    Repeatedly applies `trimesh.remesh.subdivide` (each pass splits every triangle at its edge
    midpoints -- 4 smaller triangles per original one) until `len(vertices) >= min_vertices` or
    `max_iterations` is hit, then re-cleans the result. Subdivision is PURELY additive: it inserts
    new vertices exactly on the original surface (edge midpoints), moving nothing and changing
    neither the mesh's shape, volume, nor bounds -- confirmed directly (a box's volume and bounding
    box are bit-for-bit identical before and after) before relying on that property here, since a
    silently reshaped mesh would be a much worse bug than the sparse-vertices problem this fixes.
    Winding/watertightness are preserved by `trimesh.remesh.subdivide` itself, verified live as
    well; `clean_mesh` afterward is just the same standard hygiene pass every other stage gets, not
    a sign subdivision needs correcting."""
    vertices = np.asarray(vertices, dtype=np.float64)
    faces = np.asarray(faces, dtype=np.int64)
    for _ in range(max_iterations):
        if len(vertices) >= min_vertices:
            break
        vertices, faces = trimesh.remesh.subdivide(vertices, faces)
    return clean_mesh(vertices, faces)
