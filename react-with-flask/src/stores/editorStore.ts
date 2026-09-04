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
import type { ShapesDict, UndoableAction, ShapeId, SelectedShapeEntry, ShapeRings, SelectionMode, AnyChannel, ChannelId, DumbShapeKind } from '../types';
import type { LinePenOptions } from '../components/P_Shapes/utils/line-polygon';
import { DEFAULT_PEN_OPTIONS } from '../components/P_Shapes/utils/line-polygon';
import type { ColorFillConfig } from '../components/P_Shapes/Toolbar/useColorFillApply';
import type { SmartShapesData, RandomizersData, ShapeParams } from '../components/P_Shapes/SmartShape/SmartShapeForm';

export type OutlineTool = 'freehand' | 'click-poly';
export type BrushTool = 'draw-brush' | 'click-brush';
export type VectorPathTool = 'draw-vector-path' | 'vector-path';
export type DumbShapeTool = 'drag-dumb-shape' | 'click-dumb-shape';

export type ClipboardShape = { rings: ShapeRings; shapeClass: string; label?: string };

/** One entry in the project-level color palette (see ProjectSlice.paletteColors below). */
export type PaletteColor = { id: string; name?: string; hex: string };

/** Where the rotate/skew handles pivot for the current selection -- previously duplicated as a
 *  component-body-local type in both P_Shapes.tsx and useTransformHandles.ts (not exported,
 *  copy-pasted identically in both places since they needed the same shape but neither owned it).
 *  Canonical definition now lives here since the state itself moved to this store (see
 *  TransformSlice below). */
export type RotCenterMode = 'shape' | 'group' | 'origin' | 'custom' | 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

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
    /** ROADMAP ("add a snap to grid mode, you can choose any spacing level"): store-backed since
     *  it's read by several independent drawing/editing hooks (useSimpleShapeDrawing.ts,
     *  useOutlineVectorPathDrawing.ts, ...) that have no other reason to share props, plus the
     *  header toggle UI that sets it -- same "3+ unrelated consumers" reasoning as
     *  isPaintingDetailMap above. `snapToGridSpacing` is in the same SVG world-unit space shapes
     *  themselves are drawn in (not screen pixels), so it stays meaningful across zoom levels --
     *  "any spacing level" is a free-typed number, not a fixed preset list. */
    snapToGrid: boolean;
    setSnapToGrid: (v: boolean) => void;
    snapToGridSpacing: number;
    setSnapToGridSpacing: (v: number) => void;
    /** ROADMAP ("the snap to grid shall get an arrow like the other tools and there you can
     *  specify the anchor coordinate (origin of the snap-to-grid grid)"): the world-space point
     *  every grid line is measured FROM (`snapPointToGrid` rounds to the nearest multiple of
     *  spacing relative to this, not to world (0,0)) -- lets the grid's own alignment match a
     *  shape that doesn't itself sit on a round-number coordinate. Default (0,0) is byte-for-byte
     *  the old always-origin-aligned behavior. */
    snapToGridOrigin: { x: number; y: number };
    setSnapToGridOrigin: (v: { x: number; y: number }) => void;
    /** BUG FIX/REVERT (brush-corner-cut investigation, ROADMAP): started as a debug toggle to
     *  isolate whether per-segment splitting caused the reported corner cuts -- confirmed live
     *  (with the debug flag ON, i.e. segmentation OFF) that it does, AND that opening alone
     *  (erode-then-dilate, `api.py::open_geom`) already keeps a U's notch open with NO
     *  segmentation at all -- the closing->opening switch is what structurally prevents bridging
     *  (erosion-first can never reach across a gap it wasn't already touching), independent of
     *  segmentation. Segmentation was a SEPARATE, later feature purely for preserving sharp
     *  corners, confirmed to cost more (the cut bug) than it reliably delivers. Inverted and
     *  renamed: segmentation is now OFF by default (the flat-cut/corner-preservation feature is
     *  opt-in, experimental, and known to risk cutting curved strokes) rather than on-by-default
     *  with an opt-out debug flag. Store-backed for the same reason as before -- the toggle UI
     *  (`ShapeToolbar.tsx`'s brush menu) and the consumer (`useLineBrushDrawing.ts`, called from
     *  P_Shapes.tsx) are two unrelated components. */
    enableBrushCornerSegmentation: boolean;
    setEnableBrushCornerSegmentation: (v: boolean) => void;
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
    /** ROADMAP ("continue refactoring P_Shapes... a lot of prop-drilling instead of relying on
     *  Zustand"): used to be `useState` in `P_Shapes.tsx`, prop-drilled to `ShapeToolbar.tsx` AND
     *  `CanvasHeaderTools.tsx` -- two siblings, not a parent-child pair, the textbook case
     *  `src/CLAUDE.md`'s own "Best practice standards" section says belongs here instead. Single
     *  global drag/click-mode toggle for every tool that supports both interaction styles
     *  (replaces the old per-tool right-click submenu toggle) -- true = drag mode, per the
     *  original request's default. */
    globalDragMode: boolean;
    setGlobalDragMode: (v: boolean) => void;
    /** Was `useState` in `P_Shapes.tsx`, read only by `ShapeToolbar.tsx` -- moved alongside
     *  `globalDragMode` since the effect that reacts to `globalDragMode` changes also needs this
     *  (computing the live selection-tool's drag/click variant). */
    selectionTool: 'freehand-selection' | 'rectangle-selection' | 'click-only-selection';
    setSelectionTool: (t: 'freehand-selection' | 'rectangle-selection' | 'click-only-selection') => void;
    /** ROADMAP ("continue refactoring P_Shapes... a lot of prop-drilling instead of relying on
     *  Zustand"): whether the currently active draw/click gesture SUBTRACTS from existing geometry
     *  instead of adding to it -- read by `ShapeToolbar.tsx`/`CanvasHeaderTools.tsx` (siblings) AND
     *  several drawing hooks (`useSimpleShapeDrawing.ts`, `useOutlineVectorPathDrawing.ts`,
     *  `useLineBrushDrawing.ts`, `usePerformPathSplit.ts`) called directly from `P_Shapes.tsx` --
     *  was `useState` there purely to have somewhere to hold it before threading it through as an
     *  arg/prop to all of those. Consumers keep receiving it exactly the same way (as a plain
     *  value passed in); only where it's DECLARED moved. */
    substractMode: boolean;
    setSubstractMode: (v: boolean) => void;
    /** Same "read by 2+ sibling components/hooks" reasoning as `substractMode` above. Whether a
     *  finalized Vector Path splits whatever it crosses instead of adding a plain line shape. */
    splitPathMode: boolean;
    setSplitPathMode: (v: boolean) => void;
    /** Split Path's own precise-cut vs. snap-to-vertices sub-mode -- same reasoning. */
    splitPathSnapToVertices: boolean;
    setSplitPathSnapToVertices: (v: boolean) => void;
    /** Whether newly-drawn shapes auto-merge into whatever they touch -- same reasoning. */
    autoMergeOnDraw: boolean;
    setAutoMergeOnDraw: (v: boolean) => void;
    /** Vertex-eraser tool's hit-radius (SVG units) -- same reasoning. */
    vertexRemovalRadius: number;
    setVertexRemovalRadius: (v: number) => void;
    /** ROADMAP ("P_Shapes migration list"): was `useState` in `P_Shapes.tsx`, read by
     *  `ShapeToolbar.tsx`, `BrushTipPreviewOverlay.tsx`, and `useLineBrushDrawing.ts` -- 3 sibling
     *  consumers, the textbook case for the store per `src/CLAUDE.md`'s "Best practice standards".
     *  Current pen config for the freehand Brush tool. */
    linePenOptions: LinePenOptions;
    setLinePenOptions: (v: LinePenOptions) => void;
    /** Same reasoning as `linePenOptions` -- read by `CanvasHeaderTools.tsx` and `useEraserTool.ts`. */
    eraserMode: 'shapes' | 'vertices';
    setEraserMode: (v: 'shapes' | 'vertices') => void;
    /** Dumb-shape kind/segment-count/rotation, moved together -- all three are read by
     *  `ShapeToolbar.tsx`, and `nSegmentsDump`/`rotationDumb` are also read by
     *  `useSimpleShapeDrawing.ts`. */
    dumbShapeType: DumbShapeKind;
    setDumbShapeType: (v: DumbShapeKind) => void;
    nSegmentsDump: number;
    setnSegmentsDump: (v: number) => void;
    rotationDumb: number;
    setRotationDumb: (v: number) => void;
    /** Color Fill tool's current fill/border config -- only one real external consumer today
     *  (`CanvasHeaderTools.tsx`), borderline vs. the ">~2 sibling" rule, but moved alongside the
     *  rest of this tool-config batch for consistency. */
    colorFillConfig: ColorFillConfig;
    setColorFillConfig: (v: ColorFillConfig | ((prev: ColorFillConfig) => ColorFillConfig)) => void;
    /** ROADMAP ("the brush shall also receive color properties... Answer: i changed my mind: the
     *  color fill tool shall be reused for this purpose: any drawing tool and shape insertion
     *  shall receive the color fill while that toggle is on"): a persistent "apply
     *  `colorFillConfig` to every newly created shape" mode, independent of `shapeType` -- unlike
     *  the Color Fill TOOL (`shapeType === 'color-fill'`, click-to-paint an EXISTING shape), this
     *  toggle survives switching to Brush/Outline/dumb-shape/smart-shape insert etc., so whatever
     *  you draw next still gets colored. The toolbar button is dual-purpose: toggling this ON also
     *  activates the Color Fill tool itself (so click-to-paint keeps working too), per the ask. */
    colorFillStickyMode: boolean;
    setColorFillStickyMode: (v: boolean) => void;
}

interface ShapesSlice {
    shapesPerLayer: Record<string, ShapesDict>;
    undoStack: UndoableAction[];
    redoStack: UndoableAction[];
    setShapesPerLayer: (value: Record<string, ShapesDict> | ((prev: Record<string, ShapesDict>) => Record<string, ShapesDict>)) => void;
    setUndoStack: (value: UndoableAction[] | ((prev: UndoableAction[]) => UndoableAction[])) => void;
    setRedoStack: (value: UndoableAction[] | ((prev: UndoableAction[]) => UndoableAction[])) => void;
    /** Pops the last undo action, runs its `.undo()`, and moves it to the front of the redo stack
     *  -- was a plain closure in P_Shapes.tsx (`undoLast`) that only ever touched undoStack/
     *  redoStack, so it's a real store action now, same reasoning as pushUndoableAction/
     *  cleanRedoStack above. */
    undoLast: () => void;
    /** Pops the first redo action, runs its `.redo()`, and appends it back onto the undo stack --
     *  store-equivalent of the old `redoLast` closure. */
    redoLast: () => void;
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
    /** Project-level, ordered, named color palette (Phase 1 of the color/optimization
     *  architecture) -- a simple convenience list a shared ColorPicker offers as one-click swatches
     *  ("copy hex in", not a live reference: renaming/recoloring a palette entry later does NOT
     *  retroactively change any shape that already picked its hex). Lives at the project level
     *  (not per-layer/per-shape) since it's meant to be a project-wide swatch set, round-tripped
     *  via buildProjectSnapshot/openProjectFromBackend (Project/useProjectPersistence.ts) as a
     *  top-level `paletteColors` field, defaulting to `[]` for older saved projects that predate it. */
    paletteColors: PaletteColor[];
    setPaletteColors: (value: PaletteColor[] | ((prev: PaletteColor[]) => PaletteColor[])) => void;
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

/** Step 5 of the ongoing P_Shapes.tsx Zustand migration (see the file-header comment above):
 *  `rotCenterMode`/`customRotCenter`/`skewPivot` used to live in local `useState` in P_Shapes.tsx,
 *  each with its own `*Ref` mirror (a `useRef` + a `useEffect` copying state -> ref on every
 *  change) purely so `useTransformHandles.ts`'s long-lived drag-handler effect could read the
 *  LATEST value without itself re-running on every change -- exactly the stale-closure problem
 *  the store's `getState()` escape hatch already exists to solve for every other already-migrated
 *  piece of state. Moving these here deletes 3 refs + 3 mirror effects from P_Shapes.tsx and lets
 *  `useTransformHandles.ts` read `useEditorStore.getState().rotCenterMode` directly instead of
 *  taking a `rotCenterModeRef` as an explicit arg. */
interface TransformSlice {
    rotCenterMode: RotCenterMode;
    customRotCenter: [number, number];
    /** Skew has no equivalent to `rotCenterMode`'s dropdown -- the on-canvas skew handle always
     *  pivots around one shared point for the whole selection: this if the user has dragged the
     *  pivot marker, or a computed default (selection centroid) when null. */
    skewPivot: [number, number] | null;
    setRotCenterMode: (mode: RotCenterMode) => void;
    setCustomRotCenter: (pos: [number, number]) => void;
    setSkewPivot: (pos: [number, number] | null) => void;
}

/** Prefetched app-data interfaces (smart shapes, randomizers, wiggle defaults, lattice elements)
 *  -- ROADMAP ("continue refactoring P_Shapes... a lot of prop-drilling instead of relying on
 *  Zustand"). Was `useState` in `P_Shapes.tsx`, populated once on mount by `usePrefetchAppData.ts`
 *  and read by multiple non-parent-child siblings (`ShapeToolbar.tsx`, `ShapePropsPanel.tsx` ->
 *  `SmartShapeForm.tsx`, a second direct `SmartShapeForm.tsx` call site, `LatticeElementPanel.tsx`)
 *  -- the textbook case `src/CLAUDE.md`'s "Best practice standards" section says belongs here. */
interface AppDataSlice {
    preloadedShapesData: SmartShapesData | undefined;
    setPreloadedShapesData: (v: SmartShapesData | undefined) => void;
    preloadedRandomizersData: RandomizersData | undefined;
    setPreloadedRandomizersData: (v: RandomizersData | undefined) => void;
    preloadedWiggleDefaults: ShapeParams | undefined;
    setPreloadedWiggleDefaults: (v: ShapeParams | undefined) => void;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    preloadedLatticesData: Record<string, any> | undefined;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setPreloadedLatticesData: (v: Record<string, any> | undefined) => void;
}

export type EditorStore = ViewSlice & ToolSlice & ShapesSlice & SelectionSlice & ProjectSlice & ChannelsSlice & TransformSlice & AppDataSlice;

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
    snapToGrid: false,
    setSnapToGrid: (v) => set({ snapToGrid: v }),
    snapToGridSpacing: 100,
    setSnapToGridSpacing: (v) => set({ snapToGridSpacing: v }),
    snapToGridOrigin: { x: 0, y: 0 },
    setSnapToGridOrigin: (v) => set({ snapToGridOrigin: v }),
    enableBrushCornerSegmentation: false,
    setEnableBrushCornerSegmentation: (v) => set({ enableBrushCornerSegmentation: v }),
    // BUG FIX/REVERT ("does this mean caching isn't the problem?" investigation): significant-
    // figure rounding was tried HERE, in this shared store action, to eliminate accumulated
    // floating-point drift from repeated multiplicative zoom changes (wheel/joystick/+- buttons).
    // It fixed that, but broke something else entirely: verified live that drawing a circle (or a
    // second rectangle right after a first one) silently failed to commit as a real shape while
    // this rounding was active, and reverting it here fixed shape drawing immediately. Some other,
    // unrelated code path evidently calls `setZoom` with the current value as a no-op "refresh"
    // and depends on getting back EXACTLY what it passed in -- rounding in the SHARED action broke
    // that assumption for every caller, not just the multiplicative zoom-rate handlers that
    // actually needed it. The rounding now lives only at the specific call sites that repeatedly
    // multiply zoom (ZoomInput.tsx's wheel-rate loop and +/- buttons, usePanZoom.ts's scroll-wheel
    // handler) via zoomBounds.ts's `roundZoomSigFigs` helper, leaving this shared action a plain
    // passthrough again.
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
    globalDragMode: true,
    setGlobalDragMode: (globalDragMode) => set({ globalDragMode }),
    selectionTool: 'rectangle-selection',
    setSelectionTool: (selectionTool) => set({ selectionTool }),
    substractMode: false,
    setSubstractMode: (substractMode) => set({ substractMode }),
    splitPathMode: false,
    setSplitPathMode: (splitPathMode) => set({ splitPathMode }),
    splitPathSnapToVertices: false,
    setSplitPathSnapToVertices: (splitPathSnapToVertices) => set({ splitPathSnapToVertices }),
    autoMergeOnDraw: false,
    setAutoMergeOnDraw: (autoMergeOnDraw) => set({ autoMergeOnDraw }),
    vertexRemovalRadius: 20,
    setVertexRemovalRadius: (vertexRemovalRadius) => set({ vertexRemovalRadius }),
    linePenOptions: { ...DEFAULT_PEN_OPTIONS },
    setLinePenOptions: (linePenOptions) => set({ linePenOptions }),
    eraserMode: 'shapes',
    setEraserMode: (eraserMode) => set({ eraserMode }),
    dumbShapeType: 'circle',
    setDumbShapeType: (dumbShapeType) => set({ dumbShapeType }),
    nSegmentsDump: 64,
    setnSegmentsDump: (nSegmentsDump) => set({ nSegmentsDump }),
    rotationDumb: 0,
    setRotationDumb: (rotationDumb) => set({ rotationDumb }),
    colorFillConfig: { color: '#ff0000' },
    setColorFillConfig: (value) => set((state) => ({
        colorFillConfig: typeof value === 'function' ? value(state.colorFillConfig) : value,
    })),
    colorFillStickyMode: false,
    setColorFillStickyMode: (colorFillStickyMode) => set({ colorFillStickyMode }),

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
    undoLast: () => {
        const { undoStack, redoStack } = get();
        if (undoStack.length === 0) return;
        const action = undoStack[undoStack.length - 1];
        action.undo();
        set({ undoStack: undoStack.slice(0, -1), redoStack: [action, ...redoStack] });
    },
    redoLast: () => {
        const { undoStack, redoStack } = get();
        if (redoStack.length === 0) return;
        const action = redoStack[0];
        action.redo();
        set({ redoStack: redoStack.slice(1), undoStack: [...undoStack, action] });
    },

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
    paletteColors: [],
    setPaletteColors: (value) => set((state) => ({
        paletteColors: typeof value === 'function' ? (value as (prev: PaletteColor[]) => PaletteColor[])(state.paletteColors) : value,
    })),

    rotCenterMode: 'shape',
    customRotCenter: [0, 0],
    skewPivot: null,
    setRotCenterMode: (rotCenterMode) => set({ rotCenterMode }),
    setCustomRotCenter: (customRotCenter) => set({ customRotCenter }),
    setSkewPivot: (skewPivot) => set({ skewPivot }),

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

    preloadedShapesData: undefined,
    setPreloadedShapesData: (preloadedShapesData) => set({ preloadedShapesData }),
    preloadedRandomizersData: undefined,
    setPreloadedRandomizersData: (preloadedRandomizersData) => set({ preloadedRandomizersData }),
    preloadedWiggleDefaults: undefined,
    setPreloadedWiggleDefaults: (preloadedWiggleDefaults) => set({ preloadedWiggleDefaults }),
    preloadedLatticesData: undefined,
    setPreloadedLatticesData: (preloadedLatticesData) => set({ preloadedLatticesData }),
}));
