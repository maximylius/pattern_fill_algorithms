import type { G, Path, Svg } from '@svgdotjs/svg.js';
import type { GroupColorRule, Point, PolygonRings, ShapeOriginData, ShapeRings, ShapeStyleOverride, SvgShape } from '../../../types';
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
function _applyStyleToNode(style: CSSStyleDeclaration, override: ShapeStyleOverride | undefined, preserveFill: boolean): void {
    if (!preserveFill) {
        if (override?.cmap) style.fill = cmapUrl(override.cmap);
        else if (override?.color) style.fill = override.color; else style.removeProperty('fill');
    }
    if (override?.edgecolor) style.stroke = override.edgecolor; else style.removeProperty('stroke');
    if (override?.linewidth != null) style.strokeWidth = `${override.linewidth}px`; else style.removeProperty('stroke-width');
    if (override?.linestyle) style.strokeDasharray = LINESTYLE_DASHARRAY[override.linestyle]; else style.removeProperty('stroke-dasharray');
    if (override?.opacity != null) style.opacity = `${override.opacity}`; else style.removeProperty('opacity');
}

/** `preserveFill` (default false): a `SvgColorGroupedShape`'s per-path `fill` is authoritatively
 *  owned by the resolved `GroupColorRule` (see `useGroupColorRule.ts`'s `_buildPaths`, one flat
 *  hex per distinct-color bucket), NOT by the shape's own `styleOverride.color` -- calling this
 *  with the default (fill-clearing) behavior right after building those paths silently erased
 *  every group color back to the CSS-variable default the moment the shape had no OTHER style
 *  override set (the common case), since "no override" was treated identically to "explicitly
 *  clear the fill." Caught by an actual browser click-through of the group-color-rule UI (a plain
 *  HTTP call against the resolve endpoint alone never exercises this rendering step at all) --
 *  `useGroupColorRule.ts` passes `preserveFill: true` so only stroke/width/style/opacity
 *  overrides apply here, leaving each path's own group-resolved fill alone. */
export function applyShapeStyleOverride(node: SVGElement, override: ShapeStyleOverride | undefined, preserveFill = false): void {
    _applyStyleToNode(node.style, override, preserveFill);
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
        node.querySelectorAll('path').forEach(p => _applyStyleToNode((p as unknown as SVGElement).style, override, preserveFill));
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

// ---------------------------------------------------------------------------
// Phase 5 (per-polygon color/optimization architecture) -- group-color rendering
// ---------------------------------------------------------------------------

/** One resolved-color bucket: every ring whose (projected) group key resolved to the same hex
 *  color, merged into a single subpath-bearing <path> -- "same-colored polygons merge into one
 *  path, differently-colored ones don't, DOM element count scales with color count not polygon
 *  count" (Phase 5 design). */
export type ColorRingGroup = { color: string; rings: ShapeRings };

/** Bucket a shape's rings (index-aligned with `groupKeys`, same alignment `grouping` already
 *  guarantees) by their resolved color, per `rule.groupBy` (a subset/order of the shape's own
 *  `groupBy`, projecting each ring's full group key down to just the axes the rule colors by --
 *  same projection convention `resolve_group_color_rule` uses backend-side) and `resolvedColors`
 *  (keyed by `JSON.stringify(projectedKey)`, the shape's own last-resolved snapshot). A ring whose
 *  projected key has no entry in `resolvedColors` (a dangling/never-resolved case) falls back to a
 *  flat gray, matching the backend's own `_FALLBACK_COLOR`. */
export function groupRingsByColor(
    rings: ShapeRings, groupKeys: number[][], groupBy: string[],
    rule: GroupColorRule, resolvedColors: Record<string, string>,
): ColorRingGroup[] {
    const axes = rule.groupBy && rule.groupBy.length ? rule.groupBy : groupBy;
    const axisIdx = axes.map(a => groupBy.indexOf(a));
    const order: string[] = [];
    const buckets = new Map<string, ShapeRings>();
    // A single group key total means this is the IMPLICIT single-group fallback (`types.ts`'s
    // `IMPLICIT_SINGLE_GROUP` -- one slot covering the whole shape) or a genuinely one-part real
    // grouping -- either way every ring belongs to that one key, not just whichever ring happens
    // to sit at index 0. Only index-align `groupKeys[i]` <-> `rings[i]` when there's real
    // per-ring structure (more than one key) to align against.
    const singleKey = groupKeys.length === 1 ? groupKeys[0] : null;
    rings.forEach((ring, i) => {
        const gk = singleKey ?? groupKeys[i] ?? [];
        const sub = axisIdx.map(idx => gk[idx]);
        const jkey = JSON.stringify(sub);
        const color = resolvedColors[jkey] ?? '#808080';
        if (!buckets.has(color)) { buckets.set(color, []); order.push(color); }
        buckets.get(color)!.push(ring);
    });
    return order.map(color => ({ color, rings: buckets.get(color)! }));
}

/**
 * One <path fill-rule="evenodd"> per DISTINCT resolved color, all inside a <g> -- the rendering
 * counterpart to `groupRingsByColor` above. Structurally identical to `SvgGroupShape` (one shape,
 * multiple <path> children, whole <g> hover/click-addressable as a unit via the existing
 * `elementToShapeIdRef` convention -- no changes needed in Selection/useShapeHoverAndClick.ts,
 * which already resolves a click by walking UP from the event target to whichever ancestor is
 * registered) -- the only difference is paths are grouped by resolved color instead of 1:1 with
 * source rings, and each path's fill is set inline to its own color rather than inheriting the
 * shape's single styleOverride.color.
 */
export class SvgColorGroupedShape {
    rings: ShapeRings;
    colorGroups: ColorRingGroup[];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private _group: any;
    private _paths: Path[] = [];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(group: any, colorGroups: ColorRingGroup[]) {
        this._group = group;
        this.colorGroups = colorGroups;
        this.rings = colorGroups.flatMap(cg => cg.rings);
        this._buildPaths(colorGroups);
    }

    private _buildPaths(colorGroups: ColorRingGroup[]): void {
        this._paths.forEach(p => (p as any).remove()); // eslint-disable-line @typescript-eslint/no-explicit-any
        this._paths = [];
        for (const { color, rings } of colorGroups) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const p = (this._group as any).path(ringsToPathD(rings)) as Path;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (p as any).attr('fill-rule', 'evenodd');
            (p.node as unknown as SVGElement).style.fill = color;
            this._paths.push(p);
        }
    }

    get node(): SVGGElement {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (this._group as any).node as SVGGElement;
    }

    /** Per-color-bucket child <path> nodes, same order as `colorGroups`. */
    get pathNodes(): SVGPathElement[] {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return this._paths.map(p => (p as any).node as SVGPathElement);
    }

    plot(rings: ShapeRings): void {
        // Plain SvgShape interface conformance (e.g. a generic caller expecting `.plot(rings)`) --
        // repaints every ring as a single flat gray bucket, losing the per-color grouping. Real
        // updates should go through `plotColored` instead; this exists only so this class safely
        // satisfies the `SvgShape` structural interface everywhere a plain shape is expected.
        this.plotColored([{ color: '#808080', rings }]);
    }

    plotColored(colorGroups: ColorRingGroup[]): void {
        this.colorGroups = colorGroups;
        this.rings = colorGroups.flatMap(cg => cg.rings);
        this._buildPaths(colorGroups);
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

/** Create a color-grouped shape: one <path> per distinct resolved color. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createSvgColorGroupedShape(drawInst: Svg | any, colorGroups: ColorRingGroup[]): SvgColorGroupedShape {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const group = (drawInst as any).group() as G;
    return new SvgColorGroupedShape(group, colorGroups);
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

/** Plain deep-equality check for two ShapeRings -- moved here from `P_Shapes.tsx` (used by
 *  `useTransformHandles.ts`, `useEraserTool.ts`, and `Transform/useBboxDragHandlers.ts`, so it
 *  needed a shared home rather than living in whichever consumer happened to declare it first). */
export function ringsAreEqual(a: ShapeRings, b: ShapeRings): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

/** Plain euclidean distance -- moved here from `P_Shapes.tsx` (a zero-closure pure helper,
 *  used only by `removeVerticesNearPoint` below). */
function distancePoint(p1: Point, p2: Point): number {
    const [x1, y1] = p1;
    const [x2, y2] = p2;
    return Math.sqrt((x1 - x2) ** 2 + (y1 - y2) ** 2);
}

/** Drops every vertex (exterior or hole) within `tolerance` of `point` -- the eraser tool's
 *  "remove vertices" primitive. Moved here from `P_Shapes.tsx` alongside `ringsAreEqual`/
 *  `distancePoint` (a zero-closure pure geometry helper). */
export function removeVerticesNearPoint(rings: ShapeRings, point: Point, tolerance: number): ShapeRings {
    return rings.map(ring => ({
        exterior: ring.exterior.filter(pt => distancePoint(pt, point) > tolerance),
        holes: ring.holes.map(hole => hole.filter(pt => distancePoint(pt, point) > tolerance))
    }));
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
