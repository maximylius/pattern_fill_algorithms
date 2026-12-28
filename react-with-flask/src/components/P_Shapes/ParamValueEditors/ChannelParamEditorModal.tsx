import { useState, useEffect, useContext, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Dialog } from '../../ui/Dialog';
import { GlassButton } from '../GlassForm/GlassButton';
import { ConfirmButton, CancelButton } from '../GlassForm/ConfirmCancelButtons';
import { PanelChoice } from '../GlassForm/PanelChoice';
import { TokenListInput } from '../GlassForm/TokenListInput';
import { GlassParamRow } from '../GlassForm/GlassParamRow';
import { GlassInput, GlassSelect, GlassCheck } from '../GlassForm/GlassInput';
import { Tip } from '../../ui/Tooltip';
import { MdInfoOutline } from 'react-icons/md';
import { TbPlus, TbLink, TbPencil, TbCopy } from 'react-icons/tb';
import { ChannelGlyph, CHANNEL_KIND_NAME } from '../SmartShape/dynamicGlyphs';

/** Shared "label above one control" column -- react-bootstrap's `Form.Group`+`Form.Label` pair,
 *  used throughout this modal's several side-by-side field rows (unlike ReactivePicker's
 *  label-LEFT-of-control `GlassParamRow`, these lay out multiple labeled fields in one flex row,
 *  so a stacked label fits better here). */
/** One labelled row: the name on the left, its input on the right (same row layout as the parameter rows of the other panels). */
function LabeledRow({ label, children }: { label: string; children: ReactNode }) {
    return (
        <GlassParamRow>
            <span className="glass-param-row-label" style={{ minWidth: '5.5rem' }}>{label}</span>
            <div className="glass-param-row-control">{children}</div>
        </GlassParamRow>
    );
}

function FieldGroup({ label, children, style }: { label?: ReactNode; children: ReactNode; style?: CSSProperties }) {
    return (
        <div style={style}>
            {label && <label style={{ fontSize: '0.72rem', display: 'block', marginBottom: '2px' }}>{label}</label>}
            {children}
        </div>
    );
}
import { RandomizerPicker } from '../SmartShape/SmartShapeForm';
import { ReactivePicker } from './ReactivePicker';
import { CalcPicker, FUNCTIONS } from './CalcPicker';
import { defaultReactiveValue, REACTIVE_REL_LABELS, ReactiveLayersContext, type ReactiveValue, type LayerOption } from '../../../reactiveHelpers';
import { defaultCalculationValue, parseExprToTokens, type CalculationValue } from '../../../calcHelpers';
import ReactiveValuesPreview from './ReactiveValuesPreview';
import type { ImageLayerOption } from '../LatticePattern/CreatePatternPanel';
import { pickBestRandomizer, isChannelBoundValue, constraintsToInputProps, type RandomizerValue, type RandomizersData, type ParamInfo, type ChannelBoundValue } from '../../../parameterHelpers';
import { useEditorStore } from '../../../stores/editorStore';
import { channelDependentShapeIds } from '../Channels/channelDependents';
import { describeManual, manualKind, snapManualValue, type ManualKind } from '../Channels/manualAdmissible';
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

const KIND_TITLES: Record<ChannelKind, string> = { random: 'Random', reactive: 'Reactive', calc: 'Calc', manual: 'Manual', optimizing: 'Optimizing' };
const KIND_LABELS: { kind: ChannelKind; label: string; hint: string }[] = [
    { kind: 'random', label: 'Rand', hint: 'A random value, drawn from a distribution.' },
    { kind: 'reactive', label: 'React', hint: 'Read from the drawing: an image layer, an index, a shape.' },
    { kind: 'calc', label: 'Calc', hint: 'A calculation, which can use other channels.' },
    { kind: 'manual', label: 'Manual', hint: 'A slider you set yourself.' },
    { kind: 'optimizing', label: 'Opt', hint: 'Searched for: the value that best meets an objective.' },
];

const EASING_OPTIONS = ['none', 'linear', 'ease_in_quad', 'ease_out_quad', 'ease_in_out_sine'];

function channelSummary(channel: AnyChannel): string {
    if (channel.kind === 'random') return (channel as RandomChannel).distribution.__type__?.replace(/^Randomizer/, '') ?? 'random';
    if (channel.kind === 'reactive') { const c = channel as ReactiveChannel; return `${c.source.rel}/${c.source.subtype}`; }
    if (channel.kind === 'manual') return describeManual(channel as ManualChannel);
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
    /** The field is one entry of a list parameter: a random channel can then stand for several values (n). */
    listElement?: boolean;
    moduleName?: string;
    imageLayers?: LayerOption[];
    shapeLayers?: LayerOption[];
    /** ROADMAP ("currently our channels are a modal. lets instead insert the contents below the
     *  input field ... where it is used"): 'modal' (default) keeps the original popup `Dialog` for
     *  every pre-existing call site; 'inline' renders the exact same body/state/logic in a plain
     *  bordered panel instead -- meant to sit directly under whatever triggered it (e.g. "+ Add
     *  Dynamic") rather than floating over the whole screen. Nothing about the state machine
     *  differs between the two, only the outer chrome. */
    variant?: 'modal' | 'inline';
};

/** Start value / Factor that map a reactive input's 0..1 onto a numeric field's own range: its min..max when both are known, else min..default (min 0 when there is
 *  none). Null for a field that is not a plain number. */
function reactiveRangeFor(info: ParamInfo | undefined): { start: number; factor: number } | null {
    if (!info || (info.type !== 'int' && info.type !== 'float')) return null;
    const cp = constraintsToInputProps(info.constraints);
    const lo = typeof cp.min === 'number' ? cp.min : 0;
    const d = typeof info.default === 'number' ? info.default : null;
    const hi = typeof cp.max === 'number' ? cp.max : (d !== null && d > lo ? d : lo + 1);
    return { start: lo, factor: Math.max(hi - lo, info.type === 'int' ? 1 : 1e-6) };
}

export default function ChannelParamEditorModal({
    show, onHide, onCommit, value, randomizersData = {}, paramInfo, paramType, paramDefault,
    paramName, moduleName, imageLayers, shapeLayers, variant = 'modal', listElement = false,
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
    const updateChannel = useEditorStore(s => s.updateChannel);
    const channelList = Object.values(channels).filter(c => !c.local);
    const randTypes = Object.keys(randomizersData);
    // ROADMAP ("Optimizing channel's reference-shape comparison is fully stubbed"): every shape
    // across every layer, for the reference-shape picker below -- read straight off the store
    // (already imported here for `channels`) rather than threading a new prop through every one
    // of this modal's several call sites (SmartShapeForm.tsx, ChainModulesPanel.tsx x2,
    // ChannelsPanel.tsx), since the shape data already lives there project-wide.
    const shapesPerLayer = useEditorStore(s => s.shapesPerLayer);
    const allShapeEntries = Object.values(shapesPerLayer).flatMap(dict => Object.entries(dict));

    const [mode, setMode] = useState<'new' | 'use' | 'copy' | 'edit'>('new');
    const [draftKind, setDraftKind] = useState<ChannelKind>('random');
    const [name, setName] = useState('');
    const [selectedId, setSelectedId] = useState('');

    const [randDraft, setRandDraft] = useState<RandomizerValue | null>(null);
    const [reactiveDraft, setReactiveDraft] = useState<ReactiveValue>(() => defaultReactiveValue(Object.keys(REACTIVE_REL_LABELS)[0]));
    const [calcDraft, setCalcDraft] = useState<CalculationValue>(defaultCalculationValue);
    const [manualDraft, setManualDraft] = useState({ value: '5', min: '0', max: '10', kind: 'step' as ManualKind, step: '1', values: [] as string[], choices: [] as string[] });
    const [optDraft, setOptDraft] = useState({ lo: '0', hi: '1', maxIter: '10', mode: 'minimize' as OptimizingChannel['mode'], objective: 'area', target: '0', referenceShapeIds: [] as string[] });
    // Objective expression is a plain string on the wire/backend (`_eval_objective` evals it
    // through the exact same SAFE_FUNCTIONS-namespaced mechanism Calculation.evaluate() does --
    // see channels.py), but authored here via CalcPicker's structured token editor instead of
    // free text ("if its a calc field than it shall receive the calc input style" -- direct ask).
    // `objCalcValue` is the token-editor's own state; `optDraft.objective` (the string sent to the
    // backend) is derived from it on every change via `v.expr`.
    const [objCalcValue, setObjCalcValue] = useState<CalculationValue>(() => ({
        __calculation__: true, tokens: parseExprToTokens('area', FUNCTIONS), expr: 'area',
    }));

    // Bottom half -- this param's own interpretation of whichever channel is selected/created.
    const [startVal, setStartVal] = useState('0');
    const [factor, setFactor] = useState('1');
    const [easingFun, setEasingFun] = useState('none');
    const [lowerbound, setLowerbound] = useState('0');
    const [upperbound, setUpperbound] = useState('1');
    const [defaultVal, setDefaultVal] = useState('0.5');
    const [resOrder, setResOrder] = useState('1');
    // List entries only: how many values the field stands for (random channel: independent draws).
    const [count, setCount] = useState('1');
    // The texts / numbers the field may take (a choice parameter): offered to a manual channel as its starting list.
    const choiceOptions = (paramInfo?.element_options ?? []) as unknown[];
    const prepopulatedRef = useRef(false);
    // A reactive input reads as 0..1; for a whole-number or ranged field that must be mapped onto the field's own range, or every cell gets 0 / 1 (an `n` of 1
    // everywhere). A new reactive binding therefore starts with Start value / Factor spanning the field's range, until the user types their own.
    const rangeTouchedRef = useRef(false);
    useEffect(() => {
        if (!show || mode !== 'new' || draftKind !== 'reactive' || rangeTouchedRef.current) return;
        const r = reactiveRangeFor(paramInfo);
        if (r) { setStartVal(String(r.start)); setFactor(String(r.factor)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seeds on opening / switching to reactive only
    }, [show, mode, draftKind]);

    useEffect(() => {
        if (!show) return;
        rangeTouchedRef.current = false;
        if (isChannelBoundValue(value)) {
            const channel = channels[value.channelId];
            // Opening a field bound to a channel: a channel only this field (or one shape) uses is edited in place right away; a shared one
            // is only read ('use'), so a tweak cannot change other fields by surprise.
            const editInPlace = !!channel && channelDependentShapeIds(shapesPerLayer, value.channelId).length <= 1;
            setMode(editInPlace ? 'edit' : 'use');
            setSelectedId(value.channelId);
            if (channel) setDraftKind(channel.kind);
            if (editInPlace && channel) { applySelectedChannel(value.channelId); setName(channel.name); }
            setStartVal(String(value.start_val));
            setFactor(String(value.factor));
            setEasingFun(value.easing_fun);
            setLowerbound(String(value.easing_kwargs?.lowerbound ?? 0));
            setUpperbound(String(value.easing_kwargs?.upperbound ?? 1));
            setDefaultVal(String(value.default ?? 0.5));
            setResOrder(String(value.res_order ?? 1));
            setCount(String(value.n ?? 1));
        } else {
            setCount('1');
            setMode('new');
            const bestType = randTypes.length > 0 ? pickBestRandomizer(paramInfo, randTypes) : '';
            setDraftKind('random');
            // A choice parameter: the choice randomizer starts with every choice.
            const options = (paramInfo?.element_options ?? []) as unknown[];
            if (bestType) setRandDraft({ __type__: bestType, ...(bestType === 'RandomizerChoice' && options.length > 0 ? { choices: options } : {}) });
            setSelectedId('');
            setName('');
            setStartVal('0'); setFactor('1'); setEasingFun('none');
            setLowerbound('0'); setUpperbound('1'); setDefaultVal('0.5'); setResOrder('1');
            setObjCalcValue({ __calculation__: true, tokens: parseExprToTokens('area', FUNCTIONS), expr: 'area' });
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [show]);

    // A choice parameter (a fixed set of texts / numbers): a new manual channel starts with every choice listed; the user takes out what they
    // do not want (backspace or the x of a chip). Once per opening, so a deleted entry does not come back.
    useEffect(() => { if (!show) prepopulatedRef.current = false; }, [show]);
    useEffect(() => {
        if (!show || mode === 'edit' || mode === 'use' || draftKind !== 'manual' || choiceOptions.length === 0 || prepopulatedRef.current) return;
        prepopulatedRef.current = true;
        const allNumbers = choiceOptions.every(o => typeof o === 'number');
        setManualDraft(d => (d.choices.length > 0 || d.values.length > 0) ? d : {
            ...d, kind: allNumbers ? 'values' : 'choices',
            choices: allNumbers ? [] : choiceOptions.map(String), values: allNumbers ? choiceOptions.map(String) : [],
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [show, mode, draftKind]);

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
        else if (channel.kind === 'manual') setManualDraft(d => ({ ...d, value: String(channel.value), min: String(channel.min), max: String(channel.max), kind: manualKind(channel), step: String(channel.step ?? d.step), values: channel.values ? channel.values.map(String) : d.values, choices: channel.choices ? [...channel.choices] : d.choices }));
        else if (channel.kind === 'optimizing') {
            setOptDraft({ lo: String(channel.bounds[0]), hi: String(channel.bounds[1]), maxIter: String(channel.max_iter), mode: channel.mode, objective: channel.objectiveExpr, target: String(channel.target ?? 0), referenceShapeIds: channel.referenceShapeIds ?? [] });
            setObjCalcValue({ __calculation__: true, tokens: parseExprToTokens(channel.objectiveExpr, FUNCTIONS), expr: channel.objectiveExpr });
        }
    };

    const buildDraftChannel = (id: string, channelName: string): AnyChannel => {
        if (draftKind === 'random') return { id, name: channelName, kind: 'random', distribution: randDraft ?? { __type__: randTypes[0] ?? 'RandomizerUniform' } };
        if (draftKind === 'reactive') { const { __reactive__: _r, ...src } = reactiveDraft as ReactiveValue & { __reactive__?: true }; void _r; return { id, name: channelName, kind: 'reactive', source: src as ReactiveChannel['source'] }; }
        if (draftKind === 'calc') return { id, name: channelName, kind: 'calc', calculation: calcDraft as CalcChannel['calculation'] };
        if (draftKind === 'manual') {
            // What it may be: a range, multiples of a step, a list of numbers, or a list of texts (the value is then the index).
            const m = manualDraft;
            if (m.kind === 'choices') {
                const choices = m.choices;
                const idx = Math.min(Math.max(Math.round(Number(m.value) || 0), 0), Math.max(choices.length - 1, 0));
                return { id, name: channelName, kind: 'manual', value: idx, min: 0, max: Math.max(choices.length - 1, 0), default: idx, choices };
            }
            if (m.kind === 'values') {
                const values = m.values.map(Number).filter(Number.isFinite);
                const base = { id, name: channelName, kind: 'manual' as const, min: Math.min(...values, 0), max: Math.max(...values, 1), values };
                const v = values.length ? snapManualValue({ ...base, step: undefined, choices: undefined }, Number(m.value) || 0) : 0;
                return { ...base, value: v, default: v };
            }
            const min = Number(m.min) || 0, max = Number(m.max) || 1;
            const step = m.kind === 'step' && Number(m.step) > 0 ? Number(m.step) : undefined;
            const v = snapManualValue({ min, max, step, values: undefined, choices: undefined }, Number(m.value) || 0);
            return { id, name: channelName, kind: 'manual', value: v, min, max, default: v, ...(step ? { step } : {}) };
        }
        return {
            id, name: channelName, kind: 'optimizing',
            bounds: [Number(optDraft.lo) || 0, Number(optDraft.hi) || 1], max_iter: Math.max(1, Number(optDraft.maxIter) || 10),
            mode: optDraft.mode, objectiveExpr: optDraft.objective || 'area',
            target: optDraft.mode === 'min_abs_diff' ? Number(optDraft.target) || 0 : undefined,
            referenceShapeIds: optDraft.referenceShapeIds,
        };
    };

    // Quick-add vocabulary for the Objective expression's CalcPicker -- must match exactly what
    // `_measure_quantities` (channels.py) actually puts in the eval namespace: the 4 constant
    // candidate-geometry measurements, plus (once a reference shape is picked below) that shape's
    // own comparison quantities, named via the identical `ref_<sanitized-id>_<suffix>` scheme
    // `_sanitize_ref_label` uses backend-side -- kept in sync here rather than derived from a
    // shared source since one's Python and the other's TS.
    const objectiveKnownVariables = [
        { name: 'area', title: 'Candidate geometry area' },
        { name: 'perimeter', title: 'Candidate geometry perimeter' },
        { name: 'bbox_w', title: 'Candidate bounding-box width' },
        { name: 'bbox_h', title: 'Candidate bounding-box height' },
        ...optDraft.referenceShapeIds.flatMap(id => {
            const label = allShapeEntries.find(([sid]) => sid === id)?.[1]?.label ?? id;
            const safeId = `ref_${String(id).replace(/[^a-zA-Z0-9]/g, '_')}`;
            return [
                { name: `${safeId}_centroid_dist`, title: `Centroid distance to "${label}"` },
                { name: `${safeId}_intersection_area`, title: `Intersection area with "${label}"` },
                { name: `${safeId}_union_area`, title: `Union area with "${label}"` },
                { name: `${safeId}_difference_area`, title: `Difference area (candidate - "${label}")` },
                { name: `${safeId}_right_difference_area`, title: `Difference area ("${label}" - candidate)` },
                { name: `${safeId}_symmetric_difference_area`, title: `Symmetric difference area with "${label}"` },
            ];
        }),
    ];

    // A manual channel that is a list of numbers / texts needs at least one entry.
    const manualListEmpty = draftKind === 'manual' && ((manualDraft.kind === 'choices' && manualDraft.choices.length === 0) || (manualDraft.kind === 'values' && manualDraft.values.length === 0));
    const canCommit = !manualListEmpty && (mode === 'use' ? !!selectedId : mode === 'edit' ? !!selectedId && !!channels[selectedId] : (draftKind !== 'random' || !!randDraft));

    // Several values from one list entry make sense for a random channel (independent draws).
    const channelStandsForMany = draftKind === 'random';

    const handleCommit = () => {
        let channelId: string;
        if (mode === 'use') {
            if (!selectedId) return;
            channelId = selectedId;
        } else if (mode === 'edit') {
            // Edit in place: the channel itself changes, so every field that reads it follows.
            const existing = channels[selectedId];
            if (!existing) return;
            channelId = selectedId;
            updateChannel(channelId, buildDraftChannel(channelId, name.trim() || existing.name));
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
            ...(listElement && channelStandsForMany && Number(count) > 1 ? { n: Math.round(Number(count)) } : {}),
        });
        onHide();
    };

    if (variant === 'inline' && !show) return null;

    const footerButtons = (
        <>
            <CancelButton id="channel-editor-cancel" testId="channel-editor-cancel" title="Cancel" hint="Close without changing the field." onClick={onHide} />
            <ConfirmButton id="channel-editor-commit" testId="channel-editor-commit" title={mode === 'edit' ? 'Apply to the channel' : 'Set'} disabled={!canCommit} onClick={handleCommit}
                hint={mode === 'edit' ? 'Change the channel itself: every field that uses it changes too.' : mode === 'use' ? 'Read this channel in the field.' : 'Make this a dynamic value of the field.'} />
        </>
    );

    const body = (
        <>
                {/* ── Top half: which channel ─────────────────────────────────── */}
                <div className="mb-2">
                    <PanelChoice<'new' | 'use' | 'copy' | 'edit'> value={mode}
                        onChange={m => {
                            setMode(m);
                            // Copy and Edit start from the picked channel's own settings.
                            if ((m === 'copy' || m === 'edit') && selectedId && channels[selectedId]) {
                                applySelectedChannel(selectedId);
                                setName(m === 'edit' ? channels[selectedId].name : '');
                            }
                        }}
                        options={[
                            { value: 'new', icon: <TbPlus />, title: 'New channel', hint: 'Make a new channel for this field.', id: 'channel-editor-mode-new', testId: 'channel-editor-mode-new' },
                            { value: 'use', icon: <TbLink />, title: 'Use a channel', hint: 'Read an existing channel; changing it changes every field that uses it.', id: 'channel-editor-mode-use', testId: 'channel-editor-mode-use' },
                            { value: 'edit', icon: <TbPencil />, title: 'Edit a channel', hint: 'Change the channel itself, in place: every field that uses it changes too.', id: 'channel-editor-mode-edit', testId: 'channel-editor-mode-edit' },
                            { value: 'copy', icon: <TbCopy />, title: 'Copy a channel', hint: 'Start from a copy of an existing channel, free to change.', id: 'channel-editor-mode-copy', testId: 'channel-editor-mode-copy' },
                        ]} />
                </div>

                {mode !== 'new' && (
                    <FieldGroup label="Existing channel" style={{ marginBottom: '0.5rem' }}>
                        <GlassSelect size="sm" id="channel-editor-existing-select" data-testid="channel-editor-existing-select" value={selectedId}
                            onChange={e => { applySelectedChannel(e.target.value); if (mode === 'edit') setName(channels[e.target.value]?.name ?? ''); }}>
                            <option value="">— pick one —</option>
                            {channelList.map(c => <option key={c.id} value={c.id}>{c.name} ({c.kind})</option>)}
                        </GlassSelect>
                    </FieldGroup>
                )}

                {mode === 'use' && selectedId && channels[selectedId] && (
                    <div className="text-muted border rounded p-2 mb-2" style={{ fontSize: '0.75rem' }}>
                        {channelSummary(channels[selectedId])}
                        <div className="mt-1" style={{ fontSize: '0.7rem' }}>
                            To change this channel's own settings, edit it in the Channels tab — this only sets how <em>this field</em> reads it (below).
                        </div>
                    </div>
                )}

                {mode === 'edit' && (
                    <div className="text-muted border rounded p-2 mb-2" style={{ fontSize: '0.72rem' }} data-testid="channel-editor-edit-note">
                        This changes the channel itself: every field that uses it changes too.
                    </div>
                )}

                {mode !== 'use' && (
                    <>
                        {mode === 'new' && (
                            <div className="mb-2">
                                <PanelChoice<ChannelKind> value={draftKind} onChange={setDraftKind}
                                    options={KIND_LABELS.map(k => ({ value: k.kind, icon: <ChannelGlyph kind={k.kind} />, title: `${CHANNEL_KIND_NAME[k.kind]} channel`, hint: k.hint, id: `channel-editor-kind-${k.kind}`, testId: `channel-editor-kind-${k.kind}` }))} />
                            </div>
                        )}
                        {draftKind === 'random' && randTypes.length > 0 && (
                            <RandomizerPicker value={randDraft} onChange={v => setRandDraft(v as RandomizerValue)} randomizersData={randomizersData}
                                parentParamType={paramType} parentDefaultValue={paramDefault} parentParamName={paramName} parentElementOptions={paramInfo?.element_options} />
                        )}
                        {listElement && draftKind === 'random' && (
                            <LabeledRow label="n">
                                <GlassInput size="sm" type="number" min={1} step={1} id="channel-editor-count" data-testid="channel-editor-count" value={count}
                                    onChange={e => setCount(e.target.value)} />
                                <span style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.45)', marginLeft: 6 }}>random values inserted into the list</span>
                            </LabeledRow>
                        )}
                        {draftKind === 'reactive' && (
                            <ReactivePicker value={reactiveDraft} onChange={setReactiveDraft} imageLayers={resolvedImageLayers} shapeLayers={resolvedShapeLayers} />
                        )}
                        {draftKind === 'calc' && (
                            <CalcPicker value={calcDraft} onChange={setCalcDraft} randomizersData={randomizersData} paramInfo={paramInfo}
                                moduleName={moduleName} imageLayers={resolvedImageLayers} shapeLayers={resolvedShapeLayers} />
                        )}
                        {draftKind === 'manual' && (
                            <div className="mb-2" data-testid="channel-editor-manual">
                                <div className="mb-1">
                                    <PanelChoice<ManualKind> value={manualDraft.kind} onChange={k => setManualDraft(d => ({ ...d, kind: k }))}
                                        options={[
                                            { value: 'range', label: 'Range', title: 'Any value in a range', hint: 'The slider takes any number between min and max.', id: 'channel-editor-manual-kind-range', testId: 'channel-editor-manual-kind-range' },
                                            { value: 'step', label: 'Step', title: 'Steps', hint: 'Only multiples of a step size, from min up to max.', id: 'channel-editor-manual-kind-step', testId: 'channel-editor-manual-kind-step' },
                                            { value: 'values', label: 'List', title: 'A list of numbers', hint: 'Only the numbers you list.', id: 'channel-editor-manual-kind-values', testId: 'channel-editor-manual-kind-values' },
                                            { value: 'choices', label: 'Text', title: 'A list of texts', hint: 'Choose between texts (for parameters that take a name, like a style).', id: 'channel-editor-manual-kind-choices', testId: 'channel-editor-manual-kind-choices' },
                                        ]} />
                                </div>
                                {(manualDraft.kind === 'range' || manualDraft.kind === 'step') && (
                                    <>
                                        <LabeledRow label="Value">
                                            <GlassInput size="sm" type="number" step="any" id="channel-editor-manual-value" data-testid="channel-editor-manual-value" value={manualDraft.value} onChange={e => setManualDraft(d => ({ ...d, value: e.target.value }))} />
                                        </LabeledRow>
                                        <LabeledRow label="Min">
                                            <GlassInput size="sm" type="number" step="any" id="channel-editor-manual-min" data-testid="channel-editor-manual-min" value={manualDraft.min} onChange={e => setManualDraft(d => ({ ...d, min: e.target.value }))} />
                                        </LabeledRow>
                                        <LabeledRow label="Max">
                                            <GlassInput size="sm" type="number" step="any" id="channel-editor-manual-max" data-testid="channel-editor-manual-max" value={manualDraft.max} onChange={e => setManualDraft(d => ({ ...d, max: e.target.value }))} />
                                        </LabeledRow>
                                    </>
                                )}
                                {manualDraft.kind === 'step' && (
                                    <LabeledRow label="Step">
                                        <GlassInput size="sm" type="number" step="any" min={0} id="channel-editor-manual-step" data-testid="channel-editor-manual-step" value={manualDraft.step} onChange={e => setManualDraft(d => ({ ...d, step: e.target.value }))} />
                                    </LabeledRow>
                                )}
                                {manualDraft.kind === 'values' && (
                                    <>
                                        <LabeledRow label="Value">
                                            <GlassInput size="sm" type="number" step="any" id="channel-editor-manual-value" data-testid="channel-editor-manual-value" value={manualDraft.value} onChange={e => setManualDraft(d => ({ ...d, value: e.target.value }))} />
                                        </LabeledRow>
                                        <LabeledRow label="Allowed">
                                            <TokenListInput testId="channel-editor-manual-values" placeholder="type a number, press Enter" value={manualDraft.values}
                                                validate={t => (Number.isFinite(Number(t.replace(',', '.'))) ? null : 'Numbers only')}
                                                onChange={values => setManualDraft(d => ({ ...d, values: values.map(v => String(Number(v.replace(',', '.')))) }))} />
                                        </LabeledRow>
                                    </>
                                )}
                                {manualDraft.kind === 'choices' && (
                                    <LabeledRow label="Choices">
                                        <TokenListInput testId="channel-editor-manual-choices" placeholder="type a text, press Enter" value={manualDraft.choices}
                                            onChange={choices => setManualDraft(d => ({ ...d, choices }))} />
                                    </LabeledRow>
                                )}
                            </div>
                        )}
                        {draftKind === 'optimizing' && (
                            <div className="mb-2">
                                {/* ROADMAP: these three (plus Objective expression below) had no
                                    persistent label -- only a placeholder that vanishes once a
                                    value is typed, leaving three bare "0 / 1 / 10"-style number
                                    fields with no way to tell which is which. Labeled the same way
                                    "How this field reads it" below already does. */}
                                <LabeledRow label="Min">
                                    <GlassInput size="sm" type="number" step="any" id="channel-editor-opt-min" data-testid="channel-editor-opt-min" value={optDraft.lo} onChange={e => setOptDraft(d => ({ ...d, lo: e.target.value }))} />
                                </LabeledRow>
                                <LabeledRow label="Max">
                                    <GlassInput size="sm" type="number" step="any" id="channel-editor-opt-max" data-testid="channel-editor-opt-max" value={optDraft.hi} onChange={e => setOptDraft(d => ({ ...d, hi: e.target.value }))} />
                                </LabeledRow>
                                <LabeledRow label="Iterations">
                                    <GlassInput size="sm" type="number" step={1} id="channel-editor-opt-iterations" data-testid="channel-editor-opt-iterations" value={optDraft.maxIter} onChange={e => setOptDraft(d => ({ ...d, maxIter: e.target.value }))} />
                                </LabeledRow>
                                <LabeledRow label="Mode">
                                    <GlassSelect size="sm" id="channel-editor-opt-mode" data-testid="channel-editor-opt-mode" value={optDraft.mode} onChange={e => setOptDraft(d => ({ ...d, mode: e.target.value as typeof d.mode }))}>
                                        <option value="minimize">minimize</option>
                                        <option value="maximize">maximize</option>
                                        <option value="min_abs_diff">min abs diff to target</option>
                                    </GlassSelect>
                                </LabeledRow>
                                {optDraft.mode === 'min_abs_diff' && (
                                    <LabeledRow label="Target">
                                        <GlassInput size="sm" type="number" step="any" id="channel-editor-opt-target" data-testid="channel-editor-opt-target" value={optDraft.target} onChange={e => setOptDraft(d => ({ ...d, target: e.target.value }))} />
                                    </LabeledRow>
                                )}
                                <FieldGroup label={
                                    <span style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                                        Objective expression
                                        <Tip side="right" content={
                                            <div style={{ maxWidth: '20rem' }}>
                                                <div className="text-start">
                                                    A math expression the search tries to minimize/maximize/match, evaluated
                                                    against the CANDIDATE geometry each trial produces. Available inside it:
                                                    <div className="mt-1"><code>area</code>, <code>perimeter</code>,{' '}
                                                        <code>bbox_w</code>, <code>bbox_h</code></div>
                                                    <div className="mt-1">Functions: <code>sin</code>, <code>cos</code>,{' '}
                                                        <code>tan</code>, <code>log</code>, <code>exp</code>, <code>round</code></div>
                                                    <div className="mt-1" style={{ opacity: 0.8 }}>
                                                        Pick reference shapes below to also get, per shape,{' '}
                                                        <code>ref_&lt;id&gt;_centroid_dist</code>,{' '}
                                                        <code>_intersection_area</code>, <code>_union_area</code>,{' '}
                                                        <code>_difference_area</code>, <code>_right_difference_area</code>,{' '}
                                                        <code>_symmetric_difference_area</code>.
                                                    </div>
                                                    <div className="mt-1">
                                                        Example: <code>abs(bbox_w - bbox_h)</code> (minimize -&gt; drive the
                                                        candidate toward a square bounding box).
                                                    </div>
                                                </div>
                                            </div>
                                        }>
                                            <span style={{ display: 'inline-flex', cursor: 'help' }}>
                                                <MdInfoOutline size={12} color="rgba(0,0,0,0.47)" />
                                            </span>
                                        </Tip>
                                    </span>
                                } style={{ marginTop: '0.25rem' }}>
                                    <CalcPicker
                                        value={objCalcValue}
                                        onChange={v => { setObjCalcValue(v); setOptDraft(d => ({ ...d, objective: v.expr ?? '' })); }}
                                        randomizersData={randomizersData}
                                        paramInfo={paramInfo}
                                        moduleName={moduleName}
                                        imageLayers={resolvedImageLayers}
                                        shapeLayers={resolvedShapeLayers}
                                        knownVariables={objectiveKnownVariables}
                                    />
                                </FieldGroup>
                                {/* ROADMAP ("you should be able to define the shapes you want to
                                    compare against"): a real picker at last -- every shape across
                                    every layer, multi-select. Whether a picked reference resolves
                                    as fixed-exact or same-cell-realization is implied by ITS OWN
                                    shape kind (see OptimizingChannel.referenceShapeIds' own doc
                                    comment in types.ts), no separate toggle needed here. */}
                                <FieldGroup style={{ marginTop: '0.25rem' }} label={
                                    <>Reference shapes <span className="text-muted">(optional)</span></>
                                }>
                                    <div className="border rounded p-1" style={{ maxHeight: '110px', overflowY: 'auto', fontSize: '0.75rem' }}>
                                        {allShapeEntries.length === 0 && (
                                            <div className="text-muted px-1">No shapes on canvas yet</div>
                                        )}
                                        {allShapeEntries.map(([id, rec]) => (
                                            <GlassCheck
                                                key={id}
                                                id={`opt-ref-shape-${id}`}
                                                label={rec.label ?? id}
                                                checked={optDraft.referenceShapeIds.includes(id)}
                                                onChange={e => setOptDraft(d => ({
                                                    ...d,
                                                    referenceShapeIds: e.target.checked
                                                        ? [...d.referenceShapeIds, id]
                                                        : d.referenceShapeIds.filter(x => x !== id),
                                                }))}
                                            />
                                        ))}
                                    </div>
                                </FieldGroup>
                            </div>
                        )}
                        <GlassInput size="sm" id="channel-editor-name" data-testid="channel-editor-name" className="mb-2" placeholder={`Channel name (e.g. "Channel ${draftKind}")`}
                            value={name} onChange={e => setName(e.target.value)} />
                    </>
                )}

                {/* ── Bottom half: how THIS field reads the channel ───────────────── */}
                <hr />
                <div className="mb-1" style={{ fontSize: '0.8rem', fontWeight: 600 }}>How this field reads it</div>
                <div className="d-flex gap-2 mb-2">
                    <FieldGroup label="Start value">
                        <GlassInput size="sm" type="number" id="channel-editor-start-value" data-testid="channel-editor-start-value" value={startVal} onChange={e => { rangeTouchedRef.current = true; setStartVal(e.target.value); }} />
                    </FieldGroup>
                    <FieldGroup label="Factor">
                        <GlassInput size="sm" type="number" id="channel-editor-factor" data-testid="channel-editor-factor" value={factor} onChange={e => { rangeTouchedRef.current = true; setFactor(e.target.value); }} />
                    </FieldGroup>
                    <FieldGroup label="Easing">
                        <GlassSelect size="sm" id="channel-editor-easing" data-testid="channel-editor-easing" value={easingFun} onChange={e => setEasingFun(e.target.value)}>
                            {EASING_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
                        </GlassSelect>
                    </FieldGroup>
                    {easingFun !== 'none' && (
                        <>
                            <FieldGroup label="Lower bound">
                                <GlassInput size="sm" type="number" id="channel-editor-lowerbound" data-testid="channel-editor-lowerbound" value={lowerbound} onChange={e => setLowerbound(e.target.value)} />
                            </FieldGroup>
                            <FieldGroup label="Upper bound">
                                <GlassInput size="sm" type="number" id="channel-editor-upperbound" data-testid="channel-editor-upperbound" value={upperbound} onChange={e => setUpperbound(e.target.value)} />
                            </FieldGroup>
                        </>
                    )}
                    {draftKind === 'reactive' && (
                        <FieldGroup label="Default (on miss)">
                            <GlassInput size="sm" type="number" id="channel-editor-default-val" data-testid="channel-editor-default-val" value={defaultVal} onChange={e => setDefaultVal(e.target.value)} />
                        </FieldGroup>
                    )}
                    <FieldGroup label="Res. order">
                        <GlassInput size="sm" type="number" id="channel-editor-res-order" data-testid="channel-editor-res-order" value={resOrder} onChange={e => setResOrder(e.target.value)} />
                    </FieldGroup>
                </div>
                {draftKind === 'reactive' && (
                    <ReactiveValuesPreview
                        reactive={{ ...reactiveDraft, start_val: Number(startVal) || 0, factor: Number(factor) || 1, easing_fun: easingFun,
                            easing_kwargs: { lowerbound: Number(lowerbound) || 0, upperbound: Number(upperbound) || 1 } }}
                        imageLayers={resolvedImageLayers as ImageLayerOption[]}
                        paramType={paramInfo?.type} />
                )}
        </>
    );

    if (variant === 'inline') {
        return (
            <div className="border rounded p-2 mb-2" style={{ background: 'rgba(0,0,0,0.02)' }}>
                <div className="mb-1" style={{ fontSize: '0.85rem', fontWeight: 600 }}>{paramName ?? 'Value'} — Channel</div>
                {body}
                <div className="d-flex justify-content-end gap-1 mt-2">
                    {footerButtons}
                </div>
            </div>
        );
    }

    return (
        <Dialog open={show} onOpenChange={next => { if (!next) onHide(); }} variant="glass"
            title={<span style={{ fontSize: '1rem' }}>{paramName ?? 'Value'} — Channel</span>}
            footer={footerButtons}
        >
            {body}
        </Dialog>
    );
}
