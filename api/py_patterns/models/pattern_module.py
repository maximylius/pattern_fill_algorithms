from shapely.geometry import Polygon, MultiPolygon
from shapely.affinity import scale as _affine_scale
from py_patterns.param_preparation import cycle_list, apply_on_params
import numpy as np
from typing import Union, List, Any, Callable, Literal 
from .context import Context
from .inputs import InputLayer, ReactiveInput, OptimizingInput
from .smart_shape import SmartShape, SelectShape
from .shape_module import ShapeModule
from .shape_operations import ext_rotate, ext_mirror, ext_translate
from .height_layer import get_height_layer_stack
from .pattern_projection import warp_shapely_geometry
from ..pixel_transformer import zonal_stats, get_pixel_color_score, save_score_as_image, rgb_to_lab, rgb_to_luminance, fit_colors_to_layers, pixel_channel
from typing import Union, List, Any, Callable, Literal
from py_patterns.lattices.lattice_projections import geom_to_uv, uv_to_geom
import numpy as np
import json
import traceback as _tb

import threading as _threading
import hashlib as _hashlib
from collections import OrderedDict as _OrderedDict

# Where a static motif lands in a cell depends only on the motif, the cell's SHAPE and the group's transform for that cell, never on where the cell
# is: so the placed geometry is kept once per distinct (motif, cell shape, transform) and moved into place for every other cell that looks the same.
# A regular lattice has a handful of such classes however many cells it has, and a lattice that grows (more rows / columns) finds all of its new cells
# already here. Content-addressed and shared across requests; nothing about a lattice's size or the order of its cells is part of a key.
_PLACEMENT_CACHE: '_OrderedDict' = _OrderedDict()
_PLACEMENT_CACHE_MAX = 40000
_PLACEMENT_LOCK = _threading.Lock()


def _unit_index(i, count) -> float:
    """An index 0..count-1 as a progress 0..1 (0 when there is just one)."""
    return float(i) / (count - 1) if count and count > 1 else 0.0


class BuildAborted(Exception):
    """Raised inside a build when the request that started it has been superseded (see PatternModule.abort_check)."""


class PatternModule:
    # The placement cache can be switched off (tests compare both).
    _USE_PLACEMENT_CACHE = True

    """
    Builds a tiled pattern by projecting face-element shapes into lattice cells.

    face_elements : dict[str, ShapeModule | SmartShape | Polygon | MultiPolygon]
        Named face-element shapes.
    face_element_repetition : list[str]
        Ordered list of face-element keys; cycled to cover all lattice cells.
    lattice : list[list[list[Polygon]]]
        3-level nested list of cell polygons (row → col-group → cell).
    proj_meth : 'auto' | 'homography' | 'radial' | 'mvc'
        UV-projection mode used to fit each face element into its cell.
    seed : int | None
        Global RNG seed.  Face elements whose own seed was not explicitly set
        receive a fresh per-cell seed on every build() call (different
        realizations per cell).  Face elements with an explicit seed reproduce
        the same realization in every cell.
    """

    def __init__(
            self,
            lattice: list[list[list[Polygon]]],
            face_elements: dict[str, Union['ShapeModule', Polygon, MultiPolygon]] = {},
            face_element_repetition: list = [],
            output_layer_assignment: dict = {},
            input_layers: dict[str, InputLayer] = {},
            proj_meth: Literal['auto', 'homography', 'radial', 'mvc', 'bounds'] = 'auto',
            args: List[Any] = None,
            kwargs: dict[str, Any] = None,
            id=None,
            label: str = '_Pattern_',
            seed: Union[int, None] = None,
            alternate: bool = False,
            alternate_axis: Literal['rows', 'columns'] = 'rows',
            cell_positions: Union[List[tuple], None] = None,
            repetition_group: str = 'p1',
            custom_transforms: Union[dict, None] = None,
            target_cell_index: Union[int, None] = None,
            ):
        import uuid

        self.id = id or str(uuid.uuid4())
        # Flat index of the lattice's target (centre) cell, set by the caller when it knows it: the home cell of a face element whose position cannot be
        # read from its geometry, and the fallback home cell of the repetition groups. It is given here (not only assigned afterwards) because the home
        # cells are chosen below, in this constructor.
        self.target_cell_index = target_cell_index
        # Optional zero-argument callable: returns True once this build's result will be thrown away (a newer preview request replaced it).
        self.abort_check = None
        self.label = label or "_Pattern_"
        self.seed = seed
        layers_raw = output_layer_assignment.get('layers', [])
        self.output_layers = []
        for _entry in layers_raw:
            _lid = _entry.get('layerId')
            if _lid is None:
                continue
            _color_str = _entry.get('color')
            if _color_str:
                try:
                    _r, _g, _b = [int(x) for x in _color_str.split()]
                    _rgb = np.array([[[_r, _g, _b]]], dtype=np.float32) / 255.0
                    _lab = rgb_to_lab(_rgb)[0][0].tolist()
                except Exception:
                    _lab = None
            else:
                _lab = None
            self.output_layers.append((_lid, _lab))
        if not self.output_layers:
            self.output_layers = [(None, rgb_to_lab(np.array([[[200, 160, 150]]], dtype=np.float32) / 255.0)[0][0].tolist())]
        self.assigning_rule = output_layer_assignment.get('rule', 'none')
        self.split_multipolygons = output_layer_assignment.get('split_multipolygons', True)
        self.fit_colors_config = output_layer_assignment.get('fit_colors') or {}
        if isinstance(seed, (int,float)):
            from numpy.random import seed as _np_seed
            _np_seed(int(seed))

        self.lattice = lattice
        print("type(lattice)", type(lattice), flush=True)
        print(
            "lattice bounds",
            min([min([min([el.bounds[0] for el in cg]) for cg in row]) for row in lattice]),
            min([min([min([el.bounds[1] for el in cg]) for cg in row]) for row in lattice]),
            max([max([max([el.bounds[2] for el in cg]) for cg in row]) for row in lattice]),
            max([max([max([el.bounds[3] for el in cg]) for cg in row]) for row in lattice]),
        )
        print("face_elements", face_elements, flush=True)

        # Flat cell list + (row, col-group, within-group) positions
        self._cells_flat = []
        self._cell_positions = []
        for i, row in enumerate(lattice):
            for j, cg in enumerate(row):
                for k, cell in enumerate(cg):
                    self._cells_flat.append(cell)
                    self._cell_positions.append((i, j, k))
        self.size = len(self._cells_flat)

        # Cycle the repetition list to cover every cell
        self.face_element_repetition = cycle_list(face_element_repetition, self.size)
        self.proj_meth = proj_meth

        # ── Alternate repetition mode ───────────────────────────────────────
        # When enabled, every other row (or column) gets its face element
        # mirrored left-right in UV space before projection, so a single face
        # element produces an alternating (checkerboard-like) look without
        # requiring a second shape input. `cell_positions`, when supplied
        # (typically the frontend's already-computed [row, col, sub] metadata
        # for the lattice shape -- see latticeCellIndex.ts / cell_positions on
        # the lattice-generate response), takes precedence over
        # self._cell_positions because create_pattern() flattens the lattice
        # into a single [[cells]] group (see api.py), which collapses every
        # cell's (row, col-group) to (0, 0) and makes self._cell_positions
        # useless for row/column alternation in that call path.
        self.alternate = bool(alternate)
        self.alternate_axis = alternate_axis if alternate_axis in ('rows', 'columns') else 'rows'
        self.cell_positions = cell_positions
        self._mirrored_uv_cache: dict = {}

        # ── Wallpaper-group repetition ──────────────────────────────────────
        # `repetition_group` selects a simplified per-cell rotation/reflection
        # rule (see _group_transform_for_cell), applied in UV space (around
        # (0.5, 0.5)) via ext_rotate/ext_mirror before projection into the
        # cell. All 17 wallpaper groups are now implemented, each as a practical per-cell
        # stand-in rather than a full crystallographic orbifold construction (see
        # _group_transform_for_cell's own docstring for exactly how each group is approximated —
        # a rectangular row/col grid can only approximate true rotation-center placement for the
        # hexagonal-only groups and "centered" cm/cmm). p1 = no-op/default. Unknown group names
        # fall back to the p1 no-op rather than silently aliasing to something incorrect.
        # `custom_transforms` implements the "custom" option: a dict keyed
        # by cell index (as a string), or by "row,col", mapping to
        # {"rotation": degrees, "reflect_angle": degrees | None} overrides for that cell.
        self.repetition_group = repetition_group or 'p1'
        # Broken inputs met while building (a missing image layer, ...): reported by the route, see _warn.
        self.warnings: list = []
        self.custom_transforms = custom_transforms or {}
        self.uv_to_geom = uv_to_geom
        self.geom_to_uv  = geom_to_uv

        self.face_elements = face_elements
        self.input_layers  = input_layers
        self.args   = args
        self.kwargs = kwargs

        # Build-time context (Context class — supports both dict-like access and
        # the randomizer_id_to_seed lookup introduced for per-cell seeding).
        self.context = Context()

        # Static-element UV cache: fe_id → UV geometry (None for random/reactive)
        self._prebuild_uv: dict = {}
        self._prebuild_world: dict = {}
        self._ref_cells:   dict = {}
        # fe_id -> flat cell index (n) that self._ref_cells[fe_id] actually corresponds to.
        # Needed to fix the "n == 0" bug: a face element's "home"/reference cell (where its
        # own natural/standalone seed should be reused, matching its standalone SVG preview)
        # is whatever _find_ref_cell()/bind_to_cell() resolved -- NOT necessarily flat index 0.
        self._ref_cell_index: dict = {}

        print(
            "faceelement types init",
            [((type(f), f.is_random) if isinstance(f, ShapeModule) else type(f))
             for f in face_elements.values()],
            flush=True,
        )

        # Process each unique face element in repetition order
        seen_fe_ids: set = set()
        for fe_id in face_element_repetition:
            if fe_id in seen_fe_ids:
                continue
            seen_fe_ids.add(fe_id)

            geom = face_elements.get(fe_id)
            if geom is None:
                continue

            if isinstance(geom, (ShapeModule, SmartShape, SelectShape)):
                # Pre-build the static parts; defer random/reactive parts to build()
                built = geom.build_static(self.context)
                self.context.prebuild[fe_id] = built
                still_lazy = isinstance(built, (ShapeModule, SmartShape, SelectShape)) and (
                    built.is_dependent or built.is_random
                )
                
                if isinstance(geom, ShapeModule):
                    geom.resolve_cell(self.context)
                if not still_lazy:
                    _empty_ctx = Context()
                    geom_resolved = (
                        built.build(_empty_ctx)
                        if isinstance(built, (ShapeModule, SmartShape, SelectShape))
                        else built
                    )
                    # Resolve any bind_to_cell chain ops before falling back to
                    # the auto-detected reference cell.
                    if geom.cell is None:
                        ref_cell = self._find_ref_cell(geom_resolved)
                        geom.bind_to_cell(ref_cell)
                    print("1type(geom.cell)",type(geom.cell),flush=True)
                    self._ref_cells[fe_id]    = geom.cell
                    self._ref_cell_index[fe_id] = self._flat_index_for_cell(geom.cell)
                    self._prebuild_uv[fe_id]  = geom_to_uv(geom_resolved, geom.cell, proj_meth=self.proj_meth)
                    self._prebuild_world[fe_id] = geom_resolved
                else:
                    if geom.cell is None:
                        # A reactive / random face element has no geometry yet: take the position of its build with every input at its default (its
                        # first cell otherwise, which put the content of every cell off by the distance of the real home cell from the top-left one).
                        ref_cell = self._find_ref_cell(self._default_build_of(geom))
                        geom.bind_to_cell(ref_cell)
                    self._ref_cells[fe_id] = geom.cell
                    self._ref_cell_index[fe_id] = self._flat_index_for_cell(geom.cell)
                    print("2type(geom.cell)",type(geom.cell),flush=True)
            else:
                print("geom type", type(geom),flush=True)
                # Plain Shapely geometry — cache UV immediately
                self.context.prebuild[fe_id] = geom
                ref_cell = self._find_ref_cell(geom)
                self._ref_cells[fe_id]   = ref_cell
                self._ref_cell_index[fe_id] = self._flat_index_for_cell(ref_cell)
                self._prebuild_uv[fe_id] = geom_to_uv(geom, ref_cell, proj_meth=self.proj_meth)
                self._prebuild_world[fe_id] = geom
            
            _fe = face_elements.get(fe_id)
            if isinstance(_fe, (ShapeModule, SmartShape)):
                print("face_elements.get(fe_id).cell", type(_fe.cell), flush=True)
        # Assign tree paths to face elements (needed by exhibit_inputs / open_path)
        self._assign_face_element_paths()

        # Build the reactive-input hierarchy (empty list when no ReactiveInputs)
        self.input_hierarchy = self.group_paths_hierarchical_and_inputs()

    # ── Face-element path assignment ─────────────────────────────────────────

    def _check_abort(self):
        check = getattr(self, 'abort_check', None)
        if check is not None and check():
            raise BuildAborted()

    def _assign_face_element_paths(self):
        """Write a unique root path into each face element so exhibit_inputs works."""
        for fe_idx, (fe_id, fe) in enumerate(self.face_elements.items()):
            if isinstance(fe, (ShapeModule, SmartShape, SelectShape)):
                fe.write_path(path=(), door=fe_idx)

    # ── Helpers ──────────────────────────────────────────────────────────────

    def _default_build_of(self, fe):
        """The geometry of a lazy (reactive / random) face element built with every input at its default, or None when that does not work."""
        try:
            geom = fe.build(Context())
        except Exception:
            return None
        return geom if (hasattr(geom, 'centroid') and not getattr(geom, 'is_empty', True)) else None

    def _target_cell(self):
        t = getattr(self, 'target_cell_index', None)
        return self._cells_flat[t] if (t is not None and 0 <= t < len(self._cells_flat)) else None

    def _find_ref_cell(self, geom) -> Polygon:
        """Return the lattice cell that best matches geom's "home" position, via a tie-break
        cascade: (1) the cell containing geom's centroid, if exactly one does; (2) else the
        cell nearest by centroid distance; (3) if that's still ambiguous (a tie), the cell with
        the largest overlap area with geom; (4) final fallback: the first cell in iteration
        order (deterministic, no cleverness needed)."""
        if not self._cells_flat:
            return None
        if geom is None or not hasattr(geom, 'centroid') or getattr(geom, 'is_empty', False):
            # No position to go by: the lattice's own target (centre) cell, which is where the face elements were made, and only then the first cell.
            return self._target_cell() or self._cells_flat[0]
        pt = geom.centroid

        containing = [c for c in self._cells_flat if c.contains(pt)]
        if len(containing) == 1:
            return containing[0]
        if len(containing) > 1:
            candidates = containing
        else:
            # No (unique) containing cell -- fall back to nearest-by-centroid-distance, keeping
            # every cell tied for the minimum distance as candidates for the next tier.
            distances = [(c, c.centroid.distance(pt)) for c in self._cells_flat]
            min_dist = min(d for _, d in distances)
            candidates = [c for c, d in distances if d == min_dist]

        if len(candidates) == 1:
            return candidates[0]

        # Still tied: largest overlap area with the shape.
        try:
            overlaps = [(c, c.intersection(geom).area) for c in candidates]
            max_overlap = max(a for _, a in overlaps)
            tied_on_overlap = [c for c, a in overlaps if a == max_overlap]
        except Exception:
            tied_on_overlap = candidates

        if len(tied_on_overlap) == 1:
            return tied_on_overlap[0]

        # Final fallback: first in iteration order (deterministic).
        for c in self._cells_flat:
            if c in tied_on_overlap:
                return c
        return candidates[0]

    def _flat_index_for_cell(self, cell) -> Union[int, None]:
        """Best-effort flat index (into self._cells_flat) of `cell` -- identity match first
        (the common case: `cell` came straight out of self._cells_flat via _find_ref_cell),
        falling back to geometric equality for a cell that was bound some other way. Returns
        None if no match is found."""
        if cell is None:
            return None
        for idx, c in enumerate(self._cells_flat):
            if c is cell:
                return idx
        for idx, c in enumerate(self._cells_flat):
            try:
                if c.equals(cell):
                    return idx
            except Exception:
                continue
        return None

    def _group_home_index(self, fe_id, home_cell):
        """Flat index of the lattice cell the repetition group treats as the motif's home: the cell it is drawn in when that is one of the lattice's own
        cells, otherwise (a cell bound from the canvas, at any position and size) the lattice cell that looks most like it: same number of corners, same
        directions of the corners from the centre. Positions and sizes never decide it, so where the lattice sits, how big it is and which cell happens
        to be its centre cell do not matter."""
        cache = self.__dict__.setdefault('_group_home_cache', {})
        if fe_id in cache:
            return cache[fe_id]
        idx = self._ref_cell_index.get(fe_id)
        if idx is None and home_cell is not None:
            try:
                hv = self._cell_vertices(home_cell)
                def signature(v):
                    c = v.mean(axis=0)
                    return np.sort(np.degrees(np.arctan2(v[:, 1] - c[1], v[:, 0] - c[0])))
                hs = signature(hv)
                best, best_cost = None, None
                for i, cell in enumerate(self._cells_flat):
                    tv = self._cell_vertices(cell)
                    if len(tv) != len(hv):
                        continue
                    ts = signature(tv)
                    cost = float(np.sum(np.abs((ts - hs + 180.0) % 360.0 - 180.0)))
                    if best_cost is None or cost < best_cost - 1e-6:
                        best, best_cost = i, cost
                idx = best
                # No cell looks like the bound one (a warped lattice: curvature): the lattice's own centre cell is the home.
                target = getattr(self, 'target_cell_index', None)
                if (best_cost is None or best_cost > 40.0) and target is not None and 0 <= target < len(self._cells_flat):
                    idx = target
            except Exception:
                idx = None
        cache[fe_id] = idx
        return idx

    def _ensure_seed_plan(self) -> dict:
        """Lazily compute (and cache) the deterministic per-cell seed plan (seed_plan.py) if it
        hasn't been computed yet -- needed because an optimizing channel/input can resolve
        BEFORE build()'s own step-1 pre-assignment runs (e.g. a caller invoking
        resolve_optimizing_channel directly, outside of PatternModule.build())."""
        if getattr(self, '_seed_plan', None) is None:
            from .seed_plan import build_seed_plan
            self._seed_plan = build_seed_plan(self)
        return self._seed_plan

    def trial_reseed_for_cell(self, n: int) -> int:
        """The pre-assigned seed every trial build for cell `n` must reseed the ambient RNG
        with, so every candidate scored within ONE resolve_optimizing_channel/OptimizingInput
        .optimize() call sees IDENTICAL ambient randomness -- only the searched parameter value
        differs between trials. Uses the same deterministic seed plan build() itself reads from
        (self._seed_plan), NOT a fresh/uncoordinated draw."""
        plan = self._ensure_seed_plan()
        seed = plan.get(n)
        return seed if seed is not None else 0

    def _index_extents(self):
        """(rows, columns, cells) of the lattice, for normalising the index inputs: from the frontend's `cell_positions` when there are some, else from the pattern's
        own (row, column-group) bookkeeping."""
        cached = self.__dict__.get('_index_extents_cache')
        if cached is not None:
            return cached
        positions = getattr(self, 'cell_positions', None)
        if not positions:
            positions = getattr(self, '_cell_positions', None) or []
        rows = [p[0] for p in positions if p is not None and p[0] is not None]
        cols = [p[1] for p in positions if p is not None and p[1] is not None]
        size = getattr(self, 'size', None) or len(positions)
        extents = ((max(rows) + 1) if rows else 1, (max(cols) + 1) if cols else 1, size or 1)
        self.__dict__['_index_extents_cache'] = extents
        return extents

    def _cell_position_for_index(self, idx: int):
        return self._cell_positions[idx] if 0 <= idx < len(self._cell_positions) else (None, None, None)

    def _alternate_flip(self, n: int) -> bool:
        """True if cell n falls on an 'odd' row/column and should get the mirrored variant."""
        if not self.alternate:
            return False
        row = col = None
        if self.cell_positions is not None and 0 <= n < len(self.cell_positions):
            pos = self.cell_positions[n]
            if pos is not None:
                row, col = pos[0], pos[1]
        if row is None:
            row, col, _ = self._cell_position_for_index(n)
        idx = row if self.alternate_axis == 'rows' else col
        return bool(idx is not None and int(idx) % 2 == 1)

    def _group_cell_position(self, n: int):
        """Best-effort (row, col) for cell n — prefers the frontend-supplied
        cell_positions (see _alternate_flip's docstring for why)."""
        row = col = None
        positions = getattr(self, 'cell_positions', None)  # a module built without __init__ (tests) has none
        if positions is not None and 0 <= n < len(positions):
            pos = positions[n]
            if pos is not None:
                row, col = pos[0], pos[1]
        if row is None:
            row, col, _ = self._cell_position_for_index(n)
        return row, col

    def _group_transform_for_cell(self, n: int):
        """Return (rotation_deg, mirror_axis_deg_or_None, glide_offset_uv_or_None) for cell n
        under self.repetition_group.

        Every group below is a PRACTICAL PER-CELL STAND-IN, not a full crystallographic orbifold
        construction — same honesty the original p1/p2/pm implementations already documented (a
        rectangular row/col grid can only approximate true rotation-center placement for the
        square/hexagonal-only groups, and "centered" lattices (cm/cmm) don't have a real centered
        addressing scheme here, just a half-cell offset approximation). Real per-group behavior:

        - p1: no-op.
        - p2: 180° rotation on (row+col) checkerboard parity.
        - pm: mirror (vertical axis) on column parity.
        - pg: like pm, but a GLIDE — the mirror is followed by a half-cell slide along the mirror
          line, not a plain reflection.
        - cm: like pm, plus a half-cell horizontal offset on alternating rows (the "centered"
          approximation).
        - pmm: two independent perpendicular mirrors (row parity × column parity) — the 2x2
          combination naturally includes the "both" cell as a 180° rotation, matching pmm's own
          derived symmetry.
        - pmg: pmg's rotation (row parity) and its single glide-mirror (column parity) are
          independent triggers, combined the same way pmm's two mirrors are.
        - pgg: two independent perpendicular GLIDES (both mirrors carry a slide) plus the (row+col)
          180° rotation, no plain mirrors — the defining pgg trait.
        - cmm: pmm's 2x2 mirror combination plus cm's centering offset.
        - p4: four rotation states (0/90/180/270) from (row%2, col%2) — no mirrors.
        - p4m: p4's four rotation states plus a plain mirror (column parity).
        - p4g: p4's four rotation states plus a GLIDE mirror (column parity) instead of a plain one
          — p4g's defining difference from p4m.
        - p3: three rotation states (0/120/240) from (row + 2*col) mod 3.
        - p3m1 / p31m: p3's rotation plus a mirror — the two differ (per their own real symmetry)
          in which axis the mirror lines run along; approximated here as column-parity vs.
          row-parity triggers respectively, since a plain rectangular grid can't distinguish
          "through every rotation center" from "through alternating ones" more precisely.
        - p6: six rotation states (0/60/.../300) from (row+col) mod 6.
        - p6m: p6's rotation plus a mirror (column parity).
        - custom: explicit per-cell {rotation, reflect_angle} override (unchanged).

        Unknown group names fall back to the p1 no-op rather than faking a transform.
        """
        group = self.repetition_group

        if group == 'custom':
            key_candidates = [str(n)]
            row, col = self._group_cell_position(n)
            if row is not None and col is not None:
                key_candidates.append(f"{int(row)},{int(col)}")
            t = None
            for k in key_candidates:
                if k in self.custom_transforms:
                    t = self.custom_transforms[k]
                    break
            if not t:
                return (0.0, None, None)
            rot = float(t.get('rotation', 0) or 0)
            # reflect_angle is the actual mirror-axis angle (degrees) now, not just a boolean
            # toggle at a hardcoded 90° -- None/absent means "no reflection" (falsy 0 is a
            # legitimate axis angle, e.g. reflecting across the horizontal, so this checks
            # presence/None explicitly rather than truthiness like the old `t.get('reflect')` did).
            raw_angle = t.get('reflect_angle')
            mirror_axis = float(raw_angle) if raw_angle is not None else None
            return (rot, mirror_axis, None)

        row, col = self._group_cell_position(n)
        if row is None or col is None:
            return (0.0, None, None)
        row, col = int(row), int(col)

        if group == 'p2':
            return (180.0 if (row + col) % 2 == 1 else 0.0, None, None)

        if group == 'pm':
            return (0.0, 90.0 if col % 2 == 1 else None, None)

        if group == 'pg':
            # Glide: same trigger as pm, but slide half a cell along the (vertical) mirror line.
            return (0.0, (90.0 if col % 2 == 1 else None), ((0.0, 0.5) if col % 2 == 1 else None))

        if group == 'cm':
            mirror = 90.0 if col % 2 == 1 else None
            # "Centered" approximation: alternating rows get an extra half-cell horizontal offset.
            offset = (0.5, 0.0) if row % 2 == 1 else None
            return (0.0, mirror, offset)

        if group in ('pmm', 'cmm'):
            # Two independent perpendicular mirrors: row parity picks a horizontal mirror,
            # column parity picks a vertical one. Both-on naturally composes into a 180°
            # rotation (rotate-then-mirror already handles that via ext_rotate+ext_mirror
            # stacking), matching pmm's own derived symmetry rather than needing a special case.
            row_on, col_on = row % 2 == 1, col % 2 == 1
            if row_on and col_on:
                rot, mirror = 180.0, None
            elif col_on:
                rot, mirror = 0.0, 90.0
            elif row_on:
                rot, mirror = 0.0, 0.0
            else:
                rot, mirror = 0.0, None
            offset = (0.5, 0.0) if (group == 'cmm' and row % 2 == 1) else None
            return (rot, mirror, offset)

        if group == 'pmg':
            # One rotation axis (row parity) and one independent glide-mirror (column parity).
            rot = 180.0 if row % 2 == 1 else 0.0
            mirror = 90.0 if col % 2 == 1 else None
            offset = (0.0, 0.5) if col % 2 == 1 else None
            return (rot, mirror, offset)

        if group == 'pgg':
            # 180° rotation on (row+col) checkerboard, plus a horizontal-axis glide (not a plain
            # mirror — pgg has no plain mirror lines at all, only glides) on column parity.
            rot = 180.0 if (row + col) % 2 == 1 else 0.0
            mirror = 0.0 if col % 2 == 1 else None
            offset = (0.5, 0.0) if col % 2 == 1 else None
            return (rot, mirror, offset)

        if group == 'p4':
            state = (row % 2, col % 2)
            rot = {(0, 0): 0.0, (0, 1): 90.0, (1, 0): 180.0, (1, 1): 270.0}[state]
            return (rot, None, None)

        if group == 'p4m':
            state = (row % 2, col % 2)
            rot = {(0, 0): 0.0, (0, 1): 90.0, (1, 0): 180.0, (1, 1): 270.0}[state]
            mirror = 90.0 if col % 2 == 1 else None
            return (rot, mirror, None)

        if group == 'p4g':
            state = (row % 2, col % 2)
            rot = {(0, 0): 0.0, (0, 1): 90.0, (1, 0): 180.0, (1, 1): 270.0}[state]
            mirror = 90.0 if col % 2 == 1 else None
            offset = (0.0, 0.5) if col % 2 == 1 else None
            return (rot, mirror, offset)

        if group == 'p3':
            return (120.0 * ((row + 2 * col) % 3), None, None)

        if group == 'p3m1':
            rot = 120.0 * ((row + 2 * col) % 3)
            return (rot, 90.0 if col % 2 == 1 else None, None)

        if group == 'p31m':
            rot = 120.0 * ((row + 2 * col) % 3)
            return (rot, 0.0 if row % 2 == 1 else None, None)

        if group == 'p6':
            return (60.0 * ((row + col) % 6), None, None)

        if group == 'p6m':
            rot = 60.0 * ((row + col) % 6)
            return (rot, 90.0 if col % 2 == 1 else None, None)

        # 'p1' and any unknown group name — no-op.
        return (0.0, None, None)

    def _cv(self, cell):
        """`_cell_vertices` of a cell of this module, kept (the same cells are asked for over and over)."""
        cache = self.__dict__.setdefault('_cell_vertices_cache', {})
        hit = cache.get(id(cell))
        if hit is not None and hit[0] is cell:
            return hit[1]
        v = self._cell_vertices(cell)
        cache[id(cell)] = (cell, v)
        return v

    @staticmethod
    def _cell_vertices(cell):
        """The cell's corner points in the order uv_to_geom / geom_to_uv use them."""
        from py_patterns.lattices.lattice_projections import _exterior_coords, _remove_duplicate_coords
        from py_patterns.interpolate_poly import remove_collinear_points_np
        return _remove_duplicate_coords(remove_collinear_points_np(_exterior_coords(cell)))

    def _triangle_fit_geom(self, world_geom, home_cell, cell, rot_deg, mirror_axis=None):
        """The motif (world geometry, drawn in `home_cell`) moved into triangular `cell` by the exact affine map that sends the home triangle's corners
        onto the cell's corners, corner for corner, so that the motif is turned by `rot_deg` about the cell centre AND fits the cell. Rotating the motif
        inside the UV frame instead (what other cell shapes get) is no fit for a triangle: the radial projection keeps every point's direction, so a
        motif that fills its triangle, turned 180 degrees, no longer fills the down triangle next to it. Which corner goes where: each home corner to
        the cell corner whose direction from the cell centre is closest to (its direction in the home cell + rot_deg, then mirrored across the line at
        `mirror_axis` degrees through the centre when one is given: 90 = left-right flip, 0 = up-down flip). None when either cell is not a triangle
        (the UV transform then applies)."""
        if world_geom is None or home_cell is None:
            return None
        try:
            hv, tv = self._cell_vertices(home_cell), self._cell_vertices(cell)
        except Exception:
            return None
        if len(hv) != 3 or len(tv) != 3:
            return None
        import itertools
        def angles(v):
            c = v.mean(axis=0)
            return np.degrees(np.arctan2(v[:, 1] - c[1], v[:, 0] - c[0]))
        ha, ta = angles(hv), angles(tv)
        def err(a, b):
            return abs((a - b + 180.0) % 360.0 - 180.0)
        best, best_cost = None, None
        for perm in itertools.permutations(range(3)):
            cost = sum(err(ta[perm[i]], (ha[i] + rot_deg) if mirror_axis is None else (2.0 * mirror_axis - (ha[i] + rot_deg))) for i in range(3))
            if best_cost is None or cost < best_cost - 1e-9:
                best, best_cost = perm, cost
        src = np.column_stack([hv, np.ones(3)])
        dst = tv[list(best)]
        try:
            m = np.linalg.solve(src, dst)  # [x, y, 1] @ m = [x', y']
        except np.linalg.LinAlgError:
            return None
        from shapely.affinity import affine_transform
        return affine_transform(world_geom, [m[0, 0], m[1, 0], m[0, 1], m[1, 1], m[2, 0], m[2, 1]])

    def _triangle_cmm_transform(self, n: int, fe_id, cell, home_cell):
        """cmm on a triangle lattice, as (turn, mirror axis) relative to the motif's home cell, or None when it does not apply.

        The parity table of `_group_transform_for_cell` is made for a square grid: there a column parity picks the vertical mirror and a row parity the
        horizontal one. On triangles the column parity is the up/down kind of the cell, and a vertical mirror maps an up triangle onto an up triangle,
        a horizontal one onto a down triangle: the neighbours across an edge then do not fit. The seamless arrangement follows the tiling instead:
        inside a row, up and down triangles share a slanted edge and are a half turn about that edge's midpoint apart (as in p2); between two rows they
        share a horizontal edge and are mirror images across it. So: an even row (counted from the home cell's row) holds the motif as drawn in cells of
        the home's kind and turned 180 degrees in the other kind; an odd row holds it mirrored across the horizontal line in the other kind and
        mirrored across the vertical line in the home's kind (a half turn of the mirrored one)."""
        if self.repetition_group != 'cmm' or home_cell is None:
            return None
        try:
            hv, tv = self._cell_vertices(home_cell), self._cell_vertices(cell)
        except Exception:
            return None
        if len(hv) != 3 or len(tv) != 3:
            return None
        def signature(v):
            c = v.mean(axis=0)
            return np.sort(np.degrees(np.arctan2(v[:, 1] - c[1], v[:, 0] - c[0])))
        other_kind = float(np.sum(np.abs((signature(tv) - signature(hv) + 180.0) % 360.0 - 180.0))) > 30.0
        home_idx = self._group_home_index(fe_id, home_cell)
        row, _ = self._group_cell_position(n)
        home_row = self._group_cell_position(home_idx)[0] if home_idx is not None else 0
        if row is None or home_row is None:
            return None
        if (int(row) - int(home_row)) % 2 == 0:
            return (180.0 if other_kind else 0.0, None)
        return (0.0, 0.0 if other_kind else 90.0)

    # ── Triangle lattices ────────────────────────────────────────────────────
    # A triangle can only be filled seamlessly when each neighbour is a symmetry image of the cell it touches. So on a triangle lattice the groups below
    # are built from the tiling's own symmetries (never from a row / column parity table): every cell gets an exact corner-to-corner affine image of the
    # motif, found by walking from the motif's home cell across shared edges.
    #   p3    each cell holds the motif turned about its own centre by 0 / 120 / 240 degrees (a 3-fold centre in every cell);
    #   p3m1  a neighbour is the mirror image across the shared edge (3-fold centres only where mirrors meet);
    #   p31m  the same, with the 3-fold content of p3 (3-fold centres off the mirrors, too);
    #   p6    a neighbour is the half turn about the shared edge's midpoint, with the 3-fold content;
    #   p6m   mirror images across edges, the content mirrored as well (all six mirror lines);
    #   cm    the other kind of triangle (up / down) holds the motif mirrored across the horizontal line, the same kind holds it as drawn;
    #   cmm   see `_triangle_cmm_transform`.
    # (p2 is a half turn about the shared edge's midpoint too, handled by the rotation branch of `_place_uv`.)
    _TRIANGLE_SYMMETRISED = {'p3': 'c3', 'p31m': 'c3', 'p6': 'c3', 'p6m': 'd3'}
    _TRIANGLE_EDGE_RULE = {'p3m1': 'mirror', 'p31m': 'mirror', 'p6m': 'mirror', 'p6': 'half'}

    def _symmetrised_motif(self, fe_id, world_geom, home_cell, kind):
        """The motif repeated by 120 and 240 degrees about the home triangle's centre ('c3'), plus mirrored across the altitude through its first
        corner ('d3'), merged into one geometry: the content of a cell in the groups with 3-fold centres in every cell."""
        cache = self.__dict__.setdefault('_symmetrised_cache', {})
        hit = cache.get((fe_id, kind))
        if hit is not None and hit[0] is world_geom:
            return hit[1]
        from shapely import affinity
        from shapely.ops import unary_union
        c = home_cell.centroid
        pieces = [world_geom] + [affinity.rotate(world_geom, ang, origin=(c.x, c.y)) for ang in (120.0, 240.0)]
        if kind == 'd3':
            hv = self._cell_vertices(home_cell)
            axis = float(np.degrees(np.arctan2(hv[0][1] - c.y, hv[0][0] - c.x)))
            pieces += [ext_mirror(g, mode='axis', angle=axis, origin=(c.x, c.y)) for g in list(pieces)]
        merged = unary_union(pieces)
        cache[(fe_id, kind)] = (world_geom, merged)
        return merged

    @staticmethod
    def _affine_onto(world_geom, hv, target):
        """The geometry moved by the affine map that sends the corners `hv` (3, 2) onto `target` (3, 2), corner for corner."""
        from shapely.affinity import affine_transform
        m = np.linalg.solve(np.column_stack([hv, np.ones(3)]), np.asarray(target, dtype=float))  # [x, y, 1] @ m = [x', y']
        return affine_transform(world_geom, [m[0, 0], m[1, 0], m[0, 1], m[1, 1], m[2, 0], m[2, 1]])

    def _triangle_edge_labels(self, fe_id, home_cell, rule):
        """For every lattice triangle, where each corner of the motif's home triangle goes: {cell index: (3, 2) array of positions}, found by walking
        from the home cell across shared edges. `rule` 'mirror': the shared corners keep their labels (the neighbour is the mirror image across the
        edge); 'half': they swap (the half turn about the edge's midpoint). None if the lattice is not made of connected triangles."""
        cache = self.__dict__.setdefault('_triangle_label_cache', {})
        key = (fe_id, rule)
        if key in cache:
            return cache[key]
        result = None
        try:
            hv = self._cell_vertices(home_cell)
            home_idx = self._group_home_index(fe_id, home_cell)
            verts = [self._cell_vertices(c) for c in self._cells_flat]
            if home_idx is not None and len(hv) == 3 and all(len(v) == 3 for v in verts):
                q = lambda pt: (int(round(float(pt[0]) / 0.01)), int(round(float(pt[1]) / 0.01)))
                edges: dict = {}
                for ci, v in enumerate(verts):
                    for a, b in ((0, 1), (1, 2), (2, 0)):
                        edges.setdefault(frozenset((q(v[a]), q(v[b]))), []).append(ci)
                neighbours: dict = {ci: [] for ci in range(len(verts))}
                for ek, cs in edges.items():
                    if len(cs) == 2:
                        neighbours[cs[0]].append((cs[1], ek)); neighbours[cs[1]].append((cs[0], ek))
                import itertools
                def angles(pts):
                    c = np.asarray(pts).mean(axis=0)
                    return np.degrees(np.arctan2(pts[:, 1] - c[1], pts[:, 0] - c[0]))
                def err(a, b):
                    return abs((a - b + 180.0) % 360.0 - 180.0)
                ha, ta = angles(hv), angles(verts[home_idx])
                best = min(itertools.permutations(range(3)), key=lambda pm: sum(err(ta[pm[i]], ha[i]) for i in range(3)))
                positions = {home_idx: np.array([verts[home_idx][best[i]] for i in range(3)], dtype=float)}
                queue = [home_idx]
                while queue:
                    ci = queue.pop(0)
                    pos = positions[ci]
                    for cj, ek in neighbours[ci]:
                        if cj in positions:
                            continue
                        shared = [lab for lab in range(3) if q(pos[lab]) in ek]
                        third = next(lab for lab in range(3) if lab not in shared)
                        l1, l2 = shared
                        new_corner = next(pt for pt in verts[cj] if q(pt) not in ek)
                        out = np.zeros((3, 2))
                        if rule == 'mirror':
                            out[l1], out[l2] = pos[l1], pos[l2]
                        else:
                            out[l1], out[l2] = pos[l2], pos[l1]
                        out[third] = new_corner
                        positions[cj] = out
                        queue.append(cj)
                result = positions
        except Exception:
            result = None
        cache[key] = result
        return result

    def _triangle_group_plan(self, n: int, fe_id, cell, world_geom, home_cell):
        """How the motif is placed into triangular cell n by the triangle-lattice rules above, as ('tri', symmetrisation, the 3 corners the home triangle's corners go to); None when the group / lattice / cell is not one of them."""
        group = self.repetition_group
        if world_geom is None or home_cell is None or group not in ('p2', 'p3', 'p3m1', 'p31m', 'p6', 'p6m', 'cm', 'cmm'):
            return None
        try:
            hv, tv = self._cv(home_cell), self._cv(cell)
        except Exception:
            return None
        if len(hv) != 3 or len(tv) != 3:
            return None
        sym = self._TRIANGLE_SYMMETRISED.get(group)
        rule = self._TRIANGLE_EDGE_RULE.get(group)
        if rule:
            positions = self._triangle_edge_labels(fe_id, home_cell, rule)
            if positions is None or n not in positions:
                return None
            return ('tri', sym, np.asarray(positions[n], dtype=float))
        # p2 / p3 / cm / cmm: by the corners' INDEX (the generator lists every triangle's corners in the same order: left base corner, right base
        # corner, apex for the up kind; the matching corners of the down kind) and the row / column parity, never by directions or orientation, so a
        # warped lattice (curvature) keeps the same tiling. Taking the cell's corners in their listed order is the mirror image across the horizontal
        # for the other kind and the plain copy for the same kind; swapping the first two corners turns that around (half turn / vertical mirror).
        #   p2    other kind: half turn           p3    the same, with the 3-fold content
        #   cm    always the listed order          cmm   swapped when (other kind) XOR (odd row from the home's row)
        alignment = self._triangle_home_alignment(fe_id, home_cell)
        if alignment is None:
            return None
        home_idx, best = alignment
        row, col = self._group_cell_position(n)
        h_row, h_col = self._group_cell_position(home_idx)
        if None in (row, col, h_row, h_col):
            return None
        other_kind = (int(row) + int(col) - int(h_row) - int(h_col)) % 2 == 1
        odd_row = (int(row) - int(h_row)) % 2 == 1
        swap = other_kind if group in ('p2', 'p3') else (False if group == 'cm' else (other_kind != odd_row))
        order = tv[[1, 0, 2]] if swap else tv
        return ('tri', sym, np.array([order[best[i]] for i in range(3)], dtype=float))

    def _triangle_home_alignment(self, fe_id, home_cell):
        """(index of the lattice cell that is the motif's home, for each corner of the bound home polygon the index of the matching corner of that cell),
        or None. The match is by direction from the centre (the home polygon is a copy of that cell)."""
        cache = self.__dict__.setdefault('_triangle_alignment_cache', {})
        if fe_id in cache:
            return cache[fe_id]
        result = None
        try:
            home_idx = self._group_home_index(fe_id, home_cell)
            hv = self._cell_vertices(home_cell)
            if home_idx is not None and len(hv) == 3:
                tv = self._cell_vertices(self._cells_flat[home_idx])
                if len(tv) == 3:
                    import itertools
                    def angles(pts):
                        c = np.asarray(pts).mean(axis=0)
                        return np.degrees(np.arctan2(pts[:, 1] - c[1], pts[:, 0] - c[0]))
                    err = lambda a, b: abs((a - b + 180.0) % 360.0 - 180.0)
                    ha, ta = angles(hv), angles(tv)
                    best = min(itertools.permutations(range(3)), key=lambda pm: sum(err(ta[pm[i]], ha[i]) for i in range(3)))
                    result = (home_idx, best)
        except Exception:
            result = None
        cache[fe_id] = result
        return result

    @staticmethod
    def _triangle_other_kind(hv, tv):
        """True when triangle `tv` points the other way than `hv` (an up and a down triangle)."""
        def signature(v):
            c = v.mean(axis=0)
            return np.sort(np.degrees(np.arctan2(v[:, 1] - c[1], v[:, 0] - c[0])))
        return float(np.sum(np.abs((signature(tv) - signature(hv) + 180.0) % 360.0 - 180.0))) > 30.0

    @staticmethod
    def _group_matrix(rot, mirror_axis, glide_offset):
        """A group transform as (2x2 linear part, offset): turn by `rot` degrees about the cell centre, then mirror across the line through it at
        `mirror_axis` degrees, then slide by `glide_offset` (UV units)."""
        th = np.radians(rot or 0.0)
        lin = np.array([[np.cos(th), -np.sin(th)], [np.sin(th), np.cos(th)]])
        if mirror_axis is not None:
            a = np.radians(mirror_axis)
            lin = np.array([[np.cos(2 * a), np.sin(2 * a)], [np.sin(2 * a), -np.cos(2 * a)]]) @ lin
        return lin, np.array(glide_offset if glide_offset is not None else (0.0, 0.0), dtype=float)

    def _place_plan(self, n: int, fe_id, cell, world_geom, home_cell):
        """Which transform puts the motif into cell n: ('alt', rot, mirror, glide) | ('tri', sym, corners) | ('plain',) | ('turn', degrees) | ('affine', lin, off).

        Every group transform is applied RELATIVE to the cell the motif was drawn in: that cell, and every cell the group treats like it, keeps the motif
        exactly as drawn (the tables are absolute, so before, the home cell was also turned / mirrored whenever it happened to sit on an odd-parity cell).
        On triangle lattices the groups use the tiling's own symmetries instead (see above)."""
        if self._alternate_flip(n):
            return ('alt',) + tuple(self._group_transform_for_cell(n))
        tri = self._triangle_group_plan(n, fe_id, cell, world_geom, home_cell)
        if tri is not None:
            return tri
        rot, mirror_axis, glide_offset = self._group_transform_for_cell(n)
        home_idx = self._group_home_index(fe_id, home_cell)
        lin_h, off_h = np.eye(2), np.zeros(2)
        if home_idx is not None:
            lin_h, off_h = self._group_matrix(*self._group_transform_for_cell(home_idx))
        lin_n, off_n = self._group_matrix(rot, mirror_axis, glide_offset)
        lin = lin_n @ np.linalg.inv(lin_h)
        off = off_n - lin @ off_h
        if np.allclose(lin, np.eye(2), atol=1e-9) and np.allclose(off, 0.0, atol=1e-9):
            return ('plain',)
        if np.allclose(off, 0.0, atol=1e-9) and abs(np.linalg.det(lin) - 1.0) < 1e-9:
            # A pure turn relative to the home cell: a triangle fits it corner to corner, any other cell is turned in the UV frame.
            return ('turn', float(np.degrees(np.arctan2(lin[1, 0], lin[0, 0]))) % 360.0)
        return ('affine', lin, off)

    def _run_plan(self, plan, uv_geom, cell, world_geom, home_cell, fe_id):
        kind = plan[0]
        if kind == 'alt':
            return uv_to_geom(self._apply_group_params(uv_geom, plan[1], plan[2], plan[3]), cell, proj_meth=self.proj_meth)
        if kind == 'tri':
            motif = world_geom if not plan[1] else self._symmetrised_motif(fe_id, world_geom, home_cell, plan[1])
            return self._affine_onto(motif, self._cell_vertices(home_cell), plan[2])
        if kind == 'plain':
            return uv_to_geom(uv_geom, cell, proj_meth=self.proj_meth)
        if kind == 'turn':
            fitted = self._triangle_fit_geom(world_geom, home_cell, cell, plan[1])
            if fitted is not None:
                return fitted
            return uv_to_geom(ext_rotate(uv_geom, plan[1], origin=(0.5, 0.5)), cell, proj_meth=self.proj_meth)
        from shapely.affinity import affine_transform
        lin, off = plan[1], plan[2]
        centre = np.array([0.5, 0.5])
        shift = centre - lin @ centre + off
        moved = affine_transform(uv_geom, [lin[0, 0], lin[0, 1], lin[1, 0], lin[1, 1], shift[0], shift[1]])
        return uv_to_geom(moved, cell, proj_meth=self.proj_meth)

    def _motif_fingerprint(self, fe_id, uv_geom, world_geom, home_cell):
        """A digest of everything about a static motif that decides how it is placed: its UV and plain geometry, the home cell, projection and group."""
        cache = self.__dict__.setdefault('_fingerprint_cache', {})
        key = (fe_id, id(uv_geom))
        hit = cache.get(key)
        if hit is not None and hit[0] is uv_geom:
            return hit[1]
        import shapely
        h = _hashlib.blake2b(digest_size=16)
        h.update(shapely.to_wkb(uv_geom))
        if world_geom is not None:
            h.update(shapely.to_wkb(world_geom))
        if home_cell is not None:
            try:
                h.update(np.round(self._cell_vertices(home_cell), 4).tobytes())
            except Exception:
                h.update(shapely.to_wkb(home_cell))
        h.update(repr((self.proj_meth, self.repetition_group)).encode())
        digest = h.digest()
        cache[key] = (uv_geom, digest)
        return digest

    @staticmethod
    def _plan_descriptor(plan, v0):
        kind = plan[0]
        if kind == 'tri':
            return ('tri', plan[1], tuple(np.round(plan[2] - v0, 3).ravel().tolist()))
        if kind == 'alt':
            rot, mirror, glide = plan[1], plan[2], plan[3]
            return ('alt', None if rot is None else round(float(rot), 6), None if mirror is None else round(float(mirror), 6),
                    None if glide is None else tuple(round(float(g), 6) for g in glide))
        if kind == 'turn':
            return ('turn', round(float(plan[1]), 6))
        if kind == 'affine':
            return ('affine', tuple(np.round(plan[1], 9).ravel().tolist()), tuple(np.round(plan[2], 9).tolist()))
        return ('plain',)

    def _place_uv(self, uv_geom, cell, n: int, fe_id, world_geom=None, home_cell=None, cacheable: bool = False):
        """Group transform + projection of a motif into cell n (see `_place_plan`). `world_geom` / `home_cell`: the same motif as plain geometry and the
        cell it was drawn in. `cacheable`: the motif is the same in every cell (a static one), so the placed result can be shared between cells that
        look alike (see _PLACEMENT_CACHE)."""
        plan = self._place_plan(n, fe_id, cell, world_geom, home_cell)
        if not cacheable or uv_geom is None or not self._USE_PLACEMENT_CACHE:
            return self._run_plan(plan, uv_geom, cell, world_geom, home_cell, fe_id)
        try:
            coords = np.asarray(cell.exterior.coords)[:-1]
            v0 = coords[0]
            key = (self._motif_fingerprint(fe_id, uv_geom, world_geom, home_cell), self._plan_descriptor(plan, v0),
                   np.round(coords - v0, 3).tobytes(), bool(self._alternate_flip(n)))
        except Exception:
            return self._run_plan(plan, uv_geom, cell, world_geom, home_cell, fe_id)
        from shapely.affinity import translate
        with _PLACEMENT_LOCK:
            hit = _PLACEMENT_CACHE.get(key)
            if hit is not None:
                _PLACEMENT_CACHE.move_to_end(key)
        if hit is not None:
            self.place_hits = getattr(self, 'place_hits', 0) + 1
            return translate(hit, float(v0[0]), float(v0[1]))
        self.place_misses = getattr(self, 'place_misses', 0) + 1
        geom = self._run_plan(plan, uv_geom, cell, world_geom, home_cell, fe_id)
        stored = translate(geom, -float(v0[0]), -float(v0[1]))
        with _PLACEMENT_LOCK:
            _PLACEMENT_CACHE[key] = stored
            while len(_PLACEMENT_CACHE) > _PLACEMENT_CACHE_MAX:
                _PLACEMENT_CACHE.popitem(last=False)
        return geom

    def _apply_group_transform(self, uv_geom, n: int):
        return self._apply_group_params(uv_geom, *self._group_transform_for_cell(n))

    def _apply_group_params(self, uv_geom, rot, mirror_axis, glide_offset):
        if uv_geom is None:
            return uv_geom
        if rot:
            uv_geom = ext_rotate(uv_geom, rot, origin=(0.5, 0.5))
        if mirror_axis is not None:
            uv_geom = ext_mirror(uv_geom, mode='axis', angle=mirror_axis, origin=(0.5, 0.5))
        if glide_offset is not None:
            uv_geom = ext_translate(uv_geom, xoff=glide_offset[0], yoff=glide_offset[1])
        return uv_geom

    @staticmethod
    def _mirror_uv(uv_geom):
        """Mirror a UV-space ([0,1]^2) geometry left-right about u=0.5."""
        if uv_geom is None:
            return uv_geom
        return _affine_scale(uv_geom, xfact=-1, yfact=1, origin=(0.5, 0.5))

    def _cached_mirrored_uv(self, fe_id, uv_geom):
        cached = self._mirrored_uv_cache.get(fe_id)
        if cached is None:
            cached = self._mirror_uv(uv_geom)
            self._mirrored_uv_cache[fe_id] = cached
        return cached

    def _input_group_fingerprint(self, inp):
        # BUG FIX: `self.inputs`-like collections (see `_collect_reactive`, smart_shape.py) hold a
        # mix of bare ReactiveInput AND Reactive/Optimizing ChannelBinding instances -- this used
        # to assume every entry was a bare ReactiveInput, crashing with
        # `AttributeError: 'ChannelBinding' object has no attribute 'rel'` the instant a smart
        # shape's Reactive param was configured via the "New/Use/Copy a channel" modal (as opposed
        # to the older, no-longer-reachable-from-the-UI bare-ReactiveInput wire shape). A Reactive
        # ChannelBinding's `channel.source` IS itself a ReactiveInput (see ReactiveChannel's own
        # docstring), carrying the exact same rel/layer_id/geo_ref/subtype/kwargs fields -- delegate
        # to it. An Optimizing ChannelBinding has no such geometric-fact fields at all (it's
        # resolved via its own search, not a zonal-stat-style lookup this hierarchy batches) --
        # fingerprint it by channel identity instead, so it gets its own singleton group rather
        # than crashing on the same missing attributes.
        from .channels import ChannelBinding
        if isinstance(inp, ChannelBinding):
            if inp.channel.kind == 'reactive':
                src = inp.channel.source
                return (
                    src.rel, src.layer_id, src.geo_ref, src.subtype,
                    json.dumps(src.kwargs, sort_keys=True, default=str),
                )
            return ('__channel__', inp.channel.id)
        return (
            inp.rel,
            inp.layer_id,
            inp.geo_ref,
            inp.subtype,
            json.dumps(inp.kwargs, sort_keys=True, default=str),
        )

    # ── Reactive-input hierarchy ──────────────────────────────────────────────

    def group_paths_hierarchical_and_inputs(self):
        """
        Scan all face elements for ReactiveInput instances and organise them
        into a resolution hierarchy ordered by ``res_order``.

        Each bucket groups (cell_index, fe_id, path, input_index) tuples that
        share the same ReactiveInput configuration, so they can be evaluated
        together in one pass (e.g. a single zonal_stats call for all cells).

        Returns
        -------
        list[list[dict]]
            Outer list: one entry per unique res_order, sorted ascending.
            Inner list: one dict per unique input fingerprint at that level.
            Each dict: {"input_layer": ReactiveInput, "keys": [(n, fe_id, path, input_index), ...]}
        """
        self._assign_face_element_paths()

        # Collect input maps for each unique face element just once
        unique_fe_input_maps: dict = {}
        for fe_id in dict.fromkeys(self.face_element_repetition):
            fe = self.face_elements.get(fe_id)
            if fe is None or not isinstance(fe, (ShapeModule, SmartShape, SelectShape)):
                continue
            input_map: dict = {}
            fe.exhibit_inputs(input_map)
            if input_map:
                unique_fe_input_maps[fe_id] = input_map

        if not unique_fe_input_maps:
            self.input_hierarchy = []
            return self.input_hierarchy

        grouped: dict = {}
        for n, _ in enumerate(self._cells_flat):
            fe_id = self.face_element_repetition[n]
            input_map = unique_fe_input_maps.get(fe_id)
            if not input_map:
                continue
            for path, inputs in input_map.items():
                for input_index, inp in enumerate(inputs):
                    bucket_key = (inp.res_order, self._input_group_fingerprint(inp))
                    bucket = grouped.setdefault(bucket_key, {"input_layer": inp, "keys": []})
                    bucket["keys"].append((n, fe_id, path, input_index))

        # Sort keys within each bucket deepest-path first, then by cell index
        for bucket in grouped.values():
            bucket["keys"].sort(
                key=lambda k: (-len(k[2]), k[2], k[0], k[1], k[3])
            )

        hierarchy: dict = {}
        for (res_order, _), bucket in grouped.items():
            hierarchy.setdefault(res_order, []).append(bucket)

        self.input_hierarchy = [hierarchy[k] for k in sorted(hierarchy.keys())]
        return self.input_hierarchy

    # ── Input resolution ─────────────────────────────────────────────────────

    def _warp_geom_for_reactive_input(self, warp_spec: dict, geom):
        """Resolves a `ReactiveInput.warp` dict into the SAME `warp_shapely_geometry` call
        `ext_warp_height_map` uses, so a reactive/optimizing input measures the location the
        element will actually end up at post-warp, not its rigid pre-warp lattice position. An
        unset/dangling `layer_id` degrades to an empty height-layer stack (height 0 everywhere,
        i.e. `geom` warps as if flat/unchanged) -- same "degrade gracefully" convention every
        other dangling-reference lookup in this codebase already follows, not an error. Malformed
        `warp` dicts (unlikely, since the frontend always writes this shape) fall back to the
        original, unwarped `geom` rather than raising mid-pattern-build."""
        try:
            layers = get_height_layer_stack(warp_spec.get('layer_id'))
            camera_x = warp_spec.get('camera_x', 0.0)
            camera_y = warp_spec.get('camera_y', 0.0)
            camera_z = warp_spec.get('camera_z', 0.0)
            camera_position = None if (camera_x == 0.0 and camera_y == 0.0 and camera_z == 0.0) \
                else (camera_x, camera_y, camera_z)
            camera_direction = (
                warp_spec.get('camera_dir_x', 0.0), warp_spec.get('camera_dir_y', 0.0),
                warp_spec.get('camera_dir_z', 1.0),
            )
            max_segment_length = warp_spec.get('max_segment_length', 0.0) or None
            return warp_shapely_geometry(
                geom, layers,
                focal_distance=warp_spec.get('focal_distance', 1000.0),
                camera_position=camera_position, camera_direction=camera_direction,
                blend_mode=warp_spec.get('blend_mode', 'override'),
                max_segment_length=max_segment_length,
                reference_height=warp_spec.get('reference_height', 0.0),
            )
        except Exception:
            return geom

    def _resolve_pixel_input(
            self,
            react_input: ReactiveInput, #todo
            geom
            ):
        # BUG FIX (original design corrected after user clarification): `layer.pixels` is a real
        # (H, W, 3) RGB array (see InputLayer's own docstring / api.py's `image_transform` decode
        # -- `PIL.Image...convert('RGB')` then `/255.0`), but `zonal_stats` only handles a
        # single-channel 2D array (`h_max, w_max = pixels.shape` unpacks exactly 2 values -- raises
        # ValueError on a 3D array). That exception used to be silently swallowed by the `except`
        # below, so EVERY real image-layer sample -- both subtypes -- always just returned
        # `react_input.default` (0.5), never real pixel data. There was ALSO a `color`-set-means-
        # bypass-the-image-entirely debug shortcut here, which turned out to be a leftover of the
        # ORIGINAL intent: "rgb" was always meant to be a genuine color-DISTANCE metric (sample the
        # real image, measure how far its color is from `color`), not a flat average -- the bypass
        # and the flat-average interpretation are both removed; "rgb" now always samples the real
        # image and always uses `color` as the comparison target.
        layer = self.input_layers.get(react_input.layer_id)
        if layer is None or layer.pixels is None:
            # The channel's source is not in this project (e.g. a pattern loaded elsewhere): the channel's own default stands in.
            self._warn('missing_image_layer', f"A reactive input reads the image layer '{react_input.layer_id}', which is not available; its default ({react_input.default}) is used.",
                       layer_id=react_input.layer_id)
            return react_input.default
        try:
            # "Brightness" ('unit') or "Color Distance" ('rgb'): see pixel_transformer.pixel_channel
            channel = pixel_channel(layer.pixels, getattr(react_input, 'subtype', 'unit'), getattr(react_input, 'color', None),
                                    float((getattr(react_input, 'kwargs', None) or {}).get('exponent', 1.0)))
            stats = zonal_stats(
                geometries=[geom],
                pixels=channel,
                anchor=layer.anchor,
                resolution=layer.resolution,
                statistic="mean",
                strategy="weighted",
            )
            return stats[0] if stats else react_input.default
        except Exception:
            return react_input.default

    def _resolve_input_value(
            self,
            react_input: ReactiveInput,
            geom,
            cell,
            cell_index: int,
            context):
        # NOTE: start_val/factor are intentionally NOT applied here. This value is stored in
        # context.input_lookup and read back as `zonal_stat` by ReactiveInput.realize(), which
        # already applies `start_val + factor * easing_fun(zonal_stat, **easing_kwargs)` — applying
        # them here too would double-scale every reactive value (and, for non-identity easing
        # functions, feed a pre-scaled rather than raw value into the easing curve). This function
        # returns the raw geometric fact only; realize() is the single place start_val/factor apply.
        rel = react_input.rel
        # Direct ask: sample at the WARPED position, not the rigid lattice one. One hook point,
        # BEFORE any of the rel-specific branches below run, so pixel/coords/shape/self all
        # transparently measure the same (possibly-warped) geometry -- "index" is the one
        # exception, since row/col index isn't a position at all, nothing for a warp to move.
        if react_input.warp and rel != "index":
            geom = self._warp_geom_for_reactive_input(react_input.warp, geom)
        if rel == "pixel":
            return self._resolve_pixel_input(react_input, geom)
        if rel == "index":
            # The frontend's real (row, col) of the cell (`cell_positions`) when there is one: the lattice reaches the pattern flattened into a single group, so
            # its own bookkeeping says (0, 0) for every cell and a row / column input would read the same number everywhere.
            row, col = self._group_cell_position(cell_index)
            sub = react_input.subtype
            anchor = react_input.anchor or (0, 0)
            n_rows, n_cols, n_cells = self._index_extents()
            # Normalised like the image relation: 0 at the first row / column / cell, 1 at the last (0 for a lattice with a single one), after the anchor (the
            # index counted as 0) is taken off. So every easing function gets the 0..1 progress it expects and a binding means the same on any lattice size.
            row_a = _unit_index(row - anchor[0], n_rows)
            col_a = _unit_index(col - anchor[1], n_cols)
            cell_a = _unit_index(cell_index - anchor[0], n_cells)
            if sub == "row_col_index": return (row_a, col_a) # TODO this does not allow for differences among rows and cols yet.
            if sub == "row_index":     return row_a
            if sub == "col_index":     return col_a
            if sub == "cell_index":    return cell_a
            return cell_a
        if rel == "coords":
            centroid = geom.centroid
            sub = react_input.subtype
            anchor = react_input.anchor or (0, 0)
            x_a, y_a = centroid.x - anchor[0], centroid.y - anchor[1]
            if sub == "x":  return x_a
            if sub == "y":  return y_a
            if sub == "xy": return (x_a, y_a)
            return (x_a, y_a)
        if rel in ("shape", "self"):
            metric = react_input.kwargs.get("metric", "area")
            if metric == "length": return geom.length
            if metric == "bounds": return geom.bounds
            return geom.area
        return react_input.default

    def _resolve_input_group(
            self, 
            react_input, 
            keys, 
            context
            ):
        results: dict = {}

        if isinstance(react_input, OptimizingInput):
            for full_key in keys:
                self._check_abort()
                results[full_key] = react_input.optimize(full_key, self, context)
            return results

        # ROADMAP item 41: an OptimizingChannel-backed ChannelBinding reaches here the same way a
        # bare OptimizingInput always has (via SmartShape.exhibit_inputs()'s collected inputs) --
        # ChannelBinding.resolve() already accepts pattern/full_key for exactly this case (see
        # channels.py's resolve_optimizing_channel), so this is a straight passthrough, not new
        # optimization logic.
        from .channels import ChannelBinding
        if isinstance(react_input, ChannelBinding) and react_input.channel.kind == 'optimizing':
            for full_key in keys:
                self._check_abort()
                results[full_key] = react_input.resolve(context=context, pattern=self, full_key=full_key)
            return results

        # BUG FIX: a Reactive-kind ChannelBinding (the "New/Use/Copy a channel" modal's own wire
        # shape -- the only way a Reactive value is actually authored through the current UI) used
        # to reach the geometric-fact resolution loop below completely unhandled, crashing on
        # `react_input.geo_ref`/`.rel` (ChannelBinding has neither directly). `channel.source` IS a
        # plain ReactiveInput carrying those fields (see ReactiveChannel's own docstring) --
        # substitute it in for the rest of this function. Deliberately NOT folding in this
        # binding's own start_val/factor/easing_fun/easing_kwargs/res_order (unlike
        # `ChannelBinding.resolve()`'s similarly-named combining step) -- this function and
        # `_resolve_input_value`/`_resolve_pixel_input` below only ever compute and cache the RAW
        # geometric fact (e.g. brightness 0-1) into `context.input_lookup`; the start_val/factor/
        # easing interpretation is applied LATER, separately, whenever `ChannelBinding.resolve()`
        # itself reads that cached raw value back out -- duplicating those fields here would be
        # inert (nothing downstream in this function reads them) at best, and at worst silently
        # wrong for `easing_fun == 'none'` specifically (channels.py's own combine step special-
        # cases 'none' with an entirely different, shortcut code path it takes instead of ever
        # calling `.realize()` on the combined object -- reproducing that distinction here would
        # need to duplicate more of that function than this fix is trying to do).
        if isinstance(react_input, ChannelBinding) and react_input.channel.kind == 'reactive':
            src = react_input.channel.source
            binding_default = react_input.default
            react_input = src if binding_default is None else ReactiveInput(
                rel=src.rel, subtype=src.subtype, geo_ref=src.geo_ref, layer_id=src.layer_id,
                color=src.color, progress=src.progress, geo_mod=src.geo_mod, anchor=src.anchor,
                default=binding_default, res_order=src.res_order, kwargs=src.kwargs,
                # BUG FIX-adjacent: `warp` (position-at-warped-location sampling) has to be carried
                # through this reconstruction the same as every other field, or a channel-bound
                # reactive input would silently lose its warp config the moment a binding default
                # override applies -- the same class of bug this function's own surrounding
                # comment already documents for easing/start_val/factor (though those are
                # deliberately NOT carried, for reasons specific to them; `warp` has no such
                # reason -- it's a plain geometric input to resolution, not a post-hoc scaling step).
                warp=src.warp,
            )

        geom_cache: dict = {}
        for full_key in keys:
            self._check_abort()
            n, fe_id, path, input_index = full_key
            cell = self._cells_flat[n]

            if react_input.geo_ref == "cell" and react_input.rel != "self":
                geom = cell
            else:
                face_element = self.face_elements[fe_id]
                target = face_element.open_path(path[1:]) if len(path) > 1 else face_element
                cache_key = (fe_id, path)
                geom = geom_cache.get(cache_key)
                if geom is None:
                    geom = target.build(context) if isinstance(target, (ShapeModule, SmartShape)) else target
                    geom_cache[cache_key] = geom

            if geom is None or getattr(geom, "is_empty", False):
                results[full_key] = react_input.default
                continue

            results[full_key] = self._resolve_input_value(react_input, geom, cell, n, context)

        return results

    def _warn(self, code: str, message: str, **extra):
        entry = {'code': code, 'message': message, **extra}
        warnings = self.__dict__.setdefault('warnings', [])  # a module built without __init__ (tests) has none yet
        if entry not in warnings:
            warnings.append(entry)

    def _evaluate_color_score(self, cell, geom, react_input):
        layer = self.input_layers.get(react_input.layer_id)
        if layer is None or layer.pixels is None:
            self._warn('missing_image_layer', f"A reactive input reads the image layer '{react_input.layer_id}', which is not available; its default is used.", layer_id=react_input.layer_id)
            return react_input.default
        return get_pixel_color_score(
            geom,
            pixels=layer.pixels,
            anchor=layer.anchor,
            resolution=layer.resolution,
        )

    def resolve_all_inputs(self, context):
        """Populate context.input_lookup for every ReactiveInput."""
        for hierarchy_level in self.input_hierarchy:
            for group in hierarchy_level:
                self._check_abort()
                results = self._resolve_input_group(
                    group["input_layer"], group["keys"], context
                )
                for full_key, val in results.items():
                    n, _, path, input_index = full_key
                    context.input_lookup[(n, path, input_index)] = val

    # ── Main build ───────────────────────────────────────────────────────────

    def build(self, format: Literal['flat','nested','geom'] = False, by_layer:bool=False):
        import numpy as _np
        print(
            "faceelement types build",
            [((type(f), f.is_random) if isinstance(f, ShapeModule) else type(f))
             for f in self.face_elements.values()],
            flush=True,
        )

        # 1. Pre-assign every cell's seed upfront via a pure, deterministic pass (seed_plan.py)
        #    keyed off pattern.seed alone -- NOT by drawing sequentially off the shared global
        #    np.random stream. The old mechanism only reproduced correctly as long as nothing
        #    else touched np.random's global state in between draws (e.g. an optimizing-channel
        #    trial build); this plan is computed independently of anything else that might run
        #    during this build, so it's stable no matter what else consumes randomness elsewhere.
        #    Computed BEFORE resolve_all_inputs() (step 2 below) because resolving an
        #    optimizing channel/input can itself trigger face-element builds (trials) that need
        #    a pre-assigned seed to reseed against -- see resolve_optimizing_channel in
        #    channels.py and OptimizingInput.optimize in inputs.py.
        from .seed_plan import build_seed_plan
        self._seed_plan = build_seed_plan(self)
        per_cell_seeds = self._seed_plan
        print("per_cell_seeds", {k: per_cell_seeds[k] for k in list(per_cell_seeds)[:10]}, flush=True)

        # 2. Resolve all reactive inputs into context.input_lookup
        self.resolve_all_inputs(self.context)

        # 3. Build every cell
        import uuid as _uuid_mod
        finalbuild: dict = {}
        n = -1
        print("self.lattice", type(self.lattice), len(self.lattice), flush=True)
        for i, row in enumerate(self.lattice):
            if i==0: print("type(row)",type(row), len(row), flush=True)
            for j, cellgroup in enumerate(row):
                if j==0: print("type(cellgroup)",type(cellgroup), len(cellgroup), flush=True)
                for k, cell in enumerate(cellgroup):
                    if k==0: print("type(cell)",type(cell), flush=True)
                    n += 1
                    self._check_abort()
                    cell_uuid = str(_uuid_mod.uuid4())
                    fe_id = self.face_element_repetition[n]
                    # Seed actually used to realize this cell's geometry, if any (None for
                    # non-random/static face elements) — captured here so it can be handed back
                    # to the caller for per-cell seed reuse (ROADMAP 2.46: reproducible ungroup).
                    cell_seed_used = None
                    try:
                        if fe_id not in self._prebuild_uv:
                            # Random / reactive face element — build per cell
                            if n<1: print("n",n,flush=True)
                            face_element = self.face_elements[fe_id]
                            if n<1:
                                if isinstance(face_element, (ShapeModule, SmartShape, SelectShape)):
                                    print("face_element.cell",type(face_element.cell),flush=True)
                                    print("face_element.is_random",face_element.is_random,flush=True)
                            if isinstance(face_element, (ShapeModule, SmartShape, SelectShape)) and face_element.is_random:
                                # Seed numpy before each build:
                                # • user set a seed              → same realization in every cell
                                # • no user seed, n == home cell → use element's natural seed
                                #   (matches its standalone SVG preview) -- "home cell" is
                                #   whichever flat index self._ref_cell_index[fe_id] resolved to
                                #   (from _find_ref_cell()/bind_to_cell() in __init__), NOT
                                #   necessarily flat index 0.
                                # • no user seed, n != home cell → unique realization per cell,
                                #   from the pre-assigned seed plan (seed_plan.py)
                                ref_idx = self._ref_cell_index.get(fe_id)
                                if n<1: print("face_element._seed_user_set",face_element._seed_user_set,"ref_idx",ref_idx,flush=True)
                                if face_element._seed_user_set:
                                    cell_seed_used = face_element.seed
                                elif ref_idx is not None and n == ref_idx:
                                    cell_seed_used = face_element.seed
                                else:
                                    cell_seed_used = per_cell_seeds.get(n)
                                _np.random.seed(cell_seed_used)
                            if n<1: print("face_element",type(face_element),flush=True)
                            # Tag which cell this build is for so resolve_all_inputs()'s
                            # per-cell input_lookup entries (keyed by (n, path, input_index)) are
                            # actually reachable -- without this, every cell reusing the same
                            # face_element template reads whichever cell's value was written last.
                            self.context.current_cell_index = n
                            build_element = face_element.build(self.context, return_type=ShapeModule)
                            # A bare SmartShape wraps its result in a fresh ShapeModule that knows no cell: hand it the face element's
                            # reference cell (bound in __init__), or to_uv() below has no cell to project from.
                            if getattr(build_element, 'cell', None) is None and getattr(face_element, 'cell', None) is not None:
                                build_element.bind_to_cell(face_element.cell)
                            if n<1: print("build_element",type(build_element),flush=True)
                            if n<1: print("build_element.cell",type(build_element.cell),flush=True)
                            uv_element = build_element.to_uv(context=self.context)
                            try:
                                _world_for_fit = build_element.build()
                            except Exception:
                                _world_for_fit = None
                            if n<1: print("uv_element",type(uv_element),flush=True)
                            if n<1: print("uv_element.uv.area",uv_element.uv.area,flush=True)
                            uv_src = self._mirror_uv(uv_element.uv) if self._alternate_flip(n) else uv_element.uv
                            finalbuild[n] = (None, cell_uuid, self._place_uv(uv_src, cell, n, fe_id, _world_for_fit, getattr(build_element, 'cell', None) or self._ref_cells.get(fe_id)), fe_id, cell_seed_used)
                            if n<1: print("finalbuild[n]",type(finalbuild[n]),flush=True)
                            if n<1: print("types",type(face_element),type(build_element),type(uv_element),flush=True)
                        else:
                            # Static element — use cached UV (mirrored copy cached too, on demand)
                            static_uv = self._prebuild_uv[fe_id]
                            if self._alternate_flip(n):
                                static_uv = self._cached_mirrored_uv(fe_id, static_uv)
                            finalbuild[n] = (None, cell_uuid, self._place_uv(static_uv, cell, n, fe_id, self._prebuild_world.get(fe_id), self._ref_cells.get(fe_id), cacheable=True), fe_id, cell_seed_used)
                            if n<1: print("cell.area",cell.area,flush=True)
                            if n<1: print("self._prebuild_uv[fe_id].area",self._prebuild_uv[fe_id].area,flush=True)

                    except Exception as e:
                        if n<1: print(f"[PatternModule.build] cell {n} error: {e}",  _tb.format_exc(), fe_id not in self._prebuild_uv, flush=True)

        
        print("done.", len(finalbuild), flush=True)
        if not by_layer:
            if format == 'flat':
                return [geom for n, (_, _cid, geom, _fe, _sd) in finalbuild.items()]
            if format in ('nested', 'geom'):
                return [geom for n, (_, _cid, geom, _fe, _sd) in finalbuild.items()]

        from shapely.geometry import MultiPolygon as _MPoly

        def _collect_polys(geom, split):
            if geom is None or (hasattr(geom, 'is_empty') and geom.is_empty):
                return []
            if split and isinstance(geom, _MPoly):
                return list(geom.geoms)
            return [geom]

        # --- Fit Colors assignment ---
        if (self.assigning_rule == 'fit_colors'
                and len(self.output_layers) >= 2
                and self.input_layers.get('main_image') is not None
                and self.input_layers['main_image'].pixels is not None):

            all_polys = []
            for (_, _cid, geom, _fe, _sd) in finalbuild.values():
                all_polys.extend(_collect_polys(geom, self.split_multipolygons))

            il = self.input_layers['main_image']
            fit_cfg = self.fit_colors_config

            bg_str = fit_cfg.get('background_color', '255 255 255')
            try:
                br, bg_c, bb = [int(x) for x in bg_str.split()]
                bg_rgb = np.array([[[br, bg_c, bb]]], dtype=np.float32) / 255.0
                background_lab = rgb_to_lab(bg_rgb)[0][0].tolist()
            except Exception:
                background_lab = [100.0, 0.0, 0.0]  # white

            layer_labs = [lab for _, lab in self.output_layers if lab is not None]
            layer_ids  = [lid for lid, lab in self.output_layers if lab is not None]

            assignments = fit_colors_to_layers(
                all_polys,
                layer_labs,
                background_lab,
                il.pixels,
                il.anchor,
                il.resolution,
                tile_size        = int(fit_cfg.get('tile_size', 10)),
                aggregation      = fit_cfg.get('aggregation', 'mean'),
                penalty_exponent = float(fit_cfg.get('penalty_exponent', 2.0)),
            )

            # fit_colors assigns individual polys to layers — group each poly as its own cell
            flat_by_layer: dict = {lid: [] for lid in layer_ids}
            for poly, idx in zip(all_polys, assignments):
                if 0 <= idx < len(layer_ids):
                    flat_by_layer[layer_ids[idx]].append(poly)
            geoms_by_layer = {
                lid: {'pattern_id': self.id, 'cells': [{'cell_id': str(_uuid_mod.uuid4()), 'geoms': [p]} for p in polys]}
                for lid, polys in flat_by_layer.items()
            }
        else:
            # Simple assignment — group by cell for structured output
            first_layer_id = self.output_layers[0][0] if self.output_layers else None
            geoms_by_layer = {ol[0]: {'pattern_id': self.id, 'cells': []} for ol in self.output_layers}

            for (output_layer_id, cell_uuid, geom, fe_id, cell_seed_used) in finalbuild.values():
                ol_id = output_layer_id if output_layer_id is not None else first_layer_id
                cell_polys = _collect_polys(geom, self.split_multipolygons)
                if cell_polys:
                    geoms_by_layer[ol_id]['cells'].append({
                        'cell_id': cell_uuid,
                        'geoms': cell_polys,
                        'source_id': fe_id,
                        'seed': cell_seed_used,
                    })

        print("done.", len(finalbuild), flush=True)
        return geoms_by_layer
            