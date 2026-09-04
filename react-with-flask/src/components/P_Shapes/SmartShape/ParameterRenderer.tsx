import { useState, useEffect, useRef, useId } from 'react';
import { Form, Badge, OverlayTrigger, Tooltip, Button } from 'react-bootstrap';
import ListItemEditorModal, { type ListItemTab } from '../ParamValueEditors/ListItemEditorModal';
import ChannelParamEditorModal from '../ParamValueEditors/ChannelParamEditorModal';
import { type ReactiveValue, isReactiveValue } from '../../../reactiveHelpers';
import {
    type ParamInfo, type ParamMode, type NumberInputConfig,
    type SeqItem, isSeqItem,
    type RandomizerValue, type RandomizersData, isRandomizerValue,
    type ChannelBoundValue, isChannelBoundValue,
    constraintsToInputProps, parseToken,
} from '../../../parameterHelpers';

function stripRandPrefix(t: string) { return t.replace(/^Randomizer/, ''); }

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
        return <Form.Check type="switch" id={`si-${info.name}-${reactId}`} checked={!!val}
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

export function ModeSelect({ mode, onChange, id }: { mode: ParamMode; onChange: (m: ParamMode) => void; id?: string }) {
    return (
        <select id={id} data-testid={id} value={mode} onChange={e => onChange(e.target.value as ParamMode)}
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

/** Custom MIME type carrying one list item's JSON payload across ListEditor instances (drag from
 *  one input field's chip row into a different field's -- ROADMAP, "especially useful for Shape
 *  Module inputs"). */
const LIST_ITEM_MIME = 'application/x-pf-list-item';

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
    const elementParamInfo: ParamInfo = { name: paramName ?? '', type: elementType ?? 'float', default: Array.isArray(paramDefault) ? paramDefault[0] : paramDefault };
    const items: unknown[] = Array.isArray(value) ? value : [];
    const defaultArr = Array.isArray(paramDefault) ? paramDefault : undefined;
    const elementDefault: number | null =
        typeof paramDefault === 'number' ? paramDefault :
        typeof defaultArr?.[0] === 'number' ? defaultArr[0] as number : null;
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState('');
    const [dragIdx, setDragIdx] = useState<number | null>(null);
    // ROADMAP: drag a list item from one input field into ANOTHER field entirely (e.g. Shape
    // Module inputs). Cross-field transfer rides the native HTML5 DataTransfer payload (each
    // ListEditor instance has no other way to know about a different instance's drag) --
    // `dragOriginIdxRef` remembers which index this drag started at (for removal on a successful
    // move elsewhere), `reorderedRef` tracks whether a SAME-list reorder actually happened during
    // this drag (via the existing onDragOver splice logic below) so the container's own onDrop
    // doesn't ALSO append a duplicate for an already-handled same-list reorder.
    const dragOriginIdxRef = useRef<number | null>(null);
    const reorderedRef = useRef(false);
    // ROADMAP: a long list's chip row should collapse to ~2 lines (overflow hidden) until the
    // user is actually interacting with it -- expanded on focus/click/drag of any chip or the
    // draft input, collapsed again once focus/interaction leaves the whole control (same
    // outside-click boundary the floating dropdown's own close effect already uses).
    const [expanded, setExpanded] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    // ROADMAP: Ctrl+A select-all + delete/replace/copy/cut/paste for list inputs. Only
    // "select all, or nothing" is supported (no partial/range selection) -- matches exactly what
    // was asked for, and avoids the much larger job of a real click-to-select/shift-range model.
    const [allSelected, setAllSelected] = useState(false);

    // Modal state
    const [modalShow, setModalShow] = useState(false);
    const [modalEditingIdx, setModalEditingIdx] = useState<number | null>(null);
    const [modalInitialValue, setModalInitialValue] = useState<SeqItem | RandomizerValue | null>(null);
    const [modalInitialTab, setModalInitialTab] = useState<ListItemTab>('seq');
    const [modalKey, setModalKey] = useState(0);

    // Channel modal state (unified "+ Add Dynamic" — replaces the old separate Randomizer/
    // Reactive add buttons for NEW items; existing raw Randomizer/Reactive chips from before the
    // channels rework still edit via the legacy ListItemEditorModal above, unchanged).
    const [channelModalShow, setChannelModalShow] = useState(false);
    const [channelEditingIdx, setChannelEditingIdx] = useState<number | null>(null);
    const [channelInitialValue, setChannelInitialValue] = useState<ChannelBoundValue | null>(null);

    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setOpen(false);
                setExpanded(false);
                setAllSelected(false);
            }
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    // Copy/cut/paste payload: a recognizable JSON wrapper so a paste elsewhere in THIS app
    // reconstructs Seq/Randomizer/Reactive/Channel entries intact (not just their string
    // representation); a plain-text paste from anywhere else still works via the same
    // comma-separated parse `commitDraft` already uses. Cut deliberately behaves exactly like
    // Copy -- never deletes -- per explicit ask ("ensure that cutting them wont delete them s.t.
    // the pasted input doesnt cause an error" if the paste side never happens).
    const copySelectionToClipboard = async () => {
        try { await navigator.clipboard.writeText(JSON.stringify({ __pfListItems: true, items })); } catch { /* clipboard denied/unavailable -- no-op */ }
    };
    const pasteItemsFromClipboard = async (): Promise<unknown[] | null> => {
        try {
            const text = await navigator.clipboard.readText();
            if (!text) return null;
            try {
                const parsed = JSON.parse(text);
                if (parsed && parsed.__pfListItems === true && Array.isArray(parsed.items)) return parsed.items;
            } catch { /* not a recognized JSON payload -- fall through to plain-text parse */ }
            const tokens = text.split(',').map(s => s.trim()).filter(Boolean);
            if (tokens.length === 0) return null;
            return elementType === 'bool'
                ? tokens.map(t => t === '1' || t.toLowerCase() === 'true')
                : tokens.map(parseToken);
        } catch { return null; }
    };

    const addValue = (v: unknown) => onChange([...items, v]);
    // A visually-empty list is a legitimate UI state (per explicit feedback: don't force it back
    // to non-empty on removing the last chip) -- the placeholder text below already shows
    // "Default: X" so the user can see what an empty list will be treated as. The actual
    // empty-list-breaks-the-backend problem is handled at send time instead (prepareArgsForApi in
    // parameterHelpers.ts substitutes `[0]` for any still-empty array right before the request
    // goes out), not by hiding the empty state from the editor.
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

    const openChannelModal = (editIdx?: number, editValue?: ChannelBoundValue) => {
        setChannelEditingIdx(editIdx ?? null);
        setChannelInitialValue(editValue ?? null);
        setChannelModalShow(true);
        setOpen(false);
    };

    const handleChannelCommit = (item: ChannelBoundValue) => {
        if (channelEditingIdx !== null) {
            const next = [...items];
            next[channelEditingIdx] = item;
            onChange(next);
        } else {
            onChange([...items, item]);
        }
    };

    const chipStyle = (i: number): React.CSSProperties => ({
        background: (dragIdx === i || allSelected) ? '#d4e4ff' : '#e9ecef',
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
                style={{
                    minHeight: '1.8rem', background: '#fff', cursor: elementOptions ? 'pointer' : 'text',
                    maxHeight: expanded ? 'none' : '3.6rem', overflow: expanded ? 'visible' : 'hidden',
                }}
                onClick={() => { setOpen(true); setExpanded(true); if (!elementOptions) inputRef.current?.focus(); }}
                onFocusCapture={() => setExpanded(true)}
                tabIndex={-1}
                onKeyDown={e => {
                    // A bare modifier keydown (Control/Meta/Shift/Alt) fires its OWN event before
                    // the actual combo key (e.g. pressing Ctrl+C dispatches a "Control" keydown,
                    // THEN a "c" keydown) -- must not fall through to the catch-all "any other key
                    // clears the selection" branch below, or it wipes `allSelected` a tick before
                    // the real combo key (c/x/v) ever arrives.
                    if (e.key === 'Control' || e.key === 'Meta' || e.key === 'Shift' || e.key === 'Alt') return;
                    const mod = e.ctrlKey || e.metaKey;
                    if (mod && e.key.toLowerCase() === 'a') {
                        e.preventDefault();
                        if (items.length > 0) setAllSelected(true);
                        return;
                    }
                    if (mod && (e.key.toLowerCase() === 'c' || e.key.toLowerCase() === 'x')) {
                        if (allSelected && items.length > 0) { e.preventDefault(); void copySelectionToClipboard(); }
                        return;
                    }
                    if (mod && e.key.toLowerCase() === 'v') {
                        e.preventDefault();
                        void pasteItemsFromClipboard().then(parsedItems => {
                            if (!parsedItems || parsedItems.length === 0) return;
                            onChange(allSelected ? parsedItems : [...items, ...parsedItems]);
                            setAllSelected(false);
                        });
                        return;
                    }
                    if (allSelected && (e.key === 'Delete' || e.key === 'Backspace')) {
                        e.preventDefault();
                        onChange([]);
                        setAllSelected(false);
                        return;
                    }
                    if (allSelected && e.key.length === 1 && !mod) {
                        // "replace all selected inputs with the single newly typed input" -- clear
                        // the list and let the keystroke fall through into the draft input
                        // naturally, starting a fresh value instead of appending to the old list.
                        onChange([]);
                        setAllSelected(false);
                        return;
                    }
                    if (allSelected) setAllSelected(false);
                }}
                onDragOver={e => { if (dragIdx === null && e.dataTransfer.types.includes(LIST_ITEM_MIME)) e.preventDefault(); }}
                onDrop={e => {
                    // dragIdx !== null means the currently-dragging chip originated in THIS same
                    // instance -- that drag is already fully handled by the chip-level
                    // onDragOver/onDragEnd above (either a same-list reorder, or a no-op cancel),
                    // so skip here to avoid double-appending the same item.
                    if (dragIdx !== null) return;
                    const raw = e.dataTransfer.getData(LIST_ITEM_MIME);
                    if (!raw) return;
                    e.preventDefault();
                    try { onChange([...items, JSON.parse(raw)]); } catch { /* malformed payload -- ignore */ }
                }}
            >
                {items.map((item, i) => (
                    <span key={i}
                        draggable
                        onDragStart={e => {
                            setDragIdx(i); setExpanded(true);
                            dragOriginIdxRef.current = i;
                            reorderedRef.current = false;
                            e.dataTransfer.effectAllowed = 'move';
                            try { e.dataTransfer.setData(LIST_ITEM_MIME, JSON.stringify(item)); } catch { /* non-serializable item -- cross-field drop just won't offer this one */ }
                        }}
                        onDragOver={e => {
                            e.preventDefault();
                            if (dragIdx === null || dragIdx === i) return;
                            const next = [...items];
                            const moved = next.splice(dragIdx, 1)[0];
                            next.splice(i, 0, moved);
                            setDragIdx(i);
                            reorderedRef.current = true;
                            onChange(next);
                        }}
                        onDragEnd={e => {
                            // A same-LIST reorder already fully handled itself via onDragOver's
                            // live splice above -- only remove here when this item was actually
                            // consumed by a DIFFERENT field's drop (reorderedRef never set, and
                            // the browser reports a real 'move', not a cancelled/no-op drag).
                            if (!reorderedRef.current && e.dataTransfer.dropEffect === 'move' && dragOriginIdxRef.current !== null) {
                                onChange(items.filter((_, idx) => idx !== dragOriginIdxRef.current));
                            }
                            setDragIdx(null);
                            dragOriginIdxRef.current = null;
                            reorderedRef.current = false;
                        }}
                        style={chipStyle(i)}
                    >
                        {isChannelBoundValue(item)
                            ? <span
                                title="Dynamic (channel-bound)"
                                style={{ cursor: 'pointer', color: '#be185d', textDecoration: 'underline dotted' }}
                                onClick={e => { e.stopPropagation(); openChannelModal(i, item); }}>
                                Chnl
                            </span>
                            : isReactiveValue(item)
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
                        placeholder={items.length === 0 ? (elementDefault !== null ? `Default: ${elementDefault}` : 'values…') : ''}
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
                    <button onMouseDown={e => { e.preventDefault(); openChannelModal(); }} style={{ ...dropdownBtnStyle, color: '#be185d' }}>
                        + Add Dynamic
                    </button>
                </div>
            )}

            {/* Modal editor (Sequence, and legacy Randomizer/Reactive items from before channels) */}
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

            {/* Channel modal — unified "+ Add Dynamic" for new/edited list elements */}
            <ChannelParamEditorModal
                show={channelModalShow}
                onHide={() => setChannelModalShow(false)}
                onCommit={v => { handleChannelCommit(v); setChannelModalShow(false); }}
                value={channelInitialValue ?? undefined}
                randomizersData={randomizersData}
                paramType={elementParamInfo.type}
                paramDefault={elementParamInfo.default}
                paramName={paramName}
                paramInfo={elementParamInfo}
                moduleName={moduleName}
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
    id,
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
    /** ROADMAP ("every interactable item needs a real id"): stable, kebab-case, e.g.
     *  `param-n-segments` -- optional since this component is also used for context-free callers
     *  (list-item editors, randomizer sub-forms) that don't have one real param name to key off. */
    id?: string;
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
        if (s.trim() === '') {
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
            if (allowNull && raw.trim() === '') {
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

    // Plain type="text" (not type="number") so mid-typing states like a trailing "." or a lone
    // "-" don't get silently truncated by the browser -- see handleChange/parse above -- which
    // also means no native spinner arrows. Small +/- stepper buttons instead (postponed-roadmap
    // ask, picked up), incrementing/decrementing by `step` (default 1) and clamped to `min`, so
    // a shape's own "n" (or any other bounded int/float param) can't be stepped below its
    // minimum.
    const bump = (dir: 1 | -1) => {
        const cur = lastValidRef.current ?? (typeof defaultValue === 'number' ? defaultValue : 0);
        const delta = (typeof step === 'number' ? step : 1) * dir;
        let next = cur + delta;
        if (min !== undefined) next = Math.max(min, next);
        if (max !== undefined) next = Math.min(max, next);
        handleChange(String(next));
    };
    const atMin = min !== undefined && lastValidRef.current !== null && lastValidRef.current <= min;
    const atMax = max !== undefined && lastValidRef.current !== null && lastValidRef.current >= max;

    // Arrows overlaid INSIDE the input's own box (like a native number spinner) rather than as a
    // separate bordered button segment appended after it (the previous InputGroup layout) --
    // user feedback: the button-after-the-field look read as a separate control, not part of the
    // input. `position: relative` wrapper + absolutely-positioned arrow column on the input's
    // right edge; the input gets right-padding so typed text never runs under the arrows.
    return (
        <div style={{ position: 'relative', display: 'inline-block', width: '100%' }}>
            <Form.Control
                id={id}
                data-testid={id}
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
                style={{
                    borderColor: invalid ? '#dc3545' : undefined,
                    fontFamily: 'monospace', fontSize: '0.75rem',
                    paddingRight: '1.1rem',
                }}
            />
            <div className="d-flex flex-column"
                style={{ position: 'absolute', top: 1, bottom: 1, right: 1, width: '1rem' }}>
                <Button variant="link" disabled={disabled || atMax} onClick={() => bump(1)}
                    style={{
                        flex: 1, padding: 0, border: 'none', textDecoration: 'none',
                        fontSize: '0.5rem', lineHeight: 1, color: '#6c757d',
                    }}
                    tabIndex={-1} title="Increase">▲</Button>
                <Button variant="link" disabled={disabled || atMin} onClick={() => bump(-1)}
                    style={{
                        flex: 1, padding: 0, border: 'none', textDecoration: 'none',
                        fontSize: '0.5rem', lineHeight: 1, color: '#6c757d',
                    }}
                    tabIndex={-1} title="Decrease">▼</Button>
            </div>
        </div>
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
    // ROADMAP ("every interactable item needs a real id"): kebab-case, `param-<name>` -- the
    // param's own name is already kebab/snake-ish (backend arg names), so a plain prefix is
    // enough to make it stable and human-readable without a per-type naming scheme.
    const paramId = `param-${param.name.replace(/_/g, '-')}`;
    if ((param.element_options?.length ?? 0) > 0) {
        const opts = param.element_options as (string | number)[];
        const current = (val ?? param.default) as string | number;
        return (
            <Form.Select id={paramId} data-testid={paramId} size="sm" value={String(current)} disabled={disabled}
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
        return <Form.Check type="switch" id={paramId} data-testid={paramId} checked={!!val}
            onChange={e => onChange(e.target.checked)} disabled={disabled} />;
    }
    const defaultNum = typeof param.default === 'number' ? param.default : null;
    // Nullable when the param has a default but that default IS null (e.g. seed: int = None)
    const nullable = param.has_default === true && param.default === null;
    if (param.type === 'int') {
        return <NumericInput value={val} onChange={v => onChange(v)} isFloat={false}
            defaultValue={defaultNum} min={config?.min} max={config?.max}
            step={config?.step ?? 1} disabled={disabled} allowNull={nullable} id={paramId} />;
    }
    if (param.type === 'float') {
        return <NumericInput value={val} onChange={v => onChange(v)} isFloat={true}
            defaultValue={defaultNum} min={config?.min} max={config?.max}
            step={config?.step ?? 'any'} disabled={disabled} allowNull={nullable} id={paramId} />;
    }
    return <Form.Control id={paramId} data-testid={paramId} size="sm" type="text" value={val as string ?? ''}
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
                <ModeSelect mode={mode} onChange={onModeChange} id={`param-${param.name.replace(/_/g, '-')}-mode`} />
            )}
            <div style={{ flex: 1, opacity: disabled ? 0.5 : 1, pointerEvents: disabled ? 'none' : undefined }}>
                {renderInputControl(param, value ?? param.default, onChange, disabled, config, moduleName)}
            </div>
        </div>
    );
}
