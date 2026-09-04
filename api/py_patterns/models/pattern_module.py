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
from ..pixel_transformer import zonal_stats, get_pixel_color_score, save_score_as_image, rgb_to_lab, rgb_to_luminance, fit_colors_to_layers
from typing import Union, List, Any, Callable, Literal
from py_patterns.lattices.lattice_projections import geom_to_uv, uv_to_geom
import numpy as np
import json
import traceback as _tb

_BW_LAB_DIST_CACHE: float = None  # lazily computed, see _black_white_lab_distance()


def _black_white_lab_distance() -> float:
    """Fixed reference scale for `_resolve_pixel_input`'s "Color Distance" subtype: the LAB
    distance between pure black and pure white (~100, since both map to a=b=0 and L differs by
    100 under this module's D65 `rgb_to_lab`). Used to normalize a real color distance into [0,1]
    against a constant, image-independent scale -- cached since `rgb_to_lab` involves a gamma
    correction + matrix multiply that's wasteful to redo on every single resolve call."""
    global _BW_LAB_DIST_CACHE
    if _BW_LAB_DIST_CACHE is None:
        black_lab = rgb_to_lab(np.zeros((1, 1, 3), dtype=np.float64))
        white_lab = rgb_to_lab(np.ones((1, 1, 3), dtype=np.float64))
        _BW_LAB_DIST_CACHE = float(np.sqrt(np.sum((black_lab - white_lab) ** 2)))
    return _BW_LAB_DIST_CACHE


class PatternModule:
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
            ):
        import uuid

        self.id = id or str(uuid.uuid4())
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
                else:
                    if geom.cell is None:
                        ref_cell = self._find_ref_cell(geom)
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
            
            _fe = face_elements.get(fe_id)
            if isinstance(_fe, (ShapeModule, SmartShape)):
                print("face_elements.get(fe_id).cell", type(_fe.cell), flush=True)
        # Assign tree paths to face elements (needed by exhibit_inputs / open_path)
        self._assign_face_element_paths()

        # Build the reactive-input hierarchy (empty list when no ReactiveInputs)
        self.input_hierarchy = self.group_paths_hierarchical_and_inputs()

    # ── Face-element path assignment ─────────────────────────────────────────

    def _assign_face_element_paths(self):
        """Write a unique root path into each face element so exhibit_inputs works."""
        for fe_idx, (fe_id, fe) in enumerate(self.face_elements.items()):
            if isinstance(fe, (ShapeModule, SmartShape, SelectShape)):
                fe.write_path(path=(), door=fe_idx)

    # ── Helpers ──────────────────────────────────────────────────────────────

    def _find_ref_cell(self, geom) -> Polygon:
        """Return the lattice cell that best matches geom's "home" position, via a tie-break
        cascade: (1) the cell containing geom's centroid, if exactly one does; (2) else the
        cell nearest by centroid distance; (3) if that's still ambiguous (a tie), the cell with
        the largest overlap area with geom; (4) final fallback: the first cell in iteration
        order (deterministic, no cleverness needed)."""
        if not self._cells_flat:
            return None
        if not hasattr(geom, 'centroid'):
            return self._cells_flat[0]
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
        if self.cell_positions is not None and 0 <= n < len(self.cell_positions):
            pos = self.cell_positions[n]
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

    def _apply_group_transform(self, uv_geom, n: int):
        if uv_geom is None:
            return uv_geom
        rot, mirror_axis, glide_offset = self._group_transform_for_cell(n)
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
            return react_input.default
        try:
            subtype = getattr(react_input, 'subtype', 'unit')
            if subtype == 'rgb':
                # "Color Distance": LAB-space Euclidean distance between the sampled area's actual
                # color and a target `color` (default white -- pairs with "Brightness"/'unit'
                # rather than duplicating it, since brightness alone already measures closeness to
                # white/black on the luminance axis). Normalized against the FIXED black<->white
                # LAB distance (not the image's own min/max) so the same real color difference
                # always maps to the same normalized number regardless of what else is in the
                # picture. 0 = identical color, 1 = the largest distance this scale recognizes --
                # "distance" reads as "0 = no distance, 1 = maximum distance", the opposite
                # convention from a similarity/match score, which is why this isn't just
                # `1 - get_pixel_color_score(...)`.
                target_rgb = np.asarray(getattr(react_input, 'color', None) or [255, 255, 255], dtype=np.float64) / 255.0
                target_lab = rgb_to_lab(target_rgb.reshape(1, 1, 3)).reshape(3)
                pixels_lab = rgb_to_lab(layer.pixels[..., :3].copy().astype(np.float64))
                dist_map = np.sqrt(np.sum((pixels_lab - target_lab) ** 2, axis=-1))
                normalized = np.clip(dist_map / _black_white_lab_distance(), 0.0, 1.0)
                # Optional dampening/sharpening exponent (react_input.kwargs['exponent'], default
                # 1.0 = unmodified linear distance) -- the raw LAB distance saturates toward the
                # max quickly for even moderately different colors, so an exponent > 1 compresses
                # the curve back down (needs a bigger real difference before the normalized value
                # climbs very far -- "dampens"); < 1 does the opposite (reaches near-1 sooner --
                # "sharpens"/accelerates). Applied post-normalization so it always maps [0,1] -> [0,1].
                exponent = float((getattr(react_input, 'kwargs', None) or {}).get('exponent', 1.0))
                channel = normalized ** exponent if exponent != 1.0 else normalized
            else:
                # "Brightness": perceptual (ITU BT.601) luminance -- no `color` input, matching the
                # human-eye-weighted average of R/G/B this shape's own manual-color-override formula
                # already used (`rgb_to_luminance`), just applied elementwise across the image.
                channel = (0.299 * layer.pixels[..., 0] + 0.587 * layer.pixels[..., 1]
                           + 0.114 * layer.pixels[..., 2])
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
        if rel == "pixel":
            return self._resolve_pixel_input(react_input, geom)
        if rel == "index":
            row, col, _ = self._cell_position_for_index(cell_index)
            sub = react_input.subtype
            anchor = react_input.anchor or (0, 0)
            row_a, col_a, cell_a = row - anchor[0], col - anchor[1], cell_index - anchor[0]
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
            )

        geom_cache: dict = {}
        for full_key in keys:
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

    def _evaluate_color_score(self, cell, geom, react_input):
        layer = self.input_layers[react_input.layer_id]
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
                            if n<1: print("build_element",type(build_element),flush=True)
                            if n<1: print("build_element.build().area",build_element.build().area,flush=True)
                            if n<1: print("build_element.cell",type(build_element.cell),flush=True)
                            uv_element = build_element.to_uv(context=self.context)
                            if n<1: print("uv_element",type(uv_element),flush=True)
                            if n<1: print("uv_element.uv.area",uv_element.uv.area,flush=True)
                            uv_src = self._mirror_uv(uv_element.uv) if self._alternate_flip(n) else uv_element.uv
                            uv_src = self._apply_group_transform(uv_src, n)
                            finalbuild[n] = (None, cell_uuid, uv_to_geom(uv_src, cell, proj_meth=self.proj_meth), fe_id, cell_seed_used)
                            if n<1: print("finalbuild[n]",type(finalbuild[n]),flush=True)
                            if n<1: print("types",type(face_element),type(build_element),type(uv_element),flush=True)
                        else:
                            # Static element — use cached UV (mirrored copy cached too, on demand)
                            static_uv = self._prebuild_uv[fe_id]
                            if self._alternate_flip(n):
                                static_uv = self._cached_mirrored_uv(fe_id, static_uv)
                            static_uv = self._apply_group_transform(static_uv, n)
                            finalbuild[n] = (None, cell_uuid, uv_to_geom(static_uv, cell, proj_meth=self.proj_meth), fe_id, cell_seed_used)
                            if n<1: print("cell.area",cell.area,flush=True)
                            if n<1: print("self._prebuild_uv[fe_id].area",self._prebuild_uv[fe_id].area,flush=True)
                            if n<1: print("uv_to_geom(self._prebuild_uv[fe_id], cell, proj_meth=self.proj_meth).area",uv_to_geom(self._prebuild_uv[fe_id], cell, proj_meth=self.proj_meth).area,flush=True)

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
            