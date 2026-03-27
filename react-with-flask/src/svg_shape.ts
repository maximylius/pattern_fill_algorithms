import type { Path, Svg } from '@svgdotjs/svg.js';
import type { Point, PolygonRings, ShapeRings } from './types';

/** Convert ShapeRings to an SVG path `d` string (fill-rule: evenodd). */
export function ringsToPathD(rings: ShapeRings): string {
    const parts: string[] = [];
    for (const { exterior, holes } of rings) {
        if (exterior.length < 2) continue;
        parts.push(_ringToSubpath(exterior));
        for (const hole of holes) {
            if (hole.length >= 2) parts.push(_ringToSubpath(hole));
        }
    }
    return parts.join(' ') || 'M 0 0 Z';
}

function _ringToSubpath(ring: Point[]): string {
    const [first, ...rest] = ring;
    return `M ${first[0]},${first[1]}` +
        (rest.length ? ' L ' + rest.map(([x, y]) => `${x},${y}`).join(' L ') : '') +
        ' Z';
}

/** All exterior points across all polygon parts — used for hit-testing and centroid. */
export function allExteriorPoints(rings: ShapeRings): Point[] {
    return rings.flatMap(r => r.exterior);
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
    private _path: Path;

    constructor(path: Path, rings: ShapeRings) {
        this._path = path;
        this.rings = rings;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (path as any).attr('fill-rule', 'evenodd');
    }

    get node(): SVGPathElement {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (this._path as any).node as SVGPathElement;
    }

    plot(rings: ShapeRings): void {
        this.rings = rings;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (this._path as any).plot(ringsToPathD(rings));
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

/** Create a new SvgPathShape in the given svg.js drawing context. */
export function createSvgShape(drawInst: Svg, rings: ShapeRings): SvgPathShape {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const path = (drawInst as any).path(ringsToPathD(rings)) as Path;
    return new SvgPathShape(path, rings);
}

export function isSvgPathShape(inst: unknown): inst is SvgPathShape {
    return inst instanceof SvgPathShape;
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
