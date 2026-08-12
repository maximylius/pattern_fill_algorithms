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

# Beispiel-Anwendung:
# coords = [(0,0), (1, 0.1), (2, -0.05), (2.1, 2), (1, 1.9), (0, 2.05)]
# poly = Polygon(coords)
# clean_poly = smooth_geom(poly, simplify_tolerance=0.2, buffer_distance=0.5)
