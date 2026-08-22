from py_patterns.param_preparation import cycle_list, apply_on_params
from ..models.randomizer import resolveRandomizer
# from .module_hex import gen_hex
import numpy as np
from ..models.randomizer import resolveRandomizer
from ..param_preparation import apply_on_params, validate_input, cycle_list, stretch_list
from .lattice_projections import warp_points, rotate_points, transform_to_cell, permute_lattice_vertices, get_shading_progress, apply_lattice_transforms
from typing import Annotated, List, Tuple, Union, Literal, Optional
from annotated_types import Gt, Ge, Interval
from shapely.geometry import Polygon, MultiPolygon
import shapely

@apply_on_params(resolveRandomizer)
def create_cairo_lattice(
    ncols: Annotated[int, Ge(1), "Number of columns"] = 20,
    nrows: Annotated[int, Ge(1), "Number of rows"] = 20,
    scale: Annotated[float, Gt(0), "Base scale of the Cairo pentagons"] = 250.0,
    aspect_ratio: Annotated[float, Gt(0), "Global aspect ratio"] = 1.0,
    angles: Annotated[List[float], "Shear angles per row in degrees"] = [0.0],
    curvature: Annotated[float, "Global projection curvature"] = 0.0,
    auto_curvature: Annotated[bool, "Calculate curvature from width"] = False,
    progress: Annotated[List[float], Interval(ge=0, le=1), "Per-cell fill/reveal progress, cycled across cells"] = [1.0],
    apex: Annotated[float, Ge(0), "Pentagon apex deformation; 0.25 = neutral"] = 0.25,
    rotation: Annotated[float, "Rigid rotation of the whole lattice in degrees, around the center of its center cell"] = 0.0,
    cell_rotations: Annotated[List[float], "Per-cell rotation in degrees, around each cell's own center, cycled across cells like progress"] = [0.0],
    vertex_permute_iters: Annotated[int, Ge(0), "Iterations of random vertex displacement to shared lattice vertices"] = 0,
    vertex_weight_range: Annotated[Tuple[float, float], "Shared vertex jitter range"] = (0.25, 0.75),
    n_edge_pts: Annotated[int, Ge(0), "NOT IMPLEMENTED: points between vertices"] = 0,
    anchor_x: Annotated[float, "Rigid whole-lattice offset x"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-lattice offset y"] = 0.,
    scale_x: Annotated[float, "Post-hoc horizontal scale of the whole lattice (Transform group, applied after generation)"] = 1.0,
    scale_y: Annotated[float, "Post-hoc vertical scale of the whole lattice (Transform group, applied after generation)"] = 1.0,
    skew_x: Annotated[float, "Post-hoc skew angle along x (Transform group, applied after generation)"] = 0.0,
    skew_y: Annotated[float, "Post-hoc skew angle along y (Transform group, applied after generation)"] = 0.0,
    buffer: Annotated[float, "Per-cell outline buffer distance, positive grows/negative shrinks (Transform group)"] = 0.0,
    scale_origin: Annotated[Union[str, Tuple[float, float]], "Pivot for scale_x/scale_y ('center', 'centroid', or (x,y))"] = 'center',
    skew_origin: Annotated[Union[str, Tuple[float, float]], "Pivot for skew_x/skew_y ('center', 'centroid', or (x,y))"] = 'center',
    seed: Annotated[Optional[int], "Set the random seed"] = None,
    return_type: Annotated[Literal['list', 'array', 'multipolygon'], "Output format"] = 'list',
    plot: Annotated[bool, "Visualize results"] = False
) -> Union[List[List[List[Polygon]]], np.ndarray, MultiPolygon]:
    """Generates a Cairo pentagonal lattice with jitter, deformation,
    shear, rotation, curvature and per-cell scaling."""

    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))

    if progress is None:
        progress = [1.0]

    s = float(scale)
    aspect = float(aspect_ratio)

    # 1. Cairo pentagon
    base = s * np.array([
        [-2., 0.],
        [ 2., 0.],
        [ 3., 3.],
        [ 0., 4.],
        [-3., 3.]
    ])
    base[:, 0] *= aspect

    # 2. Cairo placement
    R = np.array([
        [[1., 0.], [0., 1.]],
        [[0., -1.], [1., 0.]],
        [[-1., 0.], [0., -1.]],
        [[0., 1.], [-1., 0.]]
    ])

    templates = np.einsum("kij,pj->kpi", R, base)

    rows, cols = np.indices((nrows, ncols))

    x = cols * (12. * s * aspect)
    y = rows * (6. * s)

    # Alternate rows are shifted by half a module.
    x += (rows & 1) * (6. * s * aspect)

    origins = np.stack([x, y], axis=-1)

    offsets = s * np.array([
        [ 0., 0.],
        [ 6., 0.],
        [ 0., 0.],
        [-6., 0.]
    ])
    offsets[:, 0] *= aspect

    centers = origins[..., None, :] + offsets
    edge_pts = templates[None, None, :, :, :] + centers[..., None, :]

    # 3. Shared vertex jitter
    if vertex_permute_iters > 0:
        for _ in range(vertex_permute_iters):
            flat = edge_pts.reshape(-1, 2)

            _, inverse = np.unique(
                np.round(flat, decimals=6),
                axis=0,
                return_inverse=True
            )

            n_unique = inverse.max() + 1

            jitter = (
                np.random.uniform(
                    *vertex_weight_range,
                    size=(n_unique, 2)
                ) - 0.5
            ) * (s * 0.2)

            edge_pts += jitter[inverse].reshape(edge_pts.shape)

    # 4. Apex deformation
    if abs(float(apex) - 0.25) > 1e-9:
        factor = 1.0 + float(apex) - 0.25
        c = edge_pts.mean(axis=3, keepdims=True)

        edge_pts[..., 3:4, :] = (
            c + (edge_pts[..., 3:4, :] - c) * factor
        )

    # 5. Progress scaling
    prog = np.resize(
        np.asarray(progress, dtype=float),
        nrows * ncols * 4
    ).reshape(nrows, ncols, 4)

    centers_exp = centers[..., None, :]

    edge_pts = (
        centers_exp
        + (edge_pts - centers_exp)
        * prog[..., None, None]
    )

    # 6. Row shear
    row_angles = np.radians(
        np.resize(np.asarray(angles, dtype=float), nrows)
    )

    if np.any(np.abs(row_angles) > 1e-12):
        y_ref = edge_pts[..., 1].mean(
            axis=(1, 2, 3),
            keepdims=True
        )

        edge_pts[..., 0] += (
            np.tan(row_angles)[:, None, None, None]
            * (edge_pts[..., 1] - y_ref)
        )

    # 6b. Per-cell rotation around each cell's own center (restores the old "spin in place"
    # behavior as an explicit, opt-in feature) -- all 4 pentagons of a cell share that cell's
    # own centers_exp pivot, vectorized via complex-number rotation.
    cell_rotations_arr = cycle_list(cell_rotations, nrows * ncols, np.array).reshape(nrows, ncols)
    if np.any(cell_rotations_arr != 0):
        theta_cell = np.radians(cell_rotations_arr)[..., None, None]
        rel = edge_pts - centers_exp
        rel_c = (rel[..., 0] + 1j * rel[..., 1]) * np.exp(1j * theta_cell)
        edge_pts = centers_exp + np.stack([rel_c.real, rel_c.imag], axis=-1)

    # 7. Rotation -- pivots around the center of the lattice's own CENTER CELL (not the overall
    # bbox; ROADMAP: rotation must spin the whole lattice as one rigid body while keeping that
    # one cell in place -- the old per-cell-spin behavior is still available, explicitly, as
    # `cell_rotations` above).
    if abs(rotation) > 1e-6:
        theta = np.radians(rotation)

        rot = np.array([
            [np.cos(theta), -np.sin(theta)],
            [np.sin(theta),  np.cos(theta)]
        ])

        lattice_pivot = centers[nrows // 2, ncols // 2].mean(axis=0)
        edge_pts = (
            edge_pts - lattice_pivot
        ) @ rot.T + lattice_pivot

    # 8. Curvature warp
    if auto_curvature:
        curvature = (
            2. * np.pi
        ) / max(
            ncols * 12. * s * aspect,
            1e-9
        )

    if curvature != 0:
        # warp_points bends a flat strip into a circular arc; a from-scratch polar formula
        # (theta = atan2(y,x) + curvature*r) spirals instead of closing into a circle -- see
        # quad_lattice.py's comment for the full diagnosis.
        orig_shape = edge_pts.shape
        edge_pts = warp_points(edge_pts.reshape(-1, 2), curvature).reshape(orig_shape)

    if anchor_x != 0. or anchor_y != 0.:
        edge_pts += np.array([
            anchor_x,
            anchor_y
        ])

    # 9. Bulk Shapely creation
    flat_coords = edge_pts.reshape(-1, 5, 2)
    polys = shapely.polygons(flat_coords).tolist()
    polys = apply_lattice_transforms(polys, scale_x, scale_y, skew_x, skew_y, buffer, scale_origin, skew_origin)

    # 10. Plot
    if plot:
        from geopandas import GeoSeries
        import matplotlib.pyplot as plt

        GeoSeries(polys).plot(
            figsize=(12, 12),
            cmap="viridis",
            edgecolor="black",
            alpha=0.6
        )

        plt.axis("equal")
        plt.show()

    # 11. Output
    if return_type == "list":
        arr = np.array(
            polys,
            dtype=object
        ).reshape(nrows, ncols, 4)

        return [
            [
                list(arr[r, c])
                for c in range(ncols)
            ]
            for r in range(nrows)
        ]

    if return_type == "array":
        return np.array(
            polys,
            dtype=object
        ).reshape(nrows, ncols, 4)

    return MultiPolygon(polys)

def transform_to_pentagon_cell(points_uv, target_params):
    """
    Precise radial coordinate lookup mapping UV grids (0.0 to 1.0) into a deformed pentagon cell shape.
    UV anchor vector (0.5, 0.5) maps directly to geometric dead-center coordinates.
    
    target_params sequence: [x1,y1, ..., x5,y5, curvature] (11 flattened data entries)
    """
    # 1. Coordinate Tracking Segmentation (5 Polygon Vertices + Global Curvature Tracking)
    f = target_params[:10].reshape(5, 2)
    curv = target_params[10]
    
    # 2. Derive Flat Structural Cell Midpoint Centroid Vector
    center = np.mean(f, axis=0)
    transformed_points = []
    
    for u, v in points_uv:
        # Re-center tracking values relative to bounding anchor limits [-0.5, 0.5]
        du, dv = u - 0.5, v - 0.5
        
        # Calculate angle to locate matching destination segment tracking quadrant (1 out of 5)
        # Boundaries tracking values run strictly from 0 to 2*pi
        angle = (np.arctan2(dv, du) + 2 * np.pi) % (2 * np.pi)
        
        # Every target pentagonal pie slice step spans exactly 72 degrees (2*pi / 5)
        segment_idx = int(angle // (2 * np.pi / 5))
        
        # Identify the two perimeter bounding corners supporting the active wedge cell
        p1 = f[segment_idx]
        p2 = f[(segment_idx + 1) % 5]
        
        # 3. Bilinear Radial Interpolation Mapping Track
        # Normalized bounding tracking width radius (0 = centroid, 1 = perimeter border)
        dist = np.sqrt(du**2 + dv**2) * 2 
        
        # Calculate displacement factor metrics mapping boundaries within the localized slice steps (0.0 to 1.0)
        seg_alpha = (angle % (2 * np.pi / 5)) / (2 * np.pi / 5)
        
        # Project spatial points into flattened grid coordinate spaces
        p_flat = (1 - dist) * center + dist * ((1 - seg_alpha) * p1 + seg_alpha * p2)
        
        # 4. Global Warping Projections (Circular ring-bending track calculations)
        if 'warp_point' in globals() or 'warp_point' in dir():
            wx, wy = warp_point(p_flat[0], p_flat[1], curv)
        else:
            # Fallback inline processing array format mapping setup if warp_point method maps externally
            arr_pts = warp_points(p_flat.reshape(1, 2), curv)[0]
            wx, wy = arr_pts[0], arr_pts[1]
            
        transformed_points.append([wx, wy])
        
    return np.array(transformed_points)


def create_pentagon_uv(n=10):
    """Generates precise UV coordinates outlining a sharp regular pentagonal cell frame."""
    # Build 5 coordinate corners equally mapped across radial spaces [0, 2*pi]
    angles = np.linspace(0, 2 * np.pi, 6)[:-1]
    ecken_u = 0.5 + 0.5 * np.cos(angles)
    ecken_v = 0.5 + 0.5 * np.sin(angles)
    
    u_list, v_list = [], []
    for i in range(5):
        # Linearly interpolate mid-segment vertex tracks along each of the 5 pentagonal framing edges
        u_seg = np.linspace(ecken_u[i], ecken_u[(i + 1) % 5], n + 2)[:-1]
        v_seg = np.linspace(ecken_v[i], ecken_v[(i + 1) % 5], n + 2)[:-1]
        u_list.extend(u_seg)
        v_list.extend(v_seg)
        
    return np.column_stack((u_list, v_list))


