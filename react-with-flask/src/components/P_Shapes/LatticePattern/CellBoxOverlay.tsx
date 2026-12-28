import { useMemo } from 'react';
import type React from 'react';
import type { ShapesDict, SelectedShapeEntry } from '../../../types';
import { BoundingBoxOverlay, type BboxDragState } from '../Transform/BoundingBoxOverlay';
import type { CellBox } from './LatticeElementForm';

interface Props {
    svgRef: SVGSVGElement;
    /** The ghost's transformed group while the preview is camera-locked (see OffsetPointsOverlay). */
    transformTarget?: SVGGraphicsElement | null;
    box: CellBox | null;
}

const CELL_ID = 'lattice-center-cell';
const MIN_FACTOR = 0.05;
const DRAG_THROTTLE_MS = 50;
/** The handles show while the pointer is within this fraction of the box's size around it. */
const REVEAL_WITHIN = 0.1;
const SELECTED: SelectedShapeEntry[] = [[CELL_ID, [], []]];

/** The lattice preview's centre cell with the SAME bounding-box handles the selected shapes have (BoundingBoxOverlay): eight resize handles and the rotate
 *  zones at the corners (no skew, no buffer), shown only while the pointer is near the box. The cell is handed over as a synthetic one-shape selection;
 *  dragging is handled here and drives the lattice's scale x / scale y (about the box centre) and rotation (the box centre as pivot). */
export default function CellBoxOverlay({ svgRef, transformTarget, box }: Props) {
    const ctmSource: SVGGraphicsElement = transformTarget ?? svgRef;

    // A one-shape stand-in whose outline is the box: all the overlay reads from a shape is its rings.
    const shapes = useMemo(() => {
        if (!box) return {} as ShapesDict;
        const ring = [[box.minX, box.minY], [box.maxX, box.minY], [box.maxX, box.maxY], [box.minX, box.maxY], [box.minX, box.minY]];
        return { [CELL_ID]: { shapeClass: 'dumb-shape', shapeInstance: { rings: [{ exterior: ring, holes: [] }] } } } as unknown as ShapesDict;
    }, [box]);

    if (!box) return null;

    const toSvg = (clientX: number, clientY: number) => {
        const ctm = ctmSource.getScreenCTM();
        if (!ctm) return { x: 0, y: 0 };
        const pt = svgRef.createSVGPoint(); pt.x = clientX; pt.y = clientY;
        const p = pt.matrixTransform(ctm.inverse());
        return { x: p.x, y: p.y };
    };
    const centre = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };

    /** Runs `apply` on every (throttled) mouse move of a drag, and once more on release so the final position is exact. */
    const trackDrag = (apply: (ev: MouseEvent) => void) => {
        let last = 0;
        const onMove = (ev: MouseEvent) => {
            const now = Date.now();
            if (now - last < DRAG_THROTTLE_MS) return;
            last = now;
            apply(ev);
        };
        const onUp = (ev: MouseEvent) => {
            apply(ev);
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const onResizeStart = (state: BboxDragState) => {
        const b = state.startBbox;
        const halfW = Math.max((b.maxX - b.minX) / 2, 1e-9), halfH = Math.max((b.maxY - b.minY) / 2, 1e-9);
        const sx = state.corner.includes('e') ? 1 : state.corner.includes('w') ? -1 : 0;
        const sy = state.corner.includes('s') ? 1 : state.corner.includes('n') ? -1 : 0;
        box.begin();
        trackDrag(ev => {
            const p = toSvg(ev.clientX, ev.clientY);
            const factor = (along: number, half: number, k: number) => (k === 0 ? 1 : Math.max(MIN_FACTOR, (along * k) / half));
            let fx = factor(p.x - centre.x, halfW, sx), fy = factor(p.y - centre.y, halfH, sy);
            if (sx !== 0 && sy !== 0 && ev.shiftKey) fx = fy = (fx + fy) / 2; // corners with Shift: proportional, like for shapes
            box.scale(fx, fy);
        });
    };

    const onTransformStart = (kind: string, e: React.MouseEvent) => {
        if (kind !== 'rotate') return;
        const grab = toSvg(e.clientX, e.clientY);
        const startAngle = Math.atan2(grab.y - centre.y, grab.x - centre.x);
        box.begin();
        trackDrag(ev => {
            const p = toSvg(ev.clientX, ev.clientY);
            box.rotate((Math.atan2(p.y - centre.y, p.x - centre.x) - startAngle) * 180 / Math.PI);
        });
    };

    return (
        <BoundingBoxOverlay
            svgRef={svgRef}
            transformTarget={transformTarget}
            selectedShapeIds={SELECTED}
            shapes={shapes}
            onDragStart={onResizeStart}
            onHandleDragStart={onTransformStart}
            transformHandles={['rotate']}
            hideBadges
            revealWithin={REVEAL_WITHIN}
        />
    );
}
