"""channels.py -- ROADMAP item 41: the shared-channel rearchitecture for Randomizer/Reactive/
Optimizing/Manual inputs. Full design writeup (schema rationale, precedent, decisions) lives in
react-with-flask/ROADMAP.md's item #41 entry -- this module is the concrete implementation of
that design, kept as close to it as possible so the two stay readable side by side.

A Channel is a named, shareable VALUE SOURCE (a Randomizer, a Reactive lookup, an Optimizing
search, or a plain manual scalar) with no notion of how any one param consumes it. A
ChannelBinding is what a single param actually stores: a reference to a channel plus that
param's OWN start_val/factor/easing_fun/easing_kwargs/default/res_order -- the same fields
ReactiveInput already had (inputs.py), just now also driving Random/Optimizing channels, not
only Reactive ones.
"""

import math
import time
from typing import Literal, Optional, Union

import numpy as np
from scipy.optimize import differential_evolution, linear_sum_assignment
from shapely.geometry import Point

from .randomizer import (
    Randomizer, RandomizerBool, RandomizerChoice, RandomizerUniform, RandomizerRandint,
    RandomizerIntStep, resolveRandomizer,
)
from .inputs import ReactiveInput, SAFE_FUNCTIONS, SeqCalc, Calculation
from .shape_operations import (
    ext_intersection, ext_union, ext_difference, ext_symmetric_difference,
)
from ..progress_easing import PROGRESS_EASING_FUNCTIONS, normalize_progress
from ...func_interface import apply_param_type


ChannelKind = Literal['random', 'reactive', 'optimizing', 'manual', 'calc', 'manual_color']


class Channel:
    def __init__(self, id: str, name: str, kind: ChannelKind):
        self.id = id
        self.name = name
        self.kind = kind


class RandomChannel(Channel):
    def __init__(self, id: str, name: str, distribution: Randomizer):
        super().__init__(id, name, 'random')
        self.distribution = distribution


class ReactiveChannel(Channel):
    """Wraps everything ReactiveInput carries EXCEPT start_val/factor/easing_fun/easing_kwargs/
    default/res_order, which live on the ChannelBinding instead (see module docstring). `source`
    is a plain ReactiveInput built with placeholder/default values for the fields that moved --
    reusing ReactiveInput.realize()'s own resolution logic rather than duplicating it."""
    def __init__(self, id: str, name: str, source: ReactiveInput):
        super().__init__(id, name, 'reactive')
        self.source = source


class CalcChannel(Channel):
    """A Calc expression (CalcPicker.tsx's CalculationValue) as a shareable channel -- the same
    reasoning as ReactiveChannel: the expression/tokens live here, this channel's binding still
    gets its own start_val/factor/easing on top. No natural bounds exist for an arbitrary
    expression's output, so the default binding uses easing_fun='none' (plain passthrough), same
    as Normal/Manual/Optimizing."""
    def __init__(self, id: str, name: str, calculation: Calculation):
        super().__init__(id, name, 'calc')
        self.calculation = calculation


BoundsSpec = Union[tuple[float, float], list[tuple[float, float]]]


class OptimizerRange(Channel):
    """Optimizer-engine upgrade (ROADMAP #41 follow-on): the search DOMAIN + BUDGET half of what
    used to be one bundled `OptimizingChannel`. The scoring half is now a separate, reusable
    `PenaltyFun` (below), combined via the same Calc-style safe-eval mechanism `Calculation`
    already uses (see `evaluate_penalty_fun`) -- an `OptimizerRange` just names WHICH PenaltyFun
    (by id) or, for backward compatibility, still carries a plain inline `objective_expr` string
    exactly as before (a "PenaltyFun referencing nothing else", per the design spec).

    `bounds` is a `tuple[float,float]` (today's only real caller: single-scalar search) OR a
    `list[tuple[float,float]]` (joint multi-parameter search domain) -- the union is supported now
    at the schema/search level so a future multi-parameter optimizer doesn't need a second wire
    migration, even though `resolve_optimizing_channel`'s only caller today still drives the
    scalar case. `wall_clock_budget` (seconds, optional) is new: a soft real-time cap alongside
    `max_iter`, honored by `resolve_optimizing_channel`'s differential_evolution search via a
    callback (see below) -- whichever limit is hit first stops the search, keeping the best
    candidate found so far (not an error, not a partial/None result).

    Kept as `OptimizingChannel = OptimizerRange` (alias below) since `kind='optimizing'` and every
    existing wire/dispatch path keys off that string, not the Python class name."""
    def __init__(self, id: str, name: str, bounds: BoundsSpec, max_iter: int,
                 mode: Literal['minimize', 'maximize', 'min_abs_diff'],
                 objective_expr: Optional[str] = None, target: Optional[float] = None,
                 reference_shape_ids: Optional[list] = None,
                 wall_clock_budget: Optional[float] = None,
                 penalty_fun_id: Optional[str] = None):
        super().__init__(id, name, 'optimizing')
        self.bounds = bounds
        self.max_iter = max_iter
        self.mode = mode
        # Backward compat: a plain inline expression still works exactly as it did pre-upgrade
        # (see _eval_objective / resolve_optimizing_channel) when no penalty_fun_id is given.
        self.objective_expr = objective_expr
        self.target = target
        self.reference_shape_ids = reference_shape_ids or []
        self.wall_clock_budget = wall_clock_budget
        # NEW: reference to a reusable, independently-defined PenaltyFun (see class below),
        # looked up in the module-level penalty-fun registry at resolve time. Wins over
        # `objective_expr` when both are set.
        self.penalty_fun_id = penalty_fun_id


# Old name kept as an alias -- every existing caller/dispatch keys off `kind == 'optimizing'`,
# not this Python class name, so this is purely for readability at call sites that haven't been
# touched by this phase.
OptimizingChannel = OptimizerRange


class PenaltyFun:
    """A REUSABLE, independently-defined scoring term (ROADMAP #41 optimizer-engine upgrade) --
    NOT owned by any one OptimizerRange, referenceable by several (by `id`, via a registry dict
    mirroring the existing `channels_by_id` pattern -- see `_current_penalty_funs_registry` /
    `set_current_penalty_funs_registry` below).

    `expr` is a Calc-style safe expression (same SAFE_FUNCTIONS sandbox `Calculation`/
    `_eval_objective` already use), evaluated against `_measure_quantities`'s named quantities
    (`area`, `perimeter`, `{label}_centroid_dist`, ...) PLUS, for every `(local_name -> other
    PenaltyFun id)` pair in `uses`, that other PenaltyFun's own (weighted) resolved value bound
    under `local_name`. This is how several PenaltyFuns COMBINE into one composite score --
    exactly the existing Calculation/Calc idea (a safe expression whose tokens/variables resolve
    to other named things) generalized to reference sibling PenaltyFuns instead of only raw
    geometry quantities; it deliberately reuses that same eval-over-a-namespace mechanism rather
    than inventing a second combination mechanism. (`Calculation` itself needs a full build
    `Context` object for its token-tree format, which doesn't exist during a bare
    optimizer-candidate scoring pass -- reusing its underlying SAFE_FUNCTIONS-sandboxed-string-eval
    approach, the same one `_eval_objective` already used pre-upgrade, keeps this composable
    without requiring a synthetic Context.)

    A `PenaltyFun` with an empty `uses` is exactly today's plain `objective_expr` mechanism --
    the generalization is additive, not a breaking rewrite."""
    def __init__(self, id: str, name: str, expr: str, weight: float = 1.0,
                 uses: Optional[dict[str, str]] = None):
        self.id = id
        self.name = name
        self.expr = expr
        self.weight = weight
        self.uses = uses or {}  # {local_name_used_in_expr: other_penalty_fun_id}


def penalty_fun_from_dict(d: dict) -> PenaltyFun:
    """Deserialize a plain dict (mirrors a future types.ts PenaltyFun) into a real PenaltyFun --
    same dispatch-free style as ManualChannel/ManualColorChannel (no `kind` needed, only one
    shape)."""
    return PenaltyFun(d['id'], d['name'], d['expr'], weight=d.get('weight', 1.0),
                       uses=d.get('uses', {}))


# Module-level registry, mirroring pattern_module.py's `_current_channels_registry` /
# `set_current_channels_registry` -- resolve_optimizing_channel's external signature (B3) can't
# grow a new `penalty_funs_by_id` parameter (every existing caller must keep working unchanged),
# so a PenaltyFun referenced by id is looked up here instead, populated once per request the same
# way the channels registry already is.
_current_penalty_funs_registry: dict = {}


def set_current_penalty_funs_registry(penalty_funs: dict) -> None:
    global _current_penalty_funs_registry
    _current_penalty_funs_registry = penalty_funs or {}


# ROADMAP ("Optimizing channel's reference-shape comparison is fully stubbed, not just missing
# UI"): mirrors `_current_penalty_funs_registry` above -- `OptimizingChannel.reference_shape_ids`
# names real canvas shapes by id, but nothing populated their actual geometry anywhere for
# `resolve_optimizing_channel` to measure against. Populated once per request (api.py's
# `set_current_reference_geoms_registry_from_request`, called at the same route call sites as the
# channels/penalty-funs registries), keyed by raw shape id, values are already-built Shapely
# geometries (api.py converts the wire rings before storing here, so this module never needs to
# know about the frontend's ShapeRings format).
_current_reference_geoms_registry: dict = {}


def set_current_reference_geoms_registry(geoms: dict) -> None:
    global _current_reference_geoms_registry
    _current_reference_geoms_registry = geoms or {}


def _sanitize_ref_label(shape_id: str) -> str:
    """A shape id (e.g. "1788511002533_1") isn't a valid Python identifier on its own (often
    starts with a digit) -- `_measure_quantities`'s quantity names (`{label}_centroid_dist`, ...)
    need to be real `eval`-parseable names inside an objective expression. Deterministic, no
    frontend/backend naming-convention duplication needed: prefix + replace every non-alnum
    character with `_`."""
    safe = ''.join(c if c.isalnum() else '_' for c in str(shape_id))
    return f'ref_{safe}'


def _build_reference_geoms(channel: 'OptimizerRange') -> dict:
    """Resolves `channel.reference_shape_ids` against `_current_reference_geoms_registry` into the
    `{label: geom}` dict `_measure_quantities` expects -- a dangling id (not in the registry, e.g.
    the request simply didn't send that shape's geometry) is silently skipped, same "degrade
    gracefully, never error" convention every other channel-registry lookup in this app already
    follows (see `resolve_group_color_rule`'s own dangling-reference handling)."""
    geoms = {}
    for shape_id in channel.reference_shape_ids:
        geom = _current_reference_geoms_registry.get(shape_id)
        if geom is not None:
            geoms[_sanitize_ref_label(shape_id)] = geom
    return geoms


def evaluate_penalty_fun(fun: PenaltyFun, quantities: dict, penalty_funs_by_id: dict,
                          _visited: Optional[frozenset] = None) -> float:
    """Evaluate one PenaltyFun's own (UNweighted) expression value, resolving any sibling
    PenaltyFuns it `uses` (bound into its expression namespace under their local name, each
    pre-multiplied by ITS OWN weight -- so an expr like `shape_area + 0.5*roundness` composes
    naturally). `penalty_funs_by_id` entries may be raw dicts (deserialized lazily, same
    caching-in-place convention as `channel_binding_from_dict`)."""
    _visited = _visited or frozenset()
    if fun.id in _visited:
        raise ValueError(f"Cyclic PenaltyFun reference detected at {fun.id!r}")
    _visited = _visited | {fun.id}

    ns = {**SAFE_FUNCTIONS, **quantities}
    for local_name, ref_id in fun.uses.items():
        ref = penalty_funs_by_id[ref_id]
        if isinstance(ref, dict):
            ref = penalty_fun_from_dict(ref)
            penalty_funs_by_id[ref_id] = ref
        ns[local_name] = ref.weight * evaluate_penalty_fun(ref, quantities, penalty_funs_by_id, _visited)

    return float(eval(fun.expr, {"__builtins__": None}, ns))


def resolve_discrete_assignment(cost_matrix) -> list[int]:
    """Exact assignment via the Hungarian algorithm (scipy.optimize.linear_sum_assignment). Pure,
    testable independent of any Channel machinery -- a DIFFERENT resolution path from the
    continuous OptimizerRange/differential_evolution search above, for the "assign N discrete
    values (e.g. colors) to N slots minimizing total cost" case (e.g. distinct-color group
    assignment).

    `cost_matrix` -- array-like, shape (n_slots, n_candidates), `cost_matrix[i][j]` = cost of
    assigning candidate `j` to slot `i`. Returns a list of length `n_slots`, `result[i]` =
    candidate index assigned to slot `i`, minimizing total assigned cost.

    Wired into `resolve_group_color_rule` via `rule['mode'] == 'exact_assignment'` -- see that
    function's docstring / api/CLAUDE.md for the cost function used and its limitations."""
    cost_matrix = np.asarray(cost_matrix, dtype=float)
    row_ind, col_ind = linear_sum_assignment(cost_matrix)
    result = [0] * cost_matrix.shape[0]
    for r, c in zip(row_ind, col_ind):
        result[r] = int(c)
    return result


class ManualChannel(Channel):
    """A value the user sets by hand. What it may be is one of: any number in [min, max] (default); multiples of `step` from `min` (up to
    `max`); one of an explicit list of numbers (`values`); or one of a list of texts (`choices`: `value` is then the index of the chosen
    text and the channel yields the text itself, for text parameters)."""
    def __init__(self, id: str, name: str, value: float, min: float, max: float, default: Optional[float] = None,
                 step: Optional[float] = None, values: Optional[list] = None, choices: Optional[list] = None):
        super().__init__(id, name, 'manual')
        self.value = value
        self.min = min
        self.max = max
        self.step = step if step and step > 0 else None
        self.values = [float(v) for v in values] if values else None
        self.choices = [str(c) for c in choices] if choices else None
        # Tracked separately from `value` (live, whatever the slider currently shows) so a future
        # "reset" action has a real baseline to return to -- not wired to any UI action yet
        # (deferred), just stored for now.
        self.default = default if default is not None else value

    def admissible_value(self) -> float:
        """`value` brought to what the channel allows: the nearest listed value, the nearest multiple of `step`, or just clamped to the range."""
        v = float(self.value)
        if self.choices:
            return float(min(max(int(round(v)), 0), len(self.choices) - 1))
        if self.values:
            return min(self.values, key=lambda x: abs(x - v))
        lo, hi = float(self.min), float(self.max)
        if self.step:
            v = lo + round((v - lo) / self.step) * self.step
        return min(max(v, lo), hi)

    def choice(self) -> Optional[str]:
        return self.choices[int(self.admissible_value())] if self.choices else None


class ManualColorChannel(Channel):
    """Phase 5 (per-polygon color/optimization architecture): a color-typed sibling of
    ManualChannel. `ManualChannel.value`/min/max are explicitly float-typed already (see class
    docstring precedent), so rather than overload that numeric meaning, a color literal gets its
    own tiny Channel subclass -- `value` is a hex string, no min/max/default needed since there's
    no numeric transform to reproduce. `ChannelBinding.resolve()` special-cases 'manual_color' to
    return `channel.value` directly (no _apply_transform -- that pipeline is numeric-only)."""
    def __init__(self, id: str, name: str, value: str):
        super().__init__(id, name, 'manual_color')
        self.value = value


def channel_from_dict(d: dict) -> Channel:
    """Deserialize a plain dict (as sent by the frontend -- mirrors types.ts's AnyChannel) into a
    real Channel instance. Dispatches on `kind`, the same field name the frontend type union uses."""
    kind = d.get('kind')
    if kind == 'random':
        import api.api as _api  # local import: avoids a hard api.py<->channels.py import cycle
        distribution = _api._build_randomizer_instance(d['distribution'])
        return RandomChannel(d['id'], d['name'], distribution)
    if kind == 'reactive':
        src = d['source']
        source = ReactiveInput(
            rel=src.get('rel', 'pixel'), subtype=src.get('subtype', 'unit'),
            geo_ref=src.get('geo_ref', 'cell'), layer_id=src.get('layer_id'),
            color=src.get('color'), progress=src.get('progress', 1.0),
            geo_mod=src.get('geo_mod', []), anchor=tuple(src.get('anchor', (0, 0))),
            kwargs=src.get('kwargs', {}),
        )
        return ReactiveChannel(d['id'], d['name'], source)
    if kind == 'optimizing':
        raw_bounds = d['bounds']
        # BoundsSpec union: [lo, hi] (scalar) vs [[lo, hi], [lo, hi], ...] (joint multi-param,
        # no real caller yet but supported at the schema level -- see OptimizerRange docstring).
        if raw_bounds and isinstance(raw_bounds[0], (list, tuple)):
            bounds = [tuple(b) for b in raw_bounds]
        else:
            bounds = tuple(raw_bounds)
        return OptimizerRange(
            d['id'], d['name'], bounds, d['max_iter'], d['mode'],
            objective_expr=d.get('objectiveExpr'), target=d.get('target'),
            reference_shape_ids=d.get('referenceShapeIds', []),
            wall_clock_budget=d.get('wallClockBudget'),
            penalty_fun_id=d.get('penaltyFunId'),
        )
    if kind == 'manual':
        return ManualChannel(d['id'], d['name'], d['value'], d['min'], d['max'], default=d.get('default'),
                             step=d.get('step'), values=d.get('values'), choices=d.get('choices'))
    if kind == 'manual_color':
        return ManualColorChannel(d['id'], d['name'], d['value'])
    if kind == 'calc':
        import api.api as _api  # same local-import pattern as the 'random' branch above
        tokens = [_api.apply_classes(t) for t in d.get('calculation', {}).get('tokens', [])]
        return CalcChannel(d['id'], d['name'], Calculation(tokens))
    raise ValueError(f"Unknown channel kind: {kind!r}")


def channel_binding_from_dict(d: dict, channels_by_id: dict) -> 'ChannelBinding':
    """Deserialize a {'__channelBinding__': True, 'channelId': ..., ...} dict (the frontend's
    ChannelBinding shape) into a real ChannelBinding, resolving `channelId` against
    `channels_by_id` -- a {id: dict-or-Channel} map, e.g. the current project's channel registry.
    Channel dicts are converted and cached back into `channels_by_id` in place on first use, so
    repeated bindings to the same channel within one request don't re-deserialize it."""
    channel_id = d['channelId']
    channel = channels_by_id.get(channel_id)
    if channel is None:
        raise ValueError(f"ChannelBinding references unknown channelId: {channel_id!r}")
    if isinstance(channel, dict):
        channel = channel_from_dict(channel)
        channels_by_id[channel_id] = channel
    return ChannelBinding(
        channel,
        start_val=d.get('start_val', 0.0),
        factor=d.get('factor', 1.0),
        easing_fun=d.get('easing_fun', 'linear'),
        easing_kwargs=d.get('easing_kwargs', {'lowerbound': 0.0, 'upperbound': 1.0}),
        default=d.get('default'),
        res_order=d.get('res_order', 1.0),
    )


# ---------------------------------------------------------------------------
# Bool/Choice numeric encode/decode -- see ROADMAP #41: both get treated as
# numeric channels (bool -> {0,1}, choice -> index in [0, n_choices-1]) so they
# go through the SAME start_val/factor/easing pipeline as any other Random
# channel, rather than being a special case.
# ---------------------------------------------------------------------------

def _encode_raw(distribution: Randomizer, raw):
    """Raw Randomizer output -> a plain float safe to feed into start_val + factor*easing(...)."""
    if isinstance(distribution, RandomizerBool):
        return 1.0 if raw else 0.0
    if isinstance(distribution, RandomizerChoice):
        try:
            return float(distribution.choices.index(raw))
        except ValueError:
            return 0.0
    return float(raw)


def _decode_value(distribution: Randomizer, value: float):
    """Transformed float -> the actual value a Bool/Choice channel represents. Clamped to the
    valid encoded range BEFORE rounding (unlike a plain int param, only a narrow, fixed set of
    encoded values is ever valid here -- an aggressive factor could otherwise round to an index
    outside the choice list)."""
    if isinstance(distribution, RandomizerBool):
        clamped = max(0.0, min(1.0, value))
        return bool(round(clamped))
    if isinstance(distribution, RandomizerChoice):
        n = len(distribution.choices)
        if n == 0:
            return None
        clamped = max(0.0, min(float(n - 1), value))
        return distribution.choices[int(round(clamped))]
    return value


def _natural_bounds(distribution: Randomizer) -> Optional[tuple[float, float]]:
    """The channel's own natural [low, high] range, used to prefill easing_kwargs so the
    default binding (start_val=0, factor=1, easing='linear') reproduces the raw draw exactly.
    None means no natural bound exists (e.g. Normal) -- caller should default to easing_fun='none'
    instead of 'linear' in that case."""
    if isinstance(distribution, (RandomizerUniform, RandomizerRandint, RandomizerIntStep)):
        return (distribution.low, distribution.high)
    if isinstance(distribution, RandomizerBool):
        return (0.0, 1.0)
    if isinstance(distribution, RandomizerChoice):
        n = len(distribution.choices)
        return (0.0, float(max(n - 1, 0)))
    return None


def default_binding_for(channel: Channel) -> 'ChannelBinding':
    """The prefilled binding created when a user just clicks 'Randomize'/'Add Reactive Value' the
    same one-click way as today -- reproduces the channel's raw value exactly (ROADMAP #41: 'the
    start value and factor shall be choosen s.t. it perfectly replicates the random value using
    linear easing'). Random channels with a natural bound get start_val=0/factor=1/linear with
    easing_kwargs prefilled to that bound; Normal (no natural bound) and Manual/Optimizing default
    to 'none' (plain passthrough, still a real start_val=0/factor=1 identity)."""
    if channel.kind == 'random':
        bounds = _natural_bounds(channel.distribution)
        if bounds is not None:
            lo, hi = bounds
            return ChannelBinding(channel, start_val=0.0, factor=1.0, easing_fun='linear',
                                   easing_kwargs={'lowerbound': lo, 'upperbound': hi})
        return ChannelBinding(channel, start_val=0.0, factor=1.0, easing_fun='none')
    if channel.kind == 'reactive':
        return ChannelBinding(channel, start_val=0.0, factor=1.0, easing_fun='linear',
                               easing_kwargs={'lowerbound': 0.0, 'upperbound': 1.0})
    # manual / optimizing -- plain passthrough by default
    return ChannelBinding(channel, start_val=0.0, factor=1.0, easing_fun='none')


class ChannelBinding:
    def __init__(
        self,
        channel: Channel,
        start_val: float = 0.0,
        factor: float = 1.0,
        easing_fun: str = 'linear',
        easing_kwargs: Optional[dict] = None,
        default: Optional[float] = None,
        res_order: float = 1.0,
    ):
        self.channel = channel
        self.start_val = start_val
        self.factor = factor
        self.easing_fun = easing_fun
        self.easing_kwargs = easing_kwargs if easing_kwargs is not None else {'lowerbound': 0.0, 'upperbound': 1.0}
        self.default = default
        self.res_order = res_order

    def _apply_transform(self, raw: float, natural_bounds: Optional[tuple[float, float]] = None) -> float:
        """`natural_bounds` is the RAW value's own intrinsic range (e.g. a Uniform channel's own
        [low,high], a Manual channel's [min,max], an Optimizing channel's search [lo,hi]) -- kept
        separate from `easing_kwargs.lowerbound/upperbound` (the OUTPUT range, user-editable,
        defaults to the same bounds for an identity round-trip but can be remapped independently).
        Normalizing against the raw value's own range first, then re-expanding via easing_kwargs,
        is what makes the default binding reproduce the raw value exactly -- feeding the raw value
        directly into the easing function without this normalize step would double-scale it."""
        if self.easing_fun == 'none':
            # 'none' skips only the remap/bounds step, NOT start_val/factor -- still a real
            # affine transform (ROADMAP #41: "even if we apply None having the option to set
            # start value and factor is still useful").
            return self.start_val + self.factor * raw
        easing = PROGRESS_EASING_FUNCTIONS[self.easing_fun]
        t = normalize_progress(raw, natural_bounds[0], natural_bounds[1]) if natural_bounds is not None else raw
        return self.start_val + self.factor * easing(t, **self.easing_kwargs)

    def resolve(self, context=None, func=None, kwarg=None, input_path=None, pattern=None, full_key=None):
        channel = self.channel

        if channel.kind == 'random':
            raw_native = resolveRandomizer(channel.distribution, context=context)
            raw = _encode_raw(channel.distribution, raw_native)
            transformed = self._apply_transform(raw, natural_bounds=_natural_bounds(channel.distribution))
            value = _decode_value(channel.distribution, transformed)

        elif channel.kind == 'manual':
            if channel.choices:
                # A text choice: the text itself (no numeric transform applies to it).
                return channel.choice()
            value = self._apply_transform(channel.admissible_value(), natural_bounds=(channel.min, channel.max))

        elif channel.kind == 'manual_color':
            # No numeric transform pipeline for a color literal -- just the raw hex string.
            return channel.value

        elif channel.kind == 'reactive':
            # Reuse ReactiveInput.realize() itself rather than reimplement -- build a throwaway
            # ReactiveInput carrying the CHANNEL's source fields plus THIS binding's own
            # start_val/factor/easing/default/res_order, exactly matching the pre-channels shape
            # ReactiveInput already had.
            src = channel.source
            combined = ReactiveInput(
                rel=src.rel, subtype=src.subtype, geo_ref=src.geo_ref, layer_id=src.layer_id,
                color=src.color, progress=src.progress, geo_mod=src.geo_mod, anchor=src.anchor,
                default=self.default if self.default is not None else src.default,
                res_order=self.res_order, kwargs=src.kwargs,
                start_val=self.start_val, factor=self.factor,
                easing_fun=self.easing_fun if self.easing_fun != 'none' else 'linear',
                easing_kwargs=self.easing_kwargs if self.easing_fun != 'none' else {'lowerbound': 0.0, 'upperbound': 1.0},
            )
            if self.easing_fun == 'none':
                zonal_stat = context.input_lookup.get(input_path, combined.default) if context is not None else combined.default
                value = apply_param_type(self.start_val + self.factor * zonal_stat, func, kwarg)
                return value
            return combined.realize(input_path=input_path, context=context, func=func, kwarg=kwarg)

        elif channel.kind == 'optimizing':
            raw = resolve_optimizing_channel(channel, pattern=pattern, full_key=full_key, context=context)
            value = self._apply_transform(raw, natural_bounds=channel.bounds)

        elif channel.kind == 'calc':
            raw = channel.calculation.evaluate(context if context is not None else {})
            value = self._apply_transform(raw, natural_bounds=None)

        else:
            raise ValueError(f"Unknown channel kind: {channel.kind}")

        if func is not None and kwarg is not None:
            return apply_param_type(value, func, kwarg)
        return value


# ---------------------------------------------------------------------------
# Optimizing channel resolution
# ---------------------------------------------------------------------------

def _measure_quantities(geom, reference_geoms: dict) -> dict:
    """Cheap Shapely measurements of a candidate geometry, available by name inside an
    OptimizingChannel's objective expression. `reference_geoms` maps a user-picked reference
    shape's label to its (already-resolved -- fixed exact for a dumb shape, or that reference's
    own same-cell realization for a smart shape/face element, decided by the caller) geometry."""
    quantities = {
        'area': geom.area,
        'perimeter': geom.length,
        'bbox_w': geom.bounds[2] - geom.bounds[0],
        'bbox_h': geom.bounds[3] - geom.bounds[1],
    }
    for label, ref_geom in reference_geoms.items():
        if ref_geom is None or ref_geom.is_empty:
            continue
        quantities[f'{label}_centroid_dist'] = geom.centroid.distance(ref_geom.centroid)
        quantities[f'{label}_intersection_area'] = ext_intersection(geom, ref_geom).area
        quantities[f'{label}_union_area'] = ext_union(geom, ref_geom).area
        quantities[f'{label}_difference_area'] = ext_difference(geom, ref_geom).area
        quantities[f'{label}_right_difference_area'] = ext_difference(ref_geom, geom).area
        quantities[f'{label}_symmetric_difference_area'] = ext_symmetric_difference(geom, ref_geom).area
    return quantities


def _eval_objective(expr: str, quantities: dict) -> float:
    ns = {**SAFE_FUNCTIONS, **quantities}
    result = eval(expr, {"__builtins__": None}, ns)
    return float(result)


# Sentinel score for an empty/None candidate geometry -- large enough to always lose against any
# real measurement, but finite (unlike inf) so differential_evolution's internal arithmetic
# (distances between population members' scores, convergence checks) stays well-behaved.
_INVALID_CANDIDATE_SCORE = 1e12


class _WallClockExceeded(Exception):
    """Raised by nothing -- kept as a named marker only; see the callback below, which stops the
    search gracefully (returns True) rather than raising, so differential_evolution keeps and
    returns its best-found-so-far result instead of aborting with no result at all."""


def _wall_clock_callback(deadline: float):
    def _cb(*_args, **_kwargs):
        # differential_evolution's callback signature differs slightly across scipy versions
        # (xk, convergence) vs (intermediate_result) -- accept anything, only the return value
        # matters. Returning True stops the minimization early *gracefully*: scipy keeps whatever
        # best candidate it has found so far and returns normally, it does not raise/abort.
        return time.monotonic() > deadline
    return _cb


def _de_maxiter(max_iter: int, popsize: int, dim: int) -> int:
    """Convert the legacy `max_iter` (originally: number of `_random.uniform` draws in the old
    blind-loop search) into a differential_evolution `maxiter` budget that spends roughly the same
    number of total candidate-geometry builds. DE evaluates ~`popsize * dim` candidates per
    generation (plus one initial population), so `maxiter ~= max_iter / (popsize * dim)`, floored
    at 1 -- a `maxiter` of 0 would skip the search entirely, which no configured `max_iter >= 1`
    should ever do."""
    return max(1, max_iter // max(1, popsize * dim))


def resolve_optimizing_channel(channel: OptimizingChannel, pattern=None, full_key=None, context=None,
                                build_candidate=None, reference_geoms: Optional[dict] = None):
    """Real search (scipy.optimize.differential_evolution) picking whichever candidate best
    satisfies the channel's objective (a plain `objective_expr` string, OR -- new in the
    optimizer-engine upgrade -- a referenced, reusable `PenaltyFun` via `channel.penalty_fun_id`)
    under `channel.mode`. Replaces the old blind `_random.uniform` bounded-random-search loop;
    external contract (this signature, exactly) is unchanged so every existing caller
    (`ChannelBinding.resolve()`, `pattern_module.py::_resolve_input_group`) keeps working as-is.

    `build_candidate(candidate_value) -> geom` builds the trial geometry for a given candidate --
    when running inside a PatternModule (pattern/full_key both given), this defaults to the same
    face_element.build(local_context)-with-current_cell_index pattern OptimizingInput.optimize()
    already used; a caller optimizing a standalone shape (no pattern) must supply build_candidate
    itself, since there's no cell/face_element to build against.

    Only `channel.bounds` being a plain scalar `(lo, hi)` tuple is actually driven end-to-end here
    today (the list-of-tuples joint-search form is accepted by the schema for a future caller, and
    handled below via DE's native N-dimensional support, but nothing yet builds a multi-param
    `build_candidate`)."""
    # ROADMAP ("Optimizing channel's reference-shape comparison is fully stubbed"): an explicit
    # `reference_geoms` arg still wins (keeps this function's own external contract/testability
    # unchanged), but when the caller doesn't pass one at all, resolve it from the request-scoped
    # registry against `channel.reference_shape_ids` -- this is what makes a real, UI-configured
    # reference shape picker actually reach the objective expression end to end.
    reference_geoms = reference_geoms if reference_geoms is not None else _build_reference_geoms(channel)
    scalar = not (channel.bounds and isinstance(channel.bounds[0], (tuple, list)))
    de_bounds = [tuple(channel.bounds)] if scalar else [tuple(b) for b in channel.bounds]
    dim = len(de_bounds)

    if build_candidate is None:
        if pattern is None or full_key is None:
            raise ValueError("resolve_optimizing_channel needs either build_candidate, or both "
                             "pattern and full_key (the PatternModule-cell case).")
        n, fe_id, path, input_index = full_key
        face_element = pattern.face_elements[fe_id]

        def build_candidate(candidate_value):
            # Reseed the ambient RNG to the pre-assigned seed for this cell (from the pattern's
            # deterministic seed plan, seed_plan.py / PatternModule.trial_reseed_for_cell) before
            # EVERY trial build, not just the first -- otherwise each trial would build under
            # whatever ambient RNG state happened to be left over from the previous trial (or
            # from unrelated randomness elsewhere in the process), making one trial's score
            # incomparable to another's for reasons unrelated to the parameter actually being
            # searched. This is the fix for the "no explicit reseed at all" bug: every candidate
            # scored in this one resolve_optimizing_channel call now sees IDENTICAL ambient
            # randomness, isolating the searched parameter as the only thing that varies.
            np.random.seed(pattern.trial_reseed_for_cell(n))
            local_context = context.copy() if context is not None else None
            if local_context is not None:
                local_context.input_lookup = dict(local_context.input_lookup)
                local_context.current_cell_index = n
                local_context.input_lookup[(n, path, input_index)] = candidate_value
            return face_element.build(local_context)

    def score_candidate(x) -> float:
        """Raw objective, transformed per `channel.mode`, ALWAYS returned in "lower is better"
        form -- differential_evolution always minimizes, so `maximize` gets a sign flip and
        `min_abs_diff` gets the abs-diff-from-target, exactly the same transform the old inline
        blind-loop applied per candidate, just now the function DE itself calls."""
        if pattern is not None and hasattr(pattern, '_check_abort'):
            pattern._check_abort()  # a superseded preview stops searching at the next trial
        candidate_value = float(x[0]) if scalar else [float(v) for v in x]
        geom = build_candidate(candidate_value)
        if geom is None or geom.is_empty:
            return _INVALID_CANDIDATE_SCORE

        quantities = _measure_quantities(geom, reference_geoms)
        if channel.penalty_fun_id is not None:
            fun = _current_penalty_funs_registry.get(channel.penalty_fun_id)
            if fun is None:
                raise ValueError(f"OptimizerRange references unknown penaltyFunId: "
                                  f"{channel.penalty_fun_id!r}")
            if isinstance(fun, dict):
                fun = penalty_fun_from_dict(fun)
                _current_penalty_funs_registry[channel.penalty_fun_id] = fun
            raw_score = fun.weight * evaluate_penalty_fun(fun, quantities, _current_penalty_funs_registry)
        else:
            raw_score = _eval_objective(channel.objective_expr, quantities)

        if channel.mode == 'min_abs_diff':
            return abs(raw_score - (channel.target or 0.0))
        if channel.mode == 'maximize':
            return -raw_score
        return raw_score  # 'minimize'

    popsize = 15  # scipy's own default -- kept explicit since _de_maxiter's conversion depends on it
    maxiter = _de_maxiter(channel.max_iter, popsize, dim)

    de_kwargs = dict(maxiter=maxiter, popsize=popsize, polish=True, tol=1e-6, updating='deferred')
    # Deterministic DE run-to-run: seed its own internal RandomState from the same per-cell seed
    # plan every trial's ambient-RNG reseed already uses, so re-running the same cell/channel
    # reproduces the same search trajectory (not just the same per-trial geometry noise).
    if pattern is not None and full_key is not None:
        de_kwargs['seed'] = pattern.trial_reseed_for_cell(full_key[0])
    if channel.wall_clock_budget is not None:
        de_kwargs['callback'] = _wall_clock_callback(time.monotonic() + channel.wall_clock_budget)

    result = differential_evolution(score_candidate, de_bounds, **de_kwargs)
    return float(result.x[0]) if scalar else [float(v) for v in result.x]


# ---------------------------------------------------------------------------
# Group color rule resolution -- Phase 5 (per-polygon color/optimization architecture)
# ---------------------------------------------------------------------------

_FALLBACK_COLOR = '#808080'


_DEFAULT_GRADIENT_FROM = '#000000'
_DEFAULT_GRADIENT_TO = '#ffffff'


def _hex_to_rgb01(h: str) -> tuple[float, float, float]:
    h = h.lstrip('#')
    return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0)


def _lerp_hex_color(from_hex: str, to_hex: str, t: float) -> str:
    """Plain linear RGB interpolation between two hex colors at `t` in [0, 1] (clamped). Not
    perceptually-uniform LAB interpolation -- deliberately kept simple/cheap since this runs once
    per resolved binding per build, and the two endpoints are user-picked (not derived from an
    image), so there's no accuracy requirement LAB would actually buy here."""
    t = max(0.0, min(1.0, t))
    r0, g0, b0 = _hex_to_rgb01(from_hex)
    r1, g1, b1 = _hex_to_rgb01(to_hex)
    r = r0 + (r1 - r0) * t
    g = g0 + (g1 - g0) * t
    b = b0 + (b1 - b0) * t
    return '#{:02x}{:02x}{:02x}'.format(int(round(r * 255)), int(round(g * 255)), int(round(b * 255)))


def _resolve_color_binding_spec(spec, channels_by_id: dict, context=None) -> Optional[str]:
    """A per-key/default binding entry is either a plain hex string (the "Static" case -- a
    literal value with no channel at all, per the phase spec) or a wire-format ChannelBinding dict
    (`{'channelId': ..., ...}`, same shape `channel_binding_from_dict` already deserializes
    elsewhere). Returns None only when `spec` itself is None (caller decides the fallback then).

    Every channel kind OTHER than `manual_color` (random/reactive/optimizing/calc) resolves to a
    plain float, which has no NATURAL color meaning on its own -- this phase maps it onto a
    two-color GRADIENT: `spec['gradientFrom']`/`spec['gradientTo']` (hex, default black->white when
    omitted, so old wire dicts with neither field still resolve to something reasonable rather than
    erroring) are the endpoints, and the resolved float is normalized into `t` in [0, 1] against
    `spec['easing_kwargs']['lowerbound'/'upperbound']` (the SAME output-range fields the binding
    already carries for its own numeric interpretation -- default [0, 1] when absent, matching
    `channel_binding_from_dict`'s own default) before interpolating (`_lerp_hex_color`, plain RGB
    lerp, not LAB -- see that function's docstring for why LAB isn't worth it here).

    This REPLACES an earlier hue-wheel placeholder (value treated as degrees on an HLS wheel) --
    that mapping was arbitrary and gave a user picking e.g. Reactive for a color no way to control
    WHICH colors they'd get, just that they'd get *some* rotating hue. A gradient between two
    explicitly user-picked colors is the natural per-group generalization of the Static case (which
    already lets a user pick an exact color) and gives Reactive/Random/Calc/Optimizing a
    controllable, predictable result: "this channel's value slides between color A and color B,"
    the "map this reactive value onto a gradient between two colors I choose" behavior a user
    reaching for a non-Static color binding almost certainly wants."""
    if spec is None:
        return None
    if isinstance(spec, str):
        return spec
    binding = channel_binding_from_dict(spec, channels_by_id)
    if binding.channel.kind == 'manual_color':
        return binding.channel.value
    raw = float(binding.resolve(context=context))
    ek = spec.get('easing_kwargs') or {'lowerbound': 0.0, 'upperbound': 1.0}
    lo = float(ek.get('lowerbound', 0.0))
    hi = float(ek.get('upperbound', 1.0))
    t = 0.5 if hi == lo else (raw - lo) / (hi - lo)
    gradient_from = spec.get('gradientFrom') or _DEFAULT_GRADIENT_FROM
    gradient_to = spec.get('gradientTo') or _DEFAULT_GRADIENT_TO
    return _lerp_hex_color(gradient_from, gradient_to, t)


def _exact_assignment_cost(sub_keys: list, candidate_colors: list[str],
                            target_colors: Optional[dict] = None) -> np.ndarray:
    """Build the NxM cost matrix for `mode == 'exact_assignment'` (N = len(sub_keys), M =
    len(candidate_colors)). `cost[i][j]` = cost of assigning `candidate_colors[j]` to `sub_keys[i]`.

    REAL cost (used when available): `target_colors` is an optional `{jsonkey: hex}` map giving
    each group key's own target color (e.g. sampled from a reference image upstream, the same LAB
    perceptual-distance idea `pixel_transformer.py::fit_colors_to_layers`/`get_pixel_color_score`
    already use for "which output color best matches this area"). When a key has a target color,
    its row's cost is real LAB distance (`pixel_transformer.hex_to_lab`) to each candidate.

    PLACEHOLDER cost (used otherwise -- and, today, ALWAYS, since no caller of
    `resolve_group_color_rule` threads any per-key target-color signal through yet -- there is no
    image/pixel data reaching this function at all, only the rule dict + channel registry): a
    deterministic index-distance cost (`cost[i][j] = |i - j (mod M)|`), which just spreads
    candidates across keys in order rather than reflecting any real "how well does this color fit
    this group" signal. This is intentionally NOT a final design -- see api/CLAUDE.md for exactly
    what's missing (a route/caller that samples a reference image per group key and passes the
    result in as `target_colors`) to make this a real image-driven cost."""
    from .. import pixel_transformer

    n, m = len(sub_keys), len(candidate_colors)
    cost = np.zeros((n, m), dtype=float)
    for i, sk in enumerate(sub_keys):
        target_hex = (target_colors or {}).get(sk)
        if target_hex is not None:
            target_lab = pixel_transformer.hex_to_lab(target_hex)
            for j, cand_hex in enumerate(candidate_colors):
                cand_lab = pixel_transformer.hex_to_lab(cand_hex)
                cost[i, j] = float(np.sqrt(np.sum((target_lab - cand_lab) ** 2)))
        else:
            for j in range(m):
                cost[i, j] = min((i - j) % m, (j - i) % m)
    return cost


def _axis_subsets_by_specificity(group_by: list) -> list[tuple]:
    """Every subset of `group_by`'s axes, ordered from most to least specific ("Polygon" -- the
    full axis set -- first, "Whole shape" -- the empty set -- last). Within one size, subsets
    keep `group_by`'s own axis order (`itertools.combinations` already does this), so e.g. for
    `group_by=['ring','element']` the two singleton levels come back as `('ring',)` then
    `('element',)` -- this is the tiebreak for the hierarchical rule below when a key has entries
    at two same-size, mutually-incomparable levels (`ring` alone is not a superset of `element`
    alone or vice versa, so neither is more "specific" than the other -- something has to break
    the tie, and preferring whichever axis comes first in the shape's own `group_by` is at least
    a deterministic, shape-defined choice rather than an arbitrary one)."""
    import itertools
    axes = list(group_by)
    return [combo for size in range(len(axes), -1, -1) for combo in itertools.combinations(axes, size)]


def resolve_hierarchical_color_rule(
    rule_levels: dict,
    group_by: list,
    group_keys: list,
    channels_by_id: dict,
    context=None,
    previous: Optional[dict] = None,
) -> dict:
    """Cascading generalization of `resolve_group_color_rule`'s default (non-`exact_assignment`)
    mode -- lets a color rule be authored at SEVERAL axis-subset levels at once ("Whole shape",
    "Ring", "Element", "Polygon" for a `group_by=['ring','element']` shape) instead of forcing one
    level for the entire rule. Every level is independently sparse (empty by default); a polygon's
    resolved color is whichever level's entry is the MOST SPECIFIC one that actually has something
    set for it -- CSS-cascade style, "nearest ancestor that isn't empty wins," not "one rule for
    everything at a fixed granularity."

    `rule_levels` -- wire dict `{levelKey: {"defaultBinding": bindingSpec|None,
    "perKeyBindings": {jsonkey: bindingSpec}}}`. `levelKey` is a comma-joined, `group_by`-ordered
    subset of axis names (`""` for Whole shape, `"ring"`, `"element"`, `"ring,element"` for
    Polygon) -- NOT a JSON array, since it's a dict key, not a wire value; a level absent from
    this dict is treated as fully empty (never matches, cascade continues past it). A level's own
    `defaultBinding` counts as that level "having an entry" just as much as a `perKeyBindings`
    match does -- e.g. a `"ring"`-level `defaultBinding` colors every ring not more specifically
    overridden by a `"ring,element"` (Polygon) `perKeyBindings` entry for that exact polygon.

    Resolution order for one `group_keys` entry: walk `_axis_subsets_by_specificity(group_by)`
    (full axis set down to empty) and, at the first level found in `rule_levels` with either a
    `perKeyBindings` match (checked first) or a `defaultBinding` (checked second, only once no
    finer level anywhere matched), use that binding. A compound (meld-fused) key matches at a
    given level via ANY of its constituents, same semantics `resolve_group_selection`/
    `resolve_group_color_rule` already use elsewhere. Falls through to `previous`'s last-known
    color, then flat gray, exactly like `resolve_group_color_rule` -- same fallback contract, same
    caller expectations (`api.py`'s `resolvedColors` response, `Project/useProjectPersistence.ts`'s
    reload path).

    Deliberately NOT yet handling: `exact_assignment`/Optimize-mode entries (still
    `resolve_group_color_rule`-only for now -- folding Optimize into a per-level entry needs the
    shared-pool-across-levels design discussed separately, not just this cascade), and geo-ref
    levels above the shape itself (Module/Cell/Pattern) -- this only cascades WITHIN one shape's
    own axis lattice."""
    import json as _json

    subsets = _axis_subsets_by_specificity(group_by)
    axis_idx_by_subset = {subset: [group_by.index(a) for a in subset] for subset in subsets}
    previous = previous or {}

    def _level_key(subset: tuple) -> str:
        return ','.join(subset)

    out = {}
    for gk in group_keys:
        key_tuple = tuple(gk)
        is_compound = len(gk) > 0 and all(isinstance(part, tuple) for part in gk)
        constituents = gk if is_compound else (gk,)

        resolved_spec = None
        for subset in subsets:
            level = rule_levels.get(_level_key(subset))
            if not level:
                continue
            idxs = axis_idx_by_subset[subset]
            per_key = level.get('perKeyBindings') or {}
            match = None
            for c in constituents:
                try:
                    proj = tuple(c[i] for i in idxs)
                except (IndexError, TypeError):
                    continue
                jkey = _json.dumps(list(proj), separators=(',', ':'))
                if jkey in per_key:
                    match = per_key[jkey]
                    break
            if match is not None:
                resolved_spec = match
                break
            if level.get('defaultBinding') is not None:
                resolved_spec = level['defaultBinding']
                break

        try:
            color = _resolve_color_binding_spec(resolved_spec, channels_by_id, context=context)
        except Exception:
            color = None
        if color is None:
            jkey_full = _json.dumps(list(key_tuple), separators=(',', ':'))
            color = previous.get(key_tuple) or previous.get(jkey_full) or _FALLBACK_COLOR
        out[key_tuple] = color
    return out


def resolve_group_color_rule(
    rule: dict,
    group_by: list,
    group_keys: list,
    channels_by_id: dict,
    context=None,
    previous: Optional[dict] = None,
) -> dict:
    """Resolve a `GroupColorRule` (types.ts) against a shape's actual `group_keys` (index-aligned
    with its `.geoms`, same as `resolve_group_selection`'s own `group_keys`/`group_by` args) into
    one hex color per entry.

    `rule` -- wire dict: `{"groupBy": [...], "perKeyBindings": {jsonkey: bindingSpec},
    "defaultBinding": bindingSpec}`, OR, when `rule.get('mode') == 'exact_assignment'`:
    `{"mode": "exact_assignment", "groupBy": [...], "candidateColors": ["#...", ...],
    "targetColors": {jsonkey: hex} (optional)}`. `groupBy` (a subset/order of `group_by`'s axis
    names) is what `perKeyBindings`'/the exact-assignment slots are projected onto -- e.g. a shape
    grouped by `['ring', 'element']` can still carry a color rule keyed by `ring` alone, applying
    the same color to every element in that ring. Omitting `rule['groupBy']` means "match the full
    compound key" (same convention as `resolve_group_selection`).

    Default mode: each `bindingSpec` is either a plain hex string (Static -- no channel at all) or
    a ChannelBinding wire dict; a group key with no entry of its own in `perKeyBindings` falls back
    to `defaultBinding`.

    `exact_assignment` mode: solves a distinct-color assignment via the Hungarian algorithm
    (`resolve_discrete_assignment`) over the DISTINCT projected sub-keys (in first-seen order) x
    `candidateColors` -- see `_exact_assignment_cost` for the cost function and its honest
    limitations (placeholder unless `targetColors` is supplied). When there are more sub-keys than
    candidate colors (N > M), `candidateColors` is extended via `param_preparation.cycle_list`
    (repeating the list) up to N before the assignment, so every key still gets a candidate --
    matching the "not enough values, repeat" convention `cycle_list` already provides elsewhere in
    this codebase. When there are fewer sub-keys than candidates (N < M), `linear_sum_assignment`
    naturally leaves the extra candidates unused.

    `previous` -- the shape's last-known `resolvedColors` (same keying), used as the fallback when
    a specific key's binding spec is dangling (references a since-deleted channel, or otherwise
    raises during resolution) -- "last known color" instead of blank/error, per the phase spec.
    Falls back further to a flat gray when there's no previous value either. (Also used as the
    fallback if `exact_assignment` mode is requested with an empty `candidateColors` list.)

    Returns `{tuple(group_key): hex_color}`, keyed by the FULL group_key tuple (not the projected
    sub-key) -- callers already have `group_keys` in that shape, so this keeps positional lookup
    trivial; the wire/persisted form (`ShapeRecord.resolvedColors`) re-keys by
    `JSON.stringify(group_key)` on the frontend side, per the flagged convention in ROADMAP/
    types.ts for these plain (non-branded) `number[]` tuples.

    BUG FIX (found live, via this phase's Playwright probe): every `jkey` built here MUST use
    `separators=(',', ':')` -- Python's `json.dumps` default separators include a space after each
    comma (`"[0, 0]"`), while JS's `JSON.stringify` (what `ShapePropsPanel.tsx`'s
    `GroupColorRuleSection`/`svg_shape.ts`'s `groupRingsByColor` actually key `perKeyBindings`/
    match `resolvedColors` with) never emits one (`"[0,0]"`). Before this fix, EVERY per-key
    override authored through the shipped UI silently never matched here -- `per_key.get(jkey, ...)`
    always missed and fell through to `defaultBinding`, with no error to surface the mismatch.
    `api.py`'s `resolvedColors` response re-keying carries the same fix."""
    import json as _json

    # BUG FIX (found live, while wiring up a "Whole shape" per-axis picker in the frontend):
    # `rule.get('groupBy') or list(group_by)` used a truthiness check, which treats an explicit
    # `groupBy: []` ("project onto zero axes -- one color for the whole shape") the SAME as an
    # omitted field, silently falling back to the full axes instead of honoring "whole shape."
    # Only an actually-omitted/None field should default to the full axes; an explicit empty list
    # is a real, different, valid request.
    rule_group_by = rule.get('groupBy')
    sel_axes = rule_group_by if rule_group_by is not None else list(group_by)
    axis_idx = [group_by.index(a) for a in sel_axes]
    previous = previous or {}

    def _project(gk):
        key_tuple = tuple(gk)
        try:
            sub = tuple(gk[i] for i in axis_idx)
        except (IndexError, TypeError):
            sub = key_tuple
        return key_tuple, sub

    if rule.get('mode') == 'exact_assignment':
        from ..param_preparation import cycle_list
        candidate_colors = rule.get('candidateColors') or []
        target_colors_raw = rule.get('targetColors') or {}
        # Distinct projected sub-keys, first-seen order -- these are the "slots" being assigned.
        projected = [_project(gk) for gk in group_keys]
        sub_keys = []
        seen = set()
        for _, sub in projected:
            if sub not in seen:
                seen.add(sub)
                sub_keys.append(sub)

        out = {}
        if not candidate_colors or not sub_keys:
            for key_tuple, sub in projected:
                jkey = _json.dumps(list(sub), separators=(',', ':'))
                out[key_tuple] = previous.get(key_tuple) or previous.get(jkey) or _FALLBACK_COLOR
            return out

        n = len(sub_keys)
        colors_for_assignment = cycle_list(candidate_colors, n) if n > len(candidate_colors) else candidate_colors
        target_colors = {tuple(_json.loads(k)) if isinstance(k, str) else tuple(k): v
                          for k, v in target_colors_raw.items()}
        cost = _exact_assignment_cost(sub_keys, list(colors_for_assignment), target_colors)
        assignment = resolve_discrete_assignment(cost)  # len == n, values index into colors_for_assignment
        sub_key_to_color = {sk: colors_for_assignment[assignment[i]] for i, sk in enumerate(sub_keys)}

        for key_tuple, sub in projected:
            out[key_tuple] = sub_key_to_color.get(sub, _FALLBACK_COLOR)
        return out

    per_key = rule.get('perKeyBindings') or {}
    default_spec = rule.get('defaultBinding')

    out = {}
    for gk in group_keys:
        key_tuple, sub = _project(gk)
        jkey = _json.dumps(list(sub), separators=(',', ':'))
        spec = per_key.get(jkey, default_spec)
        try:
            color = _resolve_color_binding_spec(spec, channels_by_id, context=context)
        except Exception:
            color = None
        if color is None:
            color = previous.get(key_tuple) or previous.get(jkey) or _FALLBACK_COLOR
        out[key_tuple] = color
    return out
