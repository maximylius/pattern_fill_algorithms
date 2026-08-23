/** ROADMAP 45: "cmap is stored but not yet rendered (no gradient/colormap path for flat-fill SVG
 *  shapes)". A small fixed set of well-known colormaps, approximated with a handful of stops each
 *  (not a live matplotlib call -- these are hardcoded RGB samples along each colormap's real
 *  curve, close enough for a flat-fill gradient effect). Shared between the static `<linearGradient>`
 *  defs (`svg_grid.tsx`) and the picker dropdown (`ShapePropsPanel.tsx`) so they can't drift apart. */
export interface ColormapDef {
    name: string;
    label: string;
    stops: string[]; // hex colors, evenly spaced from 0% to 100%
}

export const COLORMAPS: ColormapDef[] = [
    { name: 'viridis', label: 'Viridis', stops: ['#440154', '#3b528b', '#21908d', '#5dc963', '#fde725'] },
    { name: 'plasma', label: 'Plasma', stops: ['#0d0887', '#7e03a8', '#cc4778', '#f89441', '#f0f921'] },
    { name: 'inferno', label: 'Inferno', stops: ['#000004', '#57106e', '#bc3754', '#f98c0a', '#fcffa4'] },
    { name: 'coolwarm', label: 'Coolwarm', stops: ['#3b4cc0', '#dddddd', '#b40426'] },
    { name: 'grayscale', label: 'Grayscale', stops: ['#000000', '#ffffff'] },
];

/** `url(#cmap-<name>)` -- shared, gradientUnits="objectBoundingBox" defs (svg_grid.tsx) rendered
 *  once per colormap, not per shape (a colormap gradient only needs each shape's own bounding
 *  box, which objectBoundingBox already provides for free). */
export function cmapUrl(name: string): string {
    return `url(#cmap-${name})`;
}
