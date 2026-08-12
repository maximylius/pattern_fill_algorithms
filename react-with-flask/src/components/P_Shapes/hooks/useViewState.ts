import { useState, useRef } from 'react';

export function useViewState() {
    const [zoom, setZoom] = useState<number>(4);
    const [zoomStr, setZoomStr] = useState('4');
    const [viewBoxCenter, setViewBoxCenter] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const [isPanning, setIsPanning] = useState<boolean>(false);
    const [showGrid, setShowGrid] = useState<boolean>(true);
    const [selectVertices, setSelectVertices] = useState<boolean>(true);

    // Refs
    const zoomInputActiveRef = useRef(false);
    const panStartRef = useRef<{ x: number; y: number } | null>(null);
    const selectVerticesRef = useRef(selectVertices);
    const viewBoxCenterRef = useRef(viewBoxCenter);
    const spacebarPressedRef = useRef(false);

    return {
        zoom,
        setZoom,
        zoomStr,
        setZoomStr,
        viewBoxCenter,
        setViewBoxCenter,
        isPanning,
        setIsPanning,
        showGrid,
        setShowGrid,
        selectVertices,
        setSelectVertices,
        zoomInputActiveRef,
        panStartRef,
        selectVerticesRef,
        viewBoxCenterRef,
        spacebarPressedRef,
    };
}
