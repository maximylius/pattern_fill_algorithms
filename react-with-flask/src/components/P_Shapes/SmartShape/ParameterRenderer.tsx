import { useState, useEffect, useRef, useId } from 'react';
import { Tip } from '../../ui/Tooltip';
import { GlassInput, GlassSelect, GlassCheck, GlassTextarea } from '../GlassForm/GlassInput';
import { GlassBadge } from '../GlassForm/GlassBadge';
import { GlassParamRow } from '../GlassForm/GlassParamRow';
import { JoystickSlider } from '../utils/JoystickSlider';
import ListItemEditorModal, { seqDefaultRange, type ListItemTab } from '../ParamValueEditors/ListItemEditorModal';
import SeqInlineEditor from '../ParamValueEditors/SeqInlineEditor';
import AddDynamicChip from './AddDynamicChip';
import { useEditorStore } from '../../../stores/editorStore';
import ManualChannelControl from '../Channels/ManualChannelControl';
import { RowBreakout } from './RowBreakout';
import { useChannelBrokenReason, BROKEN_PILL_STYLE } from './channelHealth';
import { ChannelGlyph, DynamicSeqGlyph, ChannelTip } from './dynamicGlyphs';
import ChannelParamEditorModal from '../ParamValueEditors/ChannelParamEditorModal';
import { type ReactiveValue, isReactiveValue } from '../../../reactiveHelpers';
import {
    type ParamInfo, type ParamMode, type NumberInputConfig,
    type SeqItem, isSeqItem, flattenListItems,
    type RandomizerValue, type RandomizersData, isRandomizerValue,
    type ChannelBoundValue, isChannelBoundValue,
    constraintsToInputProps, parseToken,
} from '../../../parameterHelpers';
import { ListEditor } from './ListEditor';
export { ListEditor } from './ListEditor';
import { DictEditor, TupleEditor } from './smallEditors';
export { BoolListEditor, ChipListEditor, DictEditor, TupleEditor } from './smallEditors';
import { NumericInput } from './NumericInput';
export { NumericInput } from './NumericInput';


// ---------------------------------------------------------------------------
// TooltipLabel — shared param-label style used by every side panel (SmartShapeForm,
// LatticeElementForm, ChainModulesPanel, ...) so the "has a tooltip → underline dotted, cursor
// help" convention only needs to change in this one place instead of being independently
// hand-styled per panel (which had drifted: ParameterRenderer's own label used a plain
// cursor-only style while SmartShapeForm's offset-triple rows and, until this fix,
// LatticeElementForm's anchor row each hand-rolled their own underline styling).
// ---------------------------------------------------------------------------

export function TooltipLabel({ text, description, badge, minWidth, disabled }: {
    text: string;
    description?: string;
    badge?: string;
    minWidth?: string;
    disabled?: boolean;
}) {
    const label = (
        <span
            className="text-truncate d-block"
            style={{
                minWidth, fontSize: '0.75rem', fontWeight: 500, opacity: disabled ? 0.5 : 1,
                cursor: description ? 'help' : undefined,
                textDecorationLine: description ? 'underline' : undefined,
                textDecorationStyle: description ? 'dotted' : undefined,
                textUnderlineOffset: description ? '2px' : undefined,
            }}>
            {text}
            {badge && <GlassBadge style={{ fontSize: '0.55rem', marginLeft: '3px' }}>{badge}</GlassBadge>}
        </span>
    );
    return description ? (
        <Tip content={<span style={{ fontSize: '0.72rem' }}>{description}</span>}>
            {label}
        </Tip>
    ) : label;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ParameterRendererProps = {
    param: ParamInfo;
    value: unknown;
    onChange: (v: unknown) => void;
    disabled?: boolean;
    showMode?: boolean;
    mode?: ParamMode;
    onModeChange?: (m: ParamMode) => void;
    randomizersData?: Record<string, ParamInfo[]>;
    numberInputConfigs?: Record<string, NumberInputConfig>;
    moduleName?: string;
};

// ---------------------------------------------------------------------------
// Simple input for primitive types (used in randomizer sub-form)
// ---------------------------------------------------------------------------
export function SimpleInput({ info, val, onChange }: { info: ParamInfo; val: unknown; onChange: (v: unknown) => void }) {
    const cp = constraintsToInputProps(info.constraints);
    const reactId = useId();
    if (info.type === 'bool') {
        return <GlassCheck type="switch" id={`si-${info.name}-${reactId}`} data-testid={`si-${info.name}-${reactId}`} checked={!!val}
            onChange={e => onChange(e.target.checked)} />;
    }
    const nullable = info.has_default === true && info.default === null;
    const domId = `si-${info.name}-${reactId}`;
    if (info.type === 'int') {
        return <NumericInput id={domId} value={val} onChange={onChange} isFloat={false}
            defaultValue={typeof info.default === 'number' ? info.default : null}
            min={cp.min} max={cp.max} step={cp.step ?? 1} allowNull={nullable} />;
    }
    if (info.type === 'float') {
        return <NumericInput id={domId} value={val} onChange={onChange} isFloat={true}
            defaultValue={typeof info.default === 'number' ? info.default : null}
            min={cp.min} max={cp.max} step={cp.step ?? 'any'} allowNull={nullable} />;
    }
    return <GlassInput size="sm" type="text" id={domId} data-testid={domId} value={val as string ?? ''}
        onChange={e => onChange(e.target.value)} />;
}

export function ModeSelect({ mode, onChange, id }: { mode: ParamMode; onChange: (m: ParamMode) => void; id?: string }) {
    return (
        <GlassSelect id={id} data-testid={id} value={mode} onChange={e => onChange(e.target.value as ParamMode)}
            style={{ fontSize: '0.65rem', padding: '1px 2px', flexShrink: 0, width: 'auto' }}>
            <option value="static">Static</option>
            <option value="random">Random</option>
            <option value="reactive">Reactive</option>
            <option value="calc">Calc</option>
        </GlassSelect>
    );
}

// ---------------------------------------------------------------------------
// renderInputControl
// ---------------------------------------------------------------------------

function renderInputControl(
    param: ParamInfo,
    val: unknown,
    onChange: (v: unknown) => void,
    disabled: boolean = false,
    config?: NumberInputConfig,
    moduleName?: string,
    mode: ParamMode = 'static',
) {
    if (param.type === 'tuple') return <TupleEditor value={val} info={param} onChange={onChange} />;
    if (param.type === 'list') return <ListEditor value={val} onChange={onChange} elementOptions={param.element_options} paramDefault={param.default} elementType={param.element_type} moduleName={moduleName} paramName={param.name} />;
    if (param.type === 'dict') return <DictEditor value={val} onChange={onChange} />;
    // A scalar Literal[...] param (e.g. quad_lattice's shading_mode) — render as a dropdown of
    // its exact allowed values instead of a free-text input that could be typo'd into an invalid
    // choice the backend would silently fall back away from.
    // ROADMAP ("every interactable item needs a real id"): kebab-case, `param-<name>` -- the
    // param's own name is already kebab/snake-ish (backend arg names), so a plain prefix is
    // enough to make it stable and human-readable without a per-type naming scheme.
    const paramId = `param-${param.name.replace(/_/g, '-')}`;
    if ((param.element_options?.length ?? 0) > 0) {
        const opts = param.element_options as (string | number)[];
        const current = (val ?? param.default) as string | number;
        return (
            <GlassSelect id={paramId} data-testid={paramId} size="sm" value={String(current)} disabled={disabled}
                onChange={e => {
                    const raw = e.target.value;
                    const matched = opts.find(o => String(o) === raw);
                    onChange(matched !== undefined ? matched : raw);
                }}>
                {opts.map(o => <option key={String(o)} value={String(o)}>{String(o)}</option>)}
            </GlassSelect>
        );
    }
    if (param.type === 'bool') {
        return <GlassCheck type="switch" id={paramId} data-testid={paramId} checked={!!val}
            onChange={e => onChange(e.target.checked)} disabled={disabled} />;
    }
    const defaultNum = typeof param.default === 'number' ? param.default : null;
    // Nullable when the param has a default but that default IS null (e.g. seed: int = None)
    const nullable = param.has_default === true && param.default === null;
    if (param.type === 'int' || param.type === 'float') {
        const isFloat = param.type === 'float';
        // Backend `annotated_types` constraints (ge/le/gt/lt) as a fallback under any explicit
        // `config` override -- BUG FIX (found while wiring up the slider below): this main static-
        // param path never consulted `param.constraints` at all, unlike `SimpleInput`'s identical
        // randomizer-sub-form path a few dozen lines up, which already did. Real min/max data was
        // sitting right there on every constrained param and simply wasn't being applied to its
        // own primary input.
        const cp = constraintsToInputProps(param.constraints);
        const min = config?.min ?? cp.min;
        const max = config?.max ?? cp.max;
        const step = config?.step ?? cp.step;
        // Slider only for a genuinely bounded, STATIC value -- "only if they are static or empty":
        // a param currently driven by Random/Reactive/Calc/Channel has no single static number to
        // drag a thumb to (renderInputControl isn't even called for those modes' own widgets, but
        // `mode` still reaches here for the brief window a value is static-with-bounds). Reuses
        // `JoystickSlider` (not a new slider widget) -- matches the exact same gate/behavior
        // `SmartShapeForm.tsx`'s own top-level param rendering already established for this exact
        // ask, so a param edited through THIS component (ChainModulesPanel/LatticeElementForm/list-
        // item editors) behaves identically to the same param type edited via the main form,
        // per "reuse logic across similar type inputs".
        const canSlide = min !== undefined && max !== undefined && isFinite(min) && isFinite(max) && min < max;
        if (mode === 'static' && !nullable && canSlide) {
            return <JoystickSlider inline editable size="sm"
                value={typeof val === 'number' ? val : (defaultNum ?? min)}
                onChange={v => onChange(isFloat ? v : Math.round(v))}
                min={min} max={max} />;
        }
        return <NumericInput value={val} onChange={v => onChange(v)} isFloat={isFloat}
            defaultValue={defaultNum} min={min} max={max}
            step={step ?? (isFloat ? 'any' : 1)} disabled={disabled} allowNull={nullable} id={paramId} />;
    }
    return <GlassInput id={paramId} data-testid={paramId} size="sm" type="text" value={val as string ?? ''}
        onChange={e => onChange(e.target.value)} disabled={disabled} />;
}

// ---------------------------------------------------------------------------
// ParameterRenderer
// ---------------------------------------------------------------------------

export function ParameterRenderer({
    param,
    value,
    onChange,
    disabled = false,
    showMode = false,
    mode = 'static',
    onModeChange,
    numberInputConfigs,
    moduleName,
}: ParameterRendererProps) {
    const config = numberInputConfigs?.[param.name];

    const labelContent = (
        <TooltipLabel
            text={param.name}
            description={param.description}
            badge={param.type ? (param.type === 'list' && param.element_type ? `list[${param.element_type}]` : param.type) : undefined}
            minWidth="6rem"
            disabled={disabled}
        />
    );

    return (
        <GlassParamRow disabled={disabled}>
            {labelContent}
            {showMode && onModeChange && (
                <ModeSelect mode={mode} onChange={onModeChange} id={`param-${param.name.replace(/_/g, '-')}-mode`} />
            )}
            <div className="glass-param-row-control" style={{ pointerEvents: disabled ? 'none' : undefined }}>
                {renderInputControl(param, value ?? param.default, onChange, disabled, config, moduleName, mode)}
            </div>
        </GlassParamRow>
    );
}
