import type { ManualChannel } from '../../../types';

/** What a manual channel may be set to (mirrors `ManualChannel.admissible_value` in channels.py): any number in [min, max]; multiples of `step`
 *  from `min`; one of a list of numbers (`values`); or one of a list of texts (`choices`, the value is the index). */
export type ManualKind = 'range' | 'step' | 'values' | 'choices';

export function manualKind(c: Pick<ManualChannel, 'step' | 'values' | 'choices'>): ManualKind {
    if (c.choices?.length) return 'choices';
    if (c.values?.length) return 'values';
    if (c.step && c.step > 0) return 'step';
    return 'range';
}

/** `v` brought to what the channel allows. */
export function snapManualValue(c: Pick<ManualChannel, 'min' | 'max' | 'step' | 'values' | 'choices'>, v: number): number {
    if (!Number.isFinite(v)) return c.min;
    if (c.choices?.length) return Math.min(Math.max(Math.round(v), 0), c.choices.length - 1);
    if (c.values?.length) return c.values.reduce((best, x) => (Math.abs(x - v) < Math.abs(best - v) ? x : best), c.values[0]);
    let out = v;
    if (c.step && c.step > 0) out = c.min + Math.round((v - c.min) / c.step) * c.step;
    return +Math.min(Math.max(out, c.min), c.max).toPrecision(12);
}

/** "0.4, 0.5" -> [0.4, 0.5] (numbers only, in the order written). */
export function parseNumberList(text: string): number[] {
    return text.split(/[,;\s]+/).map(t => t.trim()).filter(Boolean).map(Number).filter(n => Number.isFinite(n));
}

/** "round, mitre" -> ['round', 'mitre']. */
export function parseTextList(text: string): string[] {
    return text.split(',').map(t => t.trim()).filter(Boolean);
}

/** Short description for lists: "0 – 1", "0 – 1 by 0.25", "{0, 0.4, 1}", "round / mitre / bevel". */
export function describeManual(c: ManualChannel): string {
    switch (manualKind(c)) {
        case 'choices': return c.choices!.join(' / ');
        case 'values': return `{${c.values!.join(', ')}}`;
        case 'step': return `${c.min} – ${c.max} by ${c.step}`;
        default: return `${c.min} – ${c.max}`;
    }
}
