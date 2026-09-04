import { createPortal } from 'react-dom';
import { useEffect, useRef, memo } from 'react';
import type { RefObject } from 'react';
import type { SelectedShapeEntry, ShapeRecord } from '../../../types';

interface SvgPointsProps {
  svgRef: SVGSVGElement;
  selectedShapeIds: SelectedShapeEntry[];
  filteredShapes: Record<string, ShapeRecord>;
  selectedVerticesRef: RefObject<SVGGElement | null>;
}

const SvgPoints = memo(function SvgPoints({ svgRef, selectedShapeIds, filteredShapes, selectedVerticesRef }: SvgPointsProps) {
    const renderCount = useRef(0);
    renderCount.current += 1;

    useEffect(() => {
        if (selectedVerticesRef.current && svgRef) {
            svgRef.appendChild(selectedVerticesRef.current);
        }
    }, [selectedShapeIds, svgRef])

    return createPortal(
        <g className="svg-points" ref={selectedVerticesRef}>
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
                    const allPts: [number, number][] = shape.shapeInstance.rings[0]?.exterior ?? [];
                    const selectedSet = new Set(ptids);
                    return (
                        <g key={"sg" + id} className="shape-points">
                            {/* All vertices: small background dots (non-interactive) */}
                            {allPts.map(([x, y], i) => !selectedSet.has(i) && (
                                <circle
                                    key={"sg" + id + "_bg" + i}
                                    cx={x} cy={y}
                                    className="unselected-vertex"
                                />
                            ))}
                            {/* Selected vertices: large interactive dots */}
                            {ptids.map(ptid => {
                                const pt = allPts[ptid];
                                if (!pt) return null;
                                const [x, y] = pt;
                                return (
                                    <circle
                                        key={"sg" + id + "_sel" + ptid}
                                        cx={x} cy={y}
                                        className="selected-vertex"
                                    />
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
