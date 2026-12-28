import { useState, useEffect, useRef } from 'react';
import { Tip } from '../../ui/Tooltip';
import { GlassInput, GlassSelect, GlassCheck } from '../GlassForm/GlassInput';
import { GlassParamRow } from '../GlassForm/GlassParamRow';
import { ListEditor, NumericInput } from './ParameterRenderer';
import type { ParamInfo, RandomizersData } from '../../../parameterHelpers';
import { AccordionChevron } from './AccordionSection';
import type { ShapeParams } from './smartShapeFormHelpers';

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
export function WiggleEditor({ label, id, value, onChange, wiggleDefaults, randomizersData, greyedOutTooltip }: {
    label: string;
    id: string;
    value: unknown;
    onChange: (v: unknown) => void;
    wiggleDefaults: ShapeParams;
    randomizersData?: RandomizersData;
    /** Greys out just this row (opacity only, inputs stay interactive). Only ring_wiggle gets one
     *  (gated on rings being configured). */
    greyedOutTooltip?: string;
}) {
    const defs = wiggleDefaults.length > 0 ? wiggleDefaults : WIGGLE_FALLBACK;

    // Enabled only for a non-empty dict; the backend default is {}, which must read as "off".
    const isEnabled = typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length > 0;
    const dict = (isEnabled ? value : {}) as Record<string, unknown[]>;

    const getParamList = (p: ParamInfo): unknown[] => {
        const v = dict[p.name];
        // An explicit [] is legitimate; fall back to the default only when the key is absent.
        if (Array.isArray(v)) return v;
        return Array.isArray(p.default) ? p.default as unknown[] : [p.default];
    };

    const buildDict = () => Object.fromEntries(defs.map(p => [p.name, getParamList(p)]));

    const handleParamChange = (name: string, newList: unknown[]) =>
        onChange({ ...dict, [name]: newList });

    const labelStyle: React.CSSProperties = { minWidth: '5.5rem', fontSize: '0.72rem' };

    // Switch and chevron are independent (collapsed+enabled is valid); only enabled transitions
    // (tracked via prevEnabledRef) auto-expand/collapse.
    const [expanded, setExpanded] = useState(isEnabled);
    const prevEnabledRef = useRef(isEnabled);
    useEffect(() => {
        if (isEnabled !== prevEnabledRef.current) {
            setExpanded(isEnabled);
            prevEnabledRef.current = isEnabled;
        }
    }, [isEnabled]);

    return (
        <div style={greyedOutTooltip ? { opacity: 0.5 } : undefined} title={greyedOutTooltip}>
            <div className="d-flex align-items-center gap-1">
                <GlassCheck type="switch" id={id} checked={isEnabled}
                    label={<span style={{ fontSize: '0.75rem' }}>{label}</span>}
                    onChange={e => onChange(e.target.checked ? buildDict() : {})} />
                {isEnabled && (
                    <AccordionChevron open={expanded} onClick={() => setExpanded(x => !x)} testId={`${id}-chevron`} />
                )}
            </div>
            {isEnabled && expanded && defs.map(p => (
                <GlassParamRow key={p.name}>
                    <Tip content={<span style={{ fontSize: '0.72rem' }}>
                        {p.description && <span>{p.description}<br /></span>}
                        <span style={{ opacity: 0.8 }}>List of {p.element_type === 'int' ? 'whole numbers' : p.element_type === 'float' ? 'decimal numbers' : (p.element_type ?? 'values')}</span>
                    </span>}>
                        <span className="glass-param-row-label" style={{ ...labelStyle, cursor: 'help', textDecorationLine: 'underline', textDecorationStyle: 'dotted', textUnderlineOffset: '2px' }}>
                            {p.name}
                        </span>
                    </Tip>
                    <div className="glass-param-row-control">
                        <ListEditor value={getParamList(p)} onChange={v => handleParamChange(p.name, v as unknown[])} randomizersData={randomizersData} paramName={p.name} paramDefault={p.default} elementType={p.element_type} />
                    </div>
                </GlassParamRow>
            ))}
        </div>
    );
}

// ---------------------------------------------------------------------------
// CutWiggleEditor — special composite for cut_wiggle (flat scalar dict, passed
// straight to make_artistic_curve on the backend — one value shared by all cuts,
// not cycled per-element like edge_wiggle/ring_wiggle)
// ---------------------------------------------------------------------------
export function CutWiggleEditor({ value, onChange, wiggleDefaults, greyedOutTooltip }: {
    value: unknown;
    onChange: (v: unknown) => void;
    wiggleDefaults: ShapeParams;
    /** Same as WiggleEditor's prop. */
    greyedOutTooltip?: string;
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

    // Same independent switch/chevron mini-accordion as WiggleEditor above.
    const [expanded, setExpanded] = useState(isEnabled);
    const prevEnabledRef = useRef(isEnabled);
    useEffect(() => {
        if (isEnabled !== prevEnabledRef.current) {
            setExpanded(isEnabled);
            prevEnabledRef.current = isEnabled;
        }
    }, [isEnabled]);

    return (
        <div style={greyedOutTooltip ? { opacity: 0.5 } : undefined} title={greyedOutTooltip}>
            <div className="d-flex align-items-center gap-1">
                <GlassCheck type="switch" id="cut_wiggle-enable" checked={isEnabled}
                    label={<span style={{ fontSize: '0.75rem' }}>cut_wiggle</span>}
                    onChange={e => onChange(e.target.checked ? buildDict() : {})} />
                {isEnabled && (
                    <AccordionChevron open={expanded} onClick={() => setExpanded(x => !x)} testId="cut_wiggle-enable-chevron" />
                )}
            </div>
            {isEnabled && expanded && defs.map(p => {
                const elType = p.element_type ?? 'float';
                const current = getScalar(p);
                let input: React.ReactNode;
                if ((p.element_options?.length ?? 0) > 0) {
                    const opts = p.element_options as (string | number)[];
                    input = (
                        <GlassSelect size="sm" value={String(current)}
                            onChange={e => {
                                const raw = e.target.value;
                                const matched = opts.find(o => String(o) === raw);
                                handleParamChange(p.name, matched !== undefined ? matched : raw);
                            }}>
                            {opts.map(o => <option key={String(o)} value={String(o)}>{String(o)}</option>)}
                        </GlassSelect>
                    );
                } else if (elType === 'bool') {
                    input = <GlassCheck type="switch" id={`cut-wiggle-${p.name}`} checked={!!current}
                        onChange={e => handleParamChange(p.name, e.target.checked)} />;
                } else if (elType === 'int' || elType === 'float') {
                    input = <NumericInput value={current} onChange={v => handleParamChange(p.name, v)}
                        isFloat={elType === 'float'} defaultValue={typeof scalarDefault(p) === 'number' ? scalarDefault(p) as number : null}
                        allowNull={p.name === 'seed'} />;
                } else {
                    input = <GlassInput size="sm" type="text" value={current as string ?? ''}
                        onChange={e => handleParamChange(p.name, e.target.value)} />;
                }
                return (
                    <GlassParamRow key={p.name}>
                        <Tip content={<span style={{ fontSize: '0.72rem' }}>
                            {p.description && <span>{p.description}<br /></span>}
                            <span style={{ opacity: 0.8 }}>{elType === 'int' ? 'Whole number' : elType === 'float' ? 'Decimal number' : elType === 'bool' ? 'On or off' : 'Text'}</span>
                        </span>}>
                            <span className="glass-param-row-label" style={{ ...labelStyle, cursor: 'help', textDecorationLine: 'underline', textDecorationStyle: 'dotted', textUnderlineOffset: '2px' }}>
                                {p.name}
                            </span>
                        </Tip>
                        <div className="glass-param-row-control">{input}</div>
                    </GlassParamRow>
                );
            })}
        </div>
    );
}
