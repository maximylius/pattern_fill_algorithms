from shapely import buffer as shapely_buffer
from shapely.geometry import MultiPolygon


def buffer_respecting_meld(geom, distance, meld: bool = True, **kwargs):
    """Buffer `geom`, respecting a prior meld=False choice instead of letting GEOS silently
    dissolve previously-separate polygons together the moment their buffered outlines touch.

    meld=True (default): one GEOS buffer() call over the whole geometry -- original behavior,
    touching/overlapping parts merge as buffer() normally does.
    meld=False on a MultiPolygon: buffer each part independently and recombine into a
    MultiPolygon in the same order, without unioning -- parts stay distinct even if their
    buffered outlines now overlap on the canvas.

    Design correction (post-Phase-4, structural grouping always-on): this function is still used
    verbatim for plain (non-grouped) geometry -- e.g. any smart shape's `buffer` param that isn't
    one of circle_sectors/circle_rays (circle_segments was consolidated into circle_sectors(n=1)
    and deleted). For a GroupedGeom, though, this function is
    NOT used directly any more: `smart_shape_helpers._buffer_grouped` handles that case instead,
    because a plain "one buffer() call, keep group_keys as-is" would silently desync group_keys
    the moment a meld=True buffer actually merges >1 part (which the whole-geometry buffer() call
    here can freely do, changing part count). `_buffer_grouped` buffers each structural part
    independently first (always, so index alignment survives regardless of `meld`) and then
    re-runs `assemble_grouped`'s connected-components fusion over the BUFFERED parts -- i.e. "a
    buffer growing two originally-separate parts until they touch" is treated exactly like two
    parts that already touched, fused under a compound key when meld=True, kept separate
    otherwise. That is the same connected-components approach as assemble_grouped, just applied
    after buffering instead of before -- so yes, the analogous case applies here too, and it's
    handled by delegating to assemble_grouped rather than duplicating its logic."""
    if meld or not isinstance(geom, MultiPolygon) or distance == 0:
        return shapely_buffer(geom, distance, **kwargs)
    buffered = [shapely_buffer(g, distance, **kwargs) for g in geom.geoms]
    buffered = [b for b in buffered if not b.is_empty]
    return MultiPolygon(buffered)
