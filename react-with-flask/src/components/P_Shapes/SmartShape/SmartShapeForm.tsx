import { useState, useEffect, useRef, useCallback, useContext, useMemo } from 'react';
import { cachedFetch } from '../../../apiCache';
import { Form, Button, Badge, Spinner, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { TbGeometry } from 'react-icons/tb';
import { MdBookmarkAdd, MdLock, MdLockOpen } from 'react-icons/md';
import { FaStar, FaRegStar } from 'react-icons/fa';
import { getSmartShapeFavorites, toggleSmartShapeFavorite } from './smartShapeFavorites';
import { GiRollingDices } from 'react-icons/gi';
import { ParameterRenderer, ListEditor, ChipListEditor, TupleEditor, ModeSelect, NumericInput, TooltipLabel, SimpleInput } from './ParameterRenderer';
import { prepareArgsForApi, isRandomizerValue, isSeqItem, isChannelBoundValue, pickBestRandomizer, constraintsToInputProps, flattenListItems, explodeAndSetListValue, type ParamInfo, type ParamMode, type RandomizerValue, type RandomizersData } from '../../../parameterHelpers';
import { ReactivePicker } from '../ParamValueEditors/ReactivePicker';
import { ReactiveLayersContext, type LayerOption } from '../../../reactiveHelpers';
import ChannelParamEditorModal from '../ParamValueEditors/ChannelParamEditorModal';
import { CalcPicker } from '../ParamValueEditors/CalcPicker';
import { useEditorStore } from '../../../stores/editorStore';
import { type CalculationValue } from '../../../calcHelpers';
import { ConfigStoreContext, type ConfigStore, type ConfigValue } from '../../../configStoreHelpers';
import { nextShapeLabel } from '../../../utils/shapeLabels';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { useDebouncedFetch } from '../ParamValueEditors/useDebouncedFetch';
import type { ShapeGrouping, GroupColorRule, HierarchicalGroupColorRule } from '../../../types';
import { IMPLICIT_SINGLE_GROUP, getEffectiveGrouping } from '../../../types';
import { GroupColorRuleSection, flattenHierarchicalRule } from '../ParamValueEditors/GroupColorRuleSection';

export type ShapeParams = ParamInfo[];
export type SmartShapesData = Record<string, ShapeParams>;
export type { RandomizersData };

const PRESETS_KEY = 'smart-shape-presets';

/** Stable fallback for shapeParams' `?? []` / `: []` branches — a fresh `[]` literal there gets a
 *  new reference every render, which cascades through visibleParams/presentOffsetTriples/
 *  offsetMarkers (see their own useMemo comments) — part of a real, confirmed infinite-render loop. */
const EMPTY_PARAMS: ShapeParams = [];

/** Hoisted out of the component body — this is a pure constant with no dependency on props/state,
 *  but declaring it inline in the render body created a fresh array (and fresh objects inside it)
 *  every render, which fed into presentOffsetTriples' dependency chain (see offsetMarkers' comment)
 *  and contributed to a real, confirmed "Maximum update depth exceeded" loop. */
const OFFSET_TRIPLES = [
    { key: 'anchor', label: 'Anchor', hint: 'Rigid whole-shape offset — moves everything together, always reaching the true outer edge.' },
    { key: 'vanishing_point', label: 'Vanishing Point', hint: "Moves only the shape's origin/apex point; the outer boundary stays on the true circle." },
    { key: 'concentric_offset', label: 'Concentric Offset', hint: 'Funnels inner rings toward this point; the outer ring always stays on the true circle.' },
] as const;

/** X/Y param pairs (from apply_geom_transforms) rendered as one row instead of two, with the
 *  matching `${key}_origin` pivot selector (when present) attached to the same row. */
const AXIS_PAIRS = [
    { key: 'scale', label: 'Scale' },
    { key: 'skew', label: 'Skew' },
] as const;

const SHAPE_DISPLAY_NAMES: Record<string, string> = {
    create_circle_rays:    'Circular Rays',
    create_circle_sectors: 'Circular Sectors',
    create_ngon:           'Polygon N-sided',
    create_smart_hex:      'Hexagon',
};
const shapeLabel = (fn: string) => SHAPE_DISPLAY_NAMES[fn] ?? fn;

/** Label base for a new shape instance — same as shapeLabel() except N-Sided Polygon, where the
 *  generic "N-Sided" is replaced with the actual side count (e.g. "7-sided Polygon"), since
 *  "N-Sided" is a category placeholder, not a real instance name. `selectedShape` holds the
 *  backend's display name directly (e.g. "N-Sided Polygon"), not the Python function name —
 *  the map above never matches on the latter. */
const instanceLabelBase = (shapeName: string, args: Record<string, unknown>): string => {
    if (shapeName === 'N-Sided Polygon' && typeof args['n'] === 'number' && Number.isFinite(args['n'])) {
        return `${args['n']}-sided Polygon`;
    }
    return shapeLabel(shapeName);
};

type Preset = {
    id: string;
    name: string;
    shapeName: string;
    args: Record<string, unknown>;
    modes?: Record<string, ParamMode>;
};

function loadPresets(): Preset[] {
    try { return JSON.parse(localStorage.getItem(PRESETS_KEY) || '[]'); }
    catch { return []; }
}
function savePresets(presets: Preset[]) {
    localStorage.setItem(PRESETS_KEY, JSON.stringify(presets));
}

const SSF_KEY = 'smart-shape-form-last';
function lsGetSSF(): Record<string, unknown> {
    try { return JSON.parse(localStorage.getItem(SSF_KEY) ?? 'null') ?? {}; } catch { return {}; }
}

// ---------------------------------------------------------------------------
// Realization helpers
// ---------------------------------------------------------------------------

/**
 * Walk the flat backend realization array and assign realized values back to
 * the state list items (RandomizerValues).  SeqItems expand to `num` slots;
 * RandomizerValues with size=N occupy N consecutive slots.
 * For linked items (with __config_id__), also propagates via ConfigStore.
 */
function mapListRealizations(
    stateItems: unknown[],
    flatRealizations: (unknown | null)[],
    configStore: ConfigStore,
): unknown[] {
    const result = [...stateItems];
    let realIdx = 0;
    for (let i = 0; i < result.length; i++) {
        const item = result[i];
        if (isSeqItem(item)) {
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
function storeRealizations(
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
function clearRealizations(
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

/** One fill color per ring, index-aligned with `groupKeys` (same order the shape's own rings/
 *  `ghostPolygons` carry) -- for the drag-preview ghost overlay. Deliberately NOT
 *  `groupRingsByColor` (svg_shape.ts): that helper buckets/reorders rings by distinct color for
 *  the real multi-<path> rendering, which would lose the per-index alignment the ghost overlay
 *  needs (it draws one `<path>` per ORIGINAL polygon, not one per color bucket). Same per-ring
 *  projection/lookup logic as `groupRingsByColor`, just without the bucketing step. */
function computeRingColors(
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

function isFuncRepr(val: unknown): boolean {
    return typeof val === 'string' && val.startsWith('<');
}
/** Return the appropriate `size` value for a randomizer given the parent param.
 *  null → leave blank (single value). */
function computeDefaultSize(paramName: string, param: ParamInfo | undefined): number | null {
    if (paramName === 'inner_cntrd_rel') return 2;
    if (!param) return null;
    const t = param.type;
    if (t === 'int' || t === 'float' || t === 'bool' || t === 'str') return null;
    if (t === 'tuple' && Array.isArray(param.default)) return (param.default as unknown[]).length || null;
    if (t === 'list' && Array.isArray(param.default) && (param.default as unknown[]).length > 0)
        return (param.default as unknown[]).length;
    return null;
}

// ---------------------------------------------------------------------------
// RandomizerPicker — searchable list of randomizer classes + sub-param form
// ---------------------------------------------------------------------------
export function RandomizerPicker({ value, onChange, randomizersData, parentParamType, parentDefaultValue, parentParamName }: {
    value: unknown;
    onChange: (v: unknown) => void;
    randomizersData: RandomizersData;
    parentParamType?: string;
    parentDefaultValue?: unknown;
    parentParamName?: string;
}) {
    const rv = isRandomizerValue(value) ? value : null;
    const currentType = rv?.__type__ ?? '';
    const allTypes = Object.keys(randomizersData);
    const [search, setSearch] = useState('');
    const [open, setOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node))
                setOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    const parentParamInfo: ParamInfo | undefined = parentParamType !== undefined
        ? { name: parentParamName ?? '', type: parentParamType, default: parentDefaultValue } as ParamInfo
        : undefined;

    const selectType = (typeName: string) => {
        const params = randomizersData[typeName] ?? [];
        const init: RandomizerValue = { __type__: typeName };
        const defSize = computeDefaultSize(parentParamName ?? '', parentParamInfo);
        // Seed a low/high-style randomizer's range from the parent field's own default value
        // (0.5x-1x of it) instead of the randomizer function's generic low/high defaults, so a
        // field with e.g. default=10 gets a sensible range like [5, 10] out of the box rather
        // than always the same [0, 1]-ish constant regardless of what field it's attached to.
        const parentNum = (parentParamType === 'int' || parentParamType === 'float') && typeof parentDefaultValue === 'number'
            ? parentDefaultValue : null;
        const hasLowHigh = params.some(pp => pp.name === 'low') && params.some(pp => pp.name === 'high');
        const isIntParent = parentParamType === 'int';
        const roundIfInt = (v: number) => isIntParent ? Math.round(v) : v;
        for (const p of params) {
            if ((p.name === 'n' || p.name === 'n_steps') && parentParamType === 'list' && Array.isArray(parentDefaultValue)) {
                init[p.name] = (parentDefaultValue as unknown[]).length;
            } else if (p.name === 'size') {
                init[p.name] = defSize;
            } else if (p.name === 'choices' && (parentParamInfo?.element_options?.length ?? 0) > 0) {
                init[p.name] = parentParamInfo!.element_options;
            } else if (p.name === 'low' && hasLowHigh && parentNum !== null) {
                init[p.name] = roundIfInt(Math.min(parentNum * 0.5, parentNum));
            } else if (p.name === 'high' && hasLowHigh && parentNum !== null) {
                init[p.name] = roundIfInt(Math.max(parentNum * 0.5, parentNum));
            } else {
                init[p.name] = p.default ?? null;
            }
        }
        onChange(init);
        setOpen(false);
        setSearch('');
    };

    // Auto-select best-fit type on mount if nothing is selected
    useEffect(() => {
        if (!currentType && allTypes.length > 0) {
            selectType(pickBestRandomizer(parentParamInfo, allTypes));
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [allTypes.length]);

    const updateParam = (key: string, val: unknown) => {
        onChange({ ...(rv ?? { __type__: currentType }), [key]: val });
    };

    const randParams = currentType ? (randomizersData[currentType] ?? []) : [];
    const stripped = (t: string) => t.replace(/^Randomizer/, '').replace(/^Rand/, '');
    const filtered = search
        ? allTypes.filter(t => stripped(t).toLowerCase().includes(search.toLowerCase()))
        : allTypes;

    return (
        <div>
            {/* Type selector */}
            <div ref={containerRef} className="position-relative mb-1">
                <Form.Control size="sm"
                    value={open ? search : stripped(currentType)}
                    placeholder="Select randomizer…"
                    onFocus={() => { setSearch(''); setOpen(true); }}
                    onChange={e => setSearch(e.target.value)}
                    style={{ fontSize: '0.75rem' }} />
                {open && (
                    <div className="border rounded bg-white shadow"
                        style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 300, maxHeight: '150px', overflowY: 'auto' }}>
                        <div className="px-2 pt-1" style={{ fontSize: '0.65rem', color: '#888', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                            Randomizers
                        </div>
                        {filtered.map(t => (
                            <div key={t}
                                className={`px-2 py-1 ${t === currentType ? 'bg-primary text-white' : ''}`}
                                style={{ cursor: 'pointer', fontSize: '0.78rem' }}
                                onMouseDown={() => selectType(t)}>
                                {stripped(t)}
                            </div>
                        ))}
                        <div className="px-2 pt-1 border-top mt-1" style={{ fontSize: '0.65rem', color: '#888', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                            Custom
                        </div>
                        <div className="px-2 py-1 text-muted" style={{ fontSize: '0.75rem' }}>None defined</div>
                    </div>
                )}
            </div>
            {/* Sub-form */}
            {currentType && randParams.length > 0 && (
                <div className="ms-1 border-start ps-2">
                    {randParams.map(p => {
                        if ((p.name === 'n' || p.name === 'n_steps') && parentParamType !== 'list') return null;
                        // Hide size for single-value params (only list types can produce multiple values)
                        if (p.name === 'size' && parentParamType !== 'list') return null;
                        return (
                            <div key={p.name} className="d-flex align-items-center gap-1 mb-1">
                                <span style={{ minWidth: '3.5rem', fontSize: '0.7rem', color: '#555' }}>{p.name}</span>
                                <SimpleInput info={p} val={rv?.[p.name] ?? p.default} onChange={v => updateParam(p.name, v)} />
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

// Fallback used while /api/load-interface/wiggle-params is still loading
const WIGGLE_FALLBACK: ShapeParams = [
    { name: 'amplitude',          default: [0.05],       type: 'list', element_type: 'float'  },
    { name: 'wavelength',         default: [0.2],        type: 'list', element_type: 'float'  },
    { name: 'noise_style',        default: ['organic'],  type: 'list', element_type: 'str', element_options: ['organic', 'jagged'] },
    { name: 'smoothness',         default: [0.1],        type: 'list', element_type: 'float'  },
    { name: 'anchor_strictness',  default: [0.5],        type: 'list', element_type: 'float'  },
    { name: 'seed',               default: [null],       type: 'list', element_type: 'int'    },
];

// ---------------------------------------------------------------------------
// WiggleEditor — special composite for edge_wiggle / ring_wiggle (dict-of-lists,
// fed through make_artistic_curve_param_variants on the backend — one value per
// edge/ring, cycled)
// ---------------------------------------------------------------------------
function WiggleEditor({ label, id, value, onChange, wiggleDefaults, randomizersData }: {
    label: string;
    id: string;
    value: unknown;
    onChange: (v: unknown) => void;
    wiggleDefaults: ShapeParams;
    randomizersData?: RandomizersData;
}) {
    const defs = wiggleDefaults.length > 0 ? wiggleDefaults : WIGGLE_FALLBACK;

    // Enabled when value is a non-empty, non-array object (dict); disabled when [], {}, or absent
    // — the backend's own default is {} (not []) for these dict params, so an empty object must
    // read as "off", not "on".
    const isEnabled = typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length > 0;
    const dict = (isEnabled ? value : {}) as Record<string, unknown[]>;

    const getParamList = (p: ParamInfo): unknown[] => {
        const v = dict[p.name];
        // An explicit [] (user removed the last chip) is a legitimate state, not "unset" — only
        // fall back to the param default when the key is genuinely absent from the dict, matching
        // the plain ListEditor's own "don't force it back to non-empty" convention.
        if (Array.isArray(v)) return v;
        return Array.isArray(p.default) ? p.default as unknown[] : [p.default];
    };

    const buildDict = () => Object.fromEntries(defs.map(p => [p.name, getParamList(p)]));

    const handleParamChange = (name: string, newList: unknown[]) =>
        onChange({ ...dict, [name]: newList });

    const labelStyle: React.CSSProperties = { minWidth: '5.5rem', fontSize: '0.72rem' };
    const bs: React.CSSProperties = { fontSize: '0.55rem', verticalAlign: 'middle', marginLeft: '3px' };

    return (
        <div>
            <Form.Check type="switch" id={id} checked={isEnabled}
                label={<span style={{ fontSize: '0.75rem' }}>{label}</span>}
                onChange={e => onChange(e.target.checked ? buildDict() : {})} />
            {isEnabled && defs.map(p => (
                <div key={p.name} className="d-flex align-items-center gap-2 mb-1 mt-1">
                    {p.description ? (
                        <OverlayTrigger placement="top" overlay={<Tooltip style={{ fontSize: '0.72rem' }}>{p.description}</Tooltip>}>
                            <span style={{ ...labelStyle, cursor: 'help', textDecorationLine: 'underline', textDecorationStyle: 'dotted', textUnderlineOffset: '2px' }}>
                                {p.name}
                                {p.element_type && <Badge bg="secondary" style={bs}>{p.element_type}</Badge>}
                            </span>
                        </OverlayTrigger>
                    ) : (
                        <span style={labelStyle}>
                            {p.name}
                            {p.element_type && <Badge bg="secondary" style={bs}>{p.element_type}</Badge>}
                        </span>
                    )}
                    <ListEditor value={getParamList(p)} onChange={v => handleParamChange(p.name, v as unknown[])} randomizersData={randomizersData} paramName={p.name} paramDefault={p.default} elementType={p.element_type} />
                </div>
            ))}
        </div>
    );
}

// ---------------------------------------------------------------------------
// CutWiggleEditor — special composite for cut_wiggle (flat scalar dict, passed
// straight to make_artistic_curve on the backend — one value shared by all cuts,
// not cycled per-element like edge_wiggle/ring_wiggle)
// ---------------------------------------------------------------------------
function CutWiggleEditor({ value, onChange, wiggleDefaults }: {
    value: unknown;
    onChange: (v: unknown) => void;
    wiggleDefaults: ShapeParams;
}) {
    const defs = wiggleDefaults.length > 0 ? wiggleDefaults : WIGGLE_FALLBACK;

    // Same {} vs {}-empty-means-off distinction as WiggleEditor above.
    const isEnabled = typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length > 0;
    const dict = (isEnabled ? value : {}) as Record<string, unknown>;

    const scalarDefault = (p: ParamInfo): unknown =>
        Array.isArray(p.default) ? p.default[0] : p.default;

    const getScalar = (p: ParamInfo): unknown =>
        p.name in dict ? dict[p.name] : scalarDefault(p);

    const buildDict = () => Object.fromEntries(defs.map(p => [p.name, scalarDefault(p)]));

    const handleParamChange = (name: string, v: unknown) => onChange({ ...dict, [name]: v });

    const labelStyle: React.CSSProperties = { minWidth: '5.5rem', fontSize: '0.72rem' };
    const bs: React.CSSProperties = { fontSize: '0.55rem', verticalAlign: 'middle', marginLeft: '3px' };

    return (
        <div>
            <Form.Check type="switch" id="cut_wiggle-enable" checked={isEnabled}
                label={<span style={{ fontSize: '0.75rem' }}>cut_wiggle</span>}
                onChange={e => onChange(e.target.checked ? buildDict() : {})} />
            {isEnabled && defs.map(p => {
                const elType = p.element_type ?? 'float';
                const current = getScalar(p);
                let input: React.ReactNode;
                if ((p.element_options?.length ?? 0) > 0) {
                    const opts = p.element_options as (string | number)[];
                    input = (
                        <Form.Select size="sm" value={String(current)}
                            onChange={e => {
                                const raw = e.target.value;
                                const matched = opts.find(o => String(o) === raw);
                                handleParamChange(p.name, matched !== undefined ? matched : raw);
                            }}>
                            {opts.map(o => <option key={String(o)} value={String(o)}>{String(o)}</option>)}
                        </Form.Select>
                    );
                } else if (elType === 'bool') {
                    input = <Form.Check type="switch" id={`cut-wiggle-${p.name}`} checked={!!current}
                        onChange={e => handleParamChange(p.name, e.target.checked)} />;
                } else if (elType === 'int' || elType === 'float') {
                    input = <NumericInput value={current} onChange={v => handleParamChange(p.name, v)}
                        isFloat={elType === 'float'} defaultValue={typeof scalarDefault(p) === 'number' ? scalarDefault(p) as number : null}
                        allowNull={p.name === 'seed'} />;
                } else {
                    input = <Form.Control size="sm" type="text" value={current as string ?? ''}
                        onChange={e => handleParamChange(p.name, e.target.value)} />;
                }
                return (
                    <div key={p.name} className="d-flex align-items-center gap-2 mb-1 mt-1">
                        {p.description ? (
                            <OverlayTrigger placement="top" overlay={<Tooltip style={{ fontSize: '0.72rem' }}>{p.description}</Tooltip>}>
                                <span style={{ ...labelStyle, cursor: 'help', textDecorationLine: 'underline', textDecorationStyle: 'dotted', textUnderlineOffset: '2px' }}>
                                    {p.name}
                                    <Badge bg="secondary" style={bs}>{elType}</Badge>
                                </span>
                            </OverlayTrigger>
                        ) : (
                            <span style={labelStyle}>
                                {p.name}
                                <Badge bg="secondary" style={bs}>{elType}</Badge>
                            </span>
                        )}
                        <div className="flex-grow-1">{input}</div>
                    </div>
                );
            })}
        </div>
    );
}

// ---------------------------------------------------------------------------
// InputWithRandom — wraps any static input; random/reactive modes open a modal
// ---------------------------------------------------------------------------
function InputWithRandom({ paramKey, param, value, onChange, mode, onModeChange, randomizersData, moduleName, children }: {
    paramKey: string;
    param: ParamInfo;
    value: unknown;
    onChange: (v: unknown) => void;
    mode: ParamMode;
    onModeChange: (m: ParamMode) => void;
    randomizersData: RandomizersData;
    moduleName?: string;
    children: React.ReactNode;
}) {
    const [modalShow, setModalShow] = useState(false);
    const [focused, setFocused] = useState(false);
    const wrapRef = useRef<HTMLDivElement>(null);

    // Pill shown once this field is channel-bound — click to reopen the modal, × to revert to a
    // plain static value. ROADMAP #41: every dynamic value is a channel now, so there's only ever
    // this one mode to show a pill for (no separate Rndm/React/Calc pills anymore).
    if (mode === 'channel') {
        return (
            <>
                <div className="d-flex align-items-center gap-1 border rounded px-2"
                    style={{ background: '#fff', minHeight: '1.8rem', fontSize: '0.75rem', fontFamily: 'monospace', cursor: 'pointer' }}
                    onClick={() => setModalShow(true)}>
                    <span style={{ color: '#be185d' }}>Chnl</span>
                    <button onMouseDown={e => { e.preventDefault(); e.stopPropagation(); onModeChange('static'); }}
                        onClick={e => e.stopPropagation()}
                        style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: '#888', fontSize: '0.7rem', lineHeight: 1, marginLeft: '2px' }}>
                        ×
                    </button>
                </div>
                <ChannelParamEditorModal
                    show={modalShow}
                    onHide={() => setModalShow(false)}
                    onCommit={v => { onChange(v); onModeChange('channel'); setModalShow(false); }}
                    value={value}
                    randomizersData={randomizersData}
                    paramType={param.type}
                    paramDefault={param.default}
                    paramName={paramKey}
                    paramInfo={param}
                    moduleName={moduleName}
                />
            </>
        );
    }

    return (
        <div ref={wrapRef} style={{ position: 'relative' }}
            onFocus={() => setFocused(true)}
            onBlur={e => { if (!wrapRef.current?.contains(e.relatedTarget as Node)) setFocused(false); }}>
            <div>{children}</div>
            {focused && (
                // Same floating-dropdown look as ListEditor's own "+ Add Dynamic" (ParameterRenderer.tsx)
                // for a scalar field — just without "+ Add Sequence", which only makes sense for lists.
                <div style={{
                    position: 'absolute', left: 0, right: 0, zIndex: 1050,
                    background: 'white', border: '1px solid #dee2e6', borderRadius: '4px',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.15)', marginTop: '2px',
                }}>
                    <button
                        // preventDefault on mousedown keeps the input's focus (and this dropdown
                        // mounted) through the click, instead of the blur it would otherwise fire
                        // first stealing focus and unmounting the dropdown before onClick runs.
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => setModalShow(true)}
                        title="Bind to a channel (random / reactive / calc / manual / optimizing)"
                        style={{
                            display: 'block', width: '100%', textAlign: 'left',
                            padding: '5px 10px', background: 'none', border: 'none',
                            cursor: 'pointer', fontSize: '0.78rem', color: '#be185d',
                        }}>
                        + Add Dynamic
                    </button>
                </div>
            )}
            <ChannelParamEditorModal
                show={modalShow}
                onHide={() => setModalShow(false)}
                onCommit={v => { onChange(v); onModeChange('channel'); setModalShow(false); }}
                value={value}
                randomizersData={randomizersData}
                paramType={param.type}
                paramDefault={param.default}
                paramName={paramKey}
                paramInfo={param}
                moduleName={moduleName}
            />
        </div>
    );
}

// ---------------------------------------------------------------------------
// DynamicNumberInput — a single number field (e.g. one ordinate of a pivot-origin
// tuple) that can itself be channel-bound. Same focus-triggered "+ Dynamic"
// affordance as InputWithRandom, scaled down for tight inline rows.
// ---------------------------------------------------------------------------
function DynamicNumberInput({ value, onChange, title, width = '3.2rem', paramName }: {
    value: unknown;
    onChange: (v: unknown) => void;
    title?: string;
    width?: string;
    paramName?: string;
}) {
    const [modalShow, setModalShow] = useState(false);
    const [focused, setFocused] = useState(false);
    const wrapRef = useRef<HTMLDivElement>(null);
    const bound = isChannelBoundValue(value) ? value : null;

    if (bound) {
        return (
            <>
                <span
                    onClick={() => setModalShow(true)}
                    title="Dynamic (channel-bound) — click to edit"
                    style={{ cursor: 'pointer', color: '#be185d', fontSize: '0.68rem', fontFamily: 'monospace', border: '1px solid #dee2e6', borderRadius: '3px', padding: '1px 4px', display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                    Chnl
                    <button onMouseDown={e => { e.preventDefault(); e.stopPropagation(); onChange(0); }}
                        onClick={e => e.stopPropagation()}
                        style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: '#888', fontSize: '0.65rem', lineHeight: 1 }}>
                        ×
                    </button>
                </span>
                <ChannelParamEditorModal show={modalShow} onHide={() => setModalShow(false)}
                    onCommit={v => { onChange(v); setModalShow(false); }} value={value}
                    paramName={paramName} paramType="float" />
            </>
        );
    }

    return (
        <div ref={wrapRef} style={{ position: 'relative', display: 'inline-block' }}
            onFocus={() => setFocused(true)}
            onBlur={e => { if (!wrapRef.current?.contains(e.relatedTarget as Node)) setFocused(false); }}>
            <input type="number" step="any" value={value as number}
                onChange={e => onChange(parseFloat(e.target.value) || 0)}
                style={{ width, fontSize: '0.68rem', padding: '1px 3px', border: '1px solid #ced4da', borderRadius: '3px' }}
                title={title} />
            {focused && (
                <div style={{
                    position: 'absolute', top: '100%', left: 0, zIndex: 1050,
                    background: 'white', border: '1px solid #dee2e6', borderRadius: '4px',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.15)', marginTop: '2px', whiteSpace: 'nowrap',
                }}>
                    <button
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => setModalShow(true)}
                        title="Bind to a channel"
                        style={{
                            display: 'block', width: '100%', textAlign: 'left',
                            padding: '4px 8px', background: 'none', border: 'none',
                            cursor: 'pointer', fontSize: '0.7rem', color: '#be185d',
                        }}>
                        + Add Dynamic
                    </button>
                </div>
            )}
            <ChannelParamEditorModal show={modalShow} onHide={() => setModalShow(false)}
                onCommit={v => { onChange(v); setModalShow(false); }} value={value}
                paramName={paramName} paramType="float" />
        </div>
    );
}

// ---------------------------------------------------------------------------
// renderInput — dispatches to the right input component
// ---------------------------------------------------------------------------
function renderInput(
    key: string,
    info: ParamInfo,
    val: unknown,
    onChange: (v: unknown) => void,
    mode: ParamMode,
    onModeChange: (m: ParamMode) => void,
    randomizersData: RandomizersData,
    wiggleDefaults: ShapeParams,
    moduleName?: string,
    imageLayers?: LayerOption[],
    shapeLayers?: LayerOption[],
) {
    if (key === 'edge_wiggle' || key === 'ring_wiggle')
        return <WiggleEditor label={key} id={`${key}-enable`} value={val} onChange={onChange} wiggleDefaults={wiggleDefaults} randomizersData={randomizersData} />;
    if (key === 'cut_wiggle') return <CutWiggleEditor value={val} onChange={onChange} wiggleDefaults={wiggleDefaults} />;

    // List inputs: static mode shows ListEditor with per-element randomizer support;
    // random mode replaces the whole list with a single randomizer.
    if (info.type === 'list') {
        if (mode === 'random') return <RandomizerPicker value={val} onChange={onChange} randomizersData={randomizersData} parentParamType={info.type} parentDefaultValue={info.default} parentParamName={key} />;
        if (mode === 'reactive') return <div style={{ padding: '6px 8px', border: '1px solid #d1fae5', borderRadius: '4px', background: '#f0fdf4' }}><ReactivePicker value={val} onChange={onChange} imageLayers={imageLayers} shapeLayers={shapeLayers} /></div>;
        if (mode === 'calc') return <div style={{ padding: '6px 8px', border: '1px solid #fde68a', borderRadius: '4px', background: '#fffbeb' }}><CalcPicker value={val as CalculationValue} onChange={onChange} randomizersData={randomizersData} paramInfo={info} moduleName={moduleName} /></div>;
        return <ListEditor value={val} onChange={onChange} randomizersData={randomizersData} moduleName={moduleName} paramName={key} paramDefault={info.default} elementType={info.element_type} />;
    }

    const cp = constraintsToInputProps(info.constraints);
    const staticInput = (() => {
        if (info.type === 'tuple') return <TupleEditor value={val} info={info} onChange={onChange} />;
        // A scalar Literal[...] param — render as a dropdown of its exact allowed values instead
        // of a free-text input that could be typo'd into a value the backend silently ignores.
        if ((info.element_options?.length ?? 0) > 0) {
            const opts = info.element_options as (string | number)[];
            const current = (val ?? info.default) as string | number;
            return (
                <Form.Select size="sm" value={String(current)}
                    onChange={e => {
                        const raw = e.target.value;
                        const matched = opts.find(o => String(o) === raw);
                        onChange(matched !== undefined ? matched : raw);
                    }}>
                    {opts.map(o => <option key={String(o)} value={String(o)}>{String(o)}</option>)}
                </Form.Select>
            );
        }
        if (info.type === 'bool') {
            return <Form.Check type="switch" id={`param-${key}`} checked={!!val}
                onChange={e => onChange(e.target.checked)} />;
        }
        const nullable = info.has_default === true && info.default === null;
        const defaultNum = typeof info.default === 'number' ? info.default : null;
        if (info.type === 'int') {
            return <NumericInput value={val} onChange={onChange} isFloat={false}
                defaultValue={defaultNum} min={cp.min} max={cp.max}
                step={cp.step ?? 1} allowNull={nullable} />;
        }
        if (info.type === 'float') {
            const step = key === 'apex' ? 0.01 : (cp.step ?? 'any');
            return <NumericInput value={val} onChange={onChange} isFloat={true}
                defaultValue={defaultNum} min={cp.min} max={cp.max}
                step={step} allowNull={nullable} />;
        }
        return <Form.Control size="sm" type="text" value={val as string ?? ''}
            onChange={e => onChange(e.target.value)} />;
    })();

    return (
        <InputWithRandom paramKey={key} param={info} value={val} onChange={onChange}
            mode={mode} onModeChange={onModeChange} randomizersData={randomizersData}
            moduleName={moduleName}>
            {staticInput}
        </InputWithRandom>
    );
}

// ---------------------------------------------------------------------------
// SmartShapeForm
// ---------------------------------------------------------------------------
function toDumbLabel(label: string): string {
    return label.replace(/Smart/g, 'Dumb').replace(/smart/g, 'dumb');
}

function isParamValueEmpty(p: ParamInfo, val: unknown): boolean {
    if (p.type === 'bool') return false;
    if (p.type === 'list') return !Array.isArray(val) || (val as unknown[]).length === 0;
    return val === null || val === undefined || val === '';
}

function computeInvalidParams(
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


type SmartShapeFormProps = {
    onClose?: () => void;
    /** `colors`, when present, is index-aligned with `polygons`/the shape's own `grouping.groupKeys`
     *  -- the resolved per-part fill from the pending (pre-insert) `GroupColorRule`, if any, applied
     *  live to the drag-preview ghost so the on-canvas preview shows the actually-configured colors
     *  before Insert/Update, not just a flat placeholder fill. undefined/absent whenever no color
     *  rule is active or the shape has no grouping. */
    onPreviewUpdate: (polygons: number[][][][], colors?: (string | undefined)[]) => void;
    /** `keepPartsSeparate` (ROADMAP: "by default any multipolygon shall be inserted... as a
     *  single path object unless the unlock symbol is activated") -- true reproduces the old
     *  always-group-multi-part-results behavior (each disjoint part its own selectable/
     *  ungroupable sub-path); false (the new default) always inserts as one combined path
     *  regardless of part count, matching how `updateSmartShape` already behaved unconditionally. */
    // `grouping` (Phase 4: per-polygon color/optimization architecture) -- passed through from the
    // backend's `/api/load-interface/smart-shapes/generate` response whenever the generator
    // supports structural grouping (circle_sectors/circle_rays/circle_segments today), regardless
    // of the shape's own `meld` setting (design correction, post-Phase-4: meld only controls
    // whether touching/overlapping parts fuse, it no longer gates grouping). undefined for every
    // other shape.
    // `groupColorRule`/`resolvedColors` (Phase 5 follow-up: pre-insert color configuration) -- the
    // Color section's pending rule plus its last-resolved snapshot (from the same live-preview
    // request that already resolved `grouping`), so a shape inserted (or auto-committed via an
    // update-mode edit) with a color rule configured renders with that rule applied immediately.
    onInsert: (polygons: number[][][][], label: string, dumb?: boolean, shapeName?: string, args?: Record<string, unknown>, keepPartsSeparate?: boolean, grouping?: ShapeGrouping, groupColorRule?: GroupColorRule, resolvedColors?: Record<string, string>) => void;
    existingLabels?: string[];
    /** Pre-select this shape on mount */
    initialShapeName?: string;
    /** Pre-fill args on mount (used together with initialShapeName) */
    initialArgs?: Record<string, unknown>;
    /** 'update' swaps Insert/Insert Dumb buttons to Update/Update Dumb and hides the instance name field */
    mode?: 'insert' | 'update';
    /** Pre-fetched data — skips network requests when provided */
    preloadedShapesData?: SmartShapesData;
    preloadedRandomizersData?: RandomizersData;
    preloadedWiggleDefaults?: ShapeParams;
    /** When provided, enables the SVG anchor pick button */
    onStartAnchorPick?: (callback: (x: number, y: number) => void) => void;
    /** Clicking a "Pick"/"picking…" button a second time cancels pick mode instead of silently
     *  re-arming an equivalent listener -- optional so an older caller that only wired
     *  `onStartAnchorPick` still compiles, just without the cancel affordance. */
    onCancelAnchorPick?: () => void;
    /** This shape's own committed `ShapeRecord.positionOffset` (update mode only -- undefined for
     *  a not-yet-inserted shape, where raw generation space and on-screen SVG space still
     *  coincide). Needed so the anchor-pick click handlers below can convert a real canvas click
     *  back into the same raw coordinate frame `anchor_x`/`anchor_y`'s own math uses -- see
     *  `withMarkerPositionOffset`'s own doc comment for the matching fix on the drag-marker
     *  overlays (a separate, sibling bug in the same area). */
    positionOffset?: { x: number; y: number };
    imageLayers?: LayerOption[];
    shapeLayers?: LayerOption[];
    /** Called whenever the set of draggable anchor/vanishing_point/concentric_offset markers (or
     *  their positions) changes, so the canvas-owning parent can render them. null when none of
     *  the offset triples are present for the current shape. */
    onOffsetMarkersChange?: (markers: OffsetMarker[] | null) => void;
    /** Called whenever the set of draggable cut-line handles (ROADMAP 0.3) changes — one entry
     *  per boundary in the `cuts` arg, each carrying both an axis-shift drag (the line body) and
     *  an angle drag (its outermost-ring endpoint). null when the shape has no `cuts`/`cut_angles`
     *  params or fewer than 2 cut boundaries (matches the backend's own "cuts only do something
     *  with len>1" guard in circle_segments.py / apply_linear_cuts). */
    onCutMarkersChange?: (markers: CutMarker[] | null) => void;
    /** Called whenever the set of draggable ring-radius handles changes — one entry per fraction
     *  in the shape's `rings` arg. null when the shape has no `rings` param. See RingMarker's own
     *  doc comment for the math and its approximation. */
    onRingMarkersChange?: (markers: RingMarker[] | null) => void;
    /** Called whenever the set of "+" add-cut/add-ring buttons changes (ROADMAP 0.3, the "insert
     *  at the largest gap" piece) — at most one per kind (cuts / rings), each at the currently
     *  largest gap between existing boundaries. null when neither `cuts` nor `rings` is present in
     *  a state that has a meaningful gap to bisect. */
    onAddMarkersChange?: (markers: AddMarker[] | null) => void;
};

/** One draggable on-canvas marker for a center-offset triple (anchor / vanishing_point /
 *  concentric_offset). x/y are absolute SVG coordinates; onDrag takes the same and converts back
 *  to the stored factor-of-radius value internally. */
export type OffsetMarker = {
    key: string;
    label: string;
    x: number;
    y: number;
    onDrag: (canvasX: number, canvasY: number) => void;
    /** Ring-radius fractions (this shape's `rings` arg) and the outer-radius reference they're
     *  measured against — only set on the 'concentric_offset' marker, so OffsetPointsOverlay can
     *  show the ring borders funneling toward it live while it's being dragged. */
    ringFractions?: number[];
    rOuter?: number;
    /** Drag handler for the offset-marker-composite center-dots along the anchor→concentric_offset
     *  axis (ROADMAP) — only set on the 'concentric_offset' marker alongside
     *  ringFractions/rOuter above. `i` is the ring's index into ringFractions; (mouseX, mouseY)
     *  are the raw (unprojected) canvas-space mouse position, projected onto the axis internally. */
    onDragRing?: (i: number, mouseX: number, mouseY: number, startMouseX?: number, startMouseY?: number) => void;
};

/** One draggable cut-line handle (ROADMAP 0.3 — interactive CircleSegment cut editing). Modeled
 *  directly on circle_segments.py's own math: each boundary in `cuts` (sorted descending, same
 *  as the backend's `c_sorted`) is a line at signed offset p=(v*2-1)*radius from the shape's true
 *  center, in a frame rotated by that cut's own angle (from `cut_angles`, cycled/exploded to one
 *  entry per boundary) plus the shape's `cut_axis`. `index` is the position within that sorted
 *  order — cut_angles is indexed the same way by the backend, so writes must target this index,
 *  not the boundary's position in the raw (unsorted) `cuts` array. Approximate for shapes with a
 *  large concentric_offset or a non-zero apply_geom_transforms rotation/scale/skew (those further
 *  transform the backend's result in ways this overlay doesn't replicate) — good enough to *drag*,
 *  the real shape geometry always comes from the backend's own recompute on commit, exactly like
 *  RingOverlay's existing documented approximation for `rings`. */
export type CutMarker = {
    key: string;
    index: number;
    /** Line endpoints (absolute SVG coords) on the outer boundary circle — dragging either one
     *  rotates the cut (changes its individual cut_angle, "exploding" cut_angles to a full
     *  per-cut list per the ROADMAP spec) while keeping the OTHER endpoint fixed in place (ROADMAP:
     *  "when dragging an endpoint the other endpoint shall stay fixed"), which also shifts the
     *  cut's `cuts` fraction as a side effect (a fixed-endpoint rotation isn't a pure rotation
     *  around center) — `onDragAngle` commits both in one step. */
    x1: number; y1: number;
    x2: number; y2: number;
    /** Midpoint (absolute SVG coords) — dragging it shifts the cut along its own axis (changes
     *  its `cuts` fraction), independent of the two endpoint handles. */
    mx: number; my: number;
    /** Shape's own anchor (absolute SVG coords) — CutOverlay uses this to render the draggable
     *  handle CIRCLES slightly further from the anchor than the true cut-line endpoints (ROADMAP:
     *  "the handles distance to the centroid shall be increased by 10%", easier-to-grab, purely
     *  visual, same idea as the earlier 3x endpoint-handle-radius bump) -- the cut LINE itself
     *  still renders at the true x1/y1/x2/y2/mx/my, only the handle markers move outward. */
    anchorX: number; anchorY: number;
    /** `endpointIndex` 0 = dragging (x1,y1) with (x2,y2) held fixed; 1 = the reverse. */
    onDragAngle: (canvasX: number, canvasY: number, endpointIndex: 0 | 1) => void;
    onDragPosition: (canvasX: number, canvasY: number) => void;
};

/** One draggable ring-radius handle (ROADMAP 0.3 — "draggable ring-radius repositioning"). Reuses
 *  the same anchor-relative reference frame as CutMarker/OffsetMarker: rendered radius is
 *  `fraction * rOuter` from the anchor, funneled toward `concentric_offset` (when present) using
 *  the identical linear-interpolation formula OffsetPointsOverlay already uses for its live ring
 *  preview while dragging that marker. The *drag* math, however, deliberately ignores the funnel
 *  and measures the new fraction as plain distance-from-anchor / rOuter — matching CutMarker's own
 *  documented approximation for shapes with a large `concentric_offset` (real geometry always
 *  comes from the backend's recompute on commit, so this only affects how closely the handle
 *  tracks the true ring mid-drag, not correctness of the committed result). Also approximate for a
 *  non-zero global rotation/scale/skew, same as CutMarker. */
export type RingMarker = {
    key: string;
    index: number;
    /** Handle position (absolute SVG coords), placed straight "up" from the ring's (funneled)
     *  center at that ring's radius — a fixed reference angle shared by every ring so they line up
     *  vertically and stay visually distinct from the cut-line handles. */
    x: number;
    y: number;
    onDrag: (canvasX: number, canvasY: number) => void;
};

/** A single "+" add-boundary button (ROADMAP 0.3 — "insert a cut/ring at the current largest
 *  gap"). Position is the point the new boundary would render at once committed. */
export type AddMarker = {
    key: 'add-cut' | 'add-ring';
    x: number;
    y: number;
    onClick: () => void;
};

// ---------------------------------------------------------------------------
// BUG FIX ("the smart shape doesn't use [the anchor] correctly to update its centroid"): every
// marker type above is computed in RAW generation-space coordinates (the same frame `anchor_x`/
// `anchor_y`/etc. live in) -- correct as long as raw space and on-screen SVG space coincide, which
// they no longer always do once a shape carries a nonzero `positionOffset` (the "center a newly
// inserted shape at the current viewport" feature -- see types.ts's own doc on that field). A
// freshly-INSERTED shape's markers still line up by construction (anchor=0,0 IS the centered
// position there), but reopening an ALREADY-COMMITTED shape (update mode) to drag its anchor/ring/
// cut handles was silently operating in the wrong coordinate frame: markers rendered offset from
// the real, visible (positionOffset-translated) shape by exactly that offset, and dragging one fed
// real (offset) canvas coordinates into math that assumed raw (un-offset) space, computing the
// wrong new anchor/ring/cut value. These four helpers translate a marker BATCH to real canvas
// space for rendering, and un-translate an incoming drag/click coordinate back to raw space right
// before calling the marker's own (unchanged) handler -- applied once, at the single point each
// marker type is reported up to the caller, rather than touching every marker's own computation.
function offsetOffsetMarkers(markers: OffsetMarker[] | null, off: { x: number; y: number }): OffsetMarker[] | null {
    if (!markers || (off.x === 0 && off.y === 0)) return markers;
    return markers.map(m => ({
        ...m,
        x: m.x + off.x, y: m.y + off.y,
        onDrag: (cx, cy) => m.onDrag(cx - off.x, cy - off.y),
        ...(m.onDragRing ? { onDragRing: (i: number, mx: number, my: number, sx?: number, sy?: number) =>
            m.onDragRing!(i, mx - off.x, my - off.y, sx !== undefined ? sx - off.x : undefined, sy !== undefined ? sy - off.y : undefined) } : {}),
    }));
}
function offsetCutMarkers(markers: CutMarker[] | null, off: { x: number; y: number }): CutMarker[] | null {
    if (!markers || (off.x === 0 && off.y === 0)) return markers;
    return markers.map(m => ({
        ...m,
        x1: m.x1 + off.x, y1: m.y1 + off.y, x2: m.x2 + off.x, y2: m.y2 + off.y,
        mx: m.mx + off.x, my: m.my + off.y,
        anchorX: m.anchorX + off.x, anchorY: m.anchorY + off.y,
        onDragAngle: (cx, cy, i) => m.onDragAngle(cx - off.x, cy - off.y, i),
        onDragPosition: (cx, cy) => m.onDragPosition(cx - off.x, cy - off.y),
    }));
}
function offsetRingMarkers(markers: RingMarker[] | null, off: { x: number; y: number }): RingMarker[] | null {
    if (!markers || (off.x === 0 && off.y === 0)) return markers;
    return markers.map(m => ({
        ...m,
        x: m.x + off.x, y: m.y + off.y,
        onDrag: (cx, cy) => m.onDrag(cx - off.x, cy - off.y),
    }));
}
function offsetAddMarkers(markers: AddMarker[] | null, off: { x: number; y: number }): AddMarker[] | null {
    if (!markers || (off.x === 0 && off.y === 0)) return markers;
    return markers.map(m => ({ ...m, x: m.x + off.x, y: m.y + off.y }));
}
/** Wraps all four `on*MarkersChange` callbacks with the translation above -- a shape's own
 *  `positionOffset` (undefined for a not-yet-committed insert-mode shape, where markers are
 *  already correctly aligned by construction -- see the design note where `anchor_x`/`anchor_y`
 *  reset to 0 on a fresh insert). Call once per render with the CURRENTLY selected shape's own
 *  `positionOffset` and spread the result into SmartShapeForm's props instead of the raw setters. */
export function withMarkerPositionOffset(
    setters: {
        onOffsetMarkersChange?: (m: OffsetMarker[] | null) => void;
        onCutMarkersChange?: (m: CutMarker[] | null) => void;
        onRingMarkersChange?: (m: RingMarker[] | null) => void;
        onAddMarkersChange?: (m: AddMarker[] | null) => void;
    },
    positionOffset: { x: number; y: number } | undefined,
) {
    const off = positionOffset ?? { x: 0, y: 0 };
    return {
        onOffsetMarkersChange: (m: OffsetMarker[] | null) => setters.onOffsetMarkersChange?.(offsetOffsetMarkers(m, off)),
        onCutMarkersChange: (m: CutMarker[] | null) => setters.onCutMarkersChange?.(offsetCutMarkers(m, off)),
        onRingMarkersChange: (m: RingMarker[] | null) => setters.onRingMarkersChange?.(offsetRingMarkers(m, off)),
        onAddMarkersChange: (m: AddMarker[] | null) => setters.onAddMarkersChange?.(offsetAddMarkers(m, off)),
    };
}

export default function SmartShapeForm({ onClose, onPreviewUpdate, onInsert, existingLabels = [], initialShapeName, initialArgs, mode = 'insert', preloadedShapesData, preloadedRandomizersData, preloadedWiggleDefaults, onStartAnchorPick, onCancelAnchorPick, positionOffset, imageLayers = [], shapeLayers = [], onOffsetMarkersChange, onCutMarkersChange, onRingMarkersChange, onAddMarkersChange }: SmartShapeFormProps) {
    const [shapesData, setShapesData] = useState<SmartShapesData>({});
    const [randomizersData, setRandomizersData] = useState<RandomizersData>({});
    const [wiggleDefaults, setWiggleDefaults] = useState<ShapeParams>([]);
    const [search, setSearch] = useState('');
    const [dropdownOpen, setDropdownOpen] = useState(false);
    const [selectedShape, setSelectedShape] = useState('');
    const [args, setArgs] = useState<Record<string, unknown>>({});
    const [modes, setModes] = useState<Record<string, ParamMode>>({});
    const [presets, setPresets] = useState<Preset[]>(loadPresets);
    const [currentPolygons, setCurrentPolygons] = useState<number[][][][]>([]);
    // ROADMAP: "dragging the anchor point of a smart shape with cuts looks like the shape would
    // grow, due to how the cut helper UI elements expand during that drag" -- root cause: `rTrue`
    // below measures distance from the anchor to `currentPolygons`' own vertices, but during a
    // live anchor drag the anchor moves on every mouse tick while `currentPolygons` only updates
    // once the debounced `fetchPreview` resolves -- so mid-drag, rTrue was computing "distance from
    // the NEW anchor position to the OLD geometry's vertices," which grows the farther the anchor
    // is dragged even though the real shape hasn't changed size at all. Fixed by snapshotting the
    // anchor position THAT WAS IN EFFECT when `currentPolygons` was fetched (set alongside
    // `setCurrentPolygons` in `fetchPreview`'s `applyResult`), so rTrue always measures against a
    // geometry/anchor pair that are mutually consistent, not "new anchor, stale geometry."
    const polygonsAnchorRef = useRef({ x: 0, y: 0 });
    // Phase 4: structural grouping metadata for the current preview, when the backend returned one
    // (any group-capable generator, regardless of `meld`). Passed through to onInsert so
    // ShapeRecord.grouping gets populated on insert/update -- see
    // useSmartShapeInsertion.ts/ShapePropsPanel.tsx.
    const [currentGrouping, setCurrentGrouping] = useState<ShapeGrouping | undefined>(undefined);
    // ROADMAP (ngon cut-line UI mismatch, first draft): the pre-cut polygon's real bbox + pivot,
    // only ever set for create_ngon shapes with real `cuts` (see api.py's generate route) -- lets
    // cutMarkers below replicate ngon.py's exact asymmetric cut formula instead of a symmetric
    // circle approximation.
    const [cutBbox, setCutBbox] = useState<{ minX: number; minY: number; maxX: number; maxY: number } | undefined>(undefined);
    const [cutCenter, setCutCenter] = useState<{ x: number; y: number } | undefined>(undefined);
    // Phase 5 follow-up: the Color section's pending rule + its last-resolved snapshot -- both
    // local to this (pre-insert) form, threaded through onInsert on commit (see the Insert button
    // and autoCommitIfUpdate below). Reset whenever the selected shape changes (applySelection) --
    // a rule keyed against the PREVIOUS shape's groupBy/keys doesn't carry meaning for a new one.
    const [pendingGroupColorRule, setPendingGroupColorRule] = useState<HierarchicalGroupColorRule | undefined>(undefined);
    const [pendingResolvedColors, setPendingResolvedColors] = useState<Record<string, string> | undefined>(undefined);
    const [colorExpanded, setColorExpanded] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [offsetPickPending, setOffsetPickPending] = useState<string | null>(null);

    const containerRef = useRef<HTMLDivElement>(null);
    const onPreviewUpdateRef = useRef(onPreviewUpdate);
    const argsRef = useRef(args);
    const selectedShapeRef = useRef(selectedShape);
    /** Stable refs so fetchPreview (a useCallback with an empty dep array) can auto-commit the
     *  live-previewed geometry straight into the canvas shape in 'update' mode — see the
     *  auto-update calls at the end of the cache-hit/in-flight/fresh-fetch branches below. This
     *  replaces the old "press Update to apply" workflow: dragging a slider (or a canvas handle)
     *  now updates the actual shape as soon as the debounced preview resolves; Ctrl+Z undoes it
     *  if the user doesn't like the result, instead of a manual confirm step. */
    const modeRef = useRef(mode);
    const onInsertRef = useRef(onInsert);
    useEffect(() => { modeRef.current = mode; }, [mode]);
    useEffect(() => { onInsertRef.current = onInsert; }, [onInsert]);
    const debouncedFetch = useDebouncedFetch<{ polygons: number[][][][]; realizations: Record<string, unknown> }>();

    // Subscribe to linked config updates — propagate new value to all args that share the same __config_id__
    const configStore = useContext(ConfigStoreContext);
    // Stable ref so fetchPreview (useCallback with no deps) can always read the latest configStore
    const configStoreRef = useRef(configStore);
    useEffect(() => { configStoreRef.current = configStore; }, [configStore]);
    // Stable refs so fetchPreview (useCallback with no deps) can send the latest pending color
    // rule/last-resolved-colors snapshot along with every preview request.
    const pendingGroupColorRuleRef = useRef(pendingGroupColorRule);
    useEffect(() => { pendingGroupColorRuleRef.current = pendingGroupColorRule; }, [pendingGroupColorRule]);
    const pendingResolvedColorsRef = useRef(pendingResolvedColors);
    useEffect(() => { pendingResolvedColorsRef.current = pendingResolvedColors; }, [pendingResolvedColors]);
    // fetchPreview (below) is a useCallback with an empty dep array, so it needs a ref to read
    // whatever grouping was last resolved (rather than a stale closed-over value) when it flattens
    // the pending HIERARCHICAL rule down to the flat GroupColorRule the backend/preview actually
    // consume -- see `flattenPendingRule` below and `GroupColorRuleSection.tsx`'s
    // `flattenHierarchicalRule` for why this collapse can happen entirely client-side.
    const currentGroupingRef = useRef(currentGrouping);
    useEffect(() => { currentGroupingRef.current = currentGrouping; }, [currentGrouping]);
    /** Collapses the pending hierarchical rule to a flat `GroupColorRule` against whichever
     *  grouping is passed (falls back to the implicit single-group representation for an
     *  ungrouped shape, then to the last-known grouping ref when no grouping is passed at all --
     *  e.g. while building the NEXT preview request, before that request's own response/grouping
     *  is known; self-corrects on the following debounce cycle if the shape's axes just changed). */
    const flattenPendingRule = useCallback((grouping?: ShapeGrouping): GroupColorRule | undefined => {
        const rule = pendingGroupColorRuleRef.current;
        if (!rule) return undefined;
        const g = grouping ?? currentGroupingRef.current ?? IMPLICIT_SINGLE_GROUP;
        return flattenHierarchicalRule(rule, g.groupBy, g.groupKeys);
    }, []);
    useEffect(() => {
        return configStore.subscribeToUpdate((id, newValue) => {
            setArgs(prev => {
                let globalChanged = false;
                const next = { ...prev };
                for (const key of Object.keys(next)) {
                    const v = next[key];
                    if (Array.isArray(v)) {
                        // Scan list items (SeqItem, RandomizerValue, ReactiveValue) for linked configs
                        let listChanged = false;
                        const updated = v.map(item => {
                            if (item && typeof item === 'object' &&
                                (item as Record<string, unknown>).__config_id__ === id) {
                                listChanged = true;
                                return { ...newValue, __config_id__: id };
                            }
                            return item;
                        });
                        if (listChanged) { next[key] = updated; globalChanged = true; }
                    } else if (v && typeof v === 'object' && !Array.isArray(v) &&
                        (v as Record<string, unknown>).__config_id__ === id) {
                        next[key] = { ...newValue, __config_id__: id };
                        globalChanged = true;
                    }
                }
                return globalChanged ? next : prev;
            });
        });
    }, [configStore.subscribeToUpdate]);
    // Clear the ghost preview on unmount — otherwise a stale preview from the last fetched args
    // stays visible on the canvas after this panel closes (e.g. Escape, switching tools). The
    // debounce timer/in-flight abort themselves are cleaned up by useDebouncedFetch's own
    // unmount effect.
    useEffect(() => () => {
        onPreviewUpdateRef.current([]);
    }, []);
    useEffect(() => { onPreviewUpdateRef.current = onPreviewUpdate; }, [onPreviewUpdate]);
    useEffect(() => { argsRef.current = args; }, [args]);
    useEffect(() => { selectedShapeRef.current = selectedShape; }, [selectedShape]);

    // Persist insert-mode form state
    useEffect(() => {
        if (mode !== 'insert' || !selectedShape) return;
        localStorage.setItem(SSF_KEY, JSON.stringify({ selectedShape, args, modes }));
    }, [mode, selectedShape, args, modes]);

    // Re-sync `args` when the shape's underlying data changes out from under an OPEN edit panel
    // (mode='update', ShapePropsPanel) -- e.g. dragging a bbox/rotate/skew/buffer handle on the
    // canvas updates the shape's origin.args directly (P_Shapes.tsx), but this form's own `args`
    // state was previously only ever seeded once from `initialArgs` at mount, in the "Load
    // shapes + randomizers" effect below. That meant none of those handle-driven changes were
    // visible here until the whole panel was closed and reopened (remounting resets state and
    // re-reads the now-current initialArgs). Skipped on the very first render (mount already
    // seeds correctly via applySelection) and skipped entirely outside update mode, since insert
    // mode has no external shape to go stale against.
    const initialArgsMountedRef = useRef(false);
    useEffect(() => {
        if (mode !== 'update') return;
        if (!initialArgsMountedRef.current) { initialArgsMountedRef.current = true; return; }
        if (initialArgs) setArgs(initialArgs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [initialArgs, mode]);

    // Auto-update instance name when shape selection changes (and, for create_ngon, when the
    // side count changes — "n" defines what shape this fundamentally is, so re-suggesting the
    // name here follows the same rule as reselecting a different shape entirely).
    useEffect(() => {
        if (selectedShape) setInstanceName(nextShapeLabel(instanceLabelBase(selectedShape, args), existingLabels));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedShape, args['n']]);

    // Load shapes + randomizers — use preloaded data if available, otherwise fetch
    useEffect(() => {
        const pickAndApply = (data: SmartShapesData) => {
            if (initialShapeName && data[initialShapeName]) {
                applySelection(initialShapeName, data, initialArgs);
                return;
            }
            if (mode === 'insert') {
                const sv = lsGetSSF();
                const savedShape = typeof sv.selectedShape === 'string' ? sv.selectedShape : null;
                if (savedShape && data[savedShape]) {
                    // ROADMAP: "our smart shapes inputs restore the values they last saw, which
                    // is nice, but for anchor I want an exception -- starting a NEW shape's input
                    // should reset anchor to the current screen position." anchor_x/anchor_y are
                    // fractional offsets from the shape's own natural center, not absolute world
                    // coordinates -- 0,0 IS "the current screen position" here, since the shape's
                    // whole bbox already gets centered at the viewport on insert (positionOffset,
                    // see useSmartShapeInsertion.ts); carrying forward a nonzero anchor left over
                    // from editing a DIFFERENT previous shape would silently offset the new one
                    // away from that centered position for no reason the user asked for.
                    const restoredArgs = { ...(sv.args as Record<string, unknown> | undefined) };
                    if ('anchor_x' in restoredArgs) restoredArgs.anchor_x = 0;
                    if ('anchor_y' in restoredArgs) restoredArgs.anchor_y = 0;
                    applySelection(savedShape, data,
                        restoredArgs,
                        sv.modes as Record<string, ParamMode> | undefined,
                    );
                    return;
                }
            }
            // ROADMAP: found live while probing the rings/cuts toggles -- this checked
            // 'create_circle_sectors' (a function-name key), but get_smart_shapes_function_map()
            // keys this endpoint's response by DISPLAY name only ('Circle Sectors'), unlike the
            // lattice map which merges both. The check was always false, so this silently fell
            // through to Object.keys(data)[0] (whichever key sorts first -- 'Cairo-Pentagon
            // Lattice'), not the intended default.
            const fallback = data['Circle Sectors'] ? 'Circle Sectors' : Object.keys(data)[0];
            if (fallback) applySelection(fallback, data);
        };

        if (preloadedShapesData) {
            setShapesData(preloadedShapesData);
            pickAndApply(preloadedShapesData);
        } else {
            cachedFetch<SmartShapesData & { error?: string; traceback?: string }>('/api/load-interface/smart-shapes')
                .then((data) => {
                    if (data.error) { setError(`Failed to load shapes: ${data.error}\n${data.traceback ?? ''}`); return; }
                    setShapesData(data);
                    pickAndApply(data);
                })
                .catch(e => setError(`Network error: ${e}`));
        }

        if (preloadedRandomizersData) {
            setRandomizersData(preloadedRandomizersData);
        } else {
            cachedFetch('/api/load-interface/randomizers').then(setRandomizersData).catch(console.error);
        }

        if (preloadedWiggleDefaults) {
            setWiggleDefaults(preloadedWiggleDefaults);
        } else {
            cachedFetch('/api/load-interface/wiggle-params').then(setWiggleDefaults).catch(console.error);
        }
    }, []);

    // Close shape dropdown on outside click
    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node))
                setDropdownOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    const fetchPreview = useCallback((shapeName: string, currentArgs: Record<string, unknown>) => {
        if (!shapeName) return;
        // Auto-apply a freshly resolved preview straight onto the canvas shape when this panel is
        // editing an already-placed shape ('update' mode) — no more separate "Update" click. Only
        // fires in update mode; insert mode still requires Insert.
        const autoCommitIfUpdate = (polygons: number[][][][], grouping?: ShapeGrouping, resolvedColors?: Record<string, string>) => {
            if (modeRef.current === 'update' && polygons.length > 0) {
                onInsertRef.current(polygons, '', false, shapeName, currentArgs, undefined, grouping, flattenPendingRule(grouping), resolvedColors);
            }
        };
        const applyResult = (result: { polygons: number[][][][]; realizations: Record<string, unknown>; grouping?: ShapeGrouping; resolvedColors?: Record<string, string>; cutBbox?: { minX: number; minY: number; maxX: number; maxY: number }; cutCenter?: { x: number; y: number } }) => {
            setCurrentPolygons(result.polygons);
            setCutBbox(result.cutBbox);
            setCutCenter(result.cutCenter);
            polygonsAnchorRef.current = {
                x: typeof currentArgs['anchor_x'] === 'number' ? currentArgs['anchor_x'] : 0,
                y: typeof currentArgs['anchor_y'] === 'number' ? currentArgs['anchor_y'] : 0,
            };
            setCurrentGrouping(result.grouping);
            setPendingResolvedColors(result.resolvedColors);
            // ROADMAP regression: "smart shape inserts down-and-right of where it should be." Root
            // cause -- the ghost preview used to render at the exact same RAW (untranslated)
            // backend coordinates `insertSmartShape` committed the real shape at too, so the two
            // coincided perfectly. Since `insertSmartShape` gained `positionOffset` centering
            // (this session), the ghost -- still raw -- started rendering visibly offset from
            // where the real shape lands. In UPDATE mode this was actually a second, independent
            // bug: `autoCommitIfUpdate` right below already commits the real (correctly
            // `positionOffset`-translated) shape directly, so this preview call was always a
            // redundant, stale-position ghost overlaid on top of it -- harmless back when both
            // rendered at the same raw coordinates, now visibly wrong. Only show the ghost in
            // INSERT mode (where it's the only representation of the not-yet-committed shape, and
            // still correctly raw/untranslated -- matching the ghost overlay's own accepted
            // preview-only gap noted where `positionOffset` was introduced); clear it outright in
            // update mode so no stale ghost lingers from a previous insert-mode session.
            const flatRuleForGhost = flattenPendingRule(result.grouping);
            onPreviewUpdateRef.current(
                modeRef.current === 'insert' ? result.polygons : [],
                modeRef.current === 'insert' && (flatRuleForGhost && result.resolvedColors)
                    // Ungrouped shape (no real `result.grouping`): the backend resolved against the
                    // implicit single-group representation (see api.py) -- reproduce that same
                    // per-ring key set here (every ring shares the one whole-shape group) so the
                    // ghost preview applies the single resolved color to every part.
                    ? computeRingColors(
                        result.grouping ? result.grouping.groupKeys : result.polygons.map(() => [0]),
                        result.grouping ? result.grouping.groupBy : IMPLICIT_SINGLE_GROUP.groupBy,
                        flatRuleForGhost, result.resolvedColors,
                    )
                    : undefined,
            );
            if (result.realizations && Object.keys(result.realizations).length > 0)
                setArgs(prev => storeRealizations(prev, result.realizations, configStoreRef.current));
            autoCommitIfUpdate(result.polygons, result.grouping, result.resolvedColors);
        };

        debouncedFetch.trigger(
            () => {
                // No separate `scale` field anymore -- SmartShapeForm used to carry its own
                // [scaleX, scaleY] tuple sent alongside args, which the backend applied as a
                // second, independent post-generation shapely.affinity.scale() call. That was
                // pure redundancy with apply_geom_transforms' scale_x/scale_y (which does the
                // same thing, more flexibly, with a configurable origin, as a real arg synced
                // into the shape's own data) -- removed per user feedback ("don't want scale
                // twice").
                // ROADMAP #41: any arg here can be a ChannelBoundValue ({channelId,...}) --
                // the backend resolves channelId against a `channels` registry it's sent
                // alongside args (api.py's set_current_channels_registry). Sending the whole
                // project registry rather than only the specifically-referenced ones is a
                // known, deliberate simplification for now (small data either way at this
                // scale) -- narrowing to just-referenced channels is a later optimization,
                // not a correctness requirement.
                // Phase 5 follow-up: send the pending Color-section rule (if any) along with the
                // very same preview request that already resolves `grouping` -- the backend
                // returns `resolvedColors` in the same response (identical contract to
                // useGroupColorRule.ts's post-insert apply), so the ghost preview can show real
                // configured colors with no extra round trip. `previous_resolved_colors` lets a
                // dangling per-key reference degrade to last-known color server-side, same as the
                // post-insert path.
                const pendingRule = flattenPendingRule();
                const bodyObj = {
                    shape_name: shapeName,
                    args: prepareArgsForApi(currentArgs),
                    channels: useEditorStore.getState().channels,
                    ...(pendingRule ? { group_color_rule: pendingRule, previous_resolved_colors: pendingResolvedColorsRef.current ?? {} } : {}),
                };
                let key: string;
                try { key = JSON.stringify(bodyObj); } catch { key = ''; }
                return {
                    key,
                    fetch: (signal: AbortSignal) => fetch('/api/load-interface/smart-shapes/generate', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        signal,
                        body: key || JSON.stringify(bodyObj),
                    }).then(async resp => {
                        if (!resp.ok) throw new Error(await extractApiErrorMessage(resp));
                        const data = await resp.json();
                        if (data.error) throw new Error(data.error);
                        if (!data.polygons) return null;
                        return { polygons: data.polygons as number[][][][], realizations: (data.realizations ?? {}) as Record<string, unknown>, grouping: data.grouping as ShapeGrouping | undefined, resolvedColors: data.resolvedColors as Record<string, string> | undefined, cutBbox: data.cutBbox as { minX: number; minY: number; maxX: number; maxY: number } | undefined, cutCenter: data.cutCenter as { x: number; y: number } | undefined };
                    }),
                };
            },
            {
                delayMs: 300,
                onStart: () => { setIsLoading(true); setError(null); },
                onResult: (result) => { if (result) applyResult(result); },
                onError: (e) => setError(String(e)),
                onSettle: () => setIsLoading(false),
            },
        );
    }, []);

    const applySelection = (name: string, data: SmartShapesData = shapesData, presetArgs?: Record<string, unknown>, presetModes?: Record<string, ParamMode>) => {
        setSelectedShape(name);
        setSearch('');
        setDropdownOpen(false);
        setOffsetPickPending(null);
        // A pending color rule is keyed against the CURRENT shape's own grouping/groupBy -- doesn't
        // carry meaning across a shape-type switch.
        setPendingGroupColorRule(undefined);
        setPendingResolvedColors(undefined);
        const defaults: Record<string, unknown> = {};
        for (const p of data[name] ?? [])
            defaults[p.name] = p.default ?? '';
        const newArgs = presetArgs ?? defaults;
        const newModes: Record<string, ParamMode> = {};
        for (const p of data[name] ?? []) {
            if (presetModes?.[p.name]) {
                newModes[p.name] = presetModes[p.name];
            } else if (isChannelBoundValue(newArgs[p.name])) {
                // BUG FIX: reopening an already-inserted shape's form never recognized a
                // channel-bound param (`{__channelBinding__: true, ...}`, the "New/Use/Copy a
                // channel" modal's own wire shape) here at all -- only the OLDER, separate plain-
                // Randomizer shape (`{__type__: ...}`) was checked. Every channel-bound param
                // (random/reactive/calc/manual/optimizing alike) silently fell through to
                // `'static'`, and `InputWithRandom`'s "Chnl" pill display is driven by `mode`, not
                // by inspecting the value directly -- so the field rendered as a plain static
                // input trying to display a whole binding OBJECT, i.e. empty. Confirmed live: "I
                // set a randomizer channel input for a smart shape, when I then edit the smart
                // shape's properties after inserting it, the input field is empty instead of
                // showing the channel."
                newModes[p.name] = 'channel';
            } else if (isRandomizerValue(newArgs[p.name])) {
                newModes[p.name] = 'random';
            } else if (p.type === 'Randomizer') {
                newModes[p.name] = 'random';
            } else {
                newModes[p.name] = 'static';
            }
        }
        setArgs(newArgs);
        setModes(newModes);
        const newShapeParams = (data[name] ?? []).filter(p => !isFuncRepr(p.default) && p.name !== 'plot' && p.name !== 'plot_range' && p.name !== 'return_groups');
        const newInvalid = computeInvalidParams(newShapeParams, newArgs, newModes);
        if (newInvalid.size === 0) fetchPreview(name, newArgs);
    };

    // Re-fetch the preview whenever the pending Color-section rule changes -- editing the rule
    // itself doesn't touch `args`, so none of the other fetchPreview call sites (handleArgChange,
    // handleModeChange, applySelection) would otherwise ever pick up the new rule. This is what
    // actually resolves `pendingResolvedColors` and updates the ghost preview's per-part colors
    // live, before Insert -- not just after the shape is committed.
    const colorRuleFetchMountedRef = useRef(false);
    useEffect(() => {
        if (!colorRuleFetchMountedRef.current) { colorRuleFetchMountedRef.current = true; return; }
        if (!selectedShape || !currentGrouping) return;
        fetchPreview(selectedShape, args);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately keyed on the rule only;
    // args/selectedShape are read fresh, not meant to re-trigger this effect on their own (their
    // own handlers already call fetchPreview).
    }, [pendingGroupColorRule]);

    const handleArgChange = (key: string, val: unknown) => {
        const newArgs = { ...args, [key]: val };
        setArgs(newArgs);
        const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
        if (newInvalid.size === 0) fetchPreview(selectedShape, newArgs);
    };

    const handleModeChange = (paramName: string, newMode: ParamMode) => {
        const newModes = { ...modes, [paramName]: newMode };
        setModes(prev => ({ ...prev, [paramName]: newMode }));
        if (newMode === 'random') {
            if (!isRandomizerValue(args[paramName])) {
                const allTypes = Object.keys(randomizersData);
                if (allTypes.length > 0) {
                    const paramDef = shapeParams.find(p => p.name === paramName);
                    const typeName = pickBestRandomizer(paramDef, allTypes);
                    const init: RandomizerValue = { __type__: typeName };
                    const defSize = computeDefaultSize(paramName, paramDef);
                    for (const p of randomizersData[typeName] ?? []) {
                        if (p.name === 'size') {
                            init[p.name] = defSize;
                        } else if (p.name === 'choices' && (paramDef?.element_options?.length ?? 0) > 0) {
                            init[p.name] = paramDef!.element_options;
                        } else if ((p.name === 'n' || p.name === 'n_steps') && paramDef?.type === 'list' && Array.isArray(paramDef.default)) {
                            init[p.name] = (paramDef.default as unknown[]).length;
                        } else {
                            init[p.name] = p.default ?? null;
                        }
                    }
                    handleArgChange(paramName, init);
                }
            }
        } else if (newMode === 'static') {
            const paramDef = shapeParams.find(p => p.name === paramName);
            handleArgChange(paramName, paramDef?.default ?? '');
        } else if (newMode === 'reactive' || newMode === 'calc') {
            // No arg change — check validity with updated modes and fetch if valid
            const newInvalid = computeInvalidParams(visibleParams, args, newModes);
            if (newInvalid.size === 0) fetchPreview(selectedShape, args);
        }
    };

    const handleSavePreset = () => {
        const name = window.prompt('Preset name:', selectedShape);
        if (!name) return;
        const updated = [...presets, { id: Date.now().toString(), name, shapeName: selectedShape, args, modes }];
        savePresets(updated);
        setPresets(updated);
    };

    const handleDeletePreset = (id: string) => {
        const updated = presets.filter(p => p.id !== id);
        savePresets(updated);
        setPresets(updated);
    };

    const allShapeNames = Object.keys(shapesData);
    const filteredShapeNames = search
        ? allShapeNames.filter(n => shapeLabel(n).toLowerCase().includes(search.toLowerCase()))
        : allShapeNames;
    const filteredPresets = search
        ? presets.filter(p => p.name.toLowerCase().includes(search.toLowerCase()) || shapeLabel(p.shapeName).toLowerCase().includes(search.toLowerCase()))
        : presets;

    // ROADMAP 35 ("implement the browsable! and allow this favorite list") -- lazy-init from
    // localStorage once; re-read only on an actual toggle, not on every render.
    const [favorites, setFavorites] = useState<Set<string>>(() => getSmartShapeFavorites());
    const toggleFavorite = (name: string, e: { stopPropagation: () => void }) => {
        e.stopPropagation();
        setFavorites(new Set(toggleSmartShapeFavorite(name)));
    };

    const [collapsed, setCollapsed] = useState(false);
    const [transformExpanded, setTransformExpanded] = useState(false);
    const [instanceName, setInstanceName] = useState('');
    // ROADMAP: "by default any multipolygon shall be inserted... as a single path object unless
    // the unlock symbol is activated" -- off by default (single combined path).
    const [keepPartsSeparate, setKeepPartsSeparate] = useState(false);
    const shapeParams = selectedShape ? (shapesData[selectedShape] ?? EMPTY_PARAMS) : EMPTY_PARAMS;
    // Memoized: an unmemoized .filter() here produced a fresh array every render, which fed
    // presentOffsetTriples -> offsetMarkers' useMemo -> onOffsetMarkersChange every render ->
    // parent setState every render -> re-render -> recompute again: a real, confirmed
    // "Maximum update depth exceeded" loop (reproduced resizing a smart shape via the bbox handle
    // while this form was still mounted).
    const visibleParams = useMemo(
        () => shapeParams.filter(p => !isFuncRepr(p.default) && p.name !== 'plot' && p.name !== 'plot_range' && p.name !== 'return_groups'),
        [shapeParams]
    );
    const presentOffsetTriples = useMemo(
        () => OFFSET_TRIPLES.filter(t => visibleParams.some(p => p.name === `${t.key}_x`) && visibleParams.some(p => p.name === `${t.key}_y`)),
        [visibleParams]
    );
    const offsetTripleParamNames = new Set(presentOffsetTriples.flatMap(t => [`${t.key}_x`, `${t.key}_y`]));
    const presentAxisPairs = useMemo(
        () => AXIS_PAIRS.filter(a => visibleParams.some(p => p.name === `${a.key}_x`) && visibleParams.some(p => p.name === `${a.key}_y`)),
        [visibleParams]
    );
    const axisPairParamNames = new Set(presentAxisPairs.flatMap(a => [`${a.key}_x`, `${a.key}_y`, `${a.key}_origin`]));
    // rotation_origin is folded into rotation's own row (single value, not an x/y pair) rather
    // than getting the AXIS_PAIRS treatment.
    const hasRotationOrigin = visibleParams.some(p => p.name === 'rotation_origin');
    // rotation/buffer, alongside the scale/skew axis pairs above, all move into the collapsed-by-
    // default "Transform" section below instead of the main param list — these are the
    // apply_geom_transforms-injected post-hoc affine params, conceptually a distinct group from a
    // shape's own generation params.
    const TRANSFORM_SOLO_NAMES = new Set(['rotation', 'buffer', 'rotation_origin']);
    const hasTransformSection = visibleParams.some(p => TRANSFORM_SOLO_NAMES.has(p.name)) || presentAxisPairs.length > 0;
    // avoid_touch only makes sense (and is only shown) once one of the three wiggle toggles is
    // actually on — with none active there's nothing for it to tame.
    const WIGGLE_ARG_NAMES = ['edge_wiggle', 'ring_wiggle', 'cut_wiggle'] as const;
    const isDictNonEmpty = (v: unknown): boolean =>
        typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length > 0;
    const anyWiggleActive = WIGGLE_ARG_NAMES.some(name => isDictNonEmpty(args[name]));

    // ROADMAP 87: gate Rings/Cuts each behind their own bool toggle -- off by default for a
    // fresh shape, but auto-ON for a shape whose rings/cuts already differ from that shape's own
    // schema default (i.e. was actually configured), so re-opening/editing an already-ring'd or
    // already-cut shape doesn't hide its own active config. "Off" means truly no effect (`[]`),
    // not just hiding the row -- turning Rings/Cuts off resets the value to `[]`; turning it back
    // on seeds a `Seq(0, 1, 5 steps)` chip (a reasonable non-trivial starting config), per your
    // answer ("implement the bool toggles").
    const RING_GATED_NAMES = new Set(['rings', 'ring_wiggle']);
    const CUT_GATED_NAMES = new Set(['cuts', 'cut_angles', 'cut_axis', 'keep_first', 'cut_wiggle']);
    const hasRingsParam = visibleParams.some(p => p.name === 'rings');
    const hasCutsParam = visibleParams.some(p => p.name === 'cuts');
    const ringsDefault = visibleParams.find(p => p.name === 'rings')?.default;
    const cutsDefault = visibleParams.find(p => p.name === 'cuts')?.default;
    const [ringsEnabled, setRingsEnabled] = useState(false);
    const [cutsEnabled, setCutsEnabled] = useState(false);
    useEffect(() => {
        if (!hasRingsParam) return;
        setRingsEnabled(JSON.stringify(args['rings']) !== JSON.stringify(ringsDefault));
        // eslint-disable-next-line react-hooks/exhaustive-deps -- re-init only when the selected
        // shape identity changes (same convention as editSmartExpanded's own effect above), not on
        // every keystroke edit to rings itself.
    }, [selectedShape]);
    useEffect(() => {
        if (!hasCutsParam) return;
        setCutsEnabled(JSON.stringify(args['cuts']) !== JSON.stringify(cutsDefault));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedShape]);
    const SEQ_0_1_5: import('../../../parameterHelpers').SeqItem = { __seq__: true, start: 0, stop: 1, num: 5 };
    const SEQ_0_1_6: import('../../../parameterHelpers').SeqItem = { __seq__: true, start: 0, stop: 1, num: 6 };
    // `rings`/`cuts` are list[float] params -- a Seq chip is one ELEMENT of that list (later
    // expanded to flat floats by flattenListItems/prepareArgsForApi before the API call), not a
    // bare value on its own; sending the raw SeqItem object directly as the param value skips
    // that expansion entirely and reaches the backend as an unexpanded dict (confirmed live: a
    // 500 "'>' not supported between instances of 'str' and 'int'" in circle_sectors.py).
    const toggleRings = (on: boolean) => {
        setRingsEnabled(on);
        handleArgChange('rings', on ? [SEQ_0_1_5] : []);
    };
    const toggleCuts = (on: boolean) => {
        setCutsEnabled(on);
        handleArgChange('cuts', on ? [SEQ_0_1_6] : []);
    };

    // ROADMAP 87: Rings/Cuts gated params are no longer interleaved into the flat param list at
    // all (even when their toggle is on) -- they're rendered as their own nested section directly
    // under the Rings/Cuts switch instead (see the two dedicated blocks below), so the toggle
    // reads as a collapsible section heading rather than just conditionally revealing rows that
    // stay scattered at their normal schema-order position.
    // `meld` moves out of the generic list too -- rendered as its own always-visible toggle row
    // directly above the Color section (which itself sits directly above Transform), matching how
    // TRANSFORM_SOLO_NAMES/hasTransformSection already pull rotation/buffer/scale/skew out to their
    // own fixed spot instead of leaving them at their schema-order position.
    const meldParam = visibleParams.find(p => p.name === 'meld');
    // Fix: Color section is now ALWAYS available, even before the preview has any real structural
    // `grouping` (e.g. a shape whose generator doesn't support grouping at all, or one that melded
    // down to zero keys) -- `getEffectiveGrouping` falls back to the implicit single-group
    // representation (`IMPLICIT_SINGLE_GROUP`) so `GroupColorRuleSection` renders one row (the
    // whole shape) instead of being hidden outright. See types.ts's doc comment for the full
    // rationale.
    const hasColorSection = true;
    const effectiveGrouping = getEffectiveGrouping(currentGrouping);
    const baseRenderableParams = visibleParams.filter(p =>
        !offsetTripleParamNames.has(p.name) && !axisPairParamNames.has(p.name) && !TRANSFORM_SOLO_NAMES.has(p.name)
        && (p.name !== 'avoid_touch' || anyWiggleActive)
        && !RING_GATED_NAMES.has(p.name)
        && !CUT_GATED_NAMES.has(p.name)
        && p.name !== 'meld'
    );
    // The three wiggle params live at different spots in the backend's own param order
    // (cut_wiggle in particular is appended at the very end by the apply_linear_cuts decorator).
    // Pull them — plus avoid_touch — out and move them, as one contiguous block in a fixed
    // edge/ring/cut/avoid_touch order, to the very end of the shape's own param list (below every
    // other generation param, still above the separate collapsed Transform section).
    const WIGGLE_BLOCK_ORDER = ['edge_wiggle', 'ring_wiggle', 'cut_wiggle', 'avoid_touch'];
    const wiggleBlockSet = new Set(WIGGLE_BLOCK_ORDER);
    const rest = baseRenderableParams.filter(p => !wiggleBlockSet.has(p.name));
    const wiggleBlock = WIGGLE_BLOCK_ORDER
        .map(name => baseRenderableParams.find(p => p.name === name))
        .filter((p): p is ParamInfo => p !== undefined);
    const renderableParams = [...rest, ...wiggleBlock];
    // Shared by the main param list and the nested Rings/Cuts toggle sections (ROADMAP 87) --
    // one param row, wiggle params get the no-label full-width treatment, everything else gets
    // the label/badge/input layout.
    const renderParamRow = (p: ParamInfo, rowBg: string) => {
        const mode = modes[p.name] ?? 'static';
        const isWiggle = p.name === 'edge_wiggle' || p.name === 'ring_wiggle' || p.name === 'cut_wiggle';
        if (isWiggle) {
            return (
                <Form.Group key={p.name} className="mb-0 px-1 py-1" style={{ background: rowBg, borderRadius: '3px' }}>
                    {renderInput(p.name, p, args[p.name], v => handleArgChange(p.name, v), mode, m => handleModeChange(p.name, m), randomizersData, wiggleDefaults, shapeLabel(selectedShape), imageLayers, shapeLayers)}
                </Form.Group>
            );
        }
        return (
            <Form.Group key={p.name} className="mb-0 px-1 py-1 d-flex align-items-start gap-2" style={{ background: rowBg, borderRadius: '3px' }}>
                <div style={{ minWidth: '7rem', maxWidth: '7rem', paddingTop: '3px' }}>
                    {p.description ? (
                        <OverlayTrigger placement="top" overlay={<Tooltip style={{ fontSize: '0.72rem' }}>{p.description}</Tooltip>}>
                            <span className="text-truncate d-block" style={{ fontSize: '0.75rem', cursor: 'help', textDecorationLine: 'underline', textDecorationStyle: 'dotted', textUnderlineOffset: '2px' }}>{p.name}</span>
                        </OverlayTrigger>
                    ) : (
                        <span className="text-truncate d-block" style={{ fontSize: '0.75rem' }} title={p.name}>{p.name}</span>
                    )}
                    {p.type && (
                        <Badge bg="secondary" style={{ fontSize: '0.6rem', marginTop: '3px', display: 'inline-block' }}>
                            {p.type === 'list' && p.element_type ? `list[${p.element_type}]` : p.type}
                        </Badge>
                    )}
                </div>
                <div className="flex-grow-1 d-flex align-items-center gap-1" style={invalidParams.has(p.name) ? { outline: '1.5px solid #dc3545', borderRadius: '4px' } : {}}>
                    <div className="flex-grow-1">
                        {renderInput(p.name, p, args[p.name], v => handleArgChange(p.name, v), mode, m => handleModeChange(p.name, m), randomizersData, wiggleDefaults, shapeLabel(selectedShape), imageLayers, shapeLayers)}
                    </div>
                    {p.name === 'rotation' && hasRotationOrigin && renderOriginSelect('rotation_origin')}
                </div>
            </Form.Group>
        );
    };
    // ROADMAP 87: ordered so `rings`/`cuts` (the primary control) comes first, its own wiggle
    // last, matching the WIGGLE_BLOCK_ORDER convention used for the main list.
    const ringGatedParams = ['rings', 'ring_wiggle']
        .map(name => visibleParams.find(p => p.name === name)).filter((p): p is ParamInfo => p !== undefined);
    const cutGatedParams = ['cuts', 'cut_angles', 'cut_axis', 'keep_first', 'cut_wiggle']
        .map(name => visibleParams.find(p => p.name === name)).filter((p): p is ParamInfo => p !== undefined);
    const ORIGIN_OPTIONS = ['center', 'centroid', 'custom'] as const;
    const renderOriginSelect = (key: string) => {
        const raw = args[key];
        const isCustom = Array.isArray(raw) && raw.length === 2;
        const custom: [unknown, unknown] = isCustom ? raw as [unknown, unknown] : [0, 0];
        return (
            <span className="d-flex align-items-center gap-1">
                <select
                    value={isCustom ? 'custom' : (raw as string) ?? 'center'}
                    onChange={e => handleArgChange(key, e.target.value === 'custom' ? [0, 0] : e.target.value)}
                    style={{ fontSize: '0.68rem', padding: '1px 3px', border: '1px solid #ced4da', borderRadius: '3px', flexShrink: 0 }}
                    title="Pivot point"
                >
                    {ORIGIN_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
                {isCustom && (
                    <>
                        <DynamicNumberInput value={custom[0]} onChange={v => handleArgChange(key, [v, custom[1]])} title="Pivot x" paramName={`${key}_x`} />
                        <DynamicNumberInput value={custom[1]} onChange={v => handleArgChange(key, [custom[0], v])} title="Pivot y" paramName={`${key}_y`} />
                        {onStartAnchorPick && (
                            <button
                                onClick={() => {
                                    // Clicking again while THIS pivot's pick is already pending cancels it
                                    // instead of silently re-arming an equivalent listener.
                                    if (offsetPickPending === key) {
                                        onCancelAnchorPick?.();
                                        setOffsetPickPending(null);
                                        return;
                                    }
                                    setOffsetPickPending(key);
                                    onStartAnchorPick((clickX, clickY) => {
                                        setOffsetPickPending(null);
                                        // Same anchor-relative convention as the offset triples (vanishing_point/
                                        // concentric_offset) below: rotation_origin/scale_origin/skew_origin as a
                                        // tuple lives in the shape's own generation coordinate space (relative to
                                        // its anchor, scaled by the outer-radius reference), not raw canvas
                                        // coordinates -- a clicked absolute point needs the same conversion.
                                        // BUG FIX: the click lands in real (positionOffset-translated) canvas
                                        // space, but anchorAbsX/Y are in raw generation space -- subtract the
                                        // shape's own positionOffset first so both sides of the subtraction below
                                        // are in the same frame (see withMarkerPositionOffset's doc for the
                                        // matching drag-marker fix).
                                        const x = clickX - (positionOffset?.x ?? 0), y = clickY - (positionOffset?.y ?? 0);
                                        const anchorAbsX = (typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0) * rOuter;
                                        const anchorAbsY = (typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0) * rOuter;
                                        handleArgChange(key, [x - anchorAbsX, y - anchorAbsY]);
                                    });
                                }}
                                style={{
                                    fontSize: '0.68rem', padding: '1px 4px', border: '1px solid #dee2e6',
                                    borderRadius: '3px', cursor: 'pointer', background: 'white', lineHeight: '1.2',
                                    color: offsetPickPending === key ? '#0d6efd' : '#888',
                                }}
                                title={offsetPickPending === key ? 'Click on the canvas, or click again to cancel' : 'Click a point on the canvas'}>
                                ⊕
                            </button>
                        )}
                    </>
                )}
            </span>
        );
    };
    const hasRandomParams = Object.values(modes).some(m => m === 'random');
    const invalidParams = computeInvalidParams(visibleParams, args, modes);
    const isFormValid = invalidParams.size === 0;

    // Offsets are stored as a factor of whichever size param the shape uses as its outer-radius
    // reference — 'radius' for the circle-family shapes, 'scale' for ngon (no radius param at
    // all). Falls back to 1 (treat the offset as absolute) for any shape using neither.
    const offsetSizeRef = (args['radius'] ?? args['scale']) as unknown;
    const rOuter = typeof offsetSizeRef === 'number' && offsetSizeRef !== 0 ? offsetSizeRef : 1;

    // ROADMAP 86: `rOuter` above is exactly right for anchor/vanishing_point/concentric_offset
    // ABSOLUTE POSITIONING (ngon.py/circle_*.py literally define those as "factor of scale/radius"
    // -- do not change those usages). It is NOT the shape's true outer radius for converting a
    // ring/cut FRACTION (0.0=center, 1.0=edge) into an actual pixel distance -- for circle-family
    // shapes `radius` legitimately is that distance, but for an n-gon `scale` is not (a default
    // 4-gon at scale=100 has a true circumradius of ~7.07, a ~14x mismatch), which is exactly why
    // ring/cut handles land "too far out" there. Rather than re-deriving `ngon.py`'s own
    // vertex-construction math in JS (side_lengths/angles/equilateral/parallel/parallel all
    // interact), take the true radius directly from the last real geometry the backend actually
    // returned: max distance from the anchor to any vertex in `currentPolygons`. This is exactly
    // right for every shape (circle-family included, where it trivially equals `radius` anyway --
    // no behavior change there) without needing to know which shape family it is. Falls back to
    // the old `rOuter` value until the first real geometry arrives, same "approximate during a
    // live drag, backend always recomputes exactly on commit" convention used elsewhere here.
    const rTrue = useMemo(() => {
        if (currentPolygons.length === 0) return rOuter;
        // Uses the anchor snapshotted at fetch time (`polygonsAnchorRef`), NOT the live `args`
        // anchor -- see polygonsAnchorRef's own doc comment for why: measuring from a live-dragged
        // anchor against this (necessarily stale-until-the-next-fetch) geometry would make rTrue
        // balloon as the anchor moves away from where this geometry was actually generated.
        const anchorAbsX = polygonsAnchorRef.current.x * rOuter, anchorAbsY = polygonsAnchorRef.current.y * rOuter;
        let maxDist = 0;
        for (const poly of currentPolygons) {
            for (const ring of poly) {
                for (const pt of ring) {
                    const d = Math.hypot(pt[0] - anchorAbsX, pt[1] - anchorAbsY);
                    if (d > maxDist) maxDist = d;
                }
            }
        }
        return maxDist > 0 ? maxDist : rOuter;
    }, [currentPolygons, rOuter]);

    const updateOffsetFactor = (key: string, relX: number, relY: number) => {
        const xKey = `${key}_x`, yKey = `${key}_y`;
        const newArgs = { ...argsRef.current, [xKey]: relX, [yKey]: relY };
        setArgs(newArgs);
        const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
        if (newInvalid.size === 0) fetchPreview(selectedShapeRef.current, newArgs);
    };

    // Shared by ringMarkers' own full-circle drag handles below AND offsetMarkers' draggable
    // tick-dots (ROADMAP: "the offset-marker-composite center-dot shall become
    // draggable along the axis between the anchor point and the concentric offset point") --
    // both write to the same `rings` param at the same flat index, so one commit function keeps
    // them from drifting apart. Surgical (explodeAndSetListValue), not a full flatten-and-
    // overwrite: a flat index that came from inside a Sequence chip explodes just that chip into
    // flat entries; a flat index that came from a plain literal alters it in place, leaving any
    // OTHER Sequence chips elsewhere in the list untouched (same "similar concept... applied to
    // the cuts" ask, but for rings -- see commitAngleAndPosition for the cuts side, unchanged by this pass).
    const commitRingFraction = (flatIndex: number, newFraction: number) => {
        const ringsRaw = argsRef.current['rings'];
        const wasScalar = typeof ringsRaw === 'number';
        const clamped = Math.max(0, Math.min(1, newFraction));
        const newRings = wasScalar
            ? clamped
            : explodeAndSetListValue(Array.isArray(ringsRaw) ? ringsRaw : [], flatIndex, clamped);
        const newArgs = { ...argsRef.current, rings: newRings };
        setArgs(newArgs);
        const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
        if (newInvalid.size === 0) fetchPreview(selectedShapeRef.current, newArgs);
    };

    // Draggable on-canvas markers for the present offset triples — reported up to the canvas-
    // owning parent via onOffsetMarkersChange. vanishing_point/concentric_offset are anchor-
    // relative (same math as the "pick point on canvas" fix above); the anchor marker itself
    // needs no such adjustment, it defines that origin.
    //
    // World-space origin is plain (0,0), NOT viewBoxCenter: the actual committed/previewed
    // geometry (insertSmartShape/updateSmartShape in P_Shapes.tsx, and the smart-shape ghost
    // preview) is placed at the backend's raw local coordinates with no viewBoxCenter translation
    // applied anywhere -- anchor_x/anchor_y=0 always means world (0,0), regardless of pan. An
    // earlier version of this formula added viewBoxCenter.x/y here, which made the markers track
    // the live pan position instead of the shape's actual fixed location -- confirmed directly via
    // Playwright: after panning, the shape's own SVG getBBox() stayed at world (0,0) while a
    // marker computed with the old formula jumped to (850, 510). That's exactly the "circle
    // points don't stay fixed on the canvas, just get dragged along while panning" bug.
    const offsetMarkers = useMemo<OffsetMarker[] | null>(() => {
        if (presentOffsetTriples.length === 0) return null;
        const anchorX = typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0;
        const anchorY = typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0;
        const anchorAbsX = anchorX * rOuter, anchorAbsY = anchorY * rOuter;
        const ringsArg = args['rings'];
        // A ring configured via a Sequence chip (e.g. "0 to 1, 3 points") stores that chip as a
        // SeqItem object inside the array, not a plain number -- the old `typeof v === 'number'`
        // filter silently dropped those chips instead of expanding them, so a Sequence-configured
        // `rings` produced zero tick marks/dots while a plain literal-number list worked fine.
        // flattenListItems (same helper used before sending args to the backend) expands
        // SeqItem/realized-Randomizer entries into real numbers first.
        const ringFractions = typeof ringsArg === 'number' ? [ringsArg]
            : Array.isArray(ringsArg) ? flattenListItems(ringsArg).filter((v): v is number => typeof v === 'number')
            : undefined;
        // ROADMAP: concentric_offset's marker/connecting-line/ring-funnel canvas overlay only
        // makes sense when rings actually exist -- otherwise there's nothing for it to funnel
        // and the dot/line are just clutter. `ringsEnabled` toggling off already resets
        // args['rings'] to `[]`, but `ringFractions` (computed from that) is still a truthy
        // (empty) array, so the old unconditional presentOffsetTriples.map below kept rendering
        // the marker anyway -- gate on ringsEnabled AND a non-empty ringFractions explicitly.
        const offsetTriplesForCanvas = presentOffsetTriples.filter(
            t => t.key !== 'concentric_offset' || (ringsEnabled && ringFractions && ringFractions.length > 0)
        );
        const sliceAngleDeg = typeof args['cut_axis'] === 'number' ? args['cut_axis'] as number : 0;
        // ROADMAP 87: "make the cut-axis endpoint draggable on-canvas" -- cut_axis is the whole
        // cut assembly's own shared rotation (on top of each individual cut's own cut_angles
        // entry, see CutMarker above), so it isn't one of the x/y-factor OFFSET_TRIPLES -- modeled
        // here as one more point on the same anchor-pivoted circle at radius rOuter, angle
        // cut_axis (degrees). Dragging recomputes the angle via atan2 around the anchor (the same
        // pivot CutMarker's own `rot()` uses) and writes `cut_axis` directly.
        const cutAxisMarker: OffsetMarker[] = (hasCutsParam && cutsEnabled) ? [{
            key: 'cut_axis',
            label: 'Cut Axis',
            x: anchorAbsX + rTrue * Math.cos(sliceAngleDeg * Math.PI / 180),
            y: anchorAbsY + rTrue * Math.sin(sliceAngleDeg * Math.PI / 180),
            onDrag: (canvasX: number, canvasY: number) => {
                const angleDeg = Math.atan2(canvasY - anchorAbsY, canvasX - anchorAbsX) * 180 / Math.PI;
                const newArgs = { ...argsRef.current, cut_axis: angleDeg };
                setArgs(newArgs);
                const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
                if (newInvalid.size === 0) fetchPreview(selectedShapeRef.current, newArgs);
            },
        }] : [];
        return [...offsetTriplesForCanvas.map(t => {
            const isAnchor = t.key === 'anchor';
            const ox = (args[`${t.key}_x`] as number) ?? 0;
            const oy = (args[`${t.key}_y`] as number) ?? 0;
            const baseX = isAnchor ? 0 : anchorAbsX;
            const baseY = isAnchor ? 0 : anchorAbsY;
            const markerAbsX = ox * rOuter + baseX, markerAbsY = oy * rOuter + baseY;
            return {
                key: t.key,
                label: t.label,
                x: markerAbsX,
                y: markerAbsY,
                onDrag: (canvasX: number, canvasY: number) => {
                    const relX = (canvasX - baseX) / rOuter;
                    const relY = (canvasY - baseY) / rOuter;
                    updateOffsetFactor(t.key, relX, relY);
                },
                ...(t.key === 'concentric_offset' && ringFractions ? {
                    ringFractions, rOuter: rTrue,
                    onDragRing: (i: number, mouseX: number, mouseY: number, startMouseX?: number, startMouseY?: number) => {
                        // ROADMAP: "concentric offset ring centroids move in the opposite
                        // direction of the mouse" -- confirmed real. `projectFraction` returns t
                        // (0 at anchor, 1 at concentric_offset, growing as you drag AWAY from
                        // anchor), but the tick's actual displayed position is
                        // `anchor + (concentric-anchor) * (1 - fraction)` (see the ring-background
                        // rendering in OffsetPointsOverlay.tsx) -- i.e. t = 1 - fraction, so
                        // fraction = 1 - t, which DECREASES as t increases. The old code added the
                        // raw t-delta directly onto the existing fraction with no sign flip, so
                        // dragging away from anchor (t increasing) pushed the fraction the wrong
                        // way. Negate the delta so a drag away from anchor decreases the fraction,
                        // matching the tick's own displayed position.
                        const dx = markerAbsX - anchorAbsX, dy = markerAbsY - anchorAbsY;
                        const lenSq = dx * dx + dy * dy || 1;
                        const projectFraction = (mx: number, my: number) => {
                            const t2 = ((mx - anchorAbsX) * dx + (my - anchorAbsY) * dy) / lenSq;
                            return (t2 * Math.sqrt(lenSq)) / rTrue;
                        };
                        const curFraction = projectFraction(mouseX, mouseY);
                        if (startMouseX !== undefined && startMouseY !== undefined) {
                            const startFraction = projectFraction(startMouseX, startMouseY);
                            commitRingFraction(i, ringFractions[i] - (curFraction - startFraction));
                        } else {
                            commitRingFraction(i, 1 - curFraction);
                        }
                    },
                } : {}),
            };
        }), ...cutAxisMarker];
        // updateOffsetFactor is intentionally omitted: it's a plain (non-useCallback) function
        // redefined every render, so including it here made this useMemo recompute every render
        // regardless of anything else — which made the reporting effect below call
        // onOffsetMarkersChange every render, which (when the parent's setOffsetMarkers actually
        // changes reference — it must, arrays aren't structurally compared) re-renders the parent,
        // which re-renders this component, which recomputes offsetMarkers again: an infinite
        // "Maximum update depth exceeded" loop, confirmed via Playwright (reproducible resizing a
        // just-inserted smart shape via the bbox handle while this form was still mounted).
        // Safe to omit: updateOffsetFactor only reads refs (argsRef/selectedShapeRef/scaleRef) at
        // CALL time, so any render's closure behaves identically — its identity doesn't affect
        // what offsetMarkers computes, only which (behaviorally-equivalent) closure gets embedded.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [presentOffsetTriples, args, rOuter, rTrue, ringsEnabled, cutsEnabled, hasCutsParam]);

    useEffect(() => {
        onOffsetMarkersChange?.(offsetMarkers);
    }, [offsetMarkers, onOffsetMarkersChange]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => () => { onOffsetMarkersChange?.(null); }, []);

    // Draggable cut-line handles (ROADMAP 0.3) — see CutMarker's own doc comment for the math.
    // Writes go through handleArgChange -> setArgs -> the existing debounced fetchPreview, which
    // (in 'update' mode, per the autoCommitIfUpdate change above) auto-applies to the canvas shape
    // once the drag settles, and undoes as a single Ctrl+Z step exactly like any other param edit —
    // no bespoke commit/undo path needed here, this plugs straight into that generic mechanism.
    const cutMarkers = useMemo<CutMarker[] | null>(() => {
        const cutsRaw = args['cuts'];
        // Same Sequence-chip-drop bug rings had (see ringFractions above): a plain `.filter(v =>
        // typeof v === 'number')` silently discards SeqItem entries instead of expanding them, so
        // Seq-configured `cuts` produced zero handles. flattenListItems expands Seq/realized-
        // Randomizer entries first, matching ringFractions' own approach.
        const cutsList = typeof cutsRaw === 'number' ? [cutsRaw]
            : Array.isArray(cutsRaw) ? flattenListItems(cutsRaw).filter((v): v is number => typeof v === 'number')
            : [];
        if (cutsList.length < 2) return null;
        // Track each flattened value's original (pre-sort) flat index so a position-drag commit
        // can explode/alter just that one entry via explodeAndSetListValue (ROADMAP:
        // "a similar concept shall be applied to the cuts when they are dragged" — the rings side
        // of this is commitRingFraction above) instead of overwriting the whole `cuts` array with
        // a flattened-and-resorted plain-number list, which used to silently drop any Sequence
        // chip structure on the very first drag.
        const sortedPairs = cutsList.map((v, i) => ({ v, origIndex: i })).sort((a, b) => b.v - a.v);
        const sorted = sortedPairs.map(p => p.v);
        const anglesRaw = args['cut_angles'];
        const anglesList = typeof anglesRaw === 'number' ? [anglesRaw]
            : Array.isArray(anglesRaw) ? anglesRaw.filter((v): v is number => typeof v === 'number')
            : [0];
        const sliceAngleDeg = typeof args['cut_axis'] === 'number' ? args['cut_axis'] as number : 0;
        const anchorX = typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0;
        const anchorY = typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0;
        // ROADMAP (ngon cut-line UI mismatch): prefer the backend's real cut pivot/bbox when the
        // last preview response carried them (create_ngon with real `cuts` -- see api.py) over the
        // old anchor-factor-times-rOuter approximation, and use ngon.py's own (possibly asymmetric)
        // `h = miny + v * (maxy - miny)` formula for each cut's position instead of assuming a
        // symmetric [-rTrue, rTrue] circle. Falls back to the old symmetric approximation when this
        // shape isn't an ngon-with-cuts (cutBbox absent) so every other cut-capable shape is
        // unaffected.
        const anchorAbsX = cutCenter ? cutCenter.x : anchorX * rOuter;
        const anchorAbsY = cutCenter ? cutCenter.y : anchorY * rOuter;
        // Inverse of the forward `p` formula above -- maps a local offset `p` (relative to
        // anchorAbsY) back to a 0..1 `cuts` fraction, asymmetric-bbox-aware.
        const pToValue = (p: number): number => {
            if (cutBbox) {
                const offsetMin = cutBbox.minY - anchorAbsY, offsetMax = cutBbox.maxY - anchorAbsY;
                const span = offsetMax - offsetMin;
                return span === 0 ? 0 : Math.max(0, Math.min(1, (p - offsetMin) / span));
            }
            return Math.max(0, Math.min(1, (p / rTrue + 1) / 2));
        };

        const commitPosition = (index: number, newP: number) => {
            const newValue = pToValue(newP);
            const origIndex = sortedPairs[index].origIndex;
            const newCuts = explodeAndSetListValue(Array.isArray(cutsRaw) ? cutsRaw : [], origIndex, newValue);
            const newArgs = { ...argsRef.current, cuts: newCuts };
            setArgs(newArgs);
            const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
            if (newInvalid.size === 0) fetchPreview(selectedShapeRef.current, newArgs);
        };
        // ROADMAP: "when dragging an endpoint the other endpoint shall stay fixed" -- a plain
        // rotation-around-center (the old onDragAngle) moves BOTH endpoints symmetrically. Keeping
        // one fixed means solving a new line through that fixed world point and the dragged cursor,
        // which generally changes the cut's `cuts` fraction too (not a pure rotation anymore), so
        // this commits cut_angles AND cuts together in one args update.
        const commitAngleAndPosition = (index: number, newCombinedAngleDeg: number, newP: number) => {
            const explodedAngles: number[] = [];
            for (let i = 0; i < sorted.length; i++) explodedAngles.push(anglesList[i % anglesList.length] ?? 0);
            explodedAngles[index] = newCombinedAngleDeg - sliceAngleDeg;
            const newValue = pToValue(newP);
            const origIndex = sortedPairs[index].origIndex;
            const newCuts = explodeAndSetListValue(Array.isArray(cutsRaw) ? cutsRaw : [], origIndex, newValue);
            const newArgs = { ...argsRef.current, cut_angles: explodedAngles, cuts: newCuts };
            setArgs(newArgs);
            const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
            if (newInvalid.size === 0) fetchPreview(selectedShapeRef.current, newArgs);
        };

        return sorted.map((v, i) => {
            const p = cutBbox
                ? (cutBbox.minY + v * (cutBbox.maxY - cutBbox.minY)) - anchorAbsY
                : (v * 2 - 1) * rTrue;
            const halfLen = Math.sqrt(Math.max(rTrue * rTrue - p * p, 0));
            const combinedAngleRad = ((anglesList[i % anglesList.length] ?? 0) + sliceAngleDeg) * Math.PI / 180;
            const cosA = Math.cos(combinedAngleRad), sinA = Math.sin(combinedAngleRad);
            const rot = (lx: number, ly: number) => ({
                x: lx * cosA - ly * sinA + anchorAbsX,
                y: lx * sinA + ly * cosA + anchorAbsY,
            });
            const e1 = rot(halfLen, p);
            const e2 = rot(-halfLen, p);
            const mid = rot(0, p);
            return {
                key: `cut-${i}`,
                index: i,
                x1: e1.x, y1: e1.y, x2: e2.x, y2: e2.y, mx: mid.x, my: mid.y,
                anchorX: anchorAbsX, anchorY: anchorAbsY,
                onDragAngle: (canvasX: number, canvasY: number, endpointIndex: 0 | 1) => {
                    // Keep the OTHER endpoint fixed at its current world position: the new line is
                    // the one through that fixed point and the dragged cursor. combinedAngle' is
                    // that direction's angle (e2->e1 in local space is always +x before rotation,
                    // so the rotated direction IS the line's own angle); p' is the fixed point's
                    // y-coordinate once re-expressed in the frame rotated by that new angle.
                    const fixed = endpointIndex === 0 ? e2 : e1;
                    const dirX = canvasX - fixed.x, dirY = canvasY - fixed.y;
                    if (dirX === 0 && dirY === 0) return;
                    // Local direction from `fixed` toward the dragged point: e2->e1 is the +x
                    // convention rot() assumes (endpointIndex 0, dragging e1, fixed=e2); dragging
                    // e2 instead (endpointIndex 1, fixed=e1) is the -x convention, an extra 180°
                    // so the recovered angle matches what rot() expects either way.
                    const rawAngle = Math.atan2(dirY, dirX);
                    const newCombinedAngleRad = endpointIndex === 0 ? rawAngle : rawAngle - Math.PI;
                    const newCombinedAngleDeg = newCombinedAngleRad * 180 / Math.PI;
                    const cosA2 = Math.cos(newCombinedAngleRad), sinA2 = Math.sin(newCombinedAngleRad);
                    const localX = fixed.x - anchorAbsX, localY = fixed.y - anchorAbsY;
                    const newP = -localX * sinA2 + localY * cosA2;
                    commitAngleAndPosition(i, newCombinedAngleDeg, newP);
                },
                onDragPosition: (canvasX: number, canvasY: number) => {
                    const dx = canvasX - anchorAbsX, dy = canvasY - anchorAbsY;
                    // Inverse-rotate back into the pre-angle local frame; the local y-coordinate
                    // there is the signed offset p this cut boundary sits at.
                    const newP = -dx * sinA + dy * cosA;
                    commitPosition(i, newP);
                },
            };
        });
        // fetchPreview/commitPosition/commitAngleAndPosition intentionally omitted — same reasoning as
        // offsetMarkers above: they only read refs at call time, so their identity doesn't affect
        // what cutMarkers computes, and including them would recreate the "Maximum update depth
        // exceeded" loop already documented there.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [args, rOuter, rTrue, cutBbox, cutCenter]);

    useEffect(() => {
        onCutMarkersChange?.(cutMarkers);
    }, [cutMarkers, onCutMarkersChange]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => () => { onCutMarkersChange?.(null); }, []);

    // Draggable ring-radius handles (ROADMAP 0.3) — see RingMarker's own doc comment for the math
    // and its approximation. Same auto-update/undo path as cutMarkers/offsetMarkers above.
    const ringMarkers = useMemo<RingMarker[] | null>(() => {
        const ringsRaw = args['rings'];
        const wasScalar = typeof ringsRaw === 'number';
        const fractions = wasScalar ? [ringsRaw as number]
            : Array.isArray(ringsRaw) ? flattenListItems(ringsRaw).filter((v): v is number => typeof v === 'number')
            : [];
        if (fractions.length === 0) return null;
        const anchorX = typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0;
        const anchorY = typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0;
        const anchorAbsX = anchorX * rOuter, anchorAbsY = anchorY * rOuter;
        const coX = typeof args['concentric_offset_x'] === 'number' ? args['concentric_offset_x'] as number : null;
        const coY = typeof args['concentric_offset_y'] === 'number' ? args['concentric_offset_y'] as number : null;
        const offsetAbsX = coX !== null ? anchorAbsX + coX * rOuter : anchorAbsX;
        const offsetAbsY = coY !== null ? anchorAbsY + coY * rOuter : anchorAbsY;

        return fractions.map((f, i) => {
            // Funneled ring center (matches OffsetPointsOverlay's live concentric-offset preview):
            // the true outer boundary stays on the anchor, inner rings pulled toward the offset
            // point as radius shrinks.
            const cx = anchorAbsX + (offsetAbsX - anchorAbsX) * (1 - Math.max(f, 0));
            const cy = anchorAbsY + (offsetAbsY - anchorAbsY) * (1 - Math.max(f, 0));
            return {
                key: `ring-${i}`,
                index: i,
                x: cx, y: cy - Math.max(f, 0) * rTrue,
                onDrag: (canvasX: number, canvasY: number) => {
                    // Deliberately anchor-relative, not funneled-center-relative — see doc comment.
                    const dx = canvasX - anchorAbsX, dy = canvasY - anchorAbsY;
                    commitRingFraction(i, Math.hypot(dx, dy) / rTrue);
                },
            };
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [args, rOuter, rTrue]);

    useEffect(() => {
        onRingMarkersChange?.(ringMarkers);
    }, [ringMarkers, onRingMarkersChange]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => () => { onRingMarkersChange?.(null); }, []);

    // "+" add-cut / add-ring buttons (ROADMAP 0.3) — one per kind, at whichever gap between
    // existing boundaries is currently largest. Bisects that gap and inserts a new boundary there,
    // riding the same auto-update/undo path as the drag handles above.
    const addMarkers = useMemo<AddMarker[] | null>(() => {
        const out: AddMarker[] = [];
        const anchorX = typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0;
        const anchorY = typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0;
        const anchorAbsX = anchorX * rOuter, anchorAbsY = anchorY * rOuter;

        // --- add-cut: largest gap among sorted `cuts` fractions (bounded by 0 and 1) ---
        const cutsRaw = args['cuts'];
        const cutsList = typeof cutsRaw === 'number' ? [cutsRaw]
            : Array.isArray(cutsRaw) ? cutsRaw.filter((v): v is number => typeof v === 'number')
            : [];
        if (cutsList.length >= 2) {
            const sorted = [...cutsList].sort((a, b) => a - b);
            const bounds = [0, ...sorted, 1];
            let bestGap = -1, bestMid = 0.5, bestInsertAt = 0;
            for (let i = 0; i < bounds.length - 1; i++) {
                const gap = bounds[i + 1] - bounds[i];
                if (gap > bestGap) { bestGap = gap; bestMid = (bounds[i] + bounds[i + 1]) / 2; bestInsertAt = i; }
            }
            if (bestGap > 0) {
                const anglesRaw = args['cut_angles'];
                const anglesList = typeof anglesRaw === 'number' ? [anglesRaw]
                    : Array.isArray(anglesRaw) ? anglesRaw.filter((v): v is number => typeof v === 'number')
                    : [0];
                const sliceAngleDeg = typeof args['cut_axis'] === 'number' ? args['cut_axis'] as number : 0;
                // Existing cuts' angles BEFORE insertion, indexed the same way the backend/
                // commitAngleAndPosition already index cut_angles (position within the descending-sorted
                // `cuts` array, cycled if `cut_angles` is shorter). Captured here (by cut *value*,
                // not index) so inserting a new boundary can re-map each existing cut to its own
                // previous angle rather than blindly re-cycling anglesList over the new, longer
                // array -- a naive re-cycle would silently reassign angles to every cut whose
                // sorted position shifts past the insertion point, discarding any custom angle a
                // prior endpoint-drag (commitAngleAndPosition) had explicitly set on it.
                const oldSortedDesc = [...cutsList].sort((a, b) => b - a);
                const oldAngleByValue = new Map(oldSortedDesc.map((v, i) => [v, anglesList[i % anglesList.length] ?? 0]));
                // Default angle for the new cut itself: average of its two immediate neighbors in
                // the post-insert order (falls back to a lone neighbor, or 0 if there are none --
                // i.e. this is the shape's very first cut).
                const neighborDescIdx = sorted.length - bestInsertAt; // its position once re-sorted descending
                const neighborAngles = [oldSortedDesc[neighborDescIdx - 1], oldSortedDesc[neighborDescIdx]]
                    .filter((v): v is number => v !== undefined)
                    .map(v => oldAngleByValue.get(v)!);
                const newCutAngle = neighborAngles.length > 0
                    ? neighborAngles.reduce((a, b) => a + b, 0) / neighborAngles.length
                    : 0;
                const combinedAngleRad = (newCutAngle + sliceAngleDeg) * Math.PI / 180;
                const p = (bestMid * 2 - 1) * rTrue;
                out.push({
                    key: 'add-cut',
                    x: anchorAbsX + p * -Math.sin(combinedAngleRad),
                    y: anchorAbsY + p * Math.cos(combinedAngleRad),
                    onClick: () => {
                        const newSortedDesc = [...cutsList, bestMid].sort((a, b) => b - a);
                        const exploded = newSortedDesc.map(v => v === bestMid ? newCutAngle : (oldAngleByValue.get(v) ?? 0));
                        const newArgs = { ...argsRef.current, cuts: newSortedDesc, cut_angles: exploded };
                        setArgs(newArgs);
                        const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
                        if (newInvalid.size === 0) fetchPreview(selectedShapeRef.current, newArgs);
                    },
                });
            }
        }

        // --- add-ring: largest gap among `rings` fractions (bounded by 0 and 1) ---
        const ringsRaw = args['rings'];
        const wasScalar = typeof ringsRaw === 'number';
        const ringFractionsForAdd = wasScalar ? [ringsRaw as number]
            : Array.isArray(ringsRaw) ? flattenListItems(ringsRaw).filter((v): v is number => typeof v === 'number')
            : [];
        if (ringFractionsForAdd.length >= 1) {
            const sorted = [...ringFractionsForAdd].sort((a, b) => a - b);
            const bounds = [0, ...sorted, 1];
            let bestGap = -1, bestMid = 0.5;
            for (let i = 0; i < bounds.length - 1; i++) {
                const gap = bounds[i + 1] - bounds[i];
                if (gap > bestGap) { bestGap = gap; bestMid = (bounds[i] + bounds[i + 1]) / 2; }
            }
            if (bestGap > 0) {
                out.push({
                    key: 'add-ring',
                    x: anchorAbsX,
                    y: anchorAbsY - bestMid * rTrue,
                    onClick: () => {
                        const newFractions = [...ringFractionsForAdd, bestMid];
                        const newArgs = { ...argsRef.current, rings: newFractions };
                        setArgs(newArgs);
                        const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
                        if (newInvalid.size === 0) fetchPreview(selectedShapeRef.current, newArgs);
                    },
                });
            }
        }

        return out.length > 0 ? out : null;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [args, rOuter, rTrue]);

    useEffect(() => {
        onAddMarkersChange?.(addMarkers);
    }, [addMarkers, onAddMarkersChange]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => () => { onAddMarkersChange?.(null); }, []);

    return (
        <ReactiveLayersContext.Provider value={{ imageLayers, shapeLayers }}>
        <div className="bg-white border-bottom" style={{ fontSize: '0.8rem' }}>
            {/* Header */}
            <div className="d-flex justify-content-between align-items-center mb-2">
                <span className="fw-semibold d-flex align-items-center gap-1" style={{ fontSize: '0.85rem' }}>
                    <TbGeometry /> Smart Shape
                    {isLoading && <Spinner animation="border" size="sm" style={{ width: '0.75rem', height: '0.75rem' }} />}
                </span>
                <div className="d-flex gap-1">
                    <OverlayTrigger placement="top" overlay={<Tooltip style={{ fontSize: '0.72rem' }}>Reroll random values</Tooltip>}>
                        <span>
                            <Button variant="outline-secondary" size="sm"
                                disabled={!hasRandomParams || !isFormValid}
                                onClick={() => {
                                    // Clear stored realizations so the backend re-randomizes.
                                    // For linked randomizers, clearRealizations propagates via ConfigStore.
                                    const clearedArgs = clearRealizations(args, configStore);
                                    setArgs(clearedArgs);
                                    fetchPreview(selectedShape, clearedArgs);
                                }}
                                style={{ lineHeight: 1, padding: '1px 6px', color: hasRandomParams ? undefined : '#ccc' }}>
                                <GiRollingDices />
                            </Button>
                        </span>
                    </OverlayTrigger>
                    <Button variant="outline-secondary" size="sm" onClick={() => setCollapsed(c => !c)}
                        style={{ lineHeight: 1, padding: '1px 6px' }}>{collapsed ? '+' : '−'}</Button>
                    {onClose && (
                        <Button variant="outline-secondary" size="sm" onClick={onClose}
                            style={{ lineHeight: 1, padding: '1px 6px' }}>×</Button>
                    )}
                </div>
            </div>

            {/* Shape / preset selector */}
            {!collapsed && <div ref={containerRef} className="position-relative mb-2">
                <Form.Control size="sm" placeholder="Search shapes or presets…"
                    value={dropdownOpen ? search : shapeLabel(selectedShape)}
                    onFocus={() => { setSearch(''); setDropdownOpen(true); }}
                    onChange={e => setSearch(e.target.value)} />
                {dropdownOpen && (
                    <div className="border rounded bg-white shadow"
                        style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200, maxHeight: '200px', overflowY: 'auto' }}>
                        {(() => {
                            const latticeNames = ['Quadrilateral Lattice', 'Hexagon Lattice', 'Cairo-Pentagon Lattice', 'Octagon Square Lattice', 'Triangle Lattice', 'Spiral Lattice'];
                            const functionNames = filteredShapeNames.filter(n => !latticeNames.includes(n));
                            const filteredLattices = filteredShapeNames.filter(n => latticeNames.includes(n));
                            const filteredFavorites = filteredShapeNames.filter(n => favorites.has(n));
                            const shapeRow = (name: string, label: string) => (
                                <div key={name} className={`d-flex align-items-center px-2 py-1 gap-1 ${name === selectedShape ? 'bg-primary text-white' : ''}`}
                                    style={{ cursor: 'pointer', fontSize: '0.8rem' }}
                                    onMouseDown={() => applySelection(name)}>
                                    <span className="flex-grow-1">{label}</span>
                                    <span onMouseDown={e => toggleFavorite(name, e)} style={{ cursor: 'pointer', lineHeight: 1, color: favorites.has(name) ? '#f5b301' : undefined }}
                                        title={favorites.has(name) ? 'Remove from favorites' : 'Add to favorites'}>
                                        {favorites.has(name) ? <FaStar size={11} /> : <FaRegStar size={11} />}
                                    </span>
                                </div>
                            );
                            return (
                                <>
                                    {/* ROADMAP 35 ("implement the browsable! and allow this favorite list") --
                                        starred shapes pinned above Functions/Lattice, same names just
                                        filtered to the favorited subset (no separate identity/state). */}
                                    {filteredFavorites.length > 0 && (
                                        <>
                                            <div className="px-2 pt-1" style={{ fontSize: '0.68rem', color: '#888', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Favorites</div>
                                            {filteredFavorites.map(name => shapeRow(name, latticeNames.includes(name) ? name : shapeLabel(name)))}
                                        </>
                                    )}
                                    <div className="px-2 pt-1 border-top mt-1" style={{ fontSize: '0.68rem', color: '#888', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Functions</div>
                                    {functionNames.length === 0 && filteredLattices.length === 0 && <div className="px-2 py-1 text-muted" style={{ fontSize: '0.8rem' }}>No matches</div>}
                                    {functionNames.map(name => shapeRow(name, shapeLabel(name)))}
                                    {filteredLattices.length > 0 && (
                                        <>
                                            <div className="px-2 pt-1 border-top mt-1" style={{ fontSize: '0.68rem', color: '#888', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Lattice</div>
                                            {filteredLattices.map(name => shapeRow(name, name))}
                                        </>
                                    )}
                                </>
                            );
                        })()}
                        <div className="px-2 pt-1 border-top mt-1" style={{ fontSize: '0.68rem', color: '#888', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Presets</div>
                        {filteredPresets.length === 0 && <div className="px-2 py-1 text-muted" style={{ fontSize: '0.8rem' }}>None saved</div>}
                        {filteredPresets.map(preset => (
                            <div key={preset.id} className="d-flex align-items-center px-2 py-1 gap-1"
                                style={{ cursor: 'pointer', fontSize: '0.8rem' }}
                                onMouseDown={() => applySelection(preset.shapeName, shapesData, preset.args, preset.modes)}>
                                <span className="flex-grow-1">{preset.name}
                                    <span className="text-muted ms-1" style={{ fontSize: '0.7rem' }}>({shapeLabel(preset.shapeName)})</span>
                                </span>
                                <Button variant="outline-danger" size="sm"
                                    style={{ padding: '0 4px', lineHeight: 1.2, fontSize: '0.7rem' }}
                                    onMouseDown={e => { e.stopPropagation(); handleDeletePreset(preset.id); }}>×</Button>
                            </div>
                        ))}
                    </div>
                )}
            </div>}

            {!collapsed && error && <div className="text-danger mb-1" style={{ fontSize: '0.75rem' }}>{error}</div>}
            {!collapsed && selectedShape && (
                <div>
                    {/* ROADMAP 87: each toggle now reads as a collapsible section heading -- its
                        own gated params render nested directly underneath (indented) only while
                        it's on, instead of being scattered at their normal schema-order position
                        in the flat list below. */}
                    {hasRingsParam && (
                        <div className="mb-1 px-1 py-1" style={{ background: '#f8f9fa', borderRadius: '3px', border: '1px solid #eee' }}>
                            <Form.Check type="switch" id="rings-enable" checked={ringsEnabled}
                                onChange={e => toggleRings(e.target.checked)}
                                label={<span style={{ fontSize: '0.75rem', fontWeight: 600 }}>Rings</span>} />
                            {ringsEnabled && (
                                <div className="mt-1" style={{ paddingLeft: '0.5rem', borderLeft: '2px solid #dee2e6' }}>
                                    {ringGatedParams.map((p, i) => renderParamRow(p, i % 2 === 0 ? '#eee' : 'transparent'))}
                                </div>
                            )}
                        </div>
                    )}
                    {hasCutsParam && (
                        <div className="mb-1 px-1 py-1" style={{ background: '#f8f9fa', borderRadius: '3px', border: '1px solid #eee' }}>
                            <Form.Check type="switch" id="cuts-enable" checked={cutsEnabled}
                                onChange={e => toggleCuts(e.target.checked)}
                                label={<span style={{ fontSize: '0.75rem', fontWeight: 600 }}>Cuts</span>} />
                            {cutsEnabled && (
                                <div className="mt-1" style={{ paddingLeft: '0.5rem', borderLeft: '2px solid #dee2e6' }}>
                                    {cutGatedParams.map((p, i) => renderParamRow(p, i % 2 === 0 ? '#eee' : 'transparent'))}
                                </div>
                            )}
                        </div>
                    )}
                    {renderableParams.map((p, i) => renderParamRow(p, i % 2 === 0 ? '#f4f4f4' : 'transparent'))}

                    {/* Center-offset widgets — anchor / vanishing_point / concentric_offset, each
                        its own x,y pair (replaces the old single-pair + center_mode-dropdown
                        design, and subsumes the old dedicated "anchor" widget — anchor_x/anchor_y
                        is just this triple system's own 'anchor' entry now). Rendered near the
                        bottom (below every other generation param and the wiggle block, above
                        Transform/naming) -- you flagged them showing up topmost as a bug. */}
                    {/* ROADMAP: concentric_offset only means anything when rings are actually
                        configured (it funnels INNER RINGS toward this point -- with no rings
                        there's nothing for it to funnel) -- hide the whole row, grouped under the
                        Rings toggle instead of always shown, same as rings/ring_wiggle themselves. */}
                    {presentOffsetTriples.filter(t => t.key !== 'concentric_offset' || ringsEnabled).map((triple, ti) => {
                        const rowBg = ti % 2 === 0 ? '#f4f4f4' : 'transparent';
                        const xKey = `${triple.key}_x`, yKey = `${triple.key}_y`;
                        const ox = (args[xKey] as number) ?? 0;
                        const oy = (args[yKey] as number) ?? 0;
                        const isDefault = ox === 0 && oy === 0;
                        const handleOffsetChange = (x: number, y: number) => updateOffsetFactor(triple.key, x, y);
                        const smallBtn = {
                            fontSize: '0.7rem', padding: '1px 7px', border: '1px solid #dee2e6' as string,
                            borderRadius: '3px', cursor: 'pointer' as const, background: 'white',
                            lineHeight: '1.4', whiteSpace: 'nowrap' as const,
                        };
                        const picking = offsetPickPending === triple.key;
                        return (
                            <Form.Group key={triple.key} className="mb-0 px-1 py-1 d-flex align-items-start gap-2" style={{ background: rowBg, borderRadius: '3px' }}>
                                <div style={{ minWidth: '7rem', maxWidth: '7rem', paddingTop: '3px' }}>
                                    <TooltipLabel text={triple.label.toLowerCase()} description={triple.hint} />
                                    <Badge bg="secondary" style={{ fontSize: '0.6rem', marginTop: '3px', display: 'inline-block' }}>x, y</Badge>
                                </div>
                                <div className="flex-grow-1">
                                    <div className="d-flex gap-1 align-items-center flex-wrap">
                                        <Form.Control size="sm" type="number" step="any"
                                            value={ox}
                                            onChange={e => handleOffsetChange(parseFloat(e.target.value) || 0, oy)}
                                            style={{ fontFamily: 'monospace', fontSize: '0.75rem', width: '5.5rem', flex: '0 0 5.5rem' }}
                                            placeholder="x"
                                        />
                                        <Form.Control size="sm" type="number" step="any"
                                            value={oy}
                                            onChange={e => handleOffsetChange(ox, parseFloat(e.target.value) || 0)}
                                            style={{ fontFamily: 'monospace', fontSize: '0.75rem', width: '5.5rem', flex: '0 0 5.5rem' }}
                                            placeholder="y"
                                        />
                                        {!isDefault && (
                                            <button onClick={() => handleOffsetChange(0, 0)} style={{ ...smallBtn, color: '#888' }} title="Reset">
                                                ↺
                                            </button>
                                        )}
                                        {onStartAnchorPick && (
                                            <button
                                                onClick={() => {
                                                    // Clicking again while THIS triple's pick is already pending
                                                    // cancels it instead of silently re-arming an equivalent listener.
                                                    if (picking) {
                                                        onCancelAnchorPick?.();
                                                        setOffsetPickPending(null);
                                                        return;
                                                    }
                                                    setOffsetPickPending(triple.key);
                                                    onStartAnchorPick((clickX, clickY) => {
                                                        setOffsetPickPending(null);
                                                        // vanishing_point/concentric_offset are stored relative to the
                                                        // shape's own anchor (backend: vp_absolute = vp*radius +
                                                        // anchor_x*radius, and likewise for concentric_offset) — but a
                                                        // clicked canvas point is absolute. Subtract the anchor's own
                                                        // absolute position before normalizing, so picking still lands
                                                        // exactly on the clicked point when anchor != (0,0). The anchor
                                                        // triple itself needs no adjustment — it defines that origin.
                                                        // BUG FIX: also subtract this shape's own positionOffset first --
                                                        // the click lands in real (translated) canvas space, but
                                                        // anchorAbsX/Y are in raw generation space (see the sibling fix
                                                        // in the pivot-origin Pick button above / withMarkerPositionOffset).
                                                        const x = clickX - (positionOffset?.x ?? 0), y = clickY - (positionOffset?.y ?? 0);
                                                        const anchorAbsX = (typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0) * rOuter;
                                                        const anchorAbsY = (typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0) * rOuter;
                                                        const [relX, relY] = triple.key === 'anchor'
                                                            ? [x, y]
                                                            : [x - anchorAbsX, y - anchorAbsY];
                                                        handleOffsetChange(relX / rOuter, relY / rOuter);
                                                    });
                                                }}
                                                style={{
                                                    ...smallBtn,
                                                    background: picking ? '#dbeafe' : 'white',
                                                    borderColor: picking ? '#3b82f6' : '#dee2e6',
                                                    color: picking ? '#1d4ed8' : '#555',
                                                }}
                                                title={picking ? 'Click on the canvas, or click again to cancel' : 'Click on the canvas to set this offset'}>
                                                {picking ? '⊕ picking…' : '⊕ Pick'}
                                            </button>
                                        )}
                                    </div>
                                </div>
                            </Form.Group>
                        );
                    })}

                    {/* `meld` -- pulled out of the generic param list (it's a real per-shape param
                        on circle_sectors/circle_rays/circle_segments, but conceptually belongs next
                        to the Color section below since it determines whether touching/overlapping
                        structural parts fuse into compound group keys, see GroupColorRuleSection's
                        own compound-key handling). Always-visible single toggle, not collapsed --
                        matches every other plain bool param's normal row, just fixed in position. */}
                    {meldParam && renderParamRow(meldParam, 'transparent')}

                    {/* Color section (Phase 5 follow-up: pre-insert color configuration) -- only
                        shown once the current preview actually came back with a non-empty
                        `grouping` (mirrors hasTransformSection's "only show when applicable"
                        pattern): a shape whose generator doesn't support structural grouping at all,
                        or one whose grouping resolved to zero keys, has nothing for a color rule to
                        apply to. Collapsed by default, same chevron/label pattern as Transform. */}
                    {hasColorSection && (
                        <div className="border-top mt-1 pt-1">
                            <div className="d-flex align-items-center gap-1 px-1" style={{ cursor: 'pointer' }}
                                onClick={() => setColorExpanded(x => !x)}>
                                <span style={{
                                    fontSize: '0.65rem', color: '#888', display: 'inline-block',
                                    transform: colorExpanded ? 'rotate(90deg)' : 'none',
                                    transition: 'transform 0.15s',
                                }}>▶</span>
                                <span style={{ fontSize: '0.72rem', color: '#666', fontWeight: 600 }}>Color</span>
                            </div>
                            {colorExpanded && (
                                <div className="mt-1">
                                    <GroupColorRuleSection
                                        grouping={effectiveGrouping}
                                        rule={pendingGroupColorRule}
                                        onApply={setPendingGroupColorRule}
                                        randomizersData={randomizersData}
                                        imageLayers={imageLayers}
                                        shapeLayers={shapeLayers}
                                    />
                                </div>
                            )}
                        </div>
                    )}

                    {/* Transform section — rotation, scale_x/scale_y, skew_x/skew_y, buffer, each
                        with its own pivot-origin selector. Collapsed by default: these are the
                        apply_geom_transforms-injected post-hoc affine params, a distinct group
                        from a shape's own generation params, not needed for every edit. */}
                    {hasTransformSection && (
                        <div className="border-top mt-1 pt-1">
                            <div className="d-flex align-items-center gap-1 px-1" style={{ cursor: 'pointer' }}
                                onClick={() => setTransformExpanded(x => !x)}>
                                <span style={{
                                    fontSize: '0.65rem', color: '#888', display: 'inline-block',
                                    transform: transformExpanded ? 'rotate(90deg)' : 'none',
                                    transition: 'transform 0.15s',
                                }}>▶</span>
                                <span style={{ fontSize: '0.72rem', color: '#666', fontWeight: 600 }}>Transform</span>
                            </div>
                            {transformExpanded && (
                                <div className="mt-1">
                                    {visibleParams.some(p => p.name === 'rotation') && (() => {
                                        const p = visibleParams.find(p => p.name === 'rotation')!;
                                        const mode = modes['rotation'] ?? 'static';
                                        return (
                                            <Form.Group className="mb-0 px-1 py-1 d-flex align-items-start gap-2" style={{ background: '#f4f4f4', borderRadius: '3px' }}>
                                                <div style={{ minWidth: '7rem', maxWidth: '7rem', paddingTop: '3px' }}>
                                                    <span className="text-truncate d-block" style={{ fontSize: '0.75rem' }}>rotation</span>
                                                </div>
                                                <div className="flex-grow-1 d-flex align-items-center gap-1" style={invalidParams.has('rotation') ? { outline: '1.5px solid #dc3545', borderRadius: '4px' } : {}}>
                                                    <div className="flex-grow-1">
                                                        {renderInput('rotation', p, args['rotation'], v => handleArgChange('rotation', v), mode, m => handleModeChange('rotation', m), randomizersData, wiggleDefaults, shapeLabel(selectedShape), imageLayers, shapeLayers)}
                                                    </div>
                                                    {hasRotationOrigin && renderOriginSelect('rotation_origin')}
                                                </div>
                                            </Form.Group>
                                        );
                                    })()}
                                    {presentAxisPairs.map((pair, pi) => {
                                        const xKey = `${pair.key}_x`, yKey = `${pair.key}_y`;
                                        const originKey = `${pair.key}_origin`;
                                        const hasOrigin = visibleParams.some(p => p.name === originKey);
                                        const xInfo = visibleParams.find(p => p.name === xKey)!;
                                        const yInfo = visibleParams.find(p => p.name === yKey)!;
                                        const rowBg = pi % 2 === 0 ? 'transparent' : '#f4f4f4';
                                        return (
                                            <Form.Group key={pair.key} className="mb-0 px-1 py-1 d-flex align-items-start gap-2" style={{ background: rowBg, borderRadius: '3px' }}>
                                                <div style={{ minWidth: '7rem', maxWidth: '7rem', paddingTop: '3px' }}>
                                                    <span className="text-truncate d-block" style={{ fontSize: '0.75rem' }}>{pair.label}</span>
                                                </div>
                                                <div className="flex-grow-1 d-flex align-items-center gap-2">
                                                    <div className="flex-grow-1" style={invalidParams.has(xKey) ? { outline: '1.5px solid #dc3545', borderRadius: '4px' } : {}}>
                                                        {renderInput(xKey, xInfo, args[xKey], v => handleArgChange(xKey, v), modes[xKey] ?? 'static', m => handleModeChange(xKey, m), randomizersData, wiggleDefaults, shapeLabel(selectedShape), imageLayers, shapeLayers)}
                                                    </div>
                                                    <div className="flex-grow-1" style={invalidParams.has(yKey) ? { outline: '1.5px solid #dc3545', borderRadius: '4px' } : {}}>
                                                        {renderInput(yKey, yInfo, args[yKey], v => handleArgChange(yKey, v), modes[yKey] ?? 'static', m => handleModeChange(yKey, m), randomizersData, wiggleDefaults, shapeLabel(selectedShape), imageLayers, shapeLayers)}
                                                    </div>
                                                    {hasOrigin && renderOriginSelect(originKey)}
                                                </div>
                                            </Form.Group>
                                        );
                                    })}
                                    {visibleParams.some(p => p.name === 'buffer') && (() => {
                                        const p = visibleParams.find(p => p.name === 'buffer')!;
                                        const mode = modes['buffer'] ?? 'static';
                                        return (
                                            <Form.Group className="mb-0 px-1 py-1 d-flex align-items-start gap-2" style={{ background: presentAxisPairs.length % 2 === 0 ? 'transparent' : '#f4f4f4', borderRadius: '3px' }}>
                                                <div style={{ minWidth: '7rem', maxWidth: '7rem', paddingTop: '3px' }}>
                                                    <span className="text-truncate d-block" style={{ fontSize: '0.75rem' }}>buffer</span>
                                                </div>
                                                <div className="flex-grow-1" style={invalidParams.has('buffer') ? { outline: '1.5px solid #dc3545', borderRadius: '4px' } : {}}>
                                                    {renderInput('buffer', p, args['buffer'], v => handleArgChange('buffer', v), mode, m => handleModeChange('buffer', m), randomizersData, wiggleDefaults, shapeLabel(selectedShape), imageLayers, shapeLayers)}
                                                </div>
                                            </Form.Group>
                                        );
                                    })()}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* Action buttons */}
            {!collapsed && (
                <>
                    {mode === 'insert' && (
                        <Form.Control
                            size="sm"
                            className="mt-2"
                            value={instanceName}
                            placeholder="Shape name…"
                            onChange={e => setInstanceName(e.target.value)}
                            style={{ fontSize: '0.78rem' }}
                        />
                    )}
                    <div className="d-flex gap-1 mt-1">
                        <Button variant="outline-secondary" size="sm" className="flex-shrink-0"
                            disabled={!selectedShape} onClick={handleSavePreset}
                            title="Save current configuration as preset">
                            <MdBookmarkAdd />
                        </Button>
                        {/* 'update' mode no longer needs an explicit Update click — any args change
                            (including a canvas handle drag) auto-commits onto the shape as soon as
                            its debounced preview resolves (see autoCommitIfUpdate in fetchPreview
                            above); Ctrl+Z undoes an unwanted result instead of a manual confirm step.
                            Only 'insert' mode still needs an explicit action to place a new shape. */}
                        {mode === 'insert' && (
                            <Button variant="primary" size="sm" className="flex-grow-1"
                                disabled={!selectedShape || currentPolygons.length === 0 || !isFormValid}
                                onClick={() => {
                                    const label = instanceName || selectedShape;
                                    onInsert(currentPolygons, label, false, selectedShape, args, keepPartsSeparate, currentGrouping, flattenPendingRule(currentGrouping), pendingResolvedColors);
                                    // Refresh the suggestion right away so a second Insert in a row (same
                                    // shape/args, nothing else changed) gets "...N 2", not a stale "...N 1"
                                    // that would otherwise collide and get double-numbered on the next click.
                                    setInstanceName(nextShapeLabel(instanceLabelBase(selectedShape, args), [...existingLabels, label]));
                                }}>
                                Insert
                            </Button>
                        )}
                        {mode === 'insert' && (
                            <Button variant="outline-secondary" size="sm" className="flex-shrink-0"
                                onClick={() => setKeepPartsSeparate(v => !v)}
                                title={keepPartsSeparate
                                    ? 'Multi-part results insert as separate, individually-selectable sub-shapes (unlocked). Click to lock (single combined path).'
                                    : 'Multi-part results insert as one combined path (locked, default). Click to unlock (separate, individually-selectable sub-shapes).'}>
                                {keepPartsSeparate ? <MdLockOpen /> : <MdLock />}
                            </Button>
                        )}
                        {/* 'Update Dumb' removed — redundant with ShapePropsPanel's "Convert to
                            Dumb"/"Copy as Dumb" buttons, which already cover discarding smart
                            connections for an already-placed shape. 'Insert Dumb' is kept since
                            insert mode has no equivalent placed-shape panel yet to offer that. */}
                        {mode === 'insert' && (
                            <Button variant="outline-primary" size="sm" className="flex-grow-1"
                                disabled={!selectedShape || currentPolygons.length === 0 || !isFormValid}
                                title="Insert as plain polygon, discarding smart connections"
                                onClick={() => {
                                    const label = instanceName || selectedShape;
                                    onInsert(currentPolygons, toDumbLabel(label), true, undefined, undefined, keepPartsSeparate);
                                    setInstanceName(nextShapeLabel(instanceLabelBase(selectedShape, args), [...existingLabels, label]));
                                }}>
                                Insert Dumb
                            </Button>
                        )}
                    </div>
                </>
            )}
        </div>
        </ReactiveLayersContext.Provider>
    );
}
