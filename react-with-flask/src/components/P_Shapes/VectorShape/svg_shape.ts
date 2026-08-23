import type { G, Path, Svg } from '@svgdotjs/svg.js';
import type { Point, PolygonRings, ShapeOriginData, ShapeRings, ShapeStyleOverride, SvgShape } from '../../../types';
import { cmapUrl } from '../utils/colormaps';

const LINESTYLE_DASHARRAY: Record<NonNullable<ShapeStyleOverride['linestyle']>, string> = {
    solid: '',
    dashed: '8 4',
    dotted: '2 3',
};

/** Apply (or clear) a per-shape style override as inline style on the shape's rendered SVG
 *  element (ROADMAP 2.20). Inline style always beats a class-based CSS rule, so an explicitly-set
 *  field overrides the `--layer-color-*`/`--default-*` CSS-variable cascade in index.css; any
 *  field left out of `override` has its inline property removed so it falls back through to that
 *  default, unchanged from today's behavior. `cmap`, when set, wins over `color` (a shared
 *  `<linearGradient>` def per colormap, `svg_grid.tsx` -- see `colormaps.ts`) -- ROADMAP 45:
 *  "cmap is stored but not yet rendered". */
function _applyStyleToNode(style: CSSStyleDeclaration, override: ShapeStyleOverride | undefined): void {
    if (override?.cmap) style.fill = cmapUrl(override.cmap);
    else if (override?.color) style.fill = override.color; else style.removeProperty('fill');
    if (override?.edgecolor) style.stroke = override.edgecolor; else style.removeProperty('stroke');
    if (override?.linewidth != null) style.strokeWidth = `${override.linewidth}px`; else style.removeProperty('stroke-width');
    if (override?.linestyle) style.strokeDasharray = LINESTYLE_DASHARRAY[override.linestyle]; else style.removeProperty('stroke-dasharray');
    if (override?.opacity != null) style.opacity = `${override.opacity}`; else style.removeProperty('opacity');
}

export function applyShapeStyleOverride(node: SVGElement, override: ShapeStyleOverride | undefined): void {
    _applyStyleToNode(node.style, override);
    // For group shapes (SvgGroupShape/SvgNestedGroupShape's outer <g>), index.css's per-shape-
    // class rules (e.g. "& > g.dumb-shape > path { fill: ... }") set fill/stroke/etc. directly on
    // the descendant <path> elements, not just inherited from the <g> -- a directly-matched rule
    // on an element always wins over an inherited value regardless of the ancestor's specificity,
    // so a styleOverride applied only to the outer <g> silently had no visible effect on any
    // grouped/multi-ring shape (e.g. Extract Stencil Layers' per-color-layer fill, ROADMAP
    // "doesn't apply colors correctly to the shapes"). Apply the same inline style directly to
    // every descendant <path> too -- an inline style on the element itself always beats a class
    // selector rule, regardless of that rule's specificity.
    if (node.tagName.toLowerCase() === 'g') {
        node.querySelectorAll('path').forEach(p => _applyStyleToNode((p as unknown as SVGElement).style, override));
    }
}

/** Convert ShapeRings to an SVG path `d` string (fill-rule: evenodd).
 *  When `open` is true, the exterior ring is rendered as an unclosed polyline (no 'Z', no
 *  holes) — used for true 1D LineString shapes (laser-cutting cut lines) rather than filled
 *  polygons. */
export function ringsToPathD(rings: ShapeRings, open: boolean = false): string {
    if (open) {
        const exterior = rings[0]?.exterior ?? [];
        return exterior.length >= 2 ? _ringToSubpath(exterior, false) : 'M 0 0';
    }
    const parts: string[] = [];
    for (const { exterior, holes } of rings) {
        if (exterior.length < 2) continue;
        parts.push(_ringToSubpath(exterior, true));
        for (const hole of holes) {
            if (hole.length >= 2) parts.push(_ringToSubpath(hole, true));
        }
    }
    return parts.join(' ') || 'M 0 0 Z';
}

function _ringToSubpath(ring: Point[], closed: boolean): string {
    const [first, ...rest] = ring;
    return `M ${first[0]},${first[1]}` +
        (rest.length ? ' L ' + rest.map(([x, y]) => `${x},${y}`).join(' L ') : '') +
        (closed ? ' Z' : '');
}

/** All exterior points across all polygon parts — used for hit-testing and centroid. */
export function allExteriorPoints(rings: ShapeRings): Point[] {
    return rings.flatMap(r => r.exterior);
}

/** Returns all SVG shape instances belonging to a shape record. */
export function getAllInstances(record: { shapeInstance: SvgShape }): SvgShape[] {
    return [record.shapeInstance];
}

/** Every point in the shape (exterior + holes, all parts). */
export function allShapePoints(rings: ShapeRings): Point[] {
    return rings.flatMap(({ exterior, holes }) => [...exterior, ...holes.flat()]);
}

/** Apply a per-point transform to every ring in ShapeRings. */
export function transformRings(rings: ShapeRings, fn: (pt: Point) => Point): ShapeRings {
    return rings.map(({ exterior, holes }) => ({
        exterior: exterior.map(fn),
        holes: holes.map(h => h.map(fn)),
    }));
}

/**
 * Thin wrapper around an svg.js Path element.
 * Stores rings explicitly so they are never lost via DOM re-parsing.
 */
export class SvgPathShape {
    rings: ShapeRings;
    /** True for a 1D LineString shape (open polyline, laser-cutting cut line) — no fill,
     *  exterior ring rendered unclosed instead of as a filled/closed polygon. */
    readonly isLine: boolean;
    private _path: Path;

    constructor(path: Path, rings: ShapeRings, isLine: boolean = false) {
        this._path = path;
        this.rings = rings;
        this.isLine = isLine;
        if (isLine) {
            // Inline style (not just the `fill`/`fill-rule` presentation attrs) so this always
            // renders as a bare dashed stroke regardless of any layer-color CSS class rules
            // that would otherwise fill it (inline style beats external stylesheet rules).
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const node = (path as any).node as SVGPathElement;
            node.style.fill = 'none';
            node.style.stroke = 'red';
            node.style.strokeDasharray = '6 4';
            node.style.strokeWidth = '2';
        } else {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (path as any).attr('fill-rule', 'evenodd');
        }
    }

    get node(): SVGPathElement {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (this._path as any).node as SVGPathElement;
    }

    plot(rings: ShapeRings): void {
        this.rings = rings;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (this._path as any).plot(ringsToPathD(rings, this.isLine));
    }

    show(): void { (this._path as any).show(); }    // eslint-disable-line @typescript-eslint/no-explicit-any
    hide(): void { (this._path as any).hide(); }    // eslint-disable-line @typescript-eslint/no-explicit-any
    remove(): void { (this._path as any).remove(); } // eslint-disable-line @typescript-eslint/no-explicit-any

    transform(): { rotate?: number } {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (this._path as any).transform() ?? {};
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    animate(duration: number): any { return (this._path as any).animate(duration); }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    opacity(o: number): any { return (this._path as any).opacity(o); }

    on(event: string, handler: (e: Event) => void): void {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (this._path as any).on(event, handler);
    }
}

/** Create a new SvgPathShape in the given svg.js drawing context (Svg or G).
 *  `isLine` creates a true 1D LineString shape (open polyline, no fill) instead of a
 *  closed/filled polygon. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createSvgShape(drawInst: Svg | any, rings: ShapeRings, isLine: boolean = false): SvgPathShape {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const path = (drawInst as any).path(ringsToPathD(rings, isLine)) as Path;
    return new SvgPathShape(path, rings, isLine);
}

export function isSvgPathShape(inst: unknown): inst is SvgPathShape {
    return inst instanceof SvgPathShape;
}

/**
 * Group shape: one <path fill-rule="evenodd"> per PolygonRings entry, all inside a <g>.
 * Used when inserting multi-polygon results (e.g. pattern output) so each polygon
 * is independently addressable in the SVG while still acting as one ShapeRecord.
 */
export class SvgGroupShape {
    rings: ShapeRings;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private _group: any;
    private _paths: Path[] = [];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(group: any, rings: ShapeRings) {
        this._group = group;
        this.rings = rings;
        this._buildPaths(rings);
    }

    private _buildPaths(rings: ShapeRings): void {
        this._paths.forEach(p => (p as any).remove()); // eslint-disable-line @typescript-eslint/no-explicit-any
        this._paths = [];
        for (const ring of rings) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const p = (this._group as any).path(ringsToPathD([ring])) as Path;
            (p as any).attr('fill-rule', 'evenodd'); // eslint-disable-line @typescript-eslint/no-explicit-any
            this._paths.push(p);
        }
    }

    get node(): SVGGElement {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (this._group as any).node as SVGGElement;
    }

    /** Per-ring child <path> nodes, same order as `rings` — lets a caller tag each one with its
     *  own metadata (e.g. a lattice insert tagging every cell with data-row-id/data-col-id). */
    get pathNodes(): SVGPathElement[] {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return this._paths.map(p => (p as any).node as SVGPathElement);
    }

    plot(rings: ShapeRings): void {
        this.rings = rings;
        this._buildPaths(rings);
    }

    show(): void { (this._group as any).show(); }    // eslint-disable-line @typescript-eslint/no-explicit-any
    hide(): void { (this._group as any).hide(); }    // eslint-disable-line @typescript-eslint/no-explicit-any
    remove(): void { (this._group as any).remove(); } // eslint-disable-line @typescript-eslint/no-explicit-any

    transform(): { rotate?: number } {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (this._group as any).transform() ?? {};
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    animate(duration: number): any { return (this._group as any).animate(duration); }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    opacity(o: number): any { return (this._group as any).opacity(o); }

    on(event: string, handler: (e: Event) => void): void {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (this._group as any).on(event, handler);
    }
}

/** Create a group shape with one <path> per polygon ring. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createSvgShapeGroup(drawInst: Svg | any, rings: ShapeRings): SvgGroupShape {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const group = (drawInst as any).group() as G;
    return new SvgGroupShape(group, rings);
}

// `origin`, when present, is the ready-to-use generation recipe for this specific cell (a clone
// of its source face element's own ShapeOriginData with the actual per-cell seed folded in — see
// ROADMAP 2.46) — set by the caller at pattern-insert time (P_Shapes.tsx), not derived here.
export type PatternCell = { id: string; rings: ShapeRings; origin?: ShapeOriginData };

/**
 * Two-level group: outer <g id="pattern_id"> containing per-cell <g id="cell_id"> elements.
 * Ungrouping the outer group yields one SvgGroupShape (or SvgPathShape) per cell.
 * Ungrouping a cell group yields individual paths (standard SvgGroupShape ungroup).
 */
export class SvgNestedGroupShape {
    rings: ShapeRings;   // flat union of all cell rings (for compatibility)
    cells: PatternCell[];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private _outerGroup: any;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(outerGroup: any, cells: PatternCell[]) {
        this._outerGroup = outerGroup;
        this.cells = cells;
        this.rings = cells.flatMap(c => c.rings);
        this._buildDOM(cells);
    }

    /** While "locked" (the default — matches the same lock/unlock concept as any other
     *  multi-part shape), a pattern with hundreds of cells renders as ONE merged multi-subpath
     *  <path> instead of one <g>+<path> per cell — hundreds of separate DOM elements measurably
     *  hurt paint/hit-test performance for no benefit while the whole pattern is meant to move as
     *  a single unit anyway (same reasoning already applied to the lattice background preview in
     *  `SvgGrid`/`handleInsertLatticeAsDumbShapes`). Only actually explodes into the real
     *  per-cell <g> structure when explicitly unlocked — `Ungroup` (`ungroupShape` in
     *  P_Shapes.tsx) already reads `.cells` directly rather than walking the DOM, so it works
     *  unchanged regardless of which representation is currently rendered. */
    private _buildDOM(cells: PatternCell[], exploded: boolean = false): void {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (this._outerGroup as any).clear();
        if (!exploded) {
            const d = cells.flatMap(c => c.rings).length > 0 ? ringsToPathD(cells.flatMap(c => c.rings)) : 'M 0 0 Z';
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const p = (this._outerGroup as any).path(d);
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (p as any).attr('fill-rule', 'evenodd');
            return;
        }
        for (const cell of cells) {
            if (cell.rings.length === 0) continue;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const g = (this._outerGroup as any).group();
            (g.node as SVGGElement).id = cell.id;
            for (const ring of cell.rings) {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const p = (g as any).path(ringsToPathD([ring]));
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (p as any).attr('fill-rule', 'evenodd');
            }
        }
    }

    get node(): SVGGElement {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (this._outerGroup as any).node as SVGGElement;
    }

    plot(rings: ShapeRings): void {
        this.rings = rings;
        // When plotted with flat rings (e.g. after an API update), treat each ring as its own cell
        this.cells = rings.map((r, i) => ({ id: `cell_${i}`, rings: [r] }));
        this._buildDOM(this.cells);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    show(): void { (this._outerGroup as any).show(); }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    hide(): void { (this._outerGroup as any).hide(); }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    remove(): void { (this._outerGroup as any).remove(); }

    transform(): { rotate?: number } {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (this._outerGroup as any).transform() ?? {};
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    animate(duration: number): any { return (this._outerGroup as any).animate(duration); }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    opacity(o: number): any { return (this._outerGroup as any).opacity(o); }

    on(event: string, handler: (e: Event) => void): void {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (this._outerGroup as any).on(event, handler);
    }
}

/** Create a two-level group shape for pattern output. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createSvgNestedGroupShape(drawInst: Svg | any, patternId: string, cells: PatternCell[]): SvgNestedGroupShape {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const outerGroup = (drawInst as any).group();
    (outerGroup.node as SVGGElement).id = patternId;
    return new SvgNestedGroupShape(outerGroup, cells);
}

/**
 * Deep-copy ShapeRings (so undo snapshots are not affected by later plot() calls).
 */
export function cloneRings(rings: ShapeRings): ShapeRings {
    return rings.map(({ exterior, holes }) => ({
        exterior: exterior.map(([x, y]) => [x, y] as Point),
        holes: holes.map(h => h.map(([x, y]) => [x, y] as Point)),
    }));
}

/** Build ShapeRings from a flat exterior-only point array (single-part, no holes). */
export function ringsFromExterior(pts: Point[]): ShapeRings {
    return [{ exterior: pts, holes: [] }];
}

/**
 * Convert the backend polygon array format to ShapeRings.
 * Backend sends: polygons[i] = [exterior_pts, hole1_pts, hole2_pts, ...]
 * where exterior_pts = [[x,y], ...] and polygons is a list of polygon parts.
 */
export function backendPolygonsToRings(polygons: number[][][][]): ShapeRings {
    return polygons.map(([exterior, ...holes]) => ({
        exterior: exterior as Point[],
        holes: holes as Point[][],
    }));
}
