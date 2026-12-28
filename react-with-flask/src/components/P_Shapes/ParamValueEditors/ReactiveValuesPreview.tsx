import { useEffect, useState } from 'react';
import { buildInputLayersPayload } from '../LatticePattern/patternImageLayers';
import type { ImageLayerOption } from '../LatticePattern/CreatePatternPanel';

interface Preview {
    bins?: { lo: number; hi: number; count: number }[];
    min?: number; max?: number; mean?: number; distinct?: number; samples?: number;
    values?: Record<string, number>;
    unavailable?: string; error?: string;
}

const fmt = (v: number) => (Math.abs(v) >= 100 || Number.isInteger(v) ? String(Math.round(v * 100) / 100) : v.toFixed(2));

/** What a reactive input will hand its field, before any pattern is built: the values it produces over the picture (the same start value / factor / easing the
 *  pattern applies, rounded for a whole-number field) as a small histogram with min / mean / max and the number of different values. A field whose values all come out
 *  the same (an `n` between 0 and 1 is 0 or 1 everywhere) is visible at once, with a hint to map the range. The cells of a pattern read the mean of the pixels under
 *  their own outline, so a real pattern spans a somewhat narrower range than the picture. Only the image relation can be previewed without cells. */
export default function ReactiveValuesPreview({ reactive, imageLayers, paramType, distribution, title }: {
    /** The image-reading input to preview (with the Start value / Factor / easing the field applies). */
    reactive?: Record<string, unknown>;
    imageLayers?: ImageLayerOption[];
    paramType?: string;
    /** Or a random channel's distribution (randomizer wire dict): its draws are shown instead. */
    distribution?: Record<string, unknown>;
    title?: string;
}) {
    const [data, setData] = useState<Preview | null>(null);
    const key = JSON.stringify([reactive, distribution, paramType, (imageLayers ?? []).map(l => [l.id, l.dataUrl?.length ?? 0])]);

    useEffect(() => {
        if (distribution) {
            const ctrl = new AbortController();
            const timer = window.setTimeout(async () => {
                try {
                    const res = await fetch('/api/random-values', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal, body: JSON.stringify({ distribution }) });
                    setData(await res.json());
                } catch { /* aborted or offline */ }
            }, 300);
            return () => { window.clearTimeout(timer); ctrl.abort(); };
        }
        if (!reactive || reactive['rel'] !== 'pixel') { setData({ unavailable: 'Only the image relation can be previewed (the other relations need the pattern\'s cells).' }); return; }
        const ctrl = new AbortController();
        const timer = window.setTimeout(async () => {
            try {
                const res = await fetch('/api/reactive-values', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
                    body: JSON.stringify({ reactive, param_type: paramType, input_layers: buildInputLayersPayload(imageLayers, [{ layer_id: reactive['layer_id'] }]) }),
                });
                setData(await res.json());
            } catch { /* aborted or offline: keep what is shown */ }
        }, 300);
        return () => { window.clearTimeout(timer); ctrl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the inputs
    }, [key]);

    if (!data) return null;
    const note = (text: string) => <div style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.5)', fontStyle: 'italic' }}>{text}</div>;
    if (data.unavailable) return note(data.unavailable);
    if (data.error || !data.bins) return note(`Could not preview: ${data.error ?? 'no data'}`);
    const peak = Math.max(...data.bins.map(b => b.count), 1);
    const whole = paramType === 'int' || (!!distribution && !!data.values);
    const flat = (data.distinct ?? 0) <= 1;
    return (
        <div data-testid="reactive-values-preview" style={{ fontSize: '0.72rem' }}>
            <div style={{ fontWeight: 600, marginBottom: 2 }}>{title ?? (distribution ? 'Values this channel draws' : 'Values the image gives this field')}</div>
            <svg viewBox="0 0 240 44" preserveAspectRatio="none" width="100%" height={44} role="img" aria-label="Distribution of the values">
                {data.bins.map((b, i) => (
                    <rect key={i} x={i * (240 / data.bins!.length) + 0.5} y={44 - 42 * (b.count / peak)} width={240 / data.bins!.length - 1} height={42 * (b.count / peak)} fill="#2f9e8f" />
                ))}
            </svg>
            <div className="d-flex justify-content-between" style={{ color: 'rgba(0,0,0,0.6)' }}>
                <span>{fmt(data.min ?? 0)}</span><span>mean {fmt(data.mean ?? 0)}</span><span>{fmt(data.max ?? 0)}</span>
            </div>
            <div style={{ color: flat ? '#b02a37' : 'rgba(0,0,0,0.6)' }}>
                {data.distinct} different value{data.distinct === 1 ? '' : 's'}{flat ? ' -- every cell would get the same value' : ''}
                {flat && whole ? ': a whole number between 0 and 1 is 0 or 1; set Start value and Factor to the range you want (e.g. 3 and 20 give 3 to 23).' : ''}
            </div>
            {data.values && Object.keys(data.values).length > 1 && (
                <div style={{ color: 'rgba(0,0,0,0.5)', marginTop: 2 }}>
                    {Object.entries(data.values).map(([v, c]) => `${v}: ${Math.round(100 * c / (data.samples ?? 1))}%`).join('  ·  ')}
                </div>
            )}
        </div>
    );
}
