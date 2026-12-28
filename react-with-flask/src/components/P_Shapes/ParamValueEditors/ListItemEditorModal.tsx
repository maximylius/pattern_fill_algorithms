import { ChoiceTokens } from '../GlassForm/ChoiceTokens';
import { useState, useEffect, useContext } from 'react';
import { Dialog } from '../../ui/Dialog';
import { GlassButton } from '../GlassForm/GlassButton';
import { ConfirmButton, CancelButton } from '../GlassForm/ConfirmCancelButtons';
import { GlassInput, GlassSelect } from '../GlassForm/GlassInput';
import { GlassParamRow } from '../GlassForm/GlassParamRow';
import { SimpleInput, ModeSelect } from '../SmartShape/ParameterRenderer';
import {
    type RandomizerValue,
    type RandomizersData,
    type ParamInfo,
    type ParamMode,
    isRandomizerValue,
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

export type ListItemTab = 'rand' | 'reactive';

export type ListItemEditorModalProps = {
    show: boolean;
    onHide: () => void;
    /** Called with the new/edited item when the user clicks Insert / Set All */
    onCommit: (item: RandomizerValue | ReactiveValue) => void;
    /** Which tab opens by default when no initialValue is provided */
    initialTab?: ListItemTab;
    /** Pre-populated value for editing an existing chip */
    initialValue?: RandomizerValue | ReactiveValue | null;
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
    /** The fixed set of choices an entry may take (a list of choices): the choice randomizer is picked and starts with all of them. */
    elementOptions?: unknown[];
    /** How many modals deep this one is (0 = top-level) — passed through +1 to the nested
     *  sub-param editor so a Randomizer-inside-a-list-item's own sub-params stay visually
     *  distinguishable when they themselves open a further-nested modal. */
    nestLevel?: number;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function stripRandPrefix(t: string) { return t.replace(/^Randomizer/, ''); }

function initRandForType(typeName: string, randomizersData: RandomizersData, elementDefault?: number | null, elementIsInt?: boolean, paramName?: string, elementOptions?: unknown[]): RandomizerValue {
    const params = randomizersData[typeName] ?? [];
    const rv: RandomizerValue = { __type__: typeName };
    const hasLowHigh = params.some(pp => pp.name === 'low') && params.some(pp => pp.name === 'high');
    const roundIfInt = (v: number) => elementIsInt ? Math.round(v) : v;
    const isRingsOrCuts = paramName === 'rings' || paramName === 'cuts';
    for (const p of params) {
        if (p.name === 'size') continue;
        if (p.name === 'choices' && (elementOptions?.length ?? 0) > 0) { rv[p.name] = elementOptions; continue; }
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
export function seqDefaultRange(elementDefault: number | null | undefined, elementIsInt?: boolean, paramName?: string): [number, number] {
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
    elementOptions,
    nestLevel = 0,
}: ListItemEditorModalProps) {
    const randTypes = Object.keys(randomizersData);
    const hasRandomizers = randTypes.length > 0;
    // Element-as-param stand-in so pickBestRandomizer can smart-match the list's element type
    // (e.g. list[float] -> RandomizerUniform) instead of always defaulting to randTypes[0].
    const elementParamInfo: ParamInfo = { name: paramName ?? '', type: elementType ?? (elementIsInt ? 'int' : 'float'), default: elementDefault, element_options: elementOptions };
    const bestRandType = () => pickBestRandomizer(elementParamInfo, randTypes);

    const configStore = useContext(ConfigStoreContext);
    const layersCtx = useContext(ReactiveLayersContext);
    const resolvedImageLayers = imageLayers.length > 0 ? imageLayers : layersCtx.imageLayers;
    const resolvedShapeLayers = shapeLayers.length > 0 ? shapeLayers : layersCtx.shapeLayers;

    // ── Tab ─────────────────────────────────────────────────────────────────
    const [tab, setTab] = useState<ListItemTab>(() => initialTab ?? 'rand');

    // ── Randomizer state ─────────────────────────────────────────────────────
    const [randValue, setRandValue] = useState<RandomizerValue | null>(() =>
        (initialValue && isRandomizerValue(initialValue))
            ? { ...initialValue as RandomizerValue }
            : (initialTab === 'rand' && randTypes.length > 0)
                ? initRandForType(bestRandType(), randomizersData, elementDefault, elementIsInt, paramName, elementOptions)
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

        if (initialValue && isReactiveValue(initialValue)) {
            setTab('reactive');
            setReactiveValue({ ...initialValue });
        } else if (initialValue && isRandomizerValue(initialValue)) {
            setTab('rand');
            setRandValue({ ...initialValue as RandomizerValue });
        } else {
            const defaultTab = initialTab ?? 'rand';
            setTab(defaultTab);
            if (defaultTab === 'rand' && randTypes.length > 0) {
                setRandValue(initRandForType(bestRandType(), randomizersData, elementDefault, elementIsInt, paramName, elementOptions));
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
            setRandValue(initRandForType(bestRandType(), randomizersData, elementDefault, elementIsInt, paramName, elementOptions));
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tab]);

    // ── Load a saved config into the form ────────────────────────────────────
    const loadConfig = (configId: string) => {
        const cfg = configStore.configs.find(c => c.id === configId);
        if (!cfg) return;
        const v = cfg.value;
        if (isRandomizerValue(v)) {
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

    // ── Commit ───────────────────────────────────────────────────────────────
    const handleCommit = () => {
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

    const canCommit = (tab === 'rand' && !!randValue) || tab === 'reactive';
    const isLinkMode = linkCopyMode === 'link' && !!selectedConfigId;

    // ── Tab definitions ──────────────────────────────────────────────────────
    const tabDefs: { key: ListItemTab; label: string; available: boolean }[] = [
        { key: 'rand',     label: 'Randomizer', available: hasRandomizers },
        { key: 'reactive', label: 'Reactive',   available: true },
    ];

    const tabActiveColor = (key: ListItemTab) =>
        key === 'rand' ? { border: '#7c3aed', text: '#5b21b6', bg: '#faf5ff' }
                       : { border: '#0d6efd', text: '#0d6efd', bg: '#f0f4ff' };

    const hasExistingConfigs = configStore.configs.length > 0;

    // ── Render ───────────────────────────────────────────────────────────────
    return (
        <Dialog open={show} onOpenChange={next => { if (!next) onHide(); }} variant="glass"
            title={<span style={{ fontSize: '0.9rem', fontWeight: 600 }}>{title ?? (initialValue ? 'Edit List Item' : 'Add List Item')}</span>}
            footer={
                <>
                    <CancelButton id="list-item-editor-cancel" testId="list-item-editor-cancel" title="Cancel" hint="Close without changing the list." onClick={onHide} />
                    <ConfirmButton id="list-item-editor-commit" testId="list-item-editor-commit" disabled={!canCommit} onClick={handleCommit}
                        title={isLinkMode ? 'Set all linked entries' : 'Add to the list'}
                        hint={isLinkMode ? 'Change every list entry linked to this config.' : 'Put this value into the list.'} />
                </>
            }
        >
            <div>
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
                            <GlassSelect
                                size="sm" id="list-item-editor-config-select" data-testid="list-item-editor-config-select"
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
                            </GlassSelect>
                        )}
                    </div>
                </div>

                {/* ── Randomizer form ───────────────────────────────────── */}
                {tab === 'rand' && hasRandomizers && randValue && (
                    <div>
                        {/* Type selector */}
                        <GlassParamRow>
                            <span className="glass-param-row-label" style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.67)', minWidth: '2.8rem' }}>type</span>
                            <div className="glass-param-row-control">
                                <GlassSelect size="sm" id="list-item-editor-rand-type" data-testid="list-item-editor-rand-type"
                                    value={randValue.__type__}
                                    onChange={e => setRandValue(initRandForType(e.target.value, randomizersData, elementDefault, elementIsInt, paramName, elementOptions))}
                                    style={{ fontSize: '0.75rem' }}>
                                    {randTypes.map(t => (
                                        <option key={t} value={t}>{stripRandPrefix(t)}</option>
                                    ))}
                                </GlassSelect>
                            </div>
                        </GlassParamRow>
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
                                <GlassParamRow key={p.name}>
                                    <span className="glass-param-row-label" style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.67)', minWidth: '2.8rem' }}>{p.name}</span>
                                    {subMode === 'static' && p.name === 'choices' ? (
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <ChoiceTokens value={subVal} options={elementOptions} testId="list-item-editor-rand-choices"
                                                onChange={v => setRandValue(prev => prev ? { ...prev, [p.name]: v } : prev)} />
                                        </div>
                                    ) : subMode === 'static' ? (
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
                                                style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'rgba(0,0,0,0.47)', fontSize: '0.7rem', lineHeight: 1, marginLeft: 'auto' }}>
                                                ×
                                            </button>
                                        </div>
                                    )}
                                </GlassParamRow>
                            );
                        })}
                        {/* Size — how many copies to insert */}
                        <GlassParamRow>
                            <span className="glass-param-row-label" style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.67)', minWidth: '2.8rem' }}>size</span>
                            <div className="glass-param-row-control d-flex align-items-center gap-2">
                                <GlassInput size="sm" type="number" step={1} min={1} id="list-item-editor-rand-size" data-testid="list-item-editor-rand-size"
                                    value={randValue.size ?? ''}
                                    placeholder="1"
                                    onChange={e => setRandValue(prev => prev
                                        ? { ...prev, size: e.target.value === '' ? null : Math.max(1, parseInt(e.target.value) || 1) }
                                        : prev)}
                                    style={{ fontSize: '0.75rem' }} />
                                <span style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.4)', flexShrink: 0 }}>copies</span>
                            </div>
                        </GlassParamRow>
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
            </div>
        </Dialog>
    );
}
