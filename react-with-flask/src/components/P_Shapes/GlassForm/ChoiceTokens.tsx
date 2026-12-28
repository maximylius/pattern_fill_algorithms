import { TokenListInput } from './TokenListInput';

/** The `choices` of a choice randomizer as tokens: type a value and press Enter to add it; x or Backspace in the empty field takes one out. Numbers stay
 *  numbers when the parameter's own options are numbers. */
export function ChoiceTokens({ value, options, onChange, testId }: {
    value: unknown;
    /** The parameter's own options (decides whether entries are numbers). */
    options?: unknown[];
    onChange: (next: unknown[]) => void;
    testId?: string;
}) {
    const numeric = (options?.length ?? 0) > 0 && options!.every(o => typeof o === 'number');
    const entries = (Array.isArray(value) ? value : []).map(String);
    return (
        <TokenListInput testId={testId} value={entries} placeholder="type a choice, press Enter"
            validate={numeric ? t => (Number.isFinite(Number(t.replace(',', '.'))) ? null : 'Numbers only') : undefined}
            onChange={next => onChange(numeric ? next.map(t => Number(t.replace(',', '.'))) : next)} />
    );
}
