import { useEffect } from 'react';
import { useEditorStore } from '../../../stores/editorStore';

/** Mechanical extraction out of `P_Shapes.tsx` (ROADMAP: "continue refactoring P_Shapes... a lot
 *  of prop-drilling instead of relying on Zustand"): reacts to the global drag/click-mode toggle
 *  by recomputing every per-tool drag/click variant together. Now that `globalDragMode`,
 *  `selectionTool`, `outlineTool`/`brushTool`/`vectorPathTool`/`dumbShapeTool`, and `shapeType`
 *  are ALL store-backed, this hook needs no props at all -- it reads and writes everything
 *  directly via `useEditorStore`, so it can be called from anywhere (or nowhere in particular;
 *  it's a pure side-effect owner, not tied to any one component's own render). No behavior change
 *  from the original inline effect -- same logic, verbatim. */
export function useGlobalDragModeSync() {
    const globalDragMode = useEditorStore(s => s.globalDragMode);
    const selectionTool = useEditorStore(s => s.selectionTool);
    const setOutlineTool = useEditorStore(s => s.setOutlineTool);
    const setBrushTool = useEditorStore(s => s.setBrushTool);
    const setVectorPathTool = useEditorStore(s => s.setVectorPathTool);
    const setDumbShapeTool = useEditorStore(s => s.setDumbShapeTool);
    const setShapeType = useEditorStore(s => s.setShapeType);

    useEffect(() => {
        const nextOutline = globalDragMode ? 'freehand' : 'click-poly';
        const nextBrush = globalDragMode ? 'draw-brush' : 'click-brush';
        const nextVectorPath = globalDragMode ? 'draw-vector-path' : 'vector-path';
        const nextDumbShape = globalDragMode ? 'drag-dumb-shape' : 'click-dumb-shape';
        const nextSelection = globalDragMode ? selectionTool : `click-${selectionTool}`;
        setOutlineTool(nextOutline);
        setBrushTool(nextBrush);
        setVectorPathTool(nextVectorPath);
        setDumbShapeTool(nextDumbShape);
        // If the currently active tool is one of the pairs this toggle controls, switch it live
        // too -- otherwise toggling Drag/Click while "Click Outline" is active would silently
        // leave you on a tool the toolbar no longer highlights as the current outline/line choice.
        // Dumb shapes don't need this: their shapeType stays the literal kind ('rectangle', ...)
        // regardless of interaction mode, so there's no paired string to swap live.
        setShapeType(prev => {
            if (prev === 'freehand' || prev === 'click-poly') return nextOutline;
            if (prev === 'draw-brush' || prev === 'click-brush') return nextBrush;
            if (prev === 'draw-vector-path' || prev === 'vector-path') return nextVectorPath;
            if (prev === 'freehand-selection' || prev === 'rectangle-selection'
                || prev === 'click-freehand-selection' || prev === 'click-rectangle-selection') return nextSelection;
            return prev;
        });
    }, [globalDragMode, selectionTool, setOutlineTool, setBrushTool, setVectorPathTool, setDumbShapeTool, setShapeType]);
}
