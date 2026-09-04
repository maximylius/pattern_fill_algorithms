import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { SVG } from '@svgdotjs/svg.js';
import type { Svg } from '@svgdotjs/svg.js';
import '@svgdotjs/svg.draw.js';
import { Col, Form, Button } from 'react-bootstrap';
import SmartShapeForm, { type SmartShapesData, type RandomizersData, type ShapeParams, type OffsetMarker, type CutMarker, type RingMarker, type AddMarker, withMarkerPositionOffset } from './components/P_Shapes/SmartShape/SmartShapeForm';
import { useCloseOnOutsideClick } from './hooks/useCloseOnOutsideClick';
import { useShapesDerivedData } from './hooks/useShapesDerivedData';
import { useCanvasPointPick } from './hooks/useCanvasPointPick';
import { useChainShapePicker } from './components/P_Shapes/ChainModule/useChainShapePicker';
import { useLayerColorPriorityResolution } from './components/P_Shapes/LayerList/useLayerColorPriorityResolution';
import { useShapesScreenshotExport } from './hooks/useShapesScreenshotExport';
import { useCursorPositionDisplay } from './hooks/useCursorPositionDisplay';
import { prepareArgsForApi } from './parameterHelpers';
import { findDependentModuleShapes, chainNodeToShapeModule } from './shapeModule';
import CombinationPanel from './components/P_Shapes/VectorShape/CombinationPanel';
import ChainModulesPanel from './components/P_Shapes/ChainModule/ChainModulesPanel';
import ShapePropsPanel from './components/P_Shapes/SidePanel/ShapePropsPanel';
import LatticeElementPanel from './components/P_Shapes/LatticePattern/LatticeElementPanel';
import type { CurvatureHandle } from './components/P_Shapes/LatticePattern/LatticeElementForm';
import CurvatureHandleOverlay from './components/P_Shapes/LatticePattern/CurvatureHandleOverlay';
import BrushTipPreviewOverlay from './components/P_Shapes/VectorShape/BrushTipPreviewOverlay';
import CreatePatternPanel from './components/P_Shapes/LatticePattern/CreatePatternPanel';
import ShapeToolbar, { DUMB_SHAPE_KINDS } from './components/P_Shapes/Toolbar/ShapeToolbar';
import { useColorFillApply, type ColorFillConfig } from './components/P_Shapes/Toolbar/useColorFillApply';
import TextToolPanel from './components/P_Shapes/VectorShape/TextToolPanel';
import ShapeFooter from './components/P_Shapes/Toolbar/ShapeFooter';
import ShapesList from './components/P_Shapes/VectorShape/ShapesList';
import { useEditorStore } from './stores/editorStore';
import { usePanZoom } from './components/P_Shapes/ZoomTools/usePanZoom';
import { useShapesLayerGroups, LAYER_BG_SIZE } from './components/P_Shapes/LayerList/useShapesLayerGroups';
import { useLayersSplitPane } from './components/P_Shapes/LayerList/useLayersSplitPane';
import { useSelectionRendering } from './components/P_Shapes/Selection/useSelectionRendering';
import { useShapeHoverAndClick } from './components/P_Shapes/Selection/useShapeHoverAndClick';
import { getOriginForPoints } from './components/P_Shapes/Transform/transformMath';
import { useSimpleShapeDrawing } from './components/P_Shapes/VectorShape/useSimpleShapeDrawing';
import { useLineBrushDrawing } from './components/P_Shapes/VectorShape/useLineBrushDrawing';
import { useEraserTool } from './components/P_Shapes/VectorShape/useEraserTool';
import { useTransformHandles } from './components/P_Shapes/Transform/useTransformHandles';
import 'bootstrap/dist/css/bootstrap.min.css';
import SvgGrid, { currentGridLevelIndex, gridLevelWidth } from './components/P_Shapes/CanvasGrid/svg_grid';
import CanvasGridOverlay from './components/P_Shapes/CanvasGrid/CanvasGridOverlay';
import ZoomClassBadge from './components/P_Shapes/ZoomTools/ZoomClassBadge';
import CanvasHeaderTools from './components/P_Shapes/Toolbar/CanvasHeaderTools';
import SelectionCentroidMarkers from './components/P_Shapes/Selection/SelectionCentroidMarkers';
import SvgViewboxSync from './components/P_Shapes/ZoomTools/SvgViewboxSync';
import SvgPoints from './components/P_Shapes/Selection/svg_points';
import BoundingBoxOverlay from './components/P_Shapes/Transform/BoundingBoxOverlay';
import RingOverlay from './components/P_Shapes/SmartShape/RingOverlay';
import OffsetPointsOverlay from './components/P_Shapes/SmartShape/OffsetPointsOverlay';
import CutOverlay from './components/P_Shapes/SmartShape/CutOverlay';
import RingHandleOverlay from './components/P_Shapes/SmartShape/RingHandleOverlay';
import SvgImageLayers from './components/P_Shapes/PixelImage/SvgImageLayers';
import ImageFiltersPanel from './components/P_Shapes/PixelImage/ImageFiltersPanel';
import ImageLayerPanel from './components/P_Shapes/PixelImage/ImageLayerPanel';
import ImageServicesPanel, { type DetectCandidate, type StencilResult, NEW_LAYER_SENTINEL } from './components/P_Shapes/PixelImage/ImageServicesPanel';
import StencilPreviewOverlay from './components/P_Shapes/PixelImage/StencilPreviewOverlay';
import DetailMapCanvasOverlay from './components/P_Shapes/PixelImage/DetailMapCanvasOverlay';
import UnifiedLayersPanel from './components/P_Shapes/LayerList/UnifiedLayersPanel';
import FontGrid from './components/P_FontCreator/FontGrid';
import FontGlobalParamsPanel from './components/P_FontCreator/FontGlobalParamsPanel';
import LinkedLayersPanel from './components/P_FontCreator/LinkedLayersPanel';
import { useFontCreator } from './components/P_FontCreator/useFontCreator';
import { unicodeToChar, computeDefaultGlyphLabel, computeStrokeLabel, DEFAULT_UNICODE_ORDER } from './components/P_FontCreator/glyphCharacterSet';
import { getCellWorldBounds, getCellOrigin, getGlyphBaselineTransform, transformRingsToCell, CELL_PAD, CELL_SIZE } from './components/P_FontCreator/glyphGridLayout';
import { makeRng, selectWeightedVariant, resolveRandomized } from './components/P_FontCreator/fontRandom';
import { ringsToPathD as fontRingsToPathD } from './components/P_FontCreator/ringsToPathD';
import ChannelsPanel from './components/P_Shapes/Channels/ChannelsPanel';
import { useChannelDependencyHighlight } from './components/P_Shapes/Channels/useChannelDependencyHighlight';
import { useGridBackgroundFill } from './components/P_Shapes/CanvasGrid/useGridBackgroundFill';
import { useMouseOverDrawingArea } from './hooks/useMouseOverDrawingArea';
import { useResolvedPivots } from './components/P_Shapes/Transform/useResolvedPivots';
import { useLayerNamesRegistryPublish } from './components/P_Shapes/LayerList/useLayerNamesRegistryPublish';
import { usePrefetchAppData } from './hooks/usePrefetchAppData';
import { usePerformHoleSubtraction } from './components/P_Shapes/VectorShape/usePerformHoleSubtraction';
import { useCanvasContextMenu } from './components/P_Shapes/Toolbar/useCanvasContextMenu';
import CanvasContextMenu from './components/P_Shapes/Toolbar/CanvasContextMenu';
import { useAmbiguousRightClick } from './components/P_Shapes/Selection/useAmbiguousRightClick';
import AmbiguousClickMenu from './components/P_Shapes/Selection/AmbiguousClickMenu';
import { useJoinPathTool } from './components/P_Shapes/VectorShape/useJoinPathTool';
import JoinPathOverlay from './components/P_Shapes/VectorShape/JoinPathOverlay';
import { useShapeSelection } from './components/P_Shapes/Selection/useShapeSelection';
import { useSidePanelTabEffects } from './components/P_Shapes/SidePanel/useSidePanelTabEffects';
import { useLatticePanelEffects } from './components/P_Shapes/LatticePattern/useLatticePanelEffects';
import { useShapeBackendSync } from './hooks/useShapeBackendSync';
import { useShapeHoverFadeGuards } from './components/P_Shapes/VectorShape/useShapeHoverFadeGuards';
import { useSelectionDependentResets } from './components/P_Shapes/Selection/useSelectionDependentResets';
import { getFutureStyleDefaults, persistFutureStyleDefaults, type DefaultStyleByClass } from './components/P_Shapes/SidePanel/futureStyleDefaults';
import { useDeleteShapes } from './components/P_Shapes/VectorShape/useDeleteShapes';
import { useFitToShapes } from './components/P_Shapes/ZoomTools/useFitToShapes';
import { useShapeVisibilityToggles } from './components/P_Shapes/VectorShape/useShapeVisibilityToggles';
import FontLayerHeaderPanel from './components/P_FontCreator/FontLayerHeaderPanel';
import { useBboxDragHandlers } from './components/P_Shapes/Transform/useBboxDragHandlers';
import TabStrip from './components/P_Shapes/SidePanel/TabStrip';
import { useUnifiedLayers, type ImageLayerEntry } from './components/P_Shapes/LayerList/useUnifiedLayers';
import { useImageLoading } from './components/P_Shapes/PixelImage/useImageLoading';
import { createSvgShape, backendPolygonsToRings, allExteriorPoints, cloneRings, applyShapeStyleOverride, ringsAreEqual, removeVerticesNearPoint } from './components/P_Shapes/VectorShape/svg_shape';
import { useUngroupShape } from './components/P_Shapes/VectorShape/useUngroupShape';
import { useRerollSmartShape } from './components/P_Shapes/SmartShape/useRerollSmartShape';
import { useGroupExplode } from './components/P_Shapes/SmartShape/useGroupExplode';
import { useGroupColorRule } from './components/P_Shapes/SmartShape/useGroupColorRule';
import { useCommitLineParams } from './components/P_Shapes/VectorShape/useCommitLineParams';
import { usePerformPathSplit } from './components/P_Shapes/VectorShape/usePerformPathSplit';
import { usePerformOpenAlongPath } from './components/P_Shapes/VectorShape/usePerformOpenAlongPath';
import { useCreateShapes } from './components/P_Shapes/VectorShape/useCreateShapes';
import { useCreatePatternHandler } from './components/P_Shapes/LatticePattern/useCreatePatternHandler';
import { useOutlineVectorPathDrawing } from './components/P_Shapes/VectorShape/useOutlineVectorPathDrawing';
import { useShapeBooleanOps } from './components/P_Shapes/VectorShape/useShapeBooleanOps';
import { useShapeConversion } from './components/P_Shapes/VectorShape/useShapeConversion';
import { useShapeStyling } from './components/P_Shapes/VectorShape/useShapeStyling';
import { useShapeOperationHandlers } from './components/P_Shapes/VectorShape/useShapeOperationHandlers';
import { useShapeTransformApply } from './components/P_Shapes/VectorShape/useShapeTransformApply';
import { useGhostPreviewOverlay } from './components/P_Shapes/VectorShape/useGhostPreviewOverlay';
import { useLatticeInsertion } from './components/P_Shapes/LatticePattern/useLatticeInsertion';
import { useSmartShapeInsertion } from './components/P_Shapes/SmartShape/useSmartShapeInsertion';
import { useTextShapeInsertion } from './components/P_Shapes/VectorShape/useTextShapeInsertion';
import { useModuleShapeHandlers } from './components/P_Shapes/ChainModule/useModuleShapeHandlers';
import { useStencilDetection } from './components/P_Shapes/PixelImage/useStencilDetection';
import { usePatternInsertion } from './components/P_Shapes/LatticePattern/usePatternInsertion';
import { useAutoMergeNewShape } from './components/P_Shapes/VectorShape/useAutoMergeNewShape';
import { useProjectPersistence } from './components/P_Shapes/Project/useProjectPersistence';
import { polygonsToSvgPaths, generateLatticeElementPath } from './components/P_Shapes/CanvasGrid/latticeElementPath';
import type { ShapeRings, SvgShape } from './types';
import { drawStyledLine, DEFAULT_PEN_OPTIONS } from './components/P_Shapes/utils/line-polygon';
import { getEffectiveGrouping } from './types';
import { flattenHierarchicalRule, migrateFlatToHierarchical } from './components/P_Shapes/ParamValueEditors/GroupColorRuleSection';
import type { LinePenOptions } from './components/P_Shapes/utils/line-polygon';
import { toDefaultLabel } from './utils/shapeLabels';
import type {
    Point,
    ShapeId,
    SelectedShapeEntry,
    SvgPolygon,
    ShapeRecord,
    ShapesDict,
    ShapeObjItem,
    OriginType,
    UndoableAction,
    DumbShapeKind,
    SelectionMode,
    ShapeOriginData,
    ChainNodeData, ShapeModuleData,
    TextShapeParams,
    ShapeStyleOverride,
} from './types';

/** Stable fallback for `shapesPerLayer[uniActiveId] ?? {}` — a fresh `{}` literal there would get
 *  a new reference every render whenever the active layer has no shapes yet, making every
 *  `useEffect`/`useMemo`/`useCallback` depending on `shapes` re-run on every render (the
 *  `react-hooks/exhaustive-deps` "could make deps change every render" warning this triggered
 *  across ~15 hooks in this file), and in at least one case a real, reproducible "Maximum update
 *  depth exceeded" loop when resizing a just-inserted smart shape via the bbox handle. */
const EMPTY_SHAPES: ShapesDict = {};

/** Compute the translation needed to center pre-scaled polygon coords at viewBoxCenter.
 *  Polygons arriving from the API are already scaled by SHAPE_SCALE — no further
 *  scaling is applied here; only a centering translation. */
const SHAPE_SCALE = 1//000; // must match SHAPE_SCALE in api.py

/** ROADMAP: "hovering the undo and redo buttons shall show in a tooltip the title of the action"
 *  -- `UndoableAction.label` (shapes) and `LayerAction.type` (image layers, `useUnifiedLayers.ts`)
 *  are both dev-facing codes (`'UNION_SHAPES'`, `'APPLY_FILTER'`, ...); this turns one into a
 *  human-readable title ("Union Shapes") for the tooltip. Returns undefined for an empty/undefined
 *  code so the footer can fall back to the plain "Undo"/"Redo" label. */
function formatActionLabel(code: string | undefined): string | undefined {
    if (!code) return undefined;
    return code.toLowerCase().split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}

/** Normalise any tool/type string to one of the three stored shape classes. */
function toShapeClass(toolType: string): string {
    if (toolType === 'smart-shape') return 'smart-shape';
    if (toolType.includes('selection')) return 'selection';
    if (toolType === 'vector-path' || toolType === 'draw-vector-path') return 'line-shape';
    return 'dumb-shape';
}



//  TODO: make functions accept the creation and deletion of multiple shapes at once for better undo/redo performance
function P_Shapes({ isPageActive = true }: { isPageActive?: boolean } = {}) {
    // All 3 top-level pages stay permanently mounted (App.tsx toggles them via CSS display), so
    // global window-level listeners registered here are otherwise always live even while this
    // page is hidden -- isPageActiveRef gates the keydown handler below on whichever page is
    // actually visible, so e.g. Ctrl+Z on /repetition doesn't silently undo a shape on /shapes.
    const isPageActiveRef = useRef(isPageActive);
    useEffect(() => { isPageActiveRef.current = isPageActive; }, [isPageActive]);
    const selectedVerticesRef = useRef<SVGGElement | null>(null);
    const selectedShapeIds = useEditorStore(s => s.selectedShapeIds);
    const setSelectedShapeIds = useEditorStore(s => s.setSelectedShapeIds);
    const hoveredShapeId = useEditorStore(s => s.hoveredShapeId);
    const setHoveredShapeId = useEditorStore(s => s.setHoveredShapeId);
    const drawingAreaRef = useRef<HTMLDivElement | null>(null);
    const drawInstance = useRef<Svg | null>(null);
    const cursorPosRef = useRef<HTMLSpanElement | null>(null);
    const ghostGroupRef = useRef<SVGGElement | null>(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const shapeLayerGroupsRef = useRef<Map<string, any>>(new Map());
    const [currentShape, setCurrentShape] = useState<SvgPolygon | null>(null);
    const shapesPerLayer = useEditorStore(s => s.shapesPerLayer);
    const setShapesPerLayer = useEditorStore(s => s.setShapesPerLayer);
    const undoStack = useEditorStore(s => s.undoStack);
    const redoStack = useEditorStore(s => s.redoStack);
    const shapeType = useEditorStore(s => s.shapeType);
    const setShapeType = useEditorStore(s => s.setShapeType);

    // Channel-hover dependency highlight -- extracted into Channels/useChannelDependencyHighlight.ts
    // (fully store-backed, no props needed).
    useChannelDependencyHighlight();
    // Visible fetch-error surface for P_Shapes' own API calls (buffer/simplify/skeleton/union/
    // difference/re-roll/create-pattern/...), mirroring SmartShapeForm.tsx's `error` state pattern
    // instead of the previous console.error-and-silently-return behavior.
    const apiError = useEditorStore(s => s.apiError);
    const [fontPresetLoading, setFontPresetLoading] = useState(false);
    const fontFileInputRef = useRef<HTMLInputElement>(null);
    const [pendingBaseFont, setPendingBaseFont] = useState<{
        baseFont: import('./types').FontBaseMetrics;
        glyphs: Record<number, import('./types').GlyphData>;
        watermarks: Record<number, import('./types').ShapeRings | null>;
        advanceWidths: Record<number, number>;
    } | null>(null);
    const setApiError = useEditorStore(s => s.setApiError);
    const outlineTool = useEditorStore(s => s.outlineTool);
    const brushTool = useEditorStore(s => s.brushTool);
    const vectorPathTool = useEditorStore(s => s.vectorPathTool);
    const setVectorPathTool = useEditorStore(s => s.setVectorPathTool);
    const dumbShapeTool = useEditorStore(s => s.dumbShapeTool);
    const setDumbShapeTool = useEditorStore(s => s.setDumbShapeTool);
    // Color Fill tool (ROADMAP: "a native way to color shapes distinctively... a Color
    // Fill tool with which we can click shapes in the shapes list and on the canvas"). The
    // currently-configured paint (fill + border color, either settable to 'transparent' = None)
    // gets applied to whatever shape is clicked next, on canvas OR in the Shapes List, while
    // shapeType === 'color-fill' -- reuses the same styleOverride/applyStyleToIds machinery the
    // Style panel already has, just targeting an explicitly-clicked shape instead of the current
    // selection. Defaults to a plain red fill with no border override (border stays default,
    // matching how a freshly-drawn shape looks before any Style edits).
    const colorFillConfig = useEditorStore(s => s.colorFillConfig);
    const setColorFillConfig = useEditorStore(s => s.setColorFillConfig);
    // Global drag/click-mode toggle + selection-tool sync effect -- moved to
    // editorStore.ts's ToolSlice + Toolbar/useGlobalDragModeSync.ts (ROADMAP: "continue
    // refactoring P_Shapes... a lot of prop-drilling instead of relying on Zustand"). Called from
    // ShapeToolbar.tsx now, not here -- it needs no props (everything it touches is store-backed).
    const [brushMenuOpen, setBrushMenuOpen] = useState(false);
    const brushMenuRef = useRef<HTMLDivElement>(null);
    const dumbShapeType = useEditorStore(s => s.dumbShapeType);
    const setDumbShapeType = useEditorStore(s => s.setDumbShapeType);
    const nSegmentsDump = useEditorStore(s => s.nSegmentsDump);
    const setnSegmentsDump = useEditorStore(s => s.setnSegmentsDump);
    const rotationDumb = useEditorStore(s => s.rotationDumb);
    const setRotationDumb = useEditorStore(s => s.setRotationDumb);
    const selectionMode = useEditorStore(s => s.selectionMode);
    const setSelectionMode = useEditorStore(s => s.setSelectionMode);
    const eraserMode = useEditorStore(s => s.eraserMode);
    const setEraserMode = useEditorStore(s => s.setEraserMode);
    const linePenOptions = useEditorStore(s => s.linePenOptions);
    const setLinePenOptions = useEditorStore(s => s.setLinePenOptions);
    const linePenOptionsRef = useRef<LinePenOptions>({ ...DEFAULT_PEN_OPTIONS });
    const isErasingRef = useRef(false);
    // ── Unified layers ────────────────────────────────────────────────────────
    const {
        layers: uniLayers, setLayers: setUniLayers,
        activeId: uniActiveId,
        activeImageLayer,
        activeFontLayer,
        isImageMode,
        isFontMode,
        othersHidden: uniOthersHidden,
        undoStack: imgUndoStack, redoStack: imgRedoStack,
        setActive: uniSetActive,
        addShapesLayer: uniAddShapesLayer, addImageLayer: uniAddImageLayer, addFontLayer: uniAddFontLayer,
        removeLayer: uniRemoveLayer, duplicateLayer: uniDuplicateLayer,
        updateLayerProps: uniUpdateLayerProps,
        updateLayerPropsLive: uniUpdateLayerPropsLive,
        commitLayerPropsChange: uniCommitLayerPropsChange,
        toggleAllVisibility: uniToggleAllVisibility,
        loadFromImageEl: uniLoadFromImageEl,
        applyFilter: uniApplyFilter,
        exportLayer: uniExportLayer,
        exportCombinedLayers: uniExportCombinedLayers,
        undo: imgUndo, redo: imgRedo, pushAction: imgPushAction,
    } = useUnifiedLayers();

    // Switching to the image layer must deactivate whatever shape-layer drawing tool was active
    // (e.g. Vector Path) -- image-layer interaction (move/resize/rotate the image) has its own
    // separate mouse handlers in SvgImageLayers.tsx, and leaving a shape tool "hot" underneath is
    // exactly the reported bug: clicking on the image canvas still tried to draw a shape.
    useEffect(() => {
        if (isImageMode) setShapeType('pan');
    }, [isImageMode, setShapeType]);

    // Mirror uniActiveId into a ref so getActiveContainer() always reads the latest value
    // without relying on useEffect timing
    const uniActiveIdRef = useRef(uniActiveId);
    uniActiveIdRef.current = uniActiveId;
    // Same reasoning, for uniLayers: buildProjectSnapshot (File menu save) is captured in a
    // useCallback whose closure freezes at creation time, but it can be CALLED well after a
    // resetCanvasForNewOrOpenProject() -- waiting a tick before calling it does NOT help, since
    // the closure itself (and whatever `uniLayers` it captured) doesn't get refreshed just by
    // waiting; only an actual re-render creates a new one. Reading uniLayersRef.current instead
    // of the closed-over `uniLayers` decouples "when this was called" from "what render created
    // the closure" -- confirmed live via Playwright: without this, a shape drawn in a brand new
    // project got silently saved into the NEXT "New Project" click's row instead.
    const uniLayersRef = useRef(uniLayers);
    uniLayersRef.current = uniLayers;

    // Per-layer shapes view — only the active layer's shapes are exposed as `shapes`
    const shapes: ShapesDict = shapesPerLayer[uniActiveId] ?? EMPTY_SHAPES;
    // Optional `targetLayerId` param: writes into that layer's bucket instead of whichever layer
    // happens to be active AT THE TIME this setter actually runs. Without this, any caller that
    // asks createShapes to insert into an EXPLICITLY chosen layer other than the current one
    // (Extract Stencil Layers' / Detect Pattern's "Insert into" picker, triggered from the Image
    // Processing panel while an image layer is active) silently landed its shapes in
    // `shapesPerLayer[<whatever's active>]` instead of the requested layer's own bucket — each
    // ShapeRecord's own `layerId` field was set correctly, but that field is just metadata; the
    // STORAGE BUCKET is what `shapesPerLayer`/ShapesList/click-selection actually read from, and
    // that bucket ignored the field entirely. Root cause of shapes appearing correctly in the SVG
    // DOM (built via the correct `getOrCreateShapeLayerGroup(targetLayerId)` container) but never
    // showing up in the Shapes List or responding to clicks/delete -- found live via Playwright
    // (Shapes badge stayed "0" immediately after a successful Extract Stencil Layers call).
    const setShapes = useCallback(
        (fn: ShapesDict | ((prev: ShapesDict) => ShapesDict), targetLayerId?: string) => {
            const id = targetLayerId ?? uniActiveIdRef.current;
            setShapesPerLayer(prev => ({
                ...prev,
                [id]: typeof fn === 'function' ? fn(prev[id] ?? {}) : fn,
            }));
        },
        [setShapesPerLayer]
    );

    /** Returns the svg.js G for the active shapes layer, or the root Svg as fallback. */
    const getActiveContainer = () =>
        shapeLayerGroupsRef.current.get(uniActiveIdRef.current) ?? drawInstance.current!;

    /** Returns the svg.js G for a specific shapes layer, creating it on the spot if the
     *  layer-group-sync effect (keyed on `uniLayers`) hasn't run yet for it -- needed when a
     *  caller targets a layer that was just created synchronously in the same tick (e.g.
     *  "+ New Layer" in a target-layer picker calling uniAddShapesLayer() then immediately
     *  inserting into it), since that effect only creates the actual SVG group after React
     *  commits the new `uniLayers` entry. Mirrors that effect's own group-creation code exactly
     *  so the eventual effect pass is a no-op (group already exists, `groups.has()` is true). */
    const getOrCreateShapeLayerGroup = (layerId: string) => {
        const groups = shapeLayerGroupsRef.current;
        const existing = groups.get(layerId);
        if (existing) return existing;
        if (!drawInstance.current) return getActiveContainer();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const g = (drawInstance.current as any).group();
        g.attr('id', `shapes-layer-${layerId}`);
        g.node.classList.add('shapes-layer');
        g.node.style.setProperty('--layer-opacity', '1');
        // ROADMAP 45: mirror useShapesLayerGroups.ts's own group-creation code exactly, including
        // the layer-background rect it inserts as the first child -- this path exists so a
        // just-created layer (same-tick, before that effect runs) still has a usable group, and a
        // group missing the bg rect here would silently never get one even once the effect DOES
        // run afterward (its group-creation branch is skipped once `groups.has(layerId)` is true).
        const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        bgRect.setAttribute('x', String(-LAYER_BG_SIZE / 2));
        bgRect.setAttribute('y', String(-LAYER_BG_SIZE / 2));
        bgRect.setAttribute('width', String(LAYER_BG_SIZE));
        bgRect.setAttribute('height', String(LAYER_BG_SIZE));
        bgRect.setAttribute('fill', 'none');
        bgRect.classList.add('layer-background-rect');
        bgRect.style.pointerEvents = 'none';
        g.node.insertBefore(bgRect, g.node.firstChild);
        groups.set(layerId, g);
        return g;
    };

    // ROADMAP ("continue refactoring P_Shapes... a lot of prop-drilling instead of relying on
    // Zustand"): `vertexRemovalRadius`/`substractMode`/`splitPathMode`/`splitPathSnapToVertices`/
    // `autoMergeOnDraw` (below) all moved to editorStore.ts's ToolSlice -- each is read by 2+
    // sibling components/hooks, see that slice's own doc comments. Every consumer below is
    // unchanged (still receives each as a plain value/prop, same as before) -- only where each is
    // DECLARED moved.
    const vertexRemovalRadius = useEditorStore(s => s.vertexRemovalRadius);
    const setVertexRemovalRadius = useEditorStore(s => s.setVertexRemovalRadius);
    const substractMode = useEditorStore(s => s.substractMode);
    const setSubstractMode = useEditorStore(s => s.setSubstractMode);
    const splitPathMode = useEditorStore(s => s.splitPathMode);
    const setSplitPathMode = useEditorStore(s => s.setSplitPathMode);
    const splitPathSnapToVertices = useEditorStore(s => s.splitPathSnapToVertices);
    const setSplitPathSnapToVertices = useEditorStore(s => s.setSplitPathSnapToVertices);
    const splitPathSnapToVerticesRef = useRef(splitPathSnapToVertices);
    splitPathSnapToVerticesRef.current = splitPathSnapToVertices;
    // Split Path is now a genuinely dedicated tool (ROADMAP: "Split Path as its own
    // dedicated tool ... not a variant of the Vector Path tool with other drawing deactivated"),
    // not a sticky modifier that could stay on after switching to an unrelated tool. Whenever
    // shapeType moves away from vector-path/draw-vector-path (by ANY path -- a different toolbar
    // button, a keyboard shortcut, the global drag/click toggle switching tools, etc.), drop the
    // flag so re-selecting Vector Path later starts in plain line-drawing mode, not a stale
    // split-mode left on from a previous session. The global-drag-mode effect above swaps
    // 'vector-path' <-> 'draw-vector-path' live while Split Path is active -- both are still
    // vector-path-like, so this intentionally does NOT reset the flag in that case.
    useEffect(() => {
        if (shapeType !== 'vector-path' && shapeType !== 'draw-vector-path' && splitPathMode) {
            setSplitPathMode(false);
        }
    }, [shapeType]); // eslint-disable-line react-hooks/exhaustive-deps -- splitPathMode intentionally omitted, this only ever needs to react to shapeType changing
    /** Toolbar toggle: newly drawn dumb shapes that intersect existing ones auto-merge via a
     *  backend union. Only ever consulted from the "add shapes" drawing-tool finish handlers
     *  (createShapes' allowAutoMerge param) — never applies to substract/erase/paste/lattice-insert. */
    const autoMergeOnDraw = useEditorStore(s => s.autoMergeOnDraw);
    const setAutoMergeOnDraw = useEditorStore(s => s.setAutoMergeOnDraw);
    const autoMergeOnDrawRef = useRef(false);
    useEffect(() => { autoMergeOnDrawRef.current = autoMergeOnDraw; }, [autoMergeOnDraw]);
    const [selectVertices, setSelectVertices] = useState<boolean>(true);
    const [shapesInteractable, setShapesInteractable] = useState<boolean>(true);
    // FEATURE: replaced by CanvasGridOverlay.tsx (a Canvas 2D grid renderer -- see its own header
    // comment for why: svg_grid.tsx's SVG <pattern>-fill approach hit a still-unexplained browser
    // rendering bug that survived every fix attempted at the SVG level). svg_grid.tsx is kept in
    // the codebase (forced inert via `showGrid={false}` at its own call site below) rather than
    // deleted, in case the new approach needs revisiting. Was defaulted true -> false while
    // CanvasGridOverlay was fresh/less battle-tested AND while it (along with `zoom`/
    // `viewBoxCenter`) was still subscribed to reactively from P_Shapes.tsx's own body, forcing a
    // full-tree re-render on every zoom/pan tick regardless of whether the grid was even visible --
    // now that both are isolated into their own small self-subscribing leaf components (see
    // CHANGELOG's zoom-performance writeup), there's no longer a performance reason to keep this
    // off by default. Flipped back to true.
    const [showGrid, setShowGrid] = useState<boolean>(true);
    const [showImageBackground, setShowImageBackground] = useState<boolean>(true);
    // BUG FIX ("move that logic outside of P_Shapes" -- the zoom joystick's rAF loop calls
    // setZoom 60x/sec while dragging; subscribing to `zoom` HERE meant this entire ~4,400-line
    // component (every side panel, the whole canvas subtree, toolbars) fully re-rendered and
    // committed on every single tick -- confirmed via a captured Chrome performance trace that
    // the ~200-300ms-per-frame stalls were pure React render/commit cost, not the SVG viewbox
    // update (measured at ~0.1ms) or canvas grid drawing (already independently ruled out).
    // `zoom` is intentionally NOT subscribed at this top level anymore -- every remaining
    // consumer below either (a) only needs the CURRENT value at the moment of an event/effect
    // (read via `useEditorStore.getState().zoom`, non-reactive, no re-render triggered), or
    // (b) genuinely needs live visual reactivity, in which case it's its own small component
    // with its own store subscription (CanvasGridOverlay, the new ZoomClassBadge/
    // SelectionCentroidMarkers) so only THAT leaf re-renders on a zoom tick, not this whole tree.
    const setZoom = useEditorStore(s => s.setZoom);
    // BUG FIX (same pitfall as `zoom` above, found in the same audit): `viewBoxCenter` changes on
    // every single mousemove pixel while panning (middle-drag or the Pan tool) or scroll-wheel
    // zooming, driven by `usePanZoom.ts`'s handlers -- subscribing to it reactively HERE would
    // force this whole component to re-render on every one of those events, exactly like `zoom`
    // did on every joystick tick. Checked every consumer below: none of them need live per-pixel
    // pan reactivity except `CanvasGridOverlay` (which now subscribes to it internally instead of
    // taking it as a prop, same treatment as `zoom`) -- every other use (insert-time "center new
    // shape at the current view" helpers, the inert SvgGrid's pan-anchor calc, the
    // brush-tip-preview's static center while its menu is open) only ever needed the CURRENT value
    // at the moment of a render/action, not continuous reactivity. Non-reactive snapshot read
    // (not a hook call) -- reflects whatever the store holds as of this component's last render
    // for any OTHER reason, which is exactly what those consumers want.
    const viewBoxCenter = useEditorStore.getState().viewBoxCenter;
    const setViewBoxCenter = useEditorStore(s => s.setViewBoxCenter);
    // BUG FIX ("after zoom 10x no grid visible anymore" -- SvgGrid's background rect/axis lines
    // now size themselves proportionally to the current zoom level for precision reasons, see
    // svg_grid.tsx's `svg_units` comment, so they no longer comfortably cover any pan distance the
    // way the old fixed giant size did). Quantize viewBoxCenter to a coarse grid (16x the current
    // level's own tile spacing) before passing it down as `panAnchor` -- coarse enough that it only
    // changes when the pan has actually moved far enough to risk leaving the rect's coverage, not
    // on every pan-frame's tiny delta. A plain `useMemo` keyed on `[viewBoxCenter, zoom]` would
    // still allocate a NEW object every time either changes even when the quantized result is
    // numerically identical (zoom changes on every wheel tick) -- so this uses a ref instead,
    // only replacing the object when the quantized x/y actually differ, keeping SvgGrid's own
    // `memo()` from re-rendering its subtree on every pan-frame/wheel-tick the way a raw
    // `viewBoxCenter` prop would (same reasoning as `currentLevelIndex` existing instead of a raw
    // `zoom` prop).
    const panAnchorRef = useRef({ x: 0, y: 0 });
    {
        // Non-reactive snapshot -- SvgGrid (the only consumer of panAnchor) is permanently
        // rendered with `showGrid={false} showImageBackground={false}`, which makes it return
        // null before this value is ever read, so it doesn't need to be live.
        const cell = gridLevelWidth(currentGridLevelIndex(useEditorStore.getState().zoom)) * 16;
        const qx = Math.round(viewBoxCenter.x / cell) * cell;
        const qy = Math.round(viewBoxCenter.y / cell) * cell;
        if (panAnchorRef.current.x !== qx || panAnchorRef.current.y !== qy) {
            panAnchorRef.current = { x: qx, y: qy };
        }
    }
    const panAnchor = panAnchorRef.current;
    const isPanning = useEditorStore(s => s.isPanning);
    const isPaintingDetailMap = useEditorStore(s => s.isPaintingDetailMap);
    const [svgIsReady, setSvgIsReady] = useState<boolean>(false);
    const [editTextShapeId, setEditTextShapeId] = useState<string | null>(null);
    const [createPatternRunning, setCreatePatternRunning] = useState<boolean>(false);
    const [createPatternError, setCreatePatternError] = useState<string | null>(null);
    const [lastLatticeId, setLastLatticeId] = useState<string | null>(null);
    const [lastLatticeCenterId, setLastLatticeCenterId] = useState<string | null>(null);
    const [lastModuleId, setLastModuleId] = useState<string | null>(null);
    const preloadedShapesData = useEditorStore(s => s.preloadedShapesData);
    const setPreloadedShapesData = useEditorStore(s => s.setPreloadedShapesData);
    const preloadedRandomizersData = useEditorStore(s => s.preloadedRandomizersData);
    const setPreloadedRandomizersData = useEditorStore(s => s.setPreloadedRandomizersData);
    const preloadedWiggleDefaults = useEditorStore(s => s.preloadedWiggleDefaults);
    const setPreloadedWiggleDefaults = useEditorStore(s => s.setPreloadedWiggleDefaults);
    const preloadedLatticesData = useEditorStore(s => s.preloadedLatticesData);
    const setPreloadedLatticesData = useEditorStore(s => s.setPreloadedLatticesData);
    const [ghostPolygons, setGhostPolygons] = useState<number[][][][] | null>(null);
    // Per-part fill colors (index-aligned with backendPolygonsToRings(ghostPolygons)) for the drag
    // preview -- populated whenever SmartShapeForm's pending/committed GroupColorRule resolves
    // against the live preview, so the on-canvas ghost shows the actually-configured colors BEFORE
    // Insert/Update, not just a flat placeholder fill. null when no color rule is active/resolved.
    const [ghostColors, setGhostColors] = useState<(string | undefined)[] | null>(null);
    const [ghostTextPathD, setGhostTextPathD] = useState<string | null>(null);
    // LOWER AREA split between ShapesList and UnifiedLayersPanel -- percentage of the lower
    // area's height given to the Layers panel (ShapesList gets the rest). Previously a static
    // 50/50-ish split via maxHeight+overflow:hidden on the lower area container, which just
    // silently CLIPPED whatever didn't fit instead of letting either section scroll (the lower
    // area had no definite height of its own for its `flex: 1` children to distribute, so it
    // grew to fit content then got hard-clipped at the 50vh cap) -- confirmed as the cause of
    // "bottom layers can't be seen when scrolling, overflowing below the visible part of the
    // screen". Now a real percentage of a height-bounded container, adjustable via drag, with a
    // click-to-toggle expand/collapse on the same handle.
    const { layersSplitPct, lowerAreaRef, handleLayersSplitDragStart } = useLayersSplitPane();
    const [hiddenShapeIds, setHiddenShapeIds] = useState<Set<ShapeId>>(new Set());
    const hiddenShapeIdsRef = useRef<Set<ShapeId>>(new Set());
    useEffect(() => { hiddenShapeIdsRef.current = hiddenShapeIds; }, [hiddenShapeIds]);
    // Row/col/sub metadata per lattice-insert ShapeRecord id, order-aligned with that shape's own
    // shapeInstance.rings (index i here describes rings[i]). Kept as a side-map rather than a new
    // ShapeRecord field so lattice-specific data doesn't have to thread through createShapes'
    // generic shape-creation pipeline (PreparedShape / setShapes / undo redo all copy ShapeRecord
    // fields individually — adding one there means updating every one of those spots for a
    // feature only lattice inserts use).
    const latticeCellPositionsByShapeIdRef = useRef<Record<ShapeId, [number, number, number][]>>({});
    // Underlying symmetry-lattice class per lattice-insert ShapeRecord id (see
    // apiLatticeNameToSymmetryType above) -- lets CreatePatternPanel's Repetition Pattern
    // dropdown offer only the wallpaper groups that make sense for the picked lattice's shape.
    const latticeSymmetryByShapeIdRef = useRef<Record<ShapeId, 'rectangular' | 'square' | 'hexagonal' | 'other'>>({});
    // cellParentLatticeIdRef/latticeCellShapeCacheRef moved INTO useLatticeInsertion.ts itself --
    // confirmed by grep nothing outside that hook ever read them (ROADMAP.md's "continue the
    // P_Shapes refactor" ask).
    const bboxDragRef = useRef<{ corner: 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w'; startX: number; startY: number; startBbox: {minX: number, maxX: number, minY: number, maxY: number} } | null>(null);
    const bboxOriginalRingsRef = useRef<Record<ShapeId, ShapeRings>>({});
    // BUG FIX ("more such performance pitfalls... refactor them as well" -- same audit that found
    // the zoom/viewBoxCenter issue): `setBboxDragPreview` used to be called on every mousemove
    // pixel during a bbox corner/edge resize drag (`useTransformHandles.ts`'s `processBboxDrag`,
    // called from a hook invoked inline in THIS component's body) -- since `bboxDragPreview` is
    // local state OWNED by this component, that forced the exact same whole-tree re-render on
    // every drag pixel that `zoom` did on every joystick tick. `processBboxDrag` now writes the
    // live preview into `bboxDragPreviewRef` (no re-render) and pushes it straight into the SVG
    // DOM via `updateBboxOverlayDom` -- the exact same zero-React-render technique this file's
    // rotate/skew handles already used (see that function's own header comment: a React-state
    // version of THEIR live preview was tried first and "made the whole (huge) P_Shapes tree
    // re-render on every mousemove during the drag, slow enough that the browser stopped
    // responding"). `setBboxDragPreview`/`bboxDragPreview` state stays in place ONLY for the
    // buffer-handle drag's own preview, which is backend-round-trip-throttled to ~5x/sec (see
    // `maybeFetchBufferPreview`) -- two orders of magnitude below a raw mousemove/rAF rate, so a
    // real re-render there isn't the same problem.
    const bboxDragPreviewRef = useRef<{minX: number, maxX: number, minY: number, maxY: number} | null>(null);
    const [bboxDragPreview, setBboxDragPreview] = useState<{minX: number, maxX: number, minY: number, maxY: number} | null>(null);
    // Rotate/skew/buffer handles (top-edge, see BoundingBoxOverlay) — separate drag state from
    // the corner-resize one above, since these apply a per-shape transform (angle/skew/distance)
    // rather than a bbox-relative scale.
    const transformDragRef = useRef<{ kind: 'rotate' | 'skew' | 'buffer'; startX: number; startY: number; centerX: number; centerY: number } | null>(null);
    const transformOriginalRingsRef = useRef<Record<ShapeId, ShapeRings>>({});
    // pivotRafIdRef/pivotLastMouseEventRef/bboxRafIdRef/bboxLastMouseEventRef/transformRafIdRef/
    // transformLastMouseEventRef moved INTO useTransformHandles.ts itself (ROADMAP.md's
    // "continue the P_Shapes refactor" ask) -- they were only ever read by that hook's own rAF-
    // throttled drag-move handlers, never by anything else in this file, so threading them through
    // as external args was pure boilerplate with no actual sharing behind it.
    const [activeTransformHandle, setActiveTransformHandle] = useState<'rotate' | 'skew' | 'buffer' | null>(null);
    // handleBufferSelected is defined later (useCallback, depends on selectedShapeIds/shapes) —
    // the bbox-drag effect below is registered once and doesn't re-run on every selection
    // change, so it must call through a ref kept in sync with the latest version rather than
    // closing over a possibly-stale one directly.
    const handleBufferSelectedRef = useRef<((distance: number) => void) | null>(null);
    // Same reasoning as handleBufferSelectedRef, for rebuildModuleShapeWithOp (defined later,
    // depends on shapesDataForPattern) — called from the same long-lived bbox/rotate/skew-drag
    // finalize effect.
    const rebuildModuleShapeWithOpRef = useRef<((id: ShapeId, operation: 'rotate' | 'scale' | 'skew', params: Record<string, unknown>) => void) | null>(null);
    // ROADMAP ("dont auto open tha lattice panel"): defaulted to 'lattice' as a dev convenience --
    // now starts on 'props' like a fresh session with nothing special selected should.
    const [activeTab, setActiveTab] = useState('props'); // 'props', 'text', 'smart', 'module', 'lattice', 'pattern'
    // Image-layer editor's own tab strip, mirroring the shapes editor's activeTab above --
    // ROADMAP image-layer reorganization (task-bar-left/tabbed-panels-right, same as shapes).
    const [activeImageTab, setActiveImageTab] = useState<'image' | 'filters' | 'services'>('image');
    const [latticePanelCollapsed, setLatticePanelCollapsed] = useState<boolean>(false);
    const [latticeElementType, setLatticeElementType] = useState<'Square' | 'Hexagon' | 'Triangle' | 'Cairo Pentagon' | 'Octa-Square: Octagon' | 'Octa-Square: Square' | ''>('Square');
    const [latticeElementParams, setLatticeElementParams] = useState<Record<string, any>>({});
    // One-shot request to pre-select a lattice type (+ args) in LatticeElementForm, e.g. from
    // Detect Pattern's "Use this candidate" action -- see handleUseDetectedCandidate below.
    const [pendingLatticeSelection, setPendingLatticeSelection] = useState<{ name: string; args?: Record<string, unknown> } | null>(null);
    // Target shapes layer for the next lattice insert triggered by "Use this candidate" (Detect
    // Pattern), set from ImageFiltersPanel's target-layer picker. A ref (not state) since it's
    // read from inside handleInsertCenterElementCb/handleInsertLatticeCb, which intentionally
    // stay stable (empty deps) -- consumed and cleared the moment an insert actually happens, so
    // it never leaks into an unrelated, later lattice insert done through the normal panel UI.
    const candidateInsertTargetLayerIdRef = useRef<string | undefined>(undefined);
    const [preGeneratedLattices, setPreGeneratedLattices] = useState<Record<string, { polygons: number[][][][]; centered_index: number }>>({});
    /** Grouped dumb shapes whose parts should all move together on body-drag */
    const [unlockedGroupIds, setUnlockedGroupIds] = useState<Set<ShapeId>>(new Set());
    const unlockedGroupIdsRef = useRef<Set<ShapeId>>(new Set());
    const shapeInstanceRef = useRef<SvgPolygon | null>(currentShape);
    const draggingPoints = { current: false };
    const draggingBodyRef = useRef(false);
    const lastBodyCoordsRef = useRef<Point | null>(null);
    /** Pre-body-drag snapshot of shape rings, taken once at drag start — used so undo restores
     *  the true pre-drag geometry instead of aliasing the same live-mutated shapeInstance. */
    const bodyDragOriginalRingsRef = useRef<Record<ShapeId, ShapeRings>>({});
    const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
    /** Tracks selectVertices without stale closure issues in event handlers */
    const selectVerticesRef = useRef(selectVertices);
    /** Pre-vertex-drag snapshot of shape points for state finalization */
    const preVertexDragSnapshotRef = useRef<Record<ShapeId, ShapeRings>>({});
    /** Maps each SVG polygon node → its current owning ShapeId, updated on merge/ungroup. */
    const elementToShapeIdRef = useRef<WeakMap<object, ShapeId>>(new WeakMap());
    /** Refs to current shapes/selection so drawing handlers can read them without re-registering.
     *
     *  eslint-disable-next-line exhaustive-deps audit note (applies to every such comment in this
     *  file below): most of P_Shapes.tsx's drawing-tool useEffects intentionally omit helper
     *  functions like createShapes/performHoleSubtraction/deleteShapes/updateShapes/
     *  handleCopySelected from their dependency arrays — including them would tear down and
     *  re-attach the effect's mouse-event listeners on every render (these functions are
     *  redefined every render), which for a long-lived drag/click listener risks dropping an
     *  in-progress interaction. This is safe ONLY because every one of those functions reads
     *  mutable state via a ref (shapesRef.current, not `shapes`) or a functional setState updater
     *  (setShapes(prev => ...), never the outer `shapes` by value) — so a stale closure over an
     *  old render's version of the function still behaves identically to a fresh one. Verified
     *  this holds for each function actually used this way; deleteShapes was the one exception
     *  found (read `shapes[id]` directly) and was fixed to use shapesRef instead. If you add a new
     *  helper to this list, it must follow the same ref/functional-setState-only rule or it will
     *  reintroduce real stale-closure bugs. */
    const shapesRef = useRef<ShapesDict>({});

    // rotCenterMode/customRotCenter/skewPivot moved into editorStore.ts (TransformSlice) --
    // ROADMAP.md's "continue the P_Shapes refactor" ask, "Step 5" of the ongoing Zustand
    // migration (see that file's own header comment). Deletes 3 refs + 1 mirror effect that
    // existed purely so useTransformHandles.ts's long-lived drag effect could read the latest
    // value without itself re-registering -- exactly the stale-closure problem `getState()`
    // already solves for every other migrated piece of state.
    const rotCenterMode = useEditorStore(s => s.rotCenterMode);
    const setRotCenterMode = useEditorStore(s => s.setRotCenterMode);
    const customRotCenter = useEditorStore(s => s.customRotCenter);
    const setCustomRotCenter = useEditorStore(s => s.setCustomRotCenter);
    const skewPivot = useEditorStore(s => s.skewPivot);
    const setSkewPivot = useEditorStore(s => s.setSkewPivot);
    const resolvedSkewPivotRef = useRef<[number, number] | null>(null);
    const resolvedRotatePivotRef = useRef<[number, number] | null>(null);
    // Which pivot marker (if any) is currently being dragged — separate from transformDragRef,
    // which drives the rotate/skew angle itself.
    const pivotDragRef = useRef<{ kind: 'rotate' | 'skew' } | null>(null);
    const pivotDragLastPosRef = useRef<[number, number] | null>(null);
    // ROADMAP: "continue refactoring P_Shapes into smaller components" -- extracted verbatim into
    // hooks/useCanvasPointPick.ts (both click-to-pick-a-canvas-point effects shared the identical
    // CTM-inverse mechanism, just for different consumers).
    const { pickingRotCenter, onStartPickCenter, onStartAnchorPick, onCancelAnchorPick } =
        useCanvasPointPick(drawInstance, drawingAreaRef, setCustomRotCenter);
    // Draggable anchor/vanishing_point/concentric_offset markers for the currently-open
    // SmartShapeForm (insert or update mode) — reported up via onOffsetMarkersChange, rendered
    // by OffsetPointsOverlay. null when the form is closed or the shape has none of the triples.
    const [offsetMarkers, setOffsetMarkers] = useState<OffsetMarker[] | null>(null);
    // Draggable cut-line handles for the currently-open SmartShapeForm in 'update' mode (ROADMAP
    // 0.3) — reported up via onCutMarkersChange, rendered by CutOverlay. null when the form is
    // closed, editing an insert (not an already-placed shape), or the shape has < 2 cut boundaries.
    const [cutMarkers, setCutMarkers] = useState<CutMarker[] | null>(null);
    // Draggable ring-radius handles + "+" add-cut/add-ring buttons for the currently-open
    // SmartShapeForm in 'update' mode (ROADMAP 0.3, "improved handles" remaining pieces) —
    // reported up via onRingMarkersChange/onAddMarkersChange, rendered by RingHandleOverlay. null
    // under the same conditions as cutMarkers above (form closed, insert mode, or arg not present).
    const [ringMarkers, setRingMarkers] = useState<RingMarker[] | null>(null);
    const [addMarkers, setAddMarkers] = useState<AddMarker[] | null>(null);
    // Draggable curvature handle for the currently-open LatticeElementForm — reported up via
    // onCurvatureHandleChange, rendered by CurvatureHandleOverlay. null when the form is closed,
    // the lattice type has no curvature param, auto_curvature is on, or nothing's built yet.
    const [curvatureHandle, setCurvatureHandle] = useState<CurvatureHandle | null>(null);
    const tipCacheRef = useRef({
        lastOpts: "",
        prepared: { tipPoints: [] as Point[], lut: [] as any[] }
    });
    // sendSvgToBackend/deleteSvgsFromBackend/discardCreatedShapes -- extracted into
    // hooks/useShapeBackendSync.ts (already treated as injectable deps by every consumer below).
    const { sendSvgToBackend, deleteSvgsFromBackend, discardCreatedShapes } = useShapeBackendSync();

    // Selection hit-testing + commit -- extracted into Selection/useShapeSelection.ts.
    const { selectShapes, selectShapesLocally } = useShapeSelection({
        shapesRef, selectVerticesRef, setSelectedShapeIds,
    });

    // Three small, related tab/tool effects (auto-pan while an insert tab is open + restore on
    // leaving it, clear ghost preview on tab change, auto-open Props on a single module/line/
    // smart-shape selection) -- extracted into SidePanel/useSidePanelTabEffects.ts.
    useSidePanelTabEffects({
        activeTab, setActiveTab, shapeType, setShapeType, selectedShapeIds, shapes,
        setGhostPolygons, setGhostColors, setGhostTextPathD,
    });

    // Prefetch smart shape data on mount so panels open instantly -- extracted into
    // hooks/usePrefetchAppData.ts.
    usePrefetchAppData(
        setPreloadedShapesData, setPreloadedRandomizersData, setPreloadedWiggleDefaults,
        setPreloadedLatticesData, setPreGeneratedLattices, setApiError,
    );

    // Keep refs in sync so drawing-handler closures can read current values without re-registering
    useEffect(() => { linePenOptionsRef.current = linePenOptions; }, [linePenOptions]);
    useEffect(() => { shapesRef.current = shapes; }, [shapes]);
    useEffect(() => { unlockedGroupIdsRef.current = unlockedGroupIds; }, [unlockedGroupIds]);
    useEffect(() => { selectVerticesRef.current = selectVertices; }, [selectVertices]);

    // Two small lattice-panel effects (load pre-generated lattice data on type change,
    // auto-collapse the panel when a multi-selection opens another panel) -- extracted into
    // LatticePattern/useLatticePanelEffects.ts.
    useLatticePanelEffects({
        latticeElementType, preGeneratedLattices, setLatticeElementParams,
        selectedShapeIds, setLatticePanelCollapsed,
    });

    // Default rotation center on selection change + clear selection on layer switch --
    // extracted into Selection/useSelectionDependentResets.ts.
    useSelectionDependentResets({
        selectedShapeIds, setRotCenterMode, uniActiveId, setSelectedShapeIds,
    });

    // Both now real store actions (editorStore.ts) -- these were plain closures that only ever
    // touched undoStack/redoStack, so they moved wholesale instead of staying as pass-through
    // wrappers. Bound to local consts so the ~30 existing call sites below didn't need touching.
    const pushUndoableAction = useEditorStore(s => s.pushUndoableAction);
    const cleanRedoStack = useEditorStore(s => s.cleanRedoStack);

    // Color Fill tool state mirrored into refs -- the delegated canvas click handler below is
    // registered in a `useEffect` that only runs once (`[svgIsReady]`), so it needs fresh reads
    // of anything that changes over time via a ref rather than closing over the render-time
    // value directly (same reasoning as `uniActiveIdRef`/`deleteShapesRef` elsewhere in this
    // file). `applyStyleToIdsRef` is assigned right where `applyStyleToIds` itself is defined,
    // much later in this component (needs `shapes` in scope) -- safe because, like
    // `deleteShapesRef`, it's only ever invoked from a later user click, well after that
    // assignment has run at least once.
    const applyStyleToIdsRef = useRef<(ids: ShapeId[], patch: Partial<ShapeStyleOverride>) => void>(() => {});
    // Color Fill's click-to-paint, bound below (once applyColorFill/colorFillConfig are both in
    // scope) to a closure taking just the clicked shape id -- see useColorFillApply.ts.
    const applyColorFillRef = useRef<(id: ShapeId) => void>(() => {});
    // Double-click-to-focus (canvas click effect below only re-registers on `svgIsReady`, so it
    // can't close over `fitToShapes` directly without going stale) -- same ref-sync convention as
    // `applyStyleToIdsRef` above.
    const fitToShapesRef = useRef<(explicitIds?: string[]) => void>(() => {});

    // addHoverListeners/fadeOutAndRemove/isShapeExemptFromSubtractErase -- extracted into
    // VectorShape/useShapeHoverFadeGuards.ts (none of the three actually needed their old
    // scattered textual positions, despite sitting next to performHoleSubtraction, which does).
    const { addHoverListeners, fadeOutAndRemove, isShapeExemptFromSubtractErase } = useShapeHoverFadeGuards({
        elementToShapeIdRef, hiddenShapeIdsRef,
    });

    const tryAutoMergeNewShape = useAutoMergeNewShape({
        shapesRef, hiddenShapeIdsRef, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners,
    });

    // deleteShapes itself is defined ~1300 lines below (it needs several pieces of state/
    // handlers not introduced yet at this point in the component body) — this ref lets
    // createShapes' own undo closure call the real, current deleteShapes without needing to
    // relocate either definition. Kept fresh by a plain assignment right where deleteShapes is
    // itself defined (`deleteShapesRef.current = deleteShapes`), safe because it's only ever
    // actually invoked later, from a user-triggered undo, well after the component's first
    // render has finished and every top-level const in this function body is bound.
    const deleteShapesRef = useRef<(ids: ShapeId[], originType?: OriginType) => void>(() => {});

    // ROADMAP 45: "apply to future dumb/smart/module shapes" persistent-default-store, set via the
    // Style panel's "apply to future" checkboxes -- ROADMAP follow-up ("persisting the
    // future-default across app restarts"): now localStorage-backed (SidePanel/futureStyleDefaults.ts),
    // same convention as the smart/simple-shape favorites modules, instead of resetting every
    // reload. Ref-mirrored for the same reason every other non-Zustand piece of state createShapes
    // reads is mirrored: createShapes is a stable closure that must read the CURRENT value at call time.
    const [defaultStyleByClass, setDefaultStyleByClassState] = useState<DefaultStyleByClass>(() => getFutureStyleDefaults());
    const defaultStyleByClassRef = useRef(defaultStyleByClass);
    defaultStyleByClassRef.current = defaultStyleByClass;
    const setFutureStyleDefault = (classes: Array<'dumb' | 'smart' | 'module'>, patch: Partial<ShapeStyleOverride>) => {
        setDefaultStyleByClassState(prev => {
            const next = { ...prev };
            for (const c of classes) next[c] = { ...next[c], ...patch };
            persistFutureStyleDefaults(next);
            return next;
        });
    };

    const createShapes = useCreateShapes({
        shapesRef, getActiveContainer, uniActiveIdRef, autoMergeOnDrawRef, addHoverListeners,
        sendSvgToBackend, setShapes, setCurrentShape,
        deleteShapesRef, discardCreatedShapes, tryAutoMergeNewShape, selectShapesLocally,
        defaultStyleByClassRef,
    });

    const stopDrawing = (_shapeInstance2: SvgPolygon | null) => {
        const shapeInstance = shapeInstanceRef.current;
        console.warn("Stopping drawing for shapeInstance:", shapeInstance);
        if (shapeInstance) {
            console.log("Stopping shape drawing:", shapeInstance);
            shapeInstance.draw('done');
            shapeInstance.draw('stop');
            (shapeInstance.node as unknown as Element).remove();
            setCurrentShape(null);
        }
    };

    const endClickPolygon = (e: React.MouseEvent) => {
        if (currentShape) {
            createShapes(e.nativeEvent as MouseEvent, [{ shapeInstance: currentShape, shapeClass: "dumb-shape", id: '', labelBase: 'Click' }], 'action', undefined, true);
            const nextPoly = drawInstance.current!.polygon() as unknown as SvgPolygon;
            nextPoly.node.classList.add('click-poly');
            setCurrentShape(nextPoly);
        }
    };

    // Initialisierung & Enter-Key Listener
    useEffect(() => {
        if (drawingAreaRef.current && !drawInstance.current) {
            drawInstance.current = SVG().addTo(drawingAreaRef.current).size('100%', '100%').viewbox(-5000, -5000, 10000, 10000);
            setSvgIsReady(true);
        }
    }, []);

    // Track cursor position in SVG coordinates -- extracted to hooks/useCursorPositionDisplay.ts
    // (ROADMAP: "continue refactoring P_Shapes into smaller components").
    useCursorPositionDisplay(drawingAreaRef, drawInstance, cursorPosRef);

    // Shapes-layer SVG group lifecycle (create/remove, color/opacity sync, visibility, active
    // marking) -- extracted to useShapesLayerGroups (components/P_Shapes/LayerList/).
    useShapesLayerGroups(shapeLayerGroupsRef, drawInstance, svgIsReady, uniLayers, uniActiveId);

    // ROADMAP 45 "which color wins?" resolution -- extracted to
    // LayerList/useLayerColorPriorityResolution.ts (ROADMAP: "continue refactoring P_Shapes into
    // smaller components"), living alongside useShapesLayerGroups.ts (the other half of this same
    // "shapes layer" concern).
    useLayerColorPriorityResolution(uniLayers, shapes);

    // Delegated hover/click — ONE listener set on the SVG root instead of 3 per shape.
    // Extracted to useShapeHoverAndClick (components/P_Shapes/Selection/).
    useShapeHoverAndClick(
        drawInstance, svgIsReady, elementToShapeIdRef, shapesRef, setHoveredShapeId,
        selectShapes, applyColorFillRef, fitToShapesRef,
    );

    // Register keydown listener ONCE — delegates to ref so handler is never stale
    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            if (!isPageActiveRef.current) return;
            keyHandlerRef.current(e);
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, []);

    // Track mouse-over the drawing area (enables arrow-key movement) -- extracted to
    // hooks/useMouseOverDrawingArea.ts.
    const { ref: mouseOverDrawingArea, isOver: mouseOverDrawingAreaReactive } = useMouseOverDrawingArea(drawingAreaRef);

    // Grid background fill toggle -- extracted to CanvasGrid/useGridBackgroundFill.ts.
    useGridBackgroundFill(drawInstance, showGrid);


    // Export shapes SVG screenshot to localStorage -- extracted to
    // hooks/useShapesScreenshotExport.ts (ROADMAP: "continue refactoring P_Shapes into smaller
    // components").
    useShapesScreenshotExport(drawInstance, svgIsReady, shapes);

    // Add an analysis-tool result image as a new image layer. `matchSourceLayout`: color-score
    // output is pixel-for-pixel the same size as its source, so it reuses the source layer's
    // current svgW/svgH/position outright; a crop-to-tile result is intentionally SMALLER than
    // its source, so that reuse would stretch it to the wrong size/aspect -- it always gets a
    // fresh layout computed from its own natural dimensions instead.
    // Image-layer loading/creation -- extracted to useImageLoading.ts (ROADMAP.md's "continue
    // the P_Shapes refactor" ask). zoom/viewBoxCenter/shapesPerLayer read internally from
    // useEditorStore there rather than threaded in as args, since they're already Zustand-backed.
    const {
        addAnalysisImageLayer, addColorScoreLayer, addCroppedTileLayer, addEdgeExtendedLayer,
        imgLoadFromUrl, handleLoadImageFromEl, handleFitToLayer,
    } = useImageLoading({ activeImageLayer, uniLayers, setUniLayers, uniSetActive, imgPushAction, uniLoadFromImageEl });

    // Hover highlight / selection-glow / hidden-visibility / z-order-promotion effects --
    // extracted to useSelectionRendering (components/P_Shapes/Selection/).
    const promoteSelectedShapes = useSelectionRendering(shapes, hoveredShapeId, selectedShapeIds, hiddenShapeIds, shapesRef, drawInstance, shapeType, shapesInteractable, svgIsReady);

    // ShapesList's per-shape/all-shapes visibility + group-lock toggles -- extracted into
    // VectorShape/useShapeVisibilityToggles.ts.
    const { toggleGroupUnlock, toggleAllVisibility, toggleAllGroupLock, toggleShapeVisibility } = useShapeVisibilityToggles({
        shapes, hiddenShapeIds, setHiddenShapeIds, unlockedGroupIds, setUnlockedGroupIds,
    });

    // `.selected` class sync + pointer-events interactivity toggle -- extracted into
    // Selection/useSelectionRendering.ts alongside the hover/flash/visibility/z-order effects it
    // already owned.

    // Setup listeners to draw polygon by outline -- extracted to useOutlineVectorPathDrawing.
    // performPathSplit/performOpenAlongPath/performHoleSubtraction are all defined further below
    // in this component (each needs state/handlers not introduced yet at this point), so this
    // hook takes them ref-indirected — see useCreateShapes.ts's deleteShapesRef for the
    // established precedent/full reasoning. fadeOutAndRemove/isShapeExemptFromSubtractErase are
    // ALSO still ref-indirected here for consistency with the other three, even though (per
    // VectorShape/useShapeHoverFadeGuards.ts's own comment) neither actually needs to wait for
    // anything defined later. Each ref is kept fresh via a plain assignment right where the real
    // function is itself defined (or, for the hover/fade pair, right where the shared hook is
    // called).
    const performPathSplitRef = useRef<(shapeIds: ShapeId[], pathPoints: Point[]) => void | Promise<void>>(() => {});
    const performOpenAlongPathRef = useRef<(shapeIds: ShapeId[], pathPoints: Point[]) => void | Promise<void>>(() => {});
    const performHoleSubtractionRef = useRef<(shapeIds: ShapeId[], holePath: Point[]) => void | Promise<void>>(() => {});
    const fadeOutAndRemoveRef = useRef<(node: Element) => void>(() => {});
    const isShapeExemptFromSubtractEraseRef = useRef<(shapeId: ShapeId, shapeRecord: ShapeRecord) => boolean>(() => false);
    useOutlineVectorPathDrawing({
        drawingAreaRef, drawInstance, shapeType, substractMode, splitPathMode, shapesInteractable,
        isPanning, draggingBodyRef, draggingPoints, bboxDragRef, shapesRef,
        elementToShapeIdRef, selectShapes, stopDrawing, createShapes,
        performPathSplitRef, performOpenAlongPathRef, performHoleSubtractionRef, fadeOutAndRemoveRef,
        isShapeExemptFromSubtractEraseRef,
    });

    // Join Path tool (ROADMAP: "close gaps in vector paths... close the shape to create a polygon
    // again") -- extracted into VectorShape/useJoinPathTool.ts.
    const { firstPick: joinPathFirstPick, hoverPick: joinPathHoverPick } = useJoinPathTool({
        shapeType, isPanning, drawingAreaRef, drawInstance, getActiveContainer, shapesRef,
        elementToShapeIdRef, setShapes, addHoverListeners,
    });


    // Setup listeners to draw lines -- extracted to useLineBrushDrawing

    const updateShapes = (shapeUpdateArr: ShapeObjItem[], originType: OriginType = 'action') => {
        // ROADMAP ("Warning widgets... the 'modify' half"): `updateShapes` really is the single
        // choke point behind transform-handle commits, skeleton/simplify/densify ops, and style
        // apply (per its own comment on `updatedAt` below) -- so the "no single choke-point
        // function for modify exists" premise from that item's earlier scoping note doesn't hold;
        // only GEOMETRY changes matter here (a pure style/color edit doesn't affect a dependent
        // chain shape's rebuild), so this only fires when a shape's own rings actually differ from
        // what they were, using the same `findDependentModuleShapes` check delete already uses.
        // First draft, deliberately using the exact same `window.confirm` UX as the existing
        // delete-time warning (consistent, not a new pattern) -- known, accepted trade-off: unlike
        // delete (a rare, one-shot action), this can now fire on every geometry-changing commit
        // (each drag release) of a heavily-referenced shape, which may prove too naggy in practice
        // -- say the word if you want it throttled/downgraded to a dismissible toast instead.
        if (originType === 'action') {
            const changedIds = shapeUpdateArr
                .filter(u => {
                    const old = shapesRef.current[u.id];
                    return !!old && !ringsAreEqual(old.shapeInstance.rings, (u.shapeInstance as SvgShape).rings);
                })
                .map(u => u.id);
            if (changedIds.length > 0) {
                const dependents = findDependentModuleShapes(shapesRef.current, changedIds);
                if (dependents.length > 0) {
                    const names = dependents.map(d => d.label || d.id).join(', ');
                    const proceed = window.confirm(
                        `Editing this will affect ${dependents.length} shape${dependents.length > 1 ? 's' : ''} that depend${dependents.length > 1 ? '' : 's'} on it: ${names}.\n\n` +
                        `They won't change now, but the next time they're rebuilt (reroll, a transform-handle drag, or reloading the project) they may no longer match this shape's new geometry. Continue?`
                    );
                    if (!proceed) return;
                }
            }
        }
        const oldShapeArr: ShapeRecord[] = [];
        setShapes(oldShapes => {
            const newShapes = { ...oldShapes };
            shapeUpdateArr.forEach(shapeUpdate => {
                const { id, shapeInstance, shapeClass, label, origin, skeleton, styleOverride } = shapeUpdate;
                if (newShapes[id]) {
                    if (id in oldShapes) {
                        oldShapeArr.push(oldShapes[id]);
                    }
                    // Preserve every field this update didn't explicitly touch (label, origin,
                    // layerId, ...) instead of reconstructing from scratch — the old version here
                    // silently dropped them, which is why a shape could lose its name after an
                    // update/undo even though only its geometry was meant to change.
                    newShapes[id] = {
                        ...newShapes[id],
                        id,
                        shapeInstance: shapeInstance as SvgShape,
                        shapeClass,
                        ...(label !== undefined ? { label } : {}),
                        ...(origin !== undefined ? { origin } : {}),
                        ...(skeleton !== undefined ? { skeleton } : {}),
                        ...(styleOverride !== undefined ? { styleOverride } : {}),
                        // ROADMAP: shape last-modified tracking -- `updateShapes` is the shared
                        // choke point behind transform-handle commits (rotate/scale/skew/buffer),
                        // skeleton/simplify/densify operations, and style apply/undo/redo, so
                        // touching it here covers all of those in one place rather than
                        // instrumenting each handler separately.
                        updatedAt: new Date().toISOString(),
                    };
                    // Re-sync the inline CSS onto the (possibly swapped) SVG node -- geometry
                    // updates create a new node whose inline style starts blank, so the override
                    // has to be re-applied here rather than relying on it "sticking" from before.
                    applyShapeStyleOverride(newShapes[id].shapeInstance.node as SVGElement, newShapes[id].styleOverride);
                }
            });
            sendSvgToBackend(shapeUpdateArr.map(({ id }) => newShapes[id]));
            return newShapes;
        });
        if (originType === 'action') {
            pushUndoableAction({
                label: 'UPDATE_SHAPES',
                undo: () => updateShapes(oldShapeArr, 'undo'),
                redo: () => updateShapes(shapeUpdateArr, 'redo'),
            });
        }
    };

    // handle drag
    useTransformHandles({
        selectedShapeIds, shapesInteractable, drawingAreaRef, drawInstance, shapes, shapesRef,
        elementToShapeIdRef, draggingPoints, draggingBodyRef, lastBodyCoordsRef,
        bodyDragOriginalRingsRef, preVertexDragSnapshotRef, transformDragRef, pivotDragRef,
        pivotDragLastPosRef, bboxDragRef,
        bboxDragPreviewRef, bboxOriginalRingsRef,
        transformOriginalRingsRef,
        resolvedRotatePivotRef, resolvedSkewPivotRef, rebuildModuleShapeWithOpRef,
        handleBufferSelectedRef, setGhostPolygons,
        setBboxDragPreview, setActiveTransformHandle, setShapes,
        updateShapes, sendSvgToBackend, ringsAreEqual,
    });

    // Pan and zoom -- extracted to usePanZoom (components/P_Shapes/ZoomTools/usePanZoom.ts)
    usePanZoom(drawingAreaRef, drawInstance);

    // fadeOutAndRemove itself now lives in useShapeHoverFadeGuards.ts (called above);
    // this ref just needs to stay fresh for useOutlineVectorPathDrawing's own ref-indirected call.
    fadeOutAndRemoveRef.current = fadeOutAndRemove;

    // Hole subtraction via backend -- extracted to VectorShape/usePerformHoleSubtraction.ts
    // (same sibling pattern as usePerformPathSplit/usePerformOpenAlongPath, just missed in that
    // earlier extraction pass).
    const performHoleSubtraction = usePerformHoleSubtraction({ shapesRef, setShapes });
    performHoleSubtractionRef.current = performHoleSubtraction;

    // Roadmap "Vector Path as a subtract shape actually splits a polygon" -- unlike
    // performHoleSubtraction (a polygon-vs-polygon boolean difference, cutting a hole), this
    // cuts each affected shape's polygon along the drawn line via /api/split-path (shapely.ops.
    // split server-side) and replaces the original shape with one new shape per resulting
    // piece. Called from the vector-path finalize branches below when substractMode (not
    // splitPathMode) is active -- an AREA split into closed polygon pieces.
    const performPathSplit = usePerformPathSplit({
        drawInstance, getActiveContainer, shapesRef, elementToShapeIdRef, setShapes,
        addHoverListeners,
    });
    performPathSplitRef.current = performPathSplit;

    // The actual "Split Path" tool deliverable: "opens" a closed polygon into one or more open
    // Vector Paths at the points a finalized Vector Path crosses its boundary, via
    // /api/open-along-path -- distinct from performPathSplit above (which does an area split,
    // and was what splitPathMode incorrectly shared before this was added). Called from the
    // vector-path finalize branches below when splitPathMode is active.
    const performOpenAlongPath = usePerformOpenAlongPath({
        drawInstance, getActiveContainer, shapesRef, elementToShapeIdRef, setShapes,
        addHoverListeners, snapToVerticesRef: splitPathSnapToVerticesRef,
    });
    performOpenAlongPathRef.current = performOpenAlongPath;

    // Eraser tool for shapes and vertices modes -- extracted to useEraserTool

    // isShapeExemptFromSubtractErase itself now lives in useShapeHoverFadeGuards.ts (called
    // earlier); this ref just needs to stay fresh for useOutlineVectorPathDrawing's ref-indirected call.
    isShapeExemptFromSubtractEraseRef.current = isShapeExemptFromSubtractErase;

    // Setup listeners to draw simple shapes -- extracted to useSimpleShapeDrawing
    useSimpleShapeDrawing({
        shapeType, drawingAreaRef, drawInstance, substractMode, nSegmentsDump, rotationDumb,
        dumbShapeTool, isPanning, draggingBodyRef, draggingPoints, shapesInteractable, shapesRef,
        isShapeExemptFromSubtractErase, performHoleSubtraction, createShapes, fadeOutAndRemove,
        toShapeClass, toDefaultLabel,
    });

    // Setup listeners to draw lines -- extracted to useLineBrushDrawing
    useLineBrushDrawing({
        shapeType, isPanning, substractMode, linePenOptions, shapesInteractable, drawingAreaRef,
        drawInstance, linePenOptionsRef, tipCacheRef, shapesRef, isShapeExemptFromSubtractErase,
        performHoleSubtraction, getActiveContainer, createShapes, setSelectedShapeIds,
    });

    // Eraser tool for shapes and vertices modes -- extracted to useEraserTool
    useEraserTool({
        shapeType, eraserMode, vertexRemovalRadius, drawingAreaRef, drawInstance, shapesRef,
        isShapeExemptFromSubtractErase, removeVerticesNearPoint, ringsAreEqual, isErasingRef,
        setShapes,
    });

    // Close-on-outside-click for the Brush menu -- the only toolbar dropdown still needing state
    // up here (its open/closed state also drives the brush-tip-preview overlay elsewhere in this
    // component). The other dropdowns (dumb-shape/selection/lattice-element) moved their own
    // open/closed state (and this same close-on-outside-click call) down into ShapeToolbar.tsx
    // itself (ROADMAP: "continue refactoring P_Shapes" -- nothing outside that one component ever
    // read them, so keeping them here just forced this ~3,300-line component to re-render on every
    // menu toggle for zero benefit).
    useCloseOnOutsideClick(brushMenuOpen, brushMenuRef, () => setBrushMenuOpen(false));

    // Fits to `explicitIds` if given (e.g. double-click-to-focus on one shape), else the current
    // selection if anything's selected, else falls back to every shape (postponed-roadmap ask,
    // picked up: previously always fit all shapes regardless of selection).
    // fitToShapes -- extracted into ZoomTools/useFitToShapes.ts.
    const fitToShapes = useFitToShapes({ isFontMode, activeFontLayer, shapes, selectedShapeIds, uniLayers });
    fitToShapesRef.current = fitToShapes;

    const {
        handleInsertLatticeAsDumbShapes, materializeLatticeCell, getLatticeCellForShapeId,
        handleLatticeUpdate, handleInsertCenterElementCb, handleInsertLatticeCb,
    } = useLatticeInsertion({
        drawInstance, getActiveContainer, getOrCreateShapeLayerGroup, shapesRef,
        latticeCellPositionsByShapeIdRef, latticeSymmetryByShapeIdRef,
        createShapes, setLastLatticeId, setLastLatticeCenterId,
        candidateInsertTargetLayerIdRef, setLatticeElementParams,
    });

    // ROADMAP: "continue refactoring P_Shapes into smaller components" -- extracted verbatim into
    // ChainModule/useChainShapePicker.ts (its only consumer is ChainModulesPanel's ShapeSelector).
    // Called here (after materializeLatticeCell exists) rather than up near the other picking
    // hooks, since it's a plain function argument now, not a closure capturing a later-declared
    // const like the original inline effect could get away with.
    const { onStartChainPicking, onChainHoverShape } = useChainShapePicker(
        drawInstance, drawingAreaRef, elementToShapeIdRef, latticeCellPositionsByShapeIdRef,
        shapesRef, materializeLatticeCell, setHoveredShapeId,
    );

    // deleteShapes/deleteVertices/clearAll -- extracted into VectorShape/useDeleteShapes.ts.
    const { deleteShapes, deleteVertices, clearAll } = useDeleteShapes({
        shapesRef, shapes, hoveredShapeId, setHoveredShapeId, setShapes, setSelectedShapeIds,
        setCurrentShape, sendSvgToBackend, updateShapes,
    });
    // Keep createShapes' undo closure calling the real, current deleteShapes — see
    // deleteShapesRef's own comment near createShapes' definition for why this indirection
    // exists instead of just referencing deleteShapes directly.
    deleteShapesRef.current = deleteShapes;

    // merge_shapes moved into useShapeBooleanOps.ts (VectorShape/) alongside substract_shapes/
    // union_shapes -- same Combination Tools feature area, ROADMAP.md's "continue the P_Shapes
    // refactor" ask.

    const ungroupShape = useUngroupShape({
        shapes, drawInstance, getActiveContainer, elementToShapeIdRef, setShapes,
        addHoverListeners,
    });

    const {
        substract_shapes, union_shapes, merge_shapes, handleCombination, handleCombinationHoverShape,
    } = useShapeBooleanOps({
        shapes, selectedShapeIds, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners, shapesRef, setHoveredShapeId,
    });

    const toggleSelectVertices = () => {
        setSelectVertices(prev => !prev);
    };
    const toggleShapesInteractable = () => {
        setShapesInteractable(prev => !prev);
    };

    const filteredShapes = useMemo(() => {
        return Object.fromEntries(
            selectedShapeIds
                .filter(([id]) => id in shapes)
                .map(([id]) => [id, shapes[id]])
        );
    }, [selectedShapeIds, shapes]);

    // Resolved rotate/skew pivots -- extracted into Transform/useResolvedPivots.ts.
    const { resolvedRotatePivot, resolvedSkewPivot } = useResolvedPivots(
        shapes, selectedShapeIds, resolvedRotatePivotRef, resolvedSkewPivotRef,
    );

    // BoundingBoxOverlay's drag-finalize handlers -- extracted into Transform/useBboxDragHandlers.ts.
    const bboxDragHandlers = useBboxDragHandlers({
        selectedShapeIds, shapes, setShapes, sendSvgToBackend, bboxDragRef, bboxOriginalRingsRef,
        setBboxDragPreview, transformOriginalRingsRef, transformDragRef, setActiveTransformHandle,
        pivotDragRef, pivotDragLastPosRef, resolvedRotatePivot, resolvedSkewPivot,
    });

    // ROADMAP: ongoing "P_Shapes can shrink again" -- these 7 derived-data selectors moved to
    // useShapesDerivedData.ts (shared hooks/, since they're consumed by three different category
    // folders: LatticePattern's CreatePatternPanel, ChainModule's ChainModulesPanel, and
    // LayerList's UnifiedLayersPanel).
    const {
        allShapesAcrossLayers, shapeCountByLayerId, shapeEntries, shapesLayerOptions,
        imageLayerOptions, shapesDataForPattern, loadedShapeEntries,
    } = useShapesDerivedData(shapesPerLayer, uniLayers);

    // Layer-names-registry publish -- extracted into LayerList/useLayerNamesRegistryPublish.ts.
    useLayerNamesRegistryPublish(shapesLayerOptions, uniLayers);

    // shapes is already scoped to the active layer — no filter needed
    const activeLayerShapes = shapes;

    const {
        selectAndZoomToGlyph,
        useDefaultGlyphAsVariant,
        composeAccentedGlyph,
        composableAccentedUnicodes,
        applyPendingBaseFont,
        applyVariantVisibility,
        selectGlyphVariant,
        addGlyphVariant,
        deleteGlyphVariant,
        toggleGlyphStyleAxis,
        setGlyphVariantWeight,
        setGlyphVariantFollowsMetrics,
        setGlyphVariantStyle,
        setGlyphPairRule,
        setGlyphPairRandomization,
        assignSelectedShapesToActiveVariant,
        importCandidates,
        importShapeIntoGlyph,
        fontFallbackGeometry,
        activeVariantRingsByUnicode,
        fontLayerOptionsForTextTool,
        layoutFontLayerText,
    } = useFontCreator({
        activeFontLayer, isFontMode, shapes, shapesPerLayer, uniLayers, uniUpdateLayerProps,
        setShapes, deleteShapesRef, getOrCreateShapeLayerGroup, shapesDataForPattern,
        elementToShapeIdRef, setZoom, setViewBoxCenter, selectedShapeIds, setPendingBaseFont,
    });

    // handleCombination/handleCombinationHoverShape moved into useShapeBooleanOps.ts (VectorShape/)
    // -- co-located with the merge/union/subtract ops they dispatch to / drive hover for.

    // handleLatticeUpdate/handleInsertCenterElementCb/handleInsertLatticeCb moved into
    // useLatticeInsertion.ts (LatticePattern/) -- thin wrappers over that hook's own
    // handleInsertLatticeAsDumbShapes + the candidateInsertTargetLayerIdRef it now shares with
    // useStencilDetection.ts, so they belong with the rest of that hook's lattice-insertion logic.

    // undoLast/redoLast moved into editorStore.ts as real store actions -- they only ever touched
    // undoStack/redoStack, same reasoning as pushUndoableAction/cleanRedoStack before them.
    const storeUndoLast = useEditorStore(s => s.undoLast);
    const storeRedoLast = useEditorStore(s => s.redoLast);
    const undoLast = (_e: KeyboardEvent | React.MouseEvent) => storeUndoLast();
    const redoLast = (_e: KeyboardEvent | React.MouseEvent) => storeRedoLast();

    // Render ghost polygons/path imperatively inside the main SVG (always on top by DOM order).
    // `zoom` is unused inside the hook itself (see its own header comment) -- a getState()
    // snapshot is passed only because the prop still exists on its args type.
    useGhostPreviewOverlay({ drawInstance, ghostGroupRef, ghostPolygons, ghostColors, ghostTextPathD, viewBoxCenter, zoom: useEditorStore.getState().zoom });

    const renameShape = (id: string, newLabel: string) => {
        setShapes(prev => ({ ...prev, [id]: { ...prev[id], label: newLabel, updatedAt: new Date().toISOString() } }));
    };

    const { insertSmartShape, updateSmartShape } = useSmartShapeInsertion({
        shapes, selectedShapeIds, drawInstance, getActiveContainer, shapeLayerGroupsRef,
        shapesRef, uniActiveIdRef, elementToShapeIdRef, setShapes, setGhostPolygons,
        addHoverListeners, createShapes, viewBoxCenter,
    });

    // Phase 4 (per-polygon color/optimization architecture) -- "Explode" a grouped (meld:false)
    // smart shape into one leaf per value of its first grouping axis. See useGroupExplode.ts.
    const { explodeShape } = useGroupExplode({
        shapes, drawInstance, getActiveContainer, elementToShapeIdRef, setShapes, addHoverListeners,
    });

    // Phase 5 (per-polygon color/optimization architecture) -- apply/update a per-group-key color
    // rule on a grouped shape. See useGroupColorRule.ts.
    const { applyGroupColorRule } = useGroupColorRule({
        shapes, getActiveContainer, elementToShapeIdRef, setShapes, addHoverListeners,
    });

    // Shape-conversion family (copy/convert smart<->dumb, path<->polygon, polygon->smart-ngon) --
    // extracted to useShapeConversion.ts (ROADMAP.md's "continue the P_Shapes refactor" ask).
    // Called here (not earlier) since it needs `updateSmartShape` from the hook right above.
    const {
        copyAsDumb, convertToDumb, convertPathPolygonEligible, convertPathPolygon,
        convertToSmartNgonEligible, convertToSmartNgon,
    } = useShapeConversion({
        shapes, selectedShapeIds, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners, deleteShapes, createShapes, discardCreatedShapes,
        updateSmartShape,
    });

    /** Turns the JSON from /api/image/infer-stencil-layers into real shapes: one merged shape
     *  per color layer, filled with that layer's hex_color, positioned/scaled to match the source
     *  image layer's current svgX/svgY/svgW/svgH placement on the canvas.
     *  Holes: the pipeline now emits `parent_id` on every `is_hole` polygon (the polygon_id of its
     *  direct-parent contour, from OpenCV's RETR_TREE hierarchy) -- exteriors are turned into rings
     *  first, then each hole polygon is nested under the ring whose polygon_id it references. A
     *  hole whose parent_id doesn't match any exterior in this layer (e.g. the parent contour got
     *  filtered out by the pipeline's min-area safeguard) is dropped rather than guessed at. */
    const { insertStencilLayers, handleUseDetectedCandidate } = useStencilDetection({
        drawInstance, getActiveContainer, getOrCreateShapeLayerGroup, shapesRef, uniActiveIdRef,
        createShapes, candidateInsertTargetLayerIdRef, setPendingLatticeSelection, setActiveTab,
        uniSetActive,
    });

    // ROADMAP: preview-before-insert for Extract Stencil Layers, generalized to every generation
    // (not just when a Detail Map was used) -- holds the pending result between "Extract Stencil
    // Layers" and the explicit "Insert into Layer" click, rendered on canvas via
    // StencilPreviewOverlay. Cleared on insert, on discard, or when a fresh generation replaces it.
    const [stencilPreview, setStencilPreview] = useState<{ layer: ImageLayerEntry; data: StencilResult } | null>(null);

    /** Per-cell seed reuse (ROADMAP 2.46): clone a face element's own origin recipe for one
     *  generated cell, folding in the actual seed the backend used for that cell so the geometry
     *  is reproducible if the ungrouped shape is later re-edited/rebuilt. 'smart' shapes carry
     *  their seed as an ordinary generator arg (`args.seed`, consumed by each smart_shapes
     *  function's own `np.random.seed(seed)` call — see func_interface's auto-generated 'seed'
     *  param); 'module' chains have no such field on ShapeModuleData/ChainNodeData today, so it's
     *  folded into the chain node's new root-only `seed` field instead (mirrors ShapeModule's own
     *  `seed` constructor param — see `_chain_node_to_module_data`/`_shape_module_data_to_py` in
     *  api.py). Returns undefined when there's no source origin to clone from (e.g. the original
     *  face-element shape was since deleted) or nothing to reproduce (seed is null/undefined —
     *  a static/non-random face element). */
    const { insertPatternGrouped } = usePatternInsertion({
        drawInstance, getActiveContainer, shapeLayerGroupsRef, shapesRef, uniActiveIdRef,
        createShapes, setGhostPolygons,
    });

    /** Call the backend to create a pattern and insert the result as shapes.
     *  If cachedPolygons is provided (preview was current), skips the API call entirely. */
    const handleCreatePattern = useCreatePatternHandler({
        setCreatePatternRunning, setCreatePatternError, imageLayerOptions, activeImageLayer,
        latticeCellPositionsByShapeIdRef, shapesDataForPattern, insertSmartShape,
        insertPatternGrouped, uniUpdateLayerProps,
    });

    /** Insert a text shape converted from opentype.js path data. */
    const { insertTextShape } = useTextShapeInsertion({
        shapes, drawInstance, getActiveContainer, shapesRef, viewBoxCenter, setShapes,
        setGhostTextPathD, createShapes,
    });

    /** Apply-to-selection primitives (applyTransformToSelected/applyRingsMapToShapes) plus the
     *  clipboard-copy handler — extracted into useShapeTransformApply.ts (VectorShape category). */
    const { applyTransformToSelected, applyRingsMapToShapes, handleCopySelected } = useShapeTransformApply({
        shapes, selectedShapeIds, setShapes, sendSvgToBackend, updateShapes,
    });

    const {
        handleCutSelected, handleRotateSelected, handleScaleSelected, handleSkewSelected,
        handleBufferSelected, handleSimplifySelected, handleAddSkeletonToSelected,
        handleRemoveCollinear, handleDensifyPolygon, handleDensifySmart,
    } = useShapeOperationHandlers({
        shapes, selectedShapeIds, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, sendSvgToBackend, addHoverListeners, rotCenterMode, customRotCenter,
        applyTransformToSelected, applyRingsMapToShapes, deleteShapes, handleCopySelected,
        updateShapes,
    });
    useEffect(() => { handleBufferSelectedRef.current = handleBufferSelected; }, [handleBufferSelected]);

    const rerollSmartShape = useRerollSmartShape({
        shapes, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners,
        backendPolygonsToRings,
    });

    /**
     * Batch re-roll smart-shape inputs for a shape module.
     * Unlike rerollSmartShape (which creates a new ID), this updates shapes in-place
     * so the module chain's shape references remain valid and the preview auto-regenerates
     * when shapesFullData changes.
     */
    /** Baseline snapshot captured at the start of an Edit Line drag session -- lets a whole
     *  mousedown-to-mouseup slider drag collapse into a single undo entry (matching how bbox-handle
     *  resize/rotate already batches undo elsewhere), instead of one entry per tick. Set on the
     *  first preview call after a commit, cleared once that commit lands. */
    const lineDragBaselineRef = useRef<{ id: ShapeId; rings: ShapeRings; origin: ShapeOriginData } | null>(null);

    /** Cheap live-preview while dragging an Edit Line slider — just replots the shape from its
     *  stored skeleton with the in-progress params, no undo entry, no backend round-trip. Call
     *  handleCommitLineParams on drag end (pointer up) to actually persist the change. */
    const handlePreviewLineParams = useCallback((newParams: LinePenOptions) => {
        if (selectedShapeIds.length !== 1) return;
        const id = selectedShapeIds[0][0];
        const shape = shapesRef.current[id];
        if (!shape || !shape.skeleton || shape.origin?.type !== 'line') return;
        if (!lineDragBaselineRef.current || lineDragBaselineRef.current.id !== id) {
            lineDragBaselineRef.current = { id, rings: cloneRings(shape.shapeInstance.rings), origin: shape.origin };
        }
        const polyPts = drawStyledLine(shape.skeleton.path, shape.skeleton.timestamps, newParams, tipCacheRef);
        const newRings: ShapeRings = polyPts.map(pts => ({ exterior: pts, holes: [] as Point[][] }));
        shape.shapeInstance.plot(newRings);
    }, [selectedShapeIds]);

    /** Re-render the selected draw-brush shape's polygon from its stored skeleton (raw drag path +
     *  timestamps) using new pen params — an in-place geometry update, not a new shape/id, since
     *  the underlying stroke topology is unchanged. Applies the same buffer(0)/unary_union/smooth
     *  cleanup the original draw-a-line flow (finishDrawing) applies, via the same
     *  /api/line/post-process round-trip, since regenerating from the stored skeleton deserves the
     *  same treatment. Undo-tracked as a single entry against the drag-session baseline captured by
     *  handlePreviewLineParams above (or the current state if called without a preceding preview,
     *  e.g. a plain click on a non-slider control). */
    const handleCommitLineParams = useCommitLineParams({
        selectedShapeIds, shapesRef, lineDragBaselineRef, tipCacheRef, setShapes,
        sendSvgToBackend,
    });

    const { handleModuleReroll, rebuildModuleShapeWithOp, updateModuleShape, insertModuleResult } = useModuleShapeHandlers({
        shapes, selectedShapeIds, shapesRef, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners, shapesDataForPattern, sendSvgToBackend, setLastModuleId,
    });
    useEffect(() => { rebuildModuleShapeWithOpRef.current = rebuildModuleShapeWithOp; }, [rebuildModuleShapeWithOp]);

    // Style-override application + "Background Element" toggle -- extracted to
    // useShapeStyling.ts (ROADMAP.md's "continue the P_Shapes refactor" ask). applyStyleToIdsRef
    // (assigned right below) stays in P_Shapes.tsx since the Color Fill tool's click handler,
    // defined EARLIER in this file, reads it via that ref-indirection -- only the function
    // bodies moved out, not that forward-reference mirror.
    const { applyStyleToIds, handleApplyStyle, handleToggleBackground } = useShapeStyling({
        shapes, selectedShapeIds, setShapes, updateShapes,
    });
    applyStyleToIdsRef.current = applyStyleToIds;

    // Color Fill tool: Simple/Dynamic resolution -- see useColorFillApply.ts for the full
    // design writeup (ungrouped-vs-grouped Dynamic Fill, why Border never touches groupColorRule).
    const { applyColorFill } = useColorFillApply({ shapes, applyStyleToIds, applyGroupColorRule });
    applyColorFillRef.current = (id) => { void applyColorFill(id, colorFillConfig); };

    const {
        buildProjectSnapshot, saveProjectToBackend, resetCanvasForNewOrOpenProject,
        restoreShapesIntoLayer, openProjectFromBackend,
    } = useProjectPersistence({
        uniLayersRef, setShapesPerLayer, setUniLayers, uniSetActive,
        uniAddImageLayer, uniAddFontLayer, uniAddShapesLayer, uniRemoveLayer, uniUpdateLayerProps,
        setSelectedShapeIds, getOrCreateShapeLayerGroup, createShapes, handleInsertLatticeAsDumbShapes,
        fitToShapesRef,
    });

    // Drag-to-resize the ShapesList/Layers split inside the LOWER AREA (see layersSplitPct's own
    // comment). A plain click (no real mouse movement between down/up) toggles between the
    // default 50/50 split and an "expanded" 85% for the Layers panel, satisfying "expand by
    // clicking on it or dragging it" with a single handle rather than two separate controls.
    // handleLayersSplitDragStart moved into useLayersSplitPane.ts (LayerList/) along with
    // layersSplitPct/lowerAreaRef -- fully self-contained UI splitter state.

    // Register the actual handlers into the store so App.tsx's File menu (which has no direct
    // access to this component's state) can trigger them.
    useEffect(() => {
        useEditorStore.getState().setFileMenuHandlers({
            onNew: (name, props) => {
                resetCanvasForNewOrOpenProject();
                const newId = crypto.randomUUID();
                useEditorStore.getState().setCurrentProject(newId, name);
                // resetCanvasForNewOrOpenProject's setUniLayers/setShapesPerLayer calls are plain
                // React state updates (uniLayers in particular has no Zustand getState() escape
                // hatch -- it's local useState in useUnifiedLayers()), so they aren't visible yet
                // in this same synchronous handler. Calling saveProjectToBackend() immediately
                // here would read buildProjectSnapshot's STALE pre-reset closure and silently
                // save the PREVIOUS project's layers/shapes under the new project id (confirmed
                // live via Playwright: a shape drawn in project A ended up saved into project B
                // this way). Deferring one tick lets the reset's re-render land first.
                if (props) void (async () => {
                    await new Promise(r => setTimeout(r, 0));
                    await saveProjectToBackend(name, newId, props);
                })();
            },
            onOpen: (projectId) => { void openProjectFromBackend(projectId); },
            onSave: () => {
                const { currentProjectId, currentProjectName } = useEditorStore.getState();
                void saveProjectToBackend(currentProjectName, currentProjectId ?? undefined);
            },
            onSaveAs: (name) => { void saveProjectToBackend(name, crypto.randomUUID()); },
        });
        return () => useEditorStore.getState().setFileMenuHandlers(null);
    }, [resetCanvasForNewOrOpenProject, openProjectFromBackend, saveProjectToBackend]);

    // Right-click context menu + Copy/Cut/Paste -- extracted into
    // Toolbar/useCanvasContextMenu.ts (shared by the Ctrl+C/X/V keyboard shortcuts below AND the
    // right-click context menu, so both entry points stay behind one implementation).
    const { contextMenu, setContextMenu, contextMenuRef, copySelectedShapes, cutSelectedShapes, pasteClipboardShapes } = useCanvasContextMenu({
        selectedShapeIds, shapes, setSelectedShapeIds, deleteShapes, createShapes, getActiveContainer, drawInstance,
    });

    // Right-click ambiguous-click disambiguation menu -- extracted into
    // Selection/useAmbiguousRightClick.ts. Checked FIRST in the SVG's own onContextMenu handler;
    // when it finds 2+ overlapping shape candidates near the click, it takes over (shows its own
    // dropdown) and the normal copy/cut/paste context menu opens afterward, at the same position,
    // only once a candidate is actually picked (see onResolved below).
    const { ambiguousMenu, ambiguousMenuRef, handlePossibleAmbiguousRightClick, previewCandidate, clearHighlight, pickCandidate } = useAmbiguousRightClick({
        elementToShapeIdRef, shapes, selectShapes,
        onResolved: (x, y) => setContextMenu({ x, y }),
    });

    // Update key handler ref each render — no stale closures, no dependency issues
    keyHandlerRef.current = (e: KeyboardEvent) => {
        // Ignore events fired inside input/textarea elements
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

        if (e.key === 'Enter' && currentShape) {
            createShapes(e, [{ shapeInstance: currentShape, shapeClass: "dumb-shape", id: '', labelBase: 'Click' }], 'action', undefined, true);
            const nextPoly = drawInstance.current!.polygon() as unknown as SvgPolygon;
            nextPoly.node.classList.add('click-poly');
            setCurrentShape(nextPoly);
        } else if (e.key === 'Delete' && e.shiftKey && selectVertices) {
            const hasSelectedVertices = selectedShapeIds.some(([,, indices]) => indices.length > 0);
            if (hasSelectedVertices) {
                deleteVertices(selectedShapeIds, 'action');
            }
        } else if (e.key === 'Delete') {
            // ROADMAP: "pressing Delete should remove the selected image" -- an image layer has
            // no separate shape-selection concept (isImageMode is exclusive with a shapes layer
            // being active), so Delete on an active image layer means the same thing the Layers
            // panel's own "Remove" button already does for it -- remove the whole layer.
            if (isImageMode && activeImageLayer) {
                uniRemoveLayer(activeImageLayer.id);
                setShapesPerLayer(prev => { const next = { ...prev }; delete next[activeImageLayer.id]; return next; });
                return;
            }
            const hasSelectedVertices = selectVertices && selectedShapeIds.some(([,, indices]) => indices.length > 0);
            if (hasSelectedVertices) {
                deleteVertices(selectedShapeIds, 'action');
            } else {
                deleteShapes(selectedShapeIds.map(([id]) => id), 'action');
            }
        } else if (e.key === 'Escape') {
            stopDrawing(currentShape);
            setSelectedShapeIds([]);
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') {
            e.preventDefault();
            setSelectedShapeIds(Object.entries(shapes)
                .filter(([, rec]) => !(rec.shapeInstance.node as Element).classList.contains('lattice-shape'))
                .map(([id]) => [id, [], []] as SelectedShapeEntry));
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
            e.preventDefault();
            undoLast(e);
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') {
            e.preventDefault();
            redoLast(e);
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC') {
            copySelectedShapes();
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyX') {
            cutSelectedShapes();
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyV') {
            pasteClipboardShapes();
        } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
            if (selectedShapeIds.length > 0 && mouseOverDrawingArea.current) {
                e.preventDefault();
                // Step size: 1% of the current visible area, scaled by modifiers
                const vbSize = 10000 / useEditorStore.getState().zoom;
                const baseStep = vbSize / 100;
                const step = (e.metaKey || e.ctrlKey) ? baseStep * 10
                           : e.shiftKey              ? baseStep * 0.1
                           : baseStep;
                const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
                const dy = e.key === 'ArrowUp'   ? -step : e.key === 'ArrowDown'  ? step : 0;
                applyTransformToSelected(pts => pts.map(([x, y]) => [x + dx, y + dy]));
            } else if (mouseOverDrawingArea.current) {
                // ROADMAP: "if the svg is focus[ed] the arrow keys shall pan around" -- only
                // when nothing's selected (arrow keys already nudge the selection above; panning
                // would conflict with that, same key, different meaning). Same modifier
                // convention as the nudge case (Ctrl/Cmd = 10x faster, Shift = 10x slower) --
                // panning moves the VIEW, so the shape under the cursor moves the opposite
                // direction from an arrow-key nudge, matching how dragging the canvas itself pans.
                e.preventDefault();
                const vbSize = 10000 / useEditorStore.getState().zoom;
                const baseStep = vbSize / 20;
                const step = (e.metaKey || e.ctrlKey) ? baseStep * 10
                           : e.shiftKey              ? baseStep * 0.1
                           : baseStep;
                const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
                const dy = e.key === 'ArrowUp'   ? -step : e.key === 'ArrowDown'  ? step : 0;
                const current = useEditorStore.getState().viewBoxCenter;
                setViewBoxCenter({ x: current.x + dx, y: current.y + dy });
            }
        }
    };

    return (
        <>
            {/* LEFT PANEL — narrow undo/redo bar (image mode) or drawing-tool icon toolbar
                (shapes mode) -- image mode's actual editing controls now live in the RIGHT
                PANEL's Image/Filters/Services tabs below, mirroring the shapes layout. */}
            {isImageMode ? (
                <div className="d-flex flex-column align-items-center bg-light border-end shadow-sm py-1" style={{ width: '2.75rem', flexShrink: 0 }}>
                    <button className="btn btn-sm btn-outline-secondary mb-1" onClick={imgUndo} disabled={imgUndoStack.length === 0}
                        title={imgUndoStack.length ? `Undo: ${formatActionLabel(imgUndoStack[imgUndoStack.length - 1]?.type)} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}>↩</button>
                    <button className="btn btn-sm btn-outline-secondary" onClick={imgRedo} disabled={imgRedoStack.length === 0}
                        title={imgRedoStack.length ? `Redo: ${formatActionLabel(imgRedoStack[0]?.type)} (Ctrl+Y)` : 'Redo (Ctrl+Y)'}>↪</button>
                </div>
            ) : (
            <ShapeToolbar
                shapeType={shapeType} setShapeType={setShapeType}
                currentShape={currentShape}
                outlineTool={outlineTool}
                brushTool={brushTool}
                vectorPathTool={vectorPathTool}
                brushMenuOpen={brushMenuOpen} setBrushMenuOpen={setBrushMenuOpen}
                brushMenuRef={brushMenuRef}
                dumbShapeType={dumbShapeType} setDumbShapeType={setDumbShapeType}
                nSegmentsDump={nSegmentsDump} setnSegmentsDump={setnSegmentsDump}
                rotationDumb={rotationDumb} setRotationDumb={setRotationDumb}
                selectionMode={selectionMode} setSelectionMode={setSelectionMode}
                activeTab={activeTab} setActiveTab={setActiveTab}
                onOpenTextTool={() => { setEditTextShapeId(null); setActiveTab('text'); }}
                latticeElementType={latticeElementType} setLatticeElementType={setLatticeElementType}
                setSelectedShapeIds={setSelectedShapeIds}
                onEndClickPolygon={endClickPolygon}
                splitPathMode={splitPathMode} setSplitPathMode={setSplitPathMode}
                linePenOptions={linePenOptions} setLinePenOptions={setLinePenOptions}
                shapes={shapes}
            />
            )}

            {/* CANVAS */}
            <Col className="bg-white d-flex flex-column" style={{ height: '100%', minHeight: 0 }}>
                {/* Header -- also hosts the Add/Substract/Erase/Auto-merge/Drag-Click-mode/
                    Color-Fill tools now (ROADMAP: "move ... from toolbar to header, in horizontal
                    layout"), moved out of the vertical ShapeToolbar column into CanvasHeaderTools. */}
                {/* ROADMAP: "remove the 'Drawing Area' text in the header and make it that the
                    tools are not centered but leftbound" -- with the label gone, `justify-
                    content-between`'s 2 remaining children (CanvasHeaderTools, ZoomClassBadge)
                    naturally land at the far left and far right respectively, no extra layout
                    change needed. */}
                <div className="d-flex align-items-center justify-content-between px-2 border-bottom bg-light" style={{ flexShrink: 0, height: '2rem' }}>
                    <CanvasHeaderTools
                        shapeType={shapeType} setShapeType={setShapeType}
                        splitPathMode={splitPathMode} setSplitPathMode={setSplitPathMode}
                        splitPathSnapToVertices={splitPathSnapToVertices} setSplitPathSnapToVertices={setSplitPathSnapToVertices}
                        vectorPathTool={vectorPathTool}
                        substractMode={substractMode} setSubstractMode={setSubstractMode}
                        eraserMode={eraserMode} setEraserMode={setEraserMode}
                        vertexRemovalRadius={vertexRemovalRadius} setVertexRemovalRadius={setVertexRemovalRadius}
                        autoMergeOnDraw={autoMergeOnDraw} setAutoMergeOnDraw={setAutoMergeOnDraw}
                        colorFillConfig={colorFillConfig} setColorFillConfig={setColorFillConfig}
                        preloadedRandomizersData={preloadedRandomizersData}
                        imageLayerOptions={imageLayerOptions}
                        shapesLayerOptions={shapesLayerOptions}
                        isImageMode={isImageMode}
                        canUndo={isImageMode ? imgUndoStack.length > 0 : undoStack.length > 0}
                        canRedo={isImageMode ? imgRedoStack.length > 0 : redoStack.length > 0}
                        onUndo={isImageMode ? () => imgUndo() : undoLast}
                        onRedo={isImageMode ? () => imgRedo() : redoLast}
                        undoLabel={formatActionLabel(isImageMode ? imgUndoStack[imgUndoStack.length - 1]?.type : undoStack[undoStack.length - 1]?.label)}
                        redoLabel={formatActionLabel(isImageMode ? imgRedoStack[0]?.type : redoStack[0]?.label)}
                        onStartAnchorPick={onStartAnchorPick}
                    />
                    <ZoomClassBadge />
                </div>
                {apiError && (
                    <div className="alert alert-danger alert-dismissible py-1 px-2 mb-0" role="alert" style={{ fontSize: '0.8rem', whiteSpace: 'pre-wrap', maxHeight: '8rem', overflowY: 'auto', flexShrink: 0 }}>
                        {apiError}
                        <button type="button" className="btn-close" style={{ fontSize: '0.65rem' }} aria-label="Close" onClick={() => setApiError(null)}></button>
                    </div>
                )}
                {/* Canvas */}
                {/* ROADMAP: "i want on canvas that the right click does prevent the default pop
                    menu" -- blanket preventDefault at the container level so the browser's own
                    context menu never appears anywhere on the canvas. Several tool-specific
                    handlers already call preventDefault() themselves for their own right-click
                    behavior (drawing-mode cancel, toolbar alt-menus) -- this doesn't change or
                    interfere with those, it only catches every OTHER spot that had no handler at
                    all and was silently falling through to the OS menu. */}
                <div ref={drawingAreaRef} id="drawing-area" data-testid="shapes-canvas"
                    onContextMenu={e => {
                        e.preventDefault();
                        if (handlePossibleAmbiguousRightClick(e.nativeEvent)) return;
                        setContextMenu({ x: e.clientX, y: e.clientY });
                    }}
                    style={{ flex: 1, minHeight: 0, overflow: 'hidden', position: 'relative', cursor: isPanning ? 'grabbing' : (shapeType === 'pan' ? 'grab' : undefined) } as React.CSSProperties}>
                    {/* BUG FIX/SIMPLIFICATION ("move that logic outside of P_Shapes"): this div used
                        to carry its own `className={get_discrete_zoom_class(zoom)}` and a local
                        `'--zoom': zoom` inline style override -- confirmed via grep that no CSS
                        anywhere selects on the zoom-* classnames (display-text-only, now handled by
                        the extracted ZoomClassBadge), and the `--zoom` custom property is already
                        kept live on `documentElement` by ZoomInputUI's own independent, already-
                        isolated effect -- every one of the dozen overlay components reading
                        `var(--zoom)` inherits that ancestor value just fine via normal CSS custom-
                        property cascading. The local override here was pure redundancy; keeping it
                        would have required this whole component to stay subscribed to `zoom`. */}
                    <SvgViewboxSync drawInstance={drawInstance} />
                    {/* ROADMAP ("when snap to grid is active the snap grid shall be shown"):
                        always mounted now (not gated on `showGrid` alone) -- CanvasGridOverlay
                        self-gates internally on `showGrid || snapToGrid` (its own store
                        subscriptions), so the snap grid still renders even with the decorative
                        grid off. */}
                    <CanvasGridOverlay
                        containerRef={drawingAreaRef}
                        showGrid={showGrid}
                    />
                    {svgIsReady && drawInstance.current && (
                        <>
                        <SvgGrid
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            showGrid={false}
                            currentLevelIndex={currentGridLevelIndex(useEditorStore.getState().zoom)}
                            panAnchor={panAnchor}
                            size={200}
                            // ROADMAP fix: this used to ignore isImageMode entirely -- `activeTab`
                            // stays whatever it last was (e.g. 'lattice') even after switching to
                            // an image layer, where the Lattice/Smart/Vector tabs (and their own
                            // panels) aren't even rendered, per the `!isImageMode` gate below --
                            // but this on-canvas preview overlay was a SEPARATE render path that
                            // never checked isImageMode, so it kept showing a stale lattice
                            // preview on top of the image with no owning panel in view.
                            showLatticeElement={activeTab==='lattice' && !isImageMode}
                            latticeElementType={latticeElementType}
                            latticeElementParams={latticeElementParams}
                            polygonsToSvgPaths={polygonsToSvgPaths}
                            generateLatticeElementPath={generateLatticeElementPath}
                            showImageBackground={false}
                        />
                        <SvgImageLayers
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            layers={uniLayers.filter(l => l.kind === 'image') as ImageLayerEntry[]}
                            selectedId={isImageMode ? uniActiveId : null}
                            isImageMode={isImageMode}
                            onSelectLayer={uniSetActive}
                            onMoveLayer={(id, x, y) => uniUpdateLayerPropsLive(id, { svgX: x, svgY: y })}
                            onResizeLayer={(id, x, y, w, h) => uniUpdateLayerPropsLive(id, { svgX: x, svgY: y, svgW: w, svgH: h })}
                            onRotateLayer={(id, rotation) => uniUpdateLayerPropsLive(id, { rotation })}
                            onSkewLayer={(id, skewX) => uniUpdateLayerPropsLive(id, { skewX })}
                            onMoveLayerCommit={(id, px, py, x, y) => uniCommitLayerPropsChange(id, { svgX: px, svgY: py }, { svgX: x, svgY: y })}
                            onResizeLayerCommit={(id, prev, next) => uniCommitLayerPropsChange(id, { svgX: prev.x, svgY: prev.y, svgW: prev.w, svgH: prev.h }, { svgX: next.x, svgY: next.y, svgW: next.w, svgH: next.h })}
                            onRotateLayerCommit={(id, prevRotation, nextRotation) => uniCommitLayerPropsChange(id, { rotation: prevRotation }, { rotation: nextRotation })}
                            onSkewLayerCommit={(id, prevSkewX, nextSkewX) => uniCommitLayerPropsChange(id, { skewX: prevSkewX }, { skewX: nextSkewX })}
                        />
                        {isFontMode && activeFontLayer && (
                            <FontGrid
                                svgRef={drawInstance.current.node as SVGSVGElement}
                                fontLayer={activeFontLayer}
                                selectedUnicode={activeFontLayer.selectedUnicode}
                                onSelectGlyph={selectAndZoomToGlyph}
                                onUseDefaultGlyph={useDefaultGlyphAsVariant}
                                onComposeAccentedGlyph={composeAccentedGlyph}
                                composableAccentedUnicodes={composableAccentedUnicodes}
                                onSelectVariant={selectGlyphVariant}
                                onAddVariant={addGlyphVariant}
                                onSetVariantWeight={setGlyphVariantWeight}
                                onSetVariantStyle={setGlyphVariantStyle}
                                onDeleteVariant={deleteGlyphVariant}
                                fallbackGeometry={activeFontLayer.selectedUnicode != null ? fontFallbackGeometry[activeFontLayer.selectedUnicode] : null}
                                activeVariantRingsByUnicode={activeVariantRingsByUnicode}
                                onAssignSelectedShapes={assignSelectedShapesToActiveVariant}
                                importCandidates={importCandidates}
                                onImportShape={importShapeIntoGlyph}
                                onSetVariantFollowsMetrics={setGlyphVariantFollowsMetrics}
                                onSetPairRule={setGlyphPairRule}
                                onSetPairRandomization={setGlyphPairRandomization}
                                onToggleGlyphStyleAxis={toggleGlyphStyleAxis}
                                previewWatermarks={pendingBaseFont?.watermarks}
                                previewBaseFont={pendingBaseFont?.baseFont}
                                previewAdvanceWidths={pendingBaseFont?.advanceWidths}
                            />
                        )}
                        {selectVertices && (
                            <SvgPoints
                                svgRef={drawInstance.current.node as SVGSVGElement}
                                selectedShapeIds={selectedShapeIds}
                                filteredShapes={filteredShapes}
                                selectedVerticesRef={selectedVerticesRef}
                            />
                        )}
                        </>
                    )}
                    {/* Ghost overlay is rendered imperatively inside the main SVG via ghostGroupRef */}
                    {/* Centroid markers overlay -- extracted to SelectionCentroidMarkers (own
                        zoom/viewBoxCenter/selectedShapeIds/rotCenterMode/customRotCenter store
                        subscriptions) so it stays live-reactive without this component needing
                        its own `zoom` subscription -- see that file's header comment. */}
                    <SelectionCentroidMarkers svgIsReady={svgIsReady} shapes={shapes} />
                    {/* Bounding box overlay — resize handles, single shape or multi-select */}
                    {svgIsReady && drawInstance.current && selectedShapeIds.length >= 1 && (
                        <BoundingBoxOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            selectedShapeIds={selectedShapeIds}
                            shapes={shapes}
                            onDragStart={bboxDragHandlers.onDragStart}
                            onDragEnd={bboxDragHandlers.onDragEnd}
                            dragPreview={bboxDragPreview}
                            activeHandle={activeTransformHandle}
                            onHandleDragStart={bboxDragHandlers.onHandleDragStart}
                            rotatePivot={resolvedRotatePivot}
                            skewPivot={resolvedSkewPivot}
                            onPivotDragStart={bboxDragHandlers.onPivotDragStart}
                            vertexPriority={selectVertices && selectedShapeIds.some(([, , ptids]) => ptids.length > 0)}
                            onPromoteShapes={promoteSelectedShapes}
                        />
                    )}
                    {/* Draggable curvature handle for the currently-open LatticeElementForm */}
                    {svgIsReady && drawInstance.current && curvatureHandle && (
                        <CurvatureHandleOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            handle={curvatureHandle}
                        />
                    )}
                    {/* Brush tip preview — visible at canvas center while the brush config menu is
                        open AND the mouse isn't hovering the canvas (ROADMAP: "that preview shall
                        only be shown we the mouse is not hovering over the canvas anyway" -- the
                        real cursor-follow preview already covers that case). */}
                    {svgIsReady && drawInstance.current && (
                        <BrushTipPreviewOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            show={brushMenuOpen && !mouseOverDrawingAreaReactive}
                            center={viewBoxCenter}
                            linePenOptions={linePenOptions}
                        />
                    )}
                    {/* Extract Stencil Layers preview-before-insert (ROADMAP) — real-colored
                        preview of the pending result, shown on canvas until explicitly inserted */}
                    {svgIsReady && drawInstance.current && (
                        <StencilPreviewOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            imgLayer={stencilPreview?.layer ?? null}
                            stencilData={stencilPreview?.data ?? null}
                        />
                    )}
                    {/* Detail Map painted directly on the main canvas, over the real image
                        (ROADMAP correction — not a small side preview) */}
                    {svgIsReady && drawInstance.current && (
                        <DetailMapCanvasOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            layer={isPaintingDetailMap && activeImageLayer?.pixels ? (activeImageLayer as ImageLayerEntry) : null}
                            onUpdateLayerProps={uniUpdateLayerProps}
                        />
                    )}
                    {/* Ring-radius visualization for selected smart shapes with a `rings` arg —
                        first part of the interactive ring/cut editing feature (read-only for now).
                        ROADMAP fix: all four smart-shape overlays below now also require
                        `!isImageMode` -- their own gating conditions (selectedShapeIds/cutMarkers/
                        ringMarkers-or-addMarkers/offsetMarkers) don't necessarily get cleared just
                        because SmartShapeForm itself unmounts on switching to an image layer, so
                        without this they could keep rendering a stale smart-shape preview/handles
                        on top of the image with no owning panel in view -- same bug class as the
                        lattice preview fix just above. */}
                    {svgIsReady && drawInstance.current && selectedShapeIds.length >= 1 && !isImageMode && (
                        <RingOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            selectedShapeIds={selectedShapeIds}
                            shapes={shapes}
                        />
                    )}
                    {/* Interactive cut-line handles (ROADMAP 0.3) — rendered last among the canvas
                        overlays (after BoundingBoxOverlay/RingOverlay) so its handles portal in
                        after theirs and sit in the foreground relative to the bbox handles. */}
                    {svgIsReady && drawInstance.current && cutMarkers && !isImageMode && (
                        <CutOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            markers={cutMarkers}
                        />
                    )}
                    {/* Draggable ring-radius handles + "+" add-cut/add-ring buttons (ROADMAP 0.3,
                        remaining "improved handles" pieces) — rendered last, same foreground
                        reasoning as CutOverlay above. */}
                    {svgIsReady && drawInstance.current && (ringMarkers || addMarkers) && !isImageMode && (
                        <RingHandleOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            ringMarkers={ringMarkers}
                            addMarkers={addMarkers}
                        />
                    )}
                    {/* Draggable anchor/vanishing_point/concentric_offset markers for the
                        currently-open SmartShapeForm (insert or update mode) — rendered LAST
                        among these overlays (ROADMAP: "the concentric-offset-point drag handle
                        needs priority over the 1.0-ring-centroid drag handle") so its own
                        re-append-to-end-of-parent effect (below, same convention as
                        BoundingBoxOverlay/CutOverlay/RingHandleOverlay) fires after theirs, putting
                        it on top for hit-testing whenever a ring/cut handle coincides with it. */}
                    {svgIsReady && drawInstance.current && offsetMarkers && !isImageMode && (
                        <OffsetPointsOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            markers={offsetMarkers}
                        />
                    )}
                </div>
                {/* Right-click context menu -- extracted into Toolbar/CanvasContextMenu.tsx. */}
                {contextMenu && (
                    <CanvasContextMenu
                        contextMenu={contextMenu}
                        contextMenuRef={contextMenuRef}
                        setContextMenu={setContextMenu}
                        selectedShapeIdsCount={selectedShapeIds.length}
                        copySelectedShapes={copySelectedShapes}
                        cutSelectedShapes={cutSelectedShapes}
                        pasteClipboardShapes={pasteClipboardShapes}
                    />
                )}
                {/* Right-click ambiguous-click disambiguation menu -- extracted into
                    Selection/useAmbiguousRightClick.ts + AmbiguousClickMenu.tsx. */}
                {ambiguousMenu && (
                    <AmbiguousClickMenu
                        menu={ambiguousMenu}
                        menuRef={ambiguousMenuRef}
                        onHoverCandidate={previewCandidate}
                        onLeaveCandidate={clearHighlight}
                        onPickCandidate={pickCandidate}
                    />
                )}
                {/* Join Path tool's pick/hover endpoint markers -- extracted into
                    VectorShape/JoinPathOverlay.tsx. */}
                {svgIsReady && drawInstance.current && shapeType === 'join-path' && (
                    <JoinPathOverlay
                        svgRef={drawInstance.current.node as SVGSVGElement}
                        firstPick={joinPathFirstPick}
                        hoverPick={joinPathHoverPick}
                    />
                )}
                {/* Footer */}
                <ShapeFooter
                    showGrid={showGrid} setShowGrid={setShowGrid}
                    selectVertices={selectVertices} toggleSelectVertices={toggleSelectVertices}
                    shapesInteractable={shapesInteractable} toggleShapesInteractable={toggleShapesInteractable}
                    onFitToShapes={fitToShapes}
                    showImageBackground={isImageMode ? undefined : showImageBackground}
                    setShowImageBackground={isImageMode ? undefined : setShowImageBackground}
                    cursorPosRef={cursorPosRef}
                    fontGoTo={isFontMode && activeFontLayer ? {
                        focusedUnicode: activeFontLayer.selectedUnicode,
                        onGoTo: selectAndZoomToGlyph,
                    } : undefined}
                />
            </Col>

       {/* RIGHT PANEL */}
            <Col md={4} lg={3} className="position-relative bg-light border-start shadow-sm d-flex flex-column p-0" style={{ minWidth: '280px', height: '100vh' }}>
            
                {/* TAB NAVIGATION -- extracted into SidePanel/TabStrip.tsx (shared shape between
                    this and the image-mode strip below, previously two near-identical inline
                    `nav nav-tabs` blocks). */}
                {!isImageMode && !isFontMode && (
                    <TabStrip
                        activeTab={activeTab}
                        onSelectTab={setActiveTab}
                        tabs={[
                            { id: 'props', label: 'PROPS', icon: 'bi-sliders', breadcrumb: <span>BASIS: dump shapes</span> },
                            { id: 'text', label: 'TEXT', icon: 'bi-type', breadcrumb: <span>BASIS: text shapes</span> },
                            { id: 'smart', label: 'SMART', icon: 'bi-magic', breadcrumb: <span>BASIS: smart shapes</span> },
                            { id: 'module', label: 'MODULE', icon: 'bi-box-seam', breadcrumb: <span><i className="bi bi-arrow-right"></i>Module combining shapes</span> },
                            { id: 'lattice', label: 'LATTICE', icon: 'bi-box-seam', breadcrumb: <span><i className="bi bi-arrow-right"></i> Lattice to repeat pattern along</span> },
                            { id: 'pattern', label: 'PATTERN', icon: 'bi-grid-3x3', breadcrumb: <span><i className="bi bi-arrow-right"></i> Final: Module + Gitter (Lattice)</span> },
                            { id: 'channels', label: 'CHANNELS', icon: 'bi-share', breadcrumb: <span>Shared value sources any shape's params can bind to</span> },
                        ]}
                    />
                )}

                {/* TAB NAVIGATION — image mode, mirroring the shapes tab strip above (ROADMAP
                    image-layer reorganization: task-bar-left/tabbed-panels-right, same layout). */}
                {isImageMode && (
                    <TabStrip
                        activeTab={activeImageTab}
                        onSelectTab={id => setActiveImageTab(id as 'image' | 'filters' | 'services')}
                        tabs={[
                            { id: 'image', label: 'IMAGE', icon: 'bi-image', breadcrumb: <span>Load, rotate, and size the image layer</span> },
                            { id: 'filters', label: 'FILTERS', icon: 'bi-sliders', breadcrumb: <span>Pixel-transform operations</span> },
                            { id: 'services', label: 'SERVICES', icon: 'bi-magic', breadcrumb: <span>Detect Pattern, Extract Stencil Layers, Pixel Color Score</span> },
                        ]}
                    />
                )}

                {/* TOP SECTION — Scrollable Content Area */}
                <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px' }}>

                    {isImageMode && (
                        <div className="tab-content">
                            {activeImageTab === 'image' && (
                                <ImageLayerPanel
                                    selectedLayer={activeImageLayer}
                                    selectedId={uniActiveId}
                                    onLoadFromImageEl={handleLoadImageFromEl}
                                    onLoadFromUrl={imgLoadFromUrl}
                                    onUpdateLayerProps={uniUpdateLayerProps}
                                    onFitToLayer={handleFitToLayer}
                                    onExportLayer={(layer, format, fileName) =>
                                        uniExportLayer({ ...layer, kind: 'image' }, format, fileName)}
                                    onEdgeExtend={addEdgeExtendedLayer}
                                />
                            )}
                            {activeImageTab === 'filters' && (
                                <ImageFiltersPanel
                                    selectedLayer={activeImageLayer}
                                    onApplyFilter={uniApplyFilter}
                                />
                            )}
                            {activeImageTab === 'services' && (
                                <ImageServicesPanel
                                    selectedLayer={activeImageLayer}
                                    shapesLayers={shapesLayerOptions}
                                    onUpdateLayerProps={uniUpdateLayerProps}
                                    onPreviewStencilLayers={(layer, data) => setStencilPreview(data ? { layer: layer as ImageLayerEntry, data } : null)}
                                    onCreateShapesFromStencilLayers={(layer, data, targetLayerId) => {
                                        insertStencilLayers(layer as ImageLayerEntry, data, targetLayerId === NEW_LAYER_SENTINEL ? uniAddShapesLayer() : targetLayerId);
                                        setStencilPreview(null);
                                    }}
                                    onUseDetectedCandidate={(candidate, targetLayerId) =>
                                        handleUseDetectedCandidate(candidate, activeImageLayer as ImageLayerEntry, targetLayerId === NEW_LAYER_SENTINEL ? uniAddShapesLayer() : targetLayerId)}
                                    onAddColorScoreLayer={addColorScoreLayer}
                                    onAddCroppedTileLayer={addCroppedTileLayer}
                                    shapeEntries={loadedShapeEntries}
                                    shapesFullData={shapesDataForPattern}
                                />
                            )}
                        </div>
                    )}

                    {isFontMode && activeFontLayer && (
                        <div className="tab-content">
                            <FontLayerHeaderPanel
                                activeFontLayer={activeFontLayer}
                                uniUpdateLayerProps={uniUpdateLayerProps}
                                saveProjectToBackend={saveProjectToBackend}
                                fontPresetLoading={fontPresetLoading}
                                setFontPresetLoading={setFontPresetLoading}
                                fontFileInputRef={fontFileInputRef}
                                pendingBaseFont={pendingBaseFont}
                                setPendingBaseFont={setPendingBaseFont}
                                applyPendingBaseFont={applyPendingBaseFont}
                            />
                            <FontGlobalParamsPanel
                                fontLayer={activeFontLayer}
                                onUpdate={patch => uniUpdateLayerProps(activeFontLayer.id, {
                                    globalParameters: { ...activeFontLayer.globalParameters, ...patch },
                                } as Partial<import('./components/P_Shapes/LayerList/useUnifiedLayers').FontLayerMeta>)}
                                onUpdateMetrics={patch => activeFontLayer.baseFont && uniUpdateLayerProps(activeFontLayer.id, {
                                    baseFont: { ...activeFontLayer.baseFont, ...patch },
                                } as Partial<import('./components/P_Shapes/LayerList/useUnifiedLayers').FontLayerMeta>)}
                                onUpdateStyleFallback={patch => uniUpdateLayerProps(activeFontLayer.id, {
                                    styleFallback: { ...activeFontLayer.styleFallback, ...patch },
                                } as Partial<import('./components/P_Shapes/LayerList/useUnifiedLayers').FontLayerMeta>)}
                                onReroll={() => uniUpdateLayerProps(activeFontLayer.id, {
                                    randomSeed: activeFontLayer.randomSeed + 1,
                                } as Partial<import('./components/P_Shapes/LayerList/useUnifiedLayers').FontLayerMeta>)}
                            />
                            <LinkedLayersPanel
                                fontLayer={activeFontLayer}
                                shapesLayerOptions={shapesLayerOptions}
                                onLink={layerId => uniUpdateLayerProps(activeFontLayer.id, {
                                    linkedInputLayerIds: [...activeFontLayer.linkedInputLayerIds, layerId],
                                } as Partial<import('./components/P_Shapes/LayerList/useUnifiedLayers').FontLayerMeta>)}
                                onUnlink={layerId => uniUpdateLayerProps(activeFontLayer.id, {
                                    linkedInputLayerIds: activeFontLayer.linkedInputLayerIds.filter(id => id !== layerId),
                                } as Partial<import('./components/P_Shapes/LayerList/useUnifiedLayers').FontLayerMeta>)}
                                onCreateAndLink={() => {
                                    const newId = uniAddShapesLayer();
                                    uniUpdateLayerProps(activeFontLayer.id, {
                                        linkedInputLayerIds: [...activeFontLayer.linkedInputLayerIds, newId],
                                    } as Partial<import('./components/P_Shapes/LayerList/useUnifiedLayers').FontLayerMeta>);
                                    uniSetActive(activeFontLayer.id);
                                }}
                            />
                            <div className="p-2 text-muted" style={{ fontSize: '0.68rem' }}>
                                Global transform defaults, pair-rule matrix, composite-glyph NFD linking,
                                and text-tool integration are not wired into this panel yet.
                            </div>
                        </div>
                    )}

                    {!isImageMode && !isFontMode && (
                        <div className="tab-content">
                            {/* 1. PROPS TAB (Inkl. CombinationPanel) */}
                            {activeTab === 'props' && (
                                <div className="animate-fade-in">
                                    {selectedShapeIds.length > 0 ? (
                                        <>
                                            <ShapePropsPanel
                                                selectedCount={selectedShapeIds.length}
                                                onCopy={handleCopySelected}
                                                onCut={handleCutSelected}
                                                onRotate={handleRotateSelected}
                                                onScale={handleScaleSelected}
                                                onSkew={handleSkewSelected}
                                                onBuffer={handleBufferSelected}
                                                onSimplify={handleSimplifySelected}
                                                onSkeleton={handleAddSkeletonToSelected}
                                                rotCenterMode={rotCenterMode}
                                                setRotCenterMode={setRotCenterMode}
                                                customRotCenter={customRotCenter}
                                                setCustomRotCenter={setCustomRotCenter}
                                                pickingRotCenter={pickingRotCenter}
                                                onStartPickCenter={onStartPickCenter}
                                                onDeselect={() => setSelectedShapeIds([])}
                                                onRemoveCollinear={handleRemoveCollinear}
                                                onDensifyPolygon={handleDensifyPolygon}
                                                onDensifySmart={handleDensifySmart}
                                                hasSmartInSelection={selectedShapeIds.some(([id]) => shapes[id]?.shapeClass === 'smart-shape')}
                                                onConvertToDumb={convertToDumb}
                                                onCopyAsDumb={copyAsDumb}
                                                canConvertPathPolygon={selectedShapeIds.some(([id]) => convertPathPolygonEligible(shapes[id]))}
                                                convertPathPolygonToLine={selectedShapeIds.length > 0 && !shapes[selectedShapeIds[0][0]]?.shapeInstance.isLine}
                                                onConvertPathPolygon={convertPathPolygon}
                                                canConvertToSmartNgon={selectedShapeIds.length === 1 && convertToSmartNgonEligible(shapes[selectedShapeIds[0][0]])}
                                                onConvertToSmartNgon={convertToSmartNgon}
                                                selectedSmartOrigin={(() => {
                                                    const o = selectedShapeIds.length === 1 ? shapes[selectedShapeIds[0][0]]?.origin : undefined;
                                                    return o?.type === 'smart' ? o : undefined;
                                                })()}
                                                onReroll={rerollSmartShape}
                                                canExplode={selectedShapeIds.length === 1 && !!shapes[selectedShapeIds[0][0]]?.grouping}
                                                onExplode={() => explodeShape(selectedShapeIds[0][0])}
                                                selectedGrouping={selectedShapeIds.length === 1 ? getEffectiveGrouping(shapes[selectedShapeIds[0][0]]?.grouping) : undefined}
                                                selectedGroupColorRule={selectedShapeIds.length === 1
                                                    ? (shapes[selectedShapeIds[0][0]]?.groupColorRuleLevels
                                                        ?? migrateFlatToHierarchical(shapes[selectedShapeIds[0][0]]?.groupColorRule))
                                                    : undefined}
                                                onApplyGroupColorRule={selectedShapeIds.length === 1 ? (rule) => {
                                                    const id = selectedShapeIds[0][0];
                                                    const grouping = getEffectiveGrouping(shapes[id]?.grouping);
                                                    applyGroupColorRule(id, flattenHierarchicalRule(rule, grouping.groupBy, grouping.groupKeys), rule);
                                                } : undefined}
                                                groupColorImageLayers={imageLayerOptions}
                                                groupColorShapeLayers={shapesLayerOptions}
                                                onUpdateSmartShape={updateSmartShape}
                                                onPreviewSmartUpdate={(polys, colors) => { setGhostPolygons(polys); setGhostColors(colors ?? null); }}
                                                preloadedShapesData={preloadedShapesData}
                                                preloadedRandomizersData={preloadedRandomizersData}
                                                preloadedWiggleDefaults={preloadedWiggleDefaults}
                                                onStartAnchorPick={onStartAnchorPick}
                                                onCancelAnchorPick={onCancelAnchorPick}
                                                positionOffset={selectedShapeIds.length === 1 ? shapes[selectedShapeIds[0][0]]?.positionOffset : undefined}
                                                {...withMarkerPositionOffset(
                                                    { onOffsetMarkersChange: setOffsetMarkers, onCutMarkersChange: setCutMarkers, onRingMarkersChange: setRingMarkers, onAddMarkersChange: setAddMarkers },
                                                    selectedShapeIds.length === 1 ? shapes[selectedShapeIds[0][0]]?.positionOffset : undefined,
                                                )}
                                                selectedLineOrigin={(() => {
                                                    if (selectedShapeIds.length !== 1) return undefined;
                                                    const rec = shapes[selectedShapeIds[0][0]];
                                                    return rec?.origin?.type === 'line' ? { lineParams: rec.origin.lineParams, skeleton: rec.skeleton } : undefined;
                                                })()}
                                                onPreviewLineParams={handlePreviewLineParams}
                                                onCommitLineParams={handleCommitLineParams}
                                                isTextShape={selectedShapeIds.length === 1 && shapes[selectedShapeIds[0][0]]?.origin?.type === 'text'}
                                                onEditText={() => {
                                                    if (selectedShapeIds.length !== 1) return;
                                                    setEditTextShapeId(selectedShapeIds[0][0]);
                                                    setActiveTab('text');
                                                }}
                                                isModuleShape={selectedShapeIds.length === 1 && shapes[selectedShapeIds[0][0]]?.origin?.type === 'module'}
                                                onEditModule={() => setActiveTab('module')}
                                                onApplyStyle={handleApplyStyle}
                                                onSetFutureStyleDefault={setFutureStyleDefault}
                                                selectedStyleOverride={selectedShapeIds.length === 1 ? shapes[selectedShapeIds[0][0]]?.styleOverride : undefined}
                                                selectedCreatedAt={selectedShapeIds.length === 1 ? shapes[selectedShapeIds[0][0]]?.createdAt : undefined}
                                                selectedUpdatedAt={selectedShapeIds.length === 1 ? shapes[selectedShapeIds[0][0]]?.updatedAt : undefined}
                                                isBackgroundChecked={selectedShapeIds.length > 0 && selectedShapeIds.every(([id]) => !!shapes[id]?.isBackground)}
                                                onToggleBackground={handleToggleBackground}
                                            />
                                            
                                            {selectedShapeIds.length >= 2 && (
                                                <div className="mt-4 border-top pt-3">
                                                    <div className="d-flex align-items-center mb-2 text-primary">
                                                        <i className="bi bi-intersect me-2"></i>
                                                        <span className="fw-bold small">Combination Tools</span>
                                                    </div>
                                                    <CombinationPanel
                                                        selectedShapeIds={selectedShapeIds}
                                                        shapes={shapes}
                                                        onApply={handleCombination}
                                                        onHoverShape={handleCombinationHoverShape}
                                                        onClearSelection={() => setSelectedShapeIds([])}
                                                    />
                                                </div>
                                            )}
                                        </>
                                    ) : (
                                        <div className="text-center py-5 text-muted shadow-sm rounded bg-white">
                                            <i className="bi bi-cursor d-block mb-2" style={{ fontSize: '1.5rem opacity 0.3' }}></i>
                                            <p className="small mb-0">Select dump shapes,<br/>to inspect & modify</p>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* 2. TEXT TOOL TAB */}
                            {activeTab === 'text' && (
                                <TextToolPanel
                                    onClose={() => setActiveTab('props')}
                                    onPreviewUpdate={d => setGhostTextPathD(d)}
                                    onInsert={(params, pathD) => insertTextShape(params, pathD, editTextShapeId ?? undefined)}
                                    initialParams={(() => {
                                        const origin = editTextShapeId ? shapes[editTextShapeId]?.origin : undefined;
                                        return origin?.type === 'text' ? origin.textParams : undefined;
                                    })()}
                                    fontLayerOptions={fontLayerOptionsForTextTool}
                                    resolveFontLayerPathD={layoutFontLayerText}
                                />
                            )}

                            {/* 3. SMART SHAPE TAB */}
                            {activeTab === 'smart' && (
                                <SmartShapeForm
                                    onClose={() => setActiveTab('props')}
                                    onPreviewUpdate={(polys, colors) => { setGhostPolygons(polys); setGhostColors(colors ?? null); }}
                                    onInsert={(polygons, label, dumb, shapeName, args, keepPartsSeparate, grouping, groupColorRule, resolvedColors) =>
                                        insertSmartShape(polygons, label, dumb, shapeName, args, undefined, undefined, true, keepPartsSeparate, false, grouping, groupColorRule, resolvedColors)}
                                    existingLabels={Object.values(shapes).map(s => s.label ?? '')}
                                    preloadedShapesData={preloadedShapesData}
                                    preloadedRandomizersData={preloadedRandomizersData}
                                    preloadedWiggleDefaults={preloadedWiggleDefaults}
                                    onStartAnchorPick={onStartAnchorPick}
                                                onCancelAnchorPick={onCancelAnchorPick}
                                    imageLayers={imageLayerOptions}
                                    shapeLayers={shapesLayerOptions}
                                    onOffsetMarkersChange={setOffsetMarkers}
                                    onCutMarkersChange={setCutMarkers}
                                    onRingMarkersChange={setRingMarkers}
                                    onAddMarkersChange={setAddMarkers}
                                />
                            )}

                            {/* 4. MODULE TAB */}
                            {activeTab === 'module' && (
                                <ChainModulesPanel
                                    onClose={() => setActiveTab('props')}
                                    shapeEntries={loadedShapeEntries}
                                    shapesFullData={shapesDataForPattern}
                                    onInsert={insertModuleResult}
                                    selectedShapeIds={selectedShapeIds.map(([id]) => id)}
                                    defaultBindCellId={lastLatticeCenterId}
                                    onStartPicking={onStartChainPicking}
                                    onHoverShape={onChainHoverShape}
                                    selectedModuleOrigin={(() => {
                                        if (selectedShapeIds.length !== 1) return undefined;
                                        const origin = shapes[selectedShapeIds[0][0]]?.origin;
                                        return origin?.type === 'module' ? origin.chainNode : undefined;
                                    })()}
                                    onUpdateModule={updateModuleShape}
                                    onPreviewUpdate={setGhostPolygons}
                                    onRerollShapes={handleModuleReroll}
                                    imageLayers={imageLayerOptions}
                                    shapeLayers={shapesLayerOptions}
                                    getLatticeCellPositions={(id: string) => latticeCellPositionsByShapeIdRef.current[id]}
                                    materializeLatticeCell={materializeLatticeCell}
                                    getLatticeCellForShapeId={getLatticeCellForShapeId}
                                    onHoverCells={setGhostPolygons}
                                />
                            )}

                            {/* 5. LATTICE TAB */}
                            {activeTab === 'lattice' &&  (
                                <LatticeElementPanel
                                        onClose={() => setActiveTab('props')}
                                        collapsed={latticePanelCollapsed}
                                        setCollapsed={setLatticePanelCollapsed}
                                        preloadedLatticesData={preloadedLatticesData}
                                        onUpdate={handleLatticeUpdate}
                                        onInsertCenterElement={handleInsertCenterElementCb}
                                        onInsertLattice={handleInsertLatticeCb}
                                        onCurvatureHandleChange={setCurvatureHandle}
                                        onStartAnchorPick={onStartAnchorPick}
                                                onCancelAnchorPick={onCancelAnchorPick}
                                        externalSelection={pendingLatticeSelection}
                                        onExternalSelectionApplied={() => setPendingLatticeSelection(null)}
                                    />
                            )}

                            {/* 6. PATTERN TAB */}
                            {activeTab === 'pattern' && (
                                <CreatePatternPanel
                                    shapeEntries={shapeEntries}
                                    shapesData={shapesDataForPattern}
                                    getLatticeCellPositions={(id: string) => latticeCellPositionsByShapeIdRef.current[id]}
                                    getLatticeSymmetryType={(id: string) => latticeSymmetryByShapeIdRef.current[id]}
                                    defaultLattice={lastLatticeId}
                                    defaultModuleLabel={lastModuleId}
                                    shapeLayers={shapesLayerOptions}
                                    activeLayerId={uniActiveId}
                                    imageLayers={imageLayerOptions}
                                    onAddShapesLayer={uniAddShapesLayer}
                                    onClose={() => setActiveTab('props')}
                                    onRun={handleCreatePattern}
                                    onPreviewUpdate={setGhostPolygons}
                                    isRunning={createPatternRunning}
                                    error={createPatternError}
                                />
                            )}

                            {/* 7. CHANNELS TAB */}
                            {activeTab === 'channels' && <ChannelsPanel />}

                        </div>
                    )}

                </div>
                        
                {/* LOWER AREA — ShapesList + UnifiedLayersPanel split a FIXED (not max-) height.
                    Previously `maxHeight: '50%'` + `overflow: hidden` with no definite height of
                    its own to distribute to its `flex: 1` children -- the area just grew to fit
                    however much content the two sections had, then got hard-clipped at the 50vh
                    cap with no scrollbar at all (each child's own `overflowY: auto` never got a
                    bounded height to actually scroll within). `flex: '0 0 45%'` gives it a real,
                    non-growing size the two children's numeric flex-grow (the drag-adjustable
                    layersSplitPct) can actually divide up. */}
                <div ref={lowerAreaRef} style={{ flex: '0 0 45%', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                    {/* ShapesList — scrollable, takes its share of the split */}
                    <div className="bg-white" style={{
                        flexGrow: 100 - layersSplitPct,
                        flexBasis: 0,
                        minHeight: '40px',
                        overflowY: 'auto'
                    }}>
                        {!isImageMode && (
                            <ShapesList
                                shapes={activeLayerShapes}
                                selectedShapeIds={selectedShapeIds}
                                hoveredShapeId={hoveredShapeId}
                                setHoveredShapeId={setHoveredShapeId}
                                onSelectShape={(id, e) => {
                                    // Color Fill tool: clicking a Shapes List row paints it too,
                                    // same as clicking it on canvas (ROADMAP: "click
                                    // shapes in the shapes list and on the canvas").
                                    if (shapeType === 'color-fill') { void applyColorFill(id, colorFillConfig); return; }
                                    selectShapes(e.nativeEvent, [[id, [], []]]);
                                }}
                                onDelete={(id) => deleteShapes([id])}
                                onRename={renameShape}
                                onUngroup={ungroupShape}
                                hiddenShapeIds={hiddenShapeIds}
                                onToggleVisibility={toggleShapeVisibility}
                                onToggleAllVisibility={toggleAllVisibility}
                                unlockedGroupIds={unlockedGroupIds}
                                onToggleGroupUnlock={toggleGroupUnlock}
                                onToggleAllGroupLock={toggleAllGroupLock}
                                onClearAll={() => clearAll('action')}
                            />
                        )}
                    </div>

                    {/* Drag handle -- resizes the split by dragging, toggles 50/85% on a plain
                        click (see handleLayersSplitDragStart's own comment). */}
                    <div
                        onMouseDown={handleLayersSplitDragStart}
                        title="Drag to resize, click to expand/collapse the Layers panel"
                        style={{
                            flexShrink: 0, height: '7px', cursor: 'ns-resize',
                            background: '#dee2e6', borderTop: '1px solid #ced4da', borderBottom: '1px solid #ced4da',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                        }}>
                        <div style={{ width: '32px', height: '3px', borderRadius: '2px', background: '#adb5bd' }} />
                    </div>

                    {/* UnifiedLayersPanel — takes its (drag-adjustable) share of the split. NOT
                        overflowY:'auto' here -- UnifiedLayersPanel already manages its own
                        internal scrolling (fixed header + scrollable list, via its own `height:
                        100%` root), so this wrapper only needs to hand it a bounded height to
                        fill; a second overflow:auto here on top of that was a real, confirmed-live
                        bug (mouse wheel stopped scrolling the list entirely) -- this wrapper had
                        nothing of its own to overflow (its content exactly filled it), but still
                        being a `overflow: auto` element made it a candidate scroll target that
                        could swallow wheel events before they reached the actual scrollable list
                        one level deeper. */}
                    <div style={{
                        flexGrow: layersSplitPct,
                        flexBasis: 0,
                        minHeight: '60px',
                        overflow: 'hidden',
                        background: '#f8f9fa',
                    }}>
                        <UnifiedLayersPanel
                            layers={uniLayers}
                            shapeCountByLayerId={shapeCountByLayerId}
                            activeId={uniActiveId}
                            othersHidden={uniOthersHidden}
                            onSetActive={uniSetActive}
                            onAddShapesLayer={uniAddShapesLayer}
                            onAddImageLayer={uniAddImageLayer}
                            onAddFontLayer={uniAddFontLayer}
                            onRemoveLayer={id => {
                                uniRemoveLayer(id);
                                setShapesPerLayer(prev => { const next = { ...prev }; delete next[id]; return next; });
                            }}
                            onDuplicateLayer={uniDuplicateLayer}
                            onToggleAllVisibility={uniToggleAllVisibility}
                            onUpdateLayerProps={uniUpdateLayerProps}
                            onExportLayer={uniExportLayer}
                            onExportCombinedLayers={uniExportCombinedLayers}
                            onMoveLayer={(id, dir) => {
                                setUniLayers(ls => {
                                    const idx = ls.findIndex(l => l.id === id);
                                    if (idx < 0) return ls;
                                    const newIdx = dir === 'up' ? idx + 1 : idx - 1;
                                    if (newIdx < 0 || newIdx >= ls.length) return ls;
                                    const next = [...ls];
                                    [next[idx], next[newIdx]] = [next[newIdx], next[idx]];
                                    return next;
                                });
                            }}
                        />
                    </div>
                </div>
            </Col>
        </>
    );
}

export default P_Shapes
