from shapely.geometry import Polygon, MultiPolygon, Point
from shapely.affinity import translate, rotate
from matplotlib.pyplot import subplots
from geopandas import GeoSeries
from ..api.py_patterns.models.randomizer import Randomizer

def create_stacked_circles(
        circles:list,
        margin_left:float=1.1,
        margin_top:float=1.1,
        nrows:int=5,
        ncols:int=5,
        angle:float=0,
        plot:bool=True,
)->MultiPolygon:
    """
    Tile a grid of circles (or other shapes) with configurable spacing and rotation.

    Parameters
    ----------
    circles : list
        Sequence of Shapely geometries (typically circles) to tile. The list is
        cycled across rows and columns using a rotating offset so adjacent rows
        start with the next shape in the list.
    margin_left : float
        Horizontal step size between columns (distance between circle centres).
    margin_top : float
        Vertical step size between rows (distance between circle centres).
    nrows : int
        Number of rows in the grid.
    ncols : int
        Number of columns in the grid.
    angle : float
        Rotation angle in degrees applied to the whole tiled result (currently
        accepted but not yet applied in the body).
    plot : bool
        If True, render the tiled shapes with matplotlib using a viridis colour
        map at 50 % opacity.

    Returns
    -------
    MultiPolygon
        A collection of all tiled shapes (currently the function returns None —
        placeholder for a proper return value).
    """
    if type(circles)==Randomizer:
        circles = circles.run()
    if type(margin_left)==Randomizer:
        margin_left = margin_left.run()
    if type(margin_top)==Randomizer:
        margin_top = margin_top.run()
    if type(nrows)==Randomizer:
        nrows = nrows.run()
    if type(ncols)==Randomizer:
        ncols = ncols.run()
    if type(angle)==Randomizer:
        angle = angle.run()

    stacked_circle = []
    circle_row_id = 0
    for i in range(nrows):
        circle_row_id = (circle_row_id)%len(circles)
        circle_col_id = circle_row_id
        for j in range(ncols):
            stacked_circle.append(translate(circles[circle_col_id],xoff=i-1+margin_left,zoff=j-1+margin_top))
            circle_col_id += 1
    if plot:
        GeoSeries(stacked_circle).plot(cmap='virids',alpha=0.5)
    return
    