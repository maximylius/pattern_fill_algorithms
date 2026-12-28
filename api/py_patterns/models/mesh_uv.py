"""mesh_uv.py -- Stage 2 of the arbitrary-mesh pattern-wrap pipeline (see the long design
discussion this implements): whole-connected-object UV unwrapping via Least Squares Conformal
Maps (LSCM), plus real-world-unit scale normalization.

This is deliberately the FIRST slice of a much larger pipeline (mesh cleanup/CSG merge -> THIS ->
interactive placement -> visibility -> per-triangle vector projection -> a real 3D-editor UI),
built and verified in isolation before anything else is built on top of it, per the session's own
"de-risk the hardest, most uncertain piece first" plan.

Explicitly NOT handled here yet (real, separate, deferred pieces):
  - Cutting a CLOSED mesh (no boundary at all -- most real solids) along a seam to create the
    boundary LSCM needs. `unwrap_mesh` requires the caller to already hand it an open mesh (one
    with a boundary loop) -- seam authoring/cutting is a genuinely separate UI+algorithm concern.
  - Multiple disconnected components, or a mesh whose visible/unwrappable region needs to be
    determined via occlusion first.
"""

import numpy as np
import igl
import trimesh
import scipy.sparse as sp
from scipy.sparse.linalg import spsolve
import networkx as nx


def cut_seam(vertices: np.ndarray, faces: np.ndarray, path: list[int]) -> tuple[np.ndarray, np.ndarray]:
    """Cuts a CLOSED, genus-0 (sphere-like -- no holes/handles) mesh along an explicit OPEN
    PATH -- a slit, not a closed loop -- so the result has a real boundary `unwrap_mesh` can
    flatten, while staying ONE connected mesh. Direct answer to the design discussion's own "how
    do we get a boundary onto a closed solid" question: v1 uses an EXPLICIT, caller-supplied path
    (an ordered list of vertex indices, each consecutive pair an actual mesh edge, `path[0] !=
    path[-1]`) rather than automatic seam placement, which is itself a genuinely hard, still-
    researched problem -- an explicit hint is honest and buildable for a first version.

    CORRECTION, caught by this module's own test suite before it shipped further: a CLOSED loop
    seam does NOT create one piece with a doubled boundary -- by the Jordan curve theorem, any
    simple closed loop on a genus-0 surface SEPARATES it into two disconnected pieces (cut an
    orange along its equator, you get two hemispheres, not one weirdly-doubled piece). An OPEN
    path (a slit with two distinct endpoints) is what's actually needed: walking around either
    endpoint keeps the mesh connected, while the slit itself still creates a new boundary.

    The cut, mechanically: interior path vertices (everything except the two endpoints, which stay
    shared/undupliated) are each duplicated. Which duplicate a given face should reference is
    decided per interior vertex via a LOCAL fan split -- removing that vertex's own 2 path-edges
    from its local face-adjacency graph splits its immediate face fan into exactly 2 pieces (the
    same Jordan-curve argument, applied to the vertex's own small disk-shaped neighborhood instead
    of the whole mesh) -- with consistency propagated along the path via each path edge's own 2
    "bridge" faces (shared between consecutive path vertices' fans), so "side 0" means the same
    physical side everywhere along the slit, not just locally at one vertex.

    Raises ValueError if the path isn't a valid sequence of mesh edges, is actually closed
    (path[0] == path[-1] -- use a genuine open path instead), doesn't leave the mesh in one
    connected piece (confirming it's a non-separating slit, not an accidental separating loop), or
    passes through a non-manifold/branching vertex whose fan doesn't split cleanly in two."""
    vertices = np.asarray(vertices, dtype=np.float64)
    faces = np.asarray(faces, dtype=np.int64)
    n = len(path)
    if n < 3:
        raise ValueError("path must have at least 3 vertices (2 endpoints + >=1 interior vertex to actually cut).")
    if path[0] == path[-1]:
        raise ValueError(
            "path must be an OPEN path (path[0] != path[-1]) -- a closed loop separates a genus-0 "
            "mesh into two disconnected pieces instead of creating a single-chart boundary; use a "
            "slit with two distinct endpoints instead."
        )

    vertex_faces: dict[int, set] = {}
    edge_to_faces: dict[frozenset, list[int]] = {}
    for f_idx, face in enumerate(faces):
        for v in face:
            vertex_faces.setdefault(int(v), set()).add(f_idx)
        for a, b in ((face[0], face[1]), (face[1], face[2]), (face[2], face[0])):
            edge_to_faces.setdefault(frozenset((int(a), int(b))), []).append(f_idx)

    path_edges = []
    for i in range(n - 1):
        a, b = path[i], path[i + 1]
        key = frozenset((a, b))
        if key not in edge_to_faces or len(edge_to_faces[key]) != 2:
            raise ValueError(f"path edge ({a}, {b}) is not a valid interior mesh edge.")
        path_edges.append(key)
    path_edge_set = set(path_edges)

    mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=False)
    global_graph = nx.Graph()
    global_graph.add_nodes_from(range(len(faces)))
    for (f1, f2), (ea, eb) in zip(mesh.face_adjacency, mesh.face_adjacency_edges):
        if frozenset((int(ea), int(eb))) not in path_edge_set:
            global_graph.add_edge(int(f1), int(f2))
    if nx.number_connected_components(global_graph) != 1:
        raise ValueError(
            "Expected the open path to leave the mesh in ONE connected piece (a non-separating "
            "slit) -- got more than one component, meaning this path actually forms (or contains) "
            "a separating loop, or the mesh isn't a single genus-0 component."
        )

    # Per-interior-vertex local fan split, propagated into a globally-consistent 0/1 label via
    # each path edge's own 2 bridge faces (shared between consecutive path vertices' own fans).
    face_label: dict[int, int] = {}
    for i in range(1, n - 1):
        v, prev_v, next_v = path[i], path[i - 1], path[i + 1]
        incident = vertex_faces[v]
        local_path_edges = {frozenset((v, prev_v)), frozenset((v, next_v))}
        local_graph = nx.Graph()
        local_graph.add_nodes_from(incident)
        incident_list = list(incident)
        for a_idx in range(len(incident_list)):
            for b_idx in range(a_idx + 1, len(incident_list)):
                f1, f2 = incident_list[a_idx], incident_list[b_idx]
                shared = set(int(x) for x in faces[f1]) & set(int(x) for x in faces[f2])
                if len(shared) == 2 and frozenset(shared) not in local_path_edges:
                    local_graph.add_edge(f1, f2)
        local_components = list(nx.connected_components(local_graph))
        if len(local_components) != 2:
            raise ValueError(
                f"Vertex {v} on the path doesn't have a simple 2-sided fan split (got "
                f"{len(local_components)} local components) -- the path may pass through a "
                f"non-manifold or branching vertex."
            )
        comp_a, comp_b = local_components
        label_a = next((face_label[f] for f in comp_a if f in face_label), None)
        if label_a is None:
            label_a = next((1 - face_label[f] for f in comp_b if f in face_label), 0)
        label_b = 1 - label_a
        for f in comp_a:
            face_label[f] = label_a
        for f in comp_b:
            face_label[f] = label_b

    interior = path[1:-1]
    interior_set = set(interior)
    vertex_remap: dict[int, int] = {}
    new_vertices = list(vertices)
    for v in interior:
        vertex_remap[v] = len(new_vertices)
        new_vertices.append(vertices[v].copy())

    new_faces = []
    for f_idx, face in enumerate(faces):
        if face_label.get(f_idx, 0) == 1:
            new_faces.append([vertex_remap.get(int(v), int(v)) if int(v) in interior_set else int(v) for v in face])
        else:
            new_faces.append([int(v) for v in face])

    return np.array(new_vertices, dtype=np.float64), np.array(new_faces, dtype=np.int64)


def unwrap_mesh(vertices: np.ndarray, faces: np.ndarray) -> np.ndarray:
    """Flattens one connected, OPEN (already has a boundary -- see module doc comment) mesh into
    a low-angle-distortion 2D parameterization via LSCM, then rescales it into real-world surface-
    distance units (see `normalize_uv_scale`'s own doc comment for why that rescaling is necessary,
    not optional).

    vertices: (V, 3) float64 vertex positions.
    faces: (F, 3) int64 triangle vertex indices.
    Returns: (V, 2) float64 UV coordinates, one per input vertex, in real-world units.

    Raises ValueError if the mesh has no boundary at all (fully closed) -- that needs an explicit
    seam cut first, which this function deliberately does not attempt on its own (see module doc
    comment)."""
    vertices = np.asarray(vertices, dtype=np.float64)
    faces = np.asarray(faces, dtype=np.int64)

    boundary = igl.boundary_loop(faces)
    if boundary is None or len(boundary) < 2:
        raise ValueError(
            "Mesh has no boundary -- introduce a seam cut before unwrapping a closed surface "
            "(this function only flattens an already-open mesh)."
        )

    # LSCM solves for the flattening only up to an arbitrary rotation/translation/overall scale --
    # a "gauge freedom" of the underlying linear system, not a defect. Pinning exactly 2 boundary
    # vertices to fixed UV positions is the standard way to remove that ambiguity so the solve is
    # well-posed; WHICH 2 points doesn't bias the resulting shape (LSCM's own energy is invariant
    # to the choice), but picking the two farthest apart (by real 3D distance) keeps the anchor
    # numerically well-conditioned rather than picking two points that happen to sit close together.
    i0, i1 = _farthest_boundary_pair(vertices, boundary)
    b = np.array([boundary[i0], boundary[i1]], dtype=np.int64)
    bc = np.array([[0.0, 0.0], [1.0, 0.0]], dtype=np.float64)

    uv, _ = igl.lscm(vertices, faces, b, bc)
    return normalize_uv_scale(vertices, faces, uv)


def _farthest_boundary_pair(vertices: np.ndarray, boundary: np.ndarray) -> tuple[int, int]:
    """Indices (into `boundary`, not into `vertices` directly) of the two boundary-loop vertices
    farthest apart in real 3D space. O(n^2) over the boundary loop's own length -- fine for
    realistic loop sizes; not meant to scale to enormous boundaries."""
    pts = vertices[boundary]
    best_i, best_j, best_d = 0, 1, -1.0
    n = len(boundary)
    for i in range(n):
        for j in range(i + 1, n):
            d = float(np.linalg.norm(pts[i] - pts[j]))
            if d > best_d:
                best_i, best_j, best_d = i, j, d
    return best_i, best_j


def normalize_uv_scale(vertices: np.ndarray, faces: np.ndarray, uv: np.ndarray) -> np.ndarray:
    """LSCM's own gauge freedom (see `unwrap_mesh`'s doc comment) means the RAW output's overall
    scale is arbitrary -- two independently-unwrapped meshes would otherwise land at unrelated,
    accidental scales purely by accident of how each linear system happened to get solved, not
    because of anything meaningful about their actual geometry. Direct ask: multiple independently-
    placed (possibly entirely disconnected) objects should default to the SAME real-world pattern
    scale, without any cross-object synchronization logic at placement time.

    Rescales `uv` so one UV unit corresponds, ON AVERAGE (median ratio across every mesh edge, not
    mean -- robust against one unusually-distorted edge skewing the whole estimate), to one
    real-world unit of surface distance. This does NOT (per Gauss's Theorema Egregium -- no
    flattening of a curved surface preserves both angle and area everywhere) make every local
    region's scale identical to every other region on the SAME object; it fixes the whole-object
    AVERAGE scale, which is the actual requirement -- separate objects defaulting to comparable
    apparent pattern density, not perfect uniformity within one curved surface."""
    vertices = np.asarray(vertices, dtype=np.float64)
    uv = np.asarray(uv, dtype=np.float64)
    edges = np.vstack([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    real_lengths = np.linalg.norm(vertices[edges[:, 0]] - vertices[edges[:, 1]], axis=1)
    uv_lengths = np.linalg.norm(uv[edges[:, 0]] - uv[edges[:, 1]], axis=1)
    valid = uv_lengths > 1e-12
    if not np.any(valid):
        return uv
    scale = float(np.median(real_lengths[valid] / uv_lengths[valid]))
    return uv * scale


def _face_areas_3d(vertices: np.ndarray, faces: np.ndarray) -> np.ndarray:
    a, b, c = vertices[faces[:, 0]], vertices[faces[:, 1]], vertices[faces[:, 2]]
    return 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1)


def _face_areas_2d(uv: np.ndarray, faces: np.ndarray) -> np.ndarray:
    a, b, c = uv[faces[:, 0]], uv[faces[:, 1]], uv[faces[:, 2]]
    return 0.5 * np.abs(np.cross(b - a, c - a))


def correct_uv_area_distortion(
    vertices: np.ndarray, faces: np.ndarray, uv: np.ndarray,
    far_fraction: float = 0.5, anchor_strength: float = 10.0,
    explicit_weights: dict[int, float] | None = None,
) -> np.ndarray:
    """Trades LSCM's pure angle-preservation for real-world-accurate SIZE far from the mesh's own
    boundary (the seam, for a mesh `cut_seam` just opened -- or a mesh's own natural boundary for
    one that already had one), at the cost of dumping whatever distortion that requires onto the
    region right next to the boundary instead. Direct ask, after measuring the underlying problem
    live (a genuinely long, well-separated seam on a sphere still concentrates ~5-6x average area
    inflation within a few edges of the seam, decaying outward, an intrinsic property of flattening
    a closed, positively-curved surface along a slit with a purely angle-preserving map -- not a
    bug, not fixable by seam placement alone): "for the part far away from the seam try to stick to
    the true size and at the seam you can do whatever you need to do."

    Two-step approach, both validated against real measurements before landing here:
    1. DIFFUSE a per-vertex local scale-correction field: strongly ANCHORED to each vertex's own
       measured local scale error far from the boundary (`far_fraction` of the mesh's own max
       boundary-hop-distance and beyond), left completely FREE (pure harmonic diffusion, no
       anchor) right at the boundary -- a weighted graph-Laplacian solve, so the free region's
       values come out as whatever a smooth extrapolation from the anchored region implies, not an
       arbitrary guess.
    2. REBUILD vertex positions via one direct linear least-squares solve matching each face's own
       LSCM-shaped edges (same angles/orientation, not recomputed) scaled by that smoothed field --
       deliberately NOT a full ARAP-style rotate+scale iteration: keeping LSCM's own per-face
       orientation fixed and only correcting isotropic SIZE is simpler, is exactly the requested
       "size" fix (not a reshape), and needs only one sparse solve, not an iterative one.
    Finally, rescales the whole result once more so the FAR region's own mean area ratio lands
    exactly on 1.0 (`normalize_uv_scale`'s median-based global normalization gets measurably pulled
    off of 1.0 by a large near-boundary distorted region, confirmed live: 0.594 before this step on
    a real test case) -- the "far away = true size" half of the ask needs this to actually land on
    the real-world scale, not just be internally uniform.

    `far_fraction` (0-1): how much of the mesh's own boundary-to-farthest-point hop-distance counts
    as "far enough" to be strongly anchored to the true scale; smaller = a larger, more forgiving
    "near the seam" zone that absorbs distortion, at the cost of shrinking the strictly-accurate
    region. `anchor_strength`: how hard the far region's anchor is enforced relative to the
    diffusion's own smoothness term; higher = far region sticks closer to its raw per-vertex target
    (less smoothing across it), lower = more smoothing/blending even in the anchored region.
    Exposed as real tunables (not baked-in constants) since the right trade-off is mesh/seam-
    specific -- there's no single value that's "correct" for every shape.

    `explicit_weights`: direct ask ("color the shape in a gradient telling it how stretchy it
    shall be") -- a sparse `{vertex_index: weight}` override (0..1, same meaning/units as the
    automatic hop-based `weight` this replaces at those specific vertices) painted directly by the
    user, taking priority over the automatic far/near-seam rule there. A painted 1.0 pins that
    vertex firmly to ITS OWN measured true-size target regardless of seam distance (useful for
    "actually, keep this small near-seam detail sharp too"); a painted 0.0 frees it to whatever a
    smooth extrapolation from its neighbors implies (useful for "let this far-from-seam region
    stretch instead, I don't care about it"). Only overrides the ANCHOR STRENGTH at that vertex,
    not what it's anchored TO -- the target itself is always that vertex's own measured local
    scale-correction value, painting only controls how hard it's held to it."""
    vertices = np.asarray(vertices, dtype=np.float64)
    faces = np.asarray(faces, dtype=np.int64)
    uv = np.asarray(uv, dtype=np.float64)
    n = len(vertices)

    boundary = igl.boundary_loop(faces)
    if boundary is None or len(boundary) == 0:
        return uv  # no boundary at all -- nothing to anchor "far away from," leave uv as-is

    adjacency: list[set[int]] = [set() for _ in range(n)]
    for f in faces:
        for i, j in ((f[0], f[1]), (f[1], f[2]), (f[2], f[0])):
            adjacency[int(i)].add(int(j))
            adjacency[int(j)].add(int(i))

    # BFS hop-distance from ANY boundary vertex.
    hop = np.full(n, -1, dtype=np.int64)
    frontier = [int(v) for v in boundary]
    for v in frontier:
        hop[v] = 0
    while frontier:
        nxt = []
        for u in frontier:
            for w in adjacency[u]:
                if hop[w] == -1:
                    hop[w] = hop[u] + 1
                    nxt.append(w)
        frontier = nxt
    max_hop = int(hop.max()) if n > 0 else 0
    far_hop_threshold = max(max_hop * far_fraction, 1.0)
    weight = np.clip(hop / far_hop_threshold, 0.0, 1.0)
    if explicit_weights:
        for idx, w in explicit_weights.items():
            if 0 <= idx < n:
                weight[idx] = np.clip(w, 0.0, 1.0)

    # Per-vertex local scale-correction target: sqrt(real area / uv area) pooled over each vertex's
    # own incident faces (a length-scale factor, since area scales with length-scale squared).
    areas_real = _face_areas_3d(vertices, faces)
    areas_uv = _face_areas_2d(uv, faces)
    vert_real = np.zeros(n)
    vert_uv = np.zeros(n)
    for f_idx, f in enumerate(faces):
        for v in f:
            vert_real[v] += areas_real[f_idx] / 3.0
            vert_uv[v] += areas_uv[f_idx] / 3.0
    target = np.sqrt(np.maximum(vert_real, 1e-12) / np.maximum(vert_uv, 1e-12))
    log_target = np.log(target)

    # Weighted graph-Laplacian diffusion of the (log-)scale field: anchored far away, free at the
    # boundary. Log-space keeps the multiplicative correction well-behaved (always positive after
    # exponentiating back, symmetric between "shrink" and "grow" corrections).
    degree = np.array([len(a) for a in adjacency], dtype=np.float64)
    laplacian = sp.lil_matrix((n, n))
    for u in range(n):
        laplacian[u, u] = degree[u]
        for w in adjacency[u]:
            laplacian[u, w] -= 1
    system = (laplacian.tocsr() + sp.diags(anchor_strength * weight)).tocsc()
    rhs = anchor_strength * weight * log_target
    log_smoothed = spsolve(system, rhs)
    scale_field = np.exp(log_smoothed)
    face_scale = scale_field[faces].mean(axis=1)

    # One direct linear least-squares solve for new UV positions matching each face's own LSCM
    # edge vectors (unchanged orientation/angles), just isotropically rescaled per face -- the
    # normal equations of minimizing sum_faces sum_edges ||(u_i-u_j) - face_scale*(uv_i-uv_j)||^2,
    # which reduces to the same graph-Laplacian sparsity pattern as `laplacian` above with a
    # per-edge-occurrence right-hand side (an edge shared by 2 faces contributes 2 different scaled
    # targets, one per adjacent face -- the least squares naturally reconciles them).
    lap_x = sp.lil_matrix((n, n))
    lap_y = sp.lil_matrix((n, n))
    rhs_x = np.zeros(n)
    rhs_y = np.zeros(n)
    for f_idx, f in enumerate(faces):
        fs = face_scale[f_idx]
        for i, j in ((f[0], f[1]), (f[1], f[2]), (f[2], f[0])):
            i, j = int(i), int(j)
            target_edge = fs * (uv[i] - uv[j])
            lap_x[i, i] += 1; lap_x[i, j] -= 1; rhs_x[i] += target_edge[0]
            lap_x[j, j] += 1; lap_x[j, i] -= 1; rhs_x[j] -= target_edge[0]
            lap_y[i, i] += 1; lap_y[i, j] -= 1; rhs_y[i] += target_edge[1]
            lap_y[j, j] += 1; lap_y[j, i] -= 1; rhs_y[j] -= target_edge[1]

    # Pin one boundary vertex to its own original position -- the system above is invariant to a
    # uniform translation (there's no rotational gauge freedom left, since target edges already
    # carry LSCM's own fixed orientation), so exactly one pinned vertex is enough to make it solvable.
    pin = int(boundary[0])
    lap_x[pin, :] = 0; lap_x[pin, pin] = 1; rhs_x[pin] = uv[pin, 0]
    lap_y[pin, :] = 0; lap_y[pin, pin] = 1; rhs_y[pin] = uv[pin, 1]

    new_u = spsolve(lap_x.tocsc(), rhs_x)
    new_v = spsolve(lap_y.tocsc(), rhs_y)
    corrected = np.stack([new_u, new_v], axis=1)

    # Final recalibration: `normalize_uv_scale`'s own median-based global scale gets measurably
    # pulled off of 1.0 by a large near-boundary distorted region (confirmed live), so re-anchor
    # directly to the FAR region's own mean area ratio -- that's the region we're actually promising
    # "true size" for, so it's the one that should land on exactly 1.0, not the whole mesh's median.
    face_hop = hop[faces].min(axis=1)
    far_mask = face_hop > far_hop_threshold
    if np.any(far_mask):
        areas_corrected = _face_areas_2d(corrected, faces)
        far_ratio_mean = float(np.mean(areas_corrected[far_mask] / areas_real[far_mask]))
        if far_ratio_mean > 1e-12:
            corrected = corrected / np.sqrt(far_ratio_mean)

    return corrected
