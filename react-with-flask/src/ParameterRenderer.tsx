import { useState, useEffect, useRef } from 'react';
import { Form, Badge, OverlayTrigger, Tooltip } from 'react-bootstrap';
import ListItemEditorModal, { type ListItemTab } from './ListItemEditorModal';
import { type ReactiveValue, isReactiveValue } from './reactiveHelpers';

export type { ReactiveValue };
export { isReactiveValue };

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
            {badge && <Badge bg="secondary" style={{ fontSize: '0.55rem', marginLeft: '3px' }}>{badge}</Badge>}
        </span>
    );
    return description ? (
        <OverlayTrigger placement="top" overlay={<Tooltip style={{ fontSize: '0.72rem' }}>{description}</Tooltip>}>
            {label}
        </OverlayTrigger>
    ) : label;
}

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

function stripRandPrefix(t: string) { return t.replace(/^Randomizer/, ''); }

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

// Simple input for primitive types (used in randomizer sub-form)
export function renderSimpleInput(info: ParamInfo, val: unknown, onChange: (v: unknown) => void) {
    const cp = constraintsToInputProps(info.constraints);
    if (info.type === 'bool') {
        return <Form.Check type="switch" id={`si-${info.name}-${Math.random()}`} checked={!!val}
            onChange={e => onChange(e.target.checked)} />;
    }
    const nullable = info.has_default === true && info.default === null;
    if (info.type === 'int') {
        return <NumericInput value={val} onChange={onChange} isFloat={false}
            defaultValue={typeof info.default === 'number' ? info.default : null}
            min={cp.min} max={cp.max} step={cp.step ?? 1} allowNull={nullable} />;
    }
    if (info.type === 'float') {
        return <NumericInput value={val} onChange={onChange} isFloat={true}
            defaultValue={typeof info.default === 'number' ? info.default : null}
            min={cp.min} max={cp.max} step={cp.step ?? 'any'} allowNull={nullable} />;
    }
    return <Form.Control size="sm" type="text" value={val as string ?? ''}
        onChange={e => onChange(e.target.value)} />;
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

/** Recursively flatten SeqItems in args (handles lists and dicts of lists).
 *  Scalar randomizers with a stored realization are replaced by their concrete value
 *  so the backend receives a plain number instead of a randomizer object. */
export function prepareArgsForApi(args: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(args).map(([k, v]) => {
        // Scalar randomizer with a stored realization → send the value directly
        if (isRandomizerValue(v) && v.realization !== undefined && v.realization !== null) {
            return [k, v.realization];
        }
        if (Array.isArray(v)) return [k, flattenListItems(v).map(stripConfigIds)];
        if (v && typeof v === 'object' && !isSeqItem(v)) {
            // e.g. wiggle_args dict whose values are lists
            return [k, stripConfigIds(Object.fromEntries(
                Object.entries(v as Record<string, unknown>).map(([dk, dv]) =>
                    [dk, Array.isArray(dv) ? flattenListItems(dv).map(stripConfigIds) : dv]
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

export function ModeSelect({ mode, onChange }: { mode: ParamMode; onChange: (m: ParamMode) => void }) {
    return (
        <select value={mode} onChange={e => onChange(e.target.value as ParamMode)}
            style={{ fontSize: '0.65rem', border: '1px solid #dee2e6', borderRadius: '3px', padding: '1px 2px', background: '#f8f9fa', color: '#666', cursor: 'pointer', flexShrink: 0 }}>
            <option value="static">Static</option>
            <option value="random">Random</option>
            <option value="reactive">Reactive</option>
            <option value="calc">Calc</option>
        </select>
    );
}

// ---------------------------------------------------------------------------
// ListEditor — chip list with optional constrained options + sequence support
// ---------------------------------------------------------------------------

export function ListEditor({ value, onChange, elementOptions, paramDefault, elementType, randomizersData, moduleName, paramName }: {
    value: unknown;
    onChange: (v: unknown) => void;
    elementOptions?: unknown[];
    /** The list param's own default (e.g. widths: list[float] = [1]) — used to seed a sensible
     *  Seq/Randomizer range (0.5x-1x of it) instead of a flat generic constant. */
    paramDefault?: unknown;
    elementType?: string;
    randomizersData?: RandomizersData;
    moduleName?: string;
    paramName?: string;
}) {
    const items: unknown[] = Array.isArray(value) ? value : [];
    const defaultArr = Array.isArray(paramDefault) ? paramDefault : undefined;
    const elementDefault: number | null =
        typeof paramDefault === 'number' ? paramDefault :
        typeof defaultArr?.[0] === 'number' ? defaultArr[0] as number : null;
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState('');
    const [dragIdx, setDragIdx] = useState<number | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    // Modal state
    const [modalShow, setModalShow] = useState(false);
    const [modalEditingIdx, setModalEditingIdx] = useState<number | null>(null);
    const [modalInitialValue, setModalInitialValue] = useState<SeqItem | RandomizerValue | null>(null);
    const [modalInitialTab, setModalInitialTab] = useState<ListItemTab>('seq');
    const [modalKey, setModalKey] = useState(0);

    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node))
                setOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    const addValue = (v: unknown) => onChange([...items, v]);
    const removeItem = (i: number) => onChange(items.filter((_, idx) => idx !== i));

    const commitDraft = () => {
        if (!draft.trim()) return;
        const tokens = draft.split(',').map(s => s.trim()).filter(Boolean);
        const parsed = elementType === 'bool'
            ? tokens.map(t => t === '1' || t.toLowerCase() === 'true')
            : tokens.map(parseToken);
        onChange([...items, ...parsed]);
        setDraft('');
    };

    const openModal = (tab: ListItemTab, editIdx?: number, editValue?: SeqItem | RandomizerValue) => {
        setModalInitialTab(tab);
        setModalEditingIdx(editIdx ?? null);
        setModalInitialValue(editValue ?? null);
        setModalKey(k => k + 1);
        setModalShow(true);
        setOpen(false);
    };

    const handleModalCommit = (item: SeqItem | RandomizerValue | ReactiveValue) => {
        if (modalEditingIdx !== null) {
            const next = [...items];
            next[modalEditingIdx] = item;
            onChange(next);
        } else {
            onChange([...items, item]);
        }
    };

    const hasRandomizers = randomizersData && Object.keys(randomizersData).length > 0;

    const chipStyle = (i: number): React.CSSProperties => ({
        background: dragIdx === i ? '#d4e4ff' : '#e9ecef',
        borderRadius: '3px', padding: '0 4px',
        fontSize: '0.75rem', fontFamily: 'monospace',
        lineHeight: '1.5', display: 'flex', alignItems: 'center', gap: '2px',
        cursor: 'grab', opacity: dragIdx !== null && dragIdx !== i ? 0.6 : 1,
    });

    const dropdownBtnStyle: React.CSSProperties = {
        display: 'block', width: '100%', textAlign: 'left',
        padding: '5px 10px', background: 'none', border: 'none',
        cursor: 'pointer', fontSize: '0.78rem', color: '#0d6efd',
    };

    return (
        <div ref={containerRef} style={{ position: 'relative' }}>
            {/* Input area */}
            <div
                className="d-flex align-items-center flex-wrap gap-1 border rounded px-1 py-1"
                style={{ minHeight: '1.8rem', background: '#fff', cursor: elementOptions ? 'pointer' : 'text' }}
                onClick={() => { setOpen(true); if (!elementOptions) inputRef.current?.focus(); }}
            >
                {items.map((item, i) => (
                    <span key={i}
                        draggable
                        onDragStart={e => { setDragIdx(i); e.dataTransfer.effectAllowed = 'move'; }}
                        onDragOver={e => {
                            e.preventDefault();
                            if (dragIdx === null || dragIdx === i) return;
                            const next = [...items];
                            const moved = next.splice(dragIdx, 1)[0];
                            next.splice(i, 0, moved);
                            setDragIdx(i);
                            onChange(next);
                        }}
                        onDragEnd={() => setDragIdx(null)}
                        style={chipStyle(i)}
                    >
                        {isReactiveValue(item)
                            ? <span
                                title={`Reactive: ${item.operation}`}
                                style={{ cursor: 'pointer', color: '#0f766e', textDecoration: 'underline dotted' }}
                                onClick={e => { e.stopPropagation(); openModal('reactive', i, item as unknown as SeqItem | RandomizerValue); }}>
                                {`React:${String(item.operation).replace(/ /g, '')}`}
                            </span>
                            : isRandomizerValue(item)
                            ? <span
                                title={`${stripRandPrefix(item.__type__)}${item.size != null ? ' × ' + item.size : ''}`}
                                style={{ cursor: 'pointer', color: '#7c3aed', textDecoration: 'underline dotted' }}
                                onClick={e => { e.stopPropagation(); openModal('rand', i, item); }}>
                                {`Rndm${item.size != null ? '×' + item.size : ''}`}
                            </span>
                            : isSeqItem(item)
                                ? <span
                                    title={`linspace(${item.start}, ${item.stop}, ${item.num})`}
                                    style={{ cursor: 'pointer', color: '#0d6efd', textDecoration: 'underline dotted' }}
                                    onClick={e => { e.stopPropagation(); openModal('seq', i, item); }}>
                                    Seq
                                </span>
                                : elementType === 'bool'
                                    ? <span
                                        title="Click to toggle"
                                        style={{ cursor: 'pointer' }}
                                        onClick={e => {
                                            e.stopPropagation();
                                            const next = [...items];
                                            next[i] = !item;
                                            onChange(next);
                                        }}>
                                        {item ? '1' : '0'}
                                    </span>
                                    : String(item ?? '')}
                        <button
                            onMouseDown={e => { e.stopPropagation(); e.preventDefault(); removeItem(i); }}
                            style={{ background: 'none', border: 'none', padding: 0, lineHeight: 1, cursor: 'pointer', color: '#888', fontSize: '0.7rem' }}>
                            ×
                        </button>
                    </span>
                ))}
                {!elementOptions && (
                    <input
                        ref={inputRef}
                        style={{ border: 'none', outline: 'none', minWidth: '3rem', flex: 1, fontSize: '0.75rem', fontFamily: 'monospace', background: 'transparent' }}
                        value={draft}
                        placeholder={items.length === 0 ? 'values…' : ''}
                        onChange={e => setDraft(e.target.value)}
                        onFocus={() => setOpen(true)}
                        onKeyDown={e => {
                            if (e.key === ',' || e.key === 'Enter') { e.preventDefault(); commitDraft(); }
                            if (e.key === 'Backspace' && draft === '' && items.length > 0) removeItem(items.length - 1);
                        }}
                        onBlur={() => { if (draft.trim()) commitDraft(); }}
                    />
                )}
            </div>

            {/* Floating dropdown */}
            {open && (
                <div style={{
                    position: 'absolute', left: 0, right: 0, zIndex: 1050,
                    background: 'white', border: '1px solid #dee2e6', borderRadius: '4px',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.15)', marginTop: '2px',
                }}>
                    {elementOptions && elementOptions.length > 0 && (
                        <>
                            <div style={{ padding: '2px 0', maxHeight: '160px', overflowY: 'auto' }}>
                                {elementOptions.map(opt => (
                                    <button key={String(opt)}
                                        onMouseDown={e => { e.preventDefault(); addValue(opt); }}
                                        style={{
                                            display: 'block', width: '100%', textAlign: 'left',
                                            padding: '3px 10px', background: 'none', border: 'none',
                                            cursor: 'pointer', fontSize: '0.78rem', fontFamily: 'monospace',
                                        }}
                                        onMouseEnter={e => (e.currentTarget.style.background = '#f0f4ff')}
                                        onMouseLeave={e => (e.currentTarget.style.background = 'none')}>
                                        {String(opt)}
                                    </button>
                                ))}
                            </div>
                            <div style={{ borderTop: '1px solid #dee2e6' }} />
                        </>
                    )}
                    <button onMouseDown={e => { e.preventDefault(); openModal('seq'); }} style={dropdownBtnStyle}>
                        + Add Sequence
                    </button>
                    {hasRandomizers && (
                        <button onMouseDown={e => { e.preventDefault(); openModal('rand'); }} style={dropdownBtnStyle}>
                            + Add Randomizer
                        </button>
                    )}
                    <button onMouseDown={e => { e.preventDefault(); openModal('reactive'); }} style={{ ...dropdownBtnStyle, color: '#0f766e' }}>
                        + Add Reactive
                    </button>
                </div>
            )}

            {/* Modal editor */}
            <ListItemEditorModal
                key={modalKey}
                show={modalShow}
                onHide={() => setModalShow(false)}
                onCommit={handleModalCommit}
                initialTab={modalInitialTab}
                initialValue={modalInitialValue}
                randomizersData={randomizersData}
                moduleName={moduleName}
                paramName={paramName}
                elementDefault={elementDefault}
                elementIsInt={elementType === 'int'}
                elementType={elementType}
            />
        </div>
    );
}

/** Backward-compat alias — use ListEditor instead for new code. */
export function ChipListEditor({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
    return <ListEditor value={value} onChange={onChange} />;
}

// ---------------------------------------------------------------------------
// TupleEditor
// ---------------------------------------------------------------------------

export function TupleEditor({ value, info, onChange }: { value: unknown; info: ParamInfo; onChange: (v: unknown) => void }) {
    const def = Array.isArray(info.default) ? info.default as number[] : [];
    const n = def.length || 2;
    const items: unknown[] = Array.isArray(value) && (value as unknown[]).length === n
        ? (value as unknown[])
        : def.length > 0 ? [...def] : Array(n).fill(0);

    const update = (i: number, v: number | null) => {
        const next = [...items];
        next[i] = v;
        onChange(next);
    };

    return (
        <div className="d-flex gap-1">
            {items.map((item, i) => (
                <div key={i} style={{ flex: 1, minWidth: 0 }}>
                    <NumericInput value={item} onChange={v => update(i, v)} isFloat={true}
                        defaultValue={typeof def[i] === 'number' ? def[i] : null} step="any" />
                </div>
            ))}
        </div>
    );
}

// ---------------------------------------------------------------------------
// DictEditor
// ---------------------------------------------------------------------------

export function DictEditor({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
    const [raw, setRaw] = useState(() => {
        try { return JSON.stringify(value ?? {}, null, 0); } catch { return '{}'; }
    });
    const [error, setError] = useState(false);

    const handleChange = (s: string) => {
        setRaw(s);
        try {
            const parsed = JSON.parse(s);
            setError(false);
            onChange(parsed);
        } catch {
            setError(true);
        }
    };

    return (
        <Form.Control as="textarea" rows={2} size="sm"
            value={raw}
            onChange={e => handleChange(e.target.value)}
            style={{
                fontFamily: 'monospace', fontSize: '0.72rem', resize: 'vertical',
                borderColor: error ? '#dc3545' : undefined,
            }}
        />
    );
}

// ---------------------------------------------------------------------------
// NumericInput — local string state, deferred validation, red border on invalid
// ---------------------------------------------------------------------------

export function NumericInput({
    value,
    onChange,
    isFloat,
    defaultValue,
    min,
    max,
    step,
    disabled,
    allowNull,
}: {
    value: unknown;
    onChange: (v: number | null) => void;
    isFloat: boolean;
    defaultValue?: number | null;
    min?: number;
    max?: number;
    step?: number | string;
    disabled?: boolean;
    allowNull?: boolean;
}) {
    const parse = (s: string): number | null => {
        // Accept both '.' and ',' as decimal separator
        const normalized = s.replace(',', '.');
        const n = isFloat ? parseFloat(normalized) : parseInt(normalized, 10);
        if (isNaN(n)) return null;
        if (min !== undefined && n < min) return null;
        if (max !== undefined && n > max) return null;
        return n;
    };

    const numVal = typeof value === 'number' ? value : (typeof value === 'string' ? parse(value as string) : null);
    const [raw, setRaw] = useState(() => numVal !== null ? String(numVal) : '');
    const [invalid, setInvalid] = useState(false);
    const lastValidRef = useRef<number | null>(numVal);

    // Sync when external value changes (e.g. preset load)
    useEffect(() => {
        const n = typeof value === 'number' ? value : (value === null && allowNull ? null : null);
        if (value === null && allowNull) {
            lastValidRef.current = null;
            setRaw('');
            setInvalid(false);
        } else if (n !== null && n !== lastValidRef.current) {
            lastValidRef.current = n;
            setRaw(String(n));
            setInvalid(false);
        }
    }, [value]);  // eslint-disable-line react-hooks/exhaustive-deps

    const handleChange = (s: string) => {
        setRaw(s);
        if (s === '') {
            if (allowNull) {
                lastValidRef.current = null;
                setInvalid(false);
                onChange(null);
            } else {
                setInvalid(true);
            }
            return;
        }
        // Allow in-progress decimal typing: trailing dot, leading minus
        if (s === '-' || s.endsWith('.') || s.endsWith(',')) {
            setInvalid(true);
            return;
        }
        const n = parse(s);
        if (n !== null) {
            lastValidRef.current = n;
            setInvalid(false);
            onChange(n);
        } else {
            setInvalid(true);
            // Still fire onChange with last valid so preview stays live
            if (lastValidRef.current !== null) onChange(lastValidRef.current);
        }
    };

    const handleBlur = () => {
        if (invalid) {
            if (allowNull && raw === '') {
                setInvalid(false);
            } else if (lastValidRef.current !== null) {
                setRaw(String(lastValidRef.current));
                setInvalid(false);
            }
        }
    };

    const placeholder = allowNull
        ? 'None'
        : (defaultValue !== null && defaultValue !== undefined ? `Default: ${defaultValue}` : undefined);

    return (
        <Form.Control
            size="sm"
            type="text"
            inputMode={isFloat ? 'decimal' : 'numeric'}
            value={raw}
            onChange={e => handleChange(e.target.value)}
            onBlur={handleBlur}
            placeholder={placeholder}
            min={min}
            max={max}
            step={step}
            disabled={disabled}
            style={{ borderColor: invalid ? '#dc3545' : undefined, fontFamily: 'monospace', fontSize: '0.75rem' }}
        />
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
) {
    if (param.type === 'tuple') return <TupleEditor value={val} info={param} onChange={onChange} />;
    if (param.type === 'list') return <ListEditor value={val} onChange={onChange} elementOptions={param.element_options} paramDefault={param.default} elementType={param.element_type} moduleName={moduleName} paramName={param.name} />;
    if (param.type === 'dict') return <DictEditor value={val} onChange={onChange} />;
    // A scalar Literal[...] param (e.g. quad_lattice's shading_mode) — render as a dropdown of
    // its exact allowed values instead of a free-text input that could be typo'd into an invalid
    // choice the backend would silently fall back away from.
    if ((param.element_options?.length ?? 0) > 0) {
        const opts = param.element_options as (string | number)[];
        const current = (val ?? param.default) as string | number;
        return (
            <Form.Select size="sm" value={String(current)} disabled={disabled}
                onChange={e => {
                    const raw = e.target.value;
                    const matched = opts.find(o => String(o) === raw);
                    onChange(matched !== undefined ? matched : raw);
                }}>
                {opts.map(o => <option key={String(o)} value={String(o)}>{String(o)}</option>)}
            </Form.Select>
        );
    }
    if (param.type === 'bool') {
        return <Form.Check type="switch" id={`param-${param.name}`} checked={!!val}
            onChange={e => onChange(e.target.checked)} disabled={disabled} />;
    }
    const defaultNum = typeof param.default === 'number' ? param.default : null;
    // Nullable when the param has a default but that default IS null (e.g. seed: int = None)
    const nullable = param.has_default === true && param.default === null;
    if (param.type === 'int') {
        return <NumericInput value={val} onChange={v => onChange(v)} isFloat={false}
            defaultValue={defaultNum} min={config?.min} max={config?.max}
            step={config?.step ?? 1} disabled={disabled} allowNull={nullable} />;
    }
    if (param.type === 'float') {
        return <NumericInput value={val} onChange={v => onChange(v)} isFloat={true}
            defaultValue={defaultNum} min={config?.min} max={config?.max}
            step={config?.step ?? 'any'} disabled={disabled} allowNull={nullable} />;
    }
    return <Form.Control size="sm" type="text" value={val as string ?? ''}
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
        <div className="d-flex align-items-center gap-2 mb-2">
            {labelContent}
            {showMode && onModeChange && (
                <ModeSelect mode={mode} onChange={onModeChange} />
            )}
            <div style={{ flex: 1, opacity: disabled ? 0.5 : 1, pointerEvents: disabled ? 'none' : undefined }}>
                {renderInputControl(param, value ?? param.default, onChange, disabled, config, moduleName)}
            </div>
        </div>
    );
}
