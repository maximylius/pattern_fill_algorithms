// Zustand store for P_Shapes editor state — see ROADMAP.md item 11 for the migration plan.
//
// Step 2: done. `view` and `tool` slices are fully wired into P_Shapes.tsx/ZoomInput.tsx.
//
// Step 3 (this file's `shapes` slice): `shapesPerLayer`/`undoStack`/`redoStack`, wired into
// P_Shapes.tsx. Deliberately a thin mirror of the useState API it replaced (raw state + a
// functional setter each) rather than baking stack push/pop semantics into the store: undoStack
// pushes/pops at the END, but redoStack pushes/pops at the FRONT (`[action, ...prev]`) -- an
// asymmetry only visible by reading the actual undoLast/redoLast logic. `undoLast`/`redoLast`
// themselves stay in P_Shapes.tsx (they orchestrate a lot of shape/DOM state beyond the stacks),
// but `pushUndoableAction`/`cleanRedoStack` moved into the store as real actions in Step 4 below
// once it turned out their bodies only ever touched undoStack/redoStack anyway.
//
// Step 4 (this file's `selection` slice): `selectedShapeIds`/`hoveredShapeId`/`apiError`/
// `clipboard`/`selectionMode`, plus `pushUndoableAction`/`cleanRedoStack` as real store actions.
// Motivation: every P_Shapes.tsx extraction hook (useShapeBooleanOps, useTransformHandles,
// useRerollSmartShape, ...) had to take these as explicit args purely because they lived in local
// useState -- 10-40-prop hook signatures were prop-drilling this state, not a Zustand problem, it
// just hadn't been migrated yet. Moving them here let every already-extracted hook drop the props
// entirely and read `useEditorStore.getState().X` directly instead. Refs (`drawInstance`,
// `elementToShapeIdRef`, `shapesRef`, ...) deliberately did NOT move here -- a ref's whole point is
// that mutating `.current` doesn't trigger a re-render, which is orthogonal to what this store is
// for; stuffing them in here would invite someone eventually writing a selector against
// `.current` that silently never updates. High-frequency per-frame state (live drag coordinates,
// etc.) also deliberately stayed local/ref-based to avoid every subscriber re-rendering on every
// drag tick.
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
import type { ShapesDict, UndoableAction, ShapeId, SelectedShapeEntry, ShapeRings, SelectionMode, AnyChannel, ChannelId } from '../types';

export type OutlineTool = 'freehand' | 'click-poly';
export type BrushTool = 'draw-brush' | 'click-brush';
export type VectorPathTool = 'draw-vector-path' | 'vector-path';
export type DumbShapeTool = 'drag-dumb-shape' | 'click-dumb-shape';

export type ClipboardShape = { rings: ShapeRings; shapeClass: string; label?: string };

type Point = { x: number; y: number };

interface ViewSlice {
    zoom: number;
    viewBoxCenter: Point;
    isPanning: boolean;
    setZoom: (zoom: number | ((prev: number) => number)) => void;
    setViewBoxCenter: (center: Point | ((prev: Point) => Point)) => void;
    setIsPanning: (panning: boolean) => void;
    /** ROADMAP: Detail Map painted directly on the main canvas (over the real image), not a side
     *  preview -- while true, panning (usePanZoom.ts) and image-layer drag/resize (SvgImageLayers.tsx)
     *  are disabled so a paint stroke can't accidentally move/pan the canvas. Store-backed (not
     *  local state) since it's read by 3 unrelated consumers (the panel, the paint overlay,
     *  usePanZoom/SvgImageLayers), the textbook "reach for Zustand" case. */
    isPaintingDetailMap: boolean;
    setIsPaintingDetailMap: (v: boolean) => void;
    /** Brush settings shared between DetailMapPanel.tsx's controls and DetailMapCanvasOverlay.tsx's
     *  actual paint logic -- same cross-component-state reasoning as isPaintingDetailMap above.
     *  'neutral' (ROADMAP: "a third neutral color to make an area more neutral") repaints back
     *  toward the unpainted midpoint (128) instead of toward either extreme. */
    detailMapBrush: { size: number; shape: 'circle' | 'square'; fade: number; intensity: number; direction: 'detail' | 'smooth' | 'neutral' };
    setDetailMapBrush: (patch: Partial<ViewSlice['detailMapBrush']>) => void;
    /** Which map the paint overlay currently reads/writes -- the overall/default map, or one of
     *  the per-parameter maps (ROADMAP: multi-parameter detail maps). Store-backed for the same
     *  reason as isPaintingDetailMap: read by both DetailMapPanel.tsx (the selector UI) and
     *  DetailMapCanvasOverlay.tsx (the actual paint target). */
    detailMapActiveParam: 'overall' | 'blur' | 'minArea' | 'simplify';
    setDetailMapActiveParam: (v: ViewSlice['detailMapActiveParam']) => void;
}

interface ToolSlice {
    shapeType: string;
    outlineTool: OutlineTool;
    brushTool: BrushTool;
    vectorPathTool: VectorPathTool;
    dumbShapeTool: DumbShapeTool;
    setShapeType: (type: string | ((prev: string) => string)) => void;
    setOutlineTool: (tool: OutlineTool) => void;
    setBrushTool: (tool: BrushTool) => void;
    setVectorPathTool: (tool: VectorPathTool) => void;
    setDumbShapeTool: (tool: DumbShapeTool) => void;
}

interface ShapesSlice {
    shapesPerLayer: Record<string, ShapesDict>;
    undoStack: UndoableAction[];
    redoStack: UndoableAction[];
    setShapesPerLayer: (value: Record<string, ShapesDict> | ((prev: Record<string, ShapesDict>) => Record<string, ShapesDict>)) => void;
    setUndoStack: (value: UndoableAction[] | ((prev: UndoableAction[]) => UndoableAction[])) => void;
    setRedoStack: (value: UndoableAction[] | ((prev: UndoableAction[]) => UndoableAction[])) => void;
}

interface SelectionSlice {
    selectedShapeIds: SelectedShapeEntry[];
    hoveredShapeId: ShapeId | number;
    apiError: string | null;
    clipboard: ClipboardShape[] | null;
    selectionMode: SelectionMode;
    setSelectedShapeIds: (value: SelectedShapeEntry[] | ((prev: SelectedShapeEntry[]) => SelectedShapeEntry[])) => void;
    setHoveredShapeId: (id: ShapeId | number) => void;
    setApiError: (msg: string | null) => void;
    setClipboard: (value: ClipboardShape[] | null) => void;
    setSelectionMode: (mode: SelectionMode) => void;
    /** Pushes an undo entry and clears the redo stack -- was a plain closure in P_Shapes.tsx that
     *  only ever touched undoStack/redoStack, so it's a real store action now, not a passed prop. */
    pushUndoableAction: (action: UndoableAction) => void;
    /** Discards every pending redo action's `discard` cleanup (if any) then clears the redo stack
     *  -- same "was already store-only" reasoning as pushUndoableAction above. */
    cleanRedoStack: () => void;
}

/** Which project (if any) the canvas currently reflects, plus a registration slot for the File
 *  menu's actual Save/Open/New logic (ROADMAP_DATABASE.md's File-menu ask). The top nav
 *  (App.tsx) renders the File menu, but the real save/load logic needs the actual shape/layer
 *  data, which only P_Shapes.tsx has -- rather than prop-drill through the 3 simultaneously-
 *  mounted pages (App.tsx shows/hides them via CSS, doesn't unmount), P_Shapes.tsx registers its
 *  handlers here on mount and the File menu just calls whatever's currently registered. null
 *  handlers (e.g. while on the Repetition/Stencil page, or before P_Shapes has mounted) means
 *  the File menu's actions are disabled. */
interface ProjectSlice {
    currentProjectId: string | null;
    currentProjectName: string;
    setCurrentProject: (id: string | null, name: string) => void;
    fileMenuHandlers: {
        onNew: (name: string, props?: Record<string, unknown>) => void;
        onOpen: (projectId: string) => void;
        onSave: () => void;
        onSaveAs: (name: string) => void;
    } | null;
    setFileMenuHandlers: (h: ProjectSlice['fileMenuHandlers']) => void;
}

/** Project-level channel registry (ROADMAP.md item 41) -- channels are shareable across shapes
 *  (decided explicitly, not per-shape-private), so they live at the project/store level, not
 *  nested inside any one shape. `shape.channel_ids` (on ShapeRecord, still TODO) tracks which
 *  channels a given shape created/"owns" for its own picker's "mine first" ordering, but any
 *  shape's param bindings can reference any channel in this registry. State-only for now (this
 *  is the "channel CRUD UI standalone, unwired" step from the phased plan) -- no UI reads/writes
 *  this yet. */
interface ChannelsSlice {
    channels: Record<ChannelId, AnyChannel>;
    addChannel: (channel: AnyChannel) => void;
    updateChannel: (id: ChannelId, patch: Partial<AnyChannel>) => void;
    removeChannel: (id: ChannelId) => void;
    /** Bulk replace -- used by project load (P_Shapes.tsx's openProjectFromBackend) and reset
     *  (resetCanvasForNewOrOpenProject clears to {}) rather than one addChannel() call per entry. */
    setChannels: (channels: Record<ChannelId, AnyChannel>) => void;
    /** ROADMAP #41 dependency visualization -- which channel (if any) is currently hovered in
     *  ChannelsPanel, so P_Shapes.tsx's canvas-highlight effect knows which shapes to hatch.
     *  Deliberately store-level (not local ChannelsPanel state) since the canvas that needs to
     *  react to it lives in a completely different component tree. */
    hoveredChannelId: ChannelId | null;
    setHoveredChannelId: (id: ChannelId | null) => void;
}

export type EditorStore = ViewSlice & ToolSlice & ShapesSlice & SelectionSlice & ProjectSlice & ChannelsSlice;

export const useEditorStore = create<EditorStore>((set, get) => ({
    zoom: 4,
    viewBoxCenter: { x: 0, y: 0 },
    isPanning: false,
    isPaintingDetailMap: false,
    setIsPaintingDetailMap: (v) => set({ isPaintingDetailMap: v }),
    detailMapBrush: { size: 60, shape: 'circle', fade: 0.6, intensity: 0.5, direction: 'smooth' },
    setDetailMapBrush: (patch) => set((state) => ({ detailMapBrush: { ...state.detailMapBrush, ...patch } })),
    detailMapActiveParam: 'overall',
    setDetailMapActiveParam: (v) => set({ detailMapActiveParam: v }),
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
    dumbShapeTool: 'drag-dumb-shape',
    setShapeType: (shapeType) => set((state) => ({
        shapeType: typeof shapeType === 'function' ? shapeType(state.shapeType) : shapeType,
    })),
    setOutlineTool: (outlineTool) => set({ outlineTool }),
    setBrushTool: (brushTool) => set({ brushTool }),
    setVectorPathTool: (vectorPathTool) => set({ vectorPathTool }),
    setDumbShapeTool: (dumbShapeTool) => set({ dumbShapeTool }),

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

    selectedShapeIds: [],
    hoveredShapeId: -1,
    apiError: null,
    clipboard: null,
    selectionMode: 'touched',
    setSelectedShapeIds: (value) => set((state) => ({
        selectedShapeIds: typeof value === 'function' ? value(state.selectedShapeIds) : value,
    })),
    setHoveredShapeId: (hoveredShapeId) => set({ hoveredShapeId }),
    setApiError: (apiError) => set({ apiError }),
    setClipboard: (clipboard) => set({ clipboard }),
    setSelectionMode: (selectionMode) => set({ selectionMode }),
    pushUndoableAction: (action) => set((state) => ({
        undoStack: [...state.undoStack, action],
        redoStack: [],
    })),
    cleanRedoStack: () => {
        for (const action of get().redoStack) action.discard?.();
        set({ redoStack: [] });
    },

    currentProjectId: null,
    currentProjectName: 'Untitled',
    setCurrentProject: (currentProjectId, currentProjectName) => set({ currentProjectId, currentProjectName }),
    fileMenuHandlers: null,
    setFileMenuHandlers: (fileMenuHandlers) => set({ fileMenuHandlers }),

    channels: {},
    addChannel: (channel) => set((state) => ({
        channels: { ...state.channels, [channel.id]: channel },
    })),
    updateChannel: (id, patch) => set((state) => {
        const existing = state.channels[id];
        if (!existing) return state;
        return { channels: { ...state.channels, [id]: { ...existing, ...patch } as AnyChannel } };
    }),
    removeChannel: (id) => set((state) => {
        const next = { ...state.channels };
        delete next[id];
        return { channels: next };
    }),
    setChannels: (channels) => set({ channels }),
    hoveredChannelId: null,
    setHoveredChannelId: (hoveredChannelId) => set({ hoveredChannelId }),
}));
