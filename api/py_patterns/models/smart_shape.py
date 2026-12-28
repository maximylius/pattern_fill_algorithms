from shapely.geometry import Polygon, MultiPolygon
from .inputs import ReactiveInput
from .context import Context
from typing import Union, List, Any, Callable, Literal, TYPE_CHECKING
from py_patterns.param_preparation import apply_on_params, cycle_list
from ..models.randomizer import Randomizer, resolveRandomizer
from ..models.channels import ChannelBinding
from api.func_interface import get_smart_shapes_function_map, get_nth_arg_key, apply_param_type

if TYPE_CHECKING:
    from .shape_module import ShapeModule


def _flatten_lattice_result(result):
    """Flatten list[list[Polygon|list[Polygon]]] lattice result to a flat list of Polygons."""
    flat = []
    for row in result:
        for cell in row:
            if isinstance(cell, list):
                flat.extend(p for p in cell if p is not None and not p.is_empty)
            elif cell is not None and not cell.is_empty:
                flat.append(cell)
    return flat


def _contains_randomizer(v) -> bool:
    if isinstance(v, Randomizer):
        return True
    # A ChannelBinding onto a 'random' channel is exactly as non-deterministic as a bare
    # Randomizer -- must count the same way for the is_random/caching decision below (item 41:
    # channels are meant to be a drop-in replacement wherever a Randomizer was used directly).
    if isinstance(v, ChannelBinding) and v.channel.kind == 'random':
        return True
    if isinstance(v, list):
        return any(_contains_randomizer(item) for item in v)
    if isinstance(v, dict):
        return any(_contains_randomizer(item) for item in v.values())
    return False

def _contains_reactive(v) -> bool:
    if isinstance(v, ReactiveInput):
        return True
    if isinstance(v, ChannelBinding) and v.channel.kind in ('reactive', 'optimizing'):
        return True
    if isinstance(v, list):
        return any(_contains_reactive(item) for item in v)
    if isinstance(v, dict):
        return any(_contains_reactive(item) for item in v.values())
    return False

def _collect_reactive(v) -> list:
    """Return a flat depth-first list of all ReactiveInput instances (and Reactive/Optimizing
    ChannelBindings, which need the exact same input_path-based pre-resolution -- see
    _realize_stat_or_channel below)."""
    if isinstance(v, ReactiveInput):
        return [v]
    if isinstance(v, ChannelBinding) and v.channel.kind in ('reactive', 'optimizing'):
        return [v]
    if isinstance(v, list):
        result = []
        for item in v:
            result.extend(_collect_reactive(item))
        return result
    if isinstance(v, dict):
        result = []
        for item in v.values():
            result.extend(_collect_reactive(item))
        return result
    return []


def _realize_stat_or_channel(inp, input_path, context, func, kwarg):
    """Same dispatch ReactiveInput.realize_stat already does, extended to ChannelBindings --
    a Reactive/Optimizing ChannelBinding needs the exact same (input_path, context, func, kwarg)
    a raw ReactiveInput does. Optimizing channels bound to a standalone (non-pattern) smart shape
    aren't resolvable yet -- ChannelBinding.resolve() raises a clear ValueError for that case
    rather than guessing (see channels.py: needs either build_candidate or pattern+full_key,
    neither available from a lone SmartShape.build())."""
    if isinstance(inp, ChannelBinding):
        return inp.resolve(context=context, func=func, kwarg=kwarg, input_path=input_path)
    return ReactiveInput.realize_stat(inp, input_path=input_path, context=context, func=func, kwarg=kwarg)

def _resolve_value(v, context, inputs_iter):
    """Recursively resolve a single value at build time.

    Resolution order per element:
      ReactiveInput  → pop next pre-resolved value from inputs_iter
      Randomizer     → run it (with context for seeding)
      Calculation    → evaluate against context
      list / dict    → recurse element-wise
      anything else  → pass through unchanged
    """
    from .inputs import Calculation
    if isinstance(v, ReactiveInput):
        return next(inputs_iter)
    if isinstance(v, ChannelBinding):
        # Reactive/Optimizing bindings were already pre-resolved via _collect_reactive +
        # _realize_stat_or_channel (same input_path-indexed flow ReactiveInput uses) -- pop that
        # result instead of resolving twice. Random/Manual bindings need no positional context,
        # so they resolve directly, right here, same as a bare Randomizer.
        if v.channel.kind in ('reactive', 'optimizing'):
            return next(inputs_iter)
        return v.resolve(context=context)
    if isinstance(v, Randomizer):
        return resolveRandomizer(v, context=context)
    if isinstance(v, Calculation):
        return v.evaluate(context)
    if isinstance(v, list):
        return [_resolve_value(item, context, inputs_iter) for item in v]
    if isinstance(v, dict):
        return {k: _resolve_value(item, context, inputs_iter) for k, item in v.items()}
    return v


class SmartShape:
    """
    Lazy wrapper around a smart-shape generator function.

    Mirrors the ShapeModule interface so ShapeModule and PatternModule can
    treat both uniformly:

        .build(context)  → Polygon | MultiPolygon
        .build_static(ctx)    → pre-built geometry (or self if still random/reactive)
        .is_random            → True when any arg contains a Randomizer
        .is_dependent         → True when any arg contains a ReactiveInput
    """

    SHAPE_SCALE = 1#000

    def __init__(
            self, 
            func: str, 
            args: dict, 
            scale_xy=None, 
            path=None,
            seed:Union[int,None]=None):
        """
        Parameters
        ----------
        func : str
            Key in the smart-shapes function map (e.g. ``'ngon'``).
        args : dict
            Keyword arguments for the generator function.  Values may already
            be ``Randomizer`` or ``ReactiveInput`` instances (produced by
            ``clean_function_args``).
        scale_xy : list[float] | None
            Optional ``[sx, sy]`` post-generation scale factors.
        """
        self.func = func
        self.args = args
        self.scale_xy = scale_xy or [1, 1]
        self.is_random = any(_contains_randomizer(v) for v in args.values())
        self.is_dependent = any(_contains_reactive(v) for v in args.values())
        self.inputs = [] if not self.is_dependent else [ri for v in args.values() for ri in _collect_reactive(v)]
        self.inputs_resolved = len(self.inputs) == 0
        self.path = path
        # Phase 4: populated by build(return_groups=True) when the underlying generator supports
        # it; None otherwise (meld=True shapes, non-grouping shapes, or return_groups not asked).
        self.group_by = None
        self.group_keys = None
        # ROADMAP (ngon cut-line UI mismatch): populated by build() only for create_ngon shapes
        # that actually have `cuts` set -- see that method's own comment.
        self.cut_bbox = None
        self.cut_center = None
        self.cut_transform = None
        self.cut_chords = None
        self.anchor_point = None
        # BUG FIX: PatternModule (models/pattern_module.py) treats any face element as either
        # ShapeModule-or-SmartShape-or-SelectShape and unconditionally reads/writes `.cell` on it
        # (e.g. `if geom.cell is None: ...`) -- but only ShapeModule defined `.cell`/`bind_to_cell`
        # at all. A "module" that's really just a bare, no-op wrapper around ONE smart shape (e.g.
        # only a `bind_to_cell` chain op, no other operations) resolves to a plain SmartShape, not
        # a ShapeModule, and crashed with `AttributeError: 'SmartShape' object has no attribute
        # 'cell'` the moment PatternModule touched it. Giving SmartShape the same `.cell`/
        # `bind_to_cell` shape as ShapeModule closes the gap for this whole class of "module chain
        # collapses down to one bare smart shape" case.
        self.cell = None
        # print("Smart shapes is_random", self.is_random, flush=True)
        self._seed_user_set = seed is not None
        if seed is None:
            import random as _random_auto

            self.seed = _random_auto.SystemRandom().randrange(1_000_000)
        else:
            self.seed = seed
            from numpy.random import seed as _np_seed
            _np_seed(seed)
    
    
    def write_path(
            self, 
            path:list=None,
            door:int=0,
            ):
        if path is None:
            path = ()
        self.path = tuple(list(path) + [door])

        return self
    
    def open_path(self, path:tuple=(0,)):
        return self

    def exhibit_inputs(
            self, 
            collected_inputs: dict,
        ):

        if self.path is not None and len(self.inputs) > 0:
            collected_inputs[self.path] = self.inputs

        return collected_inputs
     
    # ------------------------------------------------------------------
    # Core build
    # ------------------------------------------------------------------

    def build(
            self,
            context:Union[Context,None]=None,
            return_type:Union[str,type,None]=None,
            return_groups:bool=False,
            ) -> Union[Polygon, MultiPolygon, ShapeModule, None]:
        """Execute the generator function and return the shapely geometry.

        Parameters
        ----------
        context : Context | dict | None
            Build context. Defaults to a fresh :class:`Context` when ``None``
            so the method is safe to call without arguments.
        return_type : type | None
            When ``ShapeModule``, wraps the result in a :class:`ShapeModule` so
            callers like ``PatternModule.build()`` can call ``.to_uv()`` on it.
        return_groups : bool
            Deprecated / no-op, kept only for source-compat with older callers. Grouping metadata
            is no longer gated behind this flag or behind `meld` -- circle_sectors/circle_rays
            now ALWAYS return a `GroupedGeom` (see smart_shapes/
            smart_shape_helpers.py's `assemble_grouped`), and `.build()` below unwraps it
            unconditionally: whenever the underlying generator returns one, `self.group_by`/
            `self.group_keys` get populated and the plain geometry is still what `.build()`
            returns, regardless of whether this parameter was ever passed. `meld` now only
            controls whether touching/overlapping structural parts get fused together (with a
            compound group key) -- it never determines whether grouping info exists at all.
        """

        # Always have a valid context so ReactiveInput / Randomizer seeding works
        if context is None:
            context = Context()

        self.group_by = None
        self.group_keys = None
        self.cut_bbox = None
        self.cut_center = None
        self.cut_transform = None
        self.cut_chords = None
        self.anchor_point = None

        func_map = get_smart_shapes_function_map()
        func = func_map.get(self.func)
        if func is None:
            # print("not found",self.func,flush=True)
            return None

        cell_idx = getattr(context, 'current_cell_index', None)
        self_inputs = [
            _realize_stat_or_channel(inp, input_path=(cell_idx, self.path, i), context=context, func=func, kwarg=get_nth_arg_key(func, i))
            for i, inp in enumerate(self.inputs)
        ]
        inputs_iter = iter(self_inputs)
        # Make this shape's own resolved seed available to any Calc token (type 'variable',
        # value 'seed') nested inside its OWN args, e.g. `seed = smart shape's random seed +
        # row_col_index` (roadmap: "Nested modal randomizer/reactive/calc/sequence inputs").
        # Restored afterwards so it doesn't leak into sibling shapes sharing this context.
        _prev_shape_seed = getattr(context, 'current_shape_seed', None)
        context.current_shape_seed = self.seed
        try:
            # apply_param_type here (not just inside the separate Reactive/Optimizing
            # pre-resolution pass below) is a real safety net, not a channels-only patch: a bare
            # Randomizer/Calculation/ChannelBinding resolving directly through _resolve_value was
            # NEVER cast against func's own type annotation at this level before -- it happened to
            # look fine for plain Randomizers because e.g. RandomizerRandint's own distribution
            # already produces an int natively, but a channel's start_val+factor*easing(...)
            # transform always produces a float, with nothing here to cast it back for an
            # int-typed param (found live: `n` ending up a float crashed cycle_list's `l * n`,
            # "can't multiply sequence by non-int of type 'float'"). apply_param_type already
            # recurses into lists/dicts safely, so applying it uniformly to every resolved arg is
            # strictly additive, not just a special case for channel-bound ones.
            resolved = {k: apply_param_type(_resolve_value(v, context, inputs_iter), func, k) for k, v in self.args.items()}
        finally:
            context.current_shape_seed = _prev_shape_seed
        self.inputs_resolved = 0 == len([
            i for i, _ in enumerate(self.inputs)
            if (cell_idx, self.path, i) not in context.input_lookup
        ])

        result = func(**resolved)

        from py_patterns.smart_shapes.smart_shape_helpers import GroupedGeom
        if isinstance(result, GroupedGeom):
            self.group_by = result.group_by
            self.group_keys = result.group_keys
            result = result.geom

        # ROADMAP (ngon cut-line UI mismatch, first draft): pick up the module-level side channel
        # `ngon.py` populates whenever it just built a shape with real `cuts` -- see that module's
        # own comment on `_last_cut_meta` for why this isn't a return value instead.
        from py_patterns.smart_shapes import smart_shape_helpers as _transform_mod
        self.cut_transform = _transform_mod._last_cut_transform.get('affine')
        self.anchor_point = _transform_mod._last_anchor_point.get('xy')
        if getattr(func, '__name__', None) == 'create_ngon':
            from py_patterns.smart_shapes import ngon as _ngon_mod
            meta = _ngon_mod._last_cut_meta
            self.cut_bbox = meta.get('bbox')
            self.cut_center = meta.get('center')
            self.cut_chords = meta.get('chords')
        elif getattr(func, '_uses_cut_meta', False):
            from py_patterns.smart_shapes import smart_shape_helpers as _helpers_mod
            meta = _helpers_mod._last_cut_meta
            self.cut_bbox = meta.get('bbox')
            self.cut_center = meta.get('center')
            self.cut_chords = meta.get('chords')

        if isinstance(result, list):
            flat = _flatten_lattice_result(result)
            result = MultiPolygon(flat) if flat else None

        # Guard: if the function returned a non-geometry (e.g. due to a bad arg),
        # treat it as empty rather than crashing on .is_empty.
        # print("type result",type(result),flush=True)
        if result is None or not hasattr(result, 'is_empty') or result.is_empty:
            return None

        # Apply optional post-generation scale
        sx, sy = self.scale_xy
        if sx != 1 or sy != 1:
            from shapely.affinity import scale as _aff_scale
            result = _aff_scale(result, sx, sy)
            if self.anchor_point is not None:
                self.anchor_point = (self.anchor_point[0] * sx, self.anchor_point[1] * sy)

        # Same auto-buffer(0)-if-invalid fallback the simpler single-shot API routes already
        # apply (/api/shapes/union, /api/shapes/skeleton, ...) — extreme param combinations can
        # produce a self-intersecting polygon here too, same as ShapeModule.build()'s equivalent.
        if hasattr(result, 'is_valid') and not result.is_valid:
            result = result.buffer(0)

        # When the caller needs a ShapeModule (e.g. PatternModule → to_uv()),
        # wrap the geometry so the ShapeModule interface is available.
        from .shape_module import ShapeModule
        if return_type is ShapeModule:
            wrapper = ShapeModule(
                shape=result,
                operation=None,
                args=[],
                kwargs={},
                path=self.path,
            )
            wrapper._seed_user_set = self._seed_user_set
            return wrapper

        return result

    def build_static(self, context):
        """
        If the shape has no random/reactive parameters, build it immediately and
        return the geometry.  Otherwise return *self* so the caller knows
        it still needs per-cell evaluation.
        """
        if not self.is_random and not self.is_dependent:
            return self.build(context)
        return self

    def resolve_cell(self, context=None) -> 'SmartShape':
        """No-op — SmartShape has no chain ops and therefore no bind_to_cell CHAIN OP to resolve
        (unlike ShapeModule.resolve_cell, which walks the chain tree looking for one). A bare
        SmartShape's own `.cell` is only ever set directly via `bind_to_cell` below (PatternModule
        calling it once it's found/computed a reference cell some other way)."""
        return self

    def bind_to_cell(self, cell: Polygon) -> 'SmartShape':
        """Mirrors ShapeModule.bind_to_cell -- see this class's own `.cell` doc for why a bare
        SmartShape needs this at all (PatternModule treats every face element uniformly)."""
        self.cell = cell
        return self
    
    def split_to_output_layer(self, context=None, key=None) -> list[Polygon,MultiPolygon]:
        # unfinished code
        layer_id
        context.output_layers
        return self

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    def __repr__(self):
        return f"SmartShape('{self.func}', random={self.is_random}, reactive={self.is_dependent})"


class SelectShape:
    """
    Selects one of N+1 shapes based on an integer index.

    Parameters
    ----------
    default_shape : Polygon | MultiPolygon | ShapeModule | SmartShape | SelectShape
        The shape returned when selector resolves to 0.
    alternative_shapes : list
        Additional options. Full list = [default_shape, *alternative_shapes].
    selector : int | Randomizer | ReactiveInput | Calculation
        Resolves to an integer n; shapes[n % len(shapes)] is returned.
        Non-selected shapes are never built.
    seed : int | None
        Optional seed forwarded to sub-shapes.
    """

    def __init__(
        self,
        default_shape,
        alternative_shapes: list = None,
        selector=0,
        seed: int = None,
    ):
        if alternative_shapes is None:
            alternative_shapes = []
        self.all_shapes = [default_shape] + list(alternative_shapes)
        self.selector = selector

        self.is_random = _contains_randomizer(selector) or any(
            getattr(s, 'is_random', False) for s in self.all_shapes
        )
        self.is_dependent = _contains_reactive(selector) or any(
            getattr(s, 'is_dependent', False) for s in self.all_shapes
        )
        self.inputs = _collect_reactive(selector)
        self.inputs_resolved = len(self.inputs) == 0

        self.path = None
        self.cell = None
        self._seed_user_set = seed is not None
        if seed is None:
            import random as _random_auto

            self.seed = _random_auto.SystemRandom().randrange(1_000_000)
        else:
            self.seed = seed

    def _selected_index(self, context, inputs_iter) -> int:
        idx = _resolve_value(self.selector, context, inputs_iter)
        return int(idx) % len(self.all_shapes)

    def build(self, context: Union[Context, None] = None, return_type=None):
        from .inputs import ReactiveInput as _RI
        if context is None:
            context = Context()

        self_inputs = [
            _realize_stat_or_channel(inp, input_path=(getattr(context, 'current_cell_index', None), self.path, i), context=context, func=None, kwarg=str(i))
            for i, inp in enumerate(self.inputs)
        ]
        inputs_iter = iter(self_inputs)
        # Same "own seed visible to own Calc tokens" wiring as SmartShape.build() (see there),
        # for a Calc-driven `selector` referencing this SelectShape's own seed.
        _prev_shape_seed = getattr(context, 'current_shape_seed', None)
        context.current_shape_seed = self.seed
        try:
            n = self._selected_index(context, inputs_iter)
        finally:
            context.current_shape_seed = _prev_shape_seed
        selected = self.all_shapes[n]

        from .shape_module import ShapeModule as _SM
        if isinstance(selected, (_SM, SmartShape, SelectShape)):
            return selected.build(context, return_type=return_type)

        if return_type is _SM:
            wrapper = _SM(shape=selected, operation=None, args=[], kwargs={}, path=self.path)
            wrapper._seed_user_set = self._seed_user_set
            return wrapper
        return selected

    def build_static(self, context: Union[Context, None] = None):
        if not self.is_random and not self.is_dependent:
            return self.build(context)
        return self

    def write_path(self, path=None, door: int = 0):
        if path is None:
            path = ()
        self.path = tuple(list(path) + [door])
        for s in self.all_shapes:
            if hasattr(s, 'write_path'):
                s.write_path(path=path, door=door)
        return self

    def open_path(self, path):
        return self

    def exhibit_inputs(self, collected_inputs: dict):
        if self.path is not None and len(self.inputs) > 0:
            collected_inputs[self.path] = self.inputs
        for s in self.all_shapes:
            if hasattr(s, 'exhibit_inputs'):
                s.exhibit_inputs(collected_inputs)
        return collected_inputs

    def resolve_cell(self, context=None):
        for s in self.all_shapes:
            if hasattr(s, 'resolve_cell'):
                s.resolve_cell(context)
        return self

    def bind_to_cell(self, cell: Polygon):
        self.cell = cell
        for s in self.all_shapes:
            if hasattr(s, 'bind_to_cell'):
                s.bind_to_cell(cell)
        return self

    def __repr__(self):
        return f"SelectShape({len(self.all_shapes)} shapes, selector={self.selector!r}, random={self.is_random})"
