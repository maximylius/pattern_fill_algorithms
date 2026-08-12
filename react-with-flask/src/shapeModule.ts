/**
 * shapeModule.ts
 *
 * Utility functions for ShapeModuleData — the frontend mirror of Python's ShapeModule class.
 * Building (executing) always happens on the backend via /api/chain/execute.
 */

import type { ShapeModuleData, ChainNodeData, ChainNodeOpData } from './types';

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/** Create a leaf ShapeModuleData wrapping a named shape. */
export function createLeafModule(shapeLabel: string): ShapeModuleData {
    return {
        shape: shapeLabel,
        operation: null,
        args: [],
        kwargs: {},
        skeleton: null,
        shapeClass: 'ShapeModule',
    };
}

/** Wrap an existing module (or label) with a unary operation (edit ops: buffer, rotate, …). */
export function applyOperation(
    input: ShapeModuleData | string,
    operation: string,
    kwargs: Record<string, unknown> = {},
): ShapeModuleData {
    return {
        shape: input,
        operation,
        args: [],
        kwargs,
        skeleton: null,
        shapeClass: 'ShapeModule',
    };
}

/**
 * Wrap two inputs with a binary operation (combine ops: intersection, union, …).
 * The primary input becomes `shape`; the secondary becomes the first element of `args`.
 */
export function applyBinaryOperation(
    primary: ShapeModuleData | string,
    operation: string,
    secondary: ShapeModuleData | string,
    kwargs: Record<string, unknown> = {},
): ShapeModuleData {
    return {
        shape: primary,
        operation,
        args: [secondary],
        kwargs,
        skeleton: null,
        shapeClass: 'ShapeModule',
    };
}

/** Attach a skeleton module to an existing ShapeModuleData. */
export function withSkeleton(
    module: ShapeModuleData,
    skeleton: ShapeModuleData | string,
): ShapeModuleData {
    return { ...module, skeleton };
}

// ---------------------------------------------------------------------------
// Type guard
// ---------------------------------------------------------------------------

export function isShapeModuleData(x: unknown): x is ShapeModuleData {
    return (
        typeof x === 'object' &&
        x !== null &&
        'shape' in x &&
        'operation' in x &&
        'args' in x &&
        'kwargs' in x
    );
}

// ---------------------------------------------------------------------------
// Inspection
// ---------------------------------------------------------------------------

/** Collect all leaf shape labels referenced anywhere in the module tree. */
export function getLeafLabels(module: ShapeModuleData): string[] {
    const labels: string[] = [];

    function walk(node: ShapeModuleData | string | unknown) {
        if (typeof node === 'string') { labels.push(node); return; }
        if (!isShapeModuleData(node)) return;
        walk(node.shape);
        for (const a of node.args) walk(a);
        if (node.skeleton) walk(node.skeleton);
    }

    walk(module);
    return [...new Set(labels)];
}

/** Build a human-readable expression string for display. */
export function shapeModuleLabel(module: ShapeModuleData | string): string {
    if (typeof module === 'string') return module;
    const inner = shapeModuleLabel(module.shape);
    if (!module.operation) return inner;
    const kwStr = Object.entries(module.kwargs)
        .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
        .join(', ');
    const argStr = module.args.map(a => shapeModuleLabel(a as ShapeModuleData | string)).join(', ');
    const allArgs = [inner, argStr, kwStr].filter(Boolean).join(', ');
    return `${module.operation}(${allArgs})`;
}

// ---------------------------------------------------------------------------
// Conversion: ChainNodeData → ShapeModuleData
// ---------------------------------------------------------------------------

/**
 * Convert the internal ChainNode editor format to ShapeModuleData.
 * Multiple input shapes become a group operation (union-group),
 * and sequential ops are encoded as nested modules.
 */
export function chainNodeToShapeModule(chain: ChainNodeData): ShapeModuleData {
    // Resolve primary shape: single label or a group of labels
    let current: ShapeModuleData | string =
        chain.shapes.length === 1
            ? chain.shapes[0]
            : chain.shapes.reduce<ShapeModuleData | string>((acc, label, i) =>
                i === 0 ? label : applyBinaryOperation(acc, 'group', label), chain.shapes[0] || '');

    // Apply each op in sequence
    for (const op of chain.ops) {
        if (!op.operation) continue;
        const secondary = chainNodeToShapeModule(op.secondaryInput);
        const isCombine = ['intersection', 'difference_left', 'difference_right',
            'symmetric_difference', 'union', 'group', 'skeleton_of', 'bind_to_cell'].includes(op.operation);

        if (isCombine) {
            current = applyBinaryOperation(current, op.operation, secondary, op.params as Record<string, unknown>);
        } else {
            current = applyOperation(current, op.operation, op.params as Record<string, unknown>);
        }
    }

    return isShapeModuleData(current) ? current : createLeafModule(current);
}

/**
 * Reconstruct a shallow ChainNodeData from a ShapeModuleData for backend execution.
 * The full round-trip is lossy; the canonical editor state is the ChainNodeData.
 * Use the stored `chainNode` from ShapeOriginData for re-editing.
 */
export function shapeModuleToChainNode(module: ShapeModuleData): ChainNodeData {
    const uid = () => Math.random().toString(36).slice(2);

    function collectLeafLabels(m: ShapeModuleData | string): string[] {
        if (typeof m === 'string') return [m];
        return getLeafLabels(m);
    }

    function buildOps(m: ShapeModuleData): ChainNodeOpData[] {
        if (!m.operation) return [];
        const secondary: ChainNodeData = isShapeModuleData(m.args[0])
            ? shapeModuleToChainNode(m.args[0] as ShapeModuleData)
            : { id: uid(), shapes: typeof m.args[0] === 'string' ? [m.args[0] as string] : [], ops: [] };

        const op: ChainNodeOpData = {
            id: uid(),
            operation: m.operation,
            params: m.kwargs,
            paramModes: {},
            secondaryInput: secondary,
            collapsed: false,
        };

        const parentOps = isShapeModuleData(m.shape) ? buildOps(m.shape) : [];
        return [...parentOps, op];
    }

    return {
        id: uid(),
        shapes: collectLeafLabels(module.shape),
        ops: buildOps(module),
    };
}
