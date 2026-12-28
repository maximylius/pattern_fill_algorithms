import { useState, useRef, useEffect } from 'react';
import { Form } from 'react-bootstrap';
import { OpDef } from './chainTypes';
import { OPERATIONS } from './chainOperations';
import { OP_ICONS } from './chainOpIcons';

// ---------------------------------------------------------------------------
// OpSelector — searchable single-select dropdown for operations
// ---------------------------------------------------------------------------

export function OpSelector({ value, onChange, placeholder = 'Select operation…' }: {
  value: string | null;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  const current = value ? OPERATIONS.find(o => o.value === value) : null;
  const q = search.toLowerCase();
  const filteredCombine = OPERATIONS.filter(o => o.group === 'combine' && o.label.toLowerCase().includes(q));
  const filteredEdit    = OPERATIONS.filter(o => o.group === 'edit'    && o.label.toLowerCase().includes(q));

  const groupHeader = (label: string, bordered: boolean) => (
    <div className={`px-2 pt-1 ${bordered ? 'border-top' : ''}`}
      style={{ fontSize: '0.62rem', color: 'rgba(0,0,0,0.47)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
      {label}
    </div>
  );

  const opRow = (o: OpDef) => (
    <div key={o.value}
      className={`px-2 py-1 d-flex align-items-center gap-2 ${o.value === value ? 'bg-primary text-white' : ''}`}
      style={{ cursor: 'pointer', fontSize: '0.78rem' }}
      onMouseDown={() => { onChange(o.value); setOpen(false); setSearch(''); }}>
      {OP_ICONS[o.value] && (
        <span style={{ fontSize: '1rem', lineHeight: 1, flexShrink: 0 }}>{OP_ICONS[o.value]}</span>
      )}
      {o.label}
    </div>
  );

  return (
    <div ref={ref} className="position-relative" style={{ minWidth: '10rem', flexShrink: 0 }}>
      {!open && current && OP_ICONS[current.value] && (
        <span style={{
          position: 'absolute', left: '7px', top: '50%', transform: 'translateY(-50%)',
          fontSize: '1rem', lineHeight: 1, zIndex: 1, pointerEvents: 'none', color: 'rgba(0,0,0,0.67)',
        }}>
          {OP_ICONS[current.value]}
        </span>
      )}
      <Form.Control size="sm"
        value={open ? search : (current?.label ?? '')}
        placeholder={placeholder}
        onFocus={() => { setSearch(''); setOpen(true); }}
        onChange={e => setSearch(e.target.value)}
        style={{ fontSize: '0.75rem', paddingLeft: (!open && current && OP_ICONS[current.value]) ? '1.9rem' : undefined }}
      />
      {open && (filteredCombine.length > 0 || filteredEdit.length > 0) && (
        <div className="border rounded shadow"
          style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 400, maxHeight: '200px', overflowY: 'auto', background: '#fff' }}>
          {filteredCombine.length > 0 && (
            <>{groupHeader('Combine', false)}{filteredCombine.map(opRow)}</>
          )}
          {filteredEdit.length > 0 && (
            <>{groupHeader('Edit', filteredCombine.length > 0)}{filteredEdit.map(opRow)}</>
          )}
        </div>
      )}
    </div>
  );
}
