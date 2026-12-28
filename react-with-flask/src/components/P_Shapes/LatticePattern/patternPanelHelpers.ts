import type { PatternShapeEntry } from './CreatePatternPanel';
import type { ShapeOriginData, ShapeModuleData } from '../../../types';
import { isReactiveValue, type ReactiveValue } from '../../../reactiveHelpers';

export function hexToRgbString(hex: string): string {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `${r} ${g} ${b}`;
}

export function rgbStringToHex(rgb: string): string {
    const [r, g, b] = rgb.split(' ').map(Number);
    return `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${b.toString(16).padStart(2,'0')}`;
}

/** Recursively walk any value (dict/list/nested ShapeModuleData args+kwargs) collecting
 *  ReactiveValues with rel === 'index' — used to show a valid-range hint once a lattice is
 *  picked, since `subtype` (row_index/col_index/cell_index/row_col_index) determines what the
 *  raw resolved value's actual range is (0..nrows-1, 0..ncols-1, or the product of both). */
export function findIndexReactiveValues(value: unknown, out: ReactiveValue[] = []): ReactiveValue[] {
    if (value == null) return out;
    if (isReactiveValue(value)) {
        if (value.rel === 'index') out.push(value);
        return out;
    }
    if (Array.isArray(value)) {
        for (const v of value) findIndexReactiveValues(v, out);
        return out;
    }
    if (typeof value === 'object') {
        for (const v of Object.values(value as Record<string, unknown>)) findIndexReactiveValues(v, out);
    }
    return out;
}

export function findIndexReactiveValuesInOrigin(origin: ShapeOriginData | undefined, out: ReactiveValue[] = []): ReactiveValue[] {
    if (!origin) return out;
    if (origin.type === 'smart') {
        findIndexReactiveValues(origin.args, out);
    } else if (origin.type === 'module') {
        const walkModule = (m: ShapeModuleData | string | undefined) => {
            if (!m || typeof m === 'string') return;
            findIndexReactiveValues(m.args, out);
            findIndexReactiveValues(m.kwargs, out);
            if (m.shape && typeof m.shape !== 'string') walkModule(m.shape);
        };
        walkModule(origin.module);
    }
    return out;
}

/** Same walk, collecting rel === 'coords' values with geo_ref === 'cell' only. */
export function findCoordsReactiveValues(value: unknown, out: ReactiveValue[] = []): ReactiveValue[] {
    if (value == null) return out;
    if (isReactiveValue(value)) {
        if (value.rel === 'coords' && ((value.geo_ref as string) ?? 'cell') === 'cell') out.push(value);
        return out;
    }
    if (Array.isArray(value)) {
        for (const v of value) findCoordsReactiveValues(v, out);
        return out;
    }
    if (typeof value === 'object') {
        for (const v of Object.values(value as Record<string, unknown>)) findCoordsReactiveValues(v, out);
    }
    return out;
}

export function findCoordsReactiveValuesInOrigin(origin: ShapeOriginData | undefined, out: ReactiveValue[] = []): ReactiveValue[] {
    if (!origin) return out;
    if (origin.type === 'smart') {
        findCoordsReactiveValues(origin.args, out);
    } else if (origin.type === 'module') {
        const walkModule = (m: ShapeModuleData | string | undefined) => {
            if (!m || typeof m === 'string') return;
            findCoordsReactiveValues(m.args, out);
            findCoordsReactiveValues(m.kwargs, out);
            if (m.shape && typeof m.shape !== 'string') walkModule(m.shape);
        };
        walkModule(origin.module);
    }
    return out;
}

/** Bounding box across raw-geometry ('geom') face elements; smart/module ones are skipped (no
 *  client-side geometry). Null if none. */
export function faceElementGeomBounds(repetition: string[], shapesData: Record<string, PatternShapeEntry>): { minX: number; maxX: number; minY: number; maxY: number } | null {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let found = false;
    for (const id of repetition) {
        const entry = shapesData[id];
        if (!entry || !('geom' in entry)) continue;
        // `geom`'s declared type understates nesting by one level; real shape is parts -> rings -> points.
        const parts = entry.geom as unknown as number[][][][];
        for (const part of parts) {
            for (const ring of part) {
                for (const [x, y] of ring) {
                    found = true;
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }
    }
    return found ? { minX, maxX, minY, maxY } : null;
}

/** row/col dimensions available for the picked lattice, from its own cell_positions metadata. */
export function latticeDims(cellPositions: [number, number, number][] | undefined): { nrows: number; ncols: number } | null {
    if (!cellPositions || cellPositions.length === 0) return null;
    let maxRow = 0, maxCol = 0;
    for (const [r, c] of cellPositions) {
        if (r > maxRow) maxRow = r;
        if (c > maxCol) maxCol = c;
    }
    return { nrows: maxRow + 1, ncols: maxCol + 1 };
}

export const CP_KEY = 'create-pattern-panel-last';
export function lsGetCP(): Record<string, unknown> {
    try { return JSON.parse(localStorage.getItem(CP_KEY) ?? 'null') ?? {}; } catch { return {}; }
}
