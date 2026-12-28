import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { PatternCell } from './patternCell';

/** Pattern Draw: everything outside the cell is greyed out, and a left-button gesture that starts there is swallowed (before the drawing
 *  tools see it), so drawing can only begin inside the cell. Strokes may leave the cell: they are folded back in (patternDrawWrap.ts). The
 *  grey layer is the last child of the canvas SVG; wheel zoom and panning still work through it. */
export default function PatternDrawOverlay({ svgRef, cell }: { svgRef: SVGSVGElement; cell: PatternCell }) {
    const groupRef = useRef<SVGGElement>(null);
    const pathRef = useRef<SVGPathElement>(null);
    // Keep it on top of the shapes (other overlays re-append themselves on render).
    useLayoutEffect(() => { if (groupRef.current) svgRef.appendChild(groupRef.current); });
    useEffect(() => {
        const el = pathRef.current;
        if (!el) return;
        const swallow = (e: Event) => { if ((e as MouseEvent).button === 0 || e.type === 'click' || e.type === 'dblclick') e.stopPropagation(); };
        const types = ['mousedown', 'pointerdown', 'click', 'dblclick', 'contextmenu'] as const;
        types.forEach(t => el.addEventListener(t, swallow));
        return () => types.forEach(t => el.removeEventListener(t, swallow));
    }, []);
    const BIG = 1e7;
    const hole = cell.polygon.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join('') + 'Z';
    const d = `M${-BIG} ${-BIG}H${BIG}V${BIG}H${-BIG}Z${hole}`;
    return createPortal(
        <g ref={groupRef} className="pattern-draw-overlay">
            <path ref={pathRef} d={d} fillRule="evenodd" fill="rgba(95, 98, 105, 0.42)" style={{ pointerEvents: 'all' }} />
            <path d={hole} fill="none" stroke="#0d6efd" strokeWidth={2} vectorEffect="non-scaling-stroke" style={{ pointerEvents: 'none' }} />
        </g>,
        svgRef,
    );
}
