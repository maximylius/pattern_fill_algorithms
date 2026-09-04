from shapely.geometry import Polygon
from shapely.validation import make_valid

def smooth_geom(polygon, simplify_tolerance=0.5, buffer_distance=1.0):
    """
    Bereinigt eine zittrige/unsaubere Geometrie durch Simplifizierung 
    und morphologisches Closing (Buffer).
    
    Args:
        polygon (Polygon): Das zu bereinigende Shapely-Polygon.
        simplify_tolerance (float): Stärke der Punktreduktion (Douglas-Peucker). 
                                   Höhere Werte = weniger Details, glattere Linien.
        buffer_distance (float): Radius für das Verschmelzen von Zacken.
                                 Erst positiver, dann negativer Buffer.
                                 Hilft, kleine Lücken oder "Fuzz" an Kanten zu glätten.
    
    Returns:
        Polygon: Die bereinigte Geometrie.
    """
    # 1. Sicherstellen, dass die Geometrie valide ist (z.B. keine Selbstüberschneidungen)
    if not polygon.is_valid:
        polygon = make_valid(polygon)

    # 2. Morphologisches Closing: Glättet kleine Ausbuchtungen und schließt Lücken
    # join_style=1 ist 'round' (rundet Ecken ab)
    if buffer_distance > 0:
        # Erst nach außen puffern, dann um den gleichen Betrag nach innen
        cleaned = polygon.buffer(buffer_distance, join_style=1).buffer(-buffer_distance, join_style=1)
    else:
        cleaned = polygon

    # 3. Simplifizierung: Entfernt überflüssige Punkte entlang der Kanten
    if simplify_tolerance > 0:
        cleaned = cleaned.simplify(simplify_tolerance, preserve_topology=True)

    return cleaned

def open_geom(polygon, simplify_tolerance=0.5, buffer_distance=1.0):
    """
    Smooths a jittery/rough geometry via morphological OPENING (erode then dilate) instead of
    smooth_geom's CLOSING (dilate then erode).

    FEATURE ("segment the brush closing function... please use morphological filter instead of
    closing, applied on the segments individually, just to smooth the path -- not to close the
    whole inside of a P or the gap in a U"): closing's dilate-first step is exactly what bridges
    two nearby-but-separate parts of a stroke together (that's its literal purpose -- fill small
    gaps/holes) -- applying it per-segment does NOT prevent this, since each segment still gets
    buffered outward in every direction and can reach toward a spatially-close, non-adjacent
    segment regardless of segmentation. Opening's erode-first step can only ever SHRINK a shape
    before growing it back, so it can smooth away small outward jaggedness/noise along a
    segment's own boundary but can never connect it to anything it wasn't already touching --
    used for the per-segment smoothing pass in api.py's line_post_process instead of smooth_geom.
    A stroke segment narrower than 2x buffer_distance can be eroded away entirely by this (the
    same way a real morphological opening would erase a thin feature) -- an accepted tradeoff for
    "never bridges", not a bug.

    Args:
        polygon (Polygon): The geometry to smooth.
        simplify_tolerance (float): Douglas-Peucker point-reduction strength.
        buffer_distance (float): Erode-then-dilate radius.

    Returns:
        Polygon: The smoothed geometry (never larger than the input, unlike smooth_geom).
    """
    if not polygon.is_valid:
        polygon = make_valid(polygon)

    if buffer_distance > 0:
        cleaned = polygon.buffer(-buffer_distance, join_style=1).buffer(buffer_distance, join_style=1)
        # SAFETY: a segment narrower than 2x buffer_distance erodes away to nothing -- fall back
        # to the original (pre-opening) polygon rather than silently dropping that segment from
        # the final stroke entirely.
        if cleaned.is_empty:
            cleaned = polygon
    else:
        cleaned = polygon

    if simplify_tolerance > 0:
        cleaned = cleaned.simplify(simplify_tolerance, preserve_topology=True)

    return cleaned

# Beispiel-Anwendung:
# coords = [(0,0), (1, 0.1), (2, -0.05), (2.1, 2), (1, 1.9), (0, 2.05)]
# poly = Polygon(coords)
# clean_poly = smooth_geom(poly, simplify_tolerance=0.2, buffer_distance=0.5)
