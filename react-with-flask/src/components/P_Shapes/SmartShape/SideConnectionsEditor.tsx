import { useState } from 'react';
import { GlassParamRow } from '../GlassForm/GlassParamRow';
import { GlassSelect } from '../GlassForm/GlassInput';
import { GlassButton } from '../GlassForm/GlassButton';
import { Tip } from '../../ui/Tooltip';
import { paramTooltipContent } from './ParamRow';
import type { ParamInfo } from '../../../parameterHelpers';

/** Side-pair picker of the striped polygons; the value is always a list of 'a-b' strings. `pairs`: any pair that is not connected yet can be added
 *  (Striped Polygon). `opposite`: one toggle per directly opposite pair (the Even Polygon and Trapezoid presets).
 *  Sides are numbered from 0 = bottom side, counter-clockwise. */
export default function SideConnectionsEditor({ param, kind, n, value, onChange }: {
    param: ParamInfo;
    kind: 'pairs' | 'opposite';
    n: number;
    value: unknown;
    onChange: (v: unknown) => void;
}) {
    const [draft, setDraft] = useState('');
    const list = Array.isArray(value) ? value : [];
    const label = (
        <div style={{ minWidth: '7rem', maxWidth: '7rem', paddingTop: '3px' }}>
            <Tip content={paramTooltipContent(param)}><span style={{ fontSize: '0.78rem' }}>{param.name}</span></Tip>
        </div>
    );

    if (kind === 'opposite') {
        const half = Math.max(2, Math.floor(n / 2));
        const key = (i: number) => `${i}-${i + half}`;
        const norm = (v: unknown) => { const m = String(v).match(/^\s*(\d+)\s*[-,]\s*(\d+)\s*$/); return m ? `${Math.min(Number(m[1]), Number(m[2]))}-${Math.max(Number(m[1]), Number(m[2]))}` : ''; };
        const on = new Set(list.map(norm));
        const toggle = (i: number) => {
            const next = new Set(on);
            if (next.has(key(i))) next.delete(key(i)); else next.add(key(i));
            onChange(Array.from({ length: half }, (_, k) => key(k)).filter(k => next.has(k)));
        };
        return (
            <GlassParamRow align="start">
                {label}
                <div className="glass-param-row-control d-flex flex-wrap gap-1" data-testid="param-opposite-sides">
                    {Array.from({ length: half }, (_, i) => (
                        <GlassButton key={i} size="sm" variant={on.has(key(i)) ? 'primary' : 'outline-secondary'} data-testid={`opposite-pair-${i}`} onClick={() => toggle(i)}>
                            {i} ↔ {i + half}
                        </GlassButton>
                    ))}
                </div>
            </GlassParamRow>
        );
    }

    const norm = (s: unknown): [number, number] | null => {
        const m = String(s).match(/^\s*(\d+)\s*[-,]\s*(\d+)\s*$/);
        if (!m) return null;
        const a = Number(m[1]) % n, b = Number(m[2]) % n;
        return a === b ? null : [Math.min(a, b), Math.max(a, b)];
    };
    const existing = list.map(norm).filter((p): p is [number, number] => p !== null);
    const taken = new Set(existing.map(([a, b]) => `${a}-${b}`));
    const free: string[] = [];
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (!taken.has(`${a}-${b}`)) free.push(`${a}-${b}`);
    const add = () => {
        const pick = draft && free.includes(draft) ? draft : free[0];
        if (pick) { onChange([...existing.map(([a, b]) => `${a}-${b}`), pick]); setDraft(''); }
    };
    return (
        <GlassParamRow align="start">
            {label}
            <div className="glass-param-row-control" data-testid="param-connections">
                <div className="d-flex flex-wrap gap-1 mb-1">
                    {existing.length === 0 && <span style={{ fontSize: '0.72rem', opacity: 0.6 }}>No stripes yet</span>}
                    {existing.map(([a, b]) => (
                        <GlassButton key={`${a}-${b}`} size="sm" variant="outline-primary" title="Remove this connection" data-testid={`connection-${a}-${b}`}
                            onClick={() => onChange(existing.filter(([x, y]) => !(x === a && y === b)).map(([x, y]) => `${x}-${y}`))}>
                            {a} ↔ {b} ×
                        </GlassButton>
                    ))}
                </div>
                {free.length > 0 && (
                    <div className="d-flex gap-1">
                        <GlassSelect size="sm" data-testid="connection-add-select" value={free.includes(draft) ? draft : free[0]} onChange={e => setDraft(e.target.value)}>
                            {free.map(f => <option key={f} value={f}>{f.replace('-', ' ↔ ')}</option>)}
                        </GlassSelect>
                        <GlassButton size="sm" variant="outline-secondary" data-testid="connection-add" onClick={add}>Add</GlassButton>
                    </div>
                )}
            </div>
        </GlassParamRow>
    );
}
