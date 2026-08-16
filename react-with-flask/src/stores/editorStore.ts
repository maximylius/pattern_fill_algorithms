// Zustand store for P_Shapes editor state — see ROADMAP.md item 11 for the migration plan.
//
// Step 2: done. `view` and `tool` slices are fully wired into P_Shapes.tsx/ZoomInput.tsx.
//
// Step 3 (this file's `shapes` slice): `shapesPerLayer`/`undoStack`/`redoStack`, wired into
// P_Shapes.tsx. Deliberately a thin mirror of the useState API it replaced (raw state + a
// functional setter each) rather than baking stack push/pop semantics into the store: undoStack
// pushes/pops at the END, but redoStack pushes/pops at the FRONT (`[action, ...prev]`) -- an
// asymmetry only visible by reading the actual undoLast/redoLast logic, so the actual stack
// operations (pushUndoableAction, undoLast, redoLast, cleanRedoStack) stay in P_Shapes.tsx
// exactly as they were, just reading/writing through the store instead of useState.
//
// `currentShape` was scaffolded here originally and then dropped: it turned out to hold the
// live in-progress SVG.js drawing instance (not a shape ID as assumed while scaffolding),
// already tightly coupled to its own ref for the same reason every canvas-interaction ref in
// this file exists -- wrong fit for a global store, left as local state.
//
// Two decisions made along the way:
//  - No snapshot-based undo middleware (e.g. zundo): the existing UndoableAction type
//    (types.ts) already holds `undo`/`redo` closures per action -- that's a manual, not a
//    snapshot, undo model, so nothing about switching the surrounding state to Zustand changes
//    how undo/redo works, and adding snapshot middleware on top would be redundant.
//  - NOT using immer middleware, despite `shapesPerLayer: Record<string, ShapesDict>` being
//    nested: tried it first, but ShapeRecord (types.ts) holds a live SVG.js instance wrapping a
//    real DOM node, and immer's Draft<T> type tries to recursively make that whole live DOM
//    object graph (NamedNodeMap, HTMLElement, ShadowRoot, ...) "writable", which TypeScript
//    cannot resolve -- a real, not cosmetic, type error, not a workaround-able one. Matches how
//    the existing useState-based setShapesPerLayer already updates it in P_Shapes.tsx: plain
//    functional updates with a shallow top-level spread (`{ ...prev, [layerId]: ... }`), never a
//    deep in-place mutation, so immer wasn't actually buying anything here anyway.
import { create } from 'zustand';
import type { ShapesDict, UndoableAction } from '../types';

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

interface ShapesSlice {
    shapesPerLayer: Record<string, ShapesDict>;
    undoStack: UndoableAction[];
    redoStack: UndoableAction[];
    setShapesPerLayer: (value: Record<string, ShapesDict> | ((prev: Record<string, ShapesDict>) => Record<string, ShapesDict>)) => void;
    setUndoStack: (value: UndoableAction[] | ((prev: UndoableAction[]) => UndoableAction[])) => void;
    setRedoStack: (value: UndoableAction[] | ((prev: UndoableAction[]) => UndoableAction[])) => void;
}

export type EditorStore = ViewSlice & ToolSlice & ShapesSlice;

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

    shapesPerLayer: {},
    undoStack: [],
    redoStack: [],
    setShapesPerLayer: (value) => set((state) => ({
        shapesPerLayer: typeof value === 'function' ? value(state.shapesPerLayer) : value,
    })),
    setUndoStack: (value) => set((state) => ({
        undoStack: typeof value === 'function' ? value(state.undoStack) : value,
    })),
    setRedoStack: (value) => set((state) => ({
        redoStack: typeof value === 'function' ? value(state.redoStack) : value,
    })),
}));
