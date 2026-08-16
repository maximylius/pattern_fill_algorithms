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
    constraints?: Record<string, number | null>[];
};

/** Map annotated-types constraints to HTML input min/max/step props. */
export function constraintsToInputProps(constraints?: Record<string, number | null>[]) {
    const props: { min?: number; max?: number; step?: number } = {};
    for (const c of constraints ?? []) {
        if (c.ge != null) props.min = c.ge;
        else if (c.gt != null) props.min = c.gt;
        if (c.le != null) props.max = c.le;
        else if (c.lt != null) props.max = c.lt;
        if (c.multiple_of != null) props.step = c.multiple_of;
    }
    return props;
}

export type ParamMode = 'static' | 'random' | 'reactive' | 'calc';

export type NumberInputConfig = {
    min?: number;
    max?: number;
    step?: number;
};

// ---------------------------------------------------------------------------
// Sequence item (represents numpy.linspace)
// ---------------------------------------------------------------------------

export type SeqItem = { __seq__: true; start: number; stop: number; num: number; __config_id__?: string };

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
        if (isSeqItem(item)) {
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
const emptyArrayFallback = (arr: unknown[]): unknown[] => arr.length > 0 ? arr : [0];

/** Recursively flatten SeqItems in args (handles lists and dicts of lists).
 *  Scalar randomizers with a stored realization are replaced by their concrete value
 *  so the backend receives a plain number instead of a randomizer object. */
export function prepareArgsForApi(args: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(args).map(([k, v]) => {
        // Scalar randomizer with a stored realization → send the value directly
        if (isRandomizerValue(v) && v.realization !== undefined && v.realization !== null) {
            return [k, v.realization];
        }
        if (Array.isArray(v)) return [k, emptyArrayFallback(flattenListItems(v).map(stripConfigIds))];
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
