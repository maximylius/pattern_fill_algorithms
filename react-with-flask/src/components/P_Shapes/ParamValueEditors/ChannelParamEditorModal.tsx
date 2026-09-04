import { useState, useEffect, useContext } from 'react';
import { Modal, Button, Form, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { MdInfoOutline } from 'react-icons/md';
import { RandomizerPicker } from '../SmartShape/SmartShapeForm';
import { ReactivePicker } from './ReactivePicker';
import { CalcPicker } from './CalcPicker';
import { defaultReactiveValue, REACTIVE_REL_LABELS, ReactiveLayersContext, type ReactiveValue, type LayerOption } from '../../../reactiveHelpers';
import { defaultCalculationValue, type CalculationValue } from '../../../calcHelpers';
import { pickBestRandomizer, isChannelBoundValue, type RandomizerValue, type RandomizersData, type ParamInfo, type ChannelBoundValue } from '../../../parameterHelpers';
import { useEditorStore } from '../../../stores/editorStore';
import type { AnyChannel, ChannelKind, ManualChannel, OptimizingChannel, RandomChannel, ReactiveChannel, CalcChannel } from '../../../types';

// ---------------------------------------------------------------------------
// ChannelParamEditorModal -- ROADMAP #41's channel-first redesign. Every dynamic value IS a
// channel (there's no "private, unshared" dynamic value anymore) -- so the modal's own first
// question is always "which channel" (New / Use / Copy), never "what kind of value." The kind
// picker only shows up inside New/Copy, as a sub-choice for what to build. Bottom half is always
// this PARAM's own interpretation of whichever channel got picked (start_val/factor/easing_fun/
// easing_kwargs/default/res_order) -- genuinely new UI, replacing the hardcoded identity defaults
// every earlier channel-binding path silently used.
//
// Replaces ParamEditorModal's old configStore Link/Copy mechanism for the ONE consumer that
// actually uses channels today (SmartShapeForm.tsx) -- the other 3 ParamEditorModal consumers
// (ChainModulesPanel x2, ListItemEditorModal, CalcPicker's own nested-value editor) still use the
// original modal/configStore untouched, since channel support there is explicitly out of scope
// for now (see ParamEditorModal's enableChannels prop).
// ---------------------------------------------------------------------------

const KIND_LABELS: { kind: ChannelKind; label: string; color: string }[] = [
    { kind: 'random', label: 'Random', color: '#7c3aed' },
    { kind: 'reactive', label: 'Reactive', color: '#0f766e' },
    { kind: 'calc', label: 'Calc', color: '#495057' },
    { kind: 'manual', label: 'Manual', color: '#be185d' },
    { kind: 'optimizing', label: 'Optimizing', color: '#b45309' },
];

const EASING_OPTIONS = ['none', 'linear', 'ease_in_quad', 'ease_out_quad', 'ease_in_out_sine'];

function channelSummary(channel: AnyChannel): string {
    if (channel.kind === 'random') return (channel as RandomChannel).distribution.__type__?.replace(/^Randomizer/, '') ?? 'random';
    if (channel.kind === 'reactive') { const c = channel as ReactiveChannel; return `${c.source.rel}/${c.source.subtype}`; }
    if (channel.kind === 'manual') { const c = channel as ManualChannel; return `${c.min} – ${c.max}`; }
    if (channel.kind === 'calc') { const c = channel as CalcChannel; return c.calculation.expr || `${c.calculation.tokens.length} token(s)`; }
    const c = channel as OptimizingChannel;
    return `${c.mode} [${c.bounds[0]}, ${c.bounds[1]}]`;
}

export type ChannelParamEditorModalProps = {
    show: boolean;
    onHide: () => void;
    onCommit: (v: ChannelBoundValue) => void;
    value?: unknown;
    randomizersData?: RandomizersData;
    paramInfo?: ParamInfo;
    paramType?: string;
    paramDefault?: unknown;
    paramName?: string;
    moduleName?: string;
    imageLayers?: LayerOption[];
    shapeLayers?: LayerOption[];
};

export default function ChannelParamEditorModal({
    show, onHide, onCommit, value, randomizersData = {}, paramInfo, paramType, paramDefault,
    paramName, moduleName, imageLayers, shapeLayers,
}: ChannelParamEditorModalProps) {
    // Several call sites (SmartShapeForm.tsx's InputWithRandom/DynamicNumberInput -- the "+ Add
    // Dynamic" affordance on ordinary numeric/tuple params) never passed `imageLayers`/
    // `shapeLayers` explicitly, so a Reactive/Pixel Image relation always showed "No image
    // layers" even with real ones loaded -- every OTHER dynamic-value entry point already had
    // them (either passed directly, or via this same context fallback, see
    // ListItemEditorModal.tsx's `resolvedImageLayers`). Falling back to `ReactiveLayersContext`
    // here fixes it at the one shared choke point instead of patching each caller individually.
    const layersCtx = useContext(ReactiveLayersContext);
    const resolvedImageLayers = imageLayers && imageLayers.length > 0 ? imageLayers : layersCtx.imageLayers;
    const resolvedShapeLayers = shapeLayers && shapeLayers.length > 0 ? shapeLayers : layersCtx.shapeLayers;
    const channels = useEditorStore(s => s.channels);
    const addChannel = useEditorStore(s => s.addChannel);
    const channelList = Object.values(channels);
    const randTypes = Object.keys(randomizersData);

    const [mode, setMode] = useState<'new' | 'use' | 'copy'>('new');
    const [draftKind, setDraftKind] = useState<ChannelKind>('random');
    const [name, setName] = useState('');
    const [selectedId, setSelectedId] = useState('');

    const [randDraft, setRandDraft] = useState<RandomizerValue | null>(null);
    const [reactiveDraft, setReactiveDraft] = useState<ReactiveValue>(() => defaultReactiveValue(Object.keys(REACTIVE_REL_LABELS)[0]));
    const [calcDraft, setCalcDraft] = useState<CalculationValue>(defaultCalculationValue);
    const [manualDraft, setManualDraft] = useState({ value: '0.5', min: '0', max: '1' });
    const [optDraft, setOptDraft] = useState({ lo: '0', hi: '1', maxIter: '10', mode: 'minimize' as OptimizingChannel['mode'], objective: 'area', target: '0' });

    // Bottom half -- this param's own interpretation of whichever channel is selected/created.
    const [startVal, setStartVal] = useState('0');
    const [factor, setFactor] = useState('1');
    const [easingFun, setEasingFun] = useState('none');
    const [lowerbound, setLowerbound] = useState('0');
    const [upperbound, setUpperbound] = useState('1');
    const [defaultVal, setDefaultVal] = useState('0.5');
    const [resOrder, setResOrder] = useState('1');

    useEffect(() => {
        if (!show) return;
        if (isChannelBoundValue(value)) {
            const channel = channels[value.channelId];
            setMode('use');
            setSelectedId(value.channelId);
            if (channel) setDraftKind(channel.kind);
            setStartVal(String(value.start_val));
            setFactor(String(value.factor));
            setEasingFun(value.easing_fun);
            setLowerbound(String(value.easing_kwargs?.lowerbound ?? 0));
            setUpperbound(String(value.easing_kwargs?.upperbound ?? 1));
            setDefaultVal(String(value.default ?? 0.5));
            setResOrder(String(value.res_order ?? 1));
        } else {
            setMode('new');
            const bestType = randTypes.length > 0 ? pickBestRandomizer(paramInfo, randTypes) : '';
            setDraftKind('random');
            if (bestType) setRandDraft({ __type__: bestType });
            setSelectedId('');
            setName('');
            setStartVal('0'); setFactor('1'); setEasingFun('none');
            setLowerbound('0'); setUpperbound('1'); setDefaultVal('0.5'); setResOrder('1');
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [show]);

    // When switching into 'use'/'copy' and picking an existing channel, mirror its content into
    // the relevant draft (read-only display for 'use', editable starting point for 'copy').
    const applySelectedChannel = (id: string) => {
        setSelectedId(id);
        const channel = channels[id];
        if (!channel) return;
        setDraftKind(channel.kind);
        if (channel.kind === 'random') setRandDraft(channel.distribution);
        else if (channel.kind === 'reactive') setReactiveDraft({ __reactive__: true, ...channel.source } as ReactiveValue);
        else if (channel.kind === 'calc') setCalcDraft(channel.calculation as CalculationValue);
        else if (channel.kind === 'manual') setManualDraft({ value: String(channel.value), min: String(channel.min), max: String(channel.max) });
        else if (channel.kind === 'optimizing') setOptDraft({ lo: String(channel.bounds[0]), hi: String(channel.bounds[1]), maxIter: String(channel.max_iter), mode: channel.mode, objective: channel.objectiveExpr, target: String(channel.target ?? 0) });
    };

    const buildDraftChannel = (id: string, channelName: string): AnyChannel => {
        if (draftKind === 'random') return { id, name: channelName, kind: 'random', distribution: randDraft ?? { __type__: randTypes[0] ?? 'RandomizerUniform' } };
        if (draftKind === 'reactive') { const { __reactive__: _r, ...src } = reactiveDraft as ReactiveValue & { __reactive__?: true }; void _r; return { id, name: channelName, kind: 'reactive', source: src as ReactiveChannel['source'] }; }
        if (draftKind === 'calc') return { id, name: channelName, kind: 'calc', calculation: calcDraft as CalcChannel['calculation'] };
        if (draftKind === 'manual') {
            const v = Number(manualDraft.value) || 0;
            return { id, name: channelName, kind: 'manual', value: v, min: Number(manualDraft.min) || 0, max: Number(manualDraft.max) || 1, default: v };
        }
        return {
            id, name: channelName, kind: 'optimizing',
            bounds: [Number(optDraft.lo) || 0, Number(optDraft.hi) || 1], max_iter: Math.max(1, Number(optDraft.maxIter) || 10),
            mode: optDraft.mode, objectiveExpr: optDraft.objective || 'area',
            target: optDraft.mode === 'min_abs_diff' ? Number(optDraft.target) || 0 : undefined, referenceShapeIds: [],
        };
    };

    const canCommit = mode === 'use' ? !!selectedId : (draftKind !== 'random' || !!randDraft);

    const handleCommit = () => {
        let channelId: string;
        if (mode === 'use') {
            if (!selectedId) return;
            channelId = selectedId;
        } else {
            channelId = `ch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            const channelName = name.trim() || `Channel ${draftKind[0].toUpperCase()}${draftKind.slice(1)} ${channelList.length + 1}`;
            addChannel(buildDraftChannel(channelId, channelName));
        }
        onCommit({
            __channelBinding__: true, channelId,
            start_val: Number(startVal) || 0, factor: Number(factor) || 1, easing_fun: easingFun,
            easing_kwargs: { lowerbound: Number(lowerbound) || 0, upperbound: Number(upperbound) || 1 },
            default: draftKind === 'reactive' ? (Number(defaultVal) || 0) : undefined,
            res_order: Number(resOrder) || 1,
        });
        onHide();
    };

    return (
        <Modal show={show} onHide={onHide} centered size="lg">
            <Modal.Header closeButton>
                <Modal.Title style={{ fontSize: '1rem' }}>{paramName ?? 'Value'} — Channel</Modal.Title>
            </Modal.Header>
            <Modal.Body>
                {/* ── Top half: which channel ─────────────────────────────────── */}
                <div className="d-flex gap-1 mb-2">
                    {(['new', 'use', 'copy'] as const).map(m => (
                        <button key={m} onClick={() => setMode(m)}
                            className={`btn btn-sm ${mode === m ? 'btn-primary' : 'btn-outline-secondary'}`}>
                            {m === 'new' ? 'New' : m === 'use' ? 'Use' : 'Copy'}
                        </button>
                    ))}
                </div>

                {mode !== 'new' && (
                    <Form.Group className="mb-2">
                        <Form.Label className="mb-1" style={{ fontSize: '0.8rem' }}>Existing channel</Form.Label>
                        <Form.Select size="sm" value={selectedId} onChange={e => applySelectedChannel(e.target.value)}>
                            <option value="">— pick one —</option>
                            {channelList.map(c => <option key={c.id} value={c.id}>{c.name} ({c.kind})</option>)}
                        </Form.Select>
                    </Form.Group>
                )}

                {mode === 'use' && selectedId && channels[selectedId] && (
                    <div className="text-muted border rounded p-2 mb-2" style={{ fontSize: '0.75rem' }}>
                        {channelSummary(channels[selectedId])}
                        <div className="mt-1" style={{ fontSize: '0.7rem' }}>
                            To change this channel's own settings, edit it in the Channels tab — this only sets how <em>this field</em> reads it (below).
                        </div>
                    </div>
                )}

                {mode !== 'use' && (
                    <>
                        {mode === 'new' && (
                            <div className="d-flex gap-1 mb-2 flex-wrap">
                                {KIND_LABELS.map(k => (
                                    <button key={k.kind} onClick={() => setDraftKind(k.kind)}
                                        className="btn btn-sm"
                                        style={{ background: draftKind === k.kind ? k.color : 'transparent', color: draftKind === k.kind ? '#fff' : k.color, border: `1px solid ${k.color}` }}>
                                        {k.label}
                                    </button>
                                ))}
                            </div>
                        )}
                        {draftKind === 'random' && randTypes.length > 0 && (
                            <RandomizerPicker value={randDraft} onChange={v => setRandDraft(v as RandomizerValue)} randomizersData={randomizersData}
                                parentParamType={paramType} parentDefaultValue={paramDefault} parentParamName={paramName} />
                        )}
                        {draftKind === 'reactive' && (
                            <ReactivePicker value={reactiveDraft} onChange={setReactiveDraft} imageLayers={resolvedImageLayers} shapeLayers={resolvedShapeLayers} />
                        )}
                        {draftKind === 'calc' && (
                            <CalcPicker value={calcDraft} onChange={setCalcDraft} randomizersData={randomizersData} paramInfo={paramInfo}
                                moduleName={moduleName} imageLayers={resolvedImageLayers} shapeLayers={resolvedShapeLayers} />
                        )}
                        {draftKind === 'manual' && (
                            <div className="d-flex gap-2 mb-2">
                                <Form.Control size="sm" type="number" placeholder="value" value={manualDraft.value} onChange={e => setManualDraft(d => ({ ...d, value: e.target.value }))} />
                                <Form.Control size="sm" type="number" placeholder="min" value={manualDraft.min} onChange={e => setManualDraft(d => ({ ...d, min: e.target.value }))} />
                                <Form.Control size="sm" type="number" placeholder="max" value={manualDraft.max} onChange={e => setManualDraft(d => ({ ...d, max: e.target.value }))} />
                            </div>
                        )}
                        {draftKind === 'optimizing' && (
                            <div className="mb-2">
                                {/* ROADMAP: these three (plus Objective expression below) had no
                                    persistent label -- only a placeholder that vanishes once a
                                    value is typed, leaving three bare "0 / 1 / 10"-style number
                                    fields with no way to tell which is which. Labeled the same way
                                    "How this field reads it" below already does. */}
                                <div className="d-flex gap-2 mb-1">
                                    <Form.Group>
                                        <Form.Label style={{ fontSize: '0.72rem' }} className="mb-0">Min</Form.Label>
                                        <Form.Control size="sm" type="number" value={optDraft.lo} onChange={e => setOptDraft(d => ({ ...d, lo: e.target.value }))} />
                                    </Form.Group>
                                    <Form.Group>
                                        <Form.Label style={{ fontSize: '0.72rem' }} className="mb-0">Max</Form.Label>
                                        <Form.Control size="sm" type="number" value={optDraft.hi} onChange={e => setOptDraft(d => ({ ...d, hi: e.target.value }))} />
                                    </Form.Group>
                                    <Form.Group>
                                        <Form.Label style={{ fontSize: '0.72rem' }} className="mb-0">Iterations</Form.Label>
                                        <Form.Control size="sm" type="number" value={optDraft.maxIter} onChange={e => setOptDraft(d => ({ ...d, maxIter: e.target.value }))} />
                                    </Form.Group>
                                </div>
                                <div className="d-flex gap-2 mb-1">
                                    <Form.Group style={{ flex: 1 }}>
                                        <Form.Label style={{ fontSize: '0.72rem' }} className="mb-0">Mode</Form.Label>
                                        <Form.Select size="sm" value={optDraft.mode} onChange={e => setOptDraft(d => ({ ...d, mode: e.target.value as typeof d.mode }))}>
                                            <option value="minimize">minimize</option>
                                            <option value="maximize">maximize</option>
                                            <option value="min_abs_diff">min abs diff to target</option>
                                        </Form.Select>
                                    </Form.Group>
                                    {optDraft.mode === 'min_abs_diff' && (
                                        <Form.Group>
                                            <Form.Label style={{ fontSize: '0.72rem' }} className="mb-0">Target</Form.Label>
                                            <Form.Control size="sm" type="number" value={optDraft.target} onChange={e => setOptDraft(d => ({ ...d, target: e.target.value }))} />
                                        </Form.Group>
                                    )}
                                </div>
                                <Form.Group>
                                    <Form.Label style={{ fontSize: '0.72rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }} className="mb-0">
                                        Objective expression
                                        <OverlayTrigger placement="right" overlay={
                                            <Tooltip style={{ maxWidth: '20rem' }}>
                                                <div className="text-start">
                                                    A math expression the search tries to minimize/maximize/match, evaluated
                                                    against the CANDIDATE geometry each trial produces. Available inside it:
                                                    <div className="mt-1"><code>area</code>, <code>perimeter</code>,{' '}
                                                        <code>bbox_w</code>, <code>bbox_h</code></div>
                                                    <div className="mt-1">Functions: <code>sin</code>, <code>cos</code>,{' '}
                                                        <code>tan</code>, <code>log</code>, <code>exp</code>, <code>round</code></div>
                                                    <div className="mt-1" style={{ opacity: 0.8 }}>
                                                        Comparing against a reference shape (e.g. "distance to this shape's
                                                        centroid") isn't wired up in this UI yet, even though the field exists
                                                        on the channel.
                                                    </div>
                                                </div>
                                            </Tooltip>
                                        }>
                                            <span style={{ display: 'inline-flex', cursor: 'help' }}>
                                                <MdInfoOutline size={12} color="#888" />
                                            </span>
                                        </OverlayTrigger>
                                    </Form.Label>
                                    <Form.Control size="sm" placeholder="e.g. area" value={optDraft.objective} onChange={e => setOptDraft(d => ({ ...d, objective: e.target.value }))} />
                                </Form.Group>
                            </div>
                        )}
                        <Form.Control size="sm" className="mb-2" placeholder={`Channel name (e.g. "Channel ${draftKind}")`}
                            value={name} onChange={e => setName(e.target.value)} />
                    </>
                )}

                {/* ── Bottom half: how THIS field reads the channel ───────────────── */}
                <hr />
                <div className="mb-1" style={{ fontSize: '0.8rem', fontWeight: 600 }}>How this field reads it</div>
                <div className="d-flex gap-2 mb-2">
                    <Form.Group>
                        <Form.Label style={{ fontSize: '0.72rem' }} className="mb-0">Start value</Form.Label>
                        <Form.Control size="sm" type="number" value={startVal} onChange={e => setStartVal(e.target.value)} />
                    </Form.Group>
                    <Form.Group>
                        <Form.Label style={{ fontSize: '0.72rem' }} className="mb-0">Factor</Form.Label>
                        <Form.Control size="sm" type="number" value={factor} onChange={e => setFactor(e.target.value)} />
                    </Form.Group>
                    <Form.Group>
                        <Form.Label style={{ fontSize: '0.72rem' }} className="mb-0">Easing</Form.Label>
                        <Form.Select size="sm" value={easingFun} onChange={e => setEasingFun(e.target.value)}>
                            {EASING_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
                        </Form.Select>
                    </Form.Group>
                    {easingFun !== 'none' && (
                        <>
                            <Form.Group>
                                <Form.Label style={{ fontSize: '0.72rem' }} className="mb-0">Lower bound</Form.Label>
                                <Form.Control size="sm" type="number" value={lowerbound} onChange={e => setLowerbound(e.target.value)} />
                            </Form.Group>
                            <Form.Group>
                                <Form.Label style={{ fontSize: '0.72rem' }} className="mb-0">Upper bound</Form.Label>
                                <Form.Control size="sm" type="number" value={upperbound} onChange={e => setUpperbound(e.target.value)} />
                            </Form.Group>
                        </>
                    )}
                    {draftKind === 'reactive' && (
                        <Form.Group>
                            <Form.Label style={{ fontSize: '0.72rem' }} className="mb-0">Default (on miss)</Form.Label>
                            <Form.Control size="sm" type="number" value={defaultVal} onChange={e => setDefaultVal(e.target.value)} />
                        </Form.Group>
                    )}
                    <Form.Group>
                        <Form.Label style={{ fontSize: '0.72rem' }} className="mb-0">Res. order</Form.Label>
                        <Form.Control size="sm" type="number" value={resOrder} onChange={e => setResOrder(e.target.value)} />
                    </Form.Group>
                </div>
            </Modal.Body>
            <Modal.Footer style={{ padding: '6px 14px' }}>
                <Button size="sm" variant="outline-secondary" onClick={onHide}>Cancel</Button>
                <Button size="sm" variant="primary" onClick={handleCommit} disabled={!canCommit}>Set</Button>
            </Modal.Footer>
        </Modal>
    );
}
