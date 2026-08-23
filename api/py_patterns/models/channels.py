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
import random as _random
from typing import Literal, Optional

import numpy as np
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


ChannelKind = Literal['random', 'reactive', 'optimizing', 'manual', 'calc']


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


class OptimizingChannel(Channel):
    """Generalizes OptimizingInput (inputs.py) beyond PatternModule-only / color-score-only:
    objective is a Calc-style safe expression (SAFE_FUNCTIONS-sandboxed, same as Calculation),
    evaluated against measurable quantities of the candidate geometry -- see
    resolve_optimizing_channel() below for exactly which quantities are available."""
    def __init__(self, id: str, name: str, bounds: tuple[float, float], max_iter: int,
                 mode: Literal['minimize', 'maximize', 'min_abs_diff'], objective_expr: str,
                 target: Optional[float] = None, reference_shape_ids: Optional[list] = None):
        super().__init__(id, name, 'optimizing')
        self.bounds = bounds
        self.max_iter = max_iter
        self.mode = mode
        self.objective_expr = objective_expr
        self.target = target
        self.reference_shape_ids = reference_shape_ids or []


class ManualChannel(Channel):
    def __init__(self, id: str, name: str, value: float, min: float, max: float, default: Optional[float] = None):
        super().__init__(id, name, 'manual')
        self.value = value
        self.min = min
        self.max = max
        # Tracked separately from `value` (live, whatever the slider currently shows) so a future
        # "reset" action has a real baseline to return to -- not wired to any UI action yet
        # (explicitly deferred per user request), just stored for now.
        self.default = default if default is not None else value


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
        return OptimizingChannel(
            d['id'], d['name'], tuple(d['bounds']), d['max_iter'], d['mode'],
            d['objectiveExpr'], target=d.get('target'),
            reference_shape_ids=d.get('referenceShapeIds', []),
        )
    if kind == 'manual':
        return ManualChannel(d['id'], d['name'], d['value'], d['min'], d['max'], default=d.get('default'))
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
            value = self._apply_transform(channel.value, natural_bounds=(channel.min, channel.max))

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


def resolve_optimizing_channel(channel: OptimizingChannel, pattern=None, full_key=None, context=None,
                                build_candidate=None, reference_geoms: Optional[dict] = None):
    """Bounded random search picking whichever candidate best satisfies `channel.objective_expr`
    under `channel.mode`. `build_candidate(candidate_value) -> geom` builds the trial geometry for
    a given candidate -- when running inside a PatternModule (pattern/full_key both given), this
    defaults to the same face_element.build(local_context)-with-current_cell_index pattern
    OptimizingInput.optimize() already used; a caller optimizing a standalone shape (no pattern)
    must supply build_candidate itself, since there's no cell/face_element to build against."""
    lo, hi = channel.bounds
    reference_geoms = reference_geoms or {}

    if build_candidate is None:
        if pattern is None or full_key is None:
            raise ValueError("resolve_optimizing_channel needs either build_candidate, or both "
                             "pattern and full_key (the PatternModule-cell case).")
        n, fe_id, path, input_index = full_key
        face_element = pattern.face_elements[fe_id]

        def build_candidate(candidate_value):
            local_context = context.copy() if context is not None else None
            if local_context is not None:
                local_context.input_lookup = dict(local_context.input_lookup)
                local_context.current_cell_index = n
                local_context.input_lookup[(n, path, input_index)] = candidate_value
            return face_element.build(local_context)

    best_val = _random.uniform(lo, hi)
    best_score = float('inf') if channel.mode != 'maximize' else float('-inf')

    for _ in range(channel.max_iter):
        candidate = _random.uniform(lo, hi)
        geom = build_candidate(candidate)
        if geom is None or geom.is_empty:
            continue

        quantities = _measure_quantities(geom, reference_geoms)
        raw_score = _eval_objective(channel.objective_expr, quantities)

        if channel.mode == 'min_abs_diff':
            score = abs(raw_score - (channel.target or 0.0))
            better = score < best_score
        elif channel.mode == 'maximize':
            score = raw_score
            better = score > best_score
        else:  # 'minimize'
            score = raw_score
            better = score < best_score

        if better:
            best_score = score
            best_val = candidate

    return best_val
