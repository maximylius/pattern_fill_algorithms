import { type ParamMode } from '../../../parameterHelpers';
import type { ReactiveValue } from '../../../reactiveHelpers';
import { OPERATIONS } from './chainOperations';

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

export type RandomizerValue = { __type__: string; [key: string]: unknown };
export type OpParamValue = number | string | boolean | RandomizerValue | ReactiveValue;

export type OpDef = {
  value: string;
  label: string;
  group: 'combine' | 'edit';
  params?: OpParam[];
};

/** Recursive node: a set of input shapes with a chain of operations applied sequentially */
export type ChainNode = {
  id: string;
  shapes: string[];
  ops: ChainNodeOp[];
};

/** One operation step in a ChainNode */
export type ChainNodeOp = {
  id: string;
  operation: string | null;
  params: Record<string, OpParamValue>;
  paramModes: Record<string, ParamMode>;
  secondaryInput: ChainNode;  // used only for combine-group ops
  collapsed: boolean;
};
