import { createPortal } from 'react-dom';
import { useEffect, useRef, memo } from 'react';
import type { RefObject } from 'react';
import type { SelectedShapeEntry, ShapeRecord } from './types';

interface SvgPointsProps {
  svgRef: SVGSVGElement;
  selectedShapeIds: SelectedShapeEntry[];
  filteredShapes: Record<string, ShapeRecord>;
  selectedVerticesRef: RefObject<SVGGElement | null>;
  zoom: number;
}

const SvgPoints = memo(function SvgPoints({ svgRef, selectedShapeIds, filteredShapes, selectedVerticesRef, zoom }: SvgPointsProps) {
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
                .filter(([id]) => id in filteredShapes && filteredShapes[id].shapeClass === 'dumb-shape')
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
                                    cx={x} cy={y} r={30/zoom}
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
                                        cx={x} cy={y} r={60/zoom}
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
