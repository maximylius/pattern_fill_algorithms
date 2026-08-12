import { useState, useRef } from 'react';
import type { SmartShapesData, RandomizersData, ShapeParams } from '../SmartShapeForm';

export function useUIState() {
    const [svgIsReady, setSvgIsReady] = useState<boolean>(false);
    const [showSmartShapeForm, setShowSmartShapeForm] = useState<boolean>(false);
    const [showShapeModule, setShowShapeModule] = useState<boolean>(false);
    const [preloadedShapesData, setPreloadedShapesData] = useState<SmartShapesData | undefined>();
    const [preloadedRandomizersData, setPreloadedRandomizersData] = useState<RandomizersData | undefined>();
    const [preloadedWiggleDefaults, setPreloadedWiggleDefaults] = useState<ShapeParams | undefined>();
    const [preloadedLatticesData, setPreloadedLatticesData] = useState<Record<string, any> | undefined>();
    const [ghostPolygons, setGhostPolygons] = useState<number[][][][] | null>(null);
    const [shapesListCollapsed, setShapesListCollapsed] = useState(false);
    const [pickingForChain, setPickingForChain] = useState(false);

    // Refs
    const chainPickCallbackRef = useRef<((label: string | null) => void) | null>(null);
    const mouseOverDrawingArea = useRef(false);
    const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});

    return {
        svgIsReady,
        setSvgIsReady,
        showSmartShapeForm,
        setShowSmartShapeForm,
        showShapeModule,
        setShowShapeModule,
        preloadedShapesData,
        setPreloadedShapesData,
        preloadedRandomizersData,
        setPreloadedRandomizersData,
        preloadedWiggleDefaults,
        setPreloadedWiggleDefaults,
        preloadedLatticesData,
        setPreloadedLatticesData,
        ghostPolygons,
        setGhostPolygons,
        shapesListCollapsed,
        setShapesListCollapsed,
        pickingForChain,
        setPickingForChain,
        chainPickCallbackRef,
        mouseOverDrawingArea,
        keyHandlerRef,
    };
}
