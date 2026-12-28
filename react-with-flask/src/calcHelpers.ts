// ---------------------------------------------------------------------------
// Calculation token helpers — split out of CalcPicker.tsx (not exported from
// there) so that file only exports the component, keeping Fast Refresh working.
// ---------------------------------------------------------------------------
import type { ChannelBoundValue } from './parameterHelpers';
import { isChannelBoundValue } from './parameterHelpers';

export type CalcTokenType = 'number' | 'operator' | 'function' | 'bracket' | 'variable';
/** A token is a plain literal ('static') or the value of a channel ('channel': random, reactive, manual, calculation, optimizing -- every
 *  dynamic value is a channel). */
export type CalcTokenMode = 'static' | 'channel';

export type CalcToken = {
    id: string;
    type: CalcTokenType;
    mode: CalcTokenMode;
    /** The literal, or (mode 'channel') the binding to the channel this token reads. */
    value: string | number | ChannelBoundValue;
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
    return tokens.map(t => isChannelBoundValue(t.value) ? 'Chnl' : String(t.value)).join(' ');
}

let _tokenUidCounter = 0;
function tokenUid(): string {
    return `t${Date.now().toString(36)}${(_tokenUidCounter++).toString(36)}`;
}

/** Reverse of `calcTokensToExpr` for the plain-string case (no nested Randomizer/Reactive/Calc
 *  values -- those only ever exist as tokens created interactively through this same picker, never
 *  round-tripped through a backend-stored string) -- lets a CalcPicker be seeded with an editable
 *  token list from an already-persisted plain expression string (e.g. `OptimizingChannel`'s
 *  `objectiveExpr`, evaluated backend-side via the exact same `SAFE_FUNCTIONS`-namespaced `eval`
 *  mechanism `Calculation.evaluate` uses -- see channels.py's `_eval_objective` -- so reusing this
 *  token editor for it is a UI change only, not a data-model one). `functionNames` distinguishes a
 *  bare identifier that's actually a function call (gets typed `function`, same as CalcPicker's own
 *  `handleInput`) from a plain variable name. */
export function parseExprToTokens(expr: string, functionNames: string[]): CalcToken[] {
    const raw = (expr ?? '').match(/\*\*|[()+\-*/^]|\d+\.?\d*|[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
    return raw.map((t): CalcToken => {
        if (t === '(' || t === ')') return { id: tokenUid(), type: 'bracket', mode: 'static', value: t };
        if (t === '**') return { id: tokenUid(), type: 'operator', mode: 'static', value: '^' };
        if (t === '+' || t === '-' || t === '*' || t === '/' || t === '^') {
            return { id: tokenUid(), type: 'operator', mode: 'static', value: t };
        }
        if (/^\d/.test(t)) return { id: tokenUid(), type: 'number', mode: 'static', value: Number(t) };
        if (functionNames.includes(t)) return { id: tokenUid(), type: 'function', mode: 'static', value: t };
        return { id: tokenUid(), type: 'variable', mode: 'static', value: t };
    });
}
