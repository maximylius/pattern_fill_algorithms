import { isRandomizerValue, isStaticSeqItem, type ParamInfo, type ParamMode, type RandomizerValue, type RandomizersData } from '../../../parameterHelpers';
import type { ConfigStore, ConfigValue } from '../../../configStoreHelpers';
import type { GroupColorRule } from '../../../types';

export type ShapeParams = ParamInfo[];
export type SmartShapesData = Record<string, ShapeParams>;
export type { RandomizersData };


/** Fraction of the viewport's smaller dimension a camera-locked smart shape's footprint fills
 *  (`computeCameraLockedScaleSteps`). */
export const FOOTPRINT_FRACTION = 0.35;

/** Stable fallback for shapeParams' `?? []` branches: a fresh `[]` each render cascades through
 *  visibleParams/presentOffsetTriples/offsetMarkers into an infinite-render loop. */
export const EMPTY_PARAMS: ShapeParams = [];

/** Must stay module-level: an inline array changes identity every render, feeding
 *  presentOffsetTriples' deps into a "Maximum update depth exceeded" loop. */
export const OFFSET_TRIPLES = [
    { key: 'anchor', label: 'Anchor', hint: 'Rigid whole-shape offset — moves everything together, always reaching the true outer edge.' },
    { key: 'vanishing_point', label: 'Vanishing Point', hint: "Moves only the shape's origin/apex point; the outer boundary stays on the true circle." },
    { key: 'concentric_offset', label: 'Concentric Offset', hint: 'Funnels inner rings toward this point; the outer ring always stays on the true circle.' },
] as const;

/** X/Y param pairs (from apply_geom_transforms) rendered as one row instead of two, with the
 *  matching `${key}_origin` pivot selector (when present) attached to the same row. */
export const AXIS_PAIRS = [
    { key: 'scale', label: 'Scale' },
    { key: 'skew', label: 'Skew' },
] as const;

export const SHAPE_DISPLAY_NAMES: Record<string, string> = {
    create_circle_rays:    'Circular Rays',
    create_circle_sectors: 'Circular Sectors',
    create_ngon:           'Polygon N-sided',
    create_smart_hex:      'Hexagon',
};
export const shapeLabel = (fn: string) => SHAPE_DISPLAY_NAMES[fn] ?? fn;

/** Like shapeLabel() but N-Sided Polygon becomes e.g. "7-sided Polygon". `shapeName` is the
 *  backend display name, not the Python function name, so the map above never matches it. */
export const instanceLabelBase = (shapeName: string, args: Record<string, unknown>, presetLabel?: string): string => {
    // A picked shape names its instances after itself ("Circle", "Heart"), not after its generator ("Circle Sectors"); the
    // alternative names in a preset label ("Superellipse / Squircle", "Lemniscate (Infinity)") are dropped.
    if (presetLabel) return presetLabel.split(/ \/ | \(/)[0].trim();
    if (shapeName === 'N-Sided Polygon' && typeof args['n'] === 'number' && Number.isFinite(args['n'])) {
        return `${args['n']}-sided Polygon`;
    }
    return shapeLabel(shapeName);
};


// ---------------------------------------------------------------------------
// Realization helpers
// ---------------------------------------------------------------------------

/**
 * Walk the flat backend realization array and assign realized values back to
 * the state list items (RandomizerValues).  SeqItems expand to `num` slots;
 * RandomizerValues with size=N occupy N consecutive slots.
 * For linked items (with __config_id__), also propagates via ConfigStore.
 */
export function mapListRealizations(
    stateItems: unknown[],
    flatRealizations: (unknown | null)[],
    configStore: ConfigStore,
): unknown[] {
    const result = [...stateItems];
    let realIdx = 0;
    for (let i = 0; i < result.length; i++) {
        const item = result[i];
        if (isStaticSeqItem(item)) {
            realIdx += item.num > 0 ? item.num : 0;
        } else if (isRandomizerValue(item)) {
            const sz = typeof item.size === 'number' && item.size > 1 ? item.size : 1;
            const slice = flatRealizations.slice(realIdx, realIdx + sz).filter(v => v !== null && v !== undefined);
            if (slice.length > 0) {
                const realization = sz === 1 ? slice[0] : slice;
                const configId = (item as Record<string, unknown>).__config_id__ as string | undefined;
                const updated: RandomizerValue = { ...item, realization };
                if (configId) configStore.updateConfig(configId, updated as ConfigValue);
                result[i] = configId ? { ...updated, __config_id__: configId } : updated;
            }
            realIdx += sz;
        } else {
            realIdx++;
        }
    }
    return result;
}

/**
 * Merge backend `realizations` into `args`, storing each realized value inside
 * its corresponding RandomizerValue.  For linked randomizers (those with
 * __config_id__), also updates the ConfigStore so every shape sharing that
 * config receives the same realization.
 */
export function storeRealizations(
    args: Record<string, unknown>,
    realizations: Record<string, unknown>,
    configStore: ConfigStore,
): Record<string, unknown> {
    const next = { ...args };
    for (const [key, realized] of Object.entries(realizations)) {
        const v = next[key];
        if (v === undefined || v === null) continue;
        if (isRandomizerValue(v)) {
            const updated: RandomizerValue = { ...(v as RandomizerValue), realization: realized };
            const configId = (v as Record<string, unknown>).__config_id__ as string | undefined;
            if (configId) configStore.updateConfig(configId, updated as ConfigValue);
            next[key] = configId ? { ...updated, __config_id__: configId } : updated;
        } else if (Array.isArray(v) && Array.isArray(realized)) {
            next[key] = mapListRealizations(v, realized as (unknown | null)[], configStore);
        }
    }
    return next;
}

/**
 * Remove the `realization` field from every RandomizerValue in `args`.
 * For linked randomizers, also clears the realization in the ConfigStore
 * so all other shapes sharing that config are cleared too (hierarchical sync).
 */
export function clearRealizations(
    args: Record<string, unknown>,
    configStore: ConfigStore,
): Record<string, unknown> {
    const next = { ...args };
    for (const [key, v] of Object.entries(next)) {
        if (isRandomizerValue(v) && 'realization' in v) {
            // eslint-disable-next-line @typescript-eslint/no-unused-vars
            const { realization: _r, ...rest } = v as RandomizerValue & { realization: unknown };
            const configId = (rest as Record<string, unknown>).__config_id__ as string | undefined;
            if (configId) configStore.updateConfig(configId, rest as ConfigValue);
            next[key] = rest;
        } else if (Array.isArray(v)) {
            let changed = false;
            const updated = v.map(item => {
                if (!isRandomizerValue(item) || !('realization' in item)) return item;
                changed = true;
                // eslint-disable-next-line @typescript-eslint/no-unused-vars
                const { realization: _r, ...rest } = item as RandomizerValue & { realization: unknown };
                const configId = (rest as Record<string, unknown>).__config_id__ as string | undefined;
                if (configId) configStore.updateConfig(configId, rest as ConfigValue);
                return rest;
            });
            if (changed) next[key] = updated;
        }
    }
    return next;
}

/** One fill color per ring, index-aligned with `groupKeys`, for the ghost overlay. Not
 *  `groupRingsByColor` (svg_shape.ts): that buckets/reorders by color, losing the per-polygon
 *  alignment the ghost needs. */
export function computeRingColors(
    groupKeys: number[][], groupBy: string[], rule: GroupColorRule, resolvedColors: Record<string, string>,
): (string | undefined)[] {
    const axes = rule.groupBy && rule.groupBy.length ? rule.groupBy : groupBy;
    const axisIdx = axes.map(a => groupBy.indexOf(a));
    return groupKeys.map(gk => {
        const sub = axisIdx.map(idx => gk[idx]);
        const jkey = JSON.stringify(sub);
        return resolvedColors[jkey] ?? '#808080';
    });
}

export function isFuncRepr(val: unknown): boolean {
    return typeof val === 'string' && val.startsWith('<');
}
/** Return the appropriate `size` value for a randomizer given the parent param.
 *  null → leave blank (single value). */
export function computeDefaultSize(paramName: string, param: ParamInfo | undefined): number | null {
    if (paramName === 'inner_cntrd_rel') return 2;
    if (!param) return null;
    const t = param.type;
    if (t === 'int' || t === 'float' || t === 'bool' || t === 'str') return null;
    if (t === 'tuple' && Array.isArray(param.default)) return (param.default as unknown[]).length || null;
    if (t === 'list' && Array.isArray(param.default) && (param.default as unknown[]).length > 0)
        return (param.default as unknown[]).length;
    return null;
}

export function toDumbLabel(label: string): string {
    return label.replace(/Smart/g, 'Dumb').replace(/smart/g, 'dumb');
}

export function isParamValueEmpty(p: ParamInfo, val: unknown): boolean {
    if (p.type === 'bool') return false;
    if (p.type === 'list') return !Array.isArray(val) || (val as unknown[]).length === 0;
    return val === null || val === undefined || val === '';
}

export function computeInvalidParams(
    params: ParamInfo[],
    args: Record<string, unknown>,
    modes: Record<string, ParamMode>,
): Set<string> {
    const invalid = new Set<string>();
    for (const p of params) {
        // Skip if param has any default (including None) — only truly required params have has_default=false
        if (p.has_default !== false) continue;
        if (isFuncRepr(p.default) || p.name === 'plot') continue;
        const mode = modes[p.name] ?? 'static';
        if (mode !== 'static') continue; // randomizer / reactive → valid
        if (isParamValueEmpty(p, args[p.name])) invalid.add(p.name);
    }
    return invalid;
}

/** Informational vertex-count thresholds: only the display color / "may be slow" note change. */
export const VERTEX_INFO_THRESHOLD = 3_000;
export const VERTEX_WARN_THRESHOLD = 20_000;
export const VERTEX_DANGER_THRESHOLD = 100_000;
