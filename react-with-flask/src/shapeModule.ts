/**
 * shapeModule.ts
 *
 * Utility functions for ShapeModuleData — the frontend mirror of Python's ShapeModule class.
 * Building (executing) always happens on the backend via /api/chain/execute.
 */

import { askConfirm } from './stores/confirmStore';
import type { ShapeModuleData, ChainNodeData, ChainNodeOpData } from './types';

// ---------------------------------------------------------------------------
// select_group index-spec parsing
// ---------------------------------------------------------------------------

/** Backend's `ext_select_group(geom, indices, invert)` (`api/py_patterns/models/
 *  shape_operations.py`) accepts `indices` as a single int, or a list mixing plain ints and
 *  `{from, to, step}` stride-range dicts (e.g. "every nth"). The chain-module UI exposes this as
 *  one comma-separated text field so a single param covers "pick these specific parts" AND
 *  "every nth" without needing a dedicated list-of-objects widget: `"0,2,5-10:2"` -> literal
 *  indices 0 and 2, plus a stride range 5..10 step 2. `"5-10"` (no `:step`) defaults step to 1. */
export function parseSelectGroupIndices(text: string): (number | { from: number; to: number; step: number })[] {
    return text.split(',').map(s => s.trim()).filter(Boolean).map(token => {
        const m = token.match(/^(-?\d+)-(-?\d+)(?::(\d+))?$/);
        if (m) return { from: parseInt(m[1], 10), to: parseInt(m[2], 10), step: m[3] ? parseInt(m[3], 10) : 1 };
        const n = parseInt(token, 10);
        return Number.isFinite(n) ? n : 0;
    });
}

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
// Chain-op append/merge — used by bbox/rotate/skew handle drags on module
// shapes ("chained to the end", per ROADMAP), mirroring how the same drags
// write straight into a smart shape's own args instead of only transforming
// the built polygon. Only genuinely additive operations are eligible for
// merging with an immediately-preceding op of the same type (e.g. two
// rotate-handle drag ticks in a row become one rotate node, not two) — ops
// like union/intersection/buffer are never merged, just appended.
// ---------------------------------------------------------------------------

/**
 * Per-operation combiner: given the previous op's params and the new op's
 * params (both already using the same `origin`), return the merged params.
 * Only registered for ops where "apply A then B" is equivalent to a single
 * op with combined params — not true in general (e.g. buffer, simplify).
 */
const ADDITIVE_OP_MERGERS: Record<string, (prev: Record<string, unknown>, next: Record<string, unknown>) => Record<string, unknown>> = {
    rotate: (prev, next) => ({
        ...prev,
        angle: numOr(prev.angle, 0) + numOr(next.angle, 0),
    }),
    scale: (prev, next) => ({
        ...prev,
        xfact: numOr(prev.xfact, 1) * numOr(next.xfact, 1),
        yfact: numOr(prev.yfact, 1) * numOr(next.yfact, 1),
    }),
    skew: (prev, next) => ({
        ...prev,
        xs: numOr(prev.xs, 0) + numOr(next.xs, 0),
        ys: numOr(prev.ys, 0) + numOr(next.ys, 0),
    }),
    translate: (prev, next) => ({
        ...prev,
        xoff: numOr(prev.xoff, 0) + numOr(next.xoff, 0),
        yoff: numOr(prev.yoff, 0) + numOr(next.yoff, 0),
        zoff: numOr(prev.zoff, 0) + numOr(next.zoff, 0),
    }),
};

function numOr(v: unknown, fallback: number): number {
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** Ops for which same-type consecutive merging is mathematically meaningful. */
export function isAdditiveChainOp(operation: string): boolean {
    return operation in ADDITIVE_OP_MERGERS;
}

/** Build a fresh, empty ChainNodeOpData for `operation`/`params` (no secondary input). */
function makeChainOp(operation: string, params: Record<string, unknown>): ChainNodeOpData {
    return {
        id: Math.random().toString(36).slice(2),
        operation,
        params,
        paramModes: {},
        secondaryInput: { id: Math.random().toString(36).slice(2), shapes: [], ops: [] },
        collapsed: false,
    };
}

/**
 * Append `operation(params)` to the end of `chain`'s op list — unless the last
 * existing op is the SAME operation and both use the same `origin` (so the
 * merge is pivoting around the same point), in which case the two are folded
 * into one op node with combined ("summarized") params instead of growing the
 * chain by one node per call. Non-additive operations (anything not in
 * `ADDITIVE_OP_MERGERS`, e.g. union/intersection/buffer) are always appended.
 */
export function appendOrMergeChainOp(
    chain: ChainNodeData,
    operation: string,
    params: Record<string, unknown>,
): ChainNodeData {
    const merger = ADDITIVE_OP_MERGERS[operation];
    const lastOp = chain.ops[chain.ops.length - 1];
    const sameOrigin = lastOp && JSON.stringify(lastOp.params.origin ?? null) === JSON.stringify(params.origin ?? null);
    if (merger && lastOp && lastOp.operation === operation && sameOrigin) {
        const mergedOp: ChainNodeOpData = { ...lastOp, params: merger(lastOp.params, params) };
        return { ...chain, ops: [...chain.ops.slice(0, -1), mergedOp] };
    }
    return { ...chain, ops: [...chain.ops, makeChainOp(operation, params)] };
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

/** Collect every shape id a ChainNodeData references anywhere, at any depth (ROADMAP_DATABASE.md:
 *  "shape module chains... can depend on other smart shapes or dumb shapes or modules, they can
 *  also depend on multiple in various input fields"). `chain.shapes` (despite the historical
 *  "leaf labels" naming on getLeafLabels above, these are actually shape IDS -- see
 *  ChainModulesPanel.tsx's own ShapeSelector, which picks by id, and shapesDataForPattern in
 *  P_Shapes.tsx, which is keyed by id) is the primary input; each op's own `secondaryInput` is a
 *  COMPLETE nested ChainNodeData (recursed into here), not a flat list -- that's what makes
 *  ChainNodeData already fully self-contained recursively, and why persistence only needs to
 *  resolve THESE leaf ids externally rather than modeling a generalized cross-row dependency
 *  graph (see 0006_shape_module_recipe.sql). Used by P_Shapes.tsx's buildProjectSnapshot to know
 *  exactly which other shapes a module's saved recipe needs to carry along. */
export function collectChainNodeLeafIds(chain: ChainNodeData): string[] {
    const ids: string[] = [];
    function walk(node: ChainNodeData) {
        for (const id of node.shapes) ids.push(id);
        for (const op of node.ops) {
            if (op.secondaryInput) walk(op.secondaryInput);
        }
    }
    walk(chain);
    return [...new Set(ids)];
}

/** ROADMAP ("Warning widgets... the 'modify' half -- warning when editing a shape other shapes
 *  depend on"): shared with `useDeleteShapes.ts`'s own delete-time "will corrupt N shapes" check
 *  (same underlying fact -- a ShapeModule chain shape references its source shapes by id, but its
 *  built geometry is a one-time snapshot, not live-linked, so editing OR deleting a referenced
 *  source shape doesn't touch the existing snapshot but breaks the chain's ability to ever be
 *  rebuilt again matching what's now on canvas). Extracted here so both call sites share one
 *  implementation instead of drifting. `targetIds` are the shape(s) about to be deleted/modified;
 *  returns every OTHER shape (never one of `targetIds` itself) whose chain recipe references at
 *  least one of them. */
export function findDependentModuleShapes<T extends { id: string; origin?: { type: string; chainNode?: ChainNodeData } }>(
    shapes: Record<string, T>, targetIds: string[],
): T[] {
    const targetSet = new Set(targetIds);
    return Object.values(shapes).filter(rec =>
        rec.origin?.type === 'module' && rec.origin.chainNode && !targetSet.has(rec.id) &&
        collectChainNodeLeafIds(rec.origin.chainNode).some(leafId => targetSet.has(leafId))
    );
}

/** BUG FIX (live-diagnosed via Playwright while verifying the ROADMAP item "the 'modify'
 *  dependency warning hasn't been live-verified end to end"): confirmed it silently never fires
 *  for ANY real commit -- `grep`-ing the whole codebase for `updateShapes(` calls found every one
 *  passes `'undo'`/`'redo'`, never `'action'` (or the default), so `P_Shapes.tsx`'s own
 *  `if (originType === 'action')` dependency-check branch was unreachable dead code; every actual
 *  geometry commit (bbox-corner resize, rotate/skew/buffer transform-handle drags) calls `setShapes`
 *  directly instead. This is the shared "does committing `newRingsById` corrupt a chain module that
 *  depends on one of these shapes" check, extracted so every real commit SITE can call it directly
 *  right before its own `setShapes`, instead of relying on the (dead) `updateShapes` choke point.
 *  `label` names the dependents by their CURRENT label (from `shapes`, not `newRingsById`).
 *  Returns true if it's fine to proceed (no dependents, or the user confirmed anyway). */
export async function confirmModifyDependents<T extends { id: string; label?: string; origin?: { type: string; chainNode?: ChainNodeData } }>(
    shapes: Record<string, T>, changedIds: string[],
): Promise<boolean> {
    if (changedIds.length === 0) return true;
    const dependents = findDependentModuleShapes(shapes, changedIds);
    if (dependents.length === 0) return true;
    const names = dependents.map(d => d.label || d.id).join(', ');
    return askConfirm({ title: 'Other shapes depend on this', confirmLabel: 'Edit anyway', message: 
        `Editing this will affect ${dependents.length} shape${dependents.length > 1 ? 's' : ''} that depend${dependents.length > 1 ? '' : 's'} on it: ${names}.\n\n` +
        `They won't change now, but the next time they're rebuilt (reroll, a transform-handle drag, or reloading the project) they may no longer match this shape's new geometry. Continue?`,
    });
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
        // A union with nothing to union WITH (unlike difference, say) is the union of the shape's own parts: it merges what overlaps or touches.
        if (op.operation === 'union' && op.secondaryInput.shapes.length === 0 && op.secondaryInput.ops.length === 0) {
            current = applyOperation(current, 'unary_union', op.params as Record<string, unknown>);
            continue;
        }
        const secondary = chainNodeToShapeModule(op.secondaryInput);
        const isCombine = ['intersection', 'difference_left', 'difference_right',
            'symmetric_difference', 'union', 'group', 'skeleton_of', 'bind_to_cell'].includes(op.operation);

        if (isCombine) {
            current = applyBinaryOperation(current, op.operation, secondary, op.params as Record<string, unknown>);
        } else if (op.operation === 'select_group') {
            // Frontend-only param shape (a plain "0,2,5-10:2" text field) -> backend's
            // indices/invert kwargs, right here at the one place op.params becomes a real request.
            const raw = op.params as Record<string, unknown>;
            current = applyOperation(current, op.operation, {
                indices: parseSelectGroupIndices(String(raw.indices ?? '')),
                invert: !!raw.invert,
            });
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
