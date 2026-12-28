import { useContext, useEffect, type CSSProperties, type ReactNode } from 'react';
import { Tip } from '../../ui/Tooltip';
import { GlassInput, GlassSelect } from '../GlassForm/GlassInput';
import { GlassParamRow } from '../GlassForm/GlassParamRow';
import { MdInfoOutline } from 'react-icons/md';
import {
    type ReactiveValue, isReactiveValue,
    EASING_FUNCTIONS, EASING_LABELS, EASING_DESCRIPTIONS, EASING_EXTRA_PARAMS,
    REACTIVE_REL_LABELS, SUBTYPE_LABELS, PIXEL_SUBTYPE_INFO, type ReactiveOp, type LayerOption,
    defaultReactiveValue, ReactiveLayersContext,
} from '../../../reactiveHelpers';
import ColorPicker from '../InputFields/ColorPicker';
import { useHeightLayerRegistry } from '../../../stores/heightLayerRegistry';

// ---------------------------------------------------------------------------
// Shared styles
// ---------------------------------------------------------------------------

const labelStyle: CSSProperties = {
    // BUG FIX (direct ask: "ensure that the modal text color would never be simply grey but then
    // rather black with a lower opacity to help readability against darker backgrounds"): a flat
    // grey hex has a fixed luminance regardless of what's behind it -- readable on the usual white
    // panel background, but low-contrast (or outright invisible) if that background darkens (a
    // dark theme, a glass surface catching a dark reflection, etc). `rgba(0,0,0,X)` instead always
    // renders as pure black blended with whatever's underneath, so it stays legible relative to its
    // own background rather than fighting a fixed absolute grey.
    fontSize: '0.72rem', color: 'rgba(0,0,0,0.67)', minWidth: '5.5rem', flexShrink: 0,
};

/** Shared "one label + one control" row every form in this file renders through (direct ask:
 *  "reuse logic across similar type inputs" + "easily visible to which row an input belongs") --
 *  `GlassParamRow` supplies the zebra-striped background, this just adds the label span these
 *  compact inline forms all want instead of the SmartShapeForm's own stacked label+badge layout. */
function LabeledRow({ label, children }: { label: ReactNode; children: ReactNode }) {
    return (
        <GlassParamRow>
            <span className="glass-param-row-label" style={labelStyle}>{label}</span>
            <div className="glass-param-row-control d-flex align-items-center">{children}</div>
        </GlassParamRow>
    );
}


// ---------------------------------------------------------------------------
// StartValue+FactorForm
// ---------------------------------------------------------------------------

function StartValueFactorForm({ value, onChange }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void }) {
    return (
        <GlassParamRow>
            <div className="d-flex align-items-center gap-1">
                <span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.67)', flexShrink: 0 }}>Start value</span>
                <GlassInput size="sm" type="number" step="1.0"
                    value={(value.start_val as number)}
                    onChange={e => onChange({ ...value, start_val: parseFloat(e.target.value) || 0.0 })}
                    style={{ fontSize: '0.73rem', width: '5rem' }} />
            </div>
            <div className="d-flex align-items-center gap-1">
                <span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.67)', flexShrink: 0 }}>Factor</span>
                <GlassInput size="sm" type="number" step="0.2"
                    value={(value.factor as number)}
                    onChange={e => onChange({ ...value, factor: parseFloat(e.target.value) || 1.0 })}
                    style={{ fontSize: '0.73rem', width: '5rem' }} />
            </div>
        </GlassParamRow>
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
    <div style={{ maxWidth: '22rem' }}>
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
    </div>
);

export function EasingSection({ value, onChange }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void }) {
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
            <GlassParamRow>
                <span className="glass-param-row-label" style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                    Easing function
                    <Tip content={EASING_TOOLTIP} side="right">
                        <span style={{ display: 'inline-flex', cursor: 'help' }}>
                            <MdInfoOutline size={12} color="rgba(0,0,0,0.47)" />
                        </span>
                    </Tip>
                </span>
                <div className="glass-param-row-control">
                    <Tip side="right" content={<div style={{ maxWidth: '18rem' }}>{EASING_DESCRIPTIONS[easing_fun]}</div>}>
                        <GlassSelect size="sm" value={easing_fun}
                            onChange={e => setEasing(e.target.value)}
                            style={{ fontSize: '0.73rem' }}>
                            {EASING_FUNCTIONS.map(f => (
                                <option key={f} value={f} title={EASING_DESCRIPTIONS[f]}>{EASING_LABELS[f] ?? f}</option>
                            ))}
                        </GlassSelect>
                    </Tip>
                </div>
            </GlassParamRow>
            <GlassParamRow>
                <div className="d-flex align-items-center gap-1">
                    <span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.67)', flexShrink: 0 }}>lb</span>
                    <GlassInput size="sm" type="number" step="any"
                        value={(value.easing_kwargs?.lowerbound as number) ?? 0}
                        onChange={e => onChange({ ...value, easing_kwargs: {...value.easing_kwargs, lowerbound: parseFloat(e.target.value) || 0 }})}
                        style={{ fontSize: '0.73rem', width: '5rem' }} />
                </div>
                <div className="d-flex align-items-center gap-1">
                    <span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.67)', flexShrink: 0 }}>ub</span>
                    <GlassInput size="sm" type="number" step="any"
                        value={(value.easing_kwargs?.upperbound as number) ?? 1}
                        onChange={e => onChange({ ...value, easing_kwargs: {...value.easing_kwargs, upperbound: parseFloat(e.target.value) || 1 }})}
                        style={{ fontSize: '0.73rem', width: '5rem' }} />
                </div>
            </GlassParamRow>
            {extra.map(p => (
                <LabeledRow key={p.name} label={p.name}>
                    <GlassInput size="sm" type="number"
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
                </LabeledRow>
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
        <LabeledRow label="Geo Ref">
            <GlassSelect size="sm" value={(value.geo_ref as string) ?? 'cell'}
                onChange={e => onChange({ ...value, geo_ref: e.target.value })}
                style={{ fontSize: '0.73rem' }}>
                <option value="cell">Cell</option>
                <option value="self">Shape Itself</option>
            </GlassSelect>
        </LabeledRow>
    );
}

// ---------------------------------------------------------------------------
// ImageLayerInput — just the layer dropdown. The target Color + Distance Exponent fields moved
// into PixelImageForm itself (gated on PIXEL_SUBTYPE_INFO[subtype].usesColor) once "Brightness"
// stopped taking a color input at all -- rendering them here unconditionally no longer made sense.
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

function ImageLayerInput({ value, onChange, imageLayers }: {
    value: ReactiveValue;
    onChange: (v: ReactiveValue) => void;
    imageLayers: LayerOption[];
}) {
    const currentLayerId = (value.layer_id as string | null) ?? imageLayers[0]?.id ?? null;
    // The picker shows the first layer while the value has none: store what is shown. Left null, the backend gets no layer (the request carries none, the
    // input has no layer id) and EVERY cell reads the input's default -- the same number everywhere.
    useEffect(() => {
        if ((value.layer_id == null || value.layer_id === '') && imageLayers.length > 0) onChange({ ...value, layer_id: imageLayers[0].id });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the layer is missing / the list changes
    }, [value.layer_id, imageLayers.length]);

    return (
        <LabeledRow label="Input Layer">
            {imageLayers.length > 0 ? (
                <GlassSelect size="sm" value={currentLayerId ?? ''}
                    onChange={e => onChange({ ...value, layer_id: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    {imageLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </GlassSelect>
            ) : (
                <span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.4)', fontStyle: 'italic' }}>No image layers</span>
            )}
        </LabeledRow>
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
    // Store what is shown (see ImageLayerInput).
    useEffect(() => {
        if (value.layer_id == null && shapeLayers.length > 0) onChange({ ...value, layer_id: shapeLayers[0].id });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the layer is missing / the list changes
    }, [value.layer_id, shapeLayers.length]);

    return (
        <LabeledRow label="Shape Layer">
            {shapeLayers.length > 0 ? (
                <GlassSelect size="sm" value={bestLayerId ?? ''}
                    onChange={e => onChange({ ...value, layer_id: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    {shapeLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </GlassSelect>
            ) : (
                <span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.4)', fontStyle: 'italic' }}>No shape layers</span>
            )}
        </LabeledRow>
    );
}

// ---------------------------------------------------------------------------
// ProgressForm
// ---------------------------------------------------------------------------

function ProgressForm({ value, onChange }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void }) {
    return (
        <LabeledRow label="Geo. progress">
            <GlassInput size="sm" type="number" step="0.05"
                value={(value.progress as number)}
                onChange={e => onChange({ ...value, progress: parseFloat(e.target.value) || 1.0 })}
                style={{ fontSize: '0.73rem', width: '5rem' }} />
        </LabeledRow>
    );
}


// ---------------------------------------------------------------------------
// PixelImageForm
// ---------------------------------------------------------------------------

function PixelImageForm({ value, onChange, imageLayers }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void; imageLayers: LayerOption[] }) {
    const subtype = (value.subtype as string) ?? 'unit';
    const tooltipFor = (key: string) => {
        const i = PIXEL_SUBTYPE_INFO[key];
        return i ? `${i.description} Output range: ${i.range[0]}–${i.range[1]}.` : undefined;
    };
    return (
        <>
            {/* The picture the relation reads comes first, then HOW it is read (subtype). */}
            <ImageLayerInput value={value} onChange={onChange} imageLayers={imageLayers} />
            <GlassParamRow>
                <span className="glass-param-row-label" style={labelStyle}>subtype</span>
                {/* Same convention as EasingSection's own easing-function picker: `Tip` wrapping
                    the select shows the CURRENTLY selected subtype's description while the
                    dropdown is closed; each <option>'s own native `title` shows the matching
                    tooltip for whichever option the mouse is over WHILE the dropdown is open (a
                    native browser tooltip, not React-rendered -- a Radix tooltip can't reach
                    inside an open native <select>'s option list either). */}
                <div className="glass-param-row-control">
                    <Tip side="right" content={<div style={{ maxWidth: '18rem' }}>{tooltipFor(subtype)}</div>}>
                        <GlassSelect size="sm" value={subtype}
                            onChange={e => {
                                const newSubtype = e.target.value;
                                const newInfo = PIXEL_SUBTYPE_INFO[newSubtype];
                                // Pre-fill the easing section's lb/ub to this subtype's own known
                                // output range whenever it changes -- same "reseed dependent fields on
                                // a type-changing selector" convention EasingSection's own setEasing
                                // already uses for its extra params. Both current subtypes share [0,1]
                                // today, but this stays correct if a future subtype has a different
                                // real range.
                                onChange({
                                    ...value, subtype: newSubtype,
                                    ...(newInfo ? { easing_kwargs: { ...value.easing_kwargs, lowerbound: newInfo.range[0], upperbound: newInfo.range[1] } } : {}),
                                });
                            }}
                            style={{ fontSize: '0.73rem' }}>
                            {Object.entries(SUBTYPE_LABELS.pixel).map(([key, label]) => (
                                <option key={key} value={key} title={tooltipFor(key)}>{label}</option>
                            ))}
                        </GlassSelect>
                    </Tip>
                </div>
            </GlassParamRow>
            {PIXEL_SUBTYPE_INFO[subtype]?.usesColor && (
                <>
                    <LabeledRow label="Target Color">
                        <ColorPicker value={rgbToHex((value.color as [number, number, number] | null) ?? [255, 255, 255])} size={30}
                            onChange={hex => onChange({ ...value, color: hexToRgb(hex) })} />
                    </LabeledRow>
                    <GlassParamRow>
                        <span className="glass-param-row-label" style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                            Distance Exponent
                            <Tip side="right" content={
                                <div style={{ maxWidth: '18rem' }}>
                                    Reshapes the 0–1 color-distance curve after normalization.
                                    1 = unmodified. Greater than 1 dampens it (a bigger real color
                                    difference is needed before the number climbs far). Less than 1
                                    sharpens it (reaches near 1 for smaller differences) — useful if
                                    distances saturate near 1 too quickly for your image.
                                </div>
                            }>
                                <span style={{ display: 'inline-flex', cursor: 'help' }}>
                                    <MdInfoOutline size={12} color="rgba(0,0,0,0.47)" />
                                </span>
                            </Tip>
                        </span>
                        <div className="glass-param-row-control">
                            <GlassInput size="sm" type="number" step="0.1" min={0.01}
                                value={((value.kwargs as Record<string, unknown> | undefined)?.exponent as number) ?? 1.0}
                                onChange={e => onChange({ ...value, kwargs: { ...(value.kwargs as Record<string, unknown>), exponent: parseFloat(e.target.value) || 1.0 } })}
                                style={{ fontSize: '0.73rem', width: '5rem' }} />
                        </div>
                    </GlassParamRow>
                </>
            )}
            <GeoRefForm value={value} onChange={onChange} />
            <ProgressForm value={value} onChange={onChange} />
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
            <LabeledRow key={i} label={label}>
                <GlassInput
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
            </LabeledRow>
        );
    };


    return (
        <>
            <LabeledRow label="subtype">
                <GlassSelect size="sm" value={subtype}
                    onChange={e => onChange({ ...value, subtype: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    {Object.entries(SUBTYPE_LABELS.index).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </GlassSelect>
            </LabeledRow>
            {hasRow  && anchorField('anchor row',  0, true)}
            {hasCol  && anchorField('anchor col',  1, true)}
            {hasCell && anchorField('anchor cell', 0, true)}
            <div style={{ fontSize: '0.68rem', color: 'rgba(0,0,0,0.5)', marginTop: 2 }}>
                0 at the first row / column / cell, 1 at the last (like the image brightness, whatever the lattice size). The anchor is the index counted as 0.
            </div>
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
            <LabeledRow key={i} label={label}>
                <GlassInput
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
            </LabeledRow>
        );
    };

    return (
        <>
            <GeoRefForm value={value} onChange={onChange} />
            <LabeledRow label="subtype">
                <GlassSelect size="sm" value={subtype}
                    onChange={e => onChange({ ...value, subtype: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    {Object.entries(SUBTYPE_LABELS.coords).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </GlassSelect>
            </LabeledRow>
            {hasX  && anchorField('anchor x',  0, true)}
            {hasY  && anchorField('anchor y',  1, true)}
        </>
    );
}

// ---------------------------------------------------------------------------
// ShapeLayerForm
// ---------------------------------------------------------------------------

function ShapeLayerForm({ value, onChange, shapeLayers }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void; shapeLayers: LayerOption[] }) {
    return (
        <>
            <LabeledRow label="subtype">
                <GlassSelect size="sm" value={(value.subtype as string) ?? 'intersection'}
                    onChange={e => onChange({ ...value, subtype: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    <option value="intersection">intersection</option>
                    <option value="difference">difference</option>
                </GlassSelect>
            </LabeledRow>
            <ShapeLayerInput value={value} onChange={onChange} shapeLayers={shapeLayers} />
            <GeoRefForm value={value} onChange={onChange} />
            <LabeledRow label="Area measure">
                <GlassSelect size="sm" value={(value.area_measure as string) ?? 'area_rel'}
                    onChange={e => onChange({ ...value, area_measure: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    <option value="area_abs">absolute area</option>
                    <option value="area_rel">relative area</option>
                </GlassSelect>
            </LabeledRow>
            <LabeledRow label="geo_ref">
                <GlassSelect size="sm" value={(value.geo_ref as string) ?? 'cell'}
                    onChange={e => onChange({ ...value, geo_ref: e.target.value })}
                    style={{ fontSize: '0.73rem' }}>
                    <option value="cell">Cell</option>
                    <option value="self">Self</option>
                </GlassSelect>
            </LabeledRow>
        </>
    );
}

// ---------------------------------------------------------------------------
// ReactiveInterpretationForm — the "how a field reads this reactive value" layer
// (easing/bounds/start_val/factor/default/res_order). Deliberately NOT rendered by
// ReactivePicker itself: ReactivePicker only ever configures the raw SOURCE (rel/
// subtype/geo_ref/layer/anchor/progress/...). Callers that want the old all-in-one
// behavior (ParamEditorModal's 3 remaining consumers, where a ReactiveValue carries
// both source and interpretation together) render this explicitly alongside
// ReactivePicker. ChannelParamEditorModal doesn't: its bottom half is the binding's
// own interpretation controls, on a different shape (ChannelBinding, not ReactiveValue),
// so it renders ReactivePicker alone for the channel's source.
// ---------------------------------------------------------------------------

export function ReactiveInterpretationForm({ value, onChange }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void }) {
    return (
        <div>
            <EasingSection value={value} onChange={onChange} />
            <LabeledRow label="Default">
                <GlassInput size="sm" type="number" step="any" min={0} max={1}
                    value={(value.default as number) ?? 1.0}
                    onChange={e => onChange({ ...value, default: parseFloat(e.target.value) || 1.0 })}
                    style={{ fontSize: '0.73rem', width: '5rem' }} />
            </LabeledRow>
            <LabeledRow label="Resolution Order">
                <GlassInput size="sm" type="number" step="any" min={0} max={1}
                    value={(value.res_order as number) ?? 1.0}
                    onChange={e => onChange({ ...value, res_order: parseFloat(e.target.value) || 1.0 })}
                    style={{ fontSize: '0.73rem', width: '5rem' }} />
            </LabeledRow>
        </div>
    );
}

// ---------------------------------------------------------------------------
// WarpSection — "sample at the warped position, not the rigid lattice one" (direct ask: "the
// warped pattern elements to read out from the image layer the brightness... at the location
// where the Warped element is not where it would be in the rigid lattice"). Opt-in per reactive
// input (not a global pipeline-order switch) -- this IS the "choose ourselves what should happen
// in which order" mechanism: leave it off for "sample at the rigid position, warp happens later,
// downstream" (today's original behavior, unchanged), turn it on for "warp this input's own
// sample point first, then sample". Field names match `ext_warp_height_map`'s own kwargs exactly
// (`PatternModule._warp_geom_for_reactive_input` reads this dict with the identical keys), so a
// single mental model covers both the chain op and this form.
// ---------------------------------------------------------------------------

type WarpSpec = {
    layer_id: string; focal_distance?: number; reference_height?: number; max_segment_length?: number;
    camera_x?: number; camera_y?: number; camera_z?: number;
    camera_dir_x?: number; camera_dir_y?: number; camera_dir_z?: number;
    blend_mode?: string;
};

function WarpSection({ value, onChange }: { value: ReactiveValue; onChange: (v: ReactiveValue) => void }) {
    const heightLayers = useHeightLayerRegistry(s => s.layers);
    const warp = (value.warp as WarpSpec | undefined) ?? null;
    const enabled = !!warp;

    const updateWarp = (patch: Partial<WarpSpec>) => {
        onChange({ ...value, warp: { ...(warp ?? { layer_id: '' }), ...patch } });
    };

    return (
        <div>
            <LabeledRow label="Sample at warp">
                <input type="checkbox" checked={enabled}
                    onChange={e => {
                        if (e.target.checked) onChange({ ...value, warp: { layer_id: heightLayers[0]?.id ?? '' } });
                        else { const { warp: _drop, ...rest } = value; onChange(rest as ReactiveValue); }
                    }} />
                <Tip content="When on, this input measures the shape at the position it will actually end up at AFTER a Height Map warp, instead of its rigid pre-warp position -- lets you e.g. read image brightness at the warped (not the lattice-rigid) location.">
                    <span style={{ marginLeft: 4, cursor: 'help' }}><MdInfoOutline size={13} /></span>
                </Tip>
            </LabeledRow>
            {enabled && (
                <>
                    <LabeledRow label="height map">
                        <GlassSelect size="sm" value={warp!.layer_id}
                            onChange={e => updateWarp({ layer_id: e.target.value })}
                            style={{ fontSize: '0.73rem' }}>
                            <option value="">— none —</option>
                            {heightLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                        </GlassSelect>
                    </LabeledRow>
                    <LabeledRow label="focal dist">
                        <GlassInput size="sm" type="number" step="any"
                            value={warp!.focal_distance ?? 1000.0}
                            onChange={e => updateWarp({ focal_distance: parseFloat(e.target.value) || 1000.0 })}
                            style={{ fontSize: '0.73rem', width: '5rem' }} />
                    </LabeledRow>
                    <LabeledRow label="ref height">
                        <GlassInput size="sm" type="number" step="any"
                            value={warp!.reference_height ?? 0.0}
                            onChange={e => updateWarp({ reference_height: parseFloat(e.target.value) || 0.0 })}
                            style={{ fontSize: '0.73rem', width: '5rem' }} />
                    </LabeledRow>
                    <LabeledRow label="subdivide">
                        <GlassInput size="sm" type="number" step="any"
                            value={warp!.max_segment_length ?? 0.0}
                            onChange={e => updateWarp({ max_segment_length: parseFloat(e.target.value) || 0.0 })}
                            style={{ fontSize: '0.73rem', width: '5rem' }} />
                    </LabeledRow>
                </>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// ReactivePicker — main exported component. SOURCE only (see ReactiveInterpretationForm above).
// ---------------------------------------------------------------------------

export function ReactivePicker({ value, onChange, imageLayers: imageLayersProp, shapeLayers: shapeLayersProp }: {
    value: unknown;
    onChange: (v: ReactiveValue) => void;
    imageLayers?: LayerOption[];
    shapeLayers?: LayerOption[];
}) {
    // The layers the caller gives, else the project's (ReactiveLayersContext: P_Shapes publishes them around every place a picker can appear without props, e.g. the
    // Channels panel and the edit panel of a placed shape).
    const layersCtx = useContext(ReactiveLayersContext);
    const imageLayers = imageLayersProp && imageLayersProp.length > 0 ? imageLayersProp : layersCtx.imageLayers;
    const shapeLayers = shapeLayersProp && shapeLayersProp.length > 0 ? shapeLayersProp : layersCtx.shapeLayers;
    const rv = isReactiveValue(value) ? value : null;
    const currentOp = ((rv?.rel) as ReactiveOp | undefined) ?? Object.keys(REACTIVE_REL_LABELS)[0];
    const current = rv ?? defaultReactiveValue(currentOp);

    return (
        <div>
            <LabeledRow label="relation">
                <GlassSelect size="sm" value={currentOp}
                    onChange={e => onChange(defaultReactiveValue(e.target.value as ReactiveOp))}
                    style={{ fontSize: '0.73rem' }}>
                    {Object.entries(REACTIVE_REL_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </GlassSelect>
            </LabeledRow>
            {currentOp === 'pixel'  && <PixelImageForm      value={current} onChange={onChange} imageLayers={imageLayers} />}
            {currentOp === 'index'  && <LatticePositionForm value={current} onChange={onChange} />}
            {currentOp === 'coords' && <CellCoordinatesForm value={current} onChange={onChange} />}
            {currentOp === 'shape'  && <ShapeLayerForm      value={current} onChange={onChange} shapeLayers={shapeLayers} />}
            {currentOp === 'self'   && <ShapeLayerForm      value={current} onChange={onChange} shapeLayers={shapeLayers} />}
            {/* "index" (row/col) isn't a position -- nothing for a warp to move, matching the
                backend's own `rel != "index"` no-op (PatternModule._resolve_input_value). */}
            {currentOp !== 'index' && <WarpSection value={current} onChange={onChange} />}
        </div>
    );
}
