import { useState } from 'react';
import { Form, Badge } from 'react-bootstrap';

export type ParamInfo = {
    name: string;
    default: number | string | boolean | null | unknown[];
    type: string;
    description?: string;
};

export type ParamMode = 'static' | 'random' | 'reactive';

export type NumberInputConfig = {
    min?: number;
    max?: number;
    step?: number;
};

type ParameterRendererProps = {
    param: ParamInfo;
    value: unknown;
    onChange: (v: unknown) => void;
    disabled?: boolean;
    showMode?: boolean;
    mode?: ParamMode;
    onModeChange?: (m: ParamMode) => void;
    randomizersData?: Record<string, ParamInfo[]>;
    numberInputConfigs?: Record<string, NumberInputConfig>;
};

export function parseToken(s: string): unknown {
    const n = Number(s);
    return s.trim() !== '' && !isNaN(n) ? n : s;
}

export function ModeSelect({ mode, onChange }: { mode: ParamMode; onChange: (m: ParamMode) => void }) {
    return (
        <select value={mode} onChange={e => onChange(e.target.value as ParamMode)}
            style={{ fontSize: '0.65rem', border: '1px solid #dee2e6', borderRadius: '3px', padding: '1px 2px', background: '#f8f9fa', color: '#666', cursor: 'pointer', flexShrink: 0 }}>
            <option value="static">Static</option>
            <option value="random">Random</option>
            <option value="reactive" disabled>Reactive</option>
        </select>
    );
}

export function ChipListEditor({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
    const items: unknown[] = Array.isArray(value) ? value : [];
    const [draft, setDraft] = useState('');
    const [dragIdx, setDragIdx] = useState<number | null>(null);

    const commit = () => {
        const parts = draft.split(',').map(s => s.trim()).filter(Boolean);
        if (!parts.length) return;
        onChange([...items, ...parts.map(parseToken)]);
        setDraft('');
    };

    const handleKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === ',' || e.key === 'Enter') { e.preventDefault(); commit(); }
        if (e.key === 'Backspace' && draft === '' && items.length > 0)
            onChange(items.slice(0, -1));
    };

    const remove = (i: number) => onChange(items.filter((_, idx) => idx !== i));

    const handleDragStart = (e: React.DragEvent<HTMLSpanElement>, i: number) => {
        setDragIdx(i);
        e.dataTransfer.effectAllowed = 'move';
    };

    const handleDragOver = (e: React.DragEvent<HTMLSpanElement>, i: number) => {
        e.preventDefault();
        if (dragIdx === null || dragIdx === i) return;
        const newItems = [...items];
        const dragItem = newItems[dragIdx];
        newItems.splice(dragIdx, 1);
        newItems.splice(i, 0, dragItem);
        setDragIdx(i);
        onChange(newItems);
    };

    const handleDragEnd = () => {
        setDragIdx(null);
    };

    return (
        <div className="d-flex align-items-center flex-wrap gap-1 border rounded px-1 py-1"
            style={{ minHeight: '1.8rem', background: '#fff', cursor: 'text' }}
            onClick={e => (e.currentTarget.querySelector('input') as HTMLInputElement | null)?.focus()}>
            {items.map((item, i) => (
                <span key={i}
                    draggable
                    onDragStart={(e) => handleDragStart(e, i)}
                    onDragOver={(e) => handleDragOver(e, i)}
                    onDragEnd={handleDragEnd}
                    className="d-flex align-items-center gap-1"
                    style={{
                        background: dragIdx === i ? '#d4e4ff' : '#e9ecef',
                        borderRadius: '3px',
                        padding: '0 4px',
                        fontSize: '0.75rem',
                        fontFamily: 'monospace',
                        lineHeight: '1.5',
                        cursor: 'grab',
                        opacity: dragIdx !== null && dragIdx !== i ? 0.6 : 1,
                        transition: 'all 0.2s'
                    }}>
                    {typeof item === 'object' ? JSON.stringify(item) : String(item ?? '')}
                    <button onClick={() => remove(i)}
                        style={{ background: 'none', border: 'none', padding: 0, lineHeight: 1, cursor: 'pointer', color: '#888', fontSize: '0.7rem' }}>×</button>
                </span>
            ))}
            <input
                style={{ border: 'none', outline: 'none', minWidth: '3rem', flex: 1, fontSize: '0.75rem', fontFamily: 'monospace', background: 'transparent' }}
                value={draft}
                placeholder={items.length === 0 ? 'values…' : ''}
                onChange={e => setDraft(e.target.value)}
                onKeyDown={handleKey}
                onBlur={() => { if (draft.trim()) commit(); }}
            />
        </div>
    );
}

export function TupleEditor({ value, info, onChange }: { value: unknown; info: ParamInfo; onChange: (v: unknown) => void }) {
    const def = Array.isArray(info.default) ? info.default as number[] : [];
    const n = def.length || 2;
    const items: unknown[] = Array.isArray(value) && (value as unknown[]).length === n
        ? (value as unknown[])
        : def.length > 0 ? [...def] : Array(n).fill(0);

    const update = (i: number, raw: string) => {
        const next = [...items];
        const v = parseFloat(raw);
        next[i] = isNaN(v) ? raw : v;
        onChange(next);
    };

    return (
        <div className="d-flex gap-1">
            {items.map((item, i) => (
                <Form.Control key={i} size="sm" type="number" step="any"
                    value={typeof item === 'number' ? item : String(item ?? '')}
                    onChange={e => update(i, e.target.value)}
                    style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}
                />
            ))}
        </div>
    );
}

function renderInputControl(
    param: ParamInfo,
    val: unknown,
    onChange: (v: unknown) => void,
    disabled: boolean = false,
    config?: NumberInputConfig,
) {
    if (param.type === 'tuple') return <TupleEditor value={val} info={param} onChange={onChange} />;
    if (param.type === 'list') return <ChipListEditor value={val} onChange={onChange} />;
    if (param.type === 'bool') {
        return <Form.Check type="switch" id={`param-${param.name}`} checked={!!val}
            onChange={e => onChange(e.target.checked)} disabled={disabled} />;
    }
    if (param.type === 'int') {
        return <Form.Control size="sm" type="number" step={config?.step || 1} value={val as number ?? ''}
            onChange={e => onChange(e.target.value === '' ? '' : parseInt(e.target.value))}
            min={config?.min} max={config?.max} disabled={disabled} />;
    }
    if (param.type === 'float') {
        return <Form.Control size="sm" type="number" step={config?.step || 'any'} value={val as number ?? ''}
            onChange={e => onChange(e.target.value === '' ? '' : parseFloat(e.target.value))}
            min={config?.min} max={config?.max} disabled={disabled} />;
    }
    return <Form.Control size="sm" type="text" value={val as string ?? ''}
        onChange={e => onChange(e.target.value)} disabled={disabled} />;
}

export function ParameterRenderer({
    param,
    value,
    onChange,
    disabled = false,
    showMode = false,
    mode = 'static',
    onModeChange,
    randomizersData,
    numberInputConfigs,
}: ParameterRendererProps) {
    const config = numberInputConfigs?.[param.name];
    const isDisabled = disabled;

    return (
        <div className="d-flex align-items-center gap-2 mb-2">
            <label style={{ minWidth: '6rem', fontSize: '0.75rem', fontWeight: 500, opacity: isDisabled ? 0.5 : 1 }}>
                {param.name}
                {param.type && <Badge bg="secondary" style={{ fontSize: '0.55rem', marginLeft: '3px' }}>{param.type}</Badge>}
            </label>
            {showMode && onModeChange && (
                <ModeSelect mode={mode} onChange={onModeChange} />
            )}
            <div style={{ flex: 1, opacity: isDisabled ? 0.5 : 1 }}>
                {renderInputControl(param, value ?? param.default, onChange, isDisabled, config)}
            </div>
        </div>
    );
}
