import type { RefObject } from 'react';
import { createSvgShape, backendPolygonsToRings } from './svg_shape';
import { svgPathDToRings } from './textToRings';
import { rotatePointsAroundCentroid, getOriginForPoints } from '../Transform/transformMath';
import { nextTextShapeLabel } from '../../../utils/shapeLabels';
import { minMax } from '../../../utils/mathUtils';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { useEditorStore } from '../../../stores/editorStore';
import type {
    Point, ShapeRings, ShapeOriginData, ShapesDict, ShapeObjItem, TextShapeParams, OriginType,
} from '../../../types';

export interface UseTextShapeInsertionArgs {
    shapes: ShapesDict;
    // drawInstance/getActiveContainer return untyped svg.js instances, matching svg_shape.ts's
    // own established convention.
    drawInstance: RefObject<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    shapesRef: RefObject<ShapesDict>;
    viewBoxCenter: { x: number; y: number };
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    setGhostTextPathD: (pathD: string | null) => void;
    createShapes: (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType?: OriginType, layerId?: string, allowAutoMerge?: boolean) => void;
}

/** Applies a point transform to every ring of a shape (exterior + each hole separately) --
 *  mirrors `useShapeTransformApply.ts`'s own inline mapping exactly, since `postOps` replay below
 *  must reproduce the SAME per-ring-array transform behavior a live Rotate/Scale/Skew already
 *  applies (each ring rotated/scaled around its OWN centroid/bbox, not the whole multi-glyph
 *  shape's) for the replay to visually match what was originally done. */
function mapRingsPts(rings: ShapeRings, getNewPts: (pts: Point[]) => Point[]): ShapeRings {
    return rings.map(({ exterior, holes }) => ({
        exterior: getNewPts(exterior),
        holes: holes.map(h => getNewPts(h)),
    }));
}

/** Insert-as-new / update-in-place for text shapes (opentype.js-built path data, baked to rings
 *  and centered in the current viewport). Extracted verbatim from `P_Shapes.tsx` (ROADMAP's
 *  P_Shapes extraction item — pick up opportunistically whenever a handler is touched/self-
 *  contained). */
export function useTextShapeInsertion(args: UseTextShapeInsertionArgs) {
    const {
        shapes, drawInstance, getActiveContainer, shapesRef, viewBoxCenter, setShapes,
        setGhostTextPathD, createShapes,
    } = args;

    const insertTextShape = async (textParams: TextShapeParams, pathD: string, existingId?: string) => {
        if (!drawInstance.current || !pathD) return;
        const rawRings = svgPathDToRings(pathD);
        if (rawRings.length === 0) return;

        // Replay any post-insert geometry ops (Buffer/Rotate/Scale/Skew from the Transform panel,
        // recorded onto textParams.postOps -- see that field's doc comment in types.ts) against the
        // freshly regenerated glyph geometry, in the same order they were originally applied, BEFORE
        // centering below -- otherwise re-editing text would silently discard them, since this
        // function otherwise rebuilds rings from scratch out of `textParams`/`pathD` alone.
        let baseRings = rawRings;
        for (const postOp of textParams.postOps ?? []) {
            if (postOp.op === 'buffer') {
                try {
                    const response = await fetch('/api/shapes/transform', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            operation: 'buffer',
                            shapes: [{ id: 'text-postop', rings: baseRings.map(({ exterior, holes }) => [exterior, ...holes]) }],
                            kwargs: postOp.kwargs,
                        }),
                    });
                    if (!response.ok) { useEditorStore.getState().setApiError(`Text buffer replay failed: ${await extractApiErrorMessage(response)}`); continue; }
                    const data = await response.json();
                    const polys = data.shapes?.[0]?.polygons;
                    if (polys) baseRings = backendPolygonsToRings(polys as number[][][][]);
                } catch (err) {
                    console.error('Text buffer replay failed:', err);
                    useEditorStore.getState().setApiError(`Text buffer replay failed: ${err}`);
                }
            } else if (postOp.op === 'rotate') {
                baseRings = mapRingsPts(baseRings, pts => rotatePointsAroundCentroid(pts, postOp.kwargs.angleDeg));
            } else if (postOp.op === 'scale') {
                const { xfact, yfact } = postOp.kwargs;
                baseRings = mapRingsPts(baseRings, pts => {
                    const [cx, cy] = getOriginForPoints(pts, 'center');
                    return pts.map(([x, y]) => [cx + (x - cx) * xfact, cy + (y - cy) * yfact] as Point);
                });
            } else if (postOp.op === 'skew') {
                const { xs, ys } = postOp.kwargs;
                baseRings = mapRingsPts(baseRings, pts => {
                    const [cx, cy] = getOriginForPoints(pts, 'center');
                    const tanX = Math.tan((xs * Math.PI) / 180), tanY = Math.tan((ys * Math.PI) / 180);
                    return pts.map(([x, y]) => [x + tanX * (y - cy), y + tanY * (x - cx)] as Point);
                });
            }
        }

        // Path is already at fontSize scale (SVG units) — centre it either on the viewport (fresh
        // insert) or on the EXISTING shape's own current on-screen center (editing in place), so
        // fixing a typo doesn't teleport an already-repositioned text shape back to view center --
        // `shapeInstance.rings` already holds the shape's live, post-drag absolute coordinates
        // (dragging bakes the translation directly into rings, see useTransformHandles.ts), so its
        // own bbox center is the right target rather than `viewBoxCenter`.
        // BUG FIX ("RangeError: Maximum call stack size exceeded"): `Math.min(...pts)`-style
        // spreads have a per-call argument limit a large enough point set can exceed -- confirmed
        // live in the sibling ghost-preview bbox computation. `minMax` has no such limit.
        const allPts = baseRings.flatMap(r => [...r.exterior, ...r.holes.flat()]);
        const [minX, maxX] = minMax(allPts.map(p => p[0]));
        const [minY, maxY] = minMax(allPts.map(p => p[1]));
        const pw = maxX - minX || 1, ph = maxY - minY || 1;

        const existingRings = existingId ? shapes[existingId]?.shapeInstance?.rings as ShapeRings | undefined : undefined;
        // ROADMAP: "move the text ... before inserting it" -- a fresh insert's target center is
        // viewBoxCenter PLUS whatever pre-insert offset the user picked in TextToolPanel (defaults
        // to {x:0,y:0}, reproducing the always-centered behavior exactly). Only applies on a fresh
        // insert -- editing an existing shape re-centers on ITS OWN current bbox below regardless,
        // same as before this field existed (repositioning an already-placed shape is the normal
        // shape-drag mechanism's job, not this field's).
        let targetCenter = existingId ? viewBoxCenter : {
            x: viewBoxCenter.x + (textParams.positionOffset?.x ?? 0),
            y: viewBoxCenter.y + (textParams.positionOffset?.y ?? 0),
        };
        if (existingRings && existingRings.length > 0) {
            const exPts = existingRings.flatMap(r => [...r.exterior, ...r.holes.flat()]);
            const [exMinX, exMaxX] = minMax(exPts.map(p => p[0]));
            const [exMinY, exMaxY] = minMax(exPts.map(p => p[1]));
            targetCenter = { x: (exMinX + exMaxX) / 2, y: (exMinY + exMaxY) / 2 };
        }
        const tx = targetCenter.x - (minX + pw / 2);
        const ty = targetCenter.y - (minY + ph / 2);

        const rings: ShapeRings = baseRings.map(({ exterior, holes }) => ({
            exterior: exterior.map(([x, y]) => [x + tx, y + ty] as Point),
            holes: holes.map(hole => hole.map(([x, y]) => [x + tx, y + ty] as Point)),
        }));

        const origin: ShapeOriginData = { type: 'text', textParams };
        const label = nextTextShapeLabel(textParams.text, Object.values(shapesRef.current).map(s => s.label ?? ''));
        const inst = createSvgShape(getActiveContainer(), rings);
        (inst.node as SVGElement).classList.add('text-shape');

        if (existingId && existingId in shapes) {
            // Update existing text shape
            shapes[existingId].shapeInstance.plot(rings);
            setShapes(prev => ({ ...prev, [existingId]: { ...prev[existingId], origin } }));
        } else {
            createShapes(new MouseEvent('click'), [{ shapeInstance: inst, shapeClass: 'smart-shape', id: '', label, origin }]);
        }
        setGhostTextPathD(null);
    };

    return { insertTextShape };
}
