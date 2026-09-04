import React, { useState, useRef, useEffect, useContext } from 'react';
import { cachedFetch } from '../../../apiCache';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { Form, Button } from 'react-bootstrap';
import { GiRollingDices } from 'react-icons/gi';
import { TbRotateClockwise2, TbChecks, TbTarget } from 'react-icons/tb';
import { MdOutlineOpenWith } from 'react-icons/md';
import { type ParamMode, isRandomizerValue, stripConfigIds } from '../../../parameterHelpers';
import { type RandomizersData, RandomizerPicker } from '../SmartShape/SmartShapeForm';
import { ReactivePicker } from '../ParamValueEditors/ReactivePicker';
import { defaultReactiveValue, REACTIVE_REL_LABELS, ReactiveLayersContext, type LayerOption } from '../../../reactiveHelpers';
import ParamEditorModal from '../ParamValueEditors/ParamEditorModal';
import { useDebouncedFetch } from '../ParamValueEditors/useDebouncedFetch';
import { isCalculationValue, defaultCalculationValue } from '../../../calcHelpers';
import { chainNodeToShapeModule } from '../../../shapeModule';
import type { ChainNodeData, ShapeModuleData, ShapeRings } from '../../../types';
import { ConfigStoreContext } from '../../../configStoreHelpers';
import { useEditorStore } from '../../../stores/editorStore';
import { findLatticeCellAtPoint } from '../LatticePattern/latticeCellIndex';
import { TooltipLabel } from '../SmartShape/ParameterRenderer';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

// OpParam/OpDef/OPERATIONS exported (font-creator style-fallback picker reuses this exact "shape
// operations" vocabulary, per the explicit ask, rather than a duplicated/invented list).
export type OpParam =
  | { name: string; label?: string; type: 'number'; default: number; step?: number | 'any'; width?: string; description?: string }
  | { name: string; label?: string; type: 'enum';   default: string; options: string[]; description?: string }
  | { name: string; label?: string; type: 'bool';   default: boolean; description?: string }
  | { name: string; label?: string; type: 'text';   default: string; width?: string; placeholder?: string; description?: string };

import type { ReactiveValue } from '../../../reactiveHelpers';
type RandomizerValue = { __type__: string; [key: string]: unknown };
type OpParamValue = number | string | boolean | RandomizerValue | ReactiveValue;

export type OpDef = {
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

export const OPERATIONS: OpDef[] = [
  { value: 'intersection',         label: 'Intersection',         group: 'combine' },
  { value: 'difference_left',      label: 'Difference (left)',    group: 'combine' },
  { value: 'difference_right',     label: 'Difference (right)',   group: 'combine' },
  { value: 'symmetric_difference', label: 'Sym. Difference',      group: 'combine' },
  { value: 'skeleton_of',          label: 'Skeleton of',          group: 'combine' },
  { value: 'union',                label: 'Union',                group: 'combine' },
  { value: 'group',                label: 'Group',                group: 'combine' },
  { value: 'bind_skeleton',        label: 'Bind Skeleton',        group: 'combine' },
  {
    // ROADMAP: expose the backend's select_group/resolve_group_selection (structural-grouping
    // Phase 3/4, api/CLAUDE.md) in the methods dropdown -- only resolvable when this op's primary
    // input is a bare (unbuilt) SmartShape (see api.py::_shape_module_data_to_py's groupSelection
    // handling), same limitation Explode already has. `indices` is a compact text mini-syntax
    // (not a dedicated list-of-objects widget) parsed by `parseSelectGroupIndices` (shapeModule.ts)
    // right where op.params becomes the real request: "0,2" = literal parts 0 and 2, "5-10" = every
    // part from 5 to 10, "5-10:2" = every 2nd part in that range ("every nth") -- comma-separated
    // pieces OR together, matching the backend's own mixed literal/stride-range list format.
    value: 'select_group', label: 'Select Polygon(s)', group: 'edit',
    params: [
      {
        name: 'indices', type: 'text', default: '0', width: '9rem', label: 'indices', placeholder: 'e.g. 0,2,5-10:2',
        description: 'Which parts to keep, by their flat position in the shape\'s part list (0-based). '
          + 'Comma-separate multiple pieces; each piece is either a single index ("2") or a stride range '
          + '"from-to:step" ("5-10:2" = every 2nd part from 5 up to but not including 10). Pieces are OR\'d '
          + 'together, e.g. "0,2,5-10:2" keeps parts 0 and 2 plus every 2nd part from 5-10. An out-of-range '
          + 'or negative index wraps around (modulo the actual part count), so this still works even when '
          + 'the count is a Randomizer/Reactive value not known ahead of time -- ranges resolve against '
          + 'whatever the real count turns out to be at build time.',
      },
      { name: 'invert', type: 'bool', default: false, label: 'invert' },
    ],
  },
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
      { name: 'origin',      type: 'enum',   default: 'center', options: ['center', 'centroid', 'bottom-left', 'bottom-right', 'top-left', 'top-right'] },
      { name: 'use_radians', type: 'bool',   default: false,    label: 'radians' },
    ],
  },
  {
    value: 'scale', label: 'Scale', group: 'edit',
    params: [
      { name: 'xfact',  type: 'number', default: 1.0, step: 'any', width: '5rem' },
      { name: 'yfact',  type: 'number', default: 1.0, step: 'any', width: '5rem' },
      { name: 'origin', type: 'enum',   default: 'center', options: ['center', 'centroid', 'bottom-left', 'bottom-right', 'top-left', 'top-right'] },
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
      { name: 'origin',      type: 'enum',   default: 'center', options: ['center', 'centroid', 'bottom-left', 'bottom-right', 'top-left', 'top-right'] },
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
  {
    value: 'remove_collinear_points', label: 'Remove Collinear', group: 'edit',
    params: [
      { name: 'tolerance', type: 'number', default: 1e-9, step: 'any', width: '6rem' },
    ],
  },
  {
    value: 'densify_polygon', label: 'Densify', group: 'edit',
    params: [
      { name: 'points_per_segment',     type: 'number', default: 1,    step: 1,    width: '4rem', label: 'pts/seg' },
      { name: 'sparse_bias',            type: 'bool',   default: true,  label: 'sparse bias' },
      { name: 'remove_collinear_first', type: 'bool',   default: true,  label: 'rm collinear' },
    ],
  },
  {
    value: 'densify_smart', label: 'Densify Smart', group: 'edit',
    params: [
      { name: 'iterations',             type: 'number', default: 3,    step: 1,    width: '4rem' },
      { name: 'curvature_influence',    type: 'number', default: 0.5,  step: 'any', width: '5rem', label: 'curvature' },
      { name: 'sharp_corner_threshold', type: 'number', default: 45.0, step: 'any', width: '5rem', label: 'sharp °' },
      { name: 'sparse_bias',            type: 'bool',   default: true,  label: 'sparse bias' },
      { name: 'remove_collinear_first', type: 'bool',   default: true,  label: 'rm collinear' },
    ],
  },
  {
    value: 'smooth_geom', label: 'Smooth', group: 'edit',
    params: [
      { name: 'simplify_tolerance', type: 'number', default: 0.5, step: 'any', width: '5rem', label: 'simplify' },
      { name: 'buffer_distance',    type: 'number', default: 1.0, step: 'any', width: '5rem', label: 'buffer' },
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
  bind_to_cell: <TbTarget style={{ fontSize: '1em', verticalAlign: 'middle' }} />,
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
// collectChainShapeIds — all shape IDs referenced anywhere in a chain tree
// ---------------------------------------------------------------------------

function collectChainShapeIds(node: ChainNode): string[] {
  const ids = new Set<string>(node.shapes);
  for (const op of node.ops) {
    for (const id of collectChainShapeIds(op.secondaryInput)) ids.add(id);
  }
  return [...ids];
}

// ---------------------------------------------------------------------------
// buildPreview — recursive expression string (shows labels, union for multi)
// ---------------------------------------------------------------------------

function buildPreview(node: ChainNode, labelMap: Record<string, string> = {}): string {
  const getLabel = (id: string) => labelMap[id] ?? id;
  let sfStr: string;
  if (node.shapes.length === 0) {
    sfStr = '?';
  } else if (node.shapes.length === 1) {
    sfStr = getLabel(node.shapes[0]);
  } else {
    sfStr = `union(${node.shapes.map(getLabel).join(', ')})`;
  }
  if (node.ops.length === 0) return sfStr;
  let result = sfStr;
  for (const op of node.ops) {
    const opDef = op.operation ? OPERATIONS.find(o => o.value === op.operation) : null;
    const opLabel = opDef?.label ?? op.operation ?? '?';
    if (opDef?.group === 'combine') {
      if (op.operation === 'bind_to_cell') {
        result = `bind_to_cell(${result}, cell=${buildPreview(op.secondaryInput, labelMap)})`;
      } else {
        result = `(${result} ${opLabel} ${buildPreview(op.secondaryInput, labelMap)})`;
      }
    } else {
      result = `${opLabel}(${result})`;
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// ShapeSelector — searchable multi-select chip input
// ---------------------------------------------------------------------------

/** Returns true when the chain root has at least one shape selected.
 *  Also checks secondaryInput of every combine-group op recursively. */
function chainIsValid(node: ChainNode): boolean {
  if (node.shapes.length === 0) return false;
  for (const op of node.ops) {
    const opDef = OPERATIONS.find(o => o.value === op.operation);
    if (opDef?.group === 'combine' && !chainIsValid(op.secondaryInput)) return false;
  }
  return true;
}

function ShapeSelector({ value, onChange, shapeEntries, selectedShapeIds = [], onStartPicking, onHoverShape, isInvalid = false }: {
  value: string[];
  onChange: (v: string[]) => void;
  shapeEntries: { id: string; label: string; shapeClass?: string }[];
  selectedShapeIds?: string[];
  onStartPicking?: (onPicked: (id: string | null) => void) => void;
  onHoverShape?: (id: string | null) => void;
  isInvalid?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Lookup label for a given id (or the value itself for predefined shapes)
  const getLabel = (id: string) => shapeEntries.find(e => e.id === id)?.label ?? id;
  // Roadmap ask: color shape names by type. Reuses the same per-class CSS vars the canvas fill
  // and sidebar list already key off (index.css), so a shape's color here matches its color
  // everywhere else, rather than introducing a second color mapping to keep in sync.
  const getTypeColor = (id: string): string | undefined => {
    switch (shapeEntries.find(e => e.id === id)?.shapeClass) {
      case 'dumb-shape': return 'rgb(var(--layer-color-dumb, var(--default-dumb-color)))';
      case 'simple-shape': return 'rgb(var(--layer-simple-dumb, var(--default-simple-color)))';
      case 'text-shape': return 'rgb(var(--layer-text-dumb, var(--default-text-color)))';
      case 'smart-shape': return 'rgb(var(--layer-color-smart, var(--default-smart-color)))';
      case 'module-shape': case 'chain-shape': return 'rgb(var(--layer-color-chain, var(--default-chain-color)))';
      case 'lattice-shape': return 'rgb(var(--layer-color-lattice, var(--default-lattice-color)))';
      case 'line-shape': return 'rgb(220 53 69)';
      default: return undefined;
    }
  };

  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  const add = (id: string) => {
    if (!value.includes(id)) onChange([...value, id]);
    setSearch('');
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
        style={{ minHeight: '2rem', background: '#fff', cursor: 'text', borderColor: isInvalid ? '#dc3545' : undefined }}
        onClick={() => setOpen(true)}
      >
        {value.map(v => (
          <span key={v} className="d-flex align-items-center gap-1"
            style={{ background: '#e9ecef', borderRadius: '3px', padding: '1px 5px', fontSize: '0.72rem', lineHeight: 1.4 }}
            onMouseEnter={() => onHoverShape?.(v)}
            onMouseLeave={() => onHoverShape?.(null)}>
            <span style={{ color: getTypeColor(v), fontWeight: getTypeColor(v) ? 600 : undefined }}>{getLabel(v)}</span>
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
              {filteredLoaded.map(e => (
                <div key={e.id} className="px-2 py-1" style={{ cursor: 'pointer', fontSize: '0.78rem' }}
                  onMouseDown={() => add(e.id)}>
                  <span style={{ color: getTypeColor(e.id), fontWeight: getTypeColor(e.id) ? 600 : undefined }}>{e.label}</span>
                </div>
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

function OpParamInput({ p, value, onChange, mode, onModeChange, randomizersData, moduleName }: {
  p: OpParam;
  value: OpParamValue | undefined;
  onChange: (v: OpParamValue) => void;
  mode?: ParamMode;
  onModeChange?: (m: ParamMode, v?: OpParamValue) => void;
  randomizersData?: RandomizersData;
  moduleName?: string;
}) {
  const label = p.label ?? p.name;
  const [modalShow, setModalShow] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const prevModeRef = React.useRef(mode);

  React.useEffect(() => {
    if ((mode === 'random' || mode === 'reactive' || mode === 'calc') && prevModeRef.current === 'static') {
      setModalShow(true);
    }
    prevModeRef.current = mode;
  }, [mode]);

  React.useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node))
        setFocused(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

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
    if (p.type === 'text') {
      return (
        <Form.Control size="sm" type="text"
          placeholder={p.placeholder}
          style={{ width: p.width ?? '7rem', fontSize: '0.73rem', fontFamily: 'monospace' }}
          value={(value as string) ?? p.default}
          onChange={e => onChange(e.target.value)} />
      );
    }
    return (
      <Form.Control size="sm" type="number"
        step={p.step ?? 'any'}
        style={{ width: p.width ?? '4.5rem', fontSize: '0.73rem' }}
        value={(value as number) ?? p.default}
        onChange={e => {
          const v = e.target.value;
          if (v === '') { onChange(p.default); return; }
          // Ignore intermediate invalid states ('-' alone, trailing '.', etc.) instead of
          // committing NaN -- committing it would render back as an empty/reset field and
          // silently swallow the next keystroke, making negative numbers untypeable.
          const n = parseFloat(v);
          if (!isNaN(n)) onChange(n);
        }} />
    );
  };

  const isNonStatic = mode === 'random' || mode === 'reactive' || mode === 'calc';
  const pillColor   = mode === 'reactive' ? '#0f766e' : mode === 'calc' ? '#b45309' : '#7c3aed';
  const pillLabel   = mode === 'reactive' ? 'Rx' : mode === 'calc' ? 'Calc' : 'Rndm';
  const canUseRandom = mode !== undefined && onModeChange && randomizersData;

  return (
    <div className="d-flex flex-column align-items-start" style={{ flexShrink: 0 }}>
      {p.description ? (
        <span style={{ fontSize: '0.6rem', color: '#888', lineHeight: 1, marginBottom: '2px' }}>
          <TooltipLabel text={label} description={p.description} />
        </span>
      ) : (
        <span style={{ fontSize: '0.6rem', color: '#888', lineHeight: 1, marginBottom: '2px' }}>{label}</span>
      )}

      {isNonStatic ? (
        <>
          <div className="d-flex align-items-center gap-1 border rounded px-1"
            style={{ background: '#fff', minHeight: '1.6rem', fontSize: '0.72rem', fontFamily: 'monospace', cursor: 'pointer' }}
            onClick={() => setModalShow(true)}>
            <span style={{ color: pillColor }}>{pillLabel}</span>
            <button onMouseDown={e => { e.preventDefault(); e.stopPropagation(); onModeChange?.('static'); }}
              style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: '#888', fontSize: '0.7rem', lineHeight: 1, marginLeft: '2px' }}>
              ×
            </button>
          </div>
          {randomizersData && (
            <ParamEditorModal
              show={modalShow}
              onHide={() => setModalShow(false)}
              onCommit={v => { onModeChange?.(isCalculationValue(v) ? 'calc' : isRandomizerValue(v) ? 'random' : 'reactive', v as OpParamValue); }}
              value={value}
              initialTab={mode === 'random' ? 'rand' : mode === 'reactive' ? 'reactive' : 'calc'}
              randomizersData={randomizersData}
              paramName={p.name}
              moduleName={moduleName}
            />
          )}
        </>
      ) : (
        <div ref={canUseRandom ? containerRef : undefined}
          style={{ position: 'relative' }}
          onFocus={canUseRandom ? () => setFocused(true) : undefined}>
          {staticInput()}
          {canUseRandom && focused && (
            <div style={{
              position: 'absolute', left: 0, right: 0, zIndex: 1050,
              background: 'white', border: '1px solid #dee2e6', borderRadius: '4px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.15)', marginTop: '2px',
            }}>
              {Object.keys(randomizersData!).length > 0 && (
                <button
                  onMouseDown={e => { e.preventDefault(); onModeChange!('random'); setFocused(false); setModalShow(true); }}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '4px 8px', background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.73rem', color: '#7c3aed' }}>
                  Rndm
                </button>
              )}
              <button
                onMouseDown={e => { e.preventDefault(); onModeChange!('reactive'); setFocused(false); setModalShow(true); }}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '4px 8px', background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.73rem', color: '#0f766e' }}>
                Reactive
              </button>
              <button
                onMouseDown={e => { e.preventDefault(); onModeChange!('calc'); setFocused(false); setModalShow(true); }}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '4px 8px', background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.73rem', color: '#b45309' }}>
                Calc
              </button>
            </div>
          )}
          {canUseRandom && modalShow && (
            <ParamEditorModal
              show={modalShow}
              onHide={() => setModalShow(false)}
              onCommit={v => { onModeChange?.(isCalculationValue(v) ? 'calc' : isRandomizerValue(v) ? 'random' : 'reactive', v as OpParamValue); }}
              value={value}
              randomizersData={randomizersData!}
              paramName={p.name}
              moduleName={moduleName}
            />
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared props passed down through recursive ChainNodeEditor
// ---------------------------------------------------------------------------

type SharedEditorProps = {
  shapeEntries: { id: string; label: string; shapeClass?: string }[];
  randomizersData: RandomizersData;
  selectedShapeIds: string[];
  onStartPicking: (onPicked: (id: string | null) => void) => void;
  onHoverShape: (id: string | null) => void;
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

  const handleModeChange = (opId: string, paramName: string, newMode: ParamMode, pDefault: number | string | boolean, precommittedValue?: unknown) => {
    const op = node.ops.find(o => o.id === opId);
    if (!op) return;
    const newModes = { ...op.paramModes, [paramName]: newMode };
    const newParams = { ...op.params };
    if (newMode === 'random') {
      if (precommittedValue !== undefined) {
        newParams[paramName] = precommittedValue as OpParamValue;
      } else {
        const firstType = Object.keys(shared.randomizersData)[0];
        if (firstType) {
          const rparams = (shared.randomizersData[firstType] as { name: string; default: unknown }[]) ?? [];
          const init: RandomizerValue = { __type__: firstType };
          for (const rp of rparams) init[rp.name] = rp.default ?? null;
          newParams[paramName] = init;
        }
      }
    } else if (newMode === 'reactive') {
      newParams[paramName] = (precommittedValue ?? defaultReactiveValue(Object.keys(REACTIVE_REL_LABELS)[0])) as OpParamValue;
    } else if (newMode === 'calc') {
      newParams[paramName] = (precommittedValue ?? defaultCalculationValue()) as OpParamValue;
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
      {/* Shape selector — red border when empty (required input) */}
      <div className="mb-1">
        <ShapeSelector
          value={node.shapes}
          onChange={shapes => onUpdate({ ...node, shapes })}
          shapeEntries={shared.shapeEntries}
          selectedShapeIds={shared.selectedShapeIds}
          onStartPicking={shared.onStartPicking}
          onHoverShape={shared.onHoverShape}
          isInvalid={node.shapes.length === 0}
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
                        onModeChange={opDef.group === 'edit' ? ((m, v) => handleModeChange(op.id, p.name, m, p.default, v)) : undefined}
                        randomizersData={opDef.group === 'edit' ? shared.randomizersData : undefined}
                        moduleName={opDef.label}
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
  shapeEntries: { id: string; label: string; shapeClass?: string }[];
  /** Full shape data keyed by ID: {geom: rings} for simple, {origin} for smart/module */
  shapesFullData: Record<string, { id: string; label: string; shapeClass: string; geom?: number[][][]; origin?: import('../../../types').ShapeOriginData }>;
  onInsert: (polygons: number[][][][], label: string, dumb?: boolean, module?: ShapeModuleData, chainNode?: ChainNodeData) => void;
  selectedShapeIds: string[];
  /** Default cell source shape ID for bind_to_cell (e.g. last inserted lattice center ID) */
  defaultBindCellId?: string | null;
  onStartPicking: (onPicked: (id: string | null) => void) => void;
  onHoverShape: (id: string | null) => void;
  /** Pre-filled chain from the currently selected shape module — shows the Update section */
  selectedModuleOrigin?: ChainNodeData;
  /** Called when the user clicks Update in the edit section */
  onUpdateModule?: (polygons: number[][][][], label: string, dumb?: boolean, module?: ShapeModuleData, chainNode?: ChainNodeData) => void;
  /** Called with live-preview polygons whenever the chain changes (debounced 500ms) */
  onPreviewUpdate?: (polygons: number[][][][]) => void;
  /**
   * Re-roll all smart-shape inputs used by this module in one batch request.
   * The caller fetches /api/reroll, updates the affected shapes in-place (same IDs,
   * updated geometry + realizations), then shapesFullData changes and the module
   * preview auto-regenerates.
   */
  onRerollShapes?: (shapes: { id: string; shapeName: string; args: Record<string, unknown>; scale?: [number, number] }[]) => Promise<void>;
  imageLayers?: LayerOption[];
  shapeLayers?: LayerOption[];
  /** Row/col/sub metadata for a shape id, only set for lattice shapes (from
   *  latticeCellPositionsByShapeIdRef) -- a length > 1 marks a real multi-cell lattice (as
   *  opposed to a single already-split cell or lattice "center" element, which also carry this
   *  metadata but with exactly one entry). Powers the "Bind to Cell" lattice + row/col picker. */
  getLatticeCellPositions?: (id: string) => [number, number, number][] | undefined;
  /** Splits the given (row, col) cell out of a lattice shape into its own real shape id, reusing
   *  an already-split cell for the same (lattice, row, col) rather than creating a new one each
   *  time. Used to resolve the lattice + row/col picker to an actual `bind_to_cell` input only
   *  when the chain is actually inserted/updated (not on every dropdown change). */
  materializeLatticeCell?: (latticeId: string, row: number, col: number) => string | null;
  /** Reverse lookup: given a single-cell shape id (e.g. one just produced by a canvas click via
   *  onStartPicking's "Pick cell from canvas"), returns which lattice + (row, col) it came from,
   *  so a canvas-click override can sync the row/col dropdowns instead of only setting a shape id
   *  the user can no longer see the row/col of. */
  getLatticeCellForShapeId?: (cellShapeId: string) => { latticeId: string; row: number; col: number } | undefined;
  /** Shows the given polygons as a hover-highlight overlay on the canvas (the same
   *  single-reusable-overlay mechanism as onPreviewUpdate/ghostPolygons) -- used to highlight the
   *  hovered row/column/cell while browsing the lattice + row/col picker. Pass null/[] to clear. */
  onHoverCells?: (polygons: number[][][][] | null) => void;
};

const SHAPE_MODULES_KEY = 'shape-modules-saved';
const CHAIN_LAST_KEY = 'shape-module-chain-last';
type SavedModule = { id: string; name: string; chain: ChainNode };

function loadSavedModules(): SavedModule[] {
  try { return JSON.parse(localStorage.getItem(SHAPE_MODULES_KEY) || '[]'); } catch { return []; }
}
function loadLastChain(): ChainNode | null {
  try { return JSON.parse(localStorage.getItem(CHAIN_LAST_KEY) ?? 'null'); } catch { return null; }
}

export default function ChainModulesPanel({ onClose, shapeEntries, shapesFullData, onInsert, selectedShapeIds, defaultBindCellId, onStartPicking, onHoverShape, selectedModuleOrigin, onUpdateModule, onPreviewUpdate, onRerollShapes, imageLayers = [], shapeLayers = [], getLatticeCellPositions, materializeLatticeCell, getLatticeCellForShapeId, onHoverCells }: ChainModulesPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [chain, setChain] = useState<ChainNode>(() => {
    const saved = loadLastChain();
    if (saved) return { ...saved, shapes: selectedShapeIds };
    return { ...newChainNode(), shapes: selectedShapeIds };
  });
  const [savedModules, setSavedModules] = useState<SavedModule[]>(loadSavedModules);
  const [randomizersData, setRandomizersData] = useState<RandomizersData>({});
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editChain, setEditChain] = useState<ChainNode | null>(() =>
    selectedModuleOrigin ? (selectedModuleOrigin as ChainNode) : null
  );
  const [editChainExpanded, setEditChainExpanded] = useState(false);
  const [editExecuting, setEditExecuting] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [rerolling, setRerolling] = useState(false);

  // Label map: id → label for use in buildPreview and expression display
  const labelMap = React.useMemo(
    () => Object.fromEntries(shapeEntries.map(e => [e.id, e.label])),
    [shapeEntries]
  );

  // Sync editChain when selectedModuleOrigin changes (different shape module selected)
  useEffect(() => {
    setEditChain(selectedModuleOrigin ? (selectedModuleOrigin as ChainNode) : null);
  }, [selectedModuleOrigin]);

  // Persist chain (ops only — shapes come from current selection)
  useEffect(() => {
    localStorage.setItem(CHAIN_LAST_KEY, JSON.stringify(chain));
  }, [chain]);

  useEffect(() => {
    cachedFetch<RandomizersData>('/api/load-interface/randomizers').then(setRandomizersData).catch(console.error);
  }, []);

  // Subscribe to linked config updates — propagate to any op.params with matching __config_id__
  const configStore = useContext(ConfigStoreContext);
  useEffect(() => {
    return configStore.subscribeToUpdate((id, newValue) => {
      const updateLinkedParams = (node: ChainNode): ChainNode => ({
        ...node,
        ops: node.ops.map(op => {
          const updatedParams = { ...op.params };
          let changed = false;
          for (const key of Object.keys(updatedParams)) {
            const v = updatedParams[key];
            if (v && typeof v === 'object' && !Array.isArray(v) &&
                (v as Record<string, unknown>).__config_id__ === id) {
              updatedParams[key] = { ...(newValue as RandomizerValue | ReactiveValue), __config_id__: id };
              changed = true;
            }
          }
          const updatedOp = changed ? { ...op, params: updatedParams } : op;
          return { ...updatedOp, secondaryInput: updateLinkedParams(op.secondaryInput) };
        }),
      });
      setChain(prev => updateLinkedParams(prev));
      setEditChain(prev => prev ? updateLinkedParams(prev) : prev);
    });
  }, [configStore.subscribeToUpdate]);

  const debouncedFetch = useDebouncedFetch<number[][][][]>();
  const onPreviewUpdateRef = useRef(onPreviewUpdate);
  useEffect(() => { onPreviewUpdateRef.current = onPreviewUpdate; }, [onPreviewUpdate]);
  // Clear the ghost preview on unmount — otherwise a stale preview from the last fetched chain
  // stays visible on the canvas after this panel closes.
  useEffect(() => () => { onPreviewUpdateRef.current?.([]); }, []);
  useEffect(() => {
    if (!onPreviewUpdate) return;
    if (!chainIsValid(chain)) { debouncedFetch.reset(); return; } // don't fetch with missing shape inputs
    debouncedFetch.trigger(
      () => {
        // ROADMAP #41: channels included in the dedup key too, not just the request body --
        // otherwise a channel's value changing (e.g. a re-roll) without chain/shapesFullData
        // also changing would be invisible to this cache and incorrectly reuse a stale result.
        const bodyObj = { chain, shapes: shapesFullData, channels: useEditorStore.getState().channels };
        let key: string;
        try { key = JSON.stringify(stripConfigIds(bodyObj)); } catch { key = ''; }
        return {
          key,
          fetch: (signal: AbortSignal) => fetch('/api/chain/execute', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal,
            body: key || JSON.stringify(stripConfigIds(bodyObj)),
          }).then(async res => {
            if (!res.ok) return null;
            const data = await res.json();
            return data.polygons?.length > 0 ? data.polygons as number[][][][] : null;
          }).catch(() => null),
        };
      },
      {
        delayMs: 500,
        onResult: (result) => { if (result) onPreviewUpdate(result); },
      },
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chain, shapesFullData]);

  const shared: SharedEditorProps = { shapeEntries, randomizersData, selectedShapeIds, onStartPicking, onHoverShape };

  const bindSkeleton = () => {
    const op = newChainNodeOp();
    op.operation = 'generate_skeleton';
    op.params = { progress: 0.01, join_style: 'mitre', mitre_limit: 5.0, simplify_tolerance: 0.001 };
    setChain(prev => ({ ...prev, ops: [...prev.ops, op] }));
  };

  // bind_to_cell is applied automatically whenever bindCellSource is non-empty
  const [bindCellSource, setBindCellSource] = useState<string[]>(() => {
    if (defaultBindCellId) return [defaultBindCellId];
    return [];
  });
  const bindToCellEnabled = bindCellSource.length > 0;

  // ── Lattice + row/col cell picker ───────────────────────────────────────────────────────────
  // An alternative way to fill bindCellSource with a *specific cell* of a lattice, instead of
  // picking an already-split cell shape or clicking the canvas: pick the lattice itself from the
  // same dropdown above, then a row/col pair (auto-preselected by centroid, hover-highlighted,
  // click-on-canvas-overridable) appears below it. The actual `bind_to_cell` input is only
  // materialized into a real shape id at Insert time (see handleInsert), not on every dropdown
  // change, so browsing cells doesn't spam the canvas with split-out shapes.
  const bindLatticeId = bindCellSource.length === 1 ? bindCellSource[0] : '';
  const bindLatticePositions = bindLatticeId ? getLatticeCellPositions?.(bindLatticeId) : undefined;
  // A length > 1 marks a real multi-cell lattice -- a single already-split cell or a lattice
  // "center" element also carry this row/col/sub metadata, but with exactly one entry, and
  // should behave like any other plain shape pick (no row/col picker shown for those).
  const isLatticeCellMode = (bindLatticePositions?.length ?? 0) > 1;

  const [bindRow, setBindRow] = useState(0);
  const [bindCol, setBindCol] = useState(0);

  /** Rings (one per cell, order-aligned with bindLatticePositions) for the picked lattice, cast
   *  from shapesFullData's `geom` -- for a multi-cell lattice this is really an array of one
   *  {exterior, holes}-shaped polygon per cell (see P_Shapes.tsx's shapesDataForPattern), just
   *  loosely typed as `number[][][]` there since single-ring dumb shapes share the same field. */
  const bindLatticeRings = React.useMemo(() => {
    if (!isLatticeCellMode) return null;
    const geom = shapesFullData[bindLatticeId]?.geom;
    if (!geom) return null;
    const cells = geom as unknown as number[][][][];
    return cells.map(g => ({ exterior: g[0], holes: g.slice(1) })) as ShapeRings;
  }, [isLatticeCellMode, shapesFullData, bindLatticeId]);

  const bindLatticeDims = React.useMemo(() => {
    if (!bindLatticePositions || bindLatticePositions.length === 0) return null;
    let maxRow = 0, maxCol = 0;
    for (const [r, c] of bindLatticePositions) { if (r > maxRow) maxRow = r; if (c > maxCol) maxCol = c; }
    return { nrows: maxRow + 1, ncols: maxCol + 1 };
  }, [bindLatticePositions]);

  /** Centroid of the chain's primary input shapes -- used to auto-preselect the row/col cell the
   *  module actually falls in when a lattice is first picked. Only works for shapes with static
   *  geometry (dumb shapes); smart/module inputs are skipped (no static rings to average). */
  const primaryShapesCentroid = (): [number, number] | null => {
    let sx = 0, sy = 0, n = 0;
    for (const id of chain.shapes) {
      const geom = shapesFullData[id]?.geom;
      const exterior = geom?.[0] as unknown as number[][] | undefined;
      if (!exterior) continue;
      for (const [x, y] of exterior) { sx += x; sy += y; n++; }
    }
    return n > 0 ? [sx / n, sy / n] : null;
  };

  // Auto-preselect the cell the module centroid falls in, whenever a lattice is (re)picked --
  // "the centroid mode works great" is the existing per-request bind_to_cell behavior; this just
  // seeds the row/col dropdowns with the same guess instead of leaving them at (0, 0).
  useEffect(() => {
    if (!isLatticeCellMode || !bindLatticeRings || !bindLatticePositions) return;
    const centroid = primaryShapesCentroid();
    if (!centroid) return;
    const found = findLatticeCellAtPoint(bindLatticeRings, bindLatticePositions, centroid);
    if (found) { setBindRow(found[0]); setBindCol(found[1]); }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-run when the lattice selection itself changes, not on every chain edit
  }, [bindLatticeId, isLatticeCellMode]);

  /** Polygon(s) to show as the hover overlay for a row/col highlight request -- a single cell if
   *  both are given, else every cell in that whole row or that whole column. */
  const cellHighlightPolygons = (row: number | null, col: number | null): number[][][][] | null => {
    if (!bindLatticeRings || !bindLatticePositions) return null;
    const polys: number[][][][] = [];
    bindLatticePositions.forEach((pos, i) => {
      const rowMatch = row == null || pos[0] === row;
      const colMatch = col == null || pos[1] === col;
      if (rowMatch && colMatch) {
        const ring = bindLatticeRings[i];
        if (ring) polys.push([ring.exterior, ...ring.holes]);
      }
    });
    return polys.length ? polys : null;
  };
  const hoverCell = (row: number | null, col: number | null) => onHoverCells?.(cellHighlightPolygons(row, col));
  const clearCellHover = () => onHoverCells?.(null);

  /** "Hexagon Lattice El(row,col,el)"-style display string for the currently picked cell. */
  const latticeCellDisplayLabel = (): string => {
    const latticeLabel = labelMap[bindLatticeId] ?? bindLatticeId;
    const sub = bindLatticePositions?.find(p => p[0] === bindRow && p[1] === bindCol)?.[2] ?? 0;
    return `${latticeLabel} El(${bindRow},${bindCol},${sub})`;
  };

  const handleReroll = async () => {
    if (!onRerollShapes) return;
    // Collect all smart-shape IDs referenced anywhere in the chain tree
    const inputIds = collectChainShapeIds(chain);
    const toReroll = inputIds
      .map(id => {
        const entry = shapesFullData[id];
        if (!entry?.origin || entry.origin.type !== 'smart') return null;
        const { shapeName, args } = entry.origin as { shapeName: string; args: Record<string, unknown> };
        return { id, shapeName, args };
      })
      .filter((x): x is { id: string; shapeName: string; args: Record<string, unknown> } => x !== null);
    if (toReroll.length === 0) return;
    setRerolling(true);
    try {
      await onRerollShapes(toReroll);
    } finally {
      setRerolling(false);
    }
  };

  const handleSave = () => {
    const name = window.prompt('Module name:');
    if (!name) return;
    const entry: SavedModule = { id: Date.now().toString(), name, chain };
    const updated = [...savedModules, entry];
    localStorage.setItem(SHAPE_MODULES_KEY, JSON.stringify(updated));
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
        body: JSON.stringify(stripConfigIds({ chain: editChain, shapes: shapesFullData, channels: useEditorStore.getState().channels })),
      });
      if (!res.ok) {
        setEditError(await extractApiErrorMessage(res));
        return;
      }
      const data = await res.json();
      if (data.error) {
        setEditError(data.error);
      } else if (data.polygons?.length > 0) {
        const module = dumb ? undefined : chainNodeToShapeModule(editChain);
        const chainNode = dumb ? undefined : editChain as unknown as import('../../../types').ChainNodeData;
        onUpdateModule?.(data.polygons, 'Shape Module', dumb, module, chainNode);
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
      // Build the chain metadata (with bind_to_cell if enabled). In lattice + row/col mode,
      // bindCellSource holds the *lattice's* id, not a cell -- materialize the actual (row, col)
      // cell into a real shape id only now, at Insert time, rather than on every dropdown change.
      let chainToSend = chain;
      if (bindToCellEnabled) {
        const cellId = isLatticeCellMode
          ? materializeLatticeCell?.(bindLatticeId, bindRow, bindCol)
          : bindCellSource[0];
        if (cellId) {
          const op = newChainNodeOp();
          op.operation = 'bind_to_cell';
          op.secondaryInput = { ...newChainNode(), shapes: [cellId] };
          chainToSend = { ...chain, ops: [...chain.ops, op] };
        }
      }

      // Reuse cached preview result if the base chain hasn't changed
      const currentChannels = useEditorStore.getState().channels;
      const cacheKey = JSON.stringify(stripConfigIds({ chain, shapes: shapesFullData, channels: currentChannels }));
      let polygons: number[][][][] | null = null;

      if (debouncedFetch.lastKeyRef.current === cacheKey && debouncedFetch.lastResultRef.current) {
        polygons = debouncedFetch.lastResultRef.current;
      } else {
        const res = await fetch('/api/chain/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(stripConfigIds({ chain: chainToSend, shapes: shapesFullData, channels: currentChannels })),
        });
        if (!res.ok) {
          setError(await extractApiErrorMessage(res));
          return;
        }
        const data = await res.json();
        if (data.error) {
          setError(data.error + (data.traceback ? '\n' + data.traceback : ''));
          return;
        }
        if (data.polygons?.length > 0) {
          polygons = data.polygons;
        }
      }

      if (polygons && polygons.length > 0) {
        const module = dumb ? undefined : chainNodeToShapeModule(chainToSend);
        const chainNode = dumb ? undefined : chainToSend as unknown as import('../../../types').ChainNodeData;
        onInsert(polygons, 'Shape Module', dumb, module, chainNode);
      } else {
        setError('No geometry produced. Check that input shapes are selected and the operation is valid.');
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setExecuting(false);
    }
  };

  return (
    <ReactiveLayersContext.Provider value={{ imageLayers, shapeLayers }}>
    <div className="bg-white border-bottom" style={{ fontSize: '0.8rem' }}>
      {/* Header */}
      <div className="d-flex justify-content-between align-items-center mb-2">
        <span className="fw-semibold" style={{ fontSize: '0.85rem' }}>Shape Module</span>
        <div className="d-flex gap-1">
          <Button variant="outline-secondary" size="sm"
            title={onRerollShapes ? 'Re-roll all randomizers in input shapes' : 'Re-roll (no handler provided)'}
            disabled={!onRerollShapes || rerolling || !chainIsValid(chain)}
            onClick={handleReroll}
            style={{ lineHeight: 1, padding: '1px 6px', color: (!onRerollShapes || !chainIsValid(chain)) ? '#ccc' : undefined }}>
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
            {(() => {
              const base = buildPreview(chain, labelMap) || '—';
              if (!bindToCellEnabled) return base;
              const getL = (id: string) => labelMap[id] ?? id;
              const cell = isLatticeCellMode
                ? latticeCellDisplayLabel()
                : (bindCellSource.length === 1
                    ? getL(bindCellSource[0])
                    : `union(${bindCellSource.map(getL).join(', ')})`);
              return `bind_to_cell(${base}, cell=${cell})`;
            })()}
          </div>

          {/* Error display */}
          {error && (
            <div className="text-danger mb-1" style={{ fontSize: '0.7rem', wordBreak: 'break-all' }}>{error}</div>
          )}

          {/* Bind to Cell — applied automatically when a cell is entered */}
          <div className="d-flex align-items-start gap-1 mb-2 pt-1 border-top">
            <span style={{ color: '#aaa', fontSize: '0.85rem', paddingTop: '4px' }}>→</span>
            <div className="d-flex flex-column gap-1 flex-grow-1">
              <span
                style={{
                  fontSize: '0.72rem', lineHeight: 1.6,
                  color: bindToCellEnabled ? '#0d6efd' : '#888',
                  fontWeight: bindToCellEnabled ? 600 : 400,
                  cursor: isLatticeCellMode ? 'default' : undefined,
                }}
                // Hovering the lattice-name text itself highlights whichever cell is currently
                // picked (the centroid guess, or whatever row/col was last chosen/clicked).
                onMouseEnter={() => { if (isLatticeCellMode) hoverCell(bindRow, bindCol); }}
                onMouseLeave={() => { if (isLatticeCellMode) clearCellHover(); }}>
                <TbTarget style={{ verticalAlign: 'middle', marginRight: '3px' }} />
                Bind to Cell{isLatticeCellMode ? `: ${latticeCellDisplayLabel()}` : ''}
              </span>
              <div className="d-flex align-items-center gap-1">
                <Form.Select
                  size="sm"
                  value={bindCellSource[0] ?? ''}
                  onChange={e => setBindCellSource(e.target.value ? [e.target.value] : [])}
                  style={{ fontSize: '0.75rem' }}>
                  <option value="">— none —</option>
                  {shapeEntries.map(e => (
                    <option key={e.id} value={e.id}>{e.label}</option>
                  ))}
                </Form.Select>
                <button title="Pick cell from canvas"
                  style={{
                    border: '1px solid #ccc', borderRadius: '3px', background: 'none',
                    padding: '2px 4px', lineHeight: 1, cursor: 'pointer', fontSize: '0.85rem',
                    display: 'flex', alignItems: 'center', flexShrink: 0, color: '#555',
                  }}
                  onClick={() => onStartPicking(id => {
                    if (!id) return;
                    // Clicking a background lattice element resolves (via P_Shapes' pick handler)
                    // to a freshly-split single-cell shape. If we can trace that cell back to its
                    // parent lattice, switch to lattice + row/col mode and sync the dropdowns to
                    // it -- click-on-canvas then visibly overrides the centroid guess instead of
                    // only silently changing an id the user can't see the row/col of.
                    const info = getLatticeCellForShapeId?.(id);
                    if (info) {
                      setBindCellSource([info.latticeId]);
                      setBindRow(info.row);
                      setBindCol(info.col);
                    } else {
                      setBindCellSource([id]);
                    }
                  })}>
                  <TbTarget />
                </button>
              </div>
              {/* Row/Column pickers -- only shown once a real multi-cell lattice is selected
                  above. Auto-preselected to the centroid-matched cell; hovering either dropdown
                  (or its options) highlights the corresponding whole row/column, and clicking the
                  canvas (target button above) overrides the guess directly. */}
              {isLatticeCellMode && bindLatticeDims && (
                <div className="d-flex align-items-center gap-1 mt-1">
                  <Form.Select
                    size="sm"
                    value={bindRow}
                    onChange={e => setBindRow(Number(e.target.value))}
                    onMouseEnter={() => hoverCell(bindRow, null)}
                    onMouseLeave={clearCellHover}
                    style={{ fontSize: '0.75rem' }}
                    title="Row">
                    {Array.from({ length: bindLatticeDims.nrows }, (_, r) => (
                      <option key={r} value={r}>row {r}</option>
                    ))}
                  </Form.Select>
                  <Form.Select
                    size="sm"
                    value={bindCol}
                    onChange={e => setBindCol(Number(e.target.value))}
                    onMouseEnter={() => hoverCell(null, bindCol)}
                    onMouseLeave={clearCellHover}
                    style={{ fontSize: '0.75rem' }}
                    title="Column">
                    {Array.from({ length: bindLatticeDims.ncols }, (_, c) => (
                      <option key={c} value={c}>col {c}</option>
                    ))}
                  </Form.Select>
                </div>
              )}
            </div>
          </div>

          {/* Save + Insert */}
          {(() => {
            const isValid = chainIsValid(chain);
            return (
              <div className="d-flex gap-1">
                <Button variant="outline-secondary" size="sm" style={{ flexShrink: 0 }} onClick={handleSave}
                  disabled={!isValid}
                  title="Save module to library">
                  Save
                </Button>
                <Button variant="primary" size="sm" className="flex-grow-1"
                  disabled={executing || !isValid}
                  onClick={() => handleInsert(false)}>
                  {executing ? '…' : 'Insert'}
                </Button>
                <Button variant="outline-primary" size="sm" className="flex-grow-1"
                  disabled={executing || !isValid}
                  onClick={() => handleInsert(true)}>
                  {executing ? '…' : 'Insert Dumb'}
                </Button>
              </div>
            );
          })()}

          {/* Edit chain shape — collapsible, only when a chain-origin shape is selected */}
          {editChain && (
            <div className="border-top mt-2 pt-1">
              <div className="d-flex align-items-center gap-1" style={{ cursor: 'pointer' }}
                onClick={() => setEditChainExpanded(x => !x)}>
                <span style={{ fontSize: '0.72rem', color: '#666', fontWeight: 600 }}>Edit Shape Module</span>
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
    </ReactiveLayersContext.Provider>
  );
}
