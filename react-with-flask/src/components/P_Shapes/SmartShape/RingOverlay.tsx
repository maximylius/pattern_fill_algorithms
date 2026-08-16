import React, { useMemo } from 'react';
import { createPortal } from 'react-dom';
import type { ShapesDict, SelectedShapeEntry } from '../../../types';
import { allExteriorPoints } from '../VectorShape/svg_shape';

interface RingOverlayProps {
    svgRef: SVGSVGElement;
    selectedShapeIds: SelectedShapeEntry[];
    shapes: ShapesDict;
    /** Called when the user finishes dragging a ring marker to a new radius fraction —
     *  (shapeId, ringIndex, newFraction). Committed on mouseup, not during the drag. */
    onRingCommit?: (shapeId: string, ringIndex: number, newFraction: number) => void;
}

type RingGeom = {
    shapeId: string;
    cx: number;
    cy: number;
    /** Outer radius (100% / true boundary) in SVG units, approximated from the shape's bbox. */
    rOuter: number;
    /** Ring values as fractions of rOuter (0..1, occasionally >1 for shapes that allow it). */
    fractions: number[];
};

/** Best-effort ring geometry for a single smart shape: works for any shape whose `rings` arg is
 *  a fraction-of-radius value (circle_rays, circle_sectors, circle_segments, ngon, ...) by
 *  approximating center/outer-radius from the shape's own rendered bounding box rather than
 *  reimplementing each shape function's exact math — good enough for a visual reference overlay,
 *  not meant to be pixel-exact for organically-distorted (wiggle) shapes. */
function computeRingGeom(shapeId: string, shape: ShapesDict[string]): RingGeom | null {
    const origin = shape.origin;
    if (!origin || origin.type !== 'smart') return null;
    const args = origin.args as Record<string, unknown>;
    const ringsArg = args.rings;
    if (ringsArg === undefined || ringsArg === null) return null;
    const fractions = (Array.isArray(ringsArg) ? ringsArg : [ringsArg])
        .filter((v): v is number => typeof v === 'number');
    if (fractions.length === 0) return null;

    const pts = allExteriorPoints(shape.shapeInstance.rings);
    if (pts.length === 0) return null;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of pts) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const rOuter = Math.max(maxX - minX, maxY - minY) / 2;
    if (!(rOuter > 0)) return null;

    return { shapeId, cx, cy, rOuter, fractions };
}

/** Read-only (for now) ring-radius visualization for the selected smart shape(s) — first part of
 *  the "improved handles" ring/cut editing feature. Draws a dashed circle at each ring value's
 *  radius in a distinct color so the ring structure is visible while a shape is selected, without
 *  needing to open the panel and read the raw `rings` array. Draggable repositioning is a
 *  follow-up (needs per-shape-type radius math to convert a drag distance back into the right
 *  `rings` fraction — approximated bbox-based geometry here is good enough to *show* rings, not
 *  yet precise enough to *edit* them by drag without visible snapping on non-circular shapes). */
export const RingOverlay: React.FC<RingOverlayProps> = ({ svgRef, selectedShapeIds, shapes }) => {
    const rings = useMemo(() => {
        const out: RingGeom[] = [];
        for (const [id] of selectedShapeIds) {
            const shape = shapes[id];
            if (!shape) continue;
            const geom = computeRingGeom(id, shape);
            if (geom) out.push(geom);
        }
        return out;
    }, [selectedShapeIds, shapes]);

    if (rings.length === 0) return null;

    return createPortal(
        <g className="ring-overlay" style={{ pointerEvents: 'none' }}>
            {rings.map(({ shapeId, cx, cy, rOuter, fractions }) => (
                <g key={shapeId} className="ring-overlay-shape">
                    {fractions.map((f, i) => (
                        <circle
                            key={i}
                            className="ring-marker"
                            cx={cx}
                            cy={cy}
                            r={Math.max(f, 0) * rOuter}
                        />
                    ))}
                </g>
            ))}
        </g>,
        svgRef
    );
};

export default React.memo(RingOverlay);
