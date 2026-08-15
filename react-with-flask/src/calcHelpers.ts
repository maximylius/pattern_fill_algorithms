// ---------------------------------------------------------------------------
// Calculation token helpers — split out of CalcPicker.tsx (not exported from
// there) so that file only exports the component, keeping Fast Refresh working.
// ---------------------------------------------------------------------------
import type { RandomizerValue } from './ParameterRenderer';
import { isRandomizerValue } from './ParameterRenderer';
import type { ReactiveValue } from './reactiveHelpers';
import { isReactiveValue } from './reactiveHelpers';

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
