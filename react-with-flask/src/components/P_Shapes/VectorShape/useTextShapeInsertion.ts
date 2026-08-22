import type { RefObject } from 'react';
import { createSvgShape } from './svg_shape';
import { svgPathDToRings } from './textToRings';
import { nextShapeLabel } from '../../../utils/shapeLabels';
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

/** Insert-as-new / update-in-place for text shapes (opentype.js-built path data, baked to rings
 *  and centered in the current viewport). Extracted verbatim from `P_Shapes.tsx` (ROADMAP's
 *  P_Shapes extraction item — pick up opportunistically whenever a handler is touched/self-
 *  contained). */
export function useTextShapeInsertion(args: UseTextShapeInsertionArgs) {
    const {
        shapes, drawInstance, getActiveContainer, shapesRef, viewBoxCenter, setShapes,
        setGhostTextPathD, createShapes,
    } = args;

    const insertTextShape = (textParams: TextShapeParams, pathD: string, existingId?: string) => {
        if (!drawInstance.current || !pathD) return;
        const rawRings = svgPathDToRings(pathD);
        if (rawRings.length === 0) return;

        // Path is already at fontSize scale (SVG units) — just centre in the viewport
        const allPts = rawRings.flatMap(r => [...r.exterior, ...r.holes.flat()]);
        const xs = allPts.map(p => p[0]), ys = allPts.map(p => p[1]);
        const minX = Math.min(...xs), maxX = Math.max(...xs);
        const minY = Math.min(...ys), maxY = Math.max(...ys);
        const pw = maxX - minX || 1, ph = maxY - minY || 1;
        const tx = viewBoxCenter.x - (minX + pw / 2);
        const ty = viewBoxCenter.y - (minY + ph / 2);

        const rings: ShapeRings = rawRings.map(({ exterior, holes }) => ({
            exterior: exterior.map(([x, y]) => [x + tx, y + ty] as Point),
            holes: holes.map(hole => hole.map(([x, y]) => [x + tx, y + ty] as Point)),
        }));

        const origin: ShapeOriginData = { type: 'text', textParams };
        const label = nextShapeLabel('Text', Object.values(shapesRef.current).map(s => s.label ?? ''));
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
