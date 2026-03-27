import shapely.geometry as sg
from sectionproperties.pre.geometry import Geometry
from sectionproperties.analysis.section import Section
# pip install sectionproperties
# --- SCHRITT 1: Shapely Geometrie definieren ---
# Eine Schablone (100x100mm) mit einem quadratischen Loch (60x60mm)
exterior = [(0, 0), (100, 0), (100, 100), (0, 100)]
hole = [(20, 20), (20, 80), (80, 80), (80, 20)]
poly = sg.Polygon(exterior, [hole])

# --- SCHRITT 2: Konvertierung für section-properties ---
def shapely_to_section(polygon):
    # Außenkante extrahieren
    ext_coords = list(polygon.exterior.coords)[:-1]
    # Löcher extrahieren
    int_coords = [list(hole.coords)[:-1] for hole in polygon.interiors]
    
    # Geometrie-Objekt erstellen
    geom = Geometry.from_points(
        points=ext_coords,
        facets=[(i, (i + 1) % len(ext_coords)) for i in range(len(ext_coords))],
        holes=int_coords, # Hier werden die Löcher definiert
        control_points=[[50, 50]] # Ein Punkt innerhalb des Materials (nicht im Loch!)
    )
    return geom

geom = shapely_to_section(poly)

# --- SCHRITT 3: Material & Mesh definieren ---
# Hier geben Sie die Dicke und das Mesh-Raster (ms) an
geom.create_mesh(mesh_sizes=[5.0]) # ms = Feinheit des Netzes

# Abschnittsanalyse erstellen
sec = Section(geom)
sec.calculate_geometric_properties()

# --- SCHRITT 4: Lasten aufbringen & Stress berechnen ---
# Beispiel: Eine Kraft von 100N wirkt in Y-Richtung (Biege- oder Zugspannung)
stress_results = sec.calculate_stress(My=100000) # Moment in N*mm

# Visualisierung der Ergebnisse
stress_results.plot_stress_vector(stress_type='mises')
