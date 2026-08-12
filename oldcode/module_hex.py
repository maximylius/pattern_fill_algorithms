from shapely.geometry import Polygon, MultiPolygon, Point, LineString
from shapely.affinity import translate, rotate
from matplotlib.pyplot import subplots
from geopandas import GeoSeries
from ..api.py_patterns.models.randomizer import Randomizer
from ..api.py_patterns.progress_easing import linear_transformer
# from .hex_grid import gen_hex
from numpy import empty, array, clip
from ..api.py_patterns.geom_helpers.curve_modifications import make_wiggly, tame_curve

def gen_hex(
        c_x:float=0,
        c_y:float=0,
        w:float=1,
        h:float=1,
        progress:float=1,
        angle:float=0,
        return_polygon=True,
        wiggle_args:list=[]
        ):

    verts = [
        (c_x-progress*.25*w, c_y-progress*0.5*h),
        (c_x+progress*.25*w, c_y-progress*0.5*h),
        (c_x+progress*.50*w, c_y+progress*0.0*h),
        (c_x+progress*.25*w, c_y+progress*0.5*h),
        (c_x-progress*.25*w, c_y+progress*0.5*h),
        (c_x-progress*.50*w, c_y+progress*0.0*h),
    ]

    if len(wiggle_args) > 0:
        edge_coords = [
            make_wiggly([verts[i], verts[(i + 1) % 6]], *wiggle_args)
            for i in range(6)
        ]

        # Iteratively tame non-adjacent crossing edges
        for _ in range(20):
            edges_ls = [LineString(ec) for ec in edge_coords]
            touching = set()
            for i in range(6):
                for j in range(i + 2, 6):
                    if i == 0 and j == 5:   # adjacent in the ring
                        continue
                    if edges_ls[i].intersects(edges_ls[j]):
                        touching.add(i)
                        touching.add(j)
            if not touching:
                break
            for idx in touching:
                edge_coords[idx] = tame_curve(edge_coords[idx])

        all_pts = list(edge_coords[0])
        for ec in edge_coords[1:]:
            all_pts.extend(ec[1:])
        poly = Polygon(all_pts)
    else:
        poly = Polygon(verts)

    if angle != 0:
        poly = rotate(poly, angle, origin=(c_x, c_y))
    if return_polygon:
        return poly
    else:
        return array(poly.exterior.coords[:])



def create_smart_hex(
        progress=[0.5, Randomizer()][0],
        lowerbound=[0.1, Randomizer()][0],
        upperbound=[0.9, Randomizer()][0],
        progress_easing=linear_transformer,
        angle:float=[0, Randomizer()][0],
        scale:float=[6.0, Randomizer()][0],
        wh_ratio:float=2/(3**.5),
        centroid:tuple=[(0,0), Randomizer()][0],
        wiggle_args:list=[],
        return_realization:bool=True,
        return_possible_bounds:bool=False,
        plot:bool=True
        ) -> MultiPolygon:
    def _r(val):
        if isinstance(val, Randomizer):
            v = val.run(); return v.item() if hasattr(v, 'item') else v
        return val
    progress   = _r(progress)
    lowerbound = _r(lowerbound)
    upperbound = _r(upperbound)
    angle      = _r(angle)
    scale      = _r(scale)
    centroid   = _r(centroid)
    
    c_x,c_y = centroid
    w = scale*2
    h = w/wh_ratio
    transformed_progress = progress_easing(progress,lowerbound,upperbound)
    
    hex = gen_hex(c_x, c_y, w, h, transformed_progress, wiggle_args=wiggle_args)

    if angle:
        hex = rotate(hex, angle)

    if plot:
        GeoSeries([
            gen_hex(c_x, c_y, w, h, progress_easing(1., lowerbound, upperbound)),
            hex,
            gen_hex(c_x, c_y, w, h, progress_easing(0., lowerbound, upperbound)),
        ]).plot(cmap='viridis')
    if return_possible_bounds:
        return hex, gen_hex(c_x, c_y, w, h, progress_easing(0., lowerbound, upperbound)), gen_hex(c_x, c_y, w, h, progress_easing(1., lowerbound, upperbound))
    return hex


class TBD:
    """Slot not yet assigned — must be injected before or at .run()."""
    pass

class SmartShape:
    def __init__(self, func, **params):
        self.func = func
        self.params = params          # raw param dict

    @property
    def fixed(self) -> dict:
        return {k: v for k, v in self.params.items()
                if not callable(v) and not isinstance(v, TBD)}

    @property
    def deferred(self) -> dict:       # Randomizer, lambda, another SmartShape
        return {k: v for k, v in self.params.items() if callable(v)}

    @property
    def pending(self) -> list:        # TBD slots
        return [k for k, v in self.params.items() if isinstance(v, TBD)]

    @property
    def is_ready(self) -> bool:
        return len(self.pending) == 0

    def bind(self, **kwargs) -> "SmartShape":
        """Return a new instance with some params overridden/resolved."""
        return SmartShape(self.func, **{**self.params, **kwargs})

    def run(self, **overrides):
        params = {**self.params, **overrides}
        if any(isinstance(v, TBD) for v in params.values()):
            missing = [k for k, v in params.items() if isinstance(v, TBD)]
            raise ValueError(f"Unresolved params: {missing}")
        resolved = {}
        for k, v in params.items():
            if isinstance(v, Randomizer):   resolved[k] = v.run()
            elif isinstance(v, SmartShape): resolved[k] = v.run()  # chaining
            elif callable(v):               resolved[k] = v()
            else:                           resolved[k] = v
        return self.func(**resolved)

    def __repr__(self):
        return (f"SmartShape({self.func.__name__})\n"
                f"  fixed:    {list(self.fixed)}\n"
                f"  deferred: {list(self.deferred)}\n"
                f"  pending:  {self.pending}")
