import { useState, useEffect, useContext } from 'react';
import { Modal, Button, Form } from 'react-bootstrap';
import { SimpleInput, ModeSelect } from '../SmartShape/ParameterRenderer';
import {
    type SeqItem,
    type RandomizerValue,
    type RandomizersData,
    type ParamInfo,
    type ParamMode,
    isSeqItem,
    isRandomizerValue,
    flattenListItems,
    pickBestRandomizer,
} from '../../../parameterHelpers';
import { ReactivePicker, ReactiveInterpretationForm } from './ReactivePicker';
import { isReactiveValue, type ReactiveValue, type LayerOption, ReactiveLayersContext, defaultReactiveValue, REACTIVE_REL_LABELS } from '../../../reactiveHelpers';
import { ConfigStoreContext, generateConfigLabel } from '../../../configStoreHelpers';
import ParamEditorModal, { type ParamEditorTab } from './ParamEditorModal';
import { isCalculationValue, type CalculationValue } from '../../../calcHelpers';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ListItemTab = 'seq' | 'rand' | 'reactive';

export type ListItemEditorModalProps = {
    show: boolean;
    onHide: () => void;
    /** Called with the new/edited item when the user clicks Insert / Set All */
    onCommit: (item: SeqItem | RandomizerValue | ReactiveValue) => void;
    /** Which tab opens by default when no initialValue is provided */
    initialTab?: ListItemTab;
    /** Pre-populated value for editing an existing chip */
    initialValue?: SeqItem | RandomizerValue | ReactiveValue | null;
    randomizersData?: RandomizersData;
    /** 'Add List Item' (default) or 'Edit List Item' */
    title?: string;
    /** Module/shape name for auto-labeling saved configs */
    moduleName?: string;
    /** Parameter field name for auto-labeling saved configs */
    paramName?: string;
    imageLayers?: LayerOption[];
    shapeLayers?: LayerOption[];
    /** Representative default for one list element (e.g. first item of widths: list[float] = [1]) —
     *  used to seed Seq/Randomizer defaults at 0.5x-1x of it instead of a flat generic constant. */
    elementDefault?: number | null;
    elementIsInt?: boolean;
    /** The list's element type (e.g. 'float', 'int', 'bool') — used to smart-pick which
     *  randomizer type opens by default (see pickBestRandomizer), instead of always the first
     *  entry in randomizersData. */
    elementType?: string;
    /** How many modals deep this one is (0 = top-level) — passed through +1 to the nested
     *  sub-param editor so a Randomizer-inside-a-list-item's own sub-params stay visually
     *  distinguishable when they themselves open a further-nested modal. */
    nestLevel?: number;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function stripRandPrefix(t: string) { return t.replace(/^Randomizer/, ''); }

function initRandForType(typeName: string, randomizersData: RandomizersData, elementDefault?: number | null, elementIsInt?: boolean, paramName?: string): RandomizerValue {
    const params = randomizersData[typeName] ?? [];
    const rv: RandomizerValue = { __type__: typeName };
    const hasLowHigh = params.some(pp => pp.name === 'low') && params.some(pp => pp.name === 'high');
    const roundIfInt = (v: number) => elementIsInt ? Math.round(v) : v;
    const isRingsOrCuts = paramName === 'rings' || paramName === 'cuts';
    for (const p of params) {
        if (p.name === 'size') continue;
        if (p.name === 'low' && hasLowHigh) {
            rv[p.name] = isRingsOrCuts ? 0 : (elementDefault != null ? roundIfInt(Math.min(elementDefault * 0.5, elementDefault)) : (p.default ?? null));
        } else if (p.name === 'high' && hasLowHigh) {
            rv[p.name] = isRingsOrCuts ? 1 : (elementDefault != null ? roundIfInt(Math.max(elementDefault * 0.5, elementDefault)) : (p.default ?? null));
        } else {
            rv[p.name] = p.default ?? null;
        }
    }
    return rv;
}

/** 0.5x-1x of the element default, rounded if the element type is int; falls back to a flat
 *  [0.25, 0.75] range when no representative default is available. `rings`/`cuts` always get a
 *  flat [0, 1] range instead (their own values are already 0-1 fractions of radius, so a
 *  half-of-default range doesn't make sense there). */
function seqDefaultRange(elementDefault: number | null | undefined, elementIsInt?: boolean, paramName?: string): [number, number] {
    if (paramName === 'rings' || paramName === 'cuts') return [0, 1];
    if (elementDefault == null) return [0.25, 0.75];
    const round = (v: number) => elementIsInt ? Math.round(v) : v;
    const lo = round(elementDefault * 0.5);
    const hi = round(elementDefault);
    return lo <= hi ? [lo, hi] : [hi, lo];
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function ListItemEditorModal({
    show,
    onHide,
    onCommit,
    initialTab,
    initialValue,
    randomizersData = {},
    title,
    moduleName,
    paramName,
    imageLayers = [],
    shapeLayers = [],
    elementDefault = null,
    elementIsInt = false,
    elementType,
    nestLevel = 0,
}: ListItemEditorModalProps) {
    const randTypes = Object.keys(randomizersData);
    const hasRandomizers = randTypes.length > 0;
    // Element-as-param stand-in so pickBestRandomizer can smart-match the list's element type
    // (e.g. list[float] -> RandomizerUniform) instead of always defaulting to randTypes[0].
    const elementParamInfo: ParamInfo = { name: paramName ?? '', type: elementType ?? (elementIsInt ? 'int' : 'float'), default: elementDefault };
    const bestRandType = () => pickBestRandomizer(elementParamInfo, randTypes);

    const configStore = useContext(ConfigStoreContext);
    const layersCtx = useContext(ReactiveLayersContext);
    const resolvedImageLayers = imageLayers.length > 0 ? imageLayers : layersCtx.imageLayers;
    const resolvedShapeLayers = shapeLayers.length > 0 ? shapeLayers : layersCtx.shapeLayers;

    // ── Tab ─────────────────────────────────────────────────────────────────
    const [tab, setTab] = useState<ListItemTab>(() => initialTab ?? 'seq');

    // ── Sequence state ───────────────────────────────────────────────────────
    const [[defaultSeqStart, defaultSeqStop]] = useState(() => seqDefaultRange(elementDefault, elementIsInt, paramName));
    const [seqStart, setSeqStart] = useState(defaultSeqStart);
    const [seqStop, setSeqStop] = useState(defaultSeqStop);
    const [seqNum, setSeqNum] = useState(paramName === 'rings' || paramName === 'cuts' ? 5 : 3);

    // ── Randomizer state ─────────────────────────────────────────────────────
    const [randValue, setRandValue] = useState<RandomizerValue | null>(() =>
        (initialValue && isRandomizerValue(initialValue))
            ? { ...initialValue as RandomizerValue }
            : (initialTab === 'rand' && randTypes.length > 0)
                ? initRandForType(bestRandType(), randomizersData, elementDefault, elementIsInt, paramName)
                : null
    );

    // ── Reactive state ───────────────────────────────────────────────────────
    const [reactiveValue, setReactiveValue] = useState<ReactiveValue>(() => defaultReactiveValue(Object.keys(REACTIVE_REL_LABELS)[0]));

    // ── Link / Copy state ─────────────────────────────────────────────────────
    const [linkCopyMode, setLinkCopyMode] = useState<'none' | 'link' | 'copy'>('none');
    const [selectedConfigId, setSelectedConfigId] = useState('');

    // ── Nested sub-param editor state (Randomizer tab) ───────────────────────
    // A Randomizer's own sub-params (e.g. RandomizerUniform's low/high) can themselves be a
    // nested Randomizer/Reactive/Calc value — mirrors the mechanism ParamEditorModal already
    // uses for top-level params, reusing ParamEditorModal itself as the nested-modal editor
    // (nestLevel + 1) rather than duplicating the stacked-modal logic here.
    const [editingSubParam, setEditingSubParam] = useState<{ key: string; initialTab: ParamEditorTab } | null>(null);

    // ── Initialise / reset on open ───────────────────────────────────────────
    useEffect(() => {
        if (!show) return;
        setLinkCopyMode('none');
        setSelectedConfigId('');

        if (initialValue && isSeqItem(initialValue)) {
            setTab('seq');
            setSeqStart(initialValue.start);
            setSeqStop(initialValue.stop);
            setSeqNum(initialValue.num);
        } else if (initialValue && isReactiveValue(initialValue)) {
            setTab('reactive');
            setReactiveValue({ ...initialValue });
        } else if (initialValue && isRandomizerValue(initialValue)) {
            setTab('rand');
            setRandValue({ ...initialValue as RandomizerValue });
        } else {
            const defaultTab = initialTab ?? 'seq';
            setTab(defaultTab);
            setSeqStart(defaultSeqStart); setSeqStop(defaultSeqStop); setSeqNum(3);
            if (defaultTab === 'rand' && randTypes.length > 0) {
                setRandValue(initRandForType(bestRandType(), randomizersData, elementDefault, elementIsInt, paramName));
            }
            if (defaultTab === 'reactive') {
                setReactiveValue(defaultReactiveValue(Object.keys(REACTIVE_REL_LABELS)[0]));
            }
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [show]);

    // Auto-init randValue when switching to rand tab with nothing set
    useEffect(() => {
        if (tab === 'rand' && !randValue && randTypes.length > 0) {
            setRandValue(initRandForType(bestRandType(), randomizersData, elementDefault, elementIsInt, paramName));
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tab]);

    // ── Load a saved config into the form ────────────────────────────────────
    const loadConfig = (configId: string) => {
        const cfg = configStore.configs.find(c => c.id === configId);
        if (!cfg) return;
        const v = cfg.value;
        if (isSeqItem(v)) {
            setTab('seq');
            setSeqStart(v.start);
            setSeqStop(v.stop);
            setSeqNum(v.num);
        } else if (isRandomizerValue(v)) {
            setTab('rand');
            const { __config_id__: _cid, ...clean } = v as RandomizerValue & { __config_id__?: string };
            void _cid;
            setRandValue(clean as RandomizerValue);
        } else if (isReactiveValue(v)) {
            setTab('reactive');
            const { __config_id__: _cid, ...clean } = v as ReactiveValue & { __config_id__?: string };
            void _cid;
            setReactiveValue(clean as ReactiveValue);
        }
    };

    // ── Seq preview ──────────────────────────────────────────────────────────
    const seqPreview = (() => {
        try { return flattenListItems([{ __seq__: true, start: seqStart, stop: seqStop, num: seqNum }]); }
        catch { return []; }
    })();

    // ── Commit ───────────────────────────────────────────────────────────────
    const handleCommit = () => {
        if (tab === 'seq') {
            const cleanSeq: SeqItem = { __seq__: true, start: seqStart, stop: seqStop, num: seqNum };
            if (linkCopyMode === 'link' && selectedConfigId) {
                configStore.updateConfig(selectedConfigId, cleanSeq);
                onCommit({ ...cleanSeq, __config_id__: selectedConfigId });
            } else {
                const label = generateConfigLabel(moduleName ?? 'Config', paramName, configStore.configs);
                const id = configStore.addConfig(label, cleanSeq);
                onCommit({ ...cleanSeq, __config_id__: id });
            }
            setLinkCopyMode('none');
            setSelectedConfigId('');
            onHide();
            return;
        }

        let finalValue: RandomizerValue | ReactiveValue;
        if (tab === 'rand' && randValue) {
            const { __config_id__: _cid, realization: _r, ...clean } = randValue as RandomizerValue & { __config_id__?: string; realization?: unknown };
            void _cid; void _r;
            finalValue = clean as RandomizerValue;
        } else if (tab === 'reactive') {
            const { __config_id__: _cid, ...clean } = reactiveValue as ReactiveValue & { __config_id__?: string };
            void _cid;
            finalValue = clean as ReactiveValue;
        } else {
            return;
        }

        if (linkCopyMode === 'link' && selectedConfigId) {
            configStore.updateConfig(selectedConfigId, finalValue);
            onCommit({ ...finalValue, __config_id__: selectedConfigId } as RandomizerValue | ReactiveValue);
        } else {
            const label = generateConfigLabel(moduleName ?? 'Config', paramName, configStore.configs);
            const id = configStore.addConfig(label, finalValue);
            onCommit({ ...finalValue, __config_id__: id } as RandomizerValue | ReactiveValue);
        }

        setLinkCopyMode('none');
        setSelectedConfigId('');
        onHide();
    };

    const canCommit = tab === 'seq' || (tab === 'rand' && !!randValue) || tab === 'reactive';
    const isLinkMode = linkCopyMode === 'link' && !!selectedConfigId;

    // ── Tab definitions ──────────────────────────────────────────────────────
    const tabDefs: { key: ListItemTab; label: string; available: boolean }[] = [
        { key: 'seq',      label: 'Sequence',   available: true },
        { key: 'rand',     label: 'Randomizer', available: hasRandomizers },
        { key: 'reactive', label: 'Reactive',   available: true },
    ];

    const tabActiveColor = (key: ListItemTab) =>
        key === 'rand' ? { border: '#7c3aed', text: '#5b21b6', bg: '#faf5ff' }
                       : { border: '#0d6efd', text: '#0d6efd', bg: '#f0f4ff' };

    const hasExistingConfigs = configStore.configs.length > 0;

    // ── Render ───────────────────────────────────────────────────────────────
    return (
        <Modal show={show} onHide={onHide} size="sm" centered>
            <Modal.Header closeButton style={{ padding: '8px 14px', borderBottom: '1px solid #dee2e6' }}>
                <Modal.Title style={{ fontSize: '0.9rem', fontWeight: 600 }}>
                    {title ?? (initialValue ? 'Edit List Item' : 'Add List Item')}
                </Modal.Title>
            </Modal.Header>

            <Modal.Body style={{ padding: '12px 14px' }}>
                {/* Tab switcher */}
                <div className="d-flex gap-1 mb-3">
                    {tabDefs.map(t => {
                        const active = tab === t.key;
                        const colors = tabActiveColor(t.key);
                        return (
                            <button
                                key={t.key}
                                onClick={() => {
                                    if (!t.available) return;
                                    setTab(t.key);
                                    setLinkCopyMode('none');
                                    setSelectedConfigId('');
                                }}
                                disabled={!t.available}
                                style={{
                                    fontSize: '0.75rem', padding: '3px 12px',
                                    border: '1px solid', borderRadius: '4px',
                                    cursor: t.available ? 'pointer' : 'not-allowed',
                                    background: active ? colors.bg : 'white',
                                    borderColor: active ? colors.border : '#dee2e6',
                                    color: active ? colors.text : (t.available ? '#555' : '#ccc'),
                                    fontWeight: active ? 600 : 400,
                                    transition: 'all 0.1s',
                                }}
                            >
                                {t.label}
                            </button>
                        );
                    })}
                </div>

                {/* ── New / Link / Copy mode row — "New" selected by default ── */}
                <div className="mb-3">
                    <div className="d-flex align-items-center gap-1 flex-wrap">
                        {(['none', 'link', 'copy'] as const).map(mode => {
                            const active = linkCopyMode === mode;
                            const disabled = mode !== 'none' && !hasExistingConfigs;
                            return (
                                <button
                                    key={mode}
                                    disabled={disabled}
                                    onClick={() => {
                                        setLinkCopyMode(mode);
                                        if (mode === 'none') setSelectedConfigId('');
                                    }}
                                    style={{
                                        fontSize: '0.72rem', padding: '2px 10px',
                                        border: '1px solid',
                                        borderRadius: '4px',
                                        cursor: disabled ? 'not-allowed' : 'pointer',
                                        background: active ? '#1e3a5f' : '#f8f9fa',
                                        borderColor: active ? '#1e3a5f' : '#adb5bd',
                                        color: active ? '#fff' : (disabled ? '#ccc' : '#495057'),
                                        fontWeight: active ? 600 : 400,
                                    }}>
                                    {mode === 'none' ? 'New' : mode === 'link' ? 'Link' : 'Copy'}
                                </button>
                            );
                        })}

                        {linkCopyMode !== 'none' && (
                            <Form.Select
                                size="sm"
                                value={selectedConfigId}
                                onChange={e => {
                                    setSelectedConfigId(e.target.value);
                                    if (e.target.value) loadConfig(e.target.value);
                                }}
                                style={{ fontSize: '0.72rem', flex: 1, minWidth: '8rem' }}>
                                <option value="">— select config —</option>
                                {configStore.configs.map(c => (
                                    <option key={c.id} value={c.id}>{c.label}</option>
                                ))}
                            </Form.Select>
                        )}
                    </div>
                </div>

                {/* ── Sequence form ─────────────────────────────────────── */}
                {tab === 'seq' && (
                    <div>
                        {[
                            { label: 'start', val: seqStart, set: setSeqStart },
                            { label: 'stop',  val: seqStop,  set: setSeqStop  },
                        ].map(({ label, val, set }) => (
                            <div key={label} className="d-flex align-items-center gap-2 mb-2">
                                <span style={{ fontSize: '0.72rem', color: '#555', minWidth: '2.8rem' }}>{label}</span>
                                <Form.Control size="sm" type="number" step="any" value={val}
                                    onChange={e => set(parseFloat(e.target.value) || 0)}
                                    style={{ fontSize: '0.75rem' }} />
                            </div>
                        ))}
                        <div className="d-flex align-items-center gap-2 mb-2">
                            <span style={{ fontSize: '0.72rem', color: '#555', minWidth: '2.8rem' }}>num</span>
                            <Form.Control size="sm" type="number" step={1} min={1} value={seqNum}
                                onChange={e => setSeqNum(Math.max(1, parseInt(e.target.value) || 1))}
                                style={{ fontSize: '0.75rem' }} />
                        </div>
                        <div style={{
                            fontSize: '0.68rem', color: '#666', fontFamily: 'monospace',
                            background: '#f8f9fa', borderRadius: '4px', padding: '5px 8px',
                            overflowX: 'auto', whiteSpace: 'nowrap', lineHeight: 1.6,
                        }}>
                            [{seqPreview.map(v => typeof v === 'number' ? +v.toFixed(4) : v).join(', ')}]
                        </div>
                    </div>
                )}

                {/* ── Randomizer form ───────────────────────────────────── */}
                {tab === 'rand' && hasRandomizers && randValue && (
                    <div>
                        {/* Type selector */}
                        <div className="d-flex align-items-center gap-2 mb-2">
                            <span style={{ fontSize: '0.72rem', color: '#555', minWidth: '2.8rem' }}>type</span>
                            <Form.Select size="sm"
                                value={randValue.__type__}
                                onChange={e => setRandValue(initRandForType(e.target.value, randomizersData, elementDefault, elementIsInt, paramName))}
                                style={{ fontSize: '0.75rem' }}>
                                {randTypes.map(t => (
                                    <option key={t} value={t}>{stripRandPrefix(t)}</option>
                                ))}
                            </Form.Select>
                        </div>
                        {/* Sub-params (exclude size — handled below). Each sub-param can itself be
                            static or a nested Randomizer/Reactive/Calc value — mode derived
                            directly from the current value's shape, matching the established
                            ParamEditorModal/CalcPicker pattern. */}
                        {randomizersData[randValue.__type__]?.filter(p => p.name !== 'size').map(p => {
                            const subVal = randValue[p.name] ?? p.default;
                            const subMode: ParamMode = isCalculationValue(subVal) ? 'calc'
                                : isRandomizerValue(subVal) ? 'random'
                                : isReactiveValue(subVal) ? 'reactive' : 'static';
                            const modeToTab = (m: ParamMode): ParamEditorTab =>
                                m === 'random' ? 'rand' : m === 'calc' ? 'calc' : 'reactive';
                            const pillColor = subMode === 'random' ? '#7c3aed' : subMode === 'reactive' ? '#0f766e' : '#b45309';
                            const pillLabel = subMode === 'random' ? 'Rndm' : subMode === 'reactive' ? 'React' : 'Calc';
                            return (
                                <div key={p.name} className="d-flex align-items-center gap-2 mb-2">
                                    <span style={{ fontSize: '0.72rem', color: '#555', minWidth: '2.8rem' }}>{p.name}</span>
                                    {subMode === 'static' ? (
                                        <>
                                            <SimpleInput
                                                info={p}
                                                val={subVal}
                                                onChange={v => setRandValue(prev => prev ? { ...prev, [p.name]: v } : prev)}
                                            />
                                            <ModeSelect mode={subMode} onChange={m => {
                                                if (m === 'static') return;
                                                setEditingSubParam({ key: p.name, initialTab: modeToTab(m) });
                                            }} />
                                        </>
                                    ) : (
                                        <div className="d-flex align-items-center gap-1 border rounded px-2 flex-grow-1"
                                            style={{ background: '#fff', minHeight: '1.8rem', fontSize: '0.75rem', fontFamily: 'monospace', cursor: 'pointer' }}
                                            onClick={() => setEditingSubParam({ key: p.name, initialTab: modeToTab(subMode) })}>
                                            <span style={{ color: pillColor }}>{pillLabel}</span>
                                            <button onMouseDown={e => { e.preventDefault(); e.stopPropagation(); setRandValue(prev => prev ? { ...prev, [p.name]: p.default ?? null } : prev); }}
                                                onClick={e => e.stopPropagation()}
                                                style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: '#888', fontSize: '0.7rem', lineHeight: 1, marginLeft: 'auto' }}>
                                                ×
                                            </button>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                        {/* Size — how many copies to insert */}
                        <div className="d-flex align-items-center gap-2 mb-1">
                            <span style={{ fontSize: '0.72rem', color: '#555', minWidth: '2.8rem' }}>size</span>
                            <Form.Control size="sm" type="number" step={1} min={1}
                                value={randValue.size ?? ''}
                                placeholder="1"
                                onChange={e => setRandValue(prev => prev
                                    ? { ...prev, size: e.target.value === '' ? null : Math.max(1, parseInt(e.target.value) || 1) }
                                    : prev)}
                                style={{ fontSize: '0.75rem' }} />
                            <span style={{ fontSize: '0.65rem', color: '#999', flexShrink: 0 }}>copies</span>
                        </div>
                    </div>
                )}

                {/* ── Reactive form ─────────────────────────────────────── */}
                {tab === 'reactive' && (
                    <>
                        <ReactivePicker value={reactiveValue} onChange={setReactiveValue} imageLayers={resolvedImageLayers} shapeLayers={resolvedShapeLayers} />
                        <ReactiveInterpretationForm value={reactiveValue} onChange={setReactiveValue} />
                    </>
                )}

                {/* ── Nested editor for a Randomizer sub-param ─────────────── */}
                {editingSubParam && randValue && (() => {
                    const subParamInfo = randomizersData[randValue.__type__]?.find(pp => pp.name === editingSubParam.key);
                    const currentSubVal = randValue[editingSubParam.key];
                    const isNested = isRandomizerValue(currentSubVal) || isReactiveValue(currentSubVal) || isCalculationValue(currentSubVal);
                    return (
                        <ParamEditorModal
                            show={!!editingSubParam}
                            onHide={() => setEditingSubParam(null)}
                            onCommit={v => {
                                setRandValue(prev => prev ? { ...prev, [editingSubParam.key]: v } : prev);
                                setEditingSubParam(null);
                            }}
                            value={isNested ? (currentSubVal as RandomizerValue | ReactiveValue | CalculationValue) : undefined}
                            initialTab={editingSubParam.initialTab}
                            randomizersData={randomizersData}
                            paramInfo={subParamInfo}
                            paramType={subParamInfo?.type}
                            paramDefault={subParamInfo?.default}
                            paramName={editingSubParam.key}
                            moduleName={moduleName}
                            imageLayers={resolvedImageLayers}
                            shapeLayers={resolvedShapeLayers}
                            title={`Set: ${editingSubParam.key}`}
                            nestLevel={nestLevel + 1}
                        />
                    );
                })()}
            </Modal.Body>

            <Modal.Footer style={{ padding: '6px 14px', borderTop: '1px solid #dee2e6' }}>
                <Button size="sm" variant="outline-secondary" onClick={onHide}>Cancel</Button>
                <Button size="sm" variant="primary" onClick={handleCommit} disabled={!canCommit}>
                    {isLinkMode ? 'Set All' : 'Insert'}
                </Button>
            </Modal.Footer>
        </Modal>
    );
}
