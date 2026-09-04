import { useEffect, useRef, useState } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import type { ShapeId, ShapesDict } from '../../../types';
import { findLatticeCellAtPoint } from '../LatticePattern/latticeCellIndex';

/** Mechanical extraction out of `P_Shapes.tsx` (ROADMAP: "continue refactoring P_Shapes into
 *  smaller components") -- the click-to-pick-a-shape interaction driving `ChainModulesPanel`'s
 *  `ShapeSelector` (its only consumer). No behavior change from the original inline effect: same
 *  capture-phase one-shot click listener, same DOM-walk-up-to-nearest-registered-shape resolution
 *  (a click on a multi-ring shape's inner `<path>` child needs to resolve to the `<g>` actually
 *  keyed in `elementToShapeIdRef`), same "background lattice hit resolves to the single clicked
 *  cell, materialized into its own real shape" special case. */
export function useChainShapePicker(
    drawInstance: React.MutableRefObject<Svg | null>,
    drawingAreaRef: React.RefObject<HTMLDivElement | null>,
    elementToShapeIdRef: React.MutableRefObject<WeakMap<object, ShapeId>>,
    latticeCellPositionsByShapeIdRef: React.MutableRefObject<Record<ShapeId, [number, number, number][]>>,
    shapesRef: React.MutableRefObject<ShapesDict>,
    materializeLatticeCell: (shapeId: ShapeId, row: number, col: number) => ShapeId | null,
    setHoveredShapeId: (id: ShapeId | number) => void,
) {
    const [pickingForChain, setPickingForChain] = useState(false);
    const chainPickCallbackRef = useRef<((id: string | null) => void) | null>(null);

    // Click-to-pick a shape label for ChainModulesPanel ShapeSelector
    useEffect(() => {
        if (!pickingForChain || !drawingAreaRef.current) return;
        const drawingArea = drawingAreaRef.current;
        const handler = (e: MouseEvent) => {
            e.stopPropagation();
            e.preventDefault();
            let pickedId: string | null = null;
            // Walk up from the click target to the nearest registered shape node — a click
            // on a multi-ring shape (SvgGroupShape, e.g. circle_segments/circle_sectors/ngon
            // with cuts) lands on an inner <path> child, not the <g> that's actually keyed
            // in elementToShapeIdRef, so a direct Map.get(target) would miss it.
            let el: Element | null = e.target as Element;
            while (el && el !== drawingArea) {
                const shapeId = elementToShapeIdRef.current.get(el);
                if (shapeId) { pickedId = shapeId; break; }
                el = el.parentElement;
            }
            // A "background lattice" hit (the merged multi-cell 'lattice-shape' inserted by the
            // Lattice tab / TEMP DEV auto-insert) resolves the WHOLE merged shape by the walk
            // above — for "bind to cell", the user wants the single cell they hovered/clicked,
            // not every cell in the lattice. Resolve the exact cell via the same point-in-polygon
            // spatial index used for hover elsewhere (findLatticeCellAtPoint), then split just
            // that cell out into its own real shape (so it has an id usable as a chain input) and
            // pick THAT instead.
            if (pickedId) {
                const positions = latticeCellPositionsByShapeIdRef.current[pickedId];
                const record = shapesRef.current[pickedId];
                if (positions && record && (record.shapeInstance.node as Element).classList.contains('lattice-shape')) {
                    const svgEl = drawInstance.current!.node as SVGSVGElement;
                    const pt = svgEl.createSVGPoint();
                    pt.x = e.clientX; pt.y = e.clientY;
                    const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
                    const rings = record.shapeInstance.rings;
                    const cellPos = findLatticeCellAtPoint(rings, positions, [svgP.x, svgP.y]);
                    if (cellPos) {
                        // Reuses materializeLatticeCell (also used by the ShapeModule panel's
                        // lattice+row/col picker) instead of duplicating the split-and-cache logic
                        // here -- keeps "clicking a cell" and "picking a cell by row/col" resolving
                        // to the exact same shape for the same (lattice, row, col).
                        pickedId = materializeLatticeCell(pickedId, cellPos[0], cellPos[1]);
                    }
                }
            }
            chainPickCallbackRef.current?.(pickedId);
            chainPickCallbackRef.current = null;
            setPickingForChain(false);
        };
        drawingArea.addEventListener('click', handler, { capture: true, once: true });
        return () => drawingArea.removeEventListener('click', handler, { capture: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [pickingForChain]);

    const onStartChainPicking = (onPicked: (id: string | null) => void) => {
        chainPickCallbackRef.current = onPicked;
        setPickingForChain(true);
    };

    const onChainHoverShape = (id: string | null) => {
        setHoveredShapeId(id ?? -1);
    };

    return { onStartChainPicking, onChainHoverShape };
}
