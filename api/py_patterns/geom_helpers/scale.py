from shapely.affinity import rotate, scale

def scale_rotated(
        geom, 
        width: float = 1.0, 
        height: float = 1.0, 
        angle: float = 0.0, 
        origin: str or tuple = 'center'):
    """
    Scales a geometry along a specific angle and its perpendicular axis.
    
    :param geom: The shapely geometry to transform.
    :param width: Scale factor along the chosen angle.
    :param height: Scale factor perpendicular to the chosen angle.
    :param angle: The angle in degrees (0 = horizontal X-axis).
    :param origin: 'center', 'centroid', or a coordinate tuple (x, y).
    """
    return rotate(
        scale(
            rotate(geom, -angle, origin=origin), 
            xfact=width, yfact=height, origin=origin
            ), angle, origin=origin
        )
