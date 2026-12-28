import { cloneRings } from '../VectorShape/svg_shape';
import type { AnyChannel, ShapeOriginData, ShapeRings, ShapesDict, ShapeStyleOverride } from '../../../types';

/** One shape of a saved pattern's motif (a face element, or a shape one of them is built from): its geometry as it was, and its recipe. */
export interface MotifShape {
    id: string;
    label?: string;
    shapeClass: string;
    rings: ShapeRings;
    origin?: ShapeOriginData;
    styleOverride?: ShapeStyleOverride;
    isBackground?: boolean;
}

/** Payload of a library item of kind 'pattern'. The motif and its channels are what the pattern IS; `tiling` and `lattice` are how it repeats. */
export interface LibraryPatternPayload {
    motif: { shapes: MotifShape[]; repetition: string[] };
    /** Definitions of the channels the motif uses (the exposed inputs of a loaded pattern are derived from the motif, not stored apart). */
    channels: Record<string, AnyChannel>;
    tiling: {
        repetition_group: string;
        proj_meth: string;
        seed: number | null;
        custom_transforms: { cellRef: string; rotation: number; reflectAngle: number | null }[];
        split_multipolygons: boolean;
    };
    lattice: {
        name: string;
        /** The generator args as the lattice form holds them. */
        args: Record<string, unknown>;
        row_index: number;
        col_index: number;
        el_index: number;
        /** Where the lattice sits on the canvas, if the center element was inserted (the motif is positioned to match it). */
        pinned: { anchor_x: number; anchor_y: number; scaleRatio: number } | null;
    } | null;
    /** How far a user may generalize a loaded copy: 1 = inputs only ... 4 = everything (the author's choice). */
    maxLevel: number;
}

/** String values (never keys) anywhere inside `value` that are ids of existing shapes: the shapes a recipe is built from. */
function referencedShapeIds(value: unknown, known: ShapesDict, out: Set<string>, depth = 0): void {
    if (value === null || depth > 60) return;
    if (typeof value === 'string') { if (value in known) out.add(value); return; }
    if (typeof value !== 'object') return;
    if (Array.isArray(value)) {
        if (value.every(v => typeof v === 'number')) return;
        for (const v of value) referencedShapeIds(v, known, out, depth + 1);
        return;
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (k !== 'geom') referencedShapeIds(v, known, out, depth + 1);
}

/** The shapes a pattern's face elements need: the face elements themselves plus, transitively, every shape their recipes refer to (a module
 *  chain leaf is another shape). Geometry is stored with them, so a loaded motif looks exactly as saved. */
export function collectMotif(faceElementIds: string[], shapes: ShapesDict): MotifShape[] {
    const seen = new Set<string>();
    const order: string[] = [];
    const queue = faceElementIds.filter(id => id in shapes);
    while (queue.length > 0) {
        const id = queue.shift()!;
        if (seen.has(id)) continue;
        seen.add(id);
        order.push(id);
        const refs = new Set<string>();
        referencedShapeIds(shapes[id].origin, shapes, refs);
        for (const r of refs) if (!seen.has(r)) queue.push(r);
    }
    return order.map(id => {
        const s = shapes[id];
        return {
            id, label: s.label, shapeClass: s.shapeClass, rings: cloneRings(s.shapeInstance.rings),
            origin: s.origin ? JSON.parse(JSON.stringify(s.origin)) : undefined,
            styleOverride: s.styleOverride ? JSON.parse(JSON.stringify(s.styleOverride)) : undefined,
            isBackground: s.isBackground,
        };
    });
}

/** `value` with every string equal to a key of `map` replaced (old shape ids -> the ids of the freshly inserted copies). */
export function remapIds<T>(value: T, map: Record<string, string>): T {
    if (typeof value === 'string') return (map[value] ?? value) as unknown as T;
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(v => remapIds(v, map)) as unknown as T;
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, remapIds(v, map)])) as T;
}
