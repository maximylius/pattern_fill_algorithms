import { GlassParamRow } from '../GlassForm/GlassParamRow';
import { GlassCheck } from '../GlassForm/GlassInput';
import { ListEditor } from './ParameterRenderer';
import type { RandomizersData } from '../../../parameterHelpers';

export type PairSettings = Record<string, { positions?: unknown[]; widths?: unknown[]; separate?: boolean; positions_b?: unknown[]; separate_widths?: boolean; widths_b?: unknown[] }>;

/** Striped shapes with "sync stripes" off: the touch positions and widths of every connected side pair, one block per pair. A pair that has
 *  no entry yet starts from the shared positions/widths. */
export default function PairSettingsEditor({ pairs, value, shared, onChange, randomizersData, moduleName }: {
    /** [a, b] side indices, a < b */
    pairs: [number, number][];
    value: unknown;
    shared: { positions: unknown[]; widths: unknown[]; positionsB?: unknown[]; widthsB?: unknown[] };
    onChange: (v: PairSettings) => void;
    randomizersData?: RandomizersData;
    moduleName?: string;
}) {
    const settings: PairSettings = value && typeof value === 'object' && !Array.isArray(value) ? value as PairSettings : {};
    const patch = (key: string, field: 'positions' | 'widths' | 'separate' | 'positions_b' | 'separate_widths' | 'widths_b', v: unknown) => {
        const own = settings[key] ?? {};
        onChange({ ...settings, [key]: { ...own, positions: own.positions ?? shared.positions, widths: own.widths ?? shared.widths, [field]: v } });
    };
    if (pairs.length === 0) return null;
    return (
        <div data-testid="pair-settings">
            {pairs.map(([a, b]) => {
                const key = `${a}-${b}`;
                const own = settings[key] ?? {};
                return (
                    <div key={key} className="border rounded p-2 mb-1" style={{ background: 'rgba(0,0,0,0.02)' }} data-testid={`pair-settings-${key}`}>
                        <div style={{ fontSize: '0.78rem', fontWeight: 600, marginBottom: 2 }}>Sides {a} ↔ {b}</div>
                        {(['positions', 'widths'] as const).map(field => (
                            <GlassParamRow key={field}>
                                <span className="glass-param-row-label" style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.67)', minWidth: '3.6rem' }}>{field}</span>
                                <div className="glass-param-row-control">
                                    <ListEditor value={own[field] ?? shared[field]} onChange={v => patch(key, field, v)} elementType="float"
                                        paramDefault={shared[field]} paramName={field} moduleName={moduleName} randomizersData={randomizersData} />
                                </div>
                            </GlassParamRow>
                        ))}
                        {/* The second side of the pair normally takes the same touch points; here it can have its own (same count: the shorter list is filled up with the last entries of the longer). */}
                        <GlassParamRow>
                            <GlassCheck type="switch" id={`pair-separate-${key}`} data-testid={`pair-separate-${key}`} checked={!!own.separate}
                                onChange={e => patch(key, 'separate', e.target.checked)} label={<span style={{ fontSize: '0.72rem' }}>Own positions on side {b}</span>} />
                        </GlassParamRow>
                        {/* Same for the widths: the second side of the pair can have its own (cycled over the stripes, so no equalizing). */}
                        <GlassParamRow>
                            <GlassCheck type="switch" id={`pair-separate-widths-${key}`} data-testid={`pair-separate-widths-${key}`} checked={!!own.separate_widths}
                                onChange={e => patch(key, 'separate_widths', e.target.checked)} label={<span style={{ fontSize: '0.72rem' }}>Own widths on side {b}</span>} />
                        </GlassParamRow>
                        {own.separate_widths && (
                            <GlassParamRow>
                                <span className="glass-param-row-label" style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.67)', minWidth: '3.6rem' }}>widths {b}</span>
                                <div className="glass-param-row-control">
                                    <ListEditor value={own.widths_b ?? shared.widthsB ?? shared.widths} onChange={v => patch(key, 'widths_b', v)} elementType="float"
                                        paramDefault={shared.widthsB ?? shared.widths} paramName="widths_b" moduleName={moduleName} randomizersData={randomizersData} />
                                </div>
                            </GlassParamRow>
                        )}
                        {own.separate && (
                            <GlassParamRow>
                                <span className="glass-param-row-label" style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.67)', minWidth: '3.6rem' }}>positions {b}</span>
                                <div className="glass-param-row-control">
                                    <ListEditor value={own.positions_b ?? shared.positionsB ?? shared.positions} onChange={v => patch(key, 'positions_b', v)} elementType="float"
                                        paramDefault={shared.positionsB ?? shared.positions} paramName="positions_b" moduleName={moduleName} randomizersData={randomizersData} />
                                </div>
                            </GlassParamRow>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
