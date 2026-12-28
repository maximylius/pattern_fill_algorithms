// Small from-scratch "plasma"-style colormap for rendering a Height Field's sampled grid as real
// SVG grid-line/`<rect>` cells (react-with-flask/ROADMAP_HEIGHTMAPS.md) -- no charting library
// involved, just linear interpolation between a handful of named stops matching matplotlib's own
// 'plasma' colormap's key colors, low->high. Direct ask: "use plasma rather than terrain as cmap".
const STOPS: [number, [number, number, number]][] = [
    [0.0, [13, 8, 135]],     // dark blue-purple
    [0.25, [126, 3, 168]],   // purple
    [0.5, [204, 71, 120]],   // magenta/pink
    [0.75, [248, 148, 65]],  // orange
    [1.0, [240, 249, 33]],   // yellow
];

/** Maps a normalized height `t` (0..1) to an `rgb(...)` string via piecewise-linear interpolation
 *  across `STOPS`. `t` outside [0,1] clamps to the nearest end stop. */
export function heightToColor(t: number): string {
    const clamped = Math.max(0, Math.min(1, t));
    for (let i = 0; i < STOPS.length - 1; i++) {
        const [t0, c0] = STOPS[i];
        const [t1, c1] = STOPS[i + 1];
        if (clamped >= t0 && clamped <= t1) {
            const localT = t1 === t0 ? 0 : (clamped - t0) / (t1 - t0);
            const r = Math.round(c0[0] + (c1[0] - c0[0]) * localT);
            const g = Math.round(c0[1] + (c1[1] - c0[1]) * localT);
            const b = Math.round(c0[2] + (c1[2] - c0[2]) * localT);
            return `rgb(${r}, ${g}, ${b})`;
        }
    }
    const [, last] = STOPS[STOPS.length - 1];
    return `rgb(${last[0]}, ${last[1]}, ${last[2]})`;
}

/** A darkened variant of `heightToColor` for grid LINES -- direct ask ("i also am less interested
 *  in the color than in the grid lines (a bit like in the example pictures)"): the grid structure
 *  itself is the point (matching the wavy-checkerboard/wireframe-sphere reference images this
 *  whole feature was originally motivated by), height-color is secondary. Darkening the same
 *  stop's color (rather than picking an unrelated fixed line color) keeps the line still visibly
 *  height-coded without it competing with a bold cell fill. */
export function heightToLineColor(t: number): string {
    const clamped = Math.max(0, Math.min(1, t));
    for (let i = 0; i < STOPS.length - 1; i++) {
        const [t0, c0] = STOPS[i];
        const [t1, c1] = STOPS[i + 1];
        if (clamped >= t0 && clamped <= t1) {
            const localT = t1 === t0 ? 0 : (clamped - t0) / (t1 - t0);
            const darken = 0.55;
            const r = Math.round((c0[0] + (c1[0] - c0[0]) * localT) * darken);
            const g = Math.round((c0[1] + (c1[1] - c0[1]) * localT) * darken);
            const b = Math.round((c0[2] + (c1[2] - c0[2]) * localT) * darken);
            return `rgb(${r}, ${g}, ${b})`;
        }
    }
    const [, last] = STOPS[STOPS.length - 1];
    return `rgb(${Math.round(last[0] * 0.55)}, ${Math.round(last[1] * 0.55)}, ${Math.round(last[2] * 0.55)})`;
}
