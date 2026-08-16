// Zustand store for P_Shapes editor state — see ROADMAP.md item 11 for the migration plan.
//
// Step 1 (this file): scaffold only. Slices are defined and fully typed but P_Shapes.tsx
// still owns the real useState calls — nothing here is wired in yet, so this file has zero
// effect on current behavior. Step 2 will migrate a few low-coupling slices (starting with
// `view` and `tool` below) over to this store one at a time, each its own verified commit.
// `shapes` + undo/redo history are deliberately left for last (step 3) since they're the
// highest-coupling, highest-risk state in the editor.
import { create } from 'zustand';

export type OutlineTool = 'freehand' | 'click-poly';
export type BrushTool = 'draw-brush' | 'click-brush';
export type VectorPathTool = 'draw-vector-path' | 'vector-path';

type Point = { x: number; y: number };

interface ViewSlice {
    zoom: number;
    viewBoxCenter: Point;
    isPanning: boolean;
    setZoom: (zoom: number) => void;
    setViewBoxCenter: (center: Point | ((prev: Point) => Point)) => void;
    setIsPanning: (panning: boolean) => void;
}

interface ToolSlice {
    shapeType: string;
    outlineTool: OutlineTool;
    brushTool: BrushTool;
    vectorPathTool: VectorPathTool;
    setShapeType: (type: string) => void;
    setOutlineTool: (tool: OutlineTool) => void;
    setBrushTool: (tool: BrushTool) => void;
    setVectorPathTool: (tool: VectorPathTool) => void;
}

export type EditorStore = ViewSlice & ToolSlice;

export const useEditorStore = create<EditorStore>((set) => ({
    zoom: 4,
    viewBoxCenter: { x: 0, y: 0 },
    isPanning: false,
    setZoom: (zoom) => set({ zoom }),
    setViewBoxCenter: (center) => set((state) => ({
        viewBoxCenter: typeof center === 'function' ? center(state.viewBoxCenter) : center,
    })),
    setIsPanning: (isPanning) => set({ isPanning }),

    shapeType: 'freehand',
    outlineTool: 'freehand',
    brushTool: 'draw-brush',
    vectorPathTool: 'draw-vector-path',
    setShapeType: (shapeType) => set({ shapeType }),
    setOutlineTool: (outlineTool) => set({ outlineTool }),
    setBrushTool: (brushTool) => set({ brushTool }),
    setVectorPathTool: (vectorPathTool) => set({ vectorPathTool }),
}));
