from shapely.geometry import Polygon, MultiPolygon
from shapely.ops import unary_union

def enforce_laser_constraints(
    geometry, 
    min_width=None,       # Mindeststegbreite (Materialstärke im 2D-Schnitt)
    min_clearance=None,   # Mindestabstand (Lücke zwischen Schnitten)
    priority_width=True,  # True: Dicke zuerst (Stabilität), False: Lücke zuerst (Freiraum)
    join_style=2          # 1: Round, 2: Mitre (Eckig), 3: Bevel (Abgeflacht)
):
    """
    Sichert geometrische Mindestmaße für Laserschnitt-Pfade.
    """
    # 1. Eingabe-Format normalisieren
    is_list = isinstance(geometry, list)
    # Unary Union ist nötig, um Abstände ZWISCHEN separaten Objekten als Lücken zu erkennen
    merged = unary_union(geometry) if is_list else geometry
    
    if merged.is_empty:
        return geometry

    # Definition der morphologischen Operationen
    def apply_width(geom):
        # "Closing": Erweitern dann Schrumpfen schließt zu dünne Stellen
        if min_width is not None and min_width > 0:
            d = min_width / 2.0
            return geom.buffer(d, join_style=join_style).buffer(-d, join_style=join_style)
        return geom

    def apply_clearance(geom):
        # "Opening": Schrumpfen dann Erweitern entfernt zu enge Lücken
        if min_clearance is not None and min_clearance > 0:
            d = min_clearance / 2.0
            return geom.buffer(-d, join_style=join_style).buffer(d, join_style=join_style)
        return geom

    # 2. Anwendung in der gewählten Reihenfolge
    if priority_width:
        merged = apply_width(merged)
        merged = apply_clearance(merged)
    else:
        merged = apply_clearance(merged)
        merged = apply_width(merged)

    # 3. Rückgabe im ursprünglichen Format
    if is_list:
        if isinstance(merged, MultiPolygon):
            return list(merged.geoms)
        return [merged] if not merged.is_empty else []
            
    return merged
