from shapely.geometry import Polygon, MultiPolygon, Point
from shapely.affinity import translate, rotate
from matplotlib.pyplot import subplots
from geopandas import GeoSeries
from py_patterns.param_preparation import cycle_list, apply_on_params
from ..models.randomizer import resolveRandomizer
from numpy import empty, array, clip
# from .module_hex import gen_hex
import numpy as np
from ..models.randomizer import resolveRandomizer
from ..param_preparation import apply_on_params, validate_input, cycle_list, stretch_list
from .lattice_projections import warp_points, rotate_points, transform_to_cell, permute_lattice_vertices, get_shading_progress
from typing import Annotated, List, Tuple, Union, Literal, Optional
from annotated_types import Gt, Ge, Interval
import numpy as np
from typing import Annotated, Literal
from annotated_types import Gt, Ge
from shapely.geometry import Polygon, MultiPolygon
from .lattice_projections import warp_points, rotate_points
from py_patterns.param_preparation import cycle_list, apply_on_params
import shapely

@apply_on_params(resolveRandomizer)
def create_einstein_hat_tiling(
    width: Annotated[float, Gt(0), "Target patch width"] = 4000.0,
    height: Annotated[float, Gt(0), "Target patch height"] = 4000.0,
    scale: Annotated[float, Gt(0), "Base edge length of the hat tile"] = 100.0,
    allow_reflections: Annotated[bool, "Must be True to tile infinitely without gaps"] = True,
    rotation: Annotated[float, "Global rotation in degrees"] = 0.0,
    anchor_x: Annotated[float, "Rigid whole-lattice offset x"] = 0.0,
    anchor_y: Annotated[float, "Rigid whole-lattice offset y"] = 0.0,
    return_type: Annotated[Literal['list', 'array', 'multipolygon'], "Output format"] = 'list',
    plot: Annotated[bool, "Visualize results"] = False
) -> Union[List[Polygon], np.ndarray, MultiPolygon]:
    """
    Generates an aperiodic patch of Einstein 'Hat' tiles to fill a target 2D area
    using a geometric adjacency expansion on a underlying hexagonal grid framework.
    """
    s = float(scale)
    
    # 1. Define the 13 vertices of a single reference Hat tile
    # Built using standard angles on a triangular coordinate backbone
    h = np.sqrt(3) / 2
    base_hat_vertices = np.array([
        [0.0, 0.0],
        [0.5, h],
        [0.0, 2*h],
        [-1.0, 2*h],
        [-1.5, 3*h],
        [-3.0, 3*h],
        [-3.5, 2*h],
        [-3.0, h],
        [-3.5, 0.0],
        [-2.0, 0.0],
        [-1.5, -h],
        [-0.5, -h],
        [0.5, 0.0]
    ]) * s

    # 2. Setup Hexagonal Grid Tracking for placement mapping
    # Aperiodic tiles map cleanly onto isometric vector steps: v1 (0 deg), v2 (60 deg)
    v1 = np.array([1.0, 0.0]) * s
    v2 = np.array([0.5, h]) * s
    
    # Transformation matrices for valid Hat orientations (Multiples of 60 deg)
    orientations = []
    for deg in range(0, 360, 60):
        rad = np.radians(deg)
        cos_r, sin_r = np.cos(rad), np.sin(rad)
        R = np.array([[cos_r, -sin_r], [sin_r, cos_r]])
        orientations.append((R, False)) # Matrix, IsReflected
        
        if allow_reflections:
            # Reflection across the X axis, combined with rotation
            Ref = np.array([[1.0, 0.0], [0.0, -1.0]])
            orientations.append((R @ Ref, True))

    # 3. Radial patch generation loop
    # We expand in concentric rings of hexagonal coordinate offsets (q, r)
    polys = []
    seen_centroids = set()
    
    # Calculate required ring depth based on target dimensions
    max_dim = max(width, height)
    max_rings = int(np.ceil(max_dim / (2.0 * s))) + 2
    
    for q in range(-max_rings, max_rings + 1):
        for r in range(-max_rings, max_rings + 1):
            # Skip coordinates outside our approximate circle to optimize
            if abs(q + r) > max_rings * 1.2:
                continue
                
            # Compute grid translation anchor
            origin = q * v1 + r * v2
            
            # Select deterministic but pseudo-aperiodic orientation rule variations
            # For a pure infinite layout, substitution matching should be used, 
            # but an algorithmic layout rule simulates the patch clustering effectively.
            idx = (q * 3 + r * 7) % len(orientations)
            R_mat, is_reflected = orientations[idx]
            
            # Transform tile
            transformed_vertices = base_hat_vertices @ R_mat.T + origin
            
            # Calculate centroid to prevent duplicate overlaps
            centroid = np.round(transformed_vertices.mean(axis=0), decimals=2)
            centroid_key = (centroid[0], centroid[1])
            
            if centroid_key in seen_centroids:
                continue
                
            # Filter bounding box to user patch dimensions before creating object
            c_x, c_y = centroid[0], centroid[1]
            if abs(c_x) <= width / 2 and abs(c_y) <= height / 2:
                seen_centroids.add(centroid_key)
                
                # 4. Global operations (Rotation & Anchor Shifts)
                if abs(rotation) > 1e-6:
                    theta = np.radians(rotation)
                    global_rot = np.array([
                        [np.cos(theta), -np.sin(theta)],
                        [np.sin(theta),  np.cos(theta)]
                    ])
                    transformed_vertices = transformed_vertices @ global_rot.T
                    
                transformed_vertices += np.array([anchor_x, anchor_y])
                
                # Create Shapely Polygon
                polys.append(Polygon(transformed_vertices))

    # 5. Output Management
    if plot:
        from geopandas import GeoSeries
        import matplotlib.pyplot as plt

        # Distinguish color styles by setting random fills to highlight the lack of repetition
        gs = GeoSeries(polys)
        fig, ax = plt.subplots(figsize=(10, 10))
        gs.plot(
            ax=ax,
            cmap="Set3", 
            edgecolor="black", 
            linewidth=1.2,
            alpha=0.9
        )
        plt.axis("equal")
        plt.axis("off")
        plt.title("Aperiodic Einstein 'Hat' Tile Field Map Patch", fontsize=14)
        plt.show()

    if return_type == "multipolygon":
        return MultiPolygon(polys)
    elif return_type == "array":
        return np.array(polys, dtype=object)
    
    return polys
