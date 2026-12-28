
from typing import Union, List, Any, Callable, Literal
import random
import copy
import math
from ...func_interface import apply_param_type
import json
import numpy as np
from scipy.optimize import differential_evolution
from ..progress_easing import PROGRESS_EASING_FUNCTIONS
from ..param_preparation import cycle_list

class InputLayer:
    def __init__(
        self,
        id: int,
        name: str,
        geometry: list[tuple[float, float]] = None,
        layer_type: str = 'pixel',
        func=lambda x: x,
        anchor: tuple[float, float] = (0.0, 0.0),
        resolution: tuple[float, float] = (1.0, 1.0),
        pixels=None,  # numpy array (H, W, 3) normalised 0-1
    ):
        self.id = id
        self.name = name
        self.geometry = geometry if geometry is not None else []
        self.layer_type = layer_type
        self.anchor = anchor
        self.resolution = resolution
        self.func = func
        self.pixels = pixels



# ============================
# ADD THIS NEAR ReactiveInput
# ============================


REACTIVE_INPUT_GEO_REF = ['cell','self']
REACTIVE_INPUT_REL = ['pixel','index','coords', 'shape','self']
REACTIVE_INPUT_SUBTYPES = [
                'unit','rgb',
                'row_col_index', 'row_index', 'col_index', 'cell_index',
                'xy', 'x', 'y',
                'intersection', 'difference']

class ReactiveInput:
    def __init__(
            self,
            rel:str=REACTIVE_INPUT_REL[0],
            subtype:str=REACTIVE_INPUT_SUBTYPES[0],
            geo_ref:str=REACTIVE_INPUT_GEO_REF[0],
            layer_id:Union[str,int]=None,
            color:list=None,
            progress:int=1.0,
            geo_mod:list=[],
            anchor:tuple[Union[float,int]]=(0,0),
            default:float=0.5,
            res_order:float=1.0,
            kwargs:dict={},
            start_val:float=0,
            factor:float=1.0,
            easing_fun:str='linear',
            easing_kwargs:dict={'lowerbound':0.0, 'upperbound':1.0},
            warp:Union[dict,None]=None,
            ):
        self.geo_ref = geo_ref
        self.rel = rel
        self.subtype = subtype
        self.layer_id = layer_id
        self.color = color
        self.progress = progress
        self.geo_mod = geo_mod
        self.anchor = anchor
        self.default = default
        self.res_order = res_order
        self.kwargs = kwargs or {}
        self.easing_fun:str = easing_fun
        self.easing_kwargs = easing_kwargs
        self.start_val = start_val
        self.factor = factor
        # Direct ask: "the warped pattern elements to read out from the image layer the
        # brightness... at the location where the Warped element is not where it would be in the
        # rigid lattice" -- when set, `PatternModule._resolve_input_value` warps `geom` through
        # THIS height map (`pattern_projection.py`'s `warp_shapely_geometry`, the exact same math
        # `ext_warp_height_map` uses) BEFORE measuring anything against it, for EVERY `rel` kind
        # (pixel/coords/shape all read the same, now-warped, geometry) -- not a separate feature
        # per rel type. `None` (default) preserves the original rigid-position sampling exactly,
        # so this is purely opt-in. Shape: {layer_id, focal_distance?, camera_x/y/z?,
        # camera_dir_x/y/z?, reference_height?, max_segment_length?, blend_mode?} -- same field
        # names as `ext_warp_height_map`'s own kwargs, deliberately, so both places document
        # identically and a frontend UI can share one params sub-form for both.
        self.warp = warp or None

    def _get_identity_tuple(self):
        """Erzeugt eine serialisierbare Repräsentation des Zustands."""
        # Wir konvertieren alles in einen JSON-String, um 
        # Listen/Dicts vergleichbar zu machen (inkl. Sortierung der Keys).
        state = { 
            "geo_ref": self.geo_ref,
            "rel": self.rel,
            "subtype": self.subtype,
            "layer_id": self.layer_id,
            "progress": self.progress,
            "geo_mod": self.geo_mod,
            # "default": self.default,
            "res_order": self.res_order,
            "progress": self.progress,
            "kwargs": self.kwargs,
            "warp": self.warp,
            # "easing_fun": self.easing_fun,
            # "easing_kwargs": self.easing_kwargs,
        }
        return json.dumps(state, sort_keys=True, default=str)

    def __hash__(self):
        """Ermöglicht die Verwendung als Key in Dicts/Sets."""
        return hash(self._get_identity_tuple())

    def __eq__(self, other):
        """Prüft auf inhaltliche Gleichheit zweier Instanzen."""
        if not isinstance(other, ReactiveInput):
            return False
        return self._get_identity_tuple() == other._get_identity_tuple()

    def __repr__(self):
        """Lesbare Darstellung für Debugging."""
        return f"ReactiveInput(op='{self.geo_ref}',)"
    
    def realize(self, input_path:tuple[list,int], context:dict, func:callable, kwarg:str) -> any:
        zonal_stat = context.input_lookup.get(input_path, self.default)
        easing_fun = PROGRESS_EASING_FUNCTIONS[self.easing_fun]
        return apply_param_type(self.start_val + self.factor * easing_fun(zonal_stat, **self.easing_kwargs), func, kwarg)
    
    @staticmethod
    def realize_stat(self, input_path:tuple[list,int], context:dict, func:callable, kwarg:str) -> any:
        if not isinstance(self, ReactiveInput): 
            print('real_not reactive',self,flush=True)
            return self
        res = self.realize(input_path=input_path, context=context, func=func, kwarg=kwarg)
        print('realize_stat',res,flush=True)
        return res
    
    @staticmethod
    def use(realized_inputs:list[any]) -> any:
        return realized_inputs.pop(0)
        
    

class OptimizingInput(ReactiveInput):
    def __init__(self, *args, optimization=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.optimization = optimization or {}

    def optimize(self, full_key, pattern, context):
        """
        full_key = (cell_index, fe_id, path, input_index)

        Optimizer-engine upgrade: replaces the old blind `random.uniform` bounded-random-search
        loop with `scipy.optimize.differential_evolution` (same rationale/approach as
        `channels.py::resolve_optimizing_channel`) -- the per-cell deterministic reseed below is
        UNCHANGED (still reseeds the ambient numpy RNG to the same pre-assigned per-cell seed
        before every trial build), only the search algorithm around it changed.
        """
        n, fe_id, path, input_index = full_key
        cell = pattern._cells_flat[n]

        opt = self.optimization
        max_iter = opt.get("max_iter", 10)
        bounds = opt.get("param_bounds", (0.0, 1.0))

        face_element = pattern.face_elements[fe_id]

        def score_candidate(x) -> float:
            candidate = float(x[0])

            # Reseed the ambient numpy RNG to the pre-assigned seed for this cell before every
            # trial build (same fix/rationale as resolve_optimizing_channel in channels.py):
            # every candidate scored within this one optimize() call must see IDENTICAL ambient
            # randomness, so only `candidate` differs between trials, not leftover RNG state.
            if hasattr(pattern, 'trial_reseed_for_cell'):
                np.random.seed(pattern.trial_reseed_for_cell(n))

            # --- IMPORTANT: local context copy ---
            local_context = copy.copy(context)
            local_context['input_lookup'] = context.input_lookup.copy()
            local_context['current_cell_index'] = n

            local_context['input_lookup'][(n, path, input_index)] = candidate

            geom = face_element.build(local_context)

            if geom is None or geom.is_empty:
                return 1e12  # same finite "invalid candidate" sentinel as channels.py

            return pattern._evaluate_color_score(cell, geom, self)

        popsize = 15
        de_maxiter = max(1, max_iter // popsize)
        de_kwargs = dict(maxiter=de_maxiter, popsize=popsize, polish=True, tol=1e-6,
                          updating='deferred')
        if hasattr(pattern, 'trial_reseed_for_cell'):
            de_kwargs['seed'] = pattern.trial_reseed_for_cell(n)

        result = differential_evolution(score_candidate, [tuple(bounds)], **de_kwargs)
        return float(result.x[0])


SAFE_FUNCTIONS = {
    "sin": math.sin,
    "cos": math.cos,
    "tan": math.tan,
    "log": math.log,
    "exp": math.exp,
    "round": round
}


class SeqCalc(list):
    """List wrapper used inside Calc expressions (ROADMAP: "Calc function should work on
    lists") so `seq1 + seq2` etc. do elementwise arithmetic with cycling instead of plain
    Python list concatenation/errors. `seq1 + seq2` cycles the shorter sequence up to the
    longer's length (via the existing `cycle_list` helper) before combining elementwise;
    `seq1 ** 2` (a list op a scalar) broadcasts the scalar across every element. Slicing
    (`seq1[2:4]`) falls through to plain `list.__getitem__`, already elementwise-correct."""
    def _binop(self, other, op):
        if isinstance(other, (list, tuple, np.ndarray)):
            other = list(other)
            n = max(len(self), len(other))
            a = cycle_list(list(self), n) if len(self) else list(self)
            b = cycle_list(other, n) if len(other) else other
            return SeqCalc(op(x, y) for x, y in zip(a, b))
        return SeqCalc(op(x, other) for x in self)

    def _rbinop(self, other, op):
        return self._binop(other, lambda x, y: op(y, x))

    def __add__(self, other): return self._binop(other, lambda x, y: x + y)
    def __radd__(self, other): return self._rbinop(other, lambda x, y: x + y)
    def __sub__(self, other): return self._binop(other, lambda x, y: x - y)
    def __rsub__(self, other): return self._rbinop(other, lambda x, y: x - y)
    def __mul__(self, other): return self._binop(other, lambda x, y: x * y)
    def __rmul__(self, other): return self._rbinop(other, lambda x, y: x * y)
    def __truediv__(self, other): return self._binop(other, lambda x, y: x / y)
    def __rtruediv__(self, other): return self._rbinop(other, lambda x, y: x / y)
    def __pow__(self, other): return self._binop(other, lambda x, y: x ** y)
    def __rpow__(self, other): return self._rbinop(other, lambda x, y: x ** y)

    def __getitem__(self, key):
        result = list.__getitem__(self, key)
        return SeqCalc(result) if isinstance(key, slice) else result


class Calculation:
    def __init__(self, tokens):
        self.tokens = tokens
        self.randomizers = []
        self.reactiveInputs = []
        self.sequences = []
        self.calculations = []

        self.fct = lambda ctx={}: self.evaluate(ctx)

    # ---------------------
    # MAIN EVALUATION
    # ---------------------
    def evaluate(self, context):
        expr, local_ns = self.build_expr(context)
        ns = {**SAFE_FUNCTIONS, **local_ns}
        result = eval(expr, {"__builtins__": None}, ns)
        return list(result) if isinstance(result, SeqCalc) else result

    # ---------------------
    # TOKEN RESOLUTION
    # ---------------------
    def resolve_token(self, token, context):
        mode = token.get("mode", "static")
        value = token["value"]

        # A `type: 'variable'` token (frontend: CalcPicker's free-text "variable" quick-add,
        # e.g. typing `seed`) in 'static' mode holds a bare identifier string rather than a
        # literal — resolve known variable names against `context` before falling through to
        # the generic static/random/reactive/calc dispatch below. Unrecognized names fall
        # through unchanged (existing behavior: embedded as a raw identifier in the eval'd
        # expression string, which only works if SAFE_FUNCTIONS/eval-namespace defines it).
        if token.get("type") == "variable" and mode == "static" and isinstance(value, str):
            resolved = self.resolve_variable(value, context)
            if resolved is not None:
                return resolved

        if mode == "static":
            return value

        if mode == "random":
            return self.resolve_randomizer(value, context)

        if mode == "reactive":
            return self.resolve_reactive(value, context)

        if mode == "channel":
            # value is a ChannelBinding by this point (apply_classes recurses into a token's own `value` field): the channel's value with
            # the binding's own transform. A reactive channel needs a pattern cell, so outside one its default stands in.
            if hasattr(value, 'resolve'):
                try:
                    return value.resolve(context=context)
                except Exception:
                    d = getattr(value, 'default', None)
                    return 0.0 if d is None else d
            return value

        if mode == "calc":
            # value is a nested Calculation instance by this point (api.py's apply_classes()
            # recurses into a token's own `value` field the same way it does everywhere else,
            # so a {__calculation__: true, ...} dict here has already become a real Calculation).
            return value.evaluate(context) if isinstance(value, Calculation) else value

        return value

    def build_expr(self, context):
        # List-valued tokens (a `seq1=[1,2,3,4,5]` variable, or a Randomizer/Sequence that
        # resolved to a list) can't be safely str()-embedded into the expression text --
        # str([1,2,3]) round-trips fine as a *literal*, but then `seq1+seq2` would eval as
        # plain Python list concatenation, and `seq1**2` would raise (lists don't support **).
        # Bind those as real objects (wrapped in SeqCalc for elementwise+cycling arithmetic) in
        # a local eval namespace instead, referenced from the expression by a generated name.
        expr = ""
        local_ns = {}
        for i, t in enumerate(self.tokens):
            val = self.resolve_token(t, context)

            if t["type"] == "operator":
                if val == "^": val = "**"
                expr += str(val)
            elif isinstance(val, (list, tuple, np.ndarray)):
                name = f"_seq{i}"
                local_ns[name] = SeqCalc(val)
                expr += name
            else:
                expr += str(val)

        return expr, local_ns

    # ---------------------
    # RESOLVERS
    # ---------------------
    def resolve_randomizer(self, rv, context=None):
        # By the time a Calc token reaches here, api.py's apply_classes() has already turned
        # the raw {__type__: "RandomizerUniform", ...} dict into a real Randomizer instance
        # (same conversion ShapeModule kwargs go through). Just run it — its own .seed (set
        # per-instance, e.g. "shape's own random seed") is honored by Randomizer.run/set_seed.
        from .randomizer import resolveRandomizer
        return resolveRandomizer(rv, context=context)

    def resolve_reactive(self, rv, context):
        # rv is a real ReactiveInput instance by this point (see resolve_randomizer's note).
        # Proper resolution needs a per-cell input_path (path, input_index) that Calculation
        # doesn't currently receive — same gap as PatternModule's per-cell collision bug
        # (roadmap 0.8). Falls back to the ReactiveInput's own configured default rather than
        # crashing or silently returning 0.
        if isinstance(rv, ReactiveInput):
            return rv.default
        return context.get(str(rv), 0) if hasattr(context, 'get') else 0

    def resolve_variable(self, name, context):
        """Resolve a known `type: 'variable'` token name against the current build context.

        Currently supports:
          'seed' -> the .seed of the SmartShape/SelectShape currently resolving its OWN
                    args (threaded onto context.current_shape_seed by SmartShape.build()/
                    SelectShape.build() right before they resolve their own args/selector via
                    _resolve_value(), which is where Calculation.evaluate() gets called for a
                    Calc nested inside that same shape's params). Lets an expression like
                    `seed + row_col_index` reference "this shape's own random seed".

        Returns None for anything else so callers fall back to prior behavior (the raw
        string is embedded as-is in the eval'd expression).
        """
        if name == "seed":
            seed = getattr(context, "current_shape_seed", None) if context is not None else None
            return seed if seed is not None else 0
        return None

    def resolve_sequence(self, seq):
        return np.array(seq)

    def resolve_nested(self, context):
        return context