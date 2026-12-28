import { useState } from 'react';

/** A list of free-text entries: type, press Enter, and it becomes a chip (commas and other characters are part of the text; nothing is
 *  split). Click x or press Backspace in the empty field to remove, drag a chip to reorder. `validate` can refuse an entry (return the
 *  reason): e.g. numbers only. */
export function TokenListInput({ value, onChange, placeholder, validate, testId }: {
    value: string[];
    onChange: (next: string[]) => void;
    placeholder?: string;
    validate?: (entry: string) => string | null;
    testId?: string;
}) {
    const [draft, setDraft] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [dragIdx, setDragIdx] = useState<number | null>(null);

    const commit = () => {
        const text = draft.trim();
        if (!text) return;
        const why = validate?.(text) ?? null;
        if (why) { setError(why); return; }
        setError(null);
        onChange([...value, text]);
        setDraft('');
    };

    return (
        <div data-testid={testId}>
            <div className="d-flex flex-wrap align-items-center gap-1 px-1 py-1"
                style={{ minHeight: '1.8rem', background: 'var(--glass-form-bg)', border: '1px solid var(--glass-form-border)', borderRadius: 'var(--glass-form-radius)' }}>
                {value.map((entry, i) => (
                    <span key={`${entry}-${i}`} draggable
                        onDragStart={e => { setDragIdx(i); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', entry); }}
                        onDragOver={e => {
                            e.preventDefault();
                            if (dragIdx === null || dragIdx === i) return;
                            const next = [...value];
                            next.splice(i, 0, next.splice(dragIdx, 1)[0]);
                            setDragIdx(i);
                            onChange(next);
                        }}
                        onDragEnd={() => setDragIdx(null)}
                        style={{ background: dragIdx === i ? '#d4e4ff' : '#e9ecef', borderRadius: 3, padding: '0 4px', fontSize: '0.75rem', display: 'inline-flex', alignItems: 'center', gap: 3, cursor: 'grab' }}>
                        {entry}
                        <button type="button" aria-label={`Remove ${entry}`} onClick={() => onChange(value.filter((_, k) => k !== i))}
                            style={{ background: 'none', border: 'none', padding: 0, lineHeight: 1, cursor: 'pointer', color: 'rgba(0,0,0,0.47)', fontSize: '0.7rem' }}>×</button>
                    </span>
                ))}
                <input value={draft} placeholder={value.length === 0 ? placeholder : 'add…'}
                    onChange={e => { setDraft(e.target.value); setError(null); }}
                    onKeyDown={e => {
                        if (e.key === 'Enter') { e.preventDefault(); commit(); }
                        else if (e.key === 'Backspace' && draft === '' && value.length > 0) onChange(value.slice(0, -1));
                    }}
                    onBlur={commit}
                    style={{ flex: 1, minWidth: '4rem', border: 'none', outline: 'none', background: 'transparent', fontSize: '0.75rem' }} />
            </div>
            {error && <div style={{ color: '#dc3545', fontSize: '0.68rem' }}>{error}</div>}
        </div>
    );
}

export default TokenListInput;
