import { useState, useRef, useEffect } from 'react';
import { Form, Button } from 'react-bootstrap';
import { GiRollingDices } from 'react-icons/gi';
import { TbRotateClockwise2, TbChecks, TbTarget } from 'react-icons/tb';
import { MdOutlineOpenWith } from 'react-icons/md';
import { type ParamMode, ModeSelect } from './ParameterRenderer';
import { type RandomizersData, RandomizerPicker } from './SmartShapeForm';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type OpParam =
  | { name: string; label?: string; type: 'number'; default: number; step?: number | 'any'; width?: string }
  | { name: string; label?: string; type: 'enum';   default: string; options: string[] }
  | { name: string; label?: string; type: 'bool';   default: boolean };

type RandomizerValue = { __type__: string; [key: string]: unknown };
type OpParamValue = number | string | boolean | RandomizerValue;

type OpDef = {
  value: string;
  label: string;
  group: 'combine' | 'edit';
  params?: OpParam[];
};

/** Recursive node: a set of input shapes with a chain of operations applied sequentially */
type ChainNode = {
  id: string;
  shapes: string[];
  ops: ChainNodeOp[];
};

/** One operation step in a ChainNode */
type ChainNodeOp = {
  id: string;
  operation: string | null;
  params: Record<string, OpParamValue>;
  paramModes: Record<string, ParamMode>;
  secondaryInput: ChainNode;  // used only for combine-group ops
  collapsed: boolean;
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const OPERATIONS: OpDef[] = [
  { value: 'intersection',         label: 'Intersection',         group: 'combine' },
  { value: 'difference_left',      label: 'Difference (left)',    group: 'combine' },
  { value: 'difference_right',     label: 'Difference (right)',   group: 'combine' },
  { value: 'symmetric_difference', label: 'Sym. Difference',      group: 'combine' },
  { value: 'skeleton_of',          label: 'Skeleton of',          group: 'combine' },
  { value: 'union',                label: 'Union',                group: 'combine' },
  { value: 'group',                label: 'Group',                group: 'combine' },
  {
    value: 'buffer', label: 'Buffer', group: 'edit',
    params: [
      { name: 'distance',     type: 'number', default: 1,       step: 'any', width: '5rem' },
      { name: 'quad_segs',    type: 'number', default: 16,      step: 1,     width: '4rem', label: 'segs' },
      { name: 'cap_style',    type: 'enum',   default: 'round', options: ['round', 'flat', 'square'] },
      { name: 'join_style',   type: 'enum',   default: 'round', options: ['round', 'mitre', 'bevel'] },
      { name: 'mitre_limit',  type: 'number', default: 5.0,     step: 'any', width: '4rem', label: 'mitre lim' },
      { name: 'single_sided', type: 'bool',   default: false },
    ],
  },
  {
    value: 'translate', label: 'Move', group: 'edit',
    params: [
      { name: 'xoff', type: 'number', default: 0.0, step: 'any', width: '5rem' },
      { name: 'yoff', type: 'number', default: 0.0, step: 'any', width: '5rem' },
    ],
  },
  {
    value: 'rotate', label: 'Rotate', group: 'edit',
    params: [
      { name: 'angle',       type: 'number', default: 0.0,      step: 'any', width: '5rem' },
      { name: 'origin',      type: 'enum',   default: 'center', options: ['center', 'centroid'] },
      { name: 'use_radians', type: 'bool',   default: false,    label: 'radians' },
    ],
  },
  {
    value: 'scale', label: 'Scale', group: 'edit',
    params: [
      { name: 'xfact',  type: 'number', default: 1.0, step: 'any', width: '5rem' },
      { name: 'yfact',  type: 'number', default: 1.0, step: 'any', width: '5rem' },
      { name: 'zfact',  type: 'number', default: 1.0, step: 'any', width: '5rem' },
      { name: 'origin', type: 'enum',   default: 'center', options: ['center', 'centroid'] },
    ],
  },
  {
    value: 'simplify', label: 'Simplify', group: 'edit',
    params: [
      { name: 'tolerance',         type: 'number', default: 0.1,  step: 'any', width: '5rem' },
      { name: 'preserve_topology', type: 'bool',   default: true, label: 'keep topology' },
    ],
  },
  {
    value: 'skew', label: 'Skew', group: 'edit',
    params: [
      { name: 'xs',          type: 'number', default: 0.0, step: 'any', width: '5rem' },
      { name: 'ys',          type: 'number', default: 0.0, step: 'any', width: '5rem' },
      { name: 'origin',      type: 'enum',   default: 'center', options: ['center', 'centroid'] },
      { name: 'use_radians', type: 'bool',   default: false, label: 'radians' },
    ],
  },
  {
    value: 'generate_skeleton', label: 'Skeleton', group: 'edit',
    params: [
      { name: 'progress',           type: 'number', default: 0.01,  step: 'any', width: '5rem' },
      { name: 'join_style',         type: 'enum',   default: 'mitre', options: ['round', 'mitre', 'bevel'] },
      { name: 'mitre_limit',        type: 'number', default: 5.0,   step: 'any', width: '4rem', label: 'mitre lim' },
      { name: 'simplify_tolerance', type: 'number', default: 0.001, step: 'any', width: '5rem', label: 'simplify' },
    ],
  },
];

// Venn helper — two overlapping rects, viewBox 0 0 16 12
// left rect: x=0.5..9.5   right rect: x=6.5..15.5   overlap: x=6.5..9.5
const V = ({ leftFill = false, rightFill = false, overlapFill = false, leftDash = false, rightDash = false }) => (
  <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
    <rect x="0.5" y="1.5" width="9" height="9" rx="1"
      fill={leftFill ? 'currentColor' : 'none'} fillOpacity={leftFill ? 0.4 : 1}
      stroke="currentColor" strokeWidth="1" strokeDasharray={leftDash ? '2 1.5' : undefined} />
    <rect x="6.5" y="1.5" width="9" height="9" rx="1"
      fill={rightFill ? 'currentColor' : 'none'} fillOpacity={rightFill ? 0.4 : 1}
      stroke="currentColor" strokeWidth="1" strokeDasharray={rightDash ? '2 1.5' : undefined} />
    {overlapFill && <rect x="6.5" y="1.5" width="3" height="9" fill="currentColor" fillOpacity="0.55" />}
  </svg>
);

// Icons for each operation value
const OP_ICONS: Record<string, React.ReactNode> = {
  // Combine
  intersection:         <V overlapFill />,
  union:                <V leftFill rightFill />,
  difference_left:      <V leftFill rightDash />,
  difference_right:     <V rightFill leftDash />,
  symmetric_difference: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="0.5" y="1.5" width="9" height="9" rx="1" fill="none" stroke="currentColor" strokeWidth="1" />
      <rect x="6.5" y="1.5" width="9" height="9" rx="1" fill="none" stroke="currentColor" strokeWidth="1" />
      <rect x="0.5" y="1.5" width="6"   height="9" fill="currentColor" fillOpacity="0.4" />
      <rect x="9.5" y="1.5" width="6"   height="9" fill="currentColor" fillOpacity="0.4" />
    </svg>
  ),
  group: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="1" y="4" width="10" height="7.5" rx="1" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1" />
      <rect x="5" y="0.5" width="10" height="7.5" rx="1" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1" />
    </svg>
  ),
  skeleton_of: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="0.5" y="0.5" width="15" height="11" rx="1" fill="none" stroke="currentColor" strokeWidth="0.8" strokeDasharray="2 1.5" />
      <line x1="8" y1="2" x2="8" y2="10" stroke="currentColor" strokeWidth="1.2" />
      <line x1="2" y1="6" x2="14" y2="6" stroke="currentColor" strokeWidth="1.2" />
      <line x1="2" y1="2.5" x2="8" y2="6" stroke="currentColor" strokeWidth="0.7" />
      <line x1="14" y1="2.5" x2="8" y2="6" stroke="currentColor" strokeWidth="0.7" />
      <line x1="2" y1="9.5" x2="8" y2="6" stroke="currentColor" strokeWidth="0.7" />
      <line x1="14" y1="9.5" x2="8" y2="6" stroke="currentColor" strokeWidth="0.7" />
    </svg>
  ),
  // Edit
  buffer: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="4" y="3" width="8" height="6" rx="0.5" fill="currentColor" fillOpacity="0.45" stroke="currentColor" strokeWidth="1" />
      <rect x="1" y="0.5" width="14" height="11" rx="1" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="2 1.5" />
    </svg>
  ),
  translate:   <MdOutlineOpenWith style={{ fontSize: '1em', verticalAlign: 'middle' }} />,
  rotate:      <TbRotateClockwise2 style={{ fontSize: '1em', verticalAlign: 'middle' }} />,
  scale: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="0.5" y="0.5" width="7"   height="5.5" rx="0.5" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1" />
      <rect x="4.5" y="4"   width="11"  height="7.5" rx="0.5" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1" />
      <line x1="7.5" y1="6" x2="4.5" y2="4" stroke="currentColor" strokeWidth="0.9" strokeDasharray="1.5 1" />
    </svg>
  ),
  simplify: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <polyline points="1,9 3,4 5,7.5 7,3 9,6.5 11,2.5 15,6" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.35" />
      <line x1="1" y1="8.5" x2="15" y2="3.5" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  ),
  skew: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="1" y="1.5" width="10" height="9" rx="0.5" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="2 1.5" />
      <polygon points="4,10.5 8,1.5 15,1.5 11,10.5" fill="currentColor" fillOpacity="0.35" stroke="currentColor" strokeWidth="1" />
    </svg>
  ),
  generate_skeleton: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="0.5" y="0.5" width="15" height="11" rx="1" fill="currentColor" fillOpacity="0.1" stroke="currentColor" strokeWidth="0.8" />
      <line x1="8" y1="1.5" x2="8" y2="10.5" stroke="currentColor" strokeWidth="1.5" />
      <line x1="1.5" y1="6" x2="14.5" y2="6" stroke="currentColor" strokeWidth="1.5" />
      <line x1="3" y1="3"   x2="8" y2="6" stroke="currentColor" strokeWidth="0.8" />
      <line x1="13" y1="3"  x2="8" y2="6" stroke="currentColor" strokeWidth="0.8" />
      <line x1="3" y1="9"   x2="8" y2="6" stroke="currentColor" strokeWidth="0.8" />
      <line x1="13" y1="9"  x2="8" y2="6" stroke="currentColor" strokeWidth="0.8" />
    </svg>
  ),
};

const PREDEFINED_SHAPES = ['circle', 'square', 'triangle', 'hexagon', 'star', 'rectangle'];

const uid = () => Math.random().toString(36).slice(2);

function newChainNode(): ChainNode {
  return { id: uid(), shapes: [], ops: [] };
}

function newChainNodeOp(): ChainNodeOp {
  return { id: uid(), operation: null, params: {}, paramModes: {}, secondaryInput: newChainNode(), collapsed: false };
}

// Depth-based left-border colors for nested nodes
const DEPTH_COLORS = ['#c6d8ff', '#d9c6ff', '#c6ffd6', '#ffeac6', '#ffc6d9'];

// ---------------------------------------------------------------------------
// buildOpLabel
// ---------------------------------------------------------------------------

function buildOpLabel(op: ChainNodeOp): string {
  const opDef = op.operation ? OPERATIONS.find(o => o.value === op.operation) : null;
  const label = opDef?.label ?? op.operation ?? '?';
  if (!opDef?.params?.length) return label;
  const parts = opDef.params.map(p => {
    const val = op.params[p.name] ?? p.default;
    if ((op.paramModes?.[p.name] ?? 'static') === 'random' &&
        val !== null && typeof val === 'object' && '__type__' in (val as object)) {
      const rv = val as RandomizerValue;
      const name = String(rv.__type__).replace(/^Randomizer/, '');
      const args = Object.entries(rv).filter(([k, v]) => k !== '__type__' && v != null && v !== '').map(([, v]) => v);
      return args.length ? `${name}(${args.join(',')})` : name;
    }
    return p.type === 'bool' ? (val ? 'T' : 'F') : String(val ?? p.default);
  });
  return `${label}(${parts.join(', ')})`;
}

// ---------------------------------------------------------------------------
// buildPreview — recursive expression string
// ---------------------------------------------------------------------------

function buildPreview(node: ChainNode): string {
  const sfStr = node.shapes.length > 0 ? node.shapes.join(', ') : '?';
  if (node.ops.length === 0) return sfStr;
  let result = sfStr;
  for (const op of node.ops) {
    const opDef = op.operation ? OPERATIONS.find(o => o.value === op.operation) : null;
    const opLabel = opDef?.label ?? op.operation ?? '?';
    if (opDef?.group === 'combine') {
      result = `(${result} ${opLabel} ${buildPreview(op.secondaryInput)})`;
    } else {
      result = `${opLabel}(${result})`;
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// ShapeSelector — searchable multi-select chip input
// ---------------------------------------------------------------------------

function ShapeSelector({ value, onChange, loadedShapeLabels, selectedShapeLabels = [], onStartPicking, onHoverShape }: {
  value: string[];
  onChange: (v: string[]) => void;
  loadedShapeLabels: string[];
  selectedShapeLabels?: string[];
  onStartPicking?: (onPicked: (label: string | null) => void) => void;
  onHoverShape?: (label: string | null) => void;
}) {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  const add = (label: string) => {
    if (!value.includes(label)) onChange([...value, label]);
    setSearch('');
  };
  const remove = (label: string) => onChange(value.filter(v => v !== label));

  const addSelected = () => {
    const toAdd = selectedShapeLabels.filter(l => !value.includes(l));
    if (toAdd.length) onChange([...value, ...toAdd]);
  };

  const handlePick = () => {
    if (!onStartPicking) return;
    setPicking(true);
    onStartPicking(label => {
      if (label) add(label);
      setPicking(false);
    });
  };

  const q = search.toLowerCase();
  const filteredLoaded = loadedShapeLabels.filter(l => l.toLowerCase().includes(q) && !value.includes(l));
  const filteredPredef = PREDEFINED_SHAPES.filter(s => s.toLowerCase().includes(q) && !value.includes(s));
  const hasResults = filteredLoaded.length > 0 || filteredPredef.length > 0;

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
        style={{ minHeight: '2rem', background: '#fff', cursor: 'text' }}
        onClick={() => setOpen(true)}
      >
        {value.map(v => (
          <span key={v} className="d-flex align-items-center gap-1"
            style={{ background: '#e9ecef', borderRadius: '3px', padding: '1px 5px', fontSize: '0.72rem', lineHeight: 1.4 }}
            onMouseEnter={() => onHoverShape?.(v)}
            onMouseLeave={() => onHoverShape?.(null)}>
            {v}
            <button
              onClick={e => { e.stopPropagation(); remove(v); }}
              style={{ background: 'none', border: 'none', padding: 0, lineHeight: 1, cursor: 'pointer', color: '#888', fontSize: '0.65rem' }}>
              ×
            </button>
          </span>
        ))}
        <input
          style={{ border: 'none', outline: 'none', minWidth: '4rem', flex: 1, fontSize: '0.75rem', background: 'transparent' }}
          value={search}
          placeholder={value.length === 0 ? 'Search shapes…' : ''}
          onChange={e => { setSearch(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
        />
      </div>

      {open && hasResults && (
        <div className="border rounded bg-white shadow"
          style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 400, maxHeight: '160px', overflowY: 'auto' }}>
          {filteredLoaded.length > 0 && (
            <>
              <div className="px-2 pt-1"
                style={{ fontSize: '0.62rem', color: '#888', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Currently loaded
              </div>
              {filteredLoaded.map(l => (
                <div key={l} className="px-2 py-1" style={{ cursor: 'pointer', fontSize: '0.78rem' }}
                  onMouseDown={() => add(l)}>{l}</div>
              ))}
            </>
          )}
          {filteredPredef.length > 0 && (
            <>
              <div className={`px-2 pt-1 ${filteredLoaded.length > 0 ? 'border-top' : ''}`}
                style={{ fontSize: '0.62rem', color: '#888', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Pre-defined
              </div>
              {filteredPredef.map(s => (
                <div key={s} className="px-2 py-1" style={{ cursor: 'pointer', fontSize: '0.78rem' }}
                  onMouseDown={() => add(s)}>{s}</div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
      <button title="Add selected shapes" style={{ ...btnStyle, color: selectedShapeLabels.length ? '#0d6efd' : '#aaa' }}
        onClick={addSelected} disabled={!selectedShapeLabels.length}>
        <TbChecks />
      </button>
      <button title="Pick shape from canvas" style={{ ...btnStyle, color: picking ? '#0d6efd' : '#555' }}
        onClick={handlePick} disabled={!onStartPicking}>
        <TbTarget />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// OpSelector — searchable single-select dropdown for operations
// ---------------------------------------------------------------------------

function OpSelector({ value, onChange, placeholder = 'Select operation…' }: {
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
      style={{ fontSize: '0.62rem', color: '#888', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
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
          fontSize: '1rem', lineHeight: 1, zIndex: 1, pointerEvents: 'none', color: '#555',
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
        <div className="border rounded bg-white shadow"
          style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 400, maxHeight: '200px', overflowY: 'auto' }}>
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

// ---------------------------------------------------------------------------
// Per-param input renderer
// ---------------------------------------------------------------------------

function OpParamInput({ p, value, onChange, mode, onModeChange, randomizersData }: {
  p: OpParam;
  value: OpParamValue | undefined;
  onChange: (v: OpParamValue) => void;
  mode?: ParamMode;
  onModeChange?: (m: ParamMode) => void;
  randomizersData?: RandomizersData;
}) {
  const label = p.label ?? p.name;

  const staticInput = () => {
    if (p.type === 'enum') {
      return (
        <Form.Select size="sm"
          value={(value as string) ?? p.default}
          onChange={e => onChange(e.target.value)}
          style={{ fontSize: '0.73rem', padding: '1px 4px', minWidth: '5.5rem' }}>
          {p.options.map(o => <option key={o} value={o}>{o}</option>)}
        </Form.Select>
      );
    }
    if (p.type === 'bool') {
      return (
        <Form.Check type="switch"
          checked={(value as boolean) ?? p.default}
          onChange={e => onChange(e.target.checked)}
          style={{ fontSize: '0.73rem' }} />
      );
    }
    return (
      <Form.Control size="sm" type="number"
        step={p.step ?? 'any'}
        style={{ width: p.width ?? '4.5rem', fontSize: '0.73rem' }}
        value={(value as number) ?? p.default}
        onChange={e => onChange(e.target.value === '' ? p.default : parseFloat(e.target.value))} />
    );
  };

  return (
    <div className="d-flex flex-column align-items-start" style={{ flexShrink: 0 }}>
      <div className="d-flex align-items-center gap-1" style={{ marginBottom: '2px' }}>
        <span style={{ fontSize: '0.6rem', color: '#888', lineHeight: 1 }}>{label}</span>
        {mode !== undefined && onModeChange && (
          <ModeSelect mode={mode} onChange={onModeChange} />
        )}
      </div>
      {mode === 'random' && randomizersData
        ? <RandomizerPicker value={value} onChange={v => onChange(v as OpParamValue)} randomizersData={randomizersData} />
        : staticInput()
      }
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared props passed down through recursive ChainNodeEditor
// ---------------------------------------------------------------------------

type SharedEditorProps = {
  loadedShapeLabels: string[];
  randomizersData: RandomizersData;
  selectedShapeLabels: string[];
  onStartPicking: (onPicked: (label: string | null) => void) => void;
  onHoverShape: (label: string | null) => void;
};

// ---------------------------------------------------------------------------
// ChainNodeEditor — recursive component
// ---------------------------------------------------------------------------

function ChainNodeEditor({ node, onUpdate, depth, shared }: {
  node: ChainNode;
  onUpdate: (n: ChainNode) => void;
  depth: number;
  shared: SharedEditorProps;
}) {
  const updateOp = (id: string, patch: Partial<ChainNodeOp>) =>
    onUpdate({ ...node, ops: node.ops.map(op => op.id === id ? { ...op, ...patch } : op) });

  const removeOp = (id: string) =>
    onUpdate({ ...node, ops: node.ops.filter(op => op.id !== id) });

  const addOp = () =>
    onUpdate({ ...node, ops: [...node.ops, newChainNodeOp()] });

  const handleModeChange = (opId: string, paramName: string, newMode: ParamMode, pDefault: number | string | boolean) => {
    const op = node.ops.find(o => o.id === opId);
    if (!op) return;
    const newModes = { ...op.paramModes, [paramName]: newMode };
    const newParams = { ...op.params };
    if (newMode === 'random') {
      const firstType = Object.keys(shared.randomizersData)[0];
      if (firstType) {
        const rparams = (shared.randomizersData[firstType] as { name: string; default: unknown }[]) ?? [];
        const init: RandomizerValue = { __type__: firstType };
        for (const rp of rparams) init[rp.name] = rp.default ?? null;
        newParams[paramName] = init;
      }
    } else {
      newParams[paramName] = pDefault;
    }
    updateOp(opId, { paramModes: newModes, params: newParams });
  };

  const borderColor = DEPTH_COLORS[depth % DEPTH_COLORS.length];

  return (
    <div
      style={depth > 0 ? { borderLeft: `2px solid ${borderColor}`, paddingLeft: '6px' } : undefined}
    >
      {/* Shape selector */}
      <div className="mb-1">
        <ShapeSelector
          value={node.shapes}
          onChange={shapes => onUpdate({ ...node, shapes })}
          loadedShapeLabels={shared.loadedShapeLabels}
          selectedShapeLabels={shared.selectedShapeLabels}
          onStartPicking={shared.onStartPicking}
          onHoverShape={shared.onHoverShape}
        />
      </div>

      {/* Operations */}
      {node.ops.map(op => {
        const opDef = op.operation ? OPERATIONS.find(o => o.value === op.operation) ?? null : null;
        const isCombine = opDef?.group === 'combine';

        if (op.collapsed) {
          return (
            <div key={op.id} className="d-flex align-items-center gap-1 mb-1">
              <span style={{ color: '#aaa', fontSize: '0.85rem' }}>→</span>
              <Button variant="outline-secondary" size="sm"
                style={{ padding: '1px 5px', lineHeight: 1, fontSize: '0.65rem', flexShrink: 0 }}
                onClick={() => updateOp(op.id, { collapsed: false })}>▸</Button>
              <code style={{ fontSize: '0.72rem', color: '#444', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {buildOpLabel(op)}
              </code>
              <Button variant="outline-danger" size="sm"
                style={{ padding: '1px 5px', lineHeight: 1, fontSize: '0.7rem', flexShrink: 0 }}
                onClick={() => removeOp(op.id)}>×</Button>
            </div>
          );
        }

        return (
          <div key={op.id} className="mb-2">
            {/* Op selector row + params */}
            <div className="d-flex align-items-start gap-1">
              <span style={{ color: '#aaa', fontSize: '0.85rem', paddingTop: '5px' }}>→</span>
              <div className="d-flex flex-column gap-1" style={{ flex: 1, minWidth: 0 }}>
                <OpSelector
                  value={op.operation}
                  onChange={v => updateOp(op.id, { operation: v, params: {}, paramModes: {} })}
                />
                {opDef?.params && opDef.params.length > 0 && (
                  <div className="d-flex flex-wrap gap-2 pt-1">
                    {opDef.params.map(p => (
                      <OpParamInput key={p.name} p={p}
                        value={op.params[p.name]}
                        onChange={v => updateOp(op.id, { params: { ...op.params, [p.name]: v } })}
                        mode={opDef.group === 'edit' ? (op.paramModes?.[p.name] ?? 'static') : undefined}
                        onModeChange={opDef.group === 'edit' ? (m => handleModeChange(op.id, p.name, m, p.default)) : undefined}
                        randomizersData={opDef.group === 'edit' ? shared.randomizersData : undefined}
                      />
                    ))}
                  </div>
                )}
              </div>
              <Button variant="outline-secondary" size="sm"
                style={{ padding: '1px 5px', lineHeight: 1, fontSize: '0.65rem', flexShrink: 0, marginTop: '1px' }}
                title="Collapse"
                onClick={() => updateOp(op.id, { collapsed: true })}>▾</Button>
              <Button variant="outline-danger" size="sm"
                style={{ padding: '1px 5px', lineHeight: 1, fontSize: '0.7rem', flexShrink: 0, marginTop: '1px' }}
                onClick={() => removeOp(op.id)}>×</Button>
            </div>

            {/* Secondary input — recursive, only for combine ops */}
            {isCombine && (
              <div style={{ marginLeft: '1rem', display: 'flex', alignItems: 'flex-start', gap: '3px', marginTop: '4px' }}>
                <span style={{ color: '#bbb', fontSize: '1.1rem', lineHeight: '2rem', flexShrink: 0 }}>(</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <ChainNodeEditor
                    node={op.secondaryInput}
                    onUpdate={newSec => updateOp(op.id, { secondaryInput: newSec })}
                    depth={depth + 1}
                    shared={shared}
                  />
                </div>
                <span style={{ color: '#bbb', fontSize: '1.1rem', lineHeight: '2rem', flexShrink: 0 }}>)</span>
              </div>
            )}
          </div>
        );
      })}

      {/* Add Op */}
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ color: '#aaa', fontSize: '0.85rem' }}>→</span>
        <Button variant="outline-secondary" size="sm" onClick={addOp}
          style={{ fontSize: '0.72rem', padding: '1px 8px', lineHeight: 1.6 }}>
          + Op
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ChainModulesPanel
// ---------------------------------------------------------------------------

export type ChainModulesPanelProps = {
  onClose: () => void;
  loadedShapeLabels: string[];
  loadedShapesData: Record<string, number[][][]>;
  onInsert: (polygons: number[][][][], label: string, dumb?: boolean, chain?: unknown) => void;
  selectedShapeLabels: string[];
  onStartPicking: (onPicked: (label: string | null) => void) => void;
  onHoverShape: (label: string | null) => void;
  /** Pre-filled chain from the currently selected chain shape — shows the Update section */
  selectedChainOrigin?: unknown;
  /** Called when the user clicks Update in the edit section */
  onUpdateChain?: (polygons: number[][][][], label: string, dumb?: boolean, chain?: unknown) => void;
};

const CHAIN_MODULES_KEY = 'chain-modules-saved';
type SavedModule = { id: string; name: string; chain: ChainNode };

function loadSavedModules(): SavedModule[] {
  try { return JSON.parse(localStorage.getItem(CHAIN_MODULES_KEY) || '[]'); } catch { return []; }
}

export default function ChainModulesPanel({ onClose, loadedShapeLabels, loadedShapesData, onInsert, selectedShapeLabels, onStartPicking, onHoverShape, selectedChainOrigin, onUpdateChain }: ChainModulesPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [chain, setChain] = useState<ChainNode>(() => ({ ...newChainNode(), shapes: selectedShapeLabels }));
  const [savedModules, setSavedModules] = useState<SavedModule[]>(loadSavedModules);
  const [randomizersData, setRandomizersData] = useState<RandomizersData>({});
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editChain, setEditChain] = useState<ChainNode | null>(() =>
    selectedChainOrigin ? (selectedChainOrigin as ChainNode) : null
  );
  const [editChainExpanded, setEditChainExpanded] = useState(false);
  const [editExecuting, setEditExecuting] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Sync editChain when selectedChainOrigin changes (different chain shape selected)
  useEffect(() => {
    setEditChain(selectedChainOrigin ? (selectedChainOrigin as ChainNode) : null);
  }, [selectedChainOrigin]);

  useEffect(() => {
    fetch('/api/load-interface/randomizers').then(r => r.json()).then(setRandomizersData).catch(console.error);
  }, []);

  const shared: SharedEditorProps = { loadedShapeLabels, randomizersData, selectedShapeLabels, onStartPicking, onHoverShape };

  const bindSkeleton = () => {
    const op = newChainNodeOp();
    op.operation = 'generate_skeleton';
    op.params = { progress: 0.01, join_style: 'mitre', mitre_limit: 5.0, simplify_tolerance: 0.001 };
    setChain(prev => ({ ...prev, ops: [...prev.ops, op] }));
  };

  const handleSave = () => {
    const name = window.prompt('Module name:');
    if (!name) return;
    const entry: SavedModule = { id: Date.now().toString(), name, chain };
    const updated = [...savedModules, entry];
    localStorage.setItem(CHAIN_MODULES_KEY, JSON.stringify(updated));
    setSavedModules(updated);
  };

  const handleUpdate = async (dumb: boolean) => {
    if (!editChain) return;
    setEditExecuting(true);
    setEditError(null);
    try {
      const res = await fetch('/api/chain/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chain: editChain, shapes: loadedShapesData }),
      });
      if (!res.ok) {
        const text = await res.text();
        const match = text.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i);
        setEditError(match ? match[1].trim() : `HTTP ${res.status}`);
        return;
      }
      const data = await res.json();
      if (data.error) {
        setEditError(data.error);
      } else if (data.polygons?.length > 0) {
        onUpdateChain?.(data.polygons, 'Chain', dumb, dumb ? undefined : editChain);
      }
    } catch (e) {
      setEditError(String(e));
    } finally {
      setEditExecuting(false);
    }
  };

  const handleInsert = async (dumb: boolean) => {
    setExecuting(true);
    setError(null);
    try {
      const res = await fetch('/api/chain/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chain, shapes: loadedShapesData }),
      });
      if (!res.ok) {
        const text = await res.text();
        const match = text.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i);
        setError(match ? match[1].trim() : `HTTP ${res.status}`);
        return;
      }
      const data = await res.json();
      if (data.error) {
        setError(data.error);
      } else if (data.polygons?.length > 0) {
        onInsert(data.polygons, 'Chain', dumb, dumb ? undefined : chain);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="border rounded p-2 mb-2 bg-white shadow-sm" style={{ fontSize: '0.8rem' }}>
      {/* Header */}
      <div className="d-flex justify-content-between align-items-center mb-2">
        <span className="fw-semibold" style={{ fontSize: '0.85rem' }}>Chain Modules</span>
        <div className="d-flex gap-1">
          <Button variant="outline-secondary" size="sm"
            title="Randomize parameters (not yet implemented)"
            style={{ lineHeight: 1, padding: '1px 6px', color: '#ccc', cursor: 'not-allowed' }}>
            <GiRollingDices />
          </Button>
          <Button variant="outline-secondary" size="sm" onClick={() => setCollapsed(c => !c)}
            style={{ lineHeight: 1, padding: '1px 6px' }}>{collapsed ? '+' : '−'}</Button>
          <Button variant="outline-secondary" size="sm" onClick={onClose}
            style={{ lineHeight: 1, padding: '1px 6px' }}>×</Button>
        </div>
      </div>

      {!collapsed && (
        <>
          {/* Recursive chain editor starting at depth 0 */}
          <ChainNodeEditor
            node={chain}
            onUpdate={setChain}
            depth={0}
            shared={shared}
          />

          {/* Bind Skeleton shortcut — top-level only */}
          <div className="d-flex align-items-center gap-1 mb-2">
            <span style={{ color: '#aaa', fontSize: '0.85rem' }}>→</span>
            <Button variant="outline-secondary" size="sm" onClick={bindSkeleton}
              title="Add a Skeleton operation bound to the primary input shapes"
              style={{ fontSize: '0.72rem', padding: '1px 8px', lineHeight: 1.6 }}>
              + Bind Skeleton
            </Button>
          </div>

          {/* Expression preview */}
          <div className="border rounded p-1 mb-2"
            style={{ fontSize: '0.7rem', color: '#555', fontFamily: 'monospace', background: '#f8f9fa', wordBreak: 'break-all', lineHeight: 1.5 }}>
            {buildPreview(chain) || '—'}
          </div>

          {/* Error display */}
          {error && (
            <div className="text-danger mb-1" style={{ fontSize: '0.7rem', wordBreak: 'break-all' }}>{error}</div>
          )}

          {/* Save + Insert */}
          <div className="d-flex gap-1">
            <Button variant="outline-secondary" size="sm" style={{ flexShrink: 0 }} onClick={handleSave}
              title="Save module to library">
              Save
            </Button>
            <Button variant="primary" size="sm" className="flex-grow-1"
              disabled={executing}
              onClick={() => handleInsert(false)}>
              {executing ? '…' : 'Insert'}
            </Button>
            <Button variant="outline-primary" size="sm" className="flex-grow-1"
              disabled={executing}
              onClick={() => handleInsert(true)}>
              {executing ? '…' : 'Insert Dumb'}
            </Button>
          </div>

          {/* Edit chain shape — collapsible, only when a chain-origin shape is selected */}
          {editChain && (
            <div className="border-top mt-2 pt-1">
              <div className="d-flex align-items-center gap-1" style={{ cursor: 'pointer' }}
                onClick={() => setEditChainExpanded(x => !x)}>
                <span style={{ fontSize: '0.72rem', color: '#666', fontWeight: 600 }}>Edit Module</span>
                <span style={{ fontSize: '0.7rem', color: '#aaa', marginLeft: 'auto' }}>{editChainExpanded ? '−' : '+'}</span>
              </div>
              {editChainExpanded && (
                <div className="mt-1">
                  <ChainNodeEditor
                    node={editChain}
                    onUpdate={setEditChain}
                    depth={0}
                    shared={shared}
                  />
                  {editError && (
                    <div className="text-danger mb-1" style={{ fontSize: '0.7rem', wordBreak: 'break-all' }}>{editError}</div>
                  )}
                  <div className="d-flex gap-1 mt-1">
                    <Button variant="primary" size="sm" className="flex-grow-1"
                      disabled={editExecuting}
                      onClick={() => handleUpdate(false)}>
                      {editExecuting ? '…' : 'Update'}
                    </Button>
                    <Button variant="outline-primary" size="sm" className="flex-grow-1"
                      disabled={editExecuting}
                      onClick={() => handleUpdate(true)}>
                      {editExecuting ? '…' : 'Update Dumb'}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
