import { ChainNode, ChainNodeOp, RandomizerValue } from './chainTypes';
import { OPERATIONS } from './chainOperations';
import { ShapeSelector } from './ShapeSelector';

export const uid = () => Math.random().toString(36).slice(2);

export function newChainNode(): ChainNode {
  return { id: uid(), shapes: [], ops: [] };
}

export function newChainNodeOp(): ChainNodeOp {
  return { id: uid(), operation: null, params: {}, paramModes: {}, secondaryInput: newChainNode(), collapsed: false };
}

// Depth-based left-border colors for nested nodes
export const DEPTH_COLORS = ['#c6d8ff', '#d9c6ff', '#c6ffd6', '#ffeac6', '#ffc6d9'];

// ---------------------------------------------------------------------------
// buildOpLabel
// ---------------------------------------------------------------------------

export function buildOpLabel(op: ChainNodeOp): string {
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

export function collectChainShapeIds(node: ChainNode): string[] {
  const ids = new Set<string>(node.shapes);
  for (const op of node.ops) {
    for (const id of collectChainShapeIds(op.secondaryInput)) ids.add(id);
  }
  return [...ids];
}

// ---------------------------------------------------------------------------
// buildPreview — recursive expression string (shows labels, union for multi)
// ---------------------------------------------------------------------------

export function buildPreview(node: ChainNode, labelMap: Record<string, string> = {}): string {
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
      } else if (isOptionalSecondary(op) && isEmptyNode(op.secondaryInput)) {
        result = `union(${result})`;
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
export function chainIsValid(node: ChainNode): boolean {
  if (node.shapes.length === 0) return false;
  for (const op of node.ops) {
    const opDef = OPERATIONS.find(o => o.value === op.operation);
    if (opDef?.group === 'combine' && !(isOptionalSecondary(op) && isEmptyNode(op.secondaryInput)) && !chainIsValid(op.secondaryInput)) return false;
  }
  return true;
}

/** A union needs no second shape (unlike difference): alone it merges the shape's own overlapping / touching parts. */
export const isOptionalSecondary = (op: { operation: string | null }) => op.operation === 'union';
export const isEmptyNode = (node: ChainNode) => node.shapes.length === 0 && node.ops.length === 0;
