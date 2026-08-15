import React, { createContext, useContext } from 'react';
import { Form, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { MdInfoOutline } from 'react-icons/md';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ReactiveValue = {
    __reactive__: true;
    rel: string;
    easing_kwargs?: Record<string, unknown>;
    [key: string]: unknown;
};

export function isReactiveValue(v: unknown): v is ReactiveValue {
    return !!v && typeof v === 'object' && !Array.isArray(v) &&
        (v as Record<string, unknown>).__reactive__ === true;
}

// ---------------------------------------------------------------------------
// Easing config
// ---------------------------------------------------------------------------

export const EASING_FUNCTIONS = [
    'linear', 'ease_in_quad', 'ease_out_quad', 'ease_in_out_sine',
    'exponential', 'step', 'power', 'bias', 'elastic', 'bell',
];

export const EASING_LABELS: Record<string, string> = {
    linear: 'Linear',
    ease_in_quad: 'Ease In (Quad)',
    ease_out_quad: 'Ease Out (Quad)',
    ease_in_out_sine: 'Ease In/Out (Sine)',
    exponential: 'Exponential',
    step: 'Step',
    power: 'Power',
    bias: 'Bias',
    elastic: 'Elastic',
    bell: 'Bell',
};

// Per-function description, shown as each <option>'s title and as a tooltip on the currently
// selected one -- separate from the general "how this pipeline works" tooltip above the select,
// which explains the 3-step pipeline as a whole, not what each individual curve shape does.
export const EASING_DESCRIPTIONS: Record<string, string> = {
    linear: 'Straight line — output scales directly with progress, no curve.',
    ease_in_quad: 'Starts slow, accelerates (parabola) — output stays low for most of the range then rises sharply near the end.',
    ease_out_quad: 'Starts fast, decelerates — output rises sharply at first then flattens out near the end.',
    ease_in_out_sine: 'Smooth start and smooth end (S-curve) — eases in, moves fastest through the middle, eases out.',
    exponential: 'Extreme rise near the end — near-zero for most of the range, then shoots up (good for zoom/growth effects).',
    step: 'Turns the smooth 0-1 input into fixed discrete steps (a staircase) — set how many steps.',
    power: 'Adjustable curvature via an exponent — exponent < 1 is a quick start, > 1 a slow start, = 1 is linear.',
    bias: "Shifts the curve's center of gravity (skewness) — low bias rises very early, high bias rises very late.",
    elastic: 'Rubber-band overshoot effect near the end — set how strong the overshoot/settle is via intensity.',
    bell: 'Bell curve (Gaussian) — highest in the middle (50% progress), lowest at both ends. Set the width via spread.',
};

type EasingExtraParam = { name: string; type: 'int' | 'float'; default: number };

export const EASING_EXTRA_PARAMS: Record<string, EasingExtraParam[]> = {
    step:    [{ name: 'steps',     type: 'int',   default: 5   }],
    power:   [{ name: 'exponent',  type: 'float', default: 2.0 }],
    bias:    [{ name: 'bias',      type: 'float', default: 0.5 }],
    elastic: [{ name: 'intensity', type: 'float', default: 0.3 }],
    bell:    [{ name: 'spread',    type: 'float', default: 0.2 }],
};

// ---------------------------------------------------------------------------
// Operation types
// ---------------------------------------------------------------------------


export const REACTIVE_REL_LABELS: Record<string, string> = {
    pixel: 'Pixel Image',
    index: 'Lattice Index',
    coords: 'Coordinates',
    shape: 'Shape Layer',
    self: 'Shape Itself'
};

export const SUBTYPE_LABELS = {
    pixel: {
        unit: 'Unit Values',
        rgb: 'RGB Values',
    },
    index: {
        row_col_index: 'Row & Column Index', 
        row_index: 'Row Index',
        col_index: 'Column Index',
        cell_index: 'Cell Index',
    },
    coords: {
        xy: 'X-Y Coordinates',
        x:  'X Coordinates',
        y:  'Y Coordinates',
    },
    shape: {
        intersection: 'Intersection',
        difference: 'Difference'
    },
    self: {
        default: 'Default' // Vermeide leere Objekte, falls möglich
    }
} as const;

// Hilfstyp, um die Subtypen einer bestimmten Kategorie zu bekommen
export type SubtypeCategory = keyof typeof SUBTYPE_LABELS;


export type ReactiveOp = keyof typeof REACTIVE_REL_LABELS;

export type LayerOption = { id: string; name: string };

export const ReactiveLayersContext = createContext<{ imageLayers: LayerOption[]; shapeLayers: LayerOption[] }>({
    imageLayers: [],
    shapeLayers: [],
});

export function defaultReactiveValue(op: ReactiveOp): ReactiveValue {
    const base = {
        __reactive__: true as const,
        rel: op,
        progress: 1.0,
        start_val: 0.0,
        factor: 1.0,
        geo_ref: 'cell',
        layer_id: null as string | null,
        color: null as [number, number, number] | null,
        anchor: [0,0],
        default: 0.5,
        res_order: 1.0,
        easing_fun: 'linear',
        easing_kwargs: {lowerbound: 0, upperbound: 1}
    };
    switch (op) {
        case 'pixel':
            return { ...base, subtype: 'unit', };
        case 'index':
            return { ...base, subtype: 'row_index', };
        case 'coords':
            return { ...base, subtype: 'xy', };
        case 'shape':
        case 'self':
            return { ...base, subtype: 'intersection', };
        default:
            return { ...base, subtype: 'unit', };
    }
}

// ---------------------------------------------------------------------------
// Shared styles
// ---------------------------------------------------------------------------

const labelStyle: React.CSSProperties = {
    fontSize: '0.72rem', color: '#555', minWidth: '5.5rem', flexShrink: 0,
};


// ---------------------------------------------------------------------------
// StartValue+FactorForm
// ---------------------------------------------------------------------------

function StartValueFactorForm({ value, onChange }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void }) {
    return (
        <>
            <div className="d-flex gap-3 mb-2">
                <div className="d-flex align-items-center gap-1">
                    <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0 }}>Start value</span>
                    <Form.Control size="sm" type="number" step="1.0"
                        value={(value.start_val as number)}
                        onChange={e => onChange({ ...value, start_val: parseFloat(e.target.value) || 0.0 })}
                        style={{ fontSize: '0.73rem', width: '5rem' }} />
                </div>
                <div className="d-flex align-items-center gap-1">
                    <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0 }}>Factor</span>
                    <Form.Control size="sm" type="number" step="0.2"
                        value={(value.factor as number)}
                        onChange={e => onChange({ ...value, factor: parseFloat(e.target.value) || 1.0 })}
                        style={{ fontSize: '0.73rem', width: '5rem' }} />
                </div>
            </div>
        </>
    );
}



// ---------------------------------------------------------------------------
// EasingSection — shared by Pixel Image / Lattice Position / Cell Coordinates
// ---------------------------------------------------------------------------

// All param names that belong to easing_fun (to strip on op change)
const ALL_EASING_EXTRA_KEYS = new Set(
    Object.values(EASING_EXTRA_PARAMS).flatMap(ps => ps.map(p => p.name))
);

const EASING_TOOLTIP = (
    <Tooltip style={{ maxWidth: '22rem' }}>
        <div className="text-start" style={{ fontSize: '0.72rem', lineHeight: 1.4 }}>
            <div className="mb-1"><strong>How this pipeline works</strong></div>
            <div className="mb-1">
                1. A raw geometric position (row/col/x/y/cell index, pixel value, or area fraction —
                depends on the reactive type above) is normalized to a 0–1 <em>progress</em> value,
                already adjusted by the anchor field(s) if any are shown.
            </div>
            <div className="mb-1">
                2. The easing function reshapes that 0–1 progress into a curve (linear, quadratic,
                sine, step, ...) and scales the curved result into the <em>lb</em>/<em>ub</em>
                (lowerbound/upperbound) range you set here — e.g. "ease in quad" with lb=0, ub=1
                stays near 0 for most of the range then shoots up near the end.
            </div>
            <div>
                3. The final value is <code>Start value + Factor × (eased result)</code> — Start
                value shifts the whole output, Factor scales it, so you can reuse the same 0–1 shaped
                curve at any offset/magnitude the target parameter needs.
            </div>
        </div>
    </Tooltip>
);

function EasingSection({ value, onChange }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void }) {
    const easing_fun = (value.easing_fun as string) ?? 'linear';
    const extra = EASING_EXTRA_PARAMS[easing_fun] ?? [];

    const setEasing = (newEasing: string) => {
        // The backend calls easing_fun(zonal_stat, **easing_kwargs) — every extra param (steps,
        // exponent, bias, intensity, spread) must live INSIDE easing_kwargs, or (a) it's silently
        // ignored (the Python function just uses its own default) and (b) a stale extra key left
        // over from a previously-selected easing type raises "unexpected keyword argument" the
        // moment a different easing_fun is evaluated, since none of the other transformers accept
        // it. So on switching easing type: strip every extra key from easing_kwargs, then seed in
        // only the new easing type's own defaults.
        const oldKwargs = (value.easing_kwargs as Record<string, unknown>) ?? {};
        const cleanedKwargs: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(oldKwargs)) {
            if (ALL_EASING_EXTRA_KEYS.has(k)) continue;
            cleanedKwargs[k] = v;
        }
        const newDefaults = Object.fromEntries(
            (EASING_EXTRA_PARAMS[newEasing] ?? []).map(p => [p.name, p.default])
        );
        onChange({ ...value, easing_fun: newEasing, easing_kwargs: { ...cleanedKwargs, ...newDefaults } });
    };

    return (
        <>
        <div>
            <div className="d-flex align-items-center gap-2 mb-2">
                <span style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                    Easing function
                    <OverlayTrigger placement="right" overlay={EASING_TOOLTIP}>
                        <span style={{ display: 'inline-flex', cursor: 'help' }}>
                            <MdInfoOutline size={12} color="#888" />
                        </span>
                    </OverlayTrigger>
                </span>
                <OverlayTrigger placement="right" overlay={
                    <Tooltip style={{ maxWidth: '18rem' }}>{EASING_DESCRIPTIONS[easing_fun]}</Tooltip>
                }>
                    <Form.Select size="sm" value={easing_fun}
                        onChange={e => setEasing(e.target.value)}
                        style={{ fontSize: '0.73rem' }}>
                        {EASING_FUNCTIONS.map(f => (
                            <option key={f} value={f} title={EASING_DESCRIPTIONS[f]}>{EASING_LABELS[f] ?? f}</option>
                        ))}
                    </Form.Select>
                </OverlayTrigger>
            </div>
            <div className="d-flex gap-3 mb-2">
                <div className="d-flex align-items-center gap-1">
                    <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0 }}>lb</span>
                    <Form.Control size="sm" type="number" step="any"
                        value={(value.easing_kwargs?.lowerbound as number) ?? 0}
                        onChange={e => onChange({ ...value, easing_kwargs: {...value.easing_kwargs, lowerbound: parseFloat(e.target.value) || 0 }})}
                        style={{ fontSize: '0.73rem', width: '5rem' }} />
                </div>
                <div className="d-flex align-items-center gap-1">
                    <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0 }}>ub</span>
                    <Form.Control size="sm" type="number" step="any"
                        value={(value.easing_kwargs?.upperbound as number) ?? 1}
                        onChange={e => onChange({ ...value, easing_kwargs: {...value.easing_kwargs, upperbound: parseFloat(e.target.value) || 1 }})}
                        style={{ fontSize: '0.73rem', width: '5rem' }} />
                </div>
            </div>
            {extra.map(p => (
                <div key={p.name} className="d-flex align-items-center gap-2 mb-2">
                    <span style={labelStyle}>{p.name}</span>
                    <Form.Control size="sm" type="number"
                        step={p.type === 'int' ? 1 : 'any'}
                        value={(value.easing_kwargs?.[p.name] as number) ?? p.default}
                        onChange={e => onChange({
                            ...value,
                            easing_kwargs: {...value.easing_kwargs,
                            [p.name]: p.type === 'int'
                                ? (parseInt(e.target.value) || p.default)
                                : (parseFloat(e.target.value) || p.default),}
                        })}
                        style={{ fontSize: '0.73rem', width: '5rem' }} />
                </div>
            ))}
        </div>
        {/* Start value / Factor last — matches the actual pipeline order (output = start_val +
            factor * eased_result), so they visually sit downstream of the lb/ub + easing choice
            they depend on, instead of appearing to be an independent, earlier step. */}
        <div className="border-top pt-2 mt-1">
            <StartValueFactorForm value={value} onChange={onChange} />
        </div>
        </>
    );
}

// ---------------------------------------------------------------------------
// GeoRefForm
// ---------------------------------------------------------------------------

function GeoRefForm({ value, onChange }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void }) {
    return (
        <>
            <div className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>Geo Ref</span>
                <Form.Select size="sm" value={(value.geo_ref as string) ?? 'cell'}
                    onChange={e => onChange({ ...value, geo_ref: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    <option value="cell">Cell</option>
                    <option value="self">Shape Itself</option>
                </Form.Select>
            </div>
        </>
    );
}

// ---------------------------------------------------------------------------
// ImageLayerInput — layer dropdown + optional color picker for pixel reactive
// ---------------------------------------------------------------------------

function hexToRgb(hex: string): [number, number, number] {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return [r, g, b];
}

function rgbToHex(rgb: [number, number, number]): string {
    return '#' + rgb.map(c => Math.round(c).toString(16).padStart(2, '0')).join('');
}

// ITU BT.601 luminance — mirrors the same formula in shape_operations.py _resolve_pixel_input
function rgbToGray([r, g, b]: [number, number, number]): number {
    return Math.round(0.299 * r + 0.587 * g + 0.114 * b);
}

function ImageLayerInput({ value, onChange, imageLayers }: {
    value: ReactiveValue;
    onChange: (v: ReactiveValue) => void;
    imageLayers: LayerOption[];
}) {
    const currentLayerId = (value.layer_id as string | null) ?? imageLayers[0]?.id ?? null;
    const storedColor = (value.color as [number, number, number] | null) ?? [128, 128, 128];
    const isUnit = (value.subtype as string) === 'unit';
    // Display as grayscale in unit mode; the stored RGB is preserved for round-tripping back to RGB
    const displayColor: [number, number, number] = isUnit
        ? (g => [g, g, g] as [number, number, number])(rgbToGray(storedColor))
        : storedColor;
    const hexColor = rgbToHex(displayColor);

    return (
        <>
            <div className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>Input Layer</span>
                {imageLayers.length > 0 ? (
                    <Form.Select size="sm" value={currentLayerId ?? ''}
                        onChange={e => onChange({ ...value, layer_id: e.target.value })}
                        style={{ fontSize: '0.73rem' }}>
                        {imageLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </Form.Select>
                ) : (
                    <span style={{ fontSize: '0.72rem', color: '#999', fontStyle: 'italic' }}>No image layers</span>
                )}
            </div>
            <div className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>Color</span>
                <Form.Control type="color" size="sm" value={hexColor}
                    onChange={e => onChange({ ...value, color: hexToRgb(e.target.value) })}
                    style={{ width: '3rem', padding: '1px 2px', height: '1.6rem' }} />
            </div>
        </>
    );
}

// ---------------------------------------------------------------------------
// ShapeLayerInput — layer dropdown for shape reactive
// ---------------------------------------------------------------------------

function ShapeLayerInput({ value, onChange, shapeLayers }: {
    value: ReactiveValue;
    onChange: (v: ReactiveValue) => void;
    shapeLayers: LayerOption[];
}) {
    const currentLayerId = (value.layer_id as string | null) ?? null;
    const bestLayerId = currentLayerId ?? shapeLayers[0]?.id ?? null;

    return (
        <div className="d-flex align-items-center gap-2 mb-2">
            <span style={labelStyle}>Shape Layer</span>
            {shapeLayers.length > 0 ? (
                <Form.Select size="sm" value={bestLayerId ?? ''}
                    onChange={e => onChange({ ...value, layer_id: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    {shapeLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </Form.Select>
            ) : (
                <span style={{ fontSize: '0.72rem', color: '#999', fontStyle: 'italic' }}>No shape layers</span>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// ProgressForm
// ---------------------------------------------------------------------------

function ProgressForm({ value, onChange }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void }) {
    return (
        <>
            <div className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>Geo. progress</span>
                <Form.Control size="sm" type="number" step="0.05"
                    value={(value.progress as number)}
                    onChange={e => onChange({ ...value, progress: parseFloat(e.target.value) || 1.0 })}
                    style={{ fontSize: '0.73rem', width: '5rem' }} />
            </div>
        </>
    );
}


// ---------------------------------------------------------------------------
// PixelImageForm
// ---------------------------------------------------------------------------

function PixelImageForm({ value, onChange, imageLayers }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void; imageLayers: LayerOption[] }) {
    return (
        <>
            <div className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>subtype</span>
                <Form.Select size="sm" value={(value.subtype as string) ?? 'unit'}
                    onChange={e => onChange({ ...value, subtype: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    {Object.entries(SUBTYPE_LABELS.pixel).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </Form.Select>
            </div>
            <ImageLayerInput value={value} onChange={onChange} imageLayers={imageLayers} />
            <GeoRefForm value={value} onChange={onChange} />
            <ProgressForm value={value} onChange={onChange} />
            <EasingSection value={value} onChange={onChange} />
        </>
    );
}

// ---------------------------------------------------------------------------
// LatticePositionForm
// ---------------------------------------------------------------------------

function LatticePositionForm({ value, onChange }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void }) {
    const subtype = (value.subtype as string) ?? 'Row Index';
    const hasRow  = subtype === 'row_col_index' || subtype === 'row_index';
    const hasCol  = subtype === 'row_col_index' || subtype === 'col_index';
    const hasCell = subtype === 'cell_index';

    const anchorField = (label: string, i: number, is_int: boolean) => {
        // anchor is a top-level ReactiveInput field (backend: inputs.py's ReactiveInput.anchor),
        // not part of easing_kwargs — easing_kwargs gets spread as **kwargs straight into
        // whichever progress_easing.py transformer is active (linear_transformer, step_transformer,
        // ...), none of which accept an "anchor" kwarg, so nesting it there would raise "unexpected
        // keyword argument" the moment the reactive value's easing_fun actually runs.
        const currentAnchor = (value.anchor as [number, number]) || [0, 0];
        const currentValue = currentAnchor[i];

        return (
            <div key={i} className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>{label}</span>
                <Form.Control
                    size="sm"
                    type="number"
                    // "any" allows decimals for floats, "1" forces integers
                    step={is_int ? "1" : "any"}
                    value={currentValue ?? ''}
                    placeholder="0"
                    onChange={e => {
                        const val = e.target.value;
                        if (val === '') return;

                        // 2. Parse based on is_int flag
                        const parsedVal = is_int ? parseInt(val, 10) : parseFloat(val);
                        if (isNaN(parsedVal)) return;

                        // 3. Create new anchor array updating only the index 'i'
                        const newAnchor = [...currentAnchor] as [number, number];
                        newAnchor[i] = parsedVal;

                        onChange({ ...value, anchor: newAnchor });
                    }}
                    style={{ fontSize: '0.73rem', width: '5rem' }}
                />
            </div>
        );
    };


    return (
        <>
            <div className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>subtype</span>
                <Form.Select size="sm" value={subtype}
                    onChange={e => onChange({ ...value, subtype: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    {Object.entries(SUBTYPE_LABELS.index).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </Form.Select>
            </div>
            {hasRow  && anchorField('anchor row',  0, true)}
            {hasCol  && anchorField('anchor col',  1, true)}
            {hasCell && anchorField('anchor cell', 0, true)}
            <EasingSection value={value} onChange={onChange} />
        </>
    );
}

// ---------------------------------------------------------------------------
// CellCoordinatesForm
// ---------------------------------------------------------------------------

function CellCoordinatesForm({ value, onChange }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void }) {
    const subtype = (value.subtype as string) ?? 'x-y Coordinates';
    const hasX = subtype === 'xy' || subtype === 'x';
    const hasY = subtype === 'xy' || subtype === 'y';
    const anchorField = (label: string, i: number, is_int: boolean) => {
        // anchor is a top-level ReactiveInput field (backend: inputs.py's ReactiveInput.anchor),
        // not part of easing_kwargs — easing_kwargs gets spread as **kwargs straight into
        // whichever progress_easing.py transformer is active (linear_transformer, step_transformer,
        // ...), none of which accept an "anchor" kwarg, so nesting it there would raise "unexpected
        // keyword argument" the moment the reactive value's easing_fun actually runs.
        const currentAnchor = (value.anchor as [number, number]) || [0, 0];
        const currentValue = currentAnchor[i];

        return (
            <div key={i} className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>{label}</span>
                <Form.Control
                    size="sm"
                    type="number"
                    // "any" allows decimals for floats, "1" forces integers
                    step={is_int ? "1" : "any"}
                    value={currentValue ?? ''}
                    placeholder="0"
                    onChange={e => {
                        const val = e.target.value;
                        if (val === '') return;

                        // 2. Parse based on is_int flag
                        const parsedVal = is_int ? parseInt(val, 10) : parseFloat(val);
                        if (isNaN(parsedVal)) return;

                        // 3. Create new anchor array updating only the index 'i'
                        const newAnchor = [...currentAnchor] as [number, number];
                        newAnchor[i] = parsedVal;

                        onChange({ ...value, anchor: newAnchor });
                    }}
                    style={{ fontSize: '0.73rem', width: '5rem' }}
                />
            </div>
        );
    };

    return (
        <>
            <GeoRefForm value={value} onChange={onChange} />
            <div className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>subtype</span>
                <Form.Select size="sm" value={subtype}
                    onChange={e => onChange({ ...value, subtype: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    {Object.entries(SUBTYPE_LABELS.coords).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </Form.Select>
            </div>
            {hasX  && anchorField('anchor x',  0, true)}
            {hasY  && anchorField('anchor y',  1, true)}
            <EasingSection value={value} onChange={onChange} />
        </>
    );
}

// ---------------------------------------------------------------------------
// ShapeLayerForm
// ---------------------------------------------------------------------------

function ShapeLayerForm({ value, onChange, shapeLayers }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void; shapeLayers: LayerOption[] }) {
    return (
        <>
            <div className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>subtype</span>
                <Form.Select size="sm" value={(value.subtype as string) ?? 'intersection'}
                    onChange={e => onChange({ ...value, subtype: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    <option value="intersection">intersection</option>
                    <option value="difference">difference</option>
                </Form.Select>
            </div>
            <ShapeLayerInput value={value} onChange={onChange} shapeLayers={shapeLayers} />
            <GeoRefForm value={value} onChange={onChange} />
            <div className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>Area measure</span>
                <Form.Select size="sm" value={(value.area_measure as string) ?? 'area_rel'}
                    onChange={e => onChange({ ...value, area_measure: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    <option value="area_abs">absolute area</option>
                    <option value="area_rel">relative area</option>
                </Form.Select>
            </div>
            <div className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>geo_ref</span>
                <Form.Select size="sm" value={(value.geo_ref as string) ?? 'cell'}
                    onChange={e => onChange({ ...value, geo_ref: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    <option value="cell">Cell</option>
                    <option value="self">Self</option>
                </Form.Select>
            </div>
            <EasingSection value={value} onChange={onChange} />
        </>
    );
}

// ---------------------------------------------------------------------------
// ReactivePicker — main exported component
// ---------------------------------------------------------------------------

export function ReactivePicker({ value, onChange, imageLayers = [], shapeLayers = [] }: {
    value: unknown;
    onChange: (v: ReactiveValue) => void;
    imageLayers?: LayerOption[];
    shapeLayers?: LayerOption[];
}) {
    const rv = isReactiveValue(value) ? value : null;
    const currentOp = ((rv?.rel) as ReactiveOp | undefined) ?? Object.keys(REACTIVE_REL_LABELS)[0];
    const current = rv ?? defaultReactiveValue(currentOp);

    return (
        <div>
            <div className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>relation</span>
                <Form.Select size="sm" value={currentOp}
                    onChange={e => onChange(defaultReactiveValue(e.target.value as ReactiveOp))}
                    style={{ fontSize: '0.73rem' }}>
                    {Object.entries(REACTIVE_REL_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </Form.Select>
            </div>
            {currentOp === 'pixel'  && <PixelImageForm      value={current} onChange={onChange} imageLayers={imageLayers} />}
            {currentOp === 'index'  && <LatticePositionForm value={current} onChange={onChange} />}
            {currentOp === 'coords' && <CellCoordinatesForm value={current} onChange={onChange} />}
            {currentOp === 'shape'  && <ShapeLayerForm      value={current} onChange={onChange} shapeLayers={shapeLayers} />}
            {currentOp === 'self'   && <ShapeLayerForm      value={current} onChange={onChange} shapeLayers={shapeLayers} />}
            <div className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>Default</span>
                <Form.Control size="sm" type="number" step="any" min={0} max={1}
                    value={(current.default as number) ?? 1.0}
                    onChange={e => onChange({ ...current, default: parseFloat(e.target.value) || 1.0 })}
                    style={{ fontSize: '0.73rem', width: '5rem' }} />
            </div>
            <div className="d-flex align-items-center gap-2 mb-2">
                <span style={labelStyle}>Resolution Order</span>
                <Form.Control size="sm" type="number" step="any" min={0} max={1}
                    value={(current.res_order as number) ?? 1.0}
                    onChange={e => onChange({ ...current, res_order: parseFloat(e.target.value) || 1.0 })}
                    style={{ fontSize: '0.73rem', width: '5rem' }} />
            </div>
        </div>
    );
}
