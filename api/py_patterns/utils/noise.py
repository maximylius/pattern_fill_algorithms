import numpy as np
from scipy.ndimage import gaussian_filter


def smooth_noise(rng, shape, sigma):
    """Gaussian-smoothed white noise on a (rows, cols) raster, scaled to unit standard deviation: the organic, never-repeating field the vein network and the
    uneven Voronoi cell sizes are made of. `sigma` (pixels) is the size of its features."""
    n = gaussian_filter(rng.standard_normal(shape).astype(np.float32), sigma, mode='reflect')
    n = n - float(n.mean())  # features larger than the raster would otherwise leave a constant offset
    return n / max(float(n.std()), 1e-9)
