// ---------------------------------------------------------------------------
// Param/randomizer/list helper types and functions — split out of
// ParameterRenderer.tsx (not exported from there) so that file only exports
// components, keeping Fast Refresh working for it.
// ---------------------------------------------------------------------------
import type { ListItemTab } from './components/P_Shapes/ParamValueEditors/ListItemEditorModal';
import { type ReactiveValue, isReactiveValue } from './reactiveHelpers';

export type { ReactiveValue };
export { isReactiveValue };

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ParamInfo = {
    name: string;
    default: number | string | boolean | null | unknown[];
    has_default?: boolean;
    type: string;
    description?: string;
    element_type?: string;
    element_options?: unknown[];
    constraints?: Record<string, unknown>[];
    /** Positive value without an upper bound that still gets a slider (0 to infinity), e.g. a side length ratio. */
    open_upper?: boolean;
};

/** Map annotated-types constraints to HTML input min/max/step props. */
/** The `AppliesWhen` marker (backend smart_shape_helpers.py) among a parameter's constraints, if any. */
export function appliesWhenOf(info: { constraints?: Record<string, unknown>[] }): { param: string; values: unknown[] } | undefined {
    const c = (info.constraints ?? []).find(c => typeof c.param === 'string' && Array.isArray(c.values));
    return c ? { param: c.param as string, values: c.values as unknown[] } : undefined;
}

/** Whether a parameter is shown: its `AppliesWhen` condition holds on the controlling parameter's current value, and that parameter is itself shown (a chain,
 *  e.g. the image colour needs the colour-distance source, which needs an image). The value `'*'` in the condition means "any value that is set" (an image
 *  layer was picked), as opposed to a list of the values it must be one of. */
export function appliesWhenHolds(
    p: { constraints?: Record<string, unknown>[] },
    params: { name: string; default?: unknown; constraints?: Record<string, unknown>[] }[],
    args: Record<string, unknown>,
    depth = 0,
): boolean {
    const cond = appliesWhenOf(p);
    if (!cond) return true;
    const parent = params.find(q => q.name === cond.param);
    if (parent && depth < 8 && !appliesWhenHolds(parent, params, args, depth + 1)) return false;
    const v = args[cond.param] ?? parent?.default;
    if (cond.values.includes('*')) return !(v === null || v === undefined || v === '');
    return cond.values.includes(v);
}

export function constraintsToInputProps(constraints?: Record<string, unknown>[]) {
    const props: { min?: number; max?: number; step?: number } = {};
    for (const c of constraints ?? []) {
        if (c.ge != null) props.min = c.ge as number;
        else if (c.gt != null) props.min = c.gt as number;
        if (c.le != null) props.max = c.le as number;
        else if (c.lt != null) props.max = c.lt as number;
        if (c.multiple_of != null) props.step = c.multiple_of as number;
    }
    return props;
}

export type ParamMode = 'static' | 'random' | 'reactive' | 'calc' | 'channel';

// ---------------------------------------------------------------------------
// Channel-bound param value (ROADMAP #41) -- the ONE uniform committed-value shape for a param
// bound to ANY channel kind (random/reactive/manual/optimizing), replacing an earlier attempt
// that tagged the existing RandomizerValue/ReactiveValue shapes instead: that avoided touching
// ParamMode/detectCommitMode/the pill UI, but meant "is this param channel-bound" had a different
// answer per channel kind -- a real inconsistency that would only get worse as Manual/Optimizing
// (which have no existing value-shape to piggyback on) were added. One shape, one guard, used by
// every channel kind. Matches api.py's `channel_binding_from_dict` wire format exactly.
// ---------------------------------------------------------------------------
export type ChannelBoundValue = {
    __channelBinding__: true;
    channelId: string;
    start_val: number;
    factor: number;
    easing_fun: string;
    easing_kwargs: { lowerbound: number; upperbound: number };
    default?: number;
    res_order: number;
    /** Only for an entry of a list parameter: how many values it stands for (a random channel gives that many independent draws, any other
     *  channel that many copies of its value). Absent / 1 = one value. */
    n?: number;
    /** Group-color phase only (ShapePropsPanel's GroupColorRuleSection): when this binding drives
     *  a COLOR (any channel kind other than Static/`manual_color`), the resolved float is mapped
     *  onto a gradient between these two hex endpoints (`api/py_patterns/models/channels.py`'s
     *  `_resolve_color_binding_spec`) rather than a numeric param value -- absent/undefined for
     *  every ordinary numeric ChannelBoundValue use of this same shape. */
    gradientFrom?: string;
    gradientTo?: string;
};

export function isChannelBoundValue(v: unknown): v is ChannelBoundValue {
    return !!v && typeof v === 'object' && !Array.isArray(v) && (v as Record<string, unknown>).__channelBinding__ === true;
}

export type NumberInputConfig = {
    min?: number;
    max?: number;
    step?: number;
};

// ---------------------------------------------------------------------------
// Sequence item (represents numpy.linspace)
// ---------------------------------------------------------------------------

/** start/stop/num are plain numbers or Dynamic (channel-bound) values; a Seq with a dynamic part is expanded by the backend (`apply_classes`). */
export type SeqItem = { __seq__: true; start: number | ChannelBoundValue; stop: number | ChannelBoundValue; num: number | ChannelBoundValue; __config_id__?: string };
export type StaticSeqItem = SeqItem & { start: number; stop: number; num: number };

export function isStaticSeqItem(v: unknown): v is StaticSeqItem {
    if (!isSeqItem(v)) return false;
    return typeof v.start === 'number' && typeof v.stop === 'number' && typeof v.num === 'number';
}

export function isSeqItem(v: unknown): v is SeqItem {
    return !!v && typeof v === 'object' && (v as Record<string, unknown>).__seq__ === true;
}

// ---------------------------------------------------------------------------
// Randomizer types (shared with SmartShapeForm)
// ---------------------------------------------------------------------------

export type RandomizerValue = { __type__: string; size?: number | null; realization?: unknown; [key: string]: unknown };
export type RandomizersData = Record<string, ParamInfo[]>;

export function isRandomizerValue(v: unknown): v is RandomizerValue {
    return !!v && typeof v === 'object' && !Array.isArray(v) && '__type__' in (v as object);
}

/** Pick the randomizer class name that best matches the param's type. */
export function pickBestRandomizer(param: ParamInfo | undefined, allTypes: string[]): string {
    const has = (name: string) => allTypes.includes(name);
    if (!param) return allTypes[0] ?? '';
    // A parameter with a fixed set of choices (a dropdown, or a list of such): draw from the choices.
    if ((param.element_options?.length ?? 0) > 0 && has('RandomizerChoice')) return 'RandomizerChoice';
    if (param.type === 'bool'  && has('RandomizerBool'))    return 'RandomizerBool';
    if (param.type === 'int'   && has('RandomizerIntStep')) return 'RandomizerIntStep';
    if (param.type === 'float' && has('RandomizerUniform')) return 'RandomizerUniform';
    if (param.type === 'list'  && (param.element_options?.length ?? 0) > 0 && has('RandomizerChoice'))
        return 'RandomizerChoice';
    if (has('RandomizerUniform')) return 'RandomizerUniform';
    return allTypes[0] ?? '';
}

/** Expand sequences and sized randomizers in a list to flat values (call before sending to API).
 *  When a randomizer has a stored realization it is substituted in place of the randomizer object.
 *  A randomizer with size=N (and no realization) is expanded to N copies with size=null. */
export function flattenListItems(items: unknown[]): unknown[] {
    return items.flatMap(item => {
        if (isStaticSeqItem(item)) {
            const { start, stop, num } = item;
            if (num <= 0) return [];
            if (num === 1) return [start];
            return Array.from({ length: num }, (_, i) =>
                parseFloat((start + (stop - start) * i / (num - 1)).toPrecision(10))
            );
        }
        if (isRandomizerValue(item)) {
            // Stored realization → use the concrete value(s) directly
            if (item.realization !== undefined && item.realization !== null) {
                return Array.isArray(item.realization) ? item.realization : [item.realization];
            }
            // No realization + size=N → expand to N independent randomizer objects
            if (typeof item.size === 'number' && item.size > 0) {
                const { size, ...rest } = item as RandomizerValue & { size: number };
                void size;
                return Array.from({ length: (item as RandomizerValue & { size: number }).size }, () => ({ ...rest, size: null }));
            }
        }
        return [item];
    });
}

/** Surgical counterpart to flattenListItems: sets the value at a given position in the
 *  *flattened* view of `items` back into the ORIGINAL (possibly Seq/randomizer-mixed) list,
 *  touching as little structure as possible instead of flattening the whole thing. ROADMAP
 *  ask ("if a Seq value is dragged, explode just that Seq chip into flat entries; if a plain
 *  value is dragged, just alter it in place") for the offset-marker/ring/cut drag handles:
 *  `=[Seq(0,0.25,0.5,0.75,1), 0.5]` dragging the flat position that came from the Seq's `0.25`
 *  entry becomes `[0, 0.25, 0.5, 0.75, 1, <newValue>, 0.5]` (that one Seq chip expanded in place,
 *  the touched slot set to the drag result, everything else — including the trailing plain `0.5`
 *  — left completely untouched); dragging the flat position that came from the plain `0.5` entry
 *  instead just replaces that literal in place, `[Seq(...), <newValue>]`, no explosion at all.
 *  Non-Seq items are treated as occupying exactly one flat slot (matches flattenListItems' own
 *  1-slot-per-item handling of everything that isn't a SeqItem/sized-unrealized-randomizer);
 *  `flatIndex` outside the flattened list's own range is a no-op (returns `items` unchanged) --
 *  callers computed `flatIndex` from the same flattened view they're displaying, so this should
 *  only happen if that view went stale mid-drag. */
export function explodeAndSetListValue(items: unknown[], flatIndex: number, newValue: number): unknown[] {
    let consumed = 0;
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (isStaticSeqItem(item)) {
            const { start, stop, num } = item;
            const slots = Math.max(num, 0);
            if (flatIndex >= consumed && flatIndex < consumed + slots) {
                const localIdx = flatIndex - consumed;
                const expanded = num === 1 ? [start] : Array.from({ length: num }, (_, k) =>
                    parseFloat((start + (stop - start) * k / (num - 1)).toPrecision(10)));
                // ROADMAP: "don't break the sequence when the dragged handle wasn't actually moved
                // (or moved back to the exact same value)" -- a no-op drag (mousedown+mouseup with
                // no real movement, or a drag that lands back on the same value) shouldn't explode
                // a Seq chip into flat literals just because the touched slot was visited; only a
                // GENUINE value change earns the explosion.
                if (Math.abs(expanded[localIdx] - newValue) < 1e-9) return items;
                expanded[localIdx] = newValue;
                return [...items.slice(0, i), ...expanded, ...items.slice(i + 1)];
            }
            consumed += slots;
            continue;
        }
        if (flatIndex === consumed) {
            const next = [...items];
            next[i] = newValue;
            return next;
        }
        consumed += 1;
    }
    return items;
}

/** Recursively strip __config_id__ and realization from any value (objects and arrays).
 *  These are frontend-only bookkeeping fields — never sent to the backend. */
export function stripConfigIds(v: unknown): unknown {
    if (Array.isArray(v)) return v.map(stripConfigIds);
    if (v && typeof v === 'object') {
        const result: Record<string, unknown> = {};
        for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
            if (k === '__config_id__' || k === 'realization') continue;
            result[k] = stripConfigIds(val);
        }
        return result;
    }
    return v;
}

// A visually-empty list is a valid editor state (see ListEditor.removeItem in ParameterRenderer.tsx),
// but several backend consumers (e.g. lattice cut_angles/progress, ring point lists) don't tolerate
// an actually-empty list and the request just fails. Substitute a single-element `[0]` placeholder
// for any array that's still empty right before it goes out, rather than blocking the UI from
// reaching empty in the first place. Applied uniformly (no per-param "is empty actually fine"
// metadata available here) -- a param that genuinely wants to send `[]` will instead send `[0]`,
// an accepted tradeoff per explicit request.
//
// Confirmed real exception: `create_ngon`'s own `angles`/`side_lengths` treat an actually-empty
// list as "auto-fill every entry" (`angles = (angles + [None] * n)[:n]`, all `None`) -- an explicit
// `[0]` there is NOT a harmless placeholder, it pins vertex 0's interior angle to a degenerate 0°
// spike, visibly collapsing an n-gon down to what looks like one fewer vertex (ROADMAP: "the ngon
// seems to insert one too few vertices" -- confirmed live: n=4 with default args produced a
// triangle). These two names are excluded from the fallback so they reach the backend genuinely
// empty, matching what `create_ngon` already expects.
const EMPTY_ARRAY_SAFE_PARAMS = new Set(['angles', 'side_lengths']);
// BUG FIX (direct catch: "the regularity field in smart shapes: it says the default is 1 - but
// when left empty it throws an error instead of using that default"): the flat `[0]` fallback
// above was itself the bug for any param whose real declared default ISN'T `[0]` -- `regularity`'s
// own default is `[1]`, and `[0]` there crashes the backend with "cannot convert float NaN to
// integer" (a regularity factor of 0 divides by zero somewhere in the generator math), just a
// different crash than the empty-list one it was meant to prevent. Now prefers the param's own
// REAL default (via `getParamDefault`, when the caller has one) over the generic `[0]` guess.
const emptyArrayFallback = (arr: unknown[], paramName?: string, getParamDefault?: (name: string) => unknown): unknown[] => {
    if (arr.length > 0 || (paramName && EMPTY_ARRAY_SAFE_PARAMS.has(paramName))) return arr;
    const realDefault = paramName ? getParamDefault?.(paramName) : undefined;
    if (Array.isArray(realDefault) && realDefault.length > 0) return realDefault;
    return [0];
};

/** Recursively flatten SeqItems in args (handles lists and dicts of lists).
 *  Scalar randomizers with a stored realization are replaced by their concrete value
 *  so the backend receives a plain number instead of a randomizer object. */
export function prepareArgsForApi(
    args: Record<string, unknown>,
    getParamDefault?: (name: string) => unknown,
): Record<string, unknown> {
    return Object.fromEntries(Object.entries(args).map(([k, v]) => {
        // Scalar randomizer with a stored realization → send the value directly
        if (isRandomizerValue(v) && v.realization !== undefined && v.realization !== null) {
            return [k, v.realization];
        }
        if (Array.isArray(v)) return [k, emptyArrayFallback(flattenListItems(v).map(stripConfigIds), k, getParamDefault)];
        if (v && typeof v === 'object' && !isSeqItem(v)) {
            // e.g. wiggle_args dict whose values are lists
            return [k, stripConfigIds(Object.fromEntries(
                Object.entries(v as Record<string, unknown>).map(([dk, dv]) =>
                    [dk, Array.isArray(dv) ? emptyArrayFallback(flattenListItems(dv).map(stripConfigIds)) : dv]
                )
            ))];
        }
        return [k, stripConfigIds(v)];
    }));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function parseToken(s: string): unknown {
    const n = Number(s);
    return s.trim() !== '' && !isNaN(n) ? n : s;
}

export type { ListItemTab };
