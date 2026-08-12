import { useEffect } from 'react';
import type { Point } from '../../../types';

interface UsePanZoomHandlersProps {
    drawingAreaRef: React.RefObject<HTMLDivElement>;
    drawInstance: React.MutableRefObject<any>;
    viewBoxCenter: { x: number; y: number };
    isPanning: boolean;
    panStartRef: React.MutableRefObject<{ x: number; y: number } | null>;
    setViewBoxCenter: (center: { x: number; y: number }) => void;
    setIsPanning: (panning: boolean) => void;
    spacebarPressedRef: React.MutableRefObject<boolean>;
    shapeType: string;
}

export function usePanZoomHandlers({
    drawingAreaRef,
    drawInstance,
    viewBoxCenter,
    isPanning,
    panStartRef,
    setViewBoxCenter,
    setIsPanning,
    spacebarPressedRef,
    shapeType,
}: UsePanZoomHandlersProps) {
    /** Get current zoom level from DOM CSS variable */
    function getZoomFromDOM(): number {
        const zoomStr = getComputedStyle(document.documentElement).getPropertyValue('--zoom').trim();
        return parseFloat(zoomStr) || 1;
    }

    /** Set zoom level directly in DOM CSS variable */
    function setZoomInDOM(newZoom: number): void {
        const clamped = Math.max(0.1, Math.min(20, newZoom));
        document.documentElement.style.setProperty('--zoom', String(clamped));
    }
    // Pan handler
    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea) return;

        const handleMouseDown = (e: MouseEvent) => {
            // Middle mouse button, spacebar + left click, or left click when pan tool is active
            const isPanToolActive = shapeType === 'pan';
            if (e.button === 1 || (e.button === 0 && (spacebarPressedRef.current || isPanToolActive))) {
                e.preventDefault();
                setIsPanning(true);
                panStartRef.current = { x: e.clientX, y: e.clientY };
            }
        };

        const handleMouseMove = (e: MouseEvent) => {
            if (!isPanning || !panStartRef.current) return;
            const dx = e.clientX - panStartRef.current.x;
            const dy = e.clientY - panStartRef.current.y;
            setViewBoxCenter({
                x: viewBoxCenter.x - dx,
                y: viewBoxCenter.y - dy,
            });
            panStartRef.current = { x: e.clientX, y: e.clientY };
        };

        const handleMouseUp = () => {
            if (isPanning) {
                setIsPanning(false);
                panStartRef.current = null;
            }
        };

        drawingArea.addEventListener('mousedown', handleMouseDown);
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);

        return () => {
            drawingArea.removeEventListener('mousedown', handleMouseDown);
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
        };
    }, [isPanning, viewBoxCenter, shapeType]);

    // Zoom handler with debouncing for wheel events only
    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea) return;

        let wheelTimeoutId: NodeJS.Timeout | null = null;
        let lastDeltaY = 0;

        const handleWheel = (e: WheelEvent) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();

            // Accumulate wheel delta for smoother zooming
            lastDeltaY += e.deltaY;

            // Clear existing timeout
            if (wheelTimeoutId) clearTimeout(wheelTimeoutId);

            // Batch wheel events: apply accumulated zoom after 10ms of no new wheel events
            wheelTimeoutId = setTimeout(() => {
                const factor = Math.pow(1.1, -lastDeltaY / 100);
                const currentZoom = getZoomFromDOM();
                const newZoom = currentZoom * factor;
                setZoomInDOM(newZoom);
                lastDeltaY = 0;
                wheelTimeoutId = null;
            }, 10);
        };

        drawingArea.addEventListener('wheel', handleWheel, { passive: false });
        return () => {
            drawingArea.removeEventListener('wheel', handleWheel);
            if (wheelTimeoutId) clearTimeout(wheelTimeoutId);
        };
    }, []);
}
