import React, { useState, useEffect } from "react";

const FUNCTIONS = ["sin", "cos", "tan", "log", "exp", "round", "abs", "sqrt", "floor", "ceil"];
const OPERATORS = ["+", "-", "*", "/", "^"];

// ---------------------------------------------------------------------------
// Token types
// ---------------------------------------------------------------------------

export type CalcTokenType = 'number' | 'operator' | 'function' | 'bracket' | 'variable';
export type CalcTokenMode = 'static' | 'random' | 'reactive';

export type CalcToken = {
    id: string;
    type: CalcTokenType;
    /** static = literal, random = randomizer placeholder, reactive = reactive-input placeholder */
    mode: CalcTokenMode;
    value: string | number;
};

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

/** Build a human-readable expression string from the token list */
export function calcTokensToExpr(tokens: CalcToken[]): string {
    return tokens.map(t => String(t.value)).join(' ');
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
};

export function CalcPicker({ value, onChange }: CalcPickerProps) {
    const [tokens, setTokens] = useState<CalcToken[]>(() =>
        isCalculationValue(value) ? value.tokens : []
    );
    const [error, setError] = useState<string | null>(null);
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

    const updateMode = (id: string, mode: CalcTokenMode) => {
        emit(tokens.map(t => t.id === id ? { ...t, mode } : t));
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
                            <input
                                value={String(t.value)}
                                onChange={e => updateToken(t.id, e.target.value)}
                                style={{ width: 54, fontSize: '0.72rem', border: 'none', outline: 'none', background: 'transparent', fontFamily: 'monospace', color: TOKEN_COLORS[t.type] }}
                            />
                            <select
                                value={t.mode}
                                title="How this token's value is resolved: Static (fixed value), Random (drawn from a randomizer), Reactive (driven by another input)"
                                onChange={e => updateMode(t.id, e.target.value as CalcTokenMode)}
                                style={{ fontSize: '0.65rem', border: 'none', background: 'transparent', cursor: 'pointer' }}>
                                <option value="static" title="Static: a fixed value">S</option>
                                <option value="random" title="Random: drawn from a randomizer">R</option>
                                <option value="reactive" title="Reactive: driven by another input">Rx</option>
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
        </div>
    );
}
