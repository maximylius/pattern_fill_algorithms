/** `Math.min(...values)`/`Math.max(...values)` spreads every element into one function call --
 *  fine for a handful of points, but a shape with enough vertices (e.g. a module bound to a whole
 *  lattice cell, or any large generated point set) can exceed the JS engine's per-call argument
 *  limit, throwing "RangeError: Maximum call stack size exceeded" (confirmed live: this exact
 *  crash in `useGhostPreviewOverlay.ts`'s bbox computation). A plain loop has no such limit
 *  regardless of array size -- use this anywhere a bbox/min/max is computed over shape geometry
 *  points rather than a small, inherently-bounded list (a handful of UI values, corners, etc.,
 *  where the spread form is fine and more concise). */
export function minMax(values: number[]): [min: number, max: number] {
    let min = Infinity, max = -Infinity;
    for (const v of values) {
        if (v < min) min = v;
        if (v > max) max = v;
    }
    return [min, max];
}
