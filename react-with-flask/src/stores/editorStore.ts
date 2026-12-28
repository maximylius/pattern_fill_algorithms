// Zustand store for P_Shapes editor state (migration plan: ROADMAP.md item 11).
//
// Invariants:
//  - undoStack pushes/pops at the END, redoStack at the FRONT (`[action, ...prev]`).
//  - Refs (`drawInstance`, `elementToShapeIdRef`, `shapesRef`, ...) stay out: mutating `.current`
//    doesn't re-render, so a selector on it would silently never update.
//  - High-frequency per-frame state (live drag coordinates) stays local/ref-based so subscribers
//    don't re-render on every tick. Hooks read via `useEditorStore.getState()`.
//  - No snapshot undo middleware: `UndoableAction` (types.ts) already carries undo/redo closures.
//  - No immer middleware: `ShapeRecord` holds a live SVG.js/DOM instance, and immer's `Draft<T>`
//    cannot resolve that type. Update `shapesPerLayer` with shallow spreads (`{ ...prev, [layerId]: ... }`).
import { create } from 'zustand';
import type { ShapesDict, UndoableAction, ShapeId, SelectedShapeEntry, ShapeRings, SelectionMode, AnyChannel, ChannelId, ShapeOriginData, ShapeStyleOverride, ShapeGrouping } from '../types';
import type { LinePenOptions } from '../components/P_Shapes/utils/line-polygon';
import { DEFAULT_PEN_OPTIONS } from '../components/P_Shapes/utils/line-polygon';
import type { ColorFillConfig } from '../components/P_Shapes/Toolbar/useColorFillApply';
import type { SmartShapesData, RandomizersData, ShapeParams } from '../components/P_Shapes/SmartShape/SmartShapeForm';
import { getFloatingPanelBounds, persistFloatingPanelBounds, getFloatingPanelMinimized, persistFloatingPanelAutoHeight, type FloatingPanelBounds } from '../components/P_Shapes/FloatingPanels/floatingPanelStorage';
import { nearestBubbleDock, clampBubbleAlong, BUBBLE_SIZE, BUBBLE_STACK_GAP, type BubbleEdge } from '../components/P_Shapes/FloatingPanels/bubbleDock';
import { getChromeVerticalBounds } from '../components/P_Shapes/FloatingPanels/glassZoom';
import { DEFAULT_PROJECT_NAME } from '../components/P_Shapes/Project/projectNaming';

export type OutlineTool = 'freehand' | 'click-poly';
export type BrushTool = 'draw-brush' | 'click-brush';
export type VectorPathTool = 'draw-vector-path' | 'vector-path';
export type DumbShapeTool = 'drag-dumb-shape' | 'click-dumb-shape';

export type ClipboardShape = {
    rings: ShapeRings; shapeClass: string; label?: string;
    /** The recipe (smart shape args / module chain), so a pasted copy stays linked; see `VectorShape/clipboardShape.ts`. */
    origin?: ShapeOriginData; styleOverride?: ShapeStyleOverride; isBackground?: boolean; grouping?: ShapeGrouping;
};

/** One entry in the project-level color palette (see ProjectSlice.paletteColors below). */
export type PaletteColor = { id: string; name?: string; hex: string };

/** Where the rotate/skew handles pivot for the current selection (see TransformSlice). */
export type RotCenterMode = 'shape' | 'group' | 'origin' | 'custom' | 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

type Point = { x: number; y: number };

interface ViewSlice {
    zoom: number;
    viewBoxCenter: Point;
    isPanning: boolean;
    /** True while Space is held but the mouse isn't down yet (drives the "grab" cursor).
     *  Low-frequency, unlike `zoom`/`viewBoxCenter`, so a plain subscription is fine. */
    isSpacePanArmed: boolean;
    setZoom: (zoom: number | ((prev: number) => number)) => void;
    setViewBoxCenter: (center: Point | ((prev: Point) => Point)) => void;
    setIsPanning: (panning: boolean) => void;
    setIsSpacePanArmed: (armed: boolean) => void;
    /** "Size follows camera" ghost rescale between backend fetches. Store-backed so SmartShapeForm
     *  can write every zoom tick without re-rendering P_Shapes.tsx; GhostPreviewOverlaySync reads
     *  it via an isolated selector. */
    ghostExtraScale: number;
    /** The pointer is over the Background Lattice panel's Center element section: the lattice's centre cell shows highlighted. */
    /** An area (in the generating shape's own units, before the preview's extra scale) shown as a square at the canvas centre while its input row is hovered. */
    areaHint: number | null;
    setAreaHint: (a: number | null) => void;
    latticeCenterHover: boolean;
    setLatticeCenterHover: (v: boolean) => void;
    setGhostExtraScale: (v: number) => void;
    /** Live Scale value shown on every zoom tick by LiveScaleField (SmartShapeForm.tsx), so only that
     *  input re-renders instead of the form via `args`. `null` = not camera-tracking; show `args`. */
    liveSizeMultiplier: number | null;
    setLiveSizeMultiplier: (v: number | null) => void;
    /** While true, panning (usePanZoom.ts) and image-layer drag/resize (SvgImageLayers.tsx) are
     *  disabled so a Detail Map paint stroke can't move the canvas. */
    isPaintingDetailMap: boolean;
    setIsPaintingDetailMap: (v: boolean) => void;
    /** Brush settings shared by DetailMapPanel.tsx and DetailMapCanvasOverlay.tsx. 'neutral'
     *  repaints toward the unpainted midpoint (128) instead of either extreme. */
    detailMapBrush: { size: number; shape: 'circle' | 'square'; fade: number; intensity: number; direction: 'detail' | 'smooth' | 'neutral' };
    setDetailMapBrush: (patch: Partial<ViewSlice['detailMapBrush']>) => void;
    /** Which map the paint overlay reads/writes: the default map or a per-parameter map. */
    detailMapActiveParam: 'overall' | 'blur' | 'minArea' | 'simplify';
    setDetailMapActiveParam: (v: ViewSlice['detailMapActiveParam']) => void;
    /** `snapToGridSpacing` is in SVG world units (not screen pixels), so it holds across zoom. */
    snapToGrid: boolean;
    setSnapToGrid: (v: boolean) => void;
    snapToGridSpacing: number;
    setSnapToGridSpacing: (v: number) => void;
    /** World-space point grid lines are measured from (`snapPointToGrid` rounds relative to this,
     *  not world (0,0)). */
    snapToGridOrigin: { x: number; y: number };
    setSnapToGridOrigin: (v: { x: number; y: number }) => void;
    /** Brush per-segment splitting preserves sharp corners but is known to cut curved strokes, so it
     *  is OFF by default (opt-in, experimental). Bridging is prevented by opening, not this flag
     *  (`api.py::open_geom`). */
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
    /** Height Brush tool config (read by `useHeightBrushDrawing.ts`). Only `penScaleX` (tip size /
     *  footprint radius), `penScaleYPercent`, `tipAngle` and `jitterFilterMs` are used; the rest
     *  of `LinePenOptions` stays at `DEFAULT_PEN_OPTIONS`, unused. */
    heightBrushLinePenOptions: LinePenOptions;
    setHeightBrushLinePenOptions: (v: LinePenOptions) => void;
    heightBrushPeak: number;
    heightBrushProfile: 'flat' | 'hemisphere' | 'custom' | 'curve';
    heightBrushExpr: string;
    /** `[t, heightFraction]` control points for the 'curve' profile (`CurveEditor.tsx`/`_eval_curve`). */
    heightBrushCurvePoints: [number, number][];
    setHeightBrushPeak: (v: number) => void;
    setHeightBrushProfile: (v: 'flat' | 'hemisphere' | 'custom' | 'curve') => void;
    setHeightBrushExpr: (v: string) => void;
    setHeightBrushCurvePoints: (v: [number, number][]) => void;
    /** Global drag/click-mode toggle for every tool supporting both styles; true = drag mode. */
    globalDragMode: boolean;
    setGlobalDragMode: (v: boolean) => void;
    /** Lives with `globalDragMode`: the effect reacting to it also needs this. */
    selectionTool: 'freehand-selection' | 'rectangle-selection' | 'click-only-selection';
    setSelectionTool: (t: 'freehand-selection' | 'rectangle-selection' | 'click-only-selection') => void;
    /** Only for the plain "Select (Click)" tool (`shapeType === 'click-only-selection'`); read by
     *  `useShapeHoverAndClick.ts`. */
    clickSelectMode: 'top' | 'all';
    setClickSelectMode: (m: 'top' | 'all') => void;
    /** Whether the active draw/click gesture SUBTRACTS from existing geometry instead of adding. */
    substractMode: boolean;
    setSubstractMode: (v: boolean) => void;
    /** Whether newly-drawn shapes auto-merge into whatever they touch. With the Vector Path tool
     *  active it also gates endpoint-bridging/auto-close (see `useJoinPathTool.ts`'s `active`). */
    autoMergeOnDraw: boolean;
    setAutoMergeOnDraw: (v: boolean) => void;
    /** Vertex-eraser tool's hit-radius (SVG units). */
    vertexRemovalRadius: number;
    /** Eraser footprint: a circle (default) or an axis-aligned square of the same half-size. */
    eraserShape: 'circle' | 'square';
    setEraserShape: (shape: 'circle' | 'square') => void;
    setVertexRemovalRadius: (v: number) => void;
    /** Pen config for the freehand Brush tool. */
    linePenOptions: LinePenOptions;
    setLinePenOptions: (v: LinePenOptions) => void;
    /** Outline and Vector Path each get their own slot (not Brush's `linePenOptions`) so
     *  reconfiguring one doesn't change the others. */
    outlineLinePenOptions: LinePenOptions;
    setOutlineLinePenOptions: (v: LinePenOptions) => void;
    vectorPathLinePenOptions: LinePenOptions;
    setVectorPathLinePenOptions: (v: LinePenOptions) => void;
    /** 'shapes' = delete the whole grouped shape (incl. group-member siblings); 'polygons' = just
     *  the hit shape record; 'vertices' = only touched vertices; 'edges' = a touched EDGE (see
     *  `ShapeToolbar.tsx`'s `EraserMode`). */
    eraserMode: 'shapes' | 'polygons' | 'vertices' | 'edges';
    setEraserMode: (v: 'shapes' | 'polygons' | 'vertices' | 'edges') => void;
    /** How a picked generator/preset gets onto the canvas (Insert Shape panel's "Insert method"). */
    shapeInsertMode: ShapeInsertMode;
    setShapeInsertMode: (mode: ShapeInsertMode) => void;
    /** Draw method: keep the shape's aspect ratio while dragging its box (otherwise x and y scale independently). */
    shapeDrawLockProportions: boolean;
    setShapeDrawLockProportions: (lock: boolean) => void;
    /** Draw method: the shape mirrors with the drag direction (dragging up or left flips it), like the simple shapes. */
    shapeDrawMirror: boolean;
    setShapeDrawMirror: (mirror: boolean) => void;
    /** Color Fill tool's current fill/border config. */
    colorFillConfig: ColorFillConfig;
    setColorFillConfig: (v: ColorFillConfig | ((prev: ColorFillConfig) => ColorFillConfig)) => void;
    /** Persistent "apply `colorFillConfig` to every newly created shape" mode, independent of
     *  `shapeType` (unlike the click-to-paint Color Fill TOOL). Toggling it ON also activates that tool. */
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
    /** Pops the last undo action, runs its `.undo()`, and moves it to the front of the redo stack. */
    undoLast: () => void;
    /** Pops the first redo action, runs its `.redo()`, and appends it back onto the undo stack. */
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
    /** Pushes an undo entry and clears the redo stack. */
    pushUndoableAction: (action: UndoableAction) => void;
    /** Runs every pending redo action's `discard` cleanup (if any), then clears the redo stack. */
    cleanRedoStack: () => void;
}

/** Which project (if any) the canvas reflects, plus a slot where P_Shapes.tsx (the only holder of
 *  shape/layer data) registers its Save/Open/New handlers on mount for App.tsx's File menu. null
 *  handlers (before mount) disable the menu actions. */
interface ProjectSlice {
    currentProjectId: string | null;
    currentProjectName: string;
    setCurrentProject: (id: string | null, name: string) => void;
    fileMenuHandlers: {
        onNew: (name: string, props?: Record<string, unknown>) => void;
        /** `askVersion: false` (a URL that names the project, not the user picking it) opens the saved version without asking about a newer autosave. */
        onOpen: (projectId: string, options?: { askVersion?: boolean }) => void;
        onSave: () => void;
        onSaveAs: (name: string) => void;
    } | null;
    setFileMenuHandlers: (h: ProjectSlice['fileMenuHandlers']) => void;
    /** Opening a project that has an autosave newer than its manual save asks which version to open (OpenVersionDialog). `resolve` gets
     *  the choice, or null for Cancel (the project isn't opened at all, so the decision can wait). */
    /** Pattern Draw mode (header toggle): while `active` with a `cell`, new shapes are folded into the cell (patternDrawWrap.ts). */
    patternDraw: { active: boolean; cell: import('../components/P_Shapes/PatternDraw/patternCell').PatternCell | null };
    setPatternDraw: (p: Partial<ProjectSlice['patternDraw']>) => void;
    /** Named brush tips the user saved for THIS project (the shapes brush's settings); stored with the project, cleared by New/Open. */
    customBrushTips: { id: string; name: string; options: LinePenOptions }[];
    setCustomBrushTips: (tips: ProjectSlice['customBrushTips']) => void;
    versionPrompt: { projectName: string; manualAt: string; autosaveAt: string; resolve: (choice: 'manual' | 'autosave' | null) => void } | null;
    setVersionPrompt: (p: ProjectSlice['versionPrompt']) => void;
    /** Project-wide swatch list for ColorPicker. Copies hex in, not a live reference: editing an
     *  entry does not change shapes that already picked it. Persisted as top-level `paletteColors`
     *  via buildProjectSnapshot/openProjectFromBackend; older projects default to `[]`. */
    paletteColors: PaletteColor[];
    setPaletteColors: (value: PaletteColor[] | ((prev: PaletteColor[]) => PaletteColor[])) => void;
}

/** Project-level channel registry: channels are shared across shapes, so any shape's param
 *  bindings can reference any channel here. */
interface ChannelsSlice {
    channels: Record<ChannelId, AnyChannel>;
    addChannel: (channel: AnyChannel) => void;
    updateChannel: (id: ChannelId, patch: Partial<AnyChannel>) => void;
    removeChannel: (id: ChannelId) => void;
    /** Bulk replace, for project load (openProjectFromBackend) and reset (resetCanvasForNewOrOpenProject). */
    setChannels: (channels: Record<ChannelId, AnyChannel>) => void;
    /** Channel hovered in ChannelsPanel; drives P_Shapes.tsx's canvas hatch-highlight effect. */
    hoveredChannelId: ChannelId | null;
    setHoveredChannelId: (id: ChannelId | null) => void;
}

/** Rotate/skew pivot state. `useTransformHandles.ts`'s long-lived drag effect reads it via
 *  `getState()` to avoid stale closures. */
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

/** Prefetched app data (smart shapes, randomizers, wiggle defaults, lattice elements), populated
 *  once on mount by `usePrefetchAppData.ts`. */
interface AppDataSlice {
    /** An image that arrived by paste or from the File menu and waits for the answer to "which image layer gets it" (ImageIntakeDialog). */
    /** Set when the smart-shape form generalizes the shape to another preset / generator: the toolbar's shape key group follows it (like a pick from Browse). */
    smartShapeGeneralizedTo: { presetId?: string; generatorName: string; seq: number } | null;
    setSmartShapeGeneralizedTo: (to: { presetId?: string; generatorName: string } | null) => void;
    /** A saved pattern picked in Browse Shapes (library item id): the Create Pattern panel loads it as soon as it is open. */
    pendingPatternLoad: string | null;
    setPendingPatternLoad: (id: string | null) => void;
    pendingImage: { blob: Blob; name?: string } | null;
    setPendingImage: (pending: { blob: Blob; name?: string } | null) => void;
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

/** One open floating window; several instances of the same `kind` may coexist. Position/size is
 *  restored and re-persisted per-KIND (`floatingPanelStorage.ts`; the last moved/resized instance
 *  wins). Content is the caller's concern: `kind` is an arbitrary string. */
export interface PanelInstance {
    id: string;
    kind: string;
    title: string;
    x: number;
    y: number;
    width: number;
    height: number;
    minimized: boolean;
    maximized: boolean;
    zIndex: number;
    /** Bounds saved immediately before maximizing, restored exactly on un-maximize. */
    preMaximizeBounds?: FloatingPanelBounds;
    /** Set while the panel is minimized only because another panel was opened (the selection tool's panel): not remembered as the
     *  tool's own minimized state, and cleared by any real minimize/restore. */
    autoMinimized?: boolean;
    /** `autoWidth` before maximizing (maximized panels use the fixed modal width). */
    preMaximizeAutoWidth?: boolean;
    /** Bumped by `fitPanelToContent` so `FloatingPanel` clears imperatively-written pixel sizes. */
    fitNonce?: number;
    /** How `FloatingPanel` renders this panel while `minimized`: `'strip'` (default) is a title-bar
     *  strip, `'bubble'` a round bubble pinned to the right edge. Set once at `openPanel` via `opts`. */
    minimizedVariant?: 'strip' | 'bubble';
    /** Width before a drag-to-edge shrink that ended still narrower (not a collapse-to-bubble).
     *  `undefined` = not shrunk, no expand button. Cleared on restore or when width regrows past it. */
    preShrinkWidth?: number;
    /** When true (default), height fits content instead of `height`; false once the user drags a
     *  vertical handle ('s'/'se'), persisted per-KIND. */
    autoHeight?: boolean;
    /** Width twin of `autoHeight` (`width: 'auto'`, capped to the viewport), but defaults to false so
     *  a user-set width sticks; reset to false when a horizontal handle ('e'/'w'/'se'/'sw') is dragged. */
    autoWidth?: boolean;
    /** Bumped by `openOrFocusPanel` when it reuses an open instance; `FloatingPanel.tsx` plays a
     *  pulse on change. */
    pulseNonce?: number;
    /** An `autoHeight` panel's real height differs from the assumed one, so a bottom-anchored
     *  `defaultBounds.y` floats too high. When set (fresh opens only; a restored position wins),
     *  `FloatingPanel.tsx` measures once after mount and re-anchors `y` so the bottom edge sits this
     *  many px above the viewport bottom, then persists it. */
    anchorBottomMargin?: number;
    /** `opts.defaultBounds` size captured at `openPanel` (unlike `width`/`height`, which track
     *  user resizes); used to reopen a dragged-away bubble at default dimension. */
    defaultWidth: number;
    defaultHeight: number;
    /** Where this panel's bubble is docked while minimized: the screen edge and the coordinate along
     *  it (y for left/right, x for top/bottom). Set whenever the panel minimizes, so the bubble
     *  appears where the panel was; not persisted across reloads. */
    bubbleEdge?: BubbleEdge;
    bubbleAlong?: number;
    /** Increases with every placement, so the most recently placed bubble wins its spot. */
    bubbleStamp?: number;
}

interface WindowManagerSlice {
    panels: Record<string, PanelInstance>;
    /** Opens a new instance of `kind`, returning its id. First open uses `opts.defaultBounds`; later
     *  opens restore the remembered bounds, cascaded per already-open instance of that kind.
     *  `neverRestoreMinimized`: skip restoring the kind's last `minimized` state, for panels whose
     *  existence is tool-select-driven. */
    openPanel: (kind: string, opts?: { title?: string; defaultBounds?: FloatingPanelBounds; minimizedVariant?: 'strip' | 'bubble'; anchorBottomMargin?: number; neverRestoreMinimized?: boolean; pinDefaultX?: boolean }) => string;
    /** Like `openPanel`, but reuses an existing instance of `kind` (un-minimizes, brings to front).
     *  `reused: true` tells the caller to play the "already open" pulse (`FloatingPanel.tsx`'s `pulseKey`). */
    openOrFocusPanel: (kind: string, opts?: { title?: string; defaultBounds?: FloatingPanelBounds; minimizedVariant?: 'strip' | 'bubble'; anchorBottomMargin?: number; neverRestoreMinimized?: boolean; pinDefaultX?: boolean }) => { id: string; reused: boolean };
    closePanel: (id: string) => void;
    toggleMinimizePanel: (id: string) => void;
    /** Minimizes into the 'bubble' variant regardless of the panel's own `minimizedVariant` (used by
     *  drag-to-edge collapse). No-op if already minimized. */
    minimizePanelAsBubble: (id: string, edge?: BubbleEdge, center?: { x: number; y: number }) => void;
    /** Folds a panel into a bubble for now only: not remembered (`autoMinimized`, nothing persisted), so it opens as it did the next time it is shown. */
    foldPanelAsBubbleForNow: (id: string) => void;
    /** Docks a minimized bubble at `edge`/`along`, nudged along the edge to avoid other bubbles. */
    dockBubble: (id: string, edge: BubbleEdge, along: number) => void;
    /** The bubble (or panel about to become one) currently being dragged, so the others make way live. */
    bubbleDrag: { id: string; along: number } | null;
    /** Slot inside the Insert Shape panel (`ShapeToolbar.tsx`) that `P_Shapes.tsx` portals the smart-shape form into. */
    smartFormHost: HTMLElement | null;
    setSmartFormHost: (el: HTMLElement | null) => void;
    setBubbleDrag: (drag: { id: string; along: number } | null) => void;
    /** Gives a minimized bubble that has no dock yet (restored minimized at load) one. */
    ensureBubbleDock: (id: string) => void;
    /** Non-toggle setter: the shared 'tool-config' panel is forced to the newly-active tool's
     *  remembered state (`ShapeToolbar.tsx`, `getToolConfigMinimized`). No-op if unchanged. */
    setPanelMinimized: (id: string, minimized: boolean) => void;
    setPanelTitle: (id: string, title: string) => void;
    /** Maximize snapshots bounds into `preMaximizeBounds` (restored exactly on un-maximize). */
    toggleMaximizePanel: (id: string) => void;
    /** `persist` defaults to true; the drag loop passes `false` per frame and `true` on mouseup,
     *  since persisting is a synchronous localStorage read-parse-write. */
    movePanel: (id: string, x: number, y: number, persist?: boolean) => void;
    /** `manualHeight: true` (dragging the 's'/'se' handle) flips `autoHeight` off for this panel
     *  KIND from now on -- dragging only the 'e' handle (width-only) leaves it untouched. */
    resizePanel: (id: string, width: number, height: number, manualHeight?: boolean) => void;
    /** Records/clears `preShrinkWidth` (`undefined` clears). */
    setPanelPreShrinkWidth: (id: string, width: number | undefined) => void;
    /** Restores `panel.width` to `panel.preShrinkWidth` (no-op if unset) and clears the flag. */
    restoreNaturalWidth: (id: string) => void;
    /** Sets `autoWidth` directly (the resize-drag handler clears it on a horizontal drag). */
    setPanelAutoWidth: (id: string, autoWidth: boolean) => void;
    /** Sets BOTH `autoHeight`/`autoWidth` true (title-bar double-click) and clears `preShrinkWidth`. */
    fitPanelToContent: (id: string) => void;
    /** Bumps zIndex above every other open panel. No-op if already on top. */
    bringPanelToFront: (id: string) => void;
    /** Re-clamps bounds to the CURRENT viewport (same math as `getFloatingPanelBounds`); called on
     *  reuse in `openOrFocusPanel` and on window resize. A minimized bubble only re-clamps Y (X is
     *  pinned right via CSS). */
    ensurePanelInView: (id: string) => void;
}

export type ShapeInsertMode = 'manual' | 'draw' | 'stamp';

export type EditorStore = ViewSlice & ToolSlice & ShapesSlice & SelectionSlice & ProjectSlice & ChannelsSlice & TransformSlice & AppDataSlice & WindowManagerSlice;

// Exported so `useFitToShapes.ts`'s "reset to start position" reads the same value.
export const DEFAULT_ZOOM = 1;

// Minimizing a maximized panel must un-maximize it, or the modal backdrop stays up.
function unmaximized<T extends { maximized?: boolean; autoWidth?: boolean; preMaximizeAutoWidth?: boolean; x: number; y: number; width: number; height: number; autoHeight?: boolean; preMaximizeBounds?: { x: number; y: number; width: number; height: number; autoHeight?: boolean } }>(p: T): T {
    if (!p.maximized) return p;
    const r = p.preMaximizeBounds ?? p;
    return { ...p, maximized: false, x: r.x, y: r.y, width: r.width, height: r.height, autoHeight: r.autoHeight, autoWidth: p.preMaximizeAutoWidth ?? p.autoWidth, preMaximizeAutoWidth: undefined, preMaximizeBounds: undefined };
}

let bubbleStampCounter = 0;

/** Home position for `p`'s bubble: the right edge at the height of the panel's centre (or `center`). */
function bubbleDockFor(p: PanelInstance, _forceEdge?: BubbleEdge, center?: { x: number; y: number }) {
    const along = nearestBubbleDock(center?.x ?? p.x + p.width / 2, center?.y ?? p.y + p.height / 2).along;
    return { bubbleEdge: 'right' as BubbleEdge, bubbleAlong: along, bubbleStamp: ++bubbleStampCounter };
}

/** Minimizing without a drag position: the existing bubbles pack as far up as they go (keeping their
 *  order) and the new bubble goes right below the train, so it knows where it is flying to. */
function bubbleTrainAppend(panels: Record<string, PanelInstance>, id: string) {
    const step = BUBBLE_SIZE + BUBBLE_STACK_GAP;
    const first = clampBubbleAlong('right', -1e9);
    const existing = Object.values(panels)
        .filter(o => o.id !== id && o.minimized && o.minimizedVariant === 'bubble' && o.bubbleAlong !== undefined)
        .sort((a, b) => (a.bubbleAlong as number) - (b.bubbleAlong as number));
    const next = { ...panels };
    existing.forEach((o, i) => { next[o.id] = { ...o, bubbleAlong: first + i * step }; });
    return {
        panels: next,
        dock: { bubbleEdge: 'right' as BubbleEdge, bubbleAlong: clampBubbleAlong('right', first + existing.length * step), bubbleStamp: ++bubbleStampCounter },
    };
}

export const useEditorStore = create<EditorStore>((set, get) => ({
    zoom: DEFAULT_ZOOM,
    viewBoxCenter: { x: 0, y: 0 },
    isPanning: false,
    isSpacePanArmed: false,
    ghostExtraScale: 1,
    areaHint: null,
    setAreaHint: (a) => set({ areaHint: a }),
    latticeCenterHover: false,
    setLatticeCenterHover: (v) => set({ latticeCenterHover: v }),
    setGhostExtraScale: (v) => set({ ghostExtraScale: v }),
    liveSizeMultiplier: null,
    setLiveSizeMultiplier: (v) => set({ liveSizeMultiplier: v }),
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
    // Keep a plain passthrough: rounding here broke shape drawing, since some callers call `setZoom`
    // with the current value and need it back EXACTLY. Rounding (`roundZoomSigFigs`) lives at the
    // multiplicative call sites (ZoomInput.tsx, usePanZoom.ts).
    setZoom: (zoom) => set((state) => ({
        zoom: typeof zoom === 'function' ? zoom(state.zoom) : zoom,
    })),
    setViewBoxCenter: (center) => set((state) => ({
        viewBoxCenter: typeof center === 'function' ? center(state.viewBoxCenter) : center,
    })),
    setIsPanning: (isPanning) => set({ isPanning }),
    setIsSpacePanArmed: (isSpacePanArmed) => set({ isSpacePanArmed }),

    // Must match `ShapeToolbar.tsx`'s resolution from `globalDragMode`/`selectionTool` defaults below.
    shapeType: 'rectangle-selection',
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
    // Defaults match `makeStrokeLayerDraft` (HeightMapLabPanel.tsx).
    heightBrushLinePenOptions: { ...DEFAULT_PEN_OPTIONS, penScaleX: 150, penScaleYPercent: 100, tipAngle: 0, jitterFilterMs: 40 },
    setHeightBrushLinePenOptions: (heightBrushLinePenOptions) => set({ heightBrushLinePenOptions }),
    heightBrushPeak: 300,
    heightBrushProfile: 'hemisphere',
    heightBrushExpr: '1 - t',
    heightBrushCurvePoints: [[0, 1], [1, 0]],
    setHeightBrushPeak: (heightBrushPeak) => set({ heightBrushPeak }),
    setHeightBrushProfile: (heightBrushProfile) => set({ heightBrushProfile }),
    setHeightBrushExpr: (heightBrushExpr) => set({ heightBrushExpr }),
    setHeightBrushCurvePoints: (heightBrushCurvePoints) => set({ heightBrushCurvePoints }),
    globalDragMode: true,
    setGlobalDragMode: (globalDragMode) => set({ globalDragMode }),
    selectionTool: 'rectangle-selection',
    setSelectionTool: (selectionTool) => set({ selectionTool }),
    clickSelectMode: 'top',
    setClickSelectMode: (clickSelectMode) => set({ clickSelectMode }),
    substractMode: false,
    setSubstractMode: (substractMode) => set({ substractMode }),
    autoMergeOnDraw: false,
    setAutoMergeOnDraw: (autoMergeOnDraw) => set({ autoMergeOnDraw }),
    vertexRemovalRadius: 20,
    eraserShape: 'circle',
    setEraserShape: (eraserShape) => set({ eraserShape }),
    setVertexRemovalRadius: (vertexRemovalRadius) => set({ vertexRemovalRadius }),
    linePenOptions: { ...DEFAULT_PEN_OPTIONS },
    setLinePenOptions: (linePenOptions) => set({ linePenOptions }),
    outlineLinePenOptions: { ...DEFAULT_PEN_OPTIONS },
    setOutlineLinePenOptions: (outlineLinePenOptions) => set({ outlineLinePenOptions }),
    vectorPathLinePenOptions: { ...DEFAULT_PEN_OPTIONS },
    setVectorPathLinePenOptions: (vectorPathLinePenOptions) => set({ vectorPathLinePenOptions }),
    eraserMode: 'shapes',
    setEraserMode: (eraserMode) => set({ eraserMode }),
    shapeInsertMode: 'manual',
    setShapeInsertMode: (shapeInsertMode) => set({ shapeInsertMode }),
    shapeDrawLockProportions: true,
    setShapeDrawLockProportions: (shapeDrawLockProportions) => set({ shapeDrawLockProportions }),
    shapeDrawMirror: true,
    setShapeDrawMirror: (shapeDrawMirror) => set({ shapeDrawMirror }),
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
    currentProjectName: DEFAULT_PROJECT_NAME,
    setCurrentProject: (currentProjectId, currentProjectName) => set({ currentProjectId, currentProjectName }),
    patternDraw: { active: false, cell: null },
    setPatternDraw: (p) => set((s) => ({ patternDraw: { ...s.patternDraw, ...p } })),
    customBrushTips: [],
    setCustomBrushTips: (customBrushTips) => set({ customBrushTips }),
    versionPrompt: null,
    setVersionPrompt: (versionPrompt) => set({ versionPrompt }),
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

    smartShapeGeneralizedTo: null,
    setSmartShapeGeneralizedTo: (to) => set(s => ({ smartShapeGeneralizedTo: to ? { ...to, seq: (s.smartShapeGeneralizedTo?.seq ?? 0) + 1 } : null })),
    pendingPatternLoad: null,
    setPendingPatternLoad: (pendingPatternLoad) => set({ pendingPatternLoad }),
    pendingImage: null,
    setPendingImage: (pendingImage) => set({ pendingImage }),
    preloadedShapesData: undefined,
    setPreloadedShapesData: (preloadedShapesData) => set({ preloadedShapesData }),
    preloadedRandomizersData: undefined,
    setPreloadedRandomizersData: (preloadedRandomizersData) => set({ preloadedRandomizersData }),
    preloadedWiggleDefaults: undefined,
    setPreloadedWiggleDefaults: (preloadedWiggleDefaults) => set({ preloadedWiggleDefaults }),
    preloadedLatticesData: undefined,
    setPreloadedLatticesData: (preloadedLatticesData) => set({ preloadedLatticesData }),

    panels: {},
    openPanel: (kind, opts) => {
        const state = get();
        const id = `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        const restored = getFloatingPanelBounds(kind);
        const defaults = opts?.defaultBounds ?? { x: 120, y: 120, width: 360, height: 400 };
        // Only position survives a reload; size always starts at its natural default.
        const bounds = restored ? { ...restored, width: defaults.width, height: defaults.height } : defaults;
        const sameKindCount = Object.values(state.panels).filter((p) => p.kind === kind).length;
        // Fresh defaults are right-edge staggered by the panel shadow width (`SHADOW_STAGGER_PX` =
        // `--glass-panel-shadow` blur in glass.css); a restored position always wins. `pinDefaultX`
        // opts out and honors `bounds.x` verbatim.
        const SHADOW_STAGGER_PX = 32;
        const x = (restored || opts?.pinDefaultX) ? bounds.x : Math.max(0, window.innerWidth - bounds.width - sameKindCount * SHADOW_STAGGER_PX);
        const maxZ = Object.values(state.panels).reduce((m, p) => Math.max(m, p.zIndex), 0);
        const panel: PanelInstance = {
            id,
            kind,
            title: opts?.title ?? kind,
            x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
            // Only honor the persisted `minimized` for kinds with a `minimizedVariant`: others have no
            // un-minimize control, so a stale `minimized:true` in localStorage would reopen them as a
            // title bar with no body, forever.
            minimized: (!opts?.neverRestoreMinimized && opts?.minimizedVariant) ? getFloatingPanelMinimized(kind) : false,
            maximized: false,
            zIndex: maxZ + 1,
            minimizedVariant: opts?.minimizedVariant,
            autoHeight: true,
            autoWidth: true,
            // Fresh opens only; a restored position already wins.
            anchorBottomMargin: restored ? undefined : opts?.anchorBottomMargin,
            defaultWidth: opts?.defaultBounds?.width ?? 360,
            defaultHeight: opts?.defaultBounds?.height ?? 400,
        };
        set((s) => ({ panels: { ...s.panels, [id]: panel } }));
        return id;
    },
    openOrFocusPanel: (kind, opts) => {
        // Opening another panel folds the selection tool's panel away for now (not remembered: see `autoMinimized`).
        // (the 3D editor's panels, `3d:` kinds, belong to the other page and leave the 2D selection tool's panel alone)
        if (kind !== 'tool-config' && kind !== 'color-fill-config' && !kind.startsWith('3d:')) {
            const tc = Object.values(get().panels).find((p) => p.kind === 'tool-config');
            if (tc && !tc.minimized && ['rectangle-selection', 'freehand-selection', 'click-only-selection'].includes(get().shapeType)) {
                set((s) => ({ panels: { ...s.panels, [tc.id]: { ...unmaximized(tc), minimized: true, autoMinimized: true } } }));
            }
        }
        const state = get();
        const existing = Object.values(state.panels).find((p) => p.kind === kind);
        if (existing) {
            const maxZ = Object.values(state.panels).reduce((m, p) => Math.max(m, p.zIndex), 0);
            set((s) => ({
                panels: {
                    ...s.panels,
                    [existing.id]: {
                        ...existing,
                        minimized: false,
                        zIndex: existing.zIndex === maxZ ? maxZ : maxZ + 1,
                        pulseNonce: (existing.pulseNonce ?? 0) + 1,
                    },
                },
            }));
            // The panel may be off-screen after a window resize.
            get().ensurePanelInView(existing.id);
            return { id: existing.id, reused: true };
        }
        return { id: get().openPanel(kind, opts), reused: false };
    },
    closePanel: (id) => set((s) => {
        const next = { ...s.panels };
        delete next[id];
        return { panels: next };
    }),
    toggleMinimizePanel: (id) => set((s) => {
        const cur = s.panels[id];
        if (!cur) return s;
        const minimized = !cur.minimized;
        const p = minimized ? unmaximized(cur) : cur;
        persistFloatingPanelBounds(p.kind, { x: p.x, y: p.y, width: p.width, height: p.height, minimized });
        const train = minimized && p.minimizedVariant === 'bubble' ? bubbleTrainAppend(s.panels, id) : null;
        return { panels: { ...(train?.panels ?? s.panels), [id]: { ...p, minimized, autoMinimized: undefined, ...(train?.dock ?? {}) } } };
    }),
    setPanelMinimized: (id, minimized) => set((s) => {
        const p = s.panels[id];
        if (!p || p.minimized === minimized) return p && p.autoMinimized ? { panels: { ...s.panels, [id]: { ...p, autoMinimized: undefined } } } : s;
        persistFloatingPanelBounds(p.kind, { x: p.x, y: p.y, width: p.width, height: p.height, minimized });
        const train = minimized && p.minimizedVariant === 'bubble' ? bubbleTrainAppend(s.panels, id) : null;
        return { panels: { ...(train?.panels ?? s.panels), [id]: { ...p, minimized, autoMinimized: undefined, ...(train?.dock ?? {}) } } };
    }),
    minimizePanelAsBubble: (id, edge, center) => set((s) => {
        const cur = s.panels[id];
        if (!cur || cur.minimized) return s;
        const p = unmaximized(cur);
        // Persists the STORE's bounds, not transient DOM styles; drag-collapse relies on this to
        // restore the pre-drag position.
        persistFloatingPanelBounds(p.kind, { x: p.x, y: p.y, width: p.width, height: p.height, minimized: true });
        if (center) return { panels: { ...s.panels, [id]: { ...p, minimized: true, minimizedVariant: 'bubble', ...bubbleDockFor(p, edge, center) } } };
        const train = bubbleTrainAppend(s.panels, id);
        return { panels: { ...train.panels, [id]: { ...p, minimized: true, minimizedVariant: 'bubble', ...train.dock } } };
    }),
    foldPanelAsBubbleForNow: (id) => set((s) => {
        const cur = s.panels[id];
        if (!cur || cur.minimized) return s;
        const p = unmaximized(cur);
        const train = bubbleTrainAppend(s.panels, id);
        return { panels: { ...train.panels, [id]: { ...p, minimized: true, minimizedVariant: 'bubble', autoMinimized: true, ...train.dock } } };
    }),
    dockBubble: (id, edge, along) => set((s) => {
        const p = s.panels[id];
        if (!p) return s;
        return { panels: { ...s.panels, [id]: { ...p, bubbleEdge: edge, bubbleAlong: clampBubbleAlong(edge, along), bubbleStamp: ++bubbleStampCounter } } };
    }),
    bubbleDrag: null,
    smartFormHost: null,
    setSmartFormHost: (smartFormHost) => set({ smartFormHost }),
    setBubbleDrag: (drag) => set((s) => {
        const cur = s.bubbleDrag;
        if (cur === drag || (cur && drag && cur.id === drag.id && Math.abs(cur.along - drag.along) < 1)) return s;
        return { bubbleDrag: drag };
    }),
    ensureBubbleDock: (id) => set((s) => {
        const p = s.panels[id];
        if (!p || p.bubbleEdge) return s;
        const train = bubbleTrainAppend(s.panels, id);
        return { panels: { ...train.panels, [id]: { ...p, ...train.dock } } };
    }),
    // Lets ShapeToolbar retitle the shared 'tool-config' panel per active tool without recreating it.
    setPanelTitle: (id, title) => set((s) => {
        const p = s.panels[id];
        if (!p || p.title === title) return s;
        return { panels: { ...s.panels, [id]: { ...p, title } } };
    }),
    toggleMaximizePanel: (id) => set((s) => {
        const p = s.panels[id];
        if (!p) return s;
        if (!p.maximized) {
            const vw = window.innerWidth, vh = window.innerHeight;
            const width = Math.min(1100, vw * 0.82);
            const height = Math.min(820, vh * 0.82);
            const x = (vw - width) / 2;
            const y = (vh - height) / 2;
            return {
                panels: {
                    ...s.panels,
                    // autoHeight is off while maximized; restored via `preMaximizeBounds.autoHeight`.
                    [id]: { ...p, maximized: true, preMaximizeBounds: { x: p.x, y: p.y, width: p.width, height: p.height, autoHeight: p.autoHeight }, x, y, width, height, autoHeight: false, autoWidth: false, preMaximizeAutoWidth: p.autoWidth },
                },
            };
        }
        const restore = p.preMaximizeBounds ?? { x: p.x, y: p.y, width: p.width, height: p.height, autoHeight: p.autoHeight };
        return {
            panels: {
                ...s.panels,
                [id]: { ...p, maximized: false, x: restore.x, y: restore.y, width: restore.width, height: restore.height, autoHeight: restore.autoHeight, autoWidth: p.preMaximizeAutoWidth ?? p.autoWidth, preMaximizeAutoWidth: undefined, preMaximizeBounds: undefined },
            },
        };
    }),
    movePanel: (id, x, y, persist = true) => set((s) => {
        const p = s.panels[id];
        if (!p) return s;
        if (persist) persistFloatingPanelBounds(p.kind, { x, y, width: p.width, height: p.height });
        return { panels: { ...s.panels, [id]: { ...p, x, y } } };
    }),
    resizePanel: (id, width, height, manualHeight) => set((s) => {
        const p = s.panels[id];
        if (!p) return s;
        const autoHeight = manualHeight ? false : p.autoHeight;
        persistFloatingPanelBounds(p.kind, { x: p.x, y: p.y, width, height, autoHeight });
        if (manualHeight) persistFloatingPanelAutoHeight(p.kind, false);
        return { panels: { ...s.panels, [id]: { ...p, width, height, autoHeight } } };
    }),
    setPanelPreShrinkWidth: (id, width) => set((s) => {
        const p = s.panels[id];
        if (!p || p.preShrinkWidth === width) return s;
        return { panels: { ...s.panels, [id]: { ...p, preShrinkWidth: width } } };
    }),
    restoreNaturalWidth: (id) => set((s) => {
        const p = s.panels[id];
        if (!p || p.preShrinkWidth === undefined) return s;
        const width = p.preShrinkWidth;
        // Grow leftward: the panel was squeezed against the right edge, so keep its right edge where it
        // is and move x left by the regained width (never past the toolbar, which pins the left side).
        const { left: chromeLeft } = getChromeVerticalBounds();
        // Then keep the whole panel inside the window: when it can't grow left far enough (the toolbar is in the way), it moves right.
        const x = Math.max(chromeLeft + 8, Math.min(p.x + p.width - width, window.innerWidth - width - 8));
        persistFloatingPanelBounds(p.kind, { x, y: p.y, width, height: p.height, autoHeight: p.autoHeight });
        return { panels: { ...s.panels, [id]: { ...p, x, width, preShrinkWidth: undefined } } };
    }),
    setPanelAutoWidth: (id, autoWidth) => set((s) => {
        const p = s.panels[id];
        if (!p || p.autoWidth === autoWidth) return s;
        return { panels: { ...s.panels, [id]: { ...p, autoWidth } } };
    }),
    fitPanelToContent: (id) => set((s) => {
        const p = s.panels[id];
        if (!p) return s;
        return { panels: { ...s.panels, [id]: { ...p, autoHeight: true, autoWidth: true, preShrinkWidth: undefined, fitNonce: (p.fitNonce ?? 0) + 1 } } };
    }),
    bringPanelToFront: (id) => set((s) => {
        const p = s.panels[id];
        if (!p) return s;
        const maxZ = Object.values(s.panels).reduce((m, pp) => Math.max(m, pp.zIndex), 0);
        if (p.zIndex === maxZ) return s;
        return { panels: { ...s.panels, [id]: { ...p, zIndex: maxZ + 1 } } };
    }),
    ensurePanelInView: (id) => set((s) => {
        const p = s.panels[id];
        if (!p) return s;
        const MIN_VISIBLE = 80;
        // Same chrome extent as `FloatingPanel.tsx`'s drag/resize clamps.
        const { top: chromeTop, bottom: chromeBottom, left: chromeLeft } = getChromeVerticalBounds();
        if (p.minimized) {
            const BUBBLE_SIZE = 40;
            const y = Math.min(Math.max(p.y, chromeTop + 8), Math.max(chromeTop + 8, chromeBottom - BUBBLE_SIZE));
            if (Math.abs(y - p.y) < 0.5) return s;
            return { panels: { ...s.panels, [id]: { ...p, y } } };
        }
        const width = Math.min(p.width, Math.max(MIN_VISIBLE, window.innerWidth - chromeLeft - 40));
        const height = Math.min(p.height, Math.max(100, chromeBottom - chromeTop - 40));
        const x = Math.min(Math.max(p.x, chromeLeft), window.innerWidth - MIN_VISIBLE);
        const y = Math.min(Math.max(p.y, chromeTop), chromeBottom - MIN_VISIBLE);
        if (x === p.x && y === p.y && width === p.width && height === p.height) return s;
        persistFloatingPanelBounds(p.kind, { x, y, width, height, autoHeight: p.autoHeight });
        return { panels: { ...s.panels, [id]: { ...p, x, y, width, height } } };
    }),
}));
