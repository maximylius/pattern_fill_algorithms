from numpy.random import randint, random, uniform
from numpy import sin, cos, ogrid
from shapely.geometry import Polygon, MultiPolygon
import numpy as np

import numpy as np

def dist_to_lines(px, py, p1, p2, segment=True):
    """
    px, py: 2D-Grids
    p1, p2: Arrays (n_lines, 2)
    segment: Wenn True -> Distanz zum Segment (begrenzt). 
             Wenn False -> Distanz zur unendlichen Geraden.
    """
    dx = p2[:, 0] - p1[:, 0]
    dy = p2[:, 1] - p1[:, 1]
    mag_sq = dx**2 + dy**2
    
    # Vorbereitung für Broadcasting
    dx = dx[:, np.newaxis, np.newaxis]
    dy = dy[:, np.newaxis, np.newaxis]
    p1x = p1[:, 0, np.newaxis, np.newaxis]
    p1y = p1[:, 1, np.newaxis, np.newaxis]
    mag_sq = mag_sq[:, np.newaxis, np.newaxis]

    # Projektion t berechnen
    t = ((px - p1x) * dx + (py - p1y) * dy) / mag_sq
    
    # DER ENTSCHEIDENDE UNTERSCHIED:
    if segment:
        t = np.clip(t, 0, 1) # Begrenzt auf den Bereich zwischen p1 und p2
    # Falls segment=False, lassen wir t einfach unbegrenzt (-inf bis +inf)

    closest_x = p1x + t * dx
    closest_y = p1y + t * dy
    
    dist_sq = (px - closest_x)**2 + (py - closest_y)**2
    return np.sqrt(dist_sq)


def create_distance_fields(
        width:int=100, 
        height:int=100, 
        pixel_size:float=1.0, 
        points = [[],uniform(0, 100, size=(5, 2))][1],
        lines = [[],[([10, 10], [50, 20]), ([20, 80], [60, 90]), ([10, 40], [80, 5])]][0],
        line_segment_dist:bool=False,
        default_value=[1., 0., [255,255,255], [1.,1.,1.]][0],
        lowerbound=[0.,[0,0,0]][0],
        upperbound=[1,[255,255,255]][0],
        dist_metric=[np.min, np.max, np.mean][0],
        dist_decay=lambda d: 0.1*d**1,
        plot:bool=True
        ) -> MultiPolygon:
    """
    Creates a grid of pixel fields with specified width, height, pixel size, and gap between pixels.
    """
    # 3. Gitter erstellen (wie bisher)
    y_grid, x_grid = np.ogrid[:height, :width]

    # 4. Distanzen zu ALLEN Punkten gleichzeitig berechnen
    # Wir nutzen Broadcasting: (Punkte, 1, 1) - (1, Height, Width)
    # Das ergibt ein 3D-Array: (Punkt-Index, Y-Koordinate, X-Koordinate)
    if len(points) > 0:
        pt_dists = np.sqrt(
            (x_grid - points[:, 0, np.newaxis, np.newaxis])**2 + 
            (y_grid - points[:, 1, np.newaxis, np.newaxis])**2
        )
    if len(lines) > 0:
        # Beispiel-Linien: [[x1, y1], [x2, y2]]
        p1, p2 = [], []
        for pt_start, pt_end in lines:
            p1.append(pt_start), p2.append(pt_end)
        p1 = np.array(p1)
        p2 = np.array(p2)

        # 2. Distanzen zu allen Linien berechnen (Ergebnis ist 3D: n_lines, 100, 100)
        line_dists = dist_to_lines(x_grid, y_grid, p1, p2, segment=line_segment_dist)
    if isinstance(default_value,(int,float,np.number)):
        default_data = np.zeros((height, width)) + default_value
    else: 
        default_data = np.zeros((height, width, len(default_value)))
        lowerbound = np.array(lowerbound)
        upperbound = np.array(upperbound)
        default_value = np.array(default_value)
        default_data[:] = default_value
    if len(points)==0 and len(lines)==0:
        pixel_data = np.clip(default_data, lowerbound, upperbound).astype('float32')
    else:
        if len(lines)==0:
            all_distances = pt_dists
        elif len(points)==0:
            all_distances = line_dists
        else:
            all_distances = np.concatenate([pt_dists, line_dists], axis=0)
        # 5. Kürzeste Distanz pro Pixel finden (Minimum entlang der Punkt-Achse)
        distance_value = dist_metric(all_distances, axis=0)

        # 6. Deine Funktion anwenden
        print("shape distance_value:", distance_value.shape)
        print("shape default_data", default_data.shape)
        print("shape lowerbound", lowerbound.shape)
        print("shape default_value", default_value.shape)
        pixel_data = np.clip(default_data-dist_decay(distance_value), lowerbound, upperbound).astype('float32')
    
    if plot:
        import matplotlib.pyplot as plt
        if len(pixel_data.shape)==2:
            plt.imshow(pixel_data, cmap='viridis')
            plt.colorbar()                    
            plt.title("Random "+str(width)+"x"+str(height)+" Grid")
            plt.show()
        else:
            fig, ax = plt.subplots(pixel_data.shape[2])
            for i in range(pixel_data.shape[2]):
                plt.imshow(pixel_data[:,:,i], cmap='viridis', ax=ax)
                plt.colorbar()                    
                plt.title(f"Channel {i}")
                plt.show()

    return pixel_data





def add_noise_to_field(field, noise_function=lambda field: 0.05 + field*.9 + 0.1*(random(field.shape)-0.5)):
    """
    Adds noise to a given field using the specified noise function.
    """
    return noise_function(field)

# max of fields: np.maximum(field1, field2)
# mean of fields 1/n * field1, + 1/n * field2, ...
# multiply fields: field1 * field2
# scale up ((field/max_value)**.5)*max_value