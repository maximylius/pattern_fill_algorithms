import React, { useRef, useEffect } from 'react';
import { SvgManager } from './services/svg-manager';
import type { Svg } from '@svgdotjs/svg.js';

interface P_ShapesCanvasProps {
    drawingAreaRef: React.RefObject<HTMLDivElement>;
    drawInstance: React.MutableRefObject<Svg | null>;
    zoom: number;
    viewBoxCenter: { x: number; y: number };
    showGrid: boolean;
    onSvgReady: () => void;
}

/**
 * SVG Canvas Component
 * Handles SVG initialization, viewbox updates, and grid rendering
 */
export const P_ShapesCanvas: React.FC<P_ShapesCanvasProps> = ({
    drawingAreaRef,
    drawInstance,
    zoom,
    viewBoxCenter,
    showGrid,
    onSvgReady,
}) => {
    // Initialize SVG
    useEffect(() => {
        if (drawingAreaRef.current && !drawInstance.current) {
            drawInstance.current = SvgManager.initializeSvg(drawingAreaRef.current);
            onSvgReady();
        }
    }, []);

    // Update viewbox on zoom/pan changes
    useEffect(() => {
        if (drawInstance.current) {
            SvgManager.updateViewbox(drawInstance.current, zoom, viewBoxCenter);
        }
    }, [zoom, viewBoxCenter]);

    // Update grid background
    useEffect(() => {
        if (drawInstance.current) {
            SvgManager.updateGridBackground(drawInstance.current, showGrid);
        }
    }, [showGrid]);

    return (
        <div
            ref={drawingAreaRef}
            data-testid="shapes-canvas"
            style={{
                width: '100%',
                height: '100%',
                flexGrow: 1,
                position: 'relative',
                overflow: 'hidden',
            }}
        />
    );
};

P_ShapesCanvas.displayName = 'P_ShapesCanvas';
