from .smart_shape import SmartShape, SelectShape
from shapely.geometry import Polygon, MultiPolygon
from .context import Context
from .inputs import ReactiveInput
from ..interpolate_poly import interpolate_poly, generate_skeleton_guess
from ..lattices.lattice_projections import geom_to_uv
from ..models.randomizer import Randomizer, resolveRandomizer
from api.func_interface import get_nth_arg_key
from .shape_operations import SHAPE_OPERATIONS
from typing import Any, Union, List, Tuple, Literal
from py_patterns.param_preparation import apply_on_params
import inspect



class ShapeModule:
    """
    Repräsentiert einen Operations-Knoten. 
    Kann rekursiv andere ShapeModules oder direkt Shapely-Geometrien enthalten.
    """
    def __init__(
        self, 
        shape: Union['ShapeModule', Polygon, MultiPolygon],
        operation: str = 'simplify',
        args: List[Any] = [],
        kwargs: dict[str, Any] = {},
        skeleton: Union['ShapeModule', Polygon, MultiPolygon] = None,
        path: list[int] = None,
        id: int = None,
        label: str = '_ShapeModule_',
        # lattice = None,
        # row_id: int = None,
        # col_id: int = None,
        # el_id: int = None,
        cell: Polygon = None,
        seed: Union[int,None] = None

    ):
        self.shape = shape
        self.operation = operation
        self.args = args
        self.kwargs = kwargs
        self.skeleton = skeleton
        self.shapeClass = 'ShapeModule'
        # BUG FIX: this used to only collect BARE ReactiveInput instances -- a Reactive/Optimizing
        # ChannelBinding (the "New/Use/Copy a channel" modal's own wire shape, same thing a smart
        # shape's own args already handle via `_collect_reactive`) was never collected here at all,
        # so it never got its per-cell/per-build pre-resolution pass (see `self_inputs` in build()
        # below) -- reusing SmartShape's own `_collect_reactive` closes that gap and also recurses
        # into lists/dicts, which the old plain isinstance check didn't.
        from .smart_shape import _collect_reactive
        self.inputs = [ri for v in args for ri in _collect_reactive(v)] + [ri for v in kwargs.values() for ri in _collect_reactive(v)]
        self.inputs_resolved = len(self.inputs) == 0
        self.is_dependent = self.check_for_input_dependency()
        self.is_random = self.check_for_random_dependency()
        self._build_cache = {}
        self.prebuild = False
        self.path = path
        self.id = id
        self.label = label
        # self.lattice = lattice
        # self.row_id = row_id
        # self.col_id = col_id 
        # self.el_id = el_id
        self.cell = cell
        self._seed_user_set = seed is not None
        if seed is None:
            import numpy as _np_auto
            self.seed = int(_np_auto.random.randint(10_000))
        else:
            self.seed = seed
            from numpy.random import seed as _np_seed
            _np_seed(seed)

    def __repr__(self) -> str:
        # Zeigt den Typ der Eingangsgeometrie (oder das verschachtelte Modul)
        child_repr = (
            f"ShapeModule({self.shape.operation}...)" 
            if isinstance(self.shape, ShapeModule) 
            else type(self.shape).__name__
        )
        # Formatiert die Argumente für die Anzeige
        args_str = f", args={self.args}" if self.args else ""
        return f"ShapeModule(op='{self.operation}', source={child_repr}{args_str})"
    
    def copy(self):
        result = ShapeModule(
            shape=self.shape,
            operation=self.operation,
            args=self.args.copy(),
            kwargs=self.kwargs.copy(),
            skeleton=self.skeleton,
            path=self.path.copy() if self.path else None,
            id=self.id,
            label=self.label,
            seed=self.seed,
        )
        result._seed_user_set = self._seed_user_set
        result.prebuild = self.prebuild
        return result

    def write_path(
            self, 
            path:list=None,
            door:int=0,
            ):
        if path is None:
            path = ()
        self.path = tuple(list(path) + [door])

        if isinstance(self.shape, (ShapeModule, SmartShape, SelectShape)):
            self.shape.write_path(path=self.path, door=0)

        for arg_index, arg in enumerate(self.args):
            if isinstance(arg, (ShapeModule, SmartShape, SelectShape)):
                arg.write_path(path=self.path, door=1 + arg_index)

        kw_start = 1 + len(self.args)
        for kw_index, value in enumerate(self.kwargs.values()):
            if isinstance(value, (ShapeModule, SmartShape, SelectShape)):
                value.write_path(path=self.path, door=kw_start + kw_index)

        return self
    
    def open_path(self, path:tuple=(0,)):
        if len(path) == 0:
            return self

        first = path[0]
        if first == 0:
            if isinstance(self.shape, (ShapeModule, SmartShape, SelectShape)):
                return self.shape.open_path(path[1:])
            raise ValueError(f"Path {path} does not resolve in shape")
        if 1 <= first <= len(self.args):
            target = self.args[first - 1]
            if isinstance(target, (ShapeModule, SmartShape, SelectShape)):
                return target.open_path(path[1:])
            if len(path) == 1:
                return target
            raise ValueError(f"Path {path} resolves to a non-module argument")
        kw_index = first - 1 - len(self.args)
        if kw_index < 0 or kw_index >= len(self.kwargs):
            raise ValueError(f"Path {path} does not exist in kwargs")
        key = list(self.kwargs.keys())[kw_index]
        target = self.kwargs[key]
        if isinstance(target, (ShapeModule, SmartShape, SelectShape)):
            return target.open_path(path[1:])
        if len(path) == 1:
            return target
        raise ValueError(f"Path {path} resolves to a non-module kwarg")

    # No `apply_on_params` here: it rebuilds dict arguments, so everything collected below this module landed in a throw-away copy.
    def exhibit_inputs(
            self, 
            collected_inputs: dict,
        ):

        if self.path is not None and len(self.inputs) > 0:
            collected_inputs[self.path] = self.inputs

        if isinstance(self.shape, (ShapeModule, SmartShape, SelectShape)):
            self.shape.exhibit_inputs(collected_inputs)

        for arg in self.args:
            if isinstance(arg, (ShapeModule, SmartShape, SelectShape)):
                arg.exhibit_inputs(collected_inputs)

        for value in self.kwargs.values():
            if isinstance(value, (ShapeModule, SmartShape, SelectShape)):
                value.exhibit_inputs(collected_inputs)

        return collected_inputs
                             
    def check_for_random_dependency(self, enforce:bool=False):
        from .smart_shape import _contains_randomizer
        if isinstance(self.shape, (ShapeModule, SmartShape, SelectShape)) and self.shape.is_random:
            return True
        if any(_contains_randomizer(v) for v in self.args) or any(_contains_randomizer(v) for v in self.kwargs.values()):
            return True
        for v in [*self.args, *self.kwargs.values()]:
            if isinstance(v, ShapeModule) and v.check_for_random_dependency():
                return True
            if isinstance(v, SmartShape) and v.is_random:
                return True
        return False

    def check_for_input_dependency(self, enforce:bool=False):
        from .smart_shape import _contains_reactive
        if isinstance(self.shape, (ShapeModule, SmartShape, SelectShape)) and self.shape.is_dependent:
            return True
        if any(_contains_reactive(v) for v in self.args) or any(_contains_reactive(v) for v in self.kwargs.values()):
            return True
        for v in [*self.args, *self.kwargs.values()]:
            if isinstance(v, ShapeModule) and v.check_for_input_dependency():
                return True
            if isinstance(v, SmartShape) and v.is_dependent:
                return True
        return False
    
    # def bind_to_lattice(self, lattice, row_id:int, col_id:int, el_id:int=0):
    #     self.lattice = lattice,
    #     self.row_id = row_id
    #     self.col_id = col_id
    #     self.el_id = el_id
    #     return self
    
    def random_shape(self, alternative_shape_list:list,rndmzr)->Union['ShapeModule','SmartShape',MultiPolygon,Polygon]:
        """Returns random shape based on randomizer"""
        return [self, *alternative_shape_list][int(rndmzr%(1+len(alternative_shape_list)))]
    
    def bind_to_cell(self, cell:Polygon):
        self.cell = cell
        return self

    def resolve_cell(self, context: 'Context' = None) -> 'ShapeModule':
        """Traverse the chain tree and resolve ``bind_to_cell`` operations
        without executing the full build pipeline.

        When a node with ``operation == 'bind_to_cell'`` is found, its first
        arg (the cell source) is built and stored on ``self.cell``.  The
        resolved cell is also propagated inward to ``self.shape`` so the
        inner chain knows which reference cell was supplied.

        Call this in :class:`PatternModule.__init__` *before* checking
        ``geom.cell is None``.

        Returns *self* for chaining.
        """
        if context is None:
            context = Context()

        # Recurse into inner shape first (depth-first) so any nested
        # bind_to_cell ops are resolved before we check this node.
        if isinstance(self.shape, ShapeModule):
            self.shape.resolve_cell(context)
            # Propagate a cell found in the inner chain upward
            if self.cell is None and self.shape.cell is not None:
                self.cell = self.shape.cell

        # Resolve this node if it is a bind_to_cell operation
        if self.operation == 'bind_to_cell' and self.args:
            cell_source = self.args[0]
            if isinstance(cell_source, (ShapeModule, SmartShape, SelectShape)):
                cell = cell_source.build(context)
            elif hasattr(cell_source, 'is_empty'):
                cell = cell_source  # already a shapely geometry
            else:
                cell = None

            if cell is not None and not getattr(cell, 'is_empty', True):
                self.bind_to_cell(cell)
                # Propagate inward so the inner shape also knows its cell
                if isinstance(self.shape, ShapeModule) and self.shape.cell is None:
                    self.shape.bind_to_cell(cell)

        return self

    def bind_skeleton(self, skeleton: Union['ShapeModule', Polygon, MultiPolygon]):
        """Bindet ein Skelett an das Modul, um es für Operationen wie 'lattice_project' verfügbar zu machen."""
        self.skeleton = skeleton
        return self  # Ermöglicht method chaining
    
    def bind_skeleton_guess(
            self, 
            progress: float = 0.15,
            hole_bias: float = 1,
            join_style: int = 2,
            mitre_limit: float = 5,
            resolution: int = 16,
            simplify_tolerance: float = 0.001,
            dist_factor: float = 0.9999
            ):
        """Generiert und bindet ein Skelett basierend auf der Eingangsgeometrie."""
        if self.skeleton is not None:
            print("Warning: Skeleton already bound. Overwriting with new guess.")
        input_geometry = (
            self.shape.build() 
            if isinstance(self.shape, ShapeModule) 
            else self.shape
        )
        self.skeleton = generate_skeleton_guess(
            input_geometry, 
            progress=progress, 
            hole_bias=hole_bias, 
            join_style=join_style, 
            mitre_limit=mitre_limit, 
            resolution=resolution, 
            simplify_tolerance=simplify_tolerance, 
            dist_factor=dist_factor
            )
        return self
    

    
    @apply_on_params(resolveRandomizer)
    def interpolate(
        self,
        progress: float = 1,
        join_style: int = 2,
        ext_easing: Any = [lambda x: x, lambda x: x][0],
        int_easing: Any = [lambda x: x, lambda x: x / 0.7][0],
        ext_max: float = None,
        int_max: float = None,
        context:dict=None,
        silent: bool = False
      ):
        """Interpoliert zwischen der Eingangsgeometrie und dem gebundenen Skelett."""
        if self.skeleton is None:
            self.bind_skeleton_guess()
        
        input_geometry = (
            self.shape.build(context) 
            if isinstance(self.shape, ShapeModule) 
            else self.shape
        )
        return interpolate_poly(
            body = input_geometry, 
            skeleton = self.skeleton, 
            progress = progress, 
            join_style = join_style,
            ext_easing = ext_easing,
            int_easing = int_easing,
            ext_max = ext_max,
            int_max = int_max,
            silent = silent,
            )

    @apply_on_params(resolveRandomizer)
    def to_uv(
            self, 
            cell:Polygon=None, 
            context:Union[Context,None]=None,
            proj_meth:Literal['auto', 'homography', 'radial', 'mvc', 'bounds']=['auto'][0], 
        ):
        self.cell = cell if cell else self.cell
        # print("type(cell)",type(cell),flush=True)
        # print(proj_meth,"type(self.shape)",type(self.shape),flush=True)
        # print("type(self.shape)",type(self.shape),flush=True)
        if type(self.shape) in [ShapeModule, SmartShape]:
            geom = self.shape.build(context)
        else:  
            geom = self.shape
        # print("type(geom)",type(geom),flush=True)
        self.uv = geom_to_uv(geom=geom, cell=self.cell, proj_meth=proj_meth) 
        return self
    
    
    def return_as_shape_module(self, obj:Union[ShapeModule, MultiPolygon, Polygon]):
        if isinstance(obj, ShapeModule):
            return obj
        result = ShapeModule(
            shape = obj,
            operation = None,
            args = [],
            kwargs = {},
            skeleton = self.skeleton,
            path = self.path,
            id = self.id,
            cell = self.cell,
            seed = self.seed,
        )
        result._seed_user_set = self._seed_user_set
        return result

    def build(self, context:Union[Context,None]=None, return_type=None):

        if context is None:
            context = Context()

        # =====================================================
        # RESOLVE INPUTS
        # =====================================================
        # `_realize_stat_or_channel` (not the older bare `ReactiveInput.realize_stat`) so a
        # Reactive/Optimizing ChannelBinding collected into `self.inputs` gets the same
        # input_path-indexed pre-resolution a raw ReactiveInput already did -- see the matching
        # fix on `self.inputs`' own collection above.
        from .smart_shape import _realize_stat_or_channel
        self_inputs = [
            _realize_stat_or_channel(
                inp,
                input_path=(getattr(context, 'current_cell_index', None), self.path, i),
                context=context,
                func=self.operation,
                kwarg=get_nth_arg_key(self.operation, i))
            for i, inp in enumerate(self.inputs)
        ]

        # =====================================================
        # BUILD CACHE KEY
        # Random elements must NOT be cached — their output depends on numpy
        # global random state which changes between PatternModule cells.
        # =====================================================
        # Reactive modules are skipped too: `self_inputs` only holds this module's OWN inputs, so one with a reactive
        # shape nested below it would otherwise reuse the first cell's geometry for every cell.
        cache_key = None
        if not self.is_random and not self.is_dependent:
            try:
                cache_key = (self.path, tuple(self_inputs))
            except TypeError:
                pass

        # =====================================================
        # CACHE HIT
        # =====================================================
        if cache_key is not None and cache_key in self._build_cache:
            if return_type:
                return self.return_as_shape_module(self._build_cache[cache_key])
            return self._build_cache[cache_key]

        # =====================================================
        # INJECT INPUTS INTO args / kwargs  (NO pop!)
        # =====================================================
        # BUG FIX: this used to only resolve bare ReactiveInput (via the pre-computed
        # `self_inputs`), passing a Randomizer/Calculation/ChannelBinding value straight through as
        # the live OBJECT itself into whatever consumes `args`/`kwargs` next -- e.g. a Calc-bound
        # Buffer distance chain op reached `SHAPE_OPERATIONS['buffer'](geom,
        # distance=<Calculation object>)`, crashing inside shapely/numpy with an opaque ufunc-
        # casting TypeError instead of a real number. `_resolve_value` (SmartShape's own arg
        # resolver -- same dispatch, reused rather than duplicated) recursively resolves
        # Randomizer/Calculation/ChannelBinding/ReactiveInput/list/dict uniformly; the ReactiveInput
        # case still just pops the next pre-resolved `self_inputs` entry, identical to before.
        from .smart_shape import _resolve_value
        input_iter = iter(self_inputs)

        args = [_resolve_value(v, context, input_iter) for v in self.args]

        kwargs = {k: _resolve_value(v, context, input_iter) for k, v in self.kwargs.items()}

        # =====================================================
        # PREBUILD HANDLING (KEEP YOUR EXISTING LOGIC)
        # =====================================================
        if self.prebuild:
            if self.path in context.prebuild:
                res = context.prebuild[self.path]

                if cache_key is not None:
                    self._build_cache[cache_key] = res
                if return_type:
                    return self.return_as_shape_module(res)
                return res

        # =====================================================
        # SHAPE RESOLUTION
        # =====================================================
        if isinstance(self.shape, ShapeModule):
            res = self.shape.build(context)
        elif isinstance(self.shape, SmartShape):
            res = self.shape.build(context)
        elif callable(self.shape):
            res = self.shape(*args, **kwargs)
        else:
            res = self.shape

        # =====================================================
        # OPERATION DISPATCH
        # Apply the operation (combine, transform, side-effect) to the
        # resolved geometry.  Without this the operation is silently ignored.
        # =====================================================
        if self.operation and self.operation != 'passthrough':
            # Build any ShapeModule/SmartShape args first (secondary inputs etc.)
            built_args = [
                a.build(context) if isinstance(a, (ShapeModule, SmartShape, SelectShape)) else a
                for a in args
            ]
            if hasattr(self, self.operation):
                # ShapeModule method: bind_to_cell, bind_skeleton, interpolate, …
                method = getattr(self, self.operation)
                op_result = method(*built_args, **kwargs)
                # Side-effect methods (bind_to_cell, bind_skeleton) return self —
                # geometry passes through unchanged.
                if op_result is not None and not isinstance(op_result, ShapeModule):
                    res = op_result
            elif self.operation in SHAPE_OPERATIONS:
                op_func = SHAPE_OPERATIONS[self.operation]
                if op_func:  # guard: some entries are placeholder empty strings
                    # Drop kwargs the function no longer accepts (e.g. a param removed
                    # from the frontend op definition after older chains/shapes were
                    # saved with it still set) instead of crashing on a stale key.
                    sig_params = inspect.signature(op_func).parameters
                    if not any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig_params.values()):
                        kwargs = {k: v for k, v in kwargs.items() if k in sig_params}
                    res = op_func(res, *built_args, **kwargs)

        # =====================================================
        # VALIDITY FIX
        # Mirrors the auto-buffer(0)-if-invalid fallback the simpler single-shot API routes
        # (/api/shapes/union, /api/shapes/skeleton, /api/subtract-hole, /api/shapes/transform,
        # /api/line/post-process) already apply on incoming geometry — this build path (chain
        # modules, and by extension pattern generation via PatternModule) had no such fallback
        # anywhere, so a self-intersecting shape (e.g. from a freehand draw) could silently
        # propagate invalid geometry through an operation chain. Only touches actual Shapely
        # geometry results — `res` can also be a list/dict/None/etc. depending on the operation.
        if hasattr(res, 'is_valid') and hasattr(res, 'buffer') and not res.is_valid:
            res = res.buffer(0)

        # =====================================================
        # STORE PREBUILD (KEEP EXISTING BEHAVIOR)
        # =====================================================
        if self.prebuild:
            context.prebuild[self.path] = res

        # =====================================================
        # CACHE STORE
        # =====================================================
        if cache_key is not None:
            self._build_cache[cache_key] = res

        if return_type:
            return self.return_as_shape_module(res)
        return res
    
    def build_components(self, context:dict):
        cell_idx = getattr(context, 'current_cell_index', None)
        if (
            (not hasattr(self, 'inputs')) or
            len(self.inputs)==0 or
            all([(cell_idx, self.path, i) in context.input_lookup for i, input in enumerate(self.inputs)])
            ):
            resolved_inputs = [context.input_lookup[(cell_idx, self.path, i)] for i, input in enumerate(self.inputs)]
            moduleWithBuildComponents = ShapeModule(
                shape = self.shape.build(context) if isinstance(self.shape, ShapeModule) else self.shape,
                operation = self.operation,
                args = [arg.build(context) if i==0 and isinstance(arg, ShapeModule) else arg for i,arg in enumerate(self.args)],
                kwargs = self.kwargs,
                skeleton = self.skeleton,
            )
            return moduleWithBuildComponents
        else: 
            return self
    
    def build_static(self, contex_dict):
        """
        builds the non-random and non-reactive compoents 

        """
        static = self.copy()
        if not static.is_dependent and not static.is_random:
            prebuild = contex_dict.get('prebuild', {})
            if static.path in prebuild:
                return prebuild[static.path]
            return static.build(context=contex_dict, return_type=ShapeModule)

        if isinstance(static.shape, (ShapeModule, SmartShape, SelectShape)):
            static.shape = static.shape.build_static(contex_dict)
        if len(static.args) > 0 and isinstance(static.args[0], (ShapeModule, SmartShape, SelectShape)):
            static.args[0] = static.args[0].build_static(contex_dict)
        return static