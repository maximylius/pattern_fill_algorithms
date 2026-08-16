// Zustand store for P_Shapes editor state — see ROADMAP.md item 11 for the migration plan.
//
// Step 2: done. `view` and `tool` slices are fully wired into P_Shapes.tsx/ZoomInput.tsx.
//
// Step 3 (this file's `shapes` slice): scaffold only, same as Step 1 was for view/tool.
// `shapesPerLayer`/`undoStack`/`redoStack` are defined and typed here but P_Shapes.tsx still
// owns the real useState calls -- nothing reads or writes this slice yet, so it has zero effect
// on current behavior. Wiring it in is its own follow-up pass: ~15 mutation call sites across
// smart shapes, chain modules, and image layers, plus the undo/redo stack itself, so it needs to
// go call-site by call-site rather than as one sweep. Two decisions already made for this slice:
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
import type { ShapeId, ShapesDict, UndoableAction } from '../types';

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

// Not yet wired into P_Shapes.tsx -- see the Step 3 note at the top of this file. Kept here,
// fully typed, so the eventual migration is a call-site-by-call-site swap rather than a
// from-scratch design pass.
interface ShapesSlice {
    shapesPerLayer: Record<string, ShapesDict>;
    currentShape: ShapeId | null;
    undoStack: UndoableAction[];
    redoStack: UndoableAction[];
    setShapesPerLayer: (value: Record<string, ShapesDict> | ((prev: Record<string, ShapesDict>) => Record<string, ShapesDict>)) => void;
    setCurrentShape: (id: ShapeId | null) => void;
    pushUndo: (action: UndoableAction) => void;
    /** Pops the top undo action and pushes it onto the redo stack -- does NOT call action.undo()
     *  itself, since that's a side effect the caller (which has the actual shape-mutation logic)
     *  must run against its own current state, not something this store can do generically. */
    popUndo: () => UndoableAction | undefined;
    /** Mirror of popUndo for the redo direction. */
    popRedo: () => UndoableAction | undefined;
    clearRedo: () => void;
}

export type EditorStore = ViewSlice & ToolSlice & ShapesSlice;

export const useEditorStore = create<EditorStore>((set, get) => ({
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
    currentShape: null,
    undoStack: [],
    redoStack: [],
    setShapesPerLayer: (value) => set((state) => ({
        shapesPerLayer: typeof value === 'function' ? value(state.shapesPerLayer) : value,
    })),
    setCurrentShape: (currentShape) => set({ currentShape }),
    pushUndo: (action) => set((state) => ({
        undoStack: [...state.undoStack, action],
        redoStack: [],
    })),
    popUndo: () => {
        const stack = get().undoStack;
        const action = stack[stack.length - 1];
        if (!action) return undefined;
        set((state) => ({
            undoStack: state.undoStack.slice(0, -1),
            redoStack: [...state.redoStack, action],
        }));
        return action;
    },
    popRedo: () => {
        const stack = get().redoStack;
        const action = stack[stack.length - 1];
        if (!action) return undefined;
        set((state) => ({
            redoStack: state.redoStack.slice(0, -1),
            undoStack: [...state.undoStack, action],
        }));
        return action;
    },
    clearRedo: () => set({ redoStack: [] }),
}));
