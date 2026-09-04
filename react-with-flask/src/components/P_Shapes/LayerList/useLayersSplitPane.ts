import { useRef, useState } from 'react';

/** Drag-to-resize the ShapesList/Layers split inside P_Shapes.tsx's LOWER AREA (the two stacked
 *  panels above the footer). Fully self-contained UI state -- nothing outside the lower-area JSX
 *  reads layersSplitPct/lowerAreaRef, so this is local state that happens to live in its own hook,
 *  not a Zustand candidate (see the frontend CLAUDE.md's ref-vs-store test). Extracted verbatim
 *  from P_Shapes.tsx (ROADMAP's P_Shapes extraction item — pick up opportunistically). */
export function useLayersSplitPane() {
    const [layersSplitPct, setLayersSplitPct] = useState(50);
    const layersSplitDragRef = useRef<{ startY: number; startPct: number; moved: boolean; containerHeight: number } | null>(null);
    const lowerAreaRef = useRef<HTMLDivElement>(null);

    const handleLayersSplitDragStart = (e: React.MouseEvent) => {
        e.preventDefault();
        const containerHeight = lowerAreaRef.current?.getBoundingClientRect().height ?? 1;
        layersSplitDragRef.current = { startY: e.clientY, startPct: layersSplitPct, moved: false, containerHeight };
        const onMove = (ev: MouseEvent) => {
            const drag = layersSplitDragRef.current;
            if (!drag) return;
            const deltaY = ev.clientY - drag.startY;
            if (Math.abs(deltaY) > 3) drag.moved = true;
            // Dragging DOWN grows ShapesList (shrinks Layers), i.e. moving the handle down means
            // less % for Layers -- the handle sits ABOVE the Layers panel (see JSX below).
            const deltaPct = (deltaY / drag.containerHeight) * 100;
            const next = Math.min(85, Math.max(15, drag.startPct - deltaPct));
            setLayersSplitPct(next);
        };
        const onUp = () => {
            const drag = layersSplitDragRef.current;
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            if (drag && !drag.moved) {
                // Plain click, no drag -- toggle expand/collapse.
                setLayersSplitPct(p => (p >= 70 ? 50 : 85));
            }
            layersSplitDragRef.current = null;
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    return { layersSplitPct, lowerAreaRef, handleLayersSplitDragStart };
}
