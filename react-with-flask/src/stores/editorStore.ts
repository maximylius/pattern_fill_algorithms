// Zustand store for P_Shapes editor state — see ROADMAP.md item 11 for the migration plan.
//
// Step 2 (in progress): migrating low-coupling slices over one at a time, each its own
// verified commit. `view` slice is fully wired (P_Shapes.tsx, ZoomInput.tsx). `tool` slice is
// scaffolded but not yet wired. `shapes` + undo/redo history are deliberately left for last
// (step 3) since they're the highest-coupling, highest-risk state in the editor.
import { create } from 'zustand';

export type OutlineTool = 'freehand' | 'click-poly';
export type BrushTool = 'draw-brush' | 'click-brush';
export type VectorPathTool = 'draw-vector-path' | 'vector-path';

type Point = { x: number; y: number };

interface ViewSlice {
    zoom: number;
    viewBoxCenter: Point;
    isPanning: boolean;
    setZoom: (zoom: number | ((prev: number) => number)) => void;
    setViewBoxCenter: (center: Point | ((prev: Point) => Point)) => void;
    setIsPanning: (panning: boolean) => void;
}

interface ToolSlice {
    shapeType: string;
    outlineTool: OutlineTool;
    brushTool: BrushTool;
    vectorPathTool: VectorPathTool;
    setShapeType: (type: string | ((prev: string) => string)) => void;
    setOutlineTool: (tool: OutlineTool) => void;
    setBrushTool: (tool: BrushTool) => void;
    setVectorPathTool: (tool: VectorPathTool) => void;
}

export type EditorStore = ViewSlice & ToolSlice;

export const useEditorStore = create<EditorStore>((set) => ({
    zoom: 4,
    viewBoxCenter: { x: 0, y: 0 },
    isPanning: false,
    setZoom: (zoom) => set((state) => ({
        zoom: typeof zoom === 'function' ? zoom(state.zoom) : zoom,
    })),
    setViewBoxCenter: (center) => set((state) => ({
        viewBoxCenter: typeof center === 'function' ? center(state.viewBoxCenter) : center,
    })),
    setIsPanning: (isPanning) => set({ isPanning }),

    shapeType: 'freehand',
    outlineTool: 'freehand',
    brushTool: 'draw-brush',
    vectorPathTool: 'draw-vector-path',
    setShapeType: (shapeType) => set((state) => ({
        shapeType: typeof shapeType === 'function' ? shapeType(state.shapeType) : shapeType,
    })),
    setOutlineTool: (outlineTool) => set({ outlineTool }),
    setBrushTool: (brushTool) => set({ brushTool }),
    setVectorPathTool: (vectorPathTool) => set({ vectorPathTool }),
}));
