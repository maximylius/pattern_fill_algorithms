import { useRef } from 'react';
import { createPortal } from 'react-dom';
import type { CurvatureHandle } from './LatticeElementForm';

interface CurvatureHandleOverlayProps {
    svgRef: SVGSVGElement;
    handle: CurvatureHandle | null;
}

/** Minimum ms between live onDrag calls during a drag — each one triggers a LatticeElementForm
 *  re-render + a debounced lattice rebuild, so this is throttled well below animation-frame rate
 *  (same lesson as OffsetPointsOverlay/the bbox handles: per-frame React state updates during a
 *  drag can bog down the whole app). */
const DRAG_THROTTLE_MS = 60;
/** Curvature-per-SVG-unit for a horizontal drag, mirroring the bbox skew handle's
 *  dx * 0.15-degrees-per-unit approach. Curvature is typically a small fraction (auto_curvature
 *  works out to roughly 2π / (cols * cell-size)), so this is far gentler than skew's sensitivity. */
const CURVATURE_PER_UNIT = 0.0006;
/** Sane clamp so a fast/long drag can't push curvature into a visually-useless extreme. */
const CURVATURE_MAX_ABS = 3;

/** On-canvas draggable handle for a lattice's curvature param, reported by LatticeElementForm via
 *  onCurvatureHandleChange. Horizontal drag distance from the handle's fixed position (right-center
 *  edge of the last-built lattice's bbox) maps to a curvature delta, same interaction shape as the
 *  bbox overlay's skew handle. */
export default function CurvatureHandleOverlay({ svgRef, handle }: CurvatureHandleOverlayProps) {
    const dragRef = useRef<{ startX: number; startValue: number; onDrag: (v: number) => void; lastCall: number } | null>(null);

    if (!handle) return null;

    const toSvgX = (clientX: number, clientY: number) => {
        const ctm = svgRef.getScreenCTM();
        if (!ctm) return 0;
        const pt = svgRef.createSVGPoint();
        pt.x = clientX; pt.y = clientY;
        return pt.matrixTransform(ctm.inverse()).x;
    };

    const startDrag = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        dragRef.current = { startX: toSvgX(e.clientX, e.clientY), startValue: handle.value, onDrag: handle.onDrag, lastCall: 0 };

        const clampedValue = (dx: number) => {
            const raw = dragRef.current!.startValue + dx * CURVATURE_PER_UNIT;
            return Math.max(-CURVATURE_MAX_ABS, Math.min(CURVATURE_MAX_ABS, raw));
        };

        const handleMouseMove = (ev: MouseEvent) => {
            const drag = dragRef.current;
            if (!drag) return;
            const now = Date.now();
            if (now - drag.lastCall < DRAG_THROTTLE_MS) return;
            drag.lastCall = now;
            const dx = toSvgX(ev.clientX, ev.clientY) - drag.startX;
            drag.onDrag(clampedValue(dx));
        };
        const handleMouseUp = (ev: MouseEvent) => {
            const drag = dragRef.current;
            if (drag) {
                // Final, unthrottled commit so the release position is always exact.
                const dx = toSvgX(ev.clientX, ev.clientY) - drag.startX;
                drag.onDrag(clampedValue(dx));
            }
            dragRef.current = null;
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
        };
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);
    };

    return createPortal(
        <circle
            className="curvature-handle"
            cx={handle.x}
            cy={handle.y}
            r="calc(45px / var(--zoom, 1))"
            onMouseDown={startDrag}
            style={{
                pointerEvents: 'auto',
                cursor: 'pointer',
                fill: '#f0ad4e',
                stroke: '#fff',
                strokeWidth: 'calc(2px / var(--zoom, 1))',
            }}
        />,
        svgRef
    );
}
