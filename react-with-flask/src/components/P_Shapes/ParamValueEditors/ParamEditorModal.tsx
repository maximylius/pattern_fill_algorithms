import { useState, useEffect, useContext } from 'react';
import { Modal, Button, Form } from 'react-bootstrap';
import {
    type RandomizerValue,
    type RandomizersData,
    type ParamInfo,
    type ChannelBoundValue,
    isRandomizerValue,
    isChannelBoundValue,
    isSeqItem,
    pickBestRandomizer,
} from '../../../parameterHelpers';
import { RandomizerPicker } from '../SmartShape/SmartShapeForm';
import { ReactivePicker } from './ReactivePicker';
import { isReactiveValue, type ReactiveValue, type LayerOption, ReactiveLayersContext, defaultReactiveValue, REACTIVE_REL_LABELS } from '../../../reactiveHelpers';
import { ConfigStoreContext, generateConfigLabel } from '../../../configStoreHelpers';
import { CalcPicker } from './CalcPicker';
import { isCalculationValue, defaultCalculationValue, type CalculationValue } from '../../../calcHelpers';
import { useEditorStore } from '../../../stores/editorStore';
import type { RandomChannel, ReactiveChannel } from '../../../types';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ParamEditorTab = 'rand' | 'reactive' | 'calc';

export type ParamEditorModalProps = {
    show: boolean;
    onHide: () => void;
    /** Called with the updated value when the user clicks Set / Set All */
    onCommit: (v: RandomizerValue | ReactiveValue | CalculationValue | ChannelBoundValue) => void;
    /** Current value — determines which tab opens and pre-fills the form */
    value?: RandomizerValue | ReactiveValue | CalculationValue | unknown;
    /** Which tab to open on a fresh (non-typed) value — e.g. the caller clicked "Add Reactive"
     *  specifically, not just "add something". Ignored once `value` already has a concrete type. */
    initialTab?: ParamEditorTab;
    randomizersData?: RandomizersData;
    /** Full param descriptor — used to pick the best default randomizer type */
    paramInfo?: ParamInfo;
    /** Param metadata for smart randomizer defaults */
    paramType?: string;
    paramDefault?: unknown;
    paramName?: string;
    /** Modal title */
    title?: string;
    /** Module/shape name for auto-labeling saved configs (e.g. "Circular Sectors") */
    moduleName?: string;
    imageLayers?: LayerOption[];
    shapeLayers?: LayerOption[];
    /** How many modals deep this one is (0 = top-level). Opening a Randomizer/Reactive/Calc
     *  editor for a token *inside* this modal (e.g. a Calc token whose own value is itself a
     *  Randomizer) passes nestLevel+1 so the stacked modal renders visibly offset — otherwise
     *  two centered modals stack exactly on top of each other with no visual cue you're now
     *  editing a nested value. */
    nestLevel?: number;
    /** Whether the "save/use as reusable channel" affordance is offered at all (ROADMAP #41).
     *  Defaults true for SmartShapeForm's usage (verified end-to-end). ChainModulesPanel's own
     *  usage passes false explicitly -- its `OpParamValue` union (RandomizerValue | ReactiveValue,
     *  no ChannelBoundValue) and its own local mode-tracking don't recognize a channel-bound value
     *  yet, so committing one there would silently misclassify it rather than actually work; this
     *  flag keeps that surface out of scope until it gets its own verified pass, instead of
     *  shipping a checkbox that looks like it works but doesn't, there. */
    enableChannels?: boolean;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function initRandForType(typeName: string, rdata: RandomizersData): RandomizerValue {
    const params = rdata[typeName] ?? [];
    const rv: RandomizerValue = { __type__: typeName };
    for (const p of params) {
        if (p.name === 'size') continue;
        rv[p.name] = p.default ?? null;
    }
    return rv;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function ParamEditorModal({
    show,
    onHide,
    onCommit,
    value,
    initialTab,
    randomizersData = {},
    paramInfo,
    paramType,
    paramDefault,
    paramName,
    title,
    moduleName,
    imageLayers = [],
    shapeLayers = [],
    nestLevel = 0,
    enableChannels = true,
}: ParamEditorModalProps) {
    const randTypes = Object.keys(randomizersData);
    const hasRandomizers = randTypes.length > 0;

    const configStore = useContext(ConfigStoreContext);
    const layersCtx = useContext(ReactiveLayersContext);
    const resolvedImageLayers = imageLayers.length > 0 ? imageLayers : layersCtx.imageLayers;
    const resolvedShapeLayers = shapeLayers.length > 0 ? shapeLayers : layersCtx.shapeLayers;

    // ── Tab ──────────────────────────────────────────────────────────────────
    const [tab, setTab] = useState<ParamEditorTab>('rand');

    // ── Randomizer state ─────────────────────────────────────────────────────
    const [randValue, setRandValue] = useState<RandomizerValue | null>(null);

    // ── Reactive state ───────────────────────────────────────────────────────
    const [reactiveValue, setReactiveValue] = useState<ReactiveValue>(() => defaultReactiveValue(Object.keys(REACTIVE_REL_LABELS)[0]));

    // ── Calculation state ─────────────────────────────────────────────────────
    const [calcValue, setCalcValue] = useState<CalculationValue>(defaultCalculationValue);

    // ── Link / Copy state ─────────────────────────────────────────────────────
    const [linkCopyMode, setLinkCopyMode] = useState<'none' | 'link' | 'copy'>('none');
    const [selectedConfigId, setSelectedConfigId] = useState('');

    // ── Channel state (ROADMAP #41) ──────────────────────────────────────────
    // "Save as reusable channel" defaults OFF -- keeps the one-click Randomizer flow exactly as
    // easy as before by default; checking it registers a project-level channel (Zustand's channels
    // slice) and commits a uniform ChannelBoundValue (`__channelBinding__: true`) referencing it,
    // regardless of channel kind -- ONE committed-value shape for every channel kind, not a
    // per-kind tag on the existing Randomizer/Reactive value shapes (an earlier, cheaper-but-
    // inconsistent attempt at this same feature -- see git history / CHANGELOG for why it was
    // reworked before Manual/Optimizing channels could compound the inconsistency further).
    const [saveAsChannel, setSaveAsChannel] = useState(false);
    const [channelName, setChannelName] = useState('');
    const addChannel = useEditorStore(s => s.addChannel);
    const existingChannels = useEditorStore(s => s.channels);
    const randomChannels = Object.values(existingChannels).filter((c): c is RandomChannel => c.kind === 'random');
    const [existingChannelId, setExistingChannelId] = useState('');
    const [saveReactiveAsChannel, setSaveReactiveAsChannel] = useState(false);
    const [reactiveChannelName, setReactiveChannelName] = useState('');
    const reactiveChannels = Object.values(existingChannels).filter((c): c is ReactiveChannel => c.kind === 'reactive');
    const [existingReactiveChannelId, setExistingReactiveChannelId] = useState('');

    // ── Init on open ─────────────────────────────────────────────────────────
    useEffect(() => {
        if (!show) return;
        setLinkCopyMode('none');
        setSelectedConfigId('');
        setSaveAsChannel(false);
        setChannelName('');
        setExistingChannelId('');
        setSaveReactiveAsChannel(false);
        setReactiveChannelName('');
        setExistingReactiveChannelId('');
        if (isCalculationValue(value)) {
            setTab('calc');
            setCalcValue({ ...value });
        } else if (isChannelBoundValue(value)) {
            // Reopen a channel-bound param: reconstruct the draft form from the referenced
            // channel's own underlying distribution/source, and pre-select it in the "use
            // existing channel" dropdown so it's clear (and easy to keep) which channel this
            // param is bound to, rather than looking like a fresh unbound value.
            const channel = existingChannels[value.channelId];
            if (channel?.kind === 'random') {
                setTab('rand');
                setRandValue({ ...(channel.distribution as RandomizerValue) });
                setExistingChannelId(value.channelId);
            } else if (channel?.kind === 'reactive') {
                setTab('reactive');
                setReactiveValue({ ...(channel.source as unknown as ReactiveValue), __reactive__: true });
                setExistingReactiveChannelId(value.channelId);
            } else {
                // Channel was deleted/unknown, or is a kind this modal doesn't author yet
                // (manual/optimizing) -- fall back to a fresh Random draft rather than crash.
                const defaultTab: ParamEditorTab = hasRandomizers ? 'rand' : 'reactive';
                setTab(defaultTab);
                if (defaultTab === 'rand' && randTypes.length > 0) {
                    setRandValue(initRandForType(pickBestRandomizer(paramInfo, randTypes), randomizersData));
                } else {
                    setReactiveValue(defaultReactiveValue(Object.keys(REACTIVE_REL_LABELS)[0]));
                }
            }
        } else if (isReactiveValue(value)) {
            setTab('reactive');
            setReactiveValue({ ...value });
        } else if (isRandomizerValue(value)) {
            setTab('rand');
            setRandValue({ ...value });
        } else {
            // Fresh open — honor which "Add X" button the caller actually clicked; only fall back
            // to a generic default (rand if available, else reactive) when that's not known.
            const defaultTab: ParamEditorTab = initialTab ?? (hasRandomizers ? 'rand' : 'reactive');
            setTab(defaultTab);
            if (defaultTab === 'rand' && randTypes.length > 0) {
                const bestType = pickBestRandomizer(paramInfo, randTypes);
                setRandValue(initRandForType(bestType, randomizersData));
            } else {
                setReactiveValue(defaultReactiveValue(Object.keys(REACTIVE_REL_LABELS)[0]));
            }
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [show]);

    // Auto-init randValue when switching to rand tab with nothing set
    useEffect(() => {
        if (tab === 'rand' && !randValue && randTypes.length > 0) {
            const bestType = pickBestRandomizer(paramInfo, randTypes);
            setRandValue(initRandForType(bestType, randomizersData));
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tab]);

    // ── Load a saved config into the form ────────────────────────────────────
    const loadConfig = (configId: string) => {
        const cfg = configStore.configs.find(c => c.id === configId);
        if (!cfg) return;
        const v = cfg.value;
        if (isCalculationValue(v)) {
            setTab('calc');
            const { __config_id__: _cid, ...clean } = v as CalculationValue & { __config_id__?: string };
            void _cid;
            setCalcValue(clean as CalculationValue);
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

    // Identity-reproducing default transform for a freshly-bound channel (see channels.py's
    // default_binding_for): start_val=0/factor=1/linear -- the real bound-value UI (editing these
    // per-param) doesn't exist yet, so every new binding starts as a pure passthrough of the
    // channel's own raw value.
    const defaultChannelBinding = (channelId: string): ChannelBoundValue => ({
        __channelBinding__: true, channelId,
        start_val: 0, factor: 1, easing_fun: 'linear',
        easing_kwargs: { lowerbound: 0, upperbound: 1 }, res_order: 1,
    });

    // ── Commit ───────────────────────────────────────────────────────────────
    const handleCommit = () => {
        // Channel-bound commit is its own path -- one uniform ChannelBoundValue regardless of
        // channel kind, bypassing the config-store link/copy machinery below entirely (a channel
        // IS the "shared value" mechanism here; linking it to a config too would be a second,
        // redundant sharing concept layered on the same value).
        if (enableChannels && tab === 'rand' && randValue && existingChannelId) {
            onCommit(defaultChannelBinding(existingChannelId));
            onHide();
            return;
        }
        if (enableChannels && tab === 'rand' && randValue && saveAsChannel) {
            const { __config_id__: _cid, realization: _r, ...distribution } = randValue as RandomizerValue & { __config_id__?: string; realization?: unknown };
            void _cid; void _r;
            const newId = `ch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            const name = channelName.trim() || `Channel Random ${Object.keys(existingChannels).length + 1}`;
            addChannel({ id: newId, name, kind: 'random', distribution: distribution as RandomizerValue });
            onCommit(defaultChannelBinding(newId));
            onHide();
            return;
        }
        if (enableChannels && tab === 'reactive' && existingReactiveChannelId) {
            onCommit(defaultChannelBinding(existingReactiveChannelId));
            onHide();
            return;
        }
        if (enableChannels && tab === 'reactive' && saveReactiveAsChannel) {
            const { __config_id__: _cid, ...source } = reactiveValue as ReactiveValue & { __config_id__?: string };
            void _cid;
            const newId = `ch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            const name = reactiveChannelName.trim() || `Channel Reactive ${Object.keys(existingChannels).length + 1}`;
            addChannel({ id: newId, name, kind: 'reactive', source: source as unknown as ReactiveChannel['source'] });
            onCommit(defaultChannelBinding(newId));
            onHide();
            return;
        }

        let finalValue: RandomizerValue | ReactiveValue | CalculationValue;
        if (tab === 'rand' && randValue) {
            const { __config_id__: _cid, realization: _r, ...clean } = randValue as RandomizerValue & { __config_id__?: string; realization?: unknown };
            void _cid; void _r;
            finalValue = clean as RandomizerValue;
        } else if (tab === 'reactive') {
            const { __config_id__: _cid, ...clean } = reactiveValue as ReactiveValue & { __config_id__?: string };
            void _cid;
            finalValue = clean as ReactiveValue;
        } else if (tab === 'calc') {
            const { __config_id__: _cid, ...clean } = calcValue as CalculationValue & { __config_id__?: string };
            void _cid;
            finalValue = clean as CalculationValue;
        } else {
            return;
        }

        if (linkCopyMode === 'link' && selectedConfigId) {
            // Update existing config and propagate to all linked instances
            configStore.updateConfig(selectedConfigId, finalValue);
            onCommit({ ...finalValue, __config_id__: selectedConfigId } as RandomizerValue | ReactiveValue | CalculationValue);
        } else {
            // Copy or fresh: create a new config with an auto-generated label
            const label = generateConfigLabel(moduleName ?? 'Config', paramName, configStore.configs);
            const id = configStore.addConfig(label, finalValue);
            onCommit({ ...finalValue, __config_id__: id } as RandomizerValue | ReactiveValue | CalculationValue);
        }

        setLinkCopyMode('none');
        setSelectedConfigId('');
        onHide();
    };

    const canCommit = (tab === 'rand' && !!randValue) || tab === 'reactive' || tab === 'calc';
    const isLinkMode = linkCopyMode === 'link' && !!selectedConfigId;

    // ── Tab definitions ──────────────────────────────────────────────────────
    const tabDefs: { key: ParamEditorTab; label: string; available: boolean }[] = [
        { key: 'rand',     label: 'Randomizer', available: hasRandomizers },
        { key: 'reactive', label: 'Reactive',   available: true },
        { key: 'calc',     label: 'Calc',        available: true },
    ];

    const tabColor = (key: ParamEditorTab) => {
        if (key === 'reactive') return { border: '#0f766e', text: '#0f766e', bg: '#f0fdf4' };
        if (key === 'calc')     return { border: '#b45309', text: '#92400e', bg: '#fffbeb' };
        return                         { border: '#7c3aed', text: '#5b21b6', bg: '#faf5ff' };
    };

    const hasExistingConfigs = configStore.configs.length > 0;

    // Stack nested modals visibly offset diagonally instead of dead-centered on top of their
    // parent — otherwise there's no visual cue you're editing a value nested inside another
    // Randomizer/Reactive/Calc, and closing one is ambiguous about which layer you're in.
    const nestOffset = nestLevel * 28;

    return (
        <Modal show={show} onHide={onHide} size="sm" centered
            dialogClassName={nestLevel > 0 ? `nested-modal-lvl-${Math.min(nestLevel, 4)}` : undefined}
            style={nestLevel > 0 ? { '--nest-offset': `${nestOffset}px` } as React.CSSProperties : undefined}
            backdropClassName={nestLevel > 0 ? 'nested-modal-backdrop' : undefined}>
            <Modal.Header closeButton style={{
                padding: '8px 14px', borderBottom: '1px solid #dee2e6',
                ...(nestLevel > 0 ? { background: '#fff7ed', borderLeft: '3px solid #f59e0b' } : {}),
            }}>
                <Modal.Title style={{ fontSize: '0.9rem', fontWeight: 600 }}>
                    {nestLevel > 0 && <span style={{ fontSize: '0.65rem', color: '#b45309', fontWeight: 700, marginRight: 6 }}>NESTED ({nestLevel})</span>}
                    {title ?? (paramName ? `Set: ${paramName}` : 'Set Parameter')}
                </Modal.Title>
            </Modal.Header>

            <Modal.Body style={{ padding: '12px 14px' }}>
                {/* Tab switcher (row 1) */}
                <div className="d-flex gap-1 mb-3">
                    {tabDefs.map(t => {
                        const active = tab === t.key;
                        const colors = tabColor(t.key);
                        return (
                            <button
                                key={t.key}
                                onClick={() => t.available && setTab(t.key)}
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
                                }}>
                                {t.label}
                            </button>
                        );
                    })}
                </div>

                {/* New / Link / Copy mode row (row 2) — "New" selected by default */}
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
                                {configStore.configs.filter(c => !isSeqItem(c.value)).map(c => (
                                    <option key={c.id} value={c.id}>{c.label}</option>
                                ))}
                            </Form.Select>
                        )}
                    </div>
                </div>

                {/* ── Randomizer form ───────────────────────────────────────── */}
                {tab === 'rand' && hasRandomizers && (
                    <>
                        <RandomizerPicker
                            value={randValue}
                            onChange={v => setRandValue(v as RandomizerValue)}
                            randomizersData={randomizersData}
                            parentParamType={paramType}
                            parentDefaultValue={paramDefault}
                            parentParamName={paramName}
                        />
                        {enableChannels && randomChannels.length > 0 && (
                            <Form.Group className="mt-2">
                                <Form.Label className="mb-1" style={{ fontSize: '0.8rem' }}>Use existing channel</Form.Label>
                                <Form.Select size="sm" value={existingChannelId}
                                    onChange={e => { setExistingChannelId(e.target.value); if (e.target.value) setSaveAsChannel(false); }}>
                                    <option value="">— none, use a fresh value —</option>
                                    {randomChannels.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                                </Form.Select>
                            </Form.Group>
                        )}
                        {enableChannels && !existingChannelId && (
                            <Form.Group className="mt-2 d-flex align-items-center gap-2">
                                <Form.Check type="checkbox" id="save-as-channel-check"
                                    label="Save as reusable channel"
                                    checked={saveAsChannel}
                                    onChange={e => setSaveAsChannel(e.target.checked)} />
                                {saveAsChannel && (
                                    <Form.Control size="sm" style={{ maxWidth: '220px' }}
                                        placeholder={`Channel Random ${Object.keys(existingChannels).length + 1}`}
                                        value={channelName}
                                        onChange={e => setChannelName(e.target.value)} />
                                )}
                            </Form.Group>
                        )}
                    </>
                )}

                {/* ── Reactive form ─────────────────────────────────────────── */}
                {tab === 'reactive' && (
                    <>
                        <ReactivePicker value={reactiveValue} onChange={setReactiveValue} imageLayers={resolvedImageLayers} shapeLayers={resolvedShapeLayers} />
                        {enableChannels && reactiveChannels.length > 0 && (
                            <Form.Group className="mt-2">
                                <Form.Label className="mb-1" style={{ fontSize: '0.8rem' }}>Use existing channel</Form.Label>
                                <Form.Select size="sm" value={existingReactiveChannelId}
                                    onChange={e => { setExistingReactiveChannelId(e.target.value); if (e.target.value) setSaveReactiveAsChannel(false); }}>
                                    <option value="">— none, use a fresh value —</option>
                                    {reactiveChannels.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                                </Form.Select>
                            </Form.Group>
                        )}
                        {enableChannels && !existingReactiveChannelId && (
                            <Form.Group className="mt-2 d-flex align-items-center gap-2">
                                <Form.Check type="checkbox" id="save-reactive-as-channel-check"
                                    label="Save as reusable channel"
                                    checked={saveReactiveAsChannel}
                                    onChange={e => setSaveReactiveAsChannel(e.target.checked)} />
                                {saveReactiveAsChannel && (
                                    <Form.Control size="sm" style={{ maxWidth: '220px' }}
                                        placeholder={`Channel Reactive ${Object.keys(existingChannels).length + 1}`}
                                        value={reactiveChannelName}
                                        onChange={e => setReactiveChannelName(e.target.value)} />
                                )}
                            </Form.Group>
                        )}
                    </>
                )}

                {/* ── Calculation form ─────────────────────────────────────── */}
                {tab === 'calc' && (
                    <CalcPicker value={calcValue} onChange={setCalcValue}
                        randomizersData={randomizersData} paramInfo={paramInfo}
                        moduleName={moduleName} imageLayers={resolvedImageLayers}
                        shapeLayers={resolvedShapeLayers} nestLevel={nestLevel} />
                )}
            </Modal.Body>

            <Modal.Footer style={{ padding: '6px 14px', borderTop: '1px solid #dee2e6' }}>
                <Button size="sm" variant="outline-secondary" onClick={onHide}>Cancel</Button>
                <Button size="sm" variant="primary" onClick={handleCommit} disabled={!canCommit}>
                    {isLinkMode ? 'Set All' : 'Set'}
                </Button>
            </Modal.Footer>
        </Modal>
    );
}
