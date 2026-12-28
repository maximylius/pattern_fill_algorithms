import { Tip, TipText } from '../../ui/Tooltip';
import React, { useState, useRef, useEffect } from 'react';
import { TbChecks, TbTarget } from 'react-icons/tb';

/** The shape tag being dragged between (or within) the shape selectors: `remove` takes it out of its own list. */
let shapeTagDrag: { id: string; owner: object; remove: () => void } | null = null;

export function ShapeSelector({ value, onChange, shapeEntries, selectedShapeIds = [], onStartPicking, onHoverShape, isInvalid = false }: {
  value: string[];
  onChange: (v: string[]) => void;
  shapeEntries: { id: string; label: string; shapeClass?: string; icon?: React.ReactNode }[];
  selectedShapeIds?: string[];
  onStartPicking?: (onPicked: (id: string | null) => void) => void;
  onHoverShape?: (id: string | null) => void;
  isInvalid?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // Tags can be dragged to reorder them, or into another selector (they move there).
  const selfRef = useRef({});
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  valueRef.current = value;
  onChangeRef.current = onChange;
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const dropIndexFor = (e: React.DragEvent, index: number) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return e.clientX < r.left + r.width / 2 ? index : index + 1;
  };
  const handleDrop = () => {
    const d = shapeTagDrag;
    const at = dropIndex ?? valueRef.current.length;
    setDropIndex(null);
    shapeTagDrag = null;
    if (!d) return;
    const without = valueRef.current.filter(x => x !== d.id);
    // the target index counted the dragged tag itself when it came from this very list
    const removedBefore = d.owner === selfRef.current ? valueRef.current.slice(0, at).filter(x => x === d.id).length : 0;
    const next = [...without.slice(0, at - removedBefore), d.id, ...without.slice(at - removedBefore)];
    onChange(next);
    // Moved from another selector: take it out there once this update is through (two updates of the same chain at once could clash).
    if (d.owner !== selfRef.current) setTimeout(d.remove, 0);
  };

  // Lookup label for a given id (or the value itself for predefined shapes)
  const getLabel = (id: string) => shapeEntries.find(e => e.id === id)?.label ?? id;
  const getIcon = (id: string) => shapeEntries.find(e => e.id === id)?.icon;
  const typeIcon = (id: string) => { const i = getIcon(id); return i ? <span className="shapes-table-typeicon" style={{ minWidth: 0, fontSize: '0.95rem' }}>{i}</span> : null; };

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) { setOpen(false); onHoverShape?.(null); }
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const add = (id: string) => {
    if (!value.includes(id)) onChange([...value, id]);
    setSearch('');
    onHoverShape?.(null);
  };
  const remove = (id: string) => onChange(value.filter(v => v !== id));

  const addSelected = () => {
    const toAdd = selectedShapeIds.filter(id => !value.includes(id));
    if (toAdd.length) onChange([...value, ...toAdd]);
  };

  const handlePick = () => {
    if (!onStartPicking) return;
    setPicking(true);
    onStartPicking(id => {
      if (id) add(id);
      setPicking(false);
    });
  };

  const q = search.toLowerCase();
  const filteredLoaded = shapeEntries.filter(e => e.label.toLowerCase().includes(q) && !value.includes(e.id));
  const hasResults = filteredLoaded.length > 0;

  const btnStyle: React.CSSProperties = {
    border: '1px solid #ccc', borderRadius: '3px', background: 'none',
    padding: '2px 4px', lineHeight: 1, cursor: 'pointer', fontSize: '0.85rem',
    display: 'flex', alignItems: 'center', flexShrink: 0,
  };

  return (
    <div className="d-flex align-items-start gap-1 flex-grow-1">
    <div ref={ref} className="position-relative flex-grow-1">
      <div
        className="d-flex flex-wrap align-items-center gap-1 border rounded px-1 py-1"
        style={{ minHeight: '2rem', background: '#fff', cursor: 'text', borderColor: isInvalid ? '#dc3545' : undefined }}
        onClick={() => setOpen(true)}
        onDragOver={e => { if (shapeTagDrag) { e.preventDefault(); setDropIndex(i => i ?? valueRef.current.length); } }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropIndex(null); }}
        onDrop={e => { e.preventDefault(); handleDrop(); }}
      >
        {value.map((v, vi) => (
          <span key={v} className="d-flex align-items-center gap-1"
            draggable
            onDragStart={e => {
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', v);
              shapeTagDrag = { id: v, owner: selfRef.current, remove: () => onChangeRef.current(valueRef.current.filter(x => x !== v)) };
            }}
            onDragEnd={() => { shapeTagDrag = null; setDropIndex(null); }}
            onDragOver={e => { if (shapeTagDrag) { e.preventDefault(); e.stopPropagation(); setDropIndex(dropIndexFor(e, vi)); } }}
            style={{
              background: '#e9ecef', borderRadius: '3px', padding: '1px 5px', fontSize: '0.72rem', lineHeight: 1.4,
              userSelect: 'none', cursor: 'grab',
              boxShadow: dropIndex === vi ? '-2px 0 0 #0d6efd' : dropIndex === vi + 1 && vi === value.length - 1 ? '2px 0 0 #0d6efd' : undefined,
            }}
            onMouseEnter={() => onHoverShape?.(v)}
            onMouseLeave={() => onHoverShape?.(null)}>
            {typeIcon(v)}<span>{getLabel(v)}</span>
            <Tip content={<TipText title="Remove shape">Takes it out of this list.</TipText>}><button
              onClick={e => { e.stopPropagation(); remove(v); }}
              style={{ background: 'none', border: 'none', padding: 0, lineHeight: 1, cursor: 'pointer', color: 'rgba(0,0,0,0.47)', fontSize: '0.65rem' }}>
              ×
            </button></Tip>
          </span>
        ))}
        <input
          style={{ border: 'none', outline: 'none', minWidth: '4rem', flex: 1, fontSize: '0.75rem', background: 'transparent' }}
          value={search}
          disabled={hasResults ? false : true}
          placeholder={value.length === 0 ? hasResults ? 'Search shapes…' : 'No shapes found. Create shapes first.' : ''}
          onChange={e => { setSearch(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
        />
      </div>

      {open && hasResults && (
        <div className="border rounded shadow"
          style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 400, maxHeight: '160px', overflowY: 'auto', background: '#fff' }}>
          {filteredLoaded.length > 0 && (
            <>
              <div className="px-2 pt-1"
                style={{ fontSize: '0.62rem', color: 'rgba(0,0,0,0.47)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Currently loaded
              </div>
              {filteredLoaded.map(e => (
                <div key={e.id} className="px-2 py-1 d-flex align-items-center gap-2" style={{ cursor: 'pointer', fontSize: '0.78rem' }}
                  onMouseEnter={() => onHoverShape?.(e.id)} onMouseLeave={() => onHoverShape?.(null)}
                  onMouseDown={() => add(e.id)}>
                  {typeIcon(e.id)}<span>{e.label}</span>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
      <button title="Add selected shapes" style={{ ...btnStyle, color: selectedShapeIds.length ? '#0d6efd' : '#aaa' }}
        onClick={addSelected} disabled={!selectedShapeIds.length}>
        <TbChecks />
      </button>
      <button title="Pick shape from canvas" style={{ ...btnStyle, color: picking ? '#0d6efd' : '#555' }}
        onClick={handlePick} disabled={!onStartPicking}>
        <TbTarget />
      </button>
    </div>
  );
}
