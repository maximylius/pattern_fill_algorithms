import { useEffect, useState } from 'react';
import type { MutableRefObject } from 'react';
import { findNearbyCanvasHandles } from '../components/P_Shapes/Selection/canvasHandleRegistry';
import type { NearbyCanvasHandle } from '../components/P_Shapes/Selection/canvasHandleRegistry';
import type { ShapeId } from '../types';

export interface UseCanvasDocContextMenuArgs {
    drawingAreaRef: MutableRefObject<HTMLDivElement | null>;
    drawInstance: MutableRefObject<{ node: unknown } | null>;
    elementToShapeIdRef: MutableRefObject<WeakMap<object, ShapeId>>;
    handlePossibleAmbiguousRightClick: (e: MouseEvent) => boolean;
    setContextMenu: (m: { x: number; y: number }) => void;
}

export function useCanvasDocContextMenu({
    drawingAreaRef, drawInstance, elementToShapeIdRef, handlePossibleAmbiguousRightClick, setContextMenu,
}: UseCanvasDocContextMenuArgs) {
    // Computed once when the context menu opens (a right-click is a discrete event).
    const [nearbyHandles, setNearbyHandles] = useState<NearbyCanvasHandle[]>([]);
    // Shape the right-click landed on, independent of selection, so "Edit" works on unselected shapes.
    const [contextMenuTargetShapeId, setContextMenuTargetShapeId] = useState<ShapeId | null>(null);

    // Document-level listener: OffsetPointsOverlay/RingHandleOverlay handles are portaled onto
    // `document.body`, so right-clicks on them never bubble through `#drawing-area`.
    useEffect(() => {
        const onDocContextMenu = (e: MouseEvent) => {
            const target = e.target as HTMLElement | null;
            const overCanvas = !!drawingAreaRef.current?.contains(target);
            const overHandle = !!target?.closest('.html-canvas-handle');
            if (!overCanvas && !overHandle) return;
            e.preventDefault();
            if (handlePossibleAmbiguousRightClick(e)) return;
            setNearbyHandles(findNearbyCanvasHandles(e.clientX, e.clientY));
            // Walk up through elementToShapeIdRef (as useShapeHoverAndClick.ts does).
            let el: Element | null = target;
            let hitId: ShapeId | null = null;
            const svgEl = drawInstance.current?.node as SVGSVGElement | undefined;
            while (el && el !== svgEl) {
                const id = elementToShapeIdRef.current.get(el);
                if (id) { hitId = id; break; }
                el = el.parentElement;
            }
            setContextMenuTargetShapeId(hitId);
            setContextMenu({ x: e.clientX, y: e.clientY });
        };
        document.addEventListener('contextmenu', onDocContextMenu);
        return () => document.removeEventListener('contextmenu', onDocContextMenu);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handlePossibleAmbiguousRightClick/setContextMenu are stable-enough identities from their own hooks, same convention already used elsewhere in this file
    }, []);

    return { nearbyHandles, contextMenuTargetShapeId };
}
