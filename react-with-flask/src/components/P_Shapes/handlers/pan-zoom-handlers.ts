/**
 * Create pan handler for middle-mouse/spacebar+drag panning
 */
export function createPanHandler(
    drawingAreaRef: any,
    setViewBoxCenter: (center: { x: number; y: number }) => void,
    setIsPanning: (panning: boolean) => void,
    viewBoxCenter: { x: number; y: number },
    zoom: number,
    panStartRef: any,
    isPanning: boolean
) {
    return {
        handleMouseDown: (e: MouseEvent) => {
            if ((e.button === 1 || (e.button === 0 && e.spacebar)) && !isPanning) {
                e.preventDefault();
                setIsPanning(true);
                panStartRef.current = { x: e.clientX, y: e.clientY };
            }
        },

        handleMouseMove: (e: MouseEvent) => {
            if (!isPanning || !panStartRef.current) return;
            const dx = e.clientX - panStartRef.current.x;
            const dy = e.clientY - panStartRef.current.y;
            const vbSize = 10000 / zoom;
            setViewBoxCenter({
                x: viewBoxCenter.x - dx,
                y: viewBoxCenter.y - dy,
            });
            panStartRef.current = { x: e.clientX, y: e.clientY };
        },

        handleMouseUp: () => {
            if (isPanning) {
                setIsPanning(false);
                panStartRef.current = null;
            }
        },
    };
}

/**
 * Create zoom handler for mouse wheel zoom
 */
export function createZoomHandler(
    setZoom: (zoom: number) => void,
    setZoomStr: (zoomStr: string) => void,
    zoom: number
) {
    return (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const factor = Math.pow(1.1, -e.deltaY / 100);
        const newZoom = Math.max(0.1, Math.min(20, zoom * factor));
        setZoom(newZoom);
        setZoomStr(newZoom.toFixed(2));
    };
}
