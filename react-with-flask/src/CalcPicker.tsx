import React, { useState, useEffect } from "react";
import type { RandomizerValue, RandomizersData, ParamInfo } from './ParameterRenderer';
import { isRandomizerValue } from './ParameterRenderer';
import type { ReactiveValue, LayerOption } from './ReactivePicker';
import { isReactiveValue } from './ReactivePicker';
import ParamEditorModal from './ParamEditorModal';

const FUNCTIONS = ["sin", "cos", "tan", "log", "exp", "round", "abs", "sqrt", "floor", "ceil"];
const OPERATORS = ["+", "-", "*", "/", "^"];

// ---------------------------------------------------------------------------
// Token types
// ---------------------------------------------------------------------------

export type CalcTokenType = 'number' | 'operator' | 'function' | 'bracket' | 'variable';
export type CalcTokenMode = 'static' | 'random' | 'reactive' | 'calc';

export type CalcToken = {
    id: string;
    type: CalcTokenType;
    /** static = literal, random/reactive/calc = the token's own value is itself a nested
     *  Randomizer/ReactiveInput/Calculation (configured via a nested ParamEditorModal) instead
     *  of a plain typed literal. */
    mode: CalcTokenMode;
    value: string | number | RandomizerValue | ReactiveValue | CalculationValue;
};

function isNestedValue(v: CalcToken['value']): v is RandomizerValue | ReactiveValue | CalculationValue {
    return typeof v === 'object' && v !== null;
}

// ---------------------------------------------------------------------------
// CalculationValue — the serialisable form stored in shape args
// ---------------------------------------------------------------------------

export type CalculationValue = {
    __calculation__: true;
    tokens: CalcToken[];
    /** Optional free-text expression preview for display */
    expr?: string;
};

export function isCalculationValue(v: unknown): v is CalculationValue {
    return (
        !!v &&
        typeof v === 'object' &&
        !Array.isArray(v) &&
        (v as Record<string, unknown>).__calculation__ === true
    );
}

export function defaultCalculationValue(): CalculationValue {
    return { __calculation__: true, tokens: [] };
}

function nestedValueLabel(v: RandomizerValue | ReactiveValue | CalculationValue): string {
    if (isRandomizerValue(v)) return `Rand(${String(v.__type__).replace(/^Randomizer/, '')})`;
    if (isReactiveValue(v)) return `React(${v.rel})`;
    if (isCalculationValue(v)) return `Calc(${v.tokens.length})`;
    return 'Nested';
}

/** Build a human-readable expression string from the token list */
export function calcTokensToExpr(tokens: CalcToken[]): string {
    return tokens.map(t => isNestedValue(t.value) ? nestedValueLabel(t.value) : String(t.value)).join(' ');
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function uid(): string {
    return Math.random().toString(36).slice(2);
}

function createToken(type: CalcTokenType, value: string | number): CalcToken {
    return { id: uid(), type, mode: 'static', value };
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
};

export function CalcPicker({ value, onChange, randomizersData = {}, paramInfo, moduleName, imageLayers, shapeLayers, nestLevel = 0 }: CalcPickerProps) {
    const [tokens, setTokens] = useState<CalcToken[]>(() =>
        isCalculationValue(value) ? value.tokens : []
    );
    const [error, setError] = useState<string | null>(null);
    const [inputVal, setInputVal] = useState('');
    const [editingTokenId, setEditingTokenId] = useState<string | null>(null);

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

    const updateMode = (id: string, mode: CalcTokenMode) => {
        emit(tokens.map(t => {
            if (t.id !== id) return t;
            // Switching into a nested mode with a plain literal still sitting in `value` — open
            // the editor immediately instead of leaving a stale string typed as a Randomizer.
            if (mode !== 'static' && !isNestedValue(t.value)) {
                queueMicrotask(() => setEditingTokenId(id));
            }
            return { ...t, mode };
        }));
    };

    const updateNestedValue = (id: string, nested: RandomizerValue | ReactiveValue | CalculationValue) => {
        emit(tokens.map(t => t.id === id ? { ...t, value: nested } : t));
    };

    const editingToken = tokens.find(t => t.id === editingTokenId) ?? null;
    const editingInitialTab: 'rand' | 'reactive' | 'calc' | undefined =
        editingToken?.mode === 'random' ? 'rand' : editingToken?.mode === 'reactive' ? 'reactive' : editingToken?.mode === 'calc' ? 'calc' : undefined;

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

            {error && <div style={{ color: '#dc3545', fontSize: '0.72rem', marginBottom: 4 }}>{error}</div>}

            {/* Token list */}
            {tokens.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 6, padding: '4px 6px', border: '1px solid #e9ecef', borderRadius: 4, background: '#fafafa' }}>
                    {tokens.map(t => (
                        <div key={t.id}
                            style={{ display: 'flex', alignItems: 'center', gap: 2, border: '1px solid #dee2e6', borderRadius: 3, padding: '1px 4px', background: 'white' }}>
                            <span title={`Token type: ${t.type}`} style={{ color: TOKEN_COLORS[t.type], fontSize: '0.65rem', lineHeight: 1 }}>
                                {t.type[0].toUpperCase()}
                            </span>
                            {t.mode === 'static' ? (
                                <input
                                    value={String(t.value)}
                                    onChange={e => updateToken(t.id, e.target.value)}
                                    style={{ width: 54, fontSize: '0.72rem', border: 'none', outline: 'none', background: 'transparent', fontFamily: 'monospace', color: TOKEN_COLORS[t.type] }}
                                />
                            ) : (
                                <button
                                    onClick={() => setEditingTokenId(t.id)}
                                    title="Configure this token's nested value"
                                    style={{
                                        fontSize: '0.68rem', border: 'none', outline: 'none', background: 'transparent',
                                        cursor: 'pointer', color: isNestedValue(t.value) ? '#0d6efd' : '#dc3545',
                                        textDecoration: 'underline dotted', maxWidth: 76, whiteSpace: 'nowrap',
                                        overflow: 'hidden', textOverflow: 'ellipsis',
                                    }}>
                                    {isNestedValue(t.value) ? nestedValueLabel(t.value) : '(configure)'}
                                </button>
                            )}
                            <select
                                value={t.mode}
                                title="How this token's value is resolved: Static (fixed value), Random (a nested Randomizer), Reactive (a nested Reactive input), Calc (a nested Calculation)"
                                onChange={e => updateMode(t.id, e.target.value as CalcTokenMode)}
                                style={{ fontSize: '0.65rem', border: 'none', background: 'transparent', cursor: 'pointer' }}>
                                <option value="static" title="Static: a fixed value">S</option>
                                <option value="random" title="Random: a nested Randomizer">R</option>
                                <option value="reactive" title="Reactive: a nested Reactive input">Rx</option>
                                <option value="calc" title="Calc: a nested Calculation">C</option>
                            </select>
                            <button
                                onClick={() => removeToken(t.id)}
                                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#aaa', fontSize: '0.7rem', padding: 0, lineHeight: 1 }}>
                                ×
                            </button>
                        </div>
                    ))}
                </div>
            )}

            {/* Expression preview */}
            {tokens.length > 0 && (
                <div style={{ fontFamily: 'monospace', fontSize: '0.72rem', color: '#555', marginBottom: 4, wordBreak: 'break-all' }}>
                    = {calcTokensToExpr(tokens)}
                </div>
            )}

            <button
                onClick={() => setError(validate())}
                style={{ fontSize: '0.7rem', padding: '1px 8px', border: '1px solid #dee2e6', borderRadius: 3, cursor: 'pointer', background: '#f8f9fa' }}>
                Validate
            </button>

            {editingToken && (
                <ParamEditorModal
                    show={!!editingToken}
                    onHide={() => setEditingTokenId(null)}
                    onCommit={v => { updateNestedValue(editingToken.id, v as RandomizerValue | ReactiveValue | CalculationValue); setEditingTokenId(null); }}
                    value={isNestedValue(editingToken.value) ? editingToken.value : undefined}
                    initialTab={editingInitialTab}
                    randomizersData={randomizersData}
                    paramInfo={paramInfo}
                    moduleName={moduleName}
                    imageLayers={imageLayers}
                    shapeLayers={shapeLayers}
                    title={`Set Calc Token (${editingToken.mode})`}
                    nestLevel={nestLevel + 1}
                />
            )}
        </div>
    );
}
