import { createPortal } from 'react-dom';
import { useEffect, useRef, memo, Fragment } from 'react';
import type { CSSProperties, RefObject } from 'react';
import type { Point, SelectedShapeEntry, ShapeRecord } from '../../../types';
import { allShapePoints } from '../VectorShape/svg_shape';
import { minMax } from '../../../utils/mathUtils';
import { pickVertexColor } from './useHoverSelectOutlineOverlay';
import { useEditorStore } from '../../../stores/editorStore';

interface SvgPointsProps {
  svgRef: SVGSVGElement;
  selectedShapeIds: SelectedShapeEntry[];
  filteredShapes: Record<string, ShapeRecord>;
  selectedVerticesRef: RefObject<SVGGElement | null>;
}

// ROADMAP (direct ask, refined twice): "the vertices... are not really zoom invariant... one
// vertex scale per shape" -> "average edge length is the best reference... combined with a little
// (20%) bit of bbox size" -> corrected further: "lets make it depend on average edge size and
// lets use the bbox to clamp the maximum size of the vertex: the maximum size shall depend on
// min(max(shape_height,shape_width), max(svg_screen_width,svg_screen_height))... this should of
// course be in comparison to the zoom level" -- i.e. the shape's own bbox extent and the visible
// viewport's own extent must be converted into the SAME coordinate space (world units) before
// they can be meaningfully min/max'd together, via the live screen-px-per-world-unit scale.
//
// ALL of the actual math lives in CSS now (see `.shape-points`'s `--vertex-base-r` in index.css),
// not here -- per the direct ask ("please have the parameters that control this defined in css so
// i can tweak them myself"), this file only measures and hands over the raw geometry as CSS custom
// properties; the tunable fractions/floor (`--vertex-edge-fraction`, `--vertex-cap-fraction`,
// `--vertex-min-screen-px`, `--vertex-selected-multiplier`) are plain `:root` values in index.css,
// editable there (or live in devtools) with zero code changes.
function averageEdgeLength(pts: Point[]): number {
    if (pts.length < 2) return 0;
    let total = 0;
    for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[(i + 1) % pts.length];
        total += Math.hypot(x2 - x1, y2 - y1);
    }
    return total / pts.length;
}

/** For every point of `allShapePoints(rings)` (same flat order: per part its exterior, then its holes): the length of the shorter of
 *  the two edges meeting at it, wrapping within its own ring. Zero-length edges (doubled points) are ignored; a ring that has
 *  no usable edge gives Infinity (no cap). Handed to CSS per circle as `--adj-edge`, where it caps the dot's radius. */
function adjacentEdgeLengths(rings: ShapeRecord['shapeInstance']['rings']): number[] {
    const out: number[] = [];
    const ringLens = (pts: Point[]) => {
        const n = pts.length;
        for (let i = 0; i < n; i++) {
            const prev = n > 1 ? Math.hypot(pts[i][0] - pts[(i - 1 + n) % n][0], pts[i][1] - pts[(i - 1 + n) % n][1]) : 0;
            const next = n > 1 ? Math.hypot(pts[i][0] - pts[(i + 1) % n][0], pts[i][1] - pts[(i + 1) % n][1]) : 0;
            const usable = [prev, next].filter(d => d > 1e-9);
            out.push(usable.length ? Math.min(...usable) : Infinity);
        }
    };
    for (const { exterior, holes } of rings) { ringLens(exterior); for (const h of holes) ringLens(h); }
    return out;
}

function bboxMaxDim(pts: Point[]): number {
    if (pts.length === 0) return 0;
    // BUG FIX ("RangeError: Maximum call stack size exceeded"): `Math.min(...xs)`-style spreads
    // have a per-call argument limit a large enough point set can exceed. `minMax` has no such
    // limit.
    const [minX, maxX] = minMax(pts.map(p => p[0]));
    const [minY, maxY] = minMax(pts.map(p => p[1]));
    return Math.max(maxX - minX, maxY - minY);
}

const SvgPoints = memo(function SvgPoints({ svgRef, selectedShapeIds, filteredShapes, selectedVerticesRef }: SvgPointsProps) {
    const renderCount = useRef(0);
    renderCount.current += 1;

    useEffect(() => {
        if (selectedVerticesRef.current && svgRef) {
            svgRef.appendChild(selectedVerticesRef.current);
        }
    }, [selectedShapeIds, svgRef])

    // The two view measurements below were only taken when this component rendered (selection changes), so on zooming they went stale
    // and the dots scaled with the shape (almost filling the screen when zoomed in). Keep them live: on every zoom/size change they are
    // written straight onto the group, derived from the store's zoom (the view is a square of 10000/zoom, fitted to the smaller side).
    useEffect(() => {
        const group = selectedVerticesRef.current;
        if (!group || !svgRef) return;
        const apply = () => {
            const rect = svgRef.getBoundingClientRect();
            const zoom = useEditorStore.getState().zoom;
            if (!rect.width || !rect.height || !zoom) return;
            group.style.setProperty('--px-per-world', String(Math.min(rect.width, rect.height) / (10000 / zoom)));
            group.style.setProperty('--svg-screen-max-dim', String(Math.max(rect.width, rect.height)));
        };
        apply();
        const unsub = useEditorStore.subscribe((st, prev) => { if (st.zoom !== prev.zoom) apply(); });
        window.addEventListener('resize', apply);
        return () => { unsub(); window.removeEventListener('resize', apply); };
    }, [svgRef, selectedVerticesRef, selectedShapeIds]);

    // Shared, view-level measurements (same for every shape/vertex right now) -- the live
    // screen-px-per-world-unit scale (from the SVG's own CTM, not a derived zoom-formula guess)
    // and the visible viewport's own screen pixel size, both handed to CSS as custom properties so
    // the clamp formula there can convert between world and screen units itself.
    const ctm = svgRef?.getScreenCTM?.();
    const pxPerWorld = ctm ? Math.hypot(ctm.a, ctm.b) : 1;
    const rect = svgRef?.getBoundingClientRect?.();
    const svgScreenMaxDim = rect ? Math.max(rect.width, rect.height) : 0;
    const rootStyle: CSSProperties = {
        ['--px-per-world' as string]: pxPerWorld,
        ['--svg-screen-max-dim' as string]: svgScreenMaxDim,
    };

    return createPortal(
        <g className="svg-points" ref={selectedVerticesRef} style={rootStyle}>
            {selectedShapeIds
                // ROADMAP: a text shape is just a plain polygon (opentype.js-derived), same as any
                // dumb shape, but gets created with `shapeClass: 'smart-shape'` (see
                // useTextShapeInsertion.ts) -- checking `origin?.type === 'text'` too lets its
                // vertices become selectable/draggable the same way, without touching `shapeClass`
                // itself (many OTHER unrelated checks key off that value -- eraser eligibility,
                // auto-merge, boolean-ops classification -- reclassifying it would ripple into all
                // of those, which is a separate decision this fix doesn't need to make).
                .filter(([id]) => id in filteredShapes && (
                    filteredShapes[id].shapeClass === 'dumb-shape' || filteredShapes[id].origin?.type === 'text'
                ))
                .map(([id, , ptids]) => {
                    const shape = filteredShapes[id];
                    // ROADMAP (hole vertices now selectable/draggable, not just visible -- see
                    // svg_shape.ts's own doc comment on `allShapePoints`/`rebuildRingsFromFlatPoints`/
                    // `filterRingsByFlatIndex`): `ptids` addresses a flat index into
                    // `allShapePoints(rings)` (every ring's exterior AND every hole, in one
                    // canonical order) -- ONE unified array now, not `rings[0].exterior` plus a
                    // separate non-interactive "extra points" hack for everything else.
                    const allPts: Point[] = allShapePoints(shape.shapeInstance.rings);
                    const adjEdges = adjacentEdgeLengths(shape.shapeInstance.rings);
                    const adjStyle = (i: number): CSSProperties | undefined => (Number.isFinite(adjEdges[i]) ? { ['--adj-edge' as string]: adjEdges[i] } : undefined);
                    const selectedSet = new Set(ptids);
                    // ROADMAP (direct ask, vertex-color redesign: "the color that the edge did not
                    // choose"): whichever of gold/blue this shape's own outline ISN'T using --
                    // see `pickVertexColor`'s own doc comment for why a selected vertex needs the
                    // OTHER color rather than sharing the outline's.
                    const vertexColor = pickVertexColor(shape.shapeInstance.node as Element);
                    const groupStyle: CSSProperties = {
                        ['--avg-edge-len' as string]: averageEdgeLength(allPts),
                        ['--shape-max-dim' as string]: bboxMaxDim(allPts),
                        ['--vertex-selected-color' as string]: vertexColor,
                    };

                    return (
                        <g key={"sg" + id} className="shape-points" style={groupStyle}>
                            {/* All vertices: small background dots (non-interactive) */}
                            {allPts.map(([x, y], i) => !selectedSet.has(i) && (
                                <circle
                                    key={"sg" + id + "_bg" + i}
                                    cx={x} cy={y}
                                    className="unselected-vertex"
                                    style={adjStyle(i)}
                                />
                            ))}
                            {/* Selected vertices: large interactive dots */}
                            {ptids.map(ptid => {
                                const pt = allPts[ptid];
                                if (!pt) return null;
                                const [x, y] = pt;
                                // The dot you see (smaller) and, on top of it, an invisible larger circle that takes the pointer: hovering
                                // it enlarges every selected dot (CSS `:has`, index.css), and dragging it moves the vertices.
                                return (
                                    <Fragment key={"sg" + id + "_sel" + ptid}>
                                        <circle cx={x} cy={y} className="selected-vertex" style={adjStyle(ptid)} />
                                        <circle cx={x} cy={y} className="vertex-hit" style={adjStyle(ptid)} />
                                    </Fragment>
                                );
                            })}
                        </g>
                    );
                })}
        </g>,
        svgRef
    );
});

export default SvgPoints;
