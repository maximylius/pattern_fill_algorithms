import type { RefObject } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import { allShapePoints } from '../VectorShape/svg_shape';
import type { Point, SelectionMode, ShapeId, ShapesDict, SelectedShapeEntry, SvgPolygon } from '../../../types';

// --- Geometry helpers for selection hit-testing ---

function pointInPolygon(px: number, py: number, polygon: Point[]): boolean {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [xi, yi] = polygon[i];
        const [xj, yj] = polygon[j];
        if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)
            inside = !inside;
    }
    return inside;
}

function segmentsIntersect(
    ax: number, ay: number, bx: number, by: number,
    cx: number, cy: number, dx: number, dy: number,
): boolean {
    const d1x = bx - ax, d1y = by - ay;
    const d2x = dx - cx, d2y = dy - cy;
    const cross = d1x * d2y - d1y * d2x;
    if (Math.abs(cross) < 1e-10) return false;
    const t = ((cx - ax) * d2y - (cy - ay) * d2x) / cross;
    const u = ((cx - ax) * d1y - (cy - ay) * d1x) / cross;
    return t > 0 && t < 1 && u > 0 && u < 1;
}

function polygonArea(poly: Point[]): number {
    let area = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
        area += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
    return Math.abs(area) / 2;
}

/** Sutherland-Hodgman: clip `polygon` against one half-plane defined by edge a→b */
function _clipByEdge(polygon: Point[], a: Point, b: Point): Point[] {
    const output: Point[] = [];
    const side = (p: Point) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const intersect = (p1: Point, p2: Point): Point => {
        const dx1 = p2[0] - p1[0], dy1 = p2[1] - p1[1];
        const dx2 = b[0] - a[0], dy2 = b[1] - a[1];
        const denom = dx1 * dy2 - dy1 * dx2;
        if (Math.abs(denom) < 1e-10) return p1;
        const t = ((a[0] - p1[0]) * dy2 - (a[1] - p1[1]) * dx2) / denom;
        return [p1[0] + t * dx1, p1[1] + t * dy1];
    };
    for (let i = 0; i < polygon.length; i++) {
        const curr = polygon[i];
        const prev = polygon[(i - 1 + polygon.length) % polygon.length];
        const currIn = side(curr) >= 0;
        const prevIn = side(prev) >= 0;
        if (currIn) {
            if (!prevIn) output.push(intersect(prev, curr));
            output.push(curr);
        } else if (prevIn) {
            output.push(intersect(prev, curr));
        }
    }
    return output;
}

function intersectionArea(subject: Point[], clip: Point[]): number {
    let poly = [...subject];
    for (let i = 0; i < clip.length; i++) {
        if (poly.length === 0) return 0;
        poly = _clipByEdge(poly, clip[i], clip[(i + 1) % clip.length]);
    }
    return polygonArea(poly);
}

function selectionHitTest(selPoly: Point[], shapePoly: Point[], mode: SelectionMode): boolean {
    if (shapePoly.length < 3) return false;
    if (mode === 'contained')
        return shapePoly.every(p => pointInPolygon(p[0], p[1], selPoly));
    if (mode === 'touched') {
        // Wrap both edge loops around (i+1 mod length) rather than stopping at length-1 -- a
        // polygon's own points array has no duplicated closing point (an SVG <polygon>'s
        // .points list doesn't repeat the first point at the end), so stopping short silently
        // skipped each polygon's own closing edge. That missing edge is exactly why "touched"
        // selection would inconsistently miss a shape whose only actual overlap with the
        // selection rectangle crossed that one un-tested edge.
        for (let i = 0; i < selPoly.length; i++) {
            const i2 = (i + 1) % selPoly.length;
            for (let j = 0; j < shapePoly.length; j++) {
                const j2 = (j + 1) % shapePoly.length;
                if (segmentsIntersect(
                    selPoly[i][0], selPoly[i][1], selPoly[i2][0], selPoly[i2][1],
                    shapePoly[j][0], shapePoly[j][1], shapePoly[j2][0], shapePoly[j2][1],
                )) return true;
            }
        }
        return pointInPolygon(shapePoly[0][0], shapePoly[0][1], selPoly) ||
               pointInPolygon(selPoly[0][0], selPoly[0][1], shapePoly);
    }
    // majority
    const total = polygonArea(shapePoly);
    if (total < 1e-10) return false;
    return intersectionArea(shapePoly, selPoly) / total > 0.5;
}

export interface UseShapeSelectionArgs {
    shapesRef: RefObject<ShapesDict>;
    selectVerticesRef: RefObject<boolean>;
    setSelectedShapeIds: (updater: SelectedShapeEntry[] | ((prev: SelectedShapeEntry[]) => SelectedShapeEntry[])) => void;
}

/** Selection hit-testing + commit: `selectShapesLocally` runs a freehand/rectangle/etc. selection
 *  polygon against every real shape (skipping decorative lattice background/center elements),
 *  gathering either just the vertices that fall inside the selection polygon (vertex-select mode,
 *  dumb/text shapes only) or every vertex (whole-shape select), then hands the result to
 *  `selectShapes`, which actually commits it -- merging with the existing selection on Ctrl-click,
 *  replacing it otherwise. Extracted verbatim from `P_Shapes.tsx` (ROADMAP's P_Shapes extraction
 *  item -- pick up opportunistically whenever a self-contained cluster is found). */
export function useShapeSelection(args: UseShapeSelectionArgs) {
    const { shapesRef, selectVerticesRef, setSelectedShapeIds } = args;

    const selectShapes = (e: MouseEvent, selectedShapeIdPoints: SelectedShapeEntry[]) => {
        e.preventDefault();
        if (!Array.isArray(selectedShapeIdPoints)) {
            console.warn("selectShapes erwartet ein Array von IDs, erhielt stattdessen:", selectedShapeIdPoints);
            return;
        }

        setSelectedShapeIds(prev => {
            const prevArr = Array.isArray(prev) ? prev : [];
            const prevIds = prevArr.map(([id]) => id);
            const newIds = selectedShapeIdPoints.map(([id]) => id);
            if (e?.ctrlKey) {
                return [...prevArr.filter(([id]) => !newIds.includes(id)), ...selectedShapeIdPoints.filter(([id]) => !prevIds.includes(id))];
            }
            return selectedShapeIdPoints;
        });
    };

    const selectShapesLocally = (e: MouseEvent, shapeInstance: SvgPolygon) => {
        const selPoly: Point[] = Array.from(shapeInstance.node.points).map(p => [p.x, p.y] as Point);
        const mode = useEditorStore.getState().selectionMode;
        const matched: SelectedShapeEntry[] = [];
        for (const [id, record] of Object.entries(shapesRef.current)) {
            // Lattice background/center elements are decorative, not selectable shapes.
            if ((record.shapeInstance.node as Element).classList.contains('lattice-shape')) continue;
            const hit = selectionHitTest(selPoly, record.shapeInstance.rings[0]?.exterior ?? [], mode);
            if (!hit) continue;
            if (selectVerticesRef.current && (record.shapeClass === 'dumb-shape' || record.origin?.type === 'text')) {
                // Only include vertices that fall inside the selection polygon. Flat index into
                // `allShapePoints` (ring/hole-aware -- see svg_shape.ts's own doc comment), not
                // just `rings[0].exterior` -- so a hole's vertices are selectable too.
                const pts: Point[] = allShapePoints(record.shapeInstance.rings);
                const selectedIndices = pts.reduce<number[]>((acc, pt, i) => {
                    if (pointInPolygon(pt[0], pt[1], selPoly)) acc.push(i);
                    return acc;
                }, []);
                matched.push([id as ShapeId, selectedIndices.map(i => pts[i]), selectedIndices]);
            } else {
                // Same ring/hole-aware flat indexing as the vertex-select branch above -- was
                // `allExteriorPoints` (exterior rings only, no holes) before this fix.
                const allPts = allShapePoints(record.shapeInstance.rings);
                matched.push([id as ShapeId, allPts, allPts.map((_, i) => i)]);
            }
        }
        selectShapes(e, matched);
    };

    return { selectShapes, selectShapesLocally };
}
