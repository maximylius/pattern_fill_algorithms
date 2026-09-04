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
    /** Outer radius (100% / true boundary) in SVG units, approximated from the shape's bbox --
     *  used only when `transform` below is undefined (see its own doc for when that happens). */
    rOuter: number;
    /** Ring values as fractions of rOuter (0..1, occasionally >1 for shapes that allow it). */
    fractions: number[];
    /** BUG FIX ("ring helper circles don't work when scale_x != scale_y, skew messes it up too"):
     *  a plain circle at a single bbox-derived radius can only ever match a TRUE circle -- once
     *  `apply_geom_transforms`'s whole-shape scale_x/scale_y/skew_x/skew_y/rotation (smart_shape_
     *  helpers.py) actually distort the ring into an ellipse/parallelogram-ish shape, no single
     *  radius represents it. When the shape's own `origin.args` has a plain `radius` (only
     *  circle_sectors/circle_rays/circle_segments -- the shapes `apply_geom_transforms`'s own
     *  scale_x/scale_y never collide with an unrelated same-named param on, unlike ngon's own
     *  per-vertex `scale_x`/`scale_y`), each ring can be drawn EXACTLY instead of approximated:
     *  a plain circle of radius `fraction * radius` in the shape's own local space, transformed by
     *  this SVG `transform` string -- built to mirror `apply_geom_transforms`'s own composition
     *  order (skew -> scale -> rotate, all around 'center', matching every one of these three
     *  shapes' own transform defaults) applied around this shape's own center (cx, cy). Left
     *  undefined (falling back to the old bbox-approximated single circle) for any shape without a
     *  plain `radius` arg, e.g. ngon -- which doesn't have this whole-shape scale/skew feature
     *  under these names at all, so the old approximation was never wrong for it in the first
     *  place. */
    transform?: string;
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

    // See RingGeom.transform's own doc: only circle_sectors/circle_rays/circle_segments have a
    // plain `radius` arg meaning `apply_geom_transforms`'s own whole-shape scale/skew/rotation --
    // for anything else (ngon's own differently-meaning scale_x/scale_y included) this stays
    // undefined and the caller falls back to the old bbox-approximated single circle.
    const radius = typeof args.radius === 'number' ? args.radius : null;
    let transform: string | undefined;
    let exactROuter = rOuter;
    if (radius !== null && radius > 0) {
        const num = (v: unknown, fallback: number) => typeof v === 'number' ? v : fallback;
        const rotation = num(args.rotation, 0);
        const scaleX = num(args.scale_x, 1), scaleY = num(args.scale_y, 1);
        const skewX = num(args.skew_x, 0), skewY = num(args.skew_y, 0);
        // Rightmost applies first to the local circle -- matches apply_geom_transforms' own
        // "skew -> scale -> rotate" order exactly, all pivoting on this shape's own center.
        transform = `translate(${cx} ${cy}) rotate(${rotation}) scale(${scaleX} ${scaleY}) skewX(${skewX}) skewY(${skewY}) translate(${-cx} ${-cy})`;
        exactROuter = radius;
    }

    return { shapeId, cx, cy, rOuter: exactROuter, fractions, transform };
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
            {rings.map(({ shapeId, cx, cy, rOuter, fractions, transform }) => (
                <g key={shapeId} className="ring-overlay-shape" transform={transform}>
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
