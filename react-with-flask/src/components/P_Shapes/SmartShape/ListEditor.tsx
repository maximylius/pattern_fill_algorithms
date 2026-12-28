import { type ParamInfo, type RandomizersData, type SeqItem, type RandomizerValue, type ChannelBoundValue, isSeqItem, flattenListItems, isRandomizerValue, isChannelBoundValue, parseToken } from '../../../parameterHelpers';
import { useState, useEffect, useRef } from 'react';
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

// ---------------------------------------------------------------------------
// ListEditor — chip list with optional constrained options + sequence support
// ---------------------------------------------------------------------------

/** Custom MIME type carrying one list item's JSON payload across ListEditor instances (drag from
 *  one input field's chip row into a different field's -- ROADMAP, "especially useful for Shape
 *  Module inputs"). */
export function stripRandPrefix(t: string) { return t.replace(/^Randomizer/, ''); }

const LIST_ITEM_MIME = 'application/x-pf-list-item';

/** A sequence entry: its items when it is plain numbers (what the list will hold), sequence icon x channel icon when start, stop or num is
 *  dynamic (its length is not known until it is evaluated). */
export function SeqChip({ item, onClick }: { item: SeqItem; onClick: (e: React.MouseEvent) => void }) {
    const dynamic = [item.start, item.stop, item.num].filter(v => typeof v !== 'number');
    const broken = useChannelBrokenReason(dynamic[0] ?? null);
    const values = dynamic.length === 0 ? flattenListItems([item]).filter((v): v is number => typeof v === 'number') : [];
    const MAX = 6;
    const shown = values.slice(0, MAX).map(v => +v.toFixed(3)).join(', ') + (values.length > MAX ? ', …' : '');
    return (
        <span onClick={onClick} data-broken={broken ? 'true' : undefined}
            title={`linspace(${[item.start, item.stop, item.num].map(v => (typeof v === 'number' ? v : 'dynamic')).join(', ')}) — click to edit`}
            style={{ cursor: 'pointer', color: broken ? BROKEN_PILL_STYLE.color : '#0d6efd', textDecoration: 'underline dotted', display: 'inline-flex', alignItems: 'center' }}>
            {dynamic.length > 0 ? <DynamicSeqGlyph broken={!!broken} /> : shown}
        </span>
    );
}

/** The "Chnl" chip of a dynamic list entry; amber with a warning sign when the channel (or its image layer) is missing in this project. */
export function ChannelChip({ item, onClick }: { item: ChannelBoundValue; onClick: (e: React.MouseEvent) => void }) {
    const broken = useChannelBrokenReason(item);
    const channel = useEditorStore(s => s.channels[item.channelId]);
    const updateChannel = useEditorStore(s => s.updateChannel);
    // A manual channel local to the shape is set right in the list.
    if (channel && channel.local && channel.kind === 'manual') {
        return <span onClick={e => e.stopPropagation()} style={{ display: 'inline-flex', alignItems: 'center' }} data-testid={`local-channel-chip-${item.channelId}`}>
            <ManualChannelControl channel={channel} sliderWidth={56} onChange={v => updateChannel(channel.id, { value: v } as Parameters<typeof updateChannel>[1])} />
        </span>;
    }
    return (
        <ChannelTip channelId={item.channelId} extra={broken ?? 'Dynamic (channel-bound)'}>
            <span data-broken={broken ? 'true' : undefined}
                style={{ cursor: 'pointer', color: '#be185d', textDecoration: 'underline dotted', ...(broken ? { ...BROKEN_PILL_STYLE, textDecoration: 'none', borderRadius: 3, padding: '0 3px' } : {}) }}
                onClick={onClick}>
                <ChannelGlyph broken={!!broken} channelId={item.channelId} />{item.n && item.n > 1 ? <span style={{ fontSize: '0.8em', marginLeft: 2 }}>×{item.n}</span> : null}
            </span>
        </ChannelTip>
    );
}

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
    const elementParamInfo: ParamInfo = { name: paramName ?? '', type: elementType ?? 'float', default: Array.isArray(paramDefault) ? paramDefault[0] : paramDefault, element_options: elementOptions };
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
    const [modalInitialValue, setModalInitialValue] = useState<RandomizerValue | null>(null);
    const [modalInitialTab, setModalInitialTab] = useState<ListItemTab>('rand');
    const [modalKey, setModalKey] = useState(0);

    // Inline Sequence editor ("+ Add Sequence" / editing a Seq chip): shown below the field like the inline Dynamic editor.
    const [seqEditor, setSeqEditor] = useState<{ idx: number; original: SeqItem | null } | null>(null);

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

    // Live: a new sequence is appended right away (so the shape previews it) and edited in place; Cancel removes/restores it.
    const openSeqEditor = (idx?: number, initial?: SeqItem) => {
        if (idx === undefined) {
            const [lo, hi] = seqDefaultRange(elementDefault, elementType === 'int', paramName);
            onChange([...items, { __seq__: true, start: lo, stop: hi, num: paramName === 'rings' || paramName === 'cuts' ? 5 : 3 } as SeqItem]);
            setSeqEditor({ idx: items.length, original: null });
        } else {
            setSeqEditor({ idx, original: initial ?? null });
        }
        setChannelModalShow(false);
        setOpen(false);
    };

    const openModal = (tab: ListItemTab, editIdx?: number, editValue?: RandomizerValue) => {
        setModalInitialTab(tab);
        setModalEditingIdx(editIdx ?? null);
        setModalInitialValue(editValue ?? null);
        setModalKey(k => k + 1);
        setModalShow(true);
        setOpen(false);
    };

    const handleModalCommit = (item: RandomizerValue | ReactiveValue) => {
        if (modalEditingIdx !== null) {
            const next = [...items];
            next[modalEditingIdx] = item;
            onChange(next);
        } else {
            onChange([...items, item]);
        }
    };

    const openChannelModal = (editIdx?: number, editValue?: ChannelBoundValue) => {
        setSeqEditor(null);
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

    return (
        <div ref={containerRef} style={{ position: 'relative' }}>
            {/* Input area */}
            {/* BUG FIX (direct catch: "the list input fields should receive the same transparency
                as other input fields"): was an opaque `#fff` box with a plain Bootstrap `border` --
                now the same translucent-background + blur + bevel treatment `.glass-input` uses
                (glass-forms.css), just applied inline since this is a `<div>` container, not an
                `<input>`, so it can't just take the class directly without fighting its own flex
                layout. */}
            <div
                className="d-flex align-items-center flex-wrap gap-1 px-1 py-1"
                style={{
                    minHeight: '1.8rem',
                    background: 'var(--glass-form-bg)',
                    backdropFilter: 'blur(var(--glass-widget-blur))',
                    WebkitBackdropFilter: 'blur(var(--glass-widget-blur))',
                    border: '1px solid var(--glass-form-border)',
                    borderRadius: 'var(--glass-form-radius)',
                    boxShadow: 'inset 0.5px 1px 1px rgba(0,0,0,0.28), inset -0.5px -0.5px 0 rgba(255,255,255,0.4)',
                    cursor: elementOptions ? 'pointer' : 'text',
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
                            ? <ChannelChip item={item} onClick={e => { e.stopPropagation(); openChannelModal(i, item); }} />
                            : isReactiveValue(item)
                            ? <span
                                title={`Reactive: ${item.operation}`}
                                style={{ cursor: 'pointer', color: '#0f766e', textDecoration: 'underline dotted' }}
                                onClick={e => { e.stopPropagation(); openModal('reactive', i, item as unknown as RandomizerValue); }}>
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
                                ? <SeqChip item={item} onClick={e => { e.stopPropagation(); openSeqEditor(i, item); }} />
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
                            style={{ background: 'none', border: 'none', padding: 0, lineHeight: 1, cursor: 'pointer', color: 'rgba(0,0,0,0.47)', fontSize: '0.7rem' }}>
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

            {open && <AddDynamicChip onSequence={() => openSeqEditor()} onDynamic={() => openChannelModal()} />}
            {/* Floating dropdown of the allowed values (option lists only) */}
            {open && !!elementOptions && elementOptions.length > 0 && (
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
                elementOptions={elementOptions}
            />

            {/* ROADMAP ("currently our channels are a modal. lets instead insert the contents
                below the input field ... thus we clicking 'Add Dynamic' this section expand
                below"): unified "+ Add Dynamic" for new/edited list elements, now inline below
                this field instead of a popup -- same component/state, just `variant="inline"`. */}
            {seqEditor && isSeqItem(items[seqEditor.idx]) && (
                /* Spans the whole parameter row (same as the inline Dynamic editor). */
                <RowBreakout>
                    <SeqInlineEditor
                        key={`${seqEditor.idx}`}
                        initial={items[seqEditor.idx] as SeqItem}
                        defaultRange={seqDefaultRange(elementDefault, elementType === 'int', paramName)}
                        defaultNum={paramName === 'rings' || paramName === 'cuts' ? 5 : 3}
                        elementIsInt={elementType === 'int'}
                        randomizersData={randomizersData}
                        moduleName={moduleName}
                        paramName={paramName}
                        onCancel={() => {
                            const { idx, original } = seqEditor;
                            onChange(original ? items.map((it, k) => (k === idx ? original : it)) : items.filter((_, k) => k !== idx));
                            setSeqEditor(null);
                        }}
                        onLiveChange={item => onChange(items.map((it, k) => (k === seqEditor.idx ? item : it)))}
                        onDone={item => { onChange(items.map((it, k) => (k === seqEditor.idx ? item : it))); setSeqEditor(null); }}
                    />
                </RowBreakout>
            )}
            {channelModalShow && (
                <RowBreakout>
                    <ChannelParamEditorModal
                        variant="inline"
                        show={channelModalShow}
                        onHide={() => setChannelModalShow(false)}
                        onCommit={v => { handleChannelCommit(v); setChannelModalShow(false); }}
                        value={channelInitialValue ?? undefined}
                        randomizersData={randomizersData}
                        paramType={elementParamInfo.type}
                        paramDefault={elementParamInfo.default}
                        paramName={paramName}
                        paramInfo={elementParamInfo}
                        listElement
                        moduleName={moduleName}
                    />
                </RowBreakout>
            )}
        </div>
    );
}
