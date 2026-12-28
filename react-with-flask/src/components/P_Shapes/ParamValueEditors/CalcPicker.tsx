import React, { useState, useEffect } from "react";
import type { RandomizersData, ParamInfo, ChannelBoundValue } from '../../../parameterHelpers';
import { isChannelBoundValue } from '../../../parameterHelpers';
import ChannelParamEditorModal from './ChannelParamEditorModal';
import { useChannelBrokenReason } from '../SmartShape/channelHealth';
import { ChannelGlyph, ChannelTip } from '../SmartShape/dynamicGlyphs';
import type { LayerOption } from '../../../reactiveHelpers';
import { TbBolt } from 'react-icons/tb';
import { isCalculationValue, calcTokensToExpr } from '../../../calcHelpers';
import type { CalcToken, CalcTokenType, CalculationValue } from '../../../calcHelpers';

export const FUNCTIONS = ["sin", "cos", "tan", "log", "exp", "round", "abs", "sqrt", "floor", "ceil"];
const OPERATORS = ["+", "-", "*", "/", "^"];
// Known `type: 'variable'` names the backend's Calculation.resolve_variable() actually
// resolves (see api/py_patterns/models/inputs.py) — as opposed to a plain typed variable
// name, which falls through unresolved. Currently just 'seed': the currently-building
// shape's own random seed (e.g. `seed + row_col_index`), threaded onto
// context.current_shape_seed by SmartShape.build()/SelectShape.build(). This is the DEFAULT quick-
// add list -- a caller whose expression is evaluated against a different variable namespace (e.g.
// ChannelParamEditorModal's Optimizing-channel objective, resolved against `_measure_quantities`'s
// area/perimeter/bbox_w/bbox_h/ref_* instead of Calculation's context) passes its own via
// `knownVariables`.
const DEFAULT_KNOWN_VARIABLES = [{ name: "seed", title: "This shape's own random seed" }];

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function uid(): string {
    return Math.random().toString(36).slice(2);
}

function createToken(type: CalcTokenType, value: string | number): CalcToken {
    return { id: uid(), type, mode: 'static', value };
}

/** The button of a channel token: the channel's name (amber with a warning sign when the channel, or the image layer it reads, is missing). */
function ChannelTokenButton({ value, onClick }: { value: ChannelBoundValue; onClick: () => void }) {
    const broken = useChannelBrokenReason(value);
    return (
        <ChannelTip channelId={value.channelId} extra={broken ?? "A channel's value (click to change the channel or its transform)"}>
            <button onClick={onClick} data-broken={broken ? 'true' : undefined}
                style={{ fontSize: '0.68rem', border: 'none', outline: 'none', background: 'transparent', cursor: 'pointer', color: broken ? '#b45309' : '#be185d', textDecoration: 'underline dotted' }}>
                <ChannelGlyph broken={!!broken} channelId={value.channelId} />
            </button>
        </ChannelTip>
    );
}

// ---------------------------------------------------------------------------
// CalcPicker
// ---------------------------------------------------------------------------

export type CalcPickerProps = {
    value?: CalculationValue | unknown;
    onChange: (v: CalculationValue) => void;
    /** Passed through to a token's nested Randomizer/Reactive/Calc editor. */
    randomizersData?: RandomizersData;
    paramInfo?: ParamInfo;
    moduleName?: string;
    imageLayers?: LayerOption[];
    shapeLayers?: LayerOption[];
    /** Nesting depth of *this* picker (0 = top-level) — a token's own nested editor opens at
     *  nestLevel+1 so deeply-nested Calc-within-Calc-within-Randomizer stacks stay visually
     *  distinguishable. */
    nestLevel?: number;
    /** Quick-add buttons for known bare-identifier variables this expression resolves against --
     *  defaults to the shape-building context's own vocabulary (`seed`). A caller evaluating the
     *  expression against a different namespace (see `DEFAULT_KNOWN_VARIABLES`'s comment) passes
     *  its own list instead. */
    knownVariables?: { name: string; title: string }[];
};

export function CalcPicker({ value, onChange, randomizersData = {}, paramInfo, moduleName, imageLayers, shapeLayers, nestLevel = 0, knownVariables = DEFAULT_KNOWN_VARIABLES }: CalcPickerProps) {
    const [tokens, setTokens] = useState<CalcToken[]>(() =>
        isCalculationValue(value) ? value.tokens : []
    );
    const [inputVal, setInputVal] = useState('');

    // Sync when value prop changes (e.g. loading a saved config)
    useEffect(() => {
        if (isCalculationValue(value)) setTokens(value.tokens);
    }, [value]);

    const emit = (newTokens: CalcToken[]) => {
        setTokens(newTokens);
        onChange({ __calculation__: true, tokens: newTokens, expr: calcTokensToExpr(newTokens) });
    };

    const addToken = (type: CalcTokenType, val: string | number) => {
        emit([...tokens, createToken(type, val)]);
    };

    const updateToken = (id: string, newValue: string) => {
        emit(tokens.map(t => t.id === id ? { ...t, value: newValue } : t));
    };

    // The dynamic editor ("+ Dynamic", or a channel token clicked): `tokenId` null = a new token is inserted when it is set.
    const [dynamicEditor, setDynamicEditor] = useState<{ tokenId: string | null } | null>(null);
    const editingChannelToken = dynamicEditor?.tokenId ? tokens.find(t => t.id === dynamicEditor.tokenId) ?? null : null;
    const commitDynamic = (binding: ChannelBoundValue) => {
        if (dynamicEditor?.tokenId) emit(tokens.map(t => (t.id === dynamicEditor.tokenId ? { ...t, mode: 'channel' as const, value: binding } : t)));
        else emit([...tokens, { id: uid(), type: 'variable', mode: 'channel', value: binding }]);
        setDynamicEditor(null);
    };

    // Tokens can be grabbed and moved: the dragged one follows the pointer over the others, as in the list inputs.
    const [dragId, setDragId] = useState<string | null>(null);
    const moveToken = (fromId: string, toId: string) => {
        if (fromId === toId) return;
        const from = tokens.findIndex(t => t.id === fromId), to = tokens.findIndex(t => t.id === toId);
        if (from < 0 || to < 0) return;
        const next = [...tokens];
        next.splice(to, 0, next.splice(from, 1)[0]);
        emit(next);
    };

    const removeToken = (id: string) => {
        emit(tokens.filter(t => t.id !== id));
    };

    const validate = (): string | null => {
        let balance = 0;
        for (const t of tokens) {
            if (t.value === '(') balance++;
            if (t.value === ')') balance--;
            if (balance < 0) return 'Unmatched )';
        }
        if (balance !== 0) return 'Unmatched (';
        return null;
    };

    // The only thing the old Validate button checked: matching brackets. Shown as you build the expression instead.
    const bracketError = validate();

    const handleInput = (raw: string) => {
        const val = raw.trim();
        if (val === '') return;
        if (!isNaN(Number(val))) {
            addToken('number', Number(val));
        } else if (OPERATORS.includes(val)) {
            addToken('operator', val);
            if (val === '^') {
                addToken('bracket', '(');
                addToken('bracket', ')');
            }
        } else if (FUNCTIONS.includes(val)) {
            addToken('function', val);
            addToken('bracket', '(');
            addToken('bracket', ')');
        } else if (val === '(') {
            addToken('bracket', '(');
            addToken('bracket', ')');
        } else {
            addToken('variable', val);
        }
    };

    const TOKEN_COLORS: Record<CalcTokenType, string> = {
        number:   '#1e40af',
        operator: '#7c3aed',
        function: '#0f766e',
        bracket:  '#888',
        variable: '#92400e',
    };

    return (
        <div style={{ fontSize: '0.78rem' }}>
            {/* Quick-add buttons */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 6 }}>
                {OPERATORS.map(op => (
                    <button key={op} onClick={() => handleInput(op)}
                        style={{ fontSize: '0.7rem', padding: '1px 7px', border: '1px solid #dee2e6', borderRadius: 3, cursor: 'pointer', background: '#f8f9fa', fontFamily: 'monospace' }}>
                        {op}
                    </button>
                ))}
                {FUNCTIONS.map(fn => (
                    <button key={fn} onClick={() => handleInput(fn)}
                        style={{ fontSize: '0.7rem', padding: '1px 7px', border: '1px solid #d1fae5', borderRadius: 3, cursor: 'pointer', background: '#f0fdf4', color: '#0f766e', fontFamily: 'monospace' }}>
                        {fn}
                    </button>
                ))}
                <button onClick={() => setDynamicEditor(d => (d ? null : { tokenId: null }))} data-testid="calc-add-dynamic"
                    title="Add a dynamic value (a channel: random, reactive, manual, ...) as a token"
                    style={{ fontSize: '0.7rem', padding: '1px 7px', border: '1px solid #dee2e6', borderRadius: 3, cursor: 'pointer', background: '#fff', color: '#be185d', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <TbBolt /> Dynamic
                </button>
                {knownVariables.map(({ name, title }) => (
                    <button key={name} onClick={() => handleInput(name)} title={title}
                        style={{ fontSize: '0.7rem', padding: '1px 7px', border: '1px solid #fde68a', borderRadius: 3, cursor: 'pointer', background: '#fffbeb', color: '#92400e', fontFamily: 'monospace' }}>
                        {name}
                    </button>
                ))}
            </div>

            {/* Free-text entry */}
            <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
                <input
                    value={inputVal}
                    placeholder="number, var, or token…"
                    onChange={e => setInputVal(e.target.value)}
                    onKeyDown={e => {
                        if (e.key === 'Enter') {
                            handleInput(inputVal);
                            setInputVal('');
                        }
                    }}
                    style={{ flex: 1, fontSize: '0.75rem', padding: '2px 6px', border: '1px solid #dee2e6', borderRadius: 3 }}
                />
                <button
                    onClick={() => { handleInput(inputVal); setInputVal(''); }}
                    style={{ fontSize: '0.72rem', padding: '2px 8px', border: '1px solid #dee2e6', borderRadius: 3, cursor: 'pointer', background: '#f8f9fa' }}>
                    Add
                </button>
            </div>

            {bracketError && <div data-testid="calc-bracket-error" style={{ color: '#dc3545', fontSize: '0.72rem', marginBottom: 4 }}>{bracketError}</div>}

            {dynamicEditor && (
                <ChannelParamEditorModal
                    variant="inline"
                    show
                    onHide={() => setDynamicEditor(null)}
                    onCommit={commitDynamic}
                    value={editingChannelToken && isChannelBoundValue(editingChannelToken.value) ? editingChannelToken.value : undefined}
                    randomizersData={randomizersData}
                    paramType="float"
                    paramDefault={0}
                    paramName="calc token"
                    moduleName={moduleName}
                    imageLayers={imageLayers}
                    shapeLayers={shapeLayers}
                />
            )}

            {/* Token list */}
            {tokens.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 6, padding: '4px 6px', border: '1px solid #e9ecef', borderRadius: 4, background: '#fafafa' }}>
                    {tokens.map(t => (
                        <div key={t.id} draggable
                            onDragStart={e => { setDragId(t.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.id); }}
                            onDragOver={e => { e.preventDefault(); if (dragId) moveToken(dragId, t.id); }}
                            onDragEnd={() => setDragId(null)}
                            style={{ display: 'flex', alignItems: 'center', gap: 2, border: '1px solid #dee2e6', borderRadius: 3, padding: '1px 4px', background: dragId === t.id ? '#e7f1ff' : 'white', cursor: 'grab' }}>
                            {t.mode === 'channel' && isChannelBoundValue(t.value) ? (
                                <ChannelTokenButton value={t.value} onClick={() => setDynamicEditor({ tokenId: t.id })} />
                            ) : (
                                <input
                                    value={String(t.value)}
                                    onChange={e => updateToken(t.id, e.target.value)}
                                    title={`${t.type} token: drag to move`}
                                    style={{ width: 54, fontSize: '0.72rem', border: 'none', outline: 'none', background: 'transparent', fontFamily: 'monospace', color: TOKEN_COLORS[t.type] }}
                                />
                            )}
                            <button
                                onClick={() => removeToken(t.id)}
                                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'rgba(0,0,0,0.33)', fontSize: '0.7rem', padding: 0, lineHeight: 1 }}>
                                ×
                            </button>
                        </div>
                    ))}
                </div>
            )}

            {/* Expression preview */}
            {tokens.length > 0 && (
                <div style={{ fontFamily: 'monospace', fontSize: '0.72rem', color: 'rgba(0,0,0,0.67)', marginBottom: 4, wordBreak: 'break-all' }}>
                    = {calcTokensToExpr(tokens)}
                </div>
            )}

        </div>
    );
}
