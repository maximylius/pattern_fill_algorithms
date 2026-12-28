"""Randomness tied to WORLD position instead of to a raster or a box: what a generator draws at a place depends only on the seed and that place, so growing,
shrinking or cropping the box around it adds or removes pattern at the border and leaves the rest as it was. Everything is a hash of (seed, lattice cell, salt)."""
import numpy as np

_M = np.uint64(0xFFFFFFFFFFFFFFFF)


def _mix(x):
    """splitmix64 finaliser on a uint64 array."""
    x = (x + np.uint64(0x9E3779B97F4A7C15))
    x = (x ^ (x >> np.uint64(30))) * np.uint64(0xBF58476D1CE4E5B9)
    x = (x ^ (x >> np.uint64(27))) * np.uint64(0x94D049BB133111EB)
    return x ^ (x >> np.uint64(31))


def hash_unit(seed, ix, iy, salt=0):
    """Uniform floats in [0, 1) from (seed, integer cell ix / iy, salt); arrays broadcast."""
    with np.errstate(over='ignore'):
        h = np.uint64(int(seed) & 0xFFFFFFFF) * np.uint64(0x632BE59BD9B4E019) + np.uint64(salt) * np.uint64(0x85EBCA77C2B2AE63)
        h = _mix(np.asarray(ix).astype(np.int64).astype(np.uint64) * np.uint64(0xC2B2AE3D27D4EB4F) + h)
        h = _mix(np.asarray(iy).astype(np.int64).astype(np.uint64) * np.uint64(0x165667B19E3779F9) + h)
    return (h >> np.uint64(11)).astype(np.float64) / float(1 << 53)


def value_noise(x, y, seed, scale, salt=0):
    """Smooth noise with features of size `scale` (world units), zero mean, about unit standard deviation, evaluated at the world points (x, y)."""
    fx, fy = np.asarray(x, dtype=np.float64) / scale, np.asarray(y, dtype=np.float64) / scale
    ix, iy = np.floor(fx).astype(np.int64), np.floor(fy).astype(np.int64)
    tx, ty = fx - ix, fy - iy
    sx, sy = tx * tx * tx * (tx * (tx * 6 - 15) + 10), ty * ty * ty * (ty * (ty * 6 - 15) + 10)
    c = lambda dx, dy: hash_unit(seed, ix + dx, iy + dy, salt) * 2.0 - 1.0  # noqa: E731
    top = c(0, 0) * (1 - sx) + c(1, 0) * sx
    bot = c(0, 1) * (1 - sx) + c(1, 1) * sx
    return (top * (1 - sy) + bot * sy) * 2.2  # a uniform [-1, 1] value is 0.58 std; the interpolation lowers it to about 0.4: x2.2 is about unit


def jittered_cell_points(seed, bounds, spacing, jitter=0.85, salt=0):
    """One point per lattice cell of size `spacing` that overlaps `bounds` = (x0, y0, x1, y1): the cell's centre moved by up to +-jitter/2 cells, from the cell's
    hash. Returns (points (n, 2), a third uniform number per point, the cells' ix, iy). The same cell gives the same point whatever the bounds."""
    x0, y0, x1, y1 = bounds
    i0, i1 = int(np.floor(x0 / spacing)), int(np.floor(x1 / spacing))
    j0, j1 = int(np.floor(y0 / spacing)), int(np.floor(y1 / spacing))
    ii, jj = np.meshgrid(np.arange(i0, i1 + 1), np.arange(j0, j1 + 1))
    ii, jj = ii.ravel(), jj.ravel()
    ux, uy = hash_unit(seed, ii, jj, salt * 4 + 1), hash_unit(seed, ii, jj, salt * 4 + 2)
    pts = np.column_stack([(ii + 0.5 + (ux - 0.5) * jitter) * spacing, (jj + 0.5 + (uy - 0.5) * jitter) * spacing])
    return pts, hash_unit(seed, ii, jj, salt * 4 + 3), ii, jj


def hash_normal(seed, ix, iy, salt=0):
    """Standard normal numbers from (seed, cell, salt) (Box-Muller on two hashes)."""
    u1 = np.maximum(hash_unit(seed, ix, iy, salt * 8 + 5), 1e-12)
    u2 = hash_unit(seed, ix, iy, salt * 8 + 6)
    return np.sqrt(-2.0 * np.log(u1)) * np.cos(2.0 * np.pi * u2)
