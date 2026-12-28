import { useEffect, type ReactNode } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import { Tip } from '../../ui/Tooltip';
import { GlassParamRow } from '../GlassForm/GlassParamRow';
import { renderInput } from './SmartShapeInputs';
import { constraintsToInputProps, type ParamInfo, type ParamMode, type RandomizersData } from '../../../parameterHelpers';
import type { LayerOption } from '../../../reactiveHelpers';
import type { ShapeParams } from './smartShapeFormHelpers';

/** One parameter row of the Insert Shape panel, shared with the Background Lattice panel: the name (hover for description, type,
 *  range and default) and the input of the parameter's type (`renderInput`). Booleans carry their own label. */
export function describeParamType(p: ParamInfo): string {
    const cp = constraintsToInputProps(p.constraints);
    const range = typeof cp.min === 'number' && typeof cp.max === 'number' ? ` (${cp.min}–${cp.max})`
        : typeof cp.min === 'number' ? ` (≥ ${cp.min})`
        : typeof cp.max === 'number' ? ` (≤ ${cp.max})`
        : '';
    if (p.type === 'int') return `Whole number${range}`;
    if (p.type === 'float') return `Decimal number${range}`;
    if (p.type === 'bool') return 'On or off';
    if (p.type === 'list') return `List of ${p.element_type === 'int' ? 'whole numbers' : p.element_type === 'float' ? 'decimal numbers' : p.element_type === 'bool' ? 'on/off values' : (p.element_type ?? 'values')}`;
    if (p.type === 'str') return 'Text';
    return p.type ?? '';
}

export function paramTooltipContent(p: ParamInfo): ReactNode {
    return (
        <span style={{ fontSize: '0.72rem' }}>
            {p.description && <span>{p.description}<br /></span>}
            <span style={{ opacity: 0.8 }}>{describeParamType(p)}</span>
            {p.default !== undefined && p.default !== null && (typeof p.default !== 'object' || Array.isArray(p.default)) && (
                <span style={{ opacity: 0.8 }}> · Default: {Array.isArray(p.default) ? `[${p.default.join(', ')}]` : String(p.default)}</span>
            )}
        </span>
    );
}

export interface ParamRowProps {
    param: ParamInfo;
    value: unknown;
    onChange: (v: unknown) => void;
    mode?: ParamMode;
    onModeChange?: (m: ParamMode) => void;
    randomizersData?: RandomizersData;
    wiggleDefaults?: ShapeParams;
    moduleName?: string;
    imageLayers?: LayerOption[];
    shapeLayers?: LayerOption[];
    invalid?: boolean;
    disabled?: boolean;
    /** After the input (e.g. the pivot select of rotation). */
    trailing?: ReactNode;
}

export function ParamRow({ param: p, value, onChange, mode = 'static', onModeChange, randomizersData = {}, wiggleDefaults = {} as ShapeParams, moduleName, imageLayers, shapeLayers, invalid, disabled, trailing }: ParamRowProps) {
    // An area parameter (min_area, ...): while its row is hovered the canvas shows a square of exactly that area at its centre (AreaHintOverlay).
    const isArea = /(^|_)area$/.test(p.name) && typeof value === 'number';
    const setAreaHint = useEditorStore(s => s.setAreaHint);
    useEffect(() => () => { if (isArea) setAreaHint(null); }, [isArea, setAreaHint]);
    const input = renderInput(p.name, p, value, onChange, mode, m => onModeChange?.(m), randomizersData, wiggleDefaults, moduleName, imageLayers, shapeLayers);
    if (p.type === 'bool' && mode === 'static') return <GlassParamRow bare disabled={disabled}>{input}</GlassParamRow>;
    const row = (
        <GlassParamRow align="start" disabled={disabled}>
            <div style={{ minWidth: '7rem', maxWidth: '7rem', paddingTop: '3px', opacity: disabled ? 0.5 : 1 }}>
                <Tip content={paramTooltipContent(p)}>
                    <span className="text-truncate d-block" style={{ fontSize: '0.75rem', cursor: 'help', textDecorationLine: 'underline', textDecorationStyle: 'dotted', textUnderlineOffset: '2px' }}>{p.name}</span>
                </Tip>
            </div>
            <div className="flex-grow-1 d-flex align-items-center gap-1" style={{ pointerEvents: disabled ? 'none' : undefined, ...(invalid ? { outline: '1.5px solid #dc3545', borderRadius: '4px' } : {}) }}>
                <div className="flex-grow-1">{input}</div>
                {trailing}
            </div>
        </GlassParamRow>
    );
    // `display: contents` keeps the row's layout as it was; the handlers still catch the row's own pointer events.
    return isArea
        ? <div style={{ display: 'contents' }} onMouseEnter={() => setAreaHint(value as number)} onMouseLeave={() => setAreaHint(null)}>{row}</div>
        : row;
}
