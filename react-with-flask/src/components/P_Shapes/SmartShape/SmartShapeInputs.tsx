import { useState, useRef } from 'react';
import { Tip } from '../../ui/Tooltip';
import AddDynamicChip from './AddDynamicChip';
import { RowBreakout } from './RowBreakout';
import { useChannelBrokenReason, BROKEN_PILL_STYLE } from './channelHealth';
import { ChannelGlyph, ChannelTip } from './dynamicGlyphs';
import { GlassInput, GlassSelect, GlassCheck } from '../GlassForm/GlassInput';
import { useEditorStore } from '../../../stores/editorStore';
import ManualChannelControl from '../Channels/ManualChannelControl';
import { ListEditor, BoolListEditor, TupleEditor, NumericInput } from './ParameterRenderer';
import { isChannelBoundValue, constraintsToInputProps, type ParamInfo, type ParamMode, type RandomizersData } from '../../../parameterHelpers';
import { ReactivePicker } from '../ParamValueEditors/ReactivePicker';
import type { LayerOption } from '../../../reactiveHelpers';
import ChannelParamEditorModal from '../ParamValueEditors/ChannelParamEditorModal';
import { CalcPicker } from '../ParamValueEditors/CalcPicker';
import type { CalculationValue } from '../../../calcHelpers';
import { JoystickSlider } from '../utils/JoystickSlider';
import { BoundedSlider } from './BoundedSlider';
import { ColorSourceInput, PaletteInput } from './ColorSourceInput';
import { RandomizerPicker } from './RandomizerPicker';
import { WiggleEditor, CutWiggleEditor } from './WiggleEditors';
import type { ShapeParams } from './smartShapeFormHelpers';


// ---------------------------------------------------------------------------
// InputWithRandom — wraps any static input; random/reactive modes open a modal
// ---------------------------------------------------------------------------
export function InputWithRandom({ paramKey, param, value, onChange, mode, onModeChange, randomizersData, moduleName, children }: {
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
    const brokenReason = useChannelBrokenReason(mode === 'channel' ? value : null);
    const boundChannel = useEditorStore(s => (mode === 'channel' && isChannelBoundValue(value) ? s.channels[value.channelId] : undefined));
    const updateChannel = useEditorStore(s => s.updateChannel);

    // A manual channel that is local to the shape is set right here, as the shape's own input.
    if (boundChannel && boundChannel.local && boundChannel.kind === 'manual') {
        return <div data-testid={`local-channel-${paramKey}`} style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
            <ManualChannelControl channel={boundChannel} sliderWidth="100%" onChange={v => updateChannel(boundChannel.id, { value: v } as Parameters<typeof updateChannel>[1])} />
        </div>;
    }

    // Pill once channel-bound: click reopens the editor, × reverts to static.
    if (mode === 'channel') {
        return (
            <>
                <ChannelTip channelId={isChannelBoundValue(value) ? value.channelId : undefined} extra={brokenReason}>
                <div className="d-flex align-items-center gap-1 border rounded px-2" data-broken={brokenReason ? 'true' : undefined}
                    style={{ background: '#fff', minHeight: '1.8rem', fontSize: '0.75rem', fontFamily: 'monospace', cursor: 'pointer', ...(brokenReason ? BROKEN_PILL_STYLE : {}) }}
                    onClick={() => setModalShow(true)}>
                    <span style={{ color: brokenReason ? BROKEN_PILL_STYLE.color : '#be185d', display: 'inline-flex' }}><ChannelGlyph broken={!!brokenReason} channelId={isChannelBoundValue(value) ? value.channelId : undefined} /></span>
                    <button onMouseDown={e => { e.preventDefault(); e.stopPropagation(); onModeChange('static'); }}
                        onClick={e => e.stopPropagation()}
                        style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'rgba(0,0,0,0.47)', fontSize: '0.7rem', lineHeight: 1, marginLeft: '2px' }}>
                        ×
                    </button>
                </div>
                </ChannelTip>
                {/* Inline under the pill, spanning the whole parameter row. */}
                {modalShow && (
                    <RowBreakout>
                        <ChannelParamEditorModal
                            variant="inline"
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
                    </RowBreakout>
                )}
            </>
        );
    }

    return (
        <div ref={wrapRef} style={{ position: 'relative' }}
            onFocus={() => setFocused(true)}
            onBlur={e => { if (!wrapRef.current?.contains(e.relatedTarget as Node)) setFocused(false); }}>
            <div>{children}</div>
            {focused && !modalShow && <AddDynamicChip onDynamic={() => setModalShow(true)} />}
            {/* Same full-width breakout as the pill's copy above. */}
            {modalShow && (
                <RowBreakout>
                    <ChannelParamEditorModal
                        variant="inline"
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
                </RowBreakout>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// DynamicNumberInput — a single channel-bindable number (e.g. one pivot ordinate).
// ---------------------------------------------------------------------------
export function DynamicNumberInput({ value, onChange, title, width = '3.2rem', paramName }: {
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
    const brokenReason = useChannelBrokenReason(value);

    if (bound) {
        return (
            <>
                <ChannelTip channelId={isChannelBoundValue(value) ? value.channelId : undefined} extra={brokenReason ?? 'Dynamic (channel-bound) — click to edit'}>
                <span
                    onClick={() => setModalShow(true)}
                    data-broken={brokenReason ? 'true' : undefined}
                    style={{ cursor: 'pointer', color: '#be185d', fontSize: '0.68rem', fontFamily: 'monospace', border: '1px solid #dee2e6', borderRadius: '3px', padding: '1px 4px', display: 'inline-flex', alignItems: 'center', gap: '2px', ...(brokenReason ? BROKEN_PILL_STYLE : {}) }}>
                    <ChannelGlyph broken={!!brokenReason} channelId={isChannelBoundValue(value) ? value.channelId : undefined} />
                    <button onMouseDown={e => { e.preventDefault(); e.stopPropagation(); onChange(0); }}
                        onClick={e => e.stopPropagation()}
                        style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'rgba(0,0,0,0.47)', fontSize: '0.65rem', lineHeight: 1 }}>
                        ×
                    </button>
                </span>
                </ChannelTip>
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
            {focused && !modalShow && <AddDynamicChip onDynamic={() => setModalShow(true)} />}
            <ChannelParamEditorModal show={modalShow} onHide={() => setModalShow(false)}
                onCommit={v => { onChange(v); setModalShow(false); }} value={value}
                paramName={paramName} paramType="float" />
        </div>
    );
}

// ---------------------------------------------------------------------------
// renderInput — dispatches to the right input component
// ---------------------------------------------------------------------------
export function renderInput(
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
    /** Only set for `ring_wiggle`/`cut_wiggle` (renderParamRow knows ringsConfigured/cutsConfigured). */
    wiggleGreyedTooltip?: string,
    /** Only `buffer` reads this: its slider range/rate scale with the shape's real on-screen size
     *  (`rTrue`, max anchor-to-vertex distance of the live preview). Buffer is applied after
     *  scale/rotate, so the hidden native `radius`/`scale` arg (frozen at its default) is the wrong
     *  reference. Falls back to 650 (circle_sectors/rays default radius) when no preview exists. */
    sizeRef?: number,
) {
    if (key === 'edge_wiggle' || key === 'ring_wiggle')
        return <WiggleEditor label={key} id={`${key}-enable`} value={val} onChange={onChange} wiggleDefaults={wiggleDefaults} randomizersData={randomizersData}
            greyedOutTooltip={key === 'ring_wiggle' ? wiggleGreyedTooltip : undefined} />;
    if (key === 'cut_wiggle') return <CutWiggleEditor value={val} onChange={onChange} wiggleDefaults={wiggleDefaults} greyedOutTooltip={wiggleGreyedTooltip} />;

    // An image layer picked by id (the Voronoi lattice's guide image): the layers of the project, or none.
    if (key === 'image_layer') {
        const layers = imageLayers ?? [];
        return (
            <GlassSelect size="sm" value={val == null ? '' : String(val)} onChange={e => onChange(e.target.value === '' ? null : e.target.value)}>
                <option value="">none</option>
                {layers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </GlassSelect>
        );
    }

    // The colours an image-following generator works with: our colour picker or a colour image for one colour (`*_color`), a list of them for a palette.
    if (key === 'palette') return <PaletteInput value={val} onChange={onChange} imageLayers={imageLayers} />;
    if (/(^|_)color$/.test(key) && typeof info.default === 'string') return <ColorSourceInput value={val} onChange={onChange} imageLayers={imageLayers} fallback={String(info.default)} />;

    // List inputs: static mode shows ListEditor with per-element randomizer support;
    // random mode replaces the whole list with a single randomizer.
    if (info.type === 'list') {
        if (mode === 'random') return <RandomizerPicker value={val} onChange={onChange} randomizersData={randomizersData} parentParamType={info.type} parentDefaultValue={info.default} parentParamName={key} />;
        if (mode === 'reactive') return <div style={{ padding: '6px 8px', border: '1px solid #d1fae5', borderRadius: '4px', background: '#f0fdf4' }}><ReactivePicker value={val} onChange={onChange} imageLayers={imageLayers} shapeLayers={shapeLayers} /></div>;
        if (mode === 'calc') return <div style={{ padding: '6px 8px', border: '1px solid #fde68a', borderRadius: '4px', background: '#fffbeb' }}><CalcPicker value={val as CalculationValue} onChange={onChange} randomizersData={randomizersData} paramInfo={info} moduleName={moduleName} /></div>;
        // list[bool]: toggle chips (flip/add/remove), no per-element randomizer machinery.
        if (info.element_type === 'bool') return <BoolListEditor value={val} onChange={onChange} paramDefault={info.default} />;
        return <ListEditor value={val} onChange={onChange} randomizersData={randomizersData} moduleName={moduleName} paramName={key} paramDefault={info.default} elementType={info.element_type} />;
    }

    const cp = constraintsToInputProps(info.constraints);
    const staticInput = (() => {
        if (info.type === 'tuple') return <TupleEditor value={val} info={info} onChange={onChange} />;
        // Scalar Literal[...]: dropdown, since a typo'd value is silently ignored by the backend.
        if ((info.element_options?.length ?? 0) > 0) {
            const opts = info.element_options as (string | number)[];
            const current = (val ?? info.default) as string | number;
            return (
                <GlassSelect size="sm" value={String(current)}
                    onChange={e => {
                        const raw = e.target.value;
                        const matched = opts.find(o => String(o) === raw);
                        onChange(matched !== undefined ? matched : raw);
                    }}>
                    {opts.map(o => <option key={String(o)} value={String(o)}>{String(o)}</option>)}
                </GlassSelect>
            );
        }
        // The switch carries its own label; renderParamRow skips the label column for bool params.
        if (info.type === 'bool') {
            const switchLabel = <span style={{ fontSize: '0.72rem' }}>{key}</span>;
            return <GlassCheck type="switch" id={`param-${key}`} checked={!!val}
                onChange={e => onChange(e.target.checked)}
                label={info.description ? (
                    <Tip content={<span style={{ fontSize: '0.72rem' }}>{info.description}</span>}>
                        {switchLabel}
                    </Tip>
                ) : switchLabel} />;
        }
        const nullable = info.has_default === true && info.default === null;
        const defaultNum = typeof info.default === 'number' ? info.default : null;
        // Angles wrap rather than clamp, with a forced 0-360 range. Skew is excluded (see
        // JoystickSlider's `wrap` doc).
        const isAngle = key === 'rotation' || key === 'cut_axis';
        // `buffer` has no backend constraint, so it gets a soft slider range (+-2000 at the 650
        // baseline) that `sizeScale` rescales proportionally to the shape's real size via `sizeRef`.
        const isBuffer = key === 'buffer';
        const sizeScale = isBuffer && typeof sizeRef === 'number' && sizeRef > 0 ? sizeRef / 650 : 1;
        // A number with a lower bound but no upper one (ratios, distances, counts, sizes) gets a zoom slider too: from
        // its minimum up to infinity, driven by the multiplicative rate like the size sliders. That rate can't move
        // a value off exactly 0, so only params whose default is positive qualify.
        const isOpenRatio = (info.open_upper === true || ((info.type === 'int' || info.type === 'float') && typeof defaultNum === 'number' && defaultNum > 0))
            && typeof cp.min === 'number' && cp.max === undefined;
        // An exclusive bound (`gt`) can't be reached: sit just above it.
        const exclusiveMin = (info.constraints ?? []).some(c => c.gt != null);
        const sliderMin = isAngle ? 0 : isBuffer ? -2000 * sizeScale : isOpenRatio ? (exclusiveMin ? Math.max(cp.min as number, 0) + 1e-6 : cp.min as number) : cp.min;
        const sliderMax = isAngle ? 360 : isBuffer ? 2000 * sizeScale : isOpenRatio ? Infinity : cp.max;
        // Buffer (default 0) and angles need the ADDITIVE rate: JoystickSlider's default
        // multiplicative rate can never move a value away from exactly 0 and crawls near it.
        const bufferRatePerSec = isBuffer ? 500 * sizeScale : undefined;
        // A slider needs a finite range; otherwise fall back to the numeric input.
        const canSlide = typeof sliderMin === 'number' && typeof sliderMax === 'number'
            && isFinite(sliderMin) && (isFinite(sliderMax) || isOpenRatio) && !nullable;
        const angleRatePerSec = isAngle ? 120 : undefined;
        const sliderAdditiveRatePerSec = angleRatePerSec ?? bufferRatePerSec;
        // A fixed range (both bounds known; angles wrap and buffer is soft, so those keep the joystick): a plain slider over exactly that range.
        const fixedRange = !isAngle && !isBuffer && !nullable && typeof cp.min === 'number' && typeof cp.max === 'number' && cp.max > cp.min;
        if ((info.type === 'int' || info.type === 'float') && fixedRange)
            return <BoundedSlider value={val} onChange={v => onChange(v)} min={cp.min as number} max={cp.max as number} integer={info.type === 'int'} defaultValue={defaultNum} />;
        if (info.type === 'int' && canSlide) {
            return <JoystickSlider inline editable integer size="sm" wrap={isAngle} additiveRatePerSec={sliderAdditiveRatePerSec}
                value={typeof val === 'number' ? val : (defaultNum ?? 0)}
                onChange={v => onChange(Math.round(v))}
                min={sliderMin!} max={sliderMax!} />;
        }
        if (info.type === 'int') {
            return <NumericInput value={val} onChange={onChange} isFloat={false}
                defaultValue={defaultNum} min={cp.min} max={cp.max}
                step={cp.step ?? 1} allowNull={nullable} />;
        }
        if (info.type === 'float' && canSlide) {
            return <JoystickSlider inline editable size="sm" wrap={isAngle} additiveRatePerSec={sliderAdditiveRatePerSec}
                value={typeof val === 'number' ? val : (defaultNum ?? 0)}
                onChange={onChange}
                min={sliderMin!} max={sliderMax!} />;
        }
        if (info.type === 'float') {
            const step = key === 'apex' ? 0.01 : (cp.step ?? 'any');
            return <NumericInput value={val} onChange={onChange} isFloat={true}
                defaultValue={defaultNum} min={cp.min} max={cp.max}
                step={step} allowNull={nullable} />;
        }
        return <GlassInput size="sm" type="text" value={val as string ?? ''}
            placeholder={typeof info.default === 'string' && info.default ? `Default: ${info.default}` : undefined}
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
