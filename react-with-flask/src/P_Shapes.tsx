import { createPortal } from 'react-dom';
import { useShapeInsertGestures, type GhostOverride, type SmartInsertApi } from './components/P_Shapes/SmartShape/useShapeInsertGestures';
import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { SVG } from '@svgdotjs/svg.js';
import type { Svg } from '@svgdotjs/svg.js';
import '@svgdotjs/svg.draw.js';
import { Col, Form, Button } from 'react-bootstrap';
import SmartShapeForm, { type SmartShapesData, type RandomizersData, type ShapeParams, type OffsetMarker, type CutMarker, type RingMarker, type AddMarker, withMarkerPositionOffset } from './components/P_Shapes/SmartShape/SmartShapeForm';
import { useShapesDerivedData } from './hooks/useShapesDerivedData';
import { useScopedPanelMemory } from './hooks/useScopedPanelMemory';
import { useCanvasPointPick } from './hooks/useCanvasPointPick';
import { useChainShapePicker } from './components/P_Shapes/ChainModule/useChainShapePicker';
import { useLayerColorPriorityResolution } from './components/P_Shapes/LayerList/useLayerColorPriorityResolution';
import { useShapesScreenshotExport } from './hooks/useShapesScreenshotExport';
import { useCursorPositionDisplay } from './hooks/useCursorPositionDisplay';
import { prepareArgsForApi } from './parameterHelpers';
import { findDependentModuleShapes, chainNodeToShapeModule } from './shapeModule';
import { askConfirm } from './stores/confirmStore';
import CombinationPanel from './components/P_Shapes/VectorShape/CombinationPanel';
import ChainModulesPanel from './components/P_Shapes/ChainModule/ChainModulesPanel';
import ShapePropsPanel from './components/P_Shapes/SidePanel/ShapePropsPanel';
import type { CurvatureHandle } from './components/P_Shapes/LatticePattern/LatticeElementForm';
import CurvatureHandleOverlay from './components/P_Shapes/LatticePattern/CurvatureHandleOverlay';
import BrushTipPreviewOverlay from './components/P_Shapes/VectorShape/BrushTipPreviewOverlay';
import CreatePatternPanel from './components/P_Shapes/LatticePattern/CreatePatternPanel';
import ShapeToolbar from './components/P_Shapes/Toolbar/ShapeToolbar';
import { useColorFillApply, type ColorFillConfig } from './components/P_Shapes/Toolbar/useColorFillApply';
import TextToolPanel from './components/P_Shapes/VectorShape/TextToolPanel';
import ShapeFooter from './components/P_Shapes/Toolbar/ShapeFooter';
import ShapesList from './components/P_Shapes/VectorShape/ShapesList';
import { useEditorStore } from './stores/editorStore';
import { useCanvasKeyboardShortcuts } from './hooks/useCanvasKeyboardShortcuts';
import { useCanvasDocContextMenu } from './hooks/useCanvasDocContextMenu';
import { usePanelToolSelection } from './components/P_Shapes/FloatingPanels/usePanelToolSelection';
import { useShapeEditPanelOrchestration } from './components/P_Shapes/FloatingPanels/useShapeEditPanelOrchestration';
import { usePanZoom } from './components/P_Shapes/ZoomTools/usePanZoom';
import { useShapesLayerGroups, LAYER_BG_SIZE } from './components/P_Shapes/LayerList/useShapesLayerGroups';
import { useSelectionRendering } from './components/P_Shapes/Selection/useSelectionRendering';
import { useHoverSelectOutlineOverlay } from './components/P_Shapes/Selection/useHoverSelectOutlineOverlay';
import { useShapeHoverAndClick } from './components/P_Shapes/Selection/useShapeHoverAndClick';
import { getOriginForPoints } from './components/P_Shapes/Transform/transformMath';
import { useLineBrushDrawing } from './components/P_Shapes/VectorShape/useLineBrushDrawing';
import { useHeightBrushDrawing } from './components/P_Shapes/LayerList/useHeightBrushDrawing';
import { useHeightMapPlacementClick } from './components/P_Shapes/LayerList/useHeightMapPlacementClick';
import { useHeightMapAddLayerConsumer } from './components/P_Shapes/LayerList/useHeightMapAddLayerConsumer';
import { makeStrokeLayerDraft } from './components/P_Shapes/FloatingPanels/HeightMapLabPanel';
import { useEraserTool } from './components/P_Shapes/VectorShape/useEraserTool';
import { useTransformHandles } from './components/P_Shapes/Transform/useTransformHandles';
import 'bootstrap/dist/css/bootstrap.min.css';
import SvgGrid, { currentGridLevelIndex, gridLevelWidth } from './components/P_Shapes/CanvasGrid/svg_grid';
import CanvasGridOverlay from './components/P_Shapes/CanvasGrid/CanvasGridOverlay';
import CanvasHeaderTools from './components/P_Shapes/Toolbar/CanvasHeaderTools';
import SelectionCentroidMarkers from './components/P_Shapes/Selection/SelectionCentroidMarkers';
import CanvasViewSync from './components/P_Shapes/ZoomTools/CanvasViewSync';
import SvgPoints from './components/P_Shapes/Selection/svg_points';
import BoundingBoxOverlay from './components/P_Shapes/Transform/BoundingBoxOverlay';
import PatternDrawOverlay from './components/P_Shapes/PatternDraw/PatternDrawOverlay';
import PatternDrawPanel from './components/P_Shapes/PatternDraw/PatternDrawPanel';
import { withoutPatternWrap } from './components/P_Shapes/PatternDraw/patternDrawWrap';
import RingOverlay from './components/P_Shapes/SmartShape/RingOverlay';
import OffsetPointsOverlay from './components/P_Shapes/SmartShape/OffsetPointsOverlay';
import CellBoxOverlay from './components/P_Shapes/LatticePattern/CellBoxOverlay';
import AreaHintOverlay from './components/P_Shapes/SmartShape/AreaHintOverlay';
import SavedPatternForm, { SAVED_PATTERN_SHAPE } from './components/P_Shapes/LatticePattern/SavedPatternForm';
import type { CellBox } from './components/P_Shapes/LatticePattern/LatticeElementForm';
import CutOverlay from './components/P_Shapes/SmartShape/CutOverlay';
import RingHandleOverlay from './components/P_Shapes/SmartShape/RingHandleOverlay';
import SvgImageLayers from './components/P_Shapes/PixelImage/SvgImageLayers';
import SvgHeightMapLayers from './components/P_Shapes/LayerList/SvgHeightMapLayers';
import HeightMapInactiveOverlay from './components/P_Shapes/LayerList/HeightMapInactiveOverlay';
import { useHeightMapAddLayerRequests } from './stores/heightMapAddLayerRequests';
import HeightMapToolbar, { HeightBrushConfigPanel } from './components/P_Shapes/Toolbar/HeightMapToolbar';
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
import { ReactiveLayersContext } from './reactiveHelpers';
import FloatingPanel from './components/P_Shapes/FloatingPanels/FloatingPanel';
import { GlassBackdropSync } from './components/P_Shapes/FloatingPanels/GlassBackdropSync';
import { GlassFrame } from './components/P_Shapes/FloatingPanels/GlassFrame';
import { GLASS_EDGE_FALLOFF_EVENT } from './components/P_Shapes/FloatingPanels/glassZoom';
import { GlassRefractionFilters } from './components/P_Shapes/FloatingPanels/GlassRefractionFilters';
import { GlassButtonRefraction } from './components/P_Shapes/FloatingPanels/GlassButtonRefraction';
import { GlassButtonBackgroundAnalysis } from './components/P_Shapes/FloatingPanels/GlassButtonBackgroundAnalysis';
import TestPanelContent from './components/P_Shapes/FloatingPanels/TestPanelContent';
import { getPanelChrome } from './components/P_Shapes/FloatingPanels/panelChrome';
import HeightMapLabPanel, { AddHeightLayerPanel } from './components/P_Shapes/FloatingPanels/HeightMapLabPanel';
import { useChannelDependencyHighlight } from './components/P_Shapes/Channels/useChannelDependencyHighlight';
import { useGridBackgroundFill } from './components/P_Shapes/CanvasGrid/useGridBackgroundFill';
import { useMouseOverDrawingArea } from './hooks/useMouseOverDrawingArea';
import { useResolvedPivots } from './components/P_Shapes/Transform/useResolvedPivots';
import { useLayerNamesRegistryPublish } from './components/P_Shapes/LayerList/useLayerNamesRegistryPublish';
import { useImageLayerRegistryPublish } from './components/P_Shapes/PixelImage/useImageLayerRegistryPublish';
import { useHeightLayerRegistryPublish } from './components/P_Shapes/LayerList/useHeightLayerRegistryPublish';
import { usePrefetchAppData } from './hooks/usePrefetchAppData';
import { usePerformHoleSubtraction } from './components/P_Shapes/VectorShape/usePerformHoleSubtraction';
import { useCanvasContextMenu } from './components/P_Shapes/Toolbar/useCanvasContextMenu';
import CanvasContextMenu from './components/P_Shapes/Toolbar/CanvasContextMenu';
import { useAmbiguousRightClick } from './components/P_Shapes/Selection/useAmbiguousRightClick';
import type { NearbyCanvasHandle } from './components/P_Shapes/Selection/canvasHandleRegistry';
import AmbiguousClickMenu from './components/P_Shapes/Selection/AmbiguousClickMenu';
import { useJoinPathTool } from './components/P_Shapes/VectorShape/useJoinPathTool';
import JoinPathOverlay from './components/P_Shapes/VectorShape/JoinPathOverlay';
import { useShapeSelection } from './components/P_Shapes/Selection/useShapeSelection';
import { useSidePanelTabEffects } from './components/P_Shapes/SidePanel/useSidePanelTabEffects';
import { useLibraryStore } from './stores/libraryStore';
import { useChannelLiveUpdate } from './components/P_Shapes/Channels/useChannelLiveUpdate';
import { useImageFollowRefresh } from './components/P_Shapes/SmartShape/useImageFollowRefresh';
import { collectMotif, remapIds, type MotifShape } from './components/P_Shapes/Library/patternMotif';
import './components/P_Shapes/Library/userShapes';
import { useLatticePanelEffects } from './components/P_Shapes/LatticePattern/useLatticePanelEffects';
import { useShapeBackendSync } from './hooks/useShapeBackendSync';
import { useShapeHoverFadeGuards } from './components/P_Shapes/VectorShape/useShapeHoverFadeGuards';
import { useSubtractEraseExemptStriping } from './components/P_Shapes/VectorShape/useSubtractEraseExemptStriping';
import { useSelectionDependentResets } from './components/P_Shapes/Selection/useSelectionDependentResets';
import { getFutureStyleDefaults, persistFutureStyleDefaults, type DefaultStyleByClass } from './components/P_Shapes/SidePanel/futureStyleDefaults';
import { useDeleteShapes } from './components/P_Shapes/VectorShape/useDeleteShapes';
import { useFitToShapes } from './components/P_Shapes/ZoomTools/useFitToShapes';
import { useShapeVisibilityToggles } from './components/P_Shapes/VectorShape/useShapeVisibilityToggles';
import FontLayerHeaderPanel from './components/P_FontCreator/FontLayerHeaderPanel';
import { useBboxDragHandlers } from './components/P_Shapes/Transform/useBboxDragHandlers';
import { useUnifiedLayers, type ImageLayerEntry, type HeightMapLayerMeta } from './components/P_Shapes/LayerList/useUnifiedLayers';
import { useImageLoading } from './components/P_Shapes/PixelImage/useImageLoading';
import ImageIntakeDialog, { imageFromClipboardEvent, NEW_IMAGE_LAYER } from './components/P_Shapes/PixelImage/ImageIntakeDialog';
import { markImagePaste } from './components/P_Shapes/PixelImage/imagePasteGuard';
import ImageToolbar from './components/P_Shapes/PixelImage/ImageToolbar';
import { createSvgShape, backendPolygonsToRings, allExteriorPoints, allShapePoints, cloneRings, applyShapeStyleOverride, ringsAreEqual, removeVerticesNearPoint } from './components/P_Shapes/VectorShape/svg_shape';
import { useUngroupShape } from './components/P_Shapes/VectorShape/useUngroupShape';
import { useRerollSmartShape } from './components/P_Shapes/SmartShape/useRerollSmartShape';
import { useGroupExplode } from './components/P_Shapes/SmartShape/useGroupExplode';
import { useGroupColorRule } from './components/P_Shapes/SmartShape/useGroupColorRule';
import { useCommitLineParams } from './components/P_Shapes/VectorShape/useCommitLineParams';
import { usePerformPathSplit } from './components/P_Shapes/VectorShape/usePerformPathSplit';
import { usePerformLineSplit } from './components/P_Shapes/VectorShape/usePerformLineSplit';
import { useCreateShapes } from './components/P_Shapes/VectorShape/useCreateShapes';
import { useCreatePatternHandler } from './components/P_Shapes/LatticePattern/useCreatePatternHandler';
import { useOutlineVectorPathDrawing } from './components/P_Shapes/VectorShape/useOutlineVectorPathDrawing';
import { useShapeBooleanOps } from './components/P_Shapes/VectorShape/useShapeBooleanOps';
import { useShapeConversion } from './components/P_Shapes/VectorShape/useShapeConversion';
import { getShapePreset } from './components/P_Shapes/SmartShape/shapePresets';
import { useShapeStyling } from './components/P_Shapes/VectorShape/useShapeStyling';
import { useShapeOperationHandlers } from './components/P_Shapes/VectorShape/useShapeOperationHandlers';
import { useShapeTransformApply } from './components/P_Shapes/VectorShape/useShapeTransformApply';
import GhostContentSync from './components/P_Shapes/VectorShape/useGhostPreviewOverlay';
import type { GhostBounds } from './components/P_Shapes/VectorShape/useGhostPreviewOverlay';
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
import { flattenHierarchicalRule, migrateFlatToHierarchical } from './components/P_Shapes/ParamValueEditors/groupColorRuleHelpers';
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
    SelectionMode,
    ShapeOriginData,
    ChainNodeData, ShapeModuleData,
    TextShapeParams,
    ShapeStyleOverride,
} from './types';

/** Stable fallback for `shapesPerLayer[uniActiveId] ?? {}` — a fresh `{}` literal changes
 *  reference every render and caused a "Maximum update depth exceeded" loop when resizing a
 *  just-inserted smart shape via the bbox handle. */
const EMPTY_SHAPES: ShapesDict = {};

const SHAPE_SCALE = 1//000; // must match SHAPE_SCALE in api.py

/** Turns a dev-facing action code ('UNION_SHAPES') into a title ("Union Shapes"); undefined for
 *  an empty code so the footer falls back to plain "Undo"/"Redo". */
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



// Off rather than removed: see BrushTipPreviewOverlay's render site below.
const BRUSH_TIP_CENTER_PREVIEW_ENABLED = false;

//  TODO: make functions accept the creation and deletion of multiple shapes at once for better undo/redo performance
function P_Shapes({ isPageActive = true }: { isPageActive?: boolean } = {}) {
    // Pages stay mounted (hidden via CSS), so window listeners stay live; this gates the keydown
    // handler so e.g. Ctrl+Z on /repetition doesn't undo a shape here.
    const isPageActiveRef = useRef(isPageActive);
    useEffect(() => { isPageActiveRef.current = isPageActive; }, [isPageActive]);
    const selectedVerticesRef = useRef<SVGGElement | null>(null);
    const windowManagerPanels = useEditorStore(s => s.panels);
    const windowManagerOpenPanel = useEditorStore(s => s.openPanel);
    // For simple click-to-open panels: reuses an existing instance instead of stacking a new one.
    // 'shape-edit'/'tool-config' have their own checks (tied to activeTab/shapeType).
    const windowManagerOpenOrFocusPanel = useEditorStore(s => s.openOrFocusPanel);
    const windowManagerClosePanel = useEditorStore(s => s.closePanel);
    const windowManagerSetPanelTitle = useEditorStore(s => s.setPanelTitle);
    const windowManagerSetPanelMinimized = useEditorStore(s => s.setPanelMinimized);
    const windowManagerEnsurePanelInView = useEditorStore(s => s.ensurePanelInView);
    const windowManagerMinimizePanelAsBubble = useEditorStore(s => s.minimizePanelAsBubble);
    const clearArmedPlacementOnPanelClose = useHeightMapAddLayerRequests(s => s.clearArmedPlacement);
    const selectedShapeIds = useEditorStore(s => s.selectedShapeIds);
    const setSelectedShapeIds = useEditorStore(s => s.setSelectedShapeIds);
    const hoveredShapeId = useEditorStore(s => s.hoveredShapeId);
    const setHoveredShapeId = useEditorStore(s => s.setHoveredShapeId);
    const drawingAreaRef = useRef<HTMLDivElement | null>(null);
    const drawInstance = useRef<Svg | null>(null);
    const cursorPosRef = useRef<HTMLSpanElement | null>(null);
    const ghostGroupRef = useRef<SVGGElement | null>(null);
    // Written by GhostContentSync's build effect, read by CanvasViewSync's positioning effect.
    const ghostBboxRef = useRef<GhostBounds | null>(null);
    const patternDraw = useEditorStore(s => s.patternDraw);
    // Stable `<g>` that CanvasViewSync transforms identically to the ghost, so portaled ghost
    // handles (via `transformTarget`) move in lockstep with it.
    const ghostHandlesGroupRef = useRef<SVGGElement | null>(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const shapeLayerGroupsRef = useRef<Map<string, any>>(new Map());
    const [currentShape, setCurrentShape] = useState<SvgPolygon | null>(null);
    const shapesPerLayer = useEditorStore(s => s.shapesPerLayer);
    const channels = useEditorStore(s => s.channels);
    const setShapesPerLayer = useEditorStore(s => s.setShapesPerLayer);
    const undoStack = useEditorStore(s => s.undoStack);
    const redoStack = useEditorStore(s => s.redoStack);
    const shapeType = useEditorStore(s => s.shapeType);
    const setShapeType = useEditorStore(s => s.setShapeType);
    // activeTab is declared here (before its first use as a hook argument).
    const [activeTab, setActiveTab] = useState('props'); // 'props', 'text', 'smart', 'module', 'lattice', 'pattern'
    const { lastRealToolRef, unselectPanelTool } = usePanelToolSelection({
        shapeType, setShapeType, activeTab, minimizePanelAsBubble: windowManagerMinimizePanelAsBubble,
    });

    useChannelDependencyHighlight();
    // Visible error surface for P_Shapes' own API calls.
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
    const setDumbShapeTool = useEditorStore(s => s.setDumbShapeTool);
    // Color Fill tool: paint applied to whichever shape is clicked next while shapeType === 'color-fill'.
    const colorFillConfig = useEditorStore(s => s.colorFillConfig);
    const setColorFillConfig = useEditorStore(s => s.setColorFillConfig);
    const [brushMenuOpen, setBrushMenuOpen] = useState(false);
    const brushMenuRef = useRef<HTMLDivElement>(null);
    const smartFormHost = useEditorStore(s => s.smartFormHost);
    const shapeInsertMode = useEditorStore(s => s.shapeInsertMode);
    const shapeDrawLockProportions = useEditorStore(s => s.shapeDrawLockProportions);
    const shapeDrawMirror = useEditorStore(s => s.shapeDrawMirror);
    // Stamp/Draw plumbing: where the ghost is pinned by the gesture, where the next insert is centred, and the
    // form's insert function (see useShapeInsertGestures.ts).
    const ghostOverrideRef = useRef<GhostOverride | null>(null);
    const ghostHiddenRef = useRef(false);
    const insertCenterOverrideRef = useRef<{ x: number; y: number } | null>(null);
    const smartInsertApiRef = useRef<SmartInsertApi | null>(null);
    const selectionMode = useEditorStore(s => s.selectionMode);
    const setSelectionMode = useEditorStore(s => s.setSelectionMode);
    const eraserMode = useEditorStore(s => s.eraserMode);
    const setEraserMode = useEditorStore(s => s.setEraserMode);
    const linePenOptions = useEditorStore(s => s.linePenOptions);
    const setLinePenOptions = useEditorStore(s => s.setLinePenOptions);
    // Outline and Vector Path each own a LinePenOptions slot independent of Brush.
    const outlineLinePenOptions = useEditorStore(s => s.outlineLinePenOptions);
    const setOutlineLinePenOptions = useEditorStore(s => s.setOutlineLinePenOptions);
    const vectorPathLinePenOptions = useEditorStore(s => s.vectorPathLinePenOptions);
    const setVectorPathLinePenOptions = useEditorStore(s => s.setVectorPathLinePenOptions);
    const linePenOptionsRef = useRef<LinePenOptions>({ ...DEFAULT_PEN_OPTIONS });
    const isErasingRef = useRef(false);
    // ── Unified layers ────────────────────────────────────────────────────────
    const {
        layers: uniLayers, setLayers: setUniLayers,
        activeId: uniActiveId,
        activeImageLayer,
        activeFontLayer,
        activeHeightMapLayer,
        isImageMode,
        isFontMode,
        isHeightMapMode,
        othersHidden: uniOthersHidden,
        undoStack: imgUndoStack, redoStack: imgRedoStack,
        setActive: uniSetActive,
        addShapesLayer: uniAddShapesLayer, addImageLayer: uniAddImageLayer, addFontLayer: uniAddFontLayer,
        addHeightMapLayer: uniAddHeightMapLayer,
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

    // A shape drawing tool left active under an image layer would draw on image-canvas clicks
    // (image interaction has its own handlers in SvgImageLayers.tsx).
    useEffect(() => {
        if (isImageMode) setShapeType('pan');
    }, [isImageMode, setShapeType]);

    // The toolbar DOM node is swapped on isImageMode toggle (ShapeToolbar vs ImageToolbar), but
    // GlassRefractionFilters' rebuild() only runs on mount/resize/this event, so the new toolbar
    // stayed untinted until an unrelated rebuild.
    useEffect(() => {
        window.dispatchEvent(new CustomEvent(GLASS_EDGE_FALLOFF_EVENT));
    }, [isImageMode]);

    // Ref mirror so getActiveContainer() reads the latest value without effect timing.
    const uniActiveIdRef = useRef(uniActiveId);
    uniActiveIdRef.current = uniActiveId;
    // buildProjectSnapshot's closure can be called after resetCanvasForNewOrOpenProject() with a
    // stale `uniLayers`; reading the ref avoids saving a new project's shape into the next one.
    const uniLayersRef = useRef(uniLayers);
    uniLayersRef.current = uniLayers;

    // Per-layer shapes view — only the active layer's shapes are exposed as `shapes`
    const shapes: ShapesDict = shapesPerLayer[uniActiveId] ?? EMPTY_SHAPES;
    // `targetLayerId` writes into that layer's bucket rather than the active one. The bucket (not
    // ShapeRecord.layerId metadata) is what ShapesList/click-selection read, so omitting it lands
    // shapes in the wrong layer for "Insert into" pickers.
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

    /** svg.js G for a shapes layer, created on the spot if the layer-group-sync effect hasn't run
     *  yet (layer just added in the same tick). Must mirror that effect's group creation exactly,
     *  since the effect skips layers already in `groups`. */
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
        // Layer-background rect as first child, as in useShapesLayerGroups.ts.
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

    // Split Path is Vector Path drawn while `substractMode` is on (see useOutlineVectorPathDrawing.ts).
    const vertexRemovalRadius = useEditorStore(s => s.vertexRemovalRadius);
    const eraserShape = useEditorStore(s => s.eraserShape);
    const setVertexRemovalRadius = useEditorStore(s => s.setVertexRemovalRadius);
    const substractMode = useEditorStore(s => s.substractMode);
    const setSubstractMode = useEditorStore(s => s.setSubstractMode);
    /** Toolbar toggle: newly drawn dumb shapes that intersect existing ones auto-merge via a
     *  backend union. Only ever consulted from the "add shapes" drawing-tool finish handlers
     *  (createShapes' allowAutoMerge param) — never applies to substract/erase/paste/lattice-insert.
     *  Also gates Join-Path endpoint bridging/auto-close in Vector Path (see `joinPathActive`). */
    const autoMergeOnDraw = useEditorStore(s => s.autoMergeOnDraw);
    const setAutoMergeOnDraw = useEditorStore(s => s.setAutoMergeOnDraw);
    const autoMergeOnDrawRef = useRef(false);
    useEffect(() => { autoMergeOnDrawRef.current = autoMergeOnDraw; }, [autoMergeOnDraw]);
    // Mutually exclusive with Split Path (Substract + Vector Path).
    useEffect(() => {
        if (substractMode && autoMergeOnDraw) setAutoMergeOnDraw(false);
    }, [substractMode, autoMergeOnDraw, setAutoMergeOnDraw]);
    const [selectVertices, setSelectVertices] = useState<boolean>(true);
    const [shapesInteractable, setShapesInteractable] = useState<boolean>(true);
    // Grid is drawn by CanvasGridOverlay.tsx; svg_grid.tsx is kept but inert (`showGrid={false}`).
    const [showGrid, setShowGrid] = useState<boolean>(true);
    const [showImageBackground, setShowImageBackground] = useState<boolean>(true);
    // PERF: `zoom` is deliberately NOT subscribed here -- the zoom joystick calls setZoom 60x/sec
    // and subscribing re-rendered this whole tree per tick. Read `useEditorStore.getState().zoom`
    // at event time, or subscribe in a small leaf component (CanvasGridOverlay, ZoomClassBadge).
    const setZoom = useEditorStore(s => s.setZoom);
    // PERF: same for `viewBoxCenter` (changes on every pan mousemove). Non-reactive snapshot read;
    // consumers only need the value as of the last render.
    const viewBoxCenter = useEditorStore.getState().viewBoxCenter;
    const setViewBoxCenter = useEditorStore(s => s.setViewBoxCenter);
    // "Anchor follows current view": when off, smart-shape ghost/insert centering freezes at the
    // viewBoxCenter captured at toggle time. Affects only smart-shape insertion targeting.
    const [positionFollowsCamera, setPositionFollowsCameraRaw] = useState(true);
    // Where the shape sits relative to the middle of the view while it follows the camera. Switching following on keeps the position the
    // shape had (it does not snap back to the middle); a double click on the toggle resets it to the middle.
    const [followOffset, setFollowOffset] = useState({ x: 0, y: 0 });
    const frozenViewCenterRef = useRef<{ x: number; y: number } | null>(null);
    const setPositionFollowsCamera = (follows: boolean) => {
        const live = useEditorStore.getState().viewBoxCenter;
        if (follows) {
            const at = frozenViewCenterRef.current ?? live;
            setFollowOffset({ x: at.x - live.x, y: at.y - live.y });
        } else {
            // Freeze where the shape actually is (the middle of the view plus its offset).
            frozenViewCenterRef.current = { x: live.x + followOffset.x, y: live.y + followOffset.y };
        }
        setPositionFollowsCameraRaw(follows);
    };
    const resetPositionFollow = () => { setFollowOffset({ x: 0, y: 0 }); setPositionFollowsCameraRaw(true); };
    if (!positionFollowsCamera) {
        if (frozenViewCenterRef.current === null) frozenViewCenterRef.current = viewBoxCenter;
    } else {
        frozenViewCenterRef.current = null;
    }
    const effectiveViewBoxCenter = positionFollowsCamera ? { x: viewBoxCenter.x + followOffset.x, y: viewBoxCenter.y + followOffset.y } : frozenViewCenterRef.current!;
    /** The canvas point the insert preview is centred on: the middle of the view plus where it was moved, or where it was frozen. */
    const getInsertCenter = () => { const live = useEditorStore.getState().viewBoxCenter; return positionFollowsCamera ? { x: live.x + followOffset.x, y: live.y + followOffset.y } : (frozenViewCenterRef.current ?? live); };
    // "Size follows camera": state lives here only to pass into SmartShapeForm as a controlled
    // prop; the form itself mutates its own size args while it is on.
    const [sizeFollowsCamera, setSizeFollowsCamera] = useState(true);
    // Quantized viewBoxCenter (16x tile spacing) for SvgGrid's `panAnchor`. A ref keeps object
    // identity stable until the quantized x/y change, so SvgGrid's `memo()` doesn't re-render
    // on every pan frame/wheel tick.
    const panAnchorRef = useRef({ x: 0, y: 0 });
    {
        // Non-reactive snapshot; fine since SvgGrid is inert here and the lattice-element
        // preview path doesn't read panAnchor.
        const cell = gridLevelWidth(currentGridLevelIndex(useEditorStore.getState().zoom)) * 16;
        const qx = Math.round(viewBoxCenter.x / cell) * cell;
        const qy = Math.round(viewBoxCenter.y / cell) * cell;
        if (panAnchorRef.current.x !== qx || panAnchorRef.current.y !== qy) {
            panAnchorRef.current = { x: qx, y: qy };
        }
    }
    const panAnchor = panAnchorRef.current;
    const isPanning = useEditorStore(s => s.isPanning);
    // True while Space is held but not yet dragging ("grab" cursor before "grabbing").
    const isSpacePanArmed = useEditorStore(s => s.isSpacePanArmed);
    const isPaintingDetailMap = useEditorStore(s => s.isPaintingDetailMap);
    const [svgIsReady, setSvgIsReady] = useState<boolean>(false);
    // Created eagerly (CanvasViewSync also lazily creates it) so the first marker render has a
    // non-null `transformTarget` instead of portaling into raw `svgRef` for one frame.
    useEffect(() => {
        if (svgIsReady && drawInstance.current && !ghostHandlesGroupRef.current) {
            const g = document.createElementNS('http://www.w3.org/2000/svg', 'g') as SVGGElement;
            g.setAttribute('class', 'ghost-handles-layer');
            drawInstance.current.node.appendChild(g);
            ghostHandlesGroupRef.current = g;
        }
    }, [svgIsReady]);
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
    const ghostPolygonsRef = useRef(ghostPolygons);
    ghostPolygonsRef.current = ghostPolygons;
    // Whether CanvasViewSync recenters `ghostPolygons` to viewBoxCenter (insert preview) or renders
    // them at absolute coordinates (buffer-drag preview of an already-placed shape).
    const [ghostRecenter, setGhostRecenter] = useState(true);
    // How far the Insert Shape anchor marker was dragged: the preview keeps that offset from the camera centre.
    const ghostAnchorOffsetRef = useRef({ x: 0, y: 0 });
    // Per-part fill colors, index-aligned with backendPolygonsToRings(ghostPolygons); null when no
    // color rule is active.
    const [ghostColors, setGhostColors] = useState<(string | undefined)[] | null>(null);
    // The Background Lattice panel's preview is the same ghost: these tell the overlay it is one (identity of the polygon array) and which cell is the centre.
    const latticeGhostRef = useRef<number[][][][] | null>(null);
    // The ghost set by the Create Pattern panel's own preview (drawn as thin outlines, see `.pattern-ghost`).
    const patternGhostRef = useRef<number[][][][] | null>(null);
    const latticeGhostCenterRef = useRef<number | null>(null);
    // The lattice ghost is at its real canvas position (a pinned lattice), not to be moved to the camera centre like an unplaced preview.
    const latticeGhostPlacedRef = useRef(false);
    const latticeCenterHover = useEditorStore(s => s.latticeCenterHover);
    // `ghostExtraScale` is store-backed, not state here: it changes every zoom tick and local
    // state re-rendered this whole tree.
    const [ghostTextPathD, setGhostTextPathD] = useState<string | null>(null);
    // Pre-insert position offset from TextToolPanel, so the ghost centers where the insert lands.
    const [ghostTextPositionOffset, setGhostTextPositionOffset] = useState<{ x: number; y: number } | null>(null);
    const [hiddenShapeIds, setHiddenShapeIds] = useState<Set<ShapeId>>(new Set());
    const hiddenShapeIdsRef = useRef<Set<ShapeId>>(new Set());
    useEffect(() => { hiddenShapeIdsRef.current = hiddenShapeIds; }, [hiddenShapeIds]);
    // Row/col/sub per ring (index i describes rings[i]). A side-map, not a ShapeRecord field,
    // because PreparedShape/setShapes/undo/redo copy ShapeRecord fields individually.
    const latticeCellPositionsByShapeIdRef = useRef<Record<ShapeId, [number, number, number][]>>({});
    // Symmetry-lattice class per lattice-insert shape; limits CreatePatternPanel's wallpaper groups.
    const latticeSymmetryByShapeIdRef = useRef<Record<ShapeId, 'rectangular' | 'square' | 'hexagonal' | 'other'>>({});
    const bboxDragRef = useRef<{ corner: 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w'; startX: number; startY: number; startBbox: {minX: number, maxX: number, minY: number, maxY: number} } | null>(null);
    const bboxOriginalRingsRef = useRef<Record<ShapeId, ShapeRings>>({});
    // PERF: bbox-resize preview goes into this ref + `updateBboxOverlayDom` (no re-render per
    // mousemove). The `bboxDragPreview` state is only for the buffer-handle drag, which is
    // throttled to ~5x/sec (`maybeFetchBufferPreview`).
    const bboxDragPreviewRef = useRef<{minX: number, maxX: number, minY: number, maxY: number} | null>(null);
    const [bboxDragPreview, setBboxDragPreview] = useState<{minX: number, maxX: number, minY: number, maxY: number} | null>(null);
    // Rotate/skew/buffer handle drag state (per-shape transform, vs the bbox-relative scale above).
    const transformDragRef = useRef<{ kind: 'rotate' | 'skew' | 'buffer'; startX: number; startY: number; centerX: number; centerY: number } | null>(null);
    const transformOriginalRingsRef = useRef<Record<ShapeId, ShapeRings>>({});
    const [activeTransformHandle, setActiveTransformHandle] = useState<'rotate' | 'skew' | 'buffer' | null>(null);
    // Called through refs because the long-lived bbox-drag effect below is registered once and
    // would otherwise close over stale versions (defined later as useCallbacks).
    const handleBufferSelectedRef = useRef<((distance: number) => void) | null>(null);
    const rebuildModuleShapeWithOpRef = useRef<((id: ShapeId, operation: 'rotate' | 'scale' | 'skew', params: Record<string, unknown>) => void) | null>(null);
    const selectedCountTracker = activeTab === 'edit-shapes' ? selectedShapeIds.length : -1

    // Selection alone does not open the 'props' panel; only right-click -> "Edit" does. Once open
    // it follows selection changes (useSidePanelTabEffects.ts) and closes when selection clears.
    const [shapeEditPanelOpen, setShapeEditPanelOpen] = useState(false);
    // With nothing selected, select the right-clicked shape first so "Edit" edits that shape.
    // A given id (the Shapes list's edit action) is selected first unless it already is.
    const openShapeEditPanel = (id?: ShapeId) => {
        if (id !== undefined) {
            if (!selectedShapeIds.some(([sid]) => sid === id)) selectShapes(new MouseEvent('contextmenu'), [[id, [], []]]);
        } else if (selectedShapeIds.length === 0 && contextMenuTargetShapeId !== null) {
            selectShapes(new MouseEvent('contextmenu'), [[contextMenuTargetShapeId, [], []]]);
        }
        setShapeEditPanelOpen(true);
        setActiveTab('props');
    };
    useEffect(() => {
        if (selectedShapeIds.length === 0) setShapeEditPanelOpen(false);
    }, [selectedShapeIds]);
    // The 'props' tab edits shapes of ONE layer, so leaving a layer closes it and remembers the
    // selection; re-entering restores it, dropping deleted shapes. Scoped to 'props' only
    // ('smart'/'module' aren't shape-specific). onLeave always clears selection.
    useScopedPanelMemory<string, SelectedShapeEntry[]>(
        uniActiveId,
        () => {
            setSelectedShapeIds([]);
            if (activeTab === 'props' && shapeEditPanelOpen && selectedShapeIds.length > 0) {
                setShapeEditPanelOpen(false);
                return selectedShapeIds;
            }
            return undefined;
        },
        (enteredLayerId, remembered) => {
            const layerShapes = shapesPerLayer[enteredLayerId] ?? EMPTY_SHAPES;
            const stillPresent = remembered.filter(entry => layerShapes[entry[0]]);
            if (stillPresent.length > 0) {
                setSelectedShapeIds(stillPresent);
                setActiveTab('props');
                setShapeEditPanelOpen(true);
            }
        },
    );
    // Same as above for Height Map tool panels: leaving ANY height-map layer closes them and
    // remembers which kinds were open. `onEnter` must pass titles like HeightMapToolbar.tsx does
    // (a titleless reopen shows the raw kind string).
    const nowHeightLayerId = isHeightMapMode ? uniActiveId : null;
    useScopedPanelMemory<string, string[]>(
        nowHeightLayerId,
        (leftHeightLayerId) => {
            const openKinds = Object.values(windowManagerPanels)
                .filter(p => p.kind === `height-map-add-layer:${leftHeightLayerId}`
                    || p.kind === `height-map-layer-editor:${leftHeightLayerId}`
                    || p.kind === 'height-brush-config')
                .map(p => p.kind);
            if (openKinds.length === 0) return undefined;
            Object.values(windowManagerPanels).forEach(p => {
                if (openKinds.includes(p.kind)) windowManagerClosePanel(p.id);
            });
            return openKinds;
        },
        (enteredHeightLayerId, remembered) => {
            const layerName = activeHeightMapLayer?.name ?? 'Height Map Layer';
            remembered.forEach(kind => windowManagerOpenOrFocusPanel(kind, {
                title: kind === `height-map-layer-editor:${enteredHeightLayerId}` ? `${layerName} -- Settings`
                    : kind === `height-map-add-layer:${enteredHeightLayerId}` ? `${layerName} -- Add Shape`
                    : kind === 'height-brush-config' ? 'Height Brush'
                    : undefined,
                minimizedVariant: 'bubble',
            }));
        },
    );
    const { onShapeEditBeforeClose, onShapeEditBeforeMinimize, onShapeEditRestoreFromBubbleOrFocus } = useShapeEditPanelOrchestration({
        activeTab, setActiveTab, shapeEditPanelOpen, setShapeEditPanelOpen, editTextShapeId,
        selectedShapeIds, selectedCountTracker, windowManagerPanels, windowManagerOpenPanel,
        windowManagerClosePanel, windowManagerSetPanelMinimized, windowManagerEnsurePanelInView,
        windowManagerSetPanelTitle, setShapeType, lastRealToolRef, unselectPanelTool,
    });
    // Preset the Smart Shape tab opens pre-selected on; consumed once on SmartShapeForm's mount
    // and left stale (harmless).
    const [pendingSmartShapePresetId, setPendingSmartShapePresetId] = useState<string | undefined>(undefined);
    // Same one-shot pattern for a generator; mutually exclusive with the preset (set together).
    const [pendingSmartShapeGeneratorName, setPendingSmartShapeGeneratorName] = useState<string | undefined>(undefined);
    const [pendingSavedPatternId, setPendingSavedPatternId] = useState<string | undefined>(undefined);
    // Constant: no UI changes it, so the background-lattice preview is fixed at 'Square'.
    const latticeElementType: 'Square' | 'Hexagon' | 'Triangle' | 'Cairo Pentagon' | 'Octa-Square: Octagon' | 'Octa-Square: Square' | '' = 'Square';
    const [latticeElementParams, setLatticeElementParams] = useState<Record<string, any>>({});
    // One-shot lattice type (+ args) pre-selection in LatticeElementForm (see handleUseDetectedCandidate).
    const [pendingLatticeSelection, setPendingLatticeSelection] = useState<{ name: string; args?: Record<string, unknown> } | null>(null);
    // Target layer for the next "Use this candidate" lattice insert. A ref because the insert
    // callbacks have empty deps; cleared on insert so it can't leak into a later insert.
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
    /** Tracks selectVertices without stale closure issues in event handlers */
    const selectVerticesRef = useRef(selectVertices);
    /** Pre-vertex-drag snapshot of shape points for state finalization */
    const preVertexDragSnapshotRef = useRef<Record<ShapeId, ShapeRings>>({});
    /** Maps each SVG polygon node → its current owning ShapeId, updated on merge/ungroup. */
    const elementToShapeIdRef = useRef<WeakMap<object, ShapeId>>(new WeakMap());
    /** Refs to current shapes/selection so drawing handlers can read them without re-registering.
     *
     *  Invariant behind the exhaustive-deps disables in this file: drawing-tool effects omit
     *  helpers (createShapes, performHoleSubtraction, deleteShapes, updateShapes,
     *  handleCopySelected) from deps because re-registering would drop in-progress drags. That is
     *  safe ONLY if each helper reads state via a ref (shapesRef.current) or a functional
     *  setState updater, never the outer `shapes`. New helpers added to such effects must follow
     *  the same rule. */
    const shapesRef = useRef<ShapesDict>({});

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
    // See useBboxDragHandlers.ts on `setIsPivotDragging` (pivot jumped while dragging).
    const [isPivotDragging, setIsPivotDragging] = useState(false);
    const { pickingRotCenter, onStartPickCenter, onStartAnchorPick, onCancelAnchorPick } =
        useCanvasPointPick(drawInstance, drawingAreaRef, setCustomRotCenter);
    // Draggable anchor/vanishing_point/concentric_offset markers for the currently-open
    // SmartShapeForm (insert or update mode) — reported up via onOffsetMarkersChange, rendered
    // by OffsetPointsOverlay. null when the form is closed or the shape has none of the triples.
    const [offsetMarkers, setOffsetMarkers] = useState<OffsetMarker[] | null>(null);
    const offsetMarkersRef = useRef(offsetMarkers);
    offsetMarkersRef.current = offsetMarkers;
    // The lattice position marker the Create Pattern panel put into `offsetMarkers` (shared with a smart shape's own handles): only that one is its to remove.
    const latticeMarkerRef = useRef<OffsetMarker | null>(null);
    const [cellBox, setCellBox] = useState<CellBox | null>(null);
    // The smart shape preview's own box (patterns sized by scale / aspect ratio), same handles as the lattice cell's.
    const [shapeBox, setShapeBox] = useState<CellBox | null>(null);
    // Cut-line handles for SmartShapeForm in 'update' mode (onCutMarkersChange -> CutOverlay); null
    // when closed, inserting, or the shape has < 2 cut boundaries.
    const [cutMarkers, setCutMarkers] = useState<CutMarker[] | null>(null);
    // Ring-radius handles + "+" add buttons (onRingMarkersChange/onAddMarkersChange ->
    // RingHandleOverlay); null under the same conditions as cutMarkers.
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
    const { sendSvgToBackend, deleteSvgsFromBackend, discardCreatedShapes } = useShapeBackendSync();

    const { selectShapes, selectShapesLocally } = useShapeSelection({
        shapesRef, selectVerticesRef, setSelectedShapeIds,
    });

    useSidePanelTabEffects({
        activeTab, setActiveTab, selectedShapeIds, shapes,
        setGhostPolygons, setGhostColors, setGhostTextPathD, shapeEditPanelOpen,
    });

    // Prefetch smart shape data on mount so panels open instantly.
    usePrefetchAppData(
        setPreloadedShapesData, setPreloadedRandomizersData, setPreloadedWiggleDefaults,
        setPreloadedLatticesData, setPreGeneratedLattices, setApiError,
    );

    // Keep refs in sync so drawing-handler closures can read current values without re-registering
    useEffect(() => { linePenOptionsRef.current = linePenOptions; }, [linePenOptions]);
    useEffect(() => { shapesRef.current = shapes; }, [shapes]);
    useEffect(() => { unlockedGroupIdsRef.current = unlockedGroupIds; }, [unlockedGroupIds]);
    useEffect(() => { selectVerticesRef.current = selectVertices; }, [selectVertices]);

    // The global library (saved shapes and patterns): loaded once; its shapes show up as presets in Browse Shapes.
    useEffect(() => { void useLibraryStore.getState().load(); }, []);

    useLatticePanelEffects({
        latticeElementType, preGeneratedLattices, setLatticeElementParams,
    });

    useSelectionDependentResets({ selectedShapeIds, setRotCenterMode });

    const pushUndoableAction = useEditorStore(s => s.pushUndoableAction);
    const cleanRedoStack = useEditorStore(s => s.cleanRedoStack);

    // Ref mirrors: the delegated canvas click handler registers once (`[svgIsReady]`), so it must
    // read these via refs. Each is assigned where the real function is defined (needs `shapes`),
    // safe because it is only invoked by a later user click.
    const applyStyleToIdsRef = useRef<(ids: ShapeId[], patch: Partial<ShapeStyleOverride>) => void>(() => {});
    // Color Fill click-to-paint (see useColorFillApply.ts).
    const applyColorFillRef = useRef<(id: ShapeId) => void>(() => {});
    // Double-click-to-focus; same ref-sync reason as above.
    const fitToShapesRef = useRef<(explicitIds?: string[]) => void>(() => {});

    const { addHoverListeners, fadeOutAndRemove, isShapeExemptFromSubtractErase } = useShapeHoverFadeGuards({
        elementToShapeIdRef, hiddenShapeIdsRef,
    });

    const tryAutoMergeNewShape = useAutoMergeNewShape({
        shapesRef, hiddenShapeIdsRef, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners,
    });

    // deleteShapes is defined much later; createShapes' undo closure calls it through this ref
    // (assigned at its definition, only invoked after first render).
    const deleteShapesRef = useRef<(ids: ShapeId[], originType?: OriginType) => void>(() => {});

    // "Apply to future" style defaults, localStorage-backed (SidePanel/futureStyleDefaults.ts).
    // Ref-mirrored because createShapes is a stable closure that must read the current value.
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

    useEffect(() => {
        if (drawingAreaRef.current && !drawInstance.current) {
            drawInstance.current = SVG().addTo(drawingAreaRef.current).size('100%', '100%').viewbox(-5000, -5000, 10000, 10000);
            setSvgIsReady(true);
        }
    }, []);

    // Disable text selection app-wide during any canvas drag (a class on `documentElement`),
    // since the accidental selection hits panel text. `mouseup` is on `window` because a drag
    // can end anywhere.
    useEffect(() => {
        const el = drawingAreaRef.current;
        if (!el) return;
        const onMouseDown = () => document.documentElement.classList.add('canvas-drag-no-select');
        const onMouseUp = () => document.documentElement.classList.remove('canvas-drag-no-select');
        el.addEventListener('mousedown', onMouseDown);
        window.addEventListener('mouseup', onMouseUp);
        return () => {
            el.removeEventListener('mousedown', onMouseDown);
            window.removeEventListener('mouseup', onMouseUp);
            document.documentElement.classList.remove('canvas-drag-no-select');
        };
    }, []);

    useCursorPositionDisplay(drawingAreaRef, drawInstance, cursorPosRef);

    useShapesLayerGroups(shapeLayerGroupsRef, drawInstance, svgIsReady, uniLayers, uniActiveId);

    // Every layer's shapes, not just the active layer's: a layer's edge/fill colours apply to all of its shapes.
    const shapesOfAllLayers = useMemo(() => Object.assign({}, ...Object.values(shapesPerLayer)) as ShapesDict, [shapesPerLayer]);
    useLayerColorPriorityResolution(uniLayers, shapesOfAllLayers);

    // Delegated hover/click: one listener set on the SVG root instead of 3 per shape.
    useShapeHoverAndClick(
        drawInstance, svgIsReady, elementToShapeIdRef, shapesRef, setHoveredShapeId,
        selectShapes, applyColorFillRef, fitToShapesRef,
    );

    // Mouse-over-canvas tracking (enables arrow-key movement).
    const { ref: mouseOverDrawingArea, isOver: mouseOverDrawingAreaReactive } = useMouseOverDrawingArea(drawingAreaRef);
    // True while a pointer is held down on a control inside a floating panel (a slider being dragged, say): the brush tip
    // preview stays visible then, so you see the tip change as you resize it.
    const [panelControlDragging, setPanelControlDragging] = useState(false);
    useEffect(() => {
        const down = (e: PointerEvent) => { if ((e.target as Element | null)?.closest?.('.floating-panel')) setPanelControlDragging(true); };
        const up = () => setPanelControlDragging(false);
        window.addEventListener('pointerdown', down, true);
        window.addEventListener('pointerup', up, true);
        window.addEventListener('pointercancel', up, true);
        return () => {
            window.removeEventListener('pointerdown', down, true);
            window.removeEventListener('pointerup', up, true);
            window.removeEventListener('pointercancel', up, true);
        };
    }, []);

    useGridBackgroundFill(drawInstance, showGrid);

    useShapesScreenshotExport(drawInstance, svgIsReady, shapes);

    // `matchSourceLayout` reuses the source layer's size/position (color-score output is
    // pixel-identical); crop-to-tile results are smaller and would stretch, so they get a fresh layout.
    const {
        addAnalysisImageLayer, addColorScoreLayer, addCroppedTileLayer, addEdgeExtendedLayer,
        imgLoadFromUrl, handleLoadImageFromEl, handleFitToLayer,
    } = useImageLoading({ activeImageLayer, uniLayers, setUniLayers, uniSetActive, imgPushAction, uniLoadFromImageEl });

    // A pasted image (bitmap or copied file) or a file chosen in File > Open asks which image layer gets it (ImageIntakeDialog).
    useEffect(() => {
        const onPaste = (e: ClipboardEvent) => {
            if (!isPageActiveRef.current) return;
            const image = imageFromClipboardEvent(e);
            if (!image) return;
            // No focus needed anywhere: an image paste works wherever the focus is. Only a paste into a text field that carries text as well (copied
            // from a page, say) stays with the field.
            const t = e.target as HTMLElement | null;
            const inTextField = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
            if (inTextField && Array.from(e.clipboardData?.types ?? []).includes('text/plain')) return;
            e.preventDefault();
            markImagePaste();
            useEditorStore.getState().setPendingImage(image);
        };
        window.addEventListener('paste', onPaste);
        return () => window.removeEventListener('paste', onPaste);
    }, []);
    const suppressInsertPanelRef = useRef(false);
    const insertIntakeImage = useCallback((img: HTMLImageElement, fileName: string | undefined, target: string, newLayerName?: string) => {
        if (target === NEW_IMAGE_LAYER) {
            suppressInsertPanelRef.current = true; // the new layer is filled right away: no empty-layer "open image" panel
            const id = uniAddImageLayer();
            setTimeout(() => { handleLoadImageFromEl(img, fileName, id); suppressInsertPanelRef.current = false; }, 60);
            // The name the user typed wins over the one the layer takes from the file (which is set when the image has loaded).
            if (newLayerName) setTimeout(() => uniUpdateLayerProps(id, { name: newLayerName }), 200);
        } else {
            uniSetActive(target);
            handleLoadImageFromEl(img, fileName, target);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the callees read live state through refs
    }, [uniAddImageLayer, uniSetActive, handleLoadImageFromEl]);

    // Switching from an image layer to another kind of layer really closes the image panels (they only make sense on an image layer);
    // switching to an image layer that has no image yet opens the "Insert Image" panel.
    const previousActiveLayerRef = useRef<{ id: string; image: boolean } | null>(null);
    useEffect(() => {
        const layer = uniLayersRef.current.find(l => l.id === uniActiveId);
        const prev = previousActiveLayerRef.current;
        previousActiveLayerRef.current = layer ? { id: layer.id, image: layer.kind === 'image' } : null;
        if (!layer || prev?.id === layer.id) return;
        if (layer.kind !== 'image') {
            if (!prev?.image) return;
            for (const p of Object.values(useEditorStore.getState().panels)) if (p.kind.startsWith('image-')) windowManagerClosePanel(p.id);
        } else if (!(layer as ImageLayerEntry).dataUrl && !suppressInsertPanelRef.current) {
            windowManagerOpenOrFocusPanel('image-insert', {
                title: 'Insert Image', defaultBounds: { x: 140, y: 100, width: 300, height: 220 }, minimizedVariant: 'bubble', neverRestoreMinimized: true,
            });
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reacts to the active layer changing only
    }, [uniActiveId]);

    const promoteSelectedShapes = useSelectionRendering(shapes, hoveredShapeId, selectedShapeIds, hiddenShapeIds, shapesRef, drawInstance, shapeType, shapesInteractable, svgIsReady);

    useHoverSelectOutlineOverlay(shapesRef, hoveredShapeId, selectedShapeIds, drawInstance, svgIsReady);

    const { toggleGroupUnlock, toggleAllVisibility, toggleAllGroupLock, toggleShapeVisibility } = useShapeVisibilityToggles({
        shapes, hiddenShapeIds, setHiddenShapeIds, unlockedGroupIds, setUnlockedGroupIds,
    });

    // performPathSplit/performHoleSubtraction are defined further below, so the hook takes them
    // ref-indirected (see useCreateShapes.ts's deleteShapesRef). Each ref is assigned where the
    // real function is defined (the hover/fade pair: where their hook is called).
    const performPathSplitRef = useRef<(shapeIds: ShapeId[], pathPoints: Point[]) => void | Promise<void>>(() => {});
    const performLineSplitRef = useRef<(shapeIds: ShapeId[], cutPathPoints: Point[]) => void>(() => {});
    const performHoleSubtractionRef = useRef<(shapeIds: ShapeId[], holePath: Point[]) => void | Promise<void>>(() => {});
    const fadeOutAndRemoveRef = useRef<(node: Element) => void>(() => {});
    const isShapeExemptFromSubtractEraseRef = useRef<(shapeId: ShapeId, shapeRecord: ShapeRecord) => boolean>(() => false);
    useOutlineVectorPathDrawing({
        drawingAreaRef, drawInstance, shapeType, substractMode, shapesInteractable,
        isPanning, draggingBodyRef, draggingPoints, bboxDragRef, shapesRef,
        elementToShapeIdRef, selectShapes, stopDrawing, createShapes,
        performPathSplitRef, performLineSplitRef, performHoleSubtractionRef, fadeOutAndRemoveRef,
        isShapeExemptFromSubtractEraseRef,
    });

    // Join Path runs while Vector Path is active, `autoMergeOnDraw` is on and Subtract is off.
    const isVectorPathToolActive = shapeType === 'vector-path' || shapeType === 'draw-vector-path';
    const joinPathActive = isVectorPathToolActive && autoMergeOnDraw && !substractMode;
    const { firstPick: joinPathFirstPick, hoverPick: joinPathHoverPick } = useJoinPathTool({
        active: joinPathActive, isPanning, drawingAreaRef, drawInstance, getActiveContainer, shapesRef,
        elementToShapeIdRef, setShapes, addHoverListeners,
    });

    const updateShapes = (shapeUpdateArr: ShapeObjItem[], originType: OriginType = 'action', confirmed = false): void => {
        // Warn only on geometry changes (style edits don't affect dependent chain shapes), using
        // the same `findDependentModuleShapes` + window.confirm as delete. Fires on every
        // geometry-changing commit, so may be naggy for heavily-referenced shapes.
        if (originType === 'action') {
            const changedIds = shapeUpdateArr
                .filter(u => {
                    const old = shapesRef.current[u.id];
                    return !!old && !ringsAreEqual(old.shapeInstance.rings, (u.shapeInstance as SvgShape).rings);
                })
                .map(u => u.id);
            if (changedIds.length > 0) {
                const dependents = findDependentModuleShapes(shapesRef.current, changedIds);
                if (dependents.length > 0 && !confirmed) {
                    const names = dependents.map(d => d.label || d.id).join(', ');
                    void askConfirm({ title: 'Other shapes depend on this', confirmLabel: 'Edit anyway', message:
                        `Editing this will affect ${dependents.length} shape${dependents.length > 1 ? 's' : ''} that depend${dependents.length > 1 ? '' : 's'} on it: ${names}.\n\n` +
                        `They won't change now, but the next time they're rebuilt (reroll, a transform-handle drag, or reloading the project) they may no longer match this shape's new geometry.`,
                    }).then(ok => { if (ok) updateShapes(shapeUpdateArr, originType, true); });
                    return;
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
                    // Preserve untouched fields (label, origin, layerId, ...); dropping them lost
                    // shape names after update/undo.
                    newShapes[id] = {
                        ...newShapes[id],
                        id,
                        shapeInstance: shapeInstance as SvgShape,
                        shapeClass,
                        ...(label !== undefined ? { label } : {}),
                        ...(origin !== undefined ? { origin } : {}),
                        ...(skeleton !== undefined ? { skeleton } : {}),
                        ...(styleOverride !== undefined ? { styleOverride } : {}),
                        // updateShapes is the single choke point for all modifications.
                        updatedAt: new Date().toISOString(),
                    };
                    // Geometry updates create a new node with blank inline style; re-apply the override.
                    applyShapeStyleOverride(newShapes[id].shapeInstance.node as SVGElement, newShapes[id].styleOverride, false, newShapes[id].shapeInstance.isLine);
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

    useTransformHandles({
        selectedShapeIds, shapesInteractable, drawingAreaRef, drawInstance, shapes, shapesRef,
        elementToShapeIdRef, draggingPoints, draggingBodyRef, lastBodyCoordsRef,
        bodyDragOriginalRingsRef, preVertexDragSnapshotRef, transformDragRef, pivotDragRef,
        pivotDragLastPosRef, bboxDragRef,
        bboxDragPreviewRef, bboxOriginalRingsRef,
        transformOriginalRingsRef,
        resolvedRotatePivotRef, resolvedSkewPivotRef, rebuildModuleShapeWithOpRef,
        handleBufferSelectedRef, setGhostPolygons, setGhostRecenter,
        setBboxDragPreview, setActiveTransformHandle, setShapes,
        updateShapes, sendSvgToBackend, ringsAreEqual, setIsPivotDragging,
    });

    usePanZoom(drawingAreaRef, drawInstance);

    // Kept fresh for useOutlineVectorPathDrawing's ref-indirected call.
    fadeOutAndRemoveRef.current = fadeOutAndRemove;

    const performHoleSubtraction = usePerformHoleSubtraction({ shapesRef, setShapes });
    performHoleSubtractionRef.current = performHoleSubtraction;

    // Split Path: cuts closed dumb/smart polygons along the drawn line via /api/split-path (one
    // new shape per piece), when substractMode is on. LINE-shape targets go through
    // `performLineSplitRef` instead (see `dispatchVectorPathSubstract` in useOutlineVectorPathDrawing.ts).
    const performPathSplit = usePerformPathSplit({
        drawInstance, getActiveContainer, shapesRef, elementToShapeIdRef, setShapes,
        addHoverListeners,
    });
    performPathSplitRef.current = performPathSplit;

    // Substract cutting a LINE-shape target (distinct from the closed-polygon split above).
    const performLineSplit = usePerformLineSplit({
        getActiveContainer, shapesRef, elementToShapeIdRef, setShapes, addHoverListeners,
    });
    performLineSplitRef.current = performLineSplit;

    isShapeExemptFromSubtractEraseRef.current = isShapeExemptFromSubtractErase;

    useSubtractEraseExemptStriping({
        shapeType, substractMode, eraserMode, isShapeExemptFromSubtractErase,
    });

    useLineBrushDrawing({
        shapeType, isPanning, substractMode, linePenOptions, shapesInteractable, drawingAreaRef,
        drawInstance, linePenOptionsRef, tipCacheRef, shapesRef, isShapeExemptFromSubtractErase,
        performHoleSubtraction, getActiveContainer, createShapes, setSelectedShapeIds,
    });

    // Not built on useLineBrushDrawing (see useHeightBrushDrawing.ts). Tip config is read via a
    // ref so a mid-drag change doesn't re-trigger the hook's effect.
    const heightBrushLinePenOptionsForPreview = useEditorStore(s => s.heightBrushLinePenOptions);
    const heightBrushLinePenOptionsRef = useRef(heightBrushLinePenOptionsForPreview);
    useEffect(() => {
        heightBrushLinePenOptionsRef.current = heightBrushLinePenOptionsForPreview;
    }, [heightBrushLinePenOptionsForPreview]);
    useHeightBrushDrawing({
        shapeType, isPanning, drawingAreaRef, drawInstance, linePenOptionsRef: heightBrushLinePenOptionsRef,
        onCommitStroke: points => {
            if (!activeHeightMapLayer) return;
            const { heightBrushLinePenOptions, heightBrushPeak, heightBrushProfile, heightBrushExpr, heightBrushCurvePoints } = useEditorStore.getState();
            const stroke = makeStrokeLayerDraft(points, {
                radius: heightBrushLinePenOptions.penScaleX, peak: heightBrushPeak,
                profile: heightBrushProfile, expr: heightBrushExpr, curvePoints: heightBrushCurvePoints,
                tipHeightPercent: heightBrushLinePenOptions.penScaleYPercent,
                tipAngle: heightBrushLinePenOptions.tipAngle,
            });
            uniUpdateLayerProps(activeHeightMapLayer.id, { layers: [...activeHeightMapLayer.layers, stroke] });
        },
    });

    useHeightMapPlacementClick(drawingAreaRef, drawInstance);
    // Must stay mounted unconditionally: gated on a panel being open, click-to-place shapes
    // never reached the layer when Settings was closed.
    useHeightMapAddLayerConsumer(uniLayers, uniUpdateLayerProps);

    useEraserTool({
        shapeType, eraserMode, vertexRemovalRadius, eraserShape, drawingAreaRef, drawInstance, shapesRef,
        isShapeExemptFromSubtractErase, removeVerticesNearPoint, ringsAreEqual, isErasingRef,
        setShapes, getActiveContainer, addHoverListeners,
    });

    // Do not add an outside-click close for `brushMenuOpen`: `brushMenuRef` wraps only the toolbar
    // button, so it fired on every click inside the Brush FloatingPanel and blanked its content.
    // `brushMenuOpen` is driven by the `configToolActive === 'brush'` effect in ShapeToolbar.tsx.

    // Fits to `explicitIds` if given, else the selection, else every shape.
    const fitToShapes = useFitToShapes({ isFontMode, activeFontLayer, isHeightMapMode, activeHeightMapLayer, shapes, selectedShapeIds, uniLayers });
    fitToShapesRef.current = fitToShapes;
    // Double click in the Shapes list (or its zoom action): the view fits the shape's bounding box with a 20% margin around it.
    const zoomToShape = (id: string) => {
        const rec = allShapesDict[id] ?? shapes[id];
        if (!rec) return;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const [x, y] of allExteriorPoints(rec.shapeInstance.rings)) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
        if (minX === Infinity) return;
        const maxDim = Math.max(maxX - minX, maxY - minY, 1);
        const { setZoom, setViewBoxCenter } = useEditorStore.getState();
        setZoom(Math.min(10000 / (maxDim * 1.2), 1e6));
        setViewBoxCenter({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 });
    };

    const {
        handleInsertLatticeAsDumbShapes, materializeLatticeCell, getLatticeCellForShapeId,
        handleInsertCenterElementCb,
    } = useLatticeInsertion({
        drawInstance, getActiveContainer, getOrCreateShapeLayerGroup, shapesRef,
        latticeCellPositionsByShapeIdRef, latticeSymmetryByShapeIdRef,
        createShapes, setLastLatticeId, setLastLatticeCenterId,
        candidateInsertTargetLayerIdRef, setLatticeElementParams,
    });

    // Must be called after materializeLatticeCell (passed as a plain argument).
    const { onStartChainPicking, onChainHoverShape } = useChainShapePicker(
        drawInstance, drawingAreaRef, elementToShapeIdRef, latticeCellPositionsByShapeIdRef,
        shapesRef, materializeLatticeCell, setHoveredShapeId,
    );

    const { deleteShapes, deleteVertices, clearAll } = useDeleteShapes({
        shapesRef, shapes, hoveredShapeId, setHoveredShapeId, setShapes, setSelectedShapeIds,
        setCurrentShape, sendSvgToBackend, updateShapes,
    });
    // See deleteShapesRef near createShapes.
    deleteShapesRef.current = deleteShapes;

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

    const { resolvedRotatePivot, resolvedSkewPivot } = useResolvedPivots(
        shapes, selectedShapeIds, resolvedRotatePivotRef, resolvedSkewPivotRef,
    );

    const bboxDragHandlers = useBboxDragHandlers({
        selectedShapeIds, shapes, setShapes, sendSvgToBackend, bboxDragRef, bboxOriginalRingsRef,
        setBboxDragPreview, transformOriginalRingsRef, transformDragRef, setActiveTransformHandle,
        pivotDragRef, pivotDragLastPosRef, resolvedRotatePivot, resolvedSkewPivot, setIsPivotDragging,
    });

    // Used by CreatePatternPanel, ChainModulesPanel and UnifiedLayersPanel.
    const {
        allShapesAcrossLayers, shapeCountByLayerId, shapeEntries, shapesLayerOptions,
        imageLayerOptions, shapesDataForPattern, loadedShapeEntries,
    } = useShapesDerivedData(shapesPerLayer, uniLayers);

    useLayerNamesRegistryPublish(shapesLayerOptions, uniLayers);
    // One-way bridge so the 3D editor can project live image layers.
    useImageLayerRegistryPublish(imageLayerOptions);
    const imageLayerOptionsRef = useRef(imageLayerOptions);
    imageLayerOptionsRef.current = imageLayerOptions;
    // Same, so the 3D editor can import live height maps as meshes.
    useHeightLayerRegistryPublish(uniLayers.filter(l => l.kind === 'height-map') as HeightMapLayerMeta[], shapesDataForPattern);

    // shapes is already scoped to the active layer — no filter needed
    const activeLayerShapes = shapes;
    const allShapesDict = shapesOfAllLayers;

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

    const storeUndoLast = useEditorStore(s => s.undoLast);
    const storeRedoLast = useEditorStore(s => s.redoLast);
    const undoLast = (_e: KeyboardEvent | React.MouseEvent) => storeUndoLast();
    const redoLast = (_e: KeyboardEvent | React.MouseEvent) => storeRedoLast();

    // Ghost rendering lives in <GhostContentSync>/<CanvasViewSync> (components, not hooks) so
    // their zoom/viewBoxCenter subscriptions don't re-render this tree.

    const renameShape = (id: string, newLabel: string) => {
        setShapes(prev => ({ ...prev, [id]: { ...prev[id], label: newLabel, updatedAt: new Date().toISOString() } }));
    };

    const { insertSmartShape, updateSmartShape } = useSmartShapeInsertion({
        shapes, selectedShapeIds, drawInstance, getActiveContainer, shapeLayerGroupsRef,
        shapesRef, uniActiveIdRef, elementToShapeIdRef, setShapes, setGhostPolygons,
        addHoverListeners, createShapes, viewBoxCenter: effectiveViewBoxCenter,
        centerOverrideRef: insertCenterOverrideRef,
        anchorOffsetRef: ghostAnchorOffsetRef,
    });
    useShapeInsertGestures({
        active: activeTab === 'smart' && shapeType === 'smart',
        method: shapeInsertMode, lockProportions: shapeDrawLockProportions,
        drawInstance, drawingAreaRef, ghostGroupRef, ghostHandlesGroupRef, bboxRef: ghostBboxRef,
        ghostOverrideRef, ghostHiddenRef, centerOverrideRef: insertCenterOverrideRef, insertApiRef: smartInsertApiRef,
        isSpacePanArmed, mirror: shapeDrawMirror,
    });

    // "Explode" a grouped (meld:false) smart shape into one leaf per first-axis value.
    const { explodeShape } = useGroupExplode({
        shapes, drawInstance, getActiveContainer, elementToShapeIdRef, setShapes, addHoverListeners,
    });

    const { applyGroupColorRule } = useGroupColorRule({
        shapes, getActiveContainer, elementToShapeIdRef, setShapes, addHoverListeners,
        getImageLayers: () => imageLayerOptionsRef.current,
    });

    // Needs `updateSmartShape` from the hook above.
    const {
        convertPathPolygonEligible, convertPathPolygon,
        convertToSmartNgonEligible, convertToSmartNgon,
    } = useShapeConversion({
        shapes, selectedShapeIds, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners, deleteShapes, createShapes, discardCreatedShapes,
        updateSmartShape,
    });

    const { insertStencilLayers, handleUseDetectedCandidate } = useStencilDetection({
        drawInstance, getActiveContainer, getOrCreateShapeLayerGroup, shapesRef, uniActiveIdRef,
        createShapes, candidateInsertTargetLayerIdRef, setPendingLatticeSelection,
        openPatternPanel: () => { setShapeType('pattern'); windowManagerOpenOrFocusPanel('pattern', { title: 'Create Pattern', defaultBounds: { x: 140, y: 140, width: 400, height: 560 }, minimizedVariant: 'bubble', neverRestoreMinimized: true }); },
        uniSetActive,
    });

    // Pending Extract Stencil Layers result, shown via StencilPreviewOverlay until inserted,
    // discarded, or replaced.
    const [stencilPreview, setStencilPreview] = useState<{ layer: ImageLayerEntry; data: StencilResult } | null>(null);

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

    /** Loading a saved pattern: puts its motif shapes (geometry + recipe, as saved) into the drawing under fresh ids; recipes that refer to
     *  other motif shapes (a module chain leaf) are pointed at the new copies. Returns {saved id: new id}. */
    const insertMotifShapes = (items: MotifShape[]): Record<string, string> => {
        const stamp = Date.now();
        const idMap: Record<string, string> = {};
        items.forEach((m, k) => { idMap[m.id] = `${stamp}_m${k}`; });
        const objs: ShapeObjItem[] = items.map(m => ({
            shapeInstance: createSvgShape(getActiveContainer(), cloneRings(m.rings), m.shapeClass === 'line-shape'),
            shapeClass: m.shapeClass,
            id: idMap[m.id],
            labelBase: m.label,
            origin: m.origin ? remapIds(m.origin, idMap) : undefined,
            styleOverride: m.styleOverride,
            isBackground: m.isBackground,
        }));
        createShapes(new MouseEvent('click'), objs, 'action');
        return idMap;
    };

    /** Insert a text shape converted from opentype.js path data. */
    const { insertTextShape } = useTextShapeInsertion({
        shapes, drawInstance, getActiveContainer, shapesRef, viewBoxCenter, setShapes,
        setGhostTextPathD, createShapes,
    });

    const { applyTransformToSelected, applyRingsMapToShapes, handleCopySelected } = useShapeTransformApply({
        shapes, selectedShapeIds, setShapes, sendSvgToBackend, updateShapes,
    });

    const {
        handleCutSelected, handleRotateSelected, handleScaleSelected, handleSkewSelected, handleMirrorSelected, handleAlignSelected,
        handleBufferSelected, handleSimplifySelected, handleAddSkeletonToSelected,
        handleRemoveCollinear, handleDensifyPolygon, handleDensifySmart,
    } = useShapeOperationHandlers({
        shapes, selectedShapeIds, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, sendSvgToBackend, addHoverListeners, rotCenterMode, customRotCenter,
        applyTransformToSelected, applyRingsMapToShapes, deleteShapes, handleCopySelected,
        updateShapes,
    });
    useEffect(() => { handleBufferSelectedRef.current = handleBufferSelected; }, [handleBufferSelected]);

    // Inserted smart shapes follow the channels they are bound to (a manual slider moves -> they regenerate).
    useChannelLiveUpdate({ shapesRef, setShapes, sendSvgToBackend, imageLayers: imageLayerOptions });
    // A shape that follows an image layer is read again when it (or the image under it) is moved.
    useImageFollowRefresh({ shapes, shapesRef, setShapes, sendSvgToBackend, imageLayers: imageLayerOptions });

    const rerollSmartShape = useRerollSmartShape({
        shapes, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners,
        backendPolygonsToRings,
    });

    /** Baseline at the start of an Edit Line drag, so a whole slider drag is one undo entry.
     *  Set on the first preview after a commit, cleared when that commit lands. */
    const lineDragBaselineRef = useRef<{ id: ShapeId; rings: ShapeRings; origin: ShapeOriginData } | null>(null);

    /** Live preview while dragging an Edit Line slider: replots from the stored skeleton, no undo
     *  entry or backend call. Persist with handleCommitLineParams on pointer up. */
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

    /** Re-renders the selected brush shape in place from its stored skeleton with new pen params,
     *  with the same /api/line/post-process cleanup as finishDrawing. One undo entry against the
     *  baseline from handlePreviewLineParams (or current state if no preview preceded). */
    const handleCommitLineParams = useCommitLineParams({
        selectedShapeIds, shapesRef, lineDragBaselineRef, tipCacheRef, setShapes,
        sendSvgToBackend,
    });

    const { handleModuleReroll, rebuildModuleShapeWithOp, updateModuleShape, insertModuleResult } = useModuleShapeHandlers({
        shapes, selectedShapeIds, shapesRef, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners, shapesDataForPattern, sendSvgToBackend, setLastModuleId,
    });
    useEffect(() => { rebuildModuleShapeWithOpRef.current = rebuildModuleShapeWithOp; }, [rebuildModuleShapeWithOp]);

    const { applyStyleToIds, handleApplyStyle, handleToggleBackground } = useShapeStyling({
        shapes, selectedShapeIds, setShapes, updateShapes,
    });
    applyStyleToIdsRef.current = applyStyleToIds;

    // See useColorFillApply.ts for Simple/Dynamic resolution.
    const { applyColorFill } = useColorFillApply({ shapes, applyStyleToIds, applyGroupColorRule });
    applyColorFillRef.current = (id) => { void applyColorFill(id, colorFillConfig); };

    const {
        buildProjectSnapshot, saveProjectToBackend, resetCanvasForNewOrOpenProject,
        restoreShapesIntoLayer, openProjectFromBackend,
    } = useProjectPersistence({
        uniLayersRef, setShapesPerLayer, setUniLayers, uniSetActive,
        uniAddImageLayer, uniAddFontLayer, uniAddHeightMapLayer, uniAddShapesLayer, uniRemoveLayer, uniUpdateLayerProps,
        setSelectedShapeIds, getOrCreateShapeLayerGroup, createShapes, handleInsertLatticeAsDumbShapes,
        fitToShapesRef, hiddenShapeIdsRef, unlockedGroupIdsRef, setHiddenShapeIds, setUnlockedGroupIds, uniActiveIdRef,
    });

    // Shared by the Ctrl+C/X/V shortcuts below and the right-click context menu.
    const { contextMenu, setContextMenu, contextMenuRef, copySelectedShapes, cutSelectedShapes, pasteClipboardShapes, pasteClipboardShapesPlain } = useCanvasContextMenu({
        selectedShapeIds, shapes, setSelectedShapeIds, deleteShapes, createShapes, getActiveContainer, drawInstance,
    });

    // Checked FIRST on right-click: with 2+ overlapping candidates it shows its own dropdown, and
    // the normal context menu opens only after one is picked (onResolved).
    const { ambiguousMenu, ambiguousMenuRef, handlePossibleAmbiguousRightClick, previewCandidate, clearHighlight, pickCandidate } = useAmbiguousRightClick({
        elementToShapeIdRef, shapes, selectShapes, setHoveredShapeId,
        onResolved: (x, y) => setContextMenu({ x, y }),
    });

    const { nearbyHandles, contextMenuTargetShapeId } = useCanvasDocContextMenu({
        drawingAreaRef, drawInstance, elementToShapeIdRef, handlePossibleAmbiguousRightClick, setContextMenu,
    });

    useCanvasKeyboardShortcuts({
        isPageActiveRef, mouseOverDrawingArea, currentShape, setCurrentShape, drawInstance, createShapes,
        stopDrawing, selectVertices, selectedShapeIds, setSelectedShapeIds, shapes, deleteVertices,
        deleteShapes, isImageMode, activeImageLayer, uniRemoveLayer, setShapesPerLayer, undoLast,
        redoLast, copySelectedShapes, cutSelectedShapes, pasteClipboardShapes, pasteClipboardShapesPlain,
        applyTransformToSelected, setViewBoxCenter,
    });

    const panelChromeDeps = {
        activeTab, onShapeEditBeforeClose, onShapeEditBeforeMinimize, onShapeEditRestoreFromBubbleOrFocus,
        unselectPanelTool, clearArmedPlacementOnPanelClose, setShapeType,
    };

    return (
        <>
            <GlassBackdropSync />
            <ImageIntakeDialog
                imageLayers={uniLayers.filter((l): l is ImageLayerEntry => l.kind === 'image').map(l => ({ id: l.id, name: l.name, hasImage: !!l.dataUrl }))}
                allLayerNames={uniLayers.map(l => l.name)}
                nextImageLayerNumber={uniLayers.filter(l => l.kind === 'image').length + 1}
                onInsert={insertIntakeImage} />
            <GlassRefractionFilters />
            <GlassButtonRefraction />
            <GlassButtonBackgroundAnalysis />
            {/* LEFT PANEL — shape toolbar, image toolbar, or height-map toolbar by mode. */}
            {isImageMode ? (
                <ImageToolbar />
            ) : isHeightMapMode && activeHeightMapLayer ? (
                <HeightMapToolbar activeLayerId={activeHeightMapLayer.id} activeLayerName={activeHeightMapLayer.name} />
            ) : (
            <ShapeToolbar
                shapeType={shapeType} setShapeType={setShapeType}
                currentShape={currentShape}
                outlineTool={outlineTool}
                brushTool={brushTool}
                vectorPathTool={vectorPathTool}
                brushMenuOpen={brushMenuOpen} setBrushMenuOpen={setBrushMenuOpen}
                brushMenuRef={brushMenuRef}
                selectionMode={selectionMode} setSelectionMode={setSelectionMode}
                activeTab={activeTab} setActiveTab={setActiveTab}
                onOpenTextTool={() => { setEditTextShapeId(null); setActiveTab('text'); setShapeType('text-tool'); }}
                setSelectedShapeIds={setSelectedShapeIds}
                onEndClickPolygon={endClickPolygon}
                linePenOptions={linePenOptions} setLinePenOptions={setLinePenOptions}
                outlineLinePenOptions={outlineLinePenOptions} setOutlineLinePenOptions={setOutlineLinePenOptions}
                vectorPathLinePenOptions={vectorPathLinePenOptions} setVectorPathLinePenOptions={setVectorPathLinePenOptions}
                shapes={shapes}
                eraserMode={eraserMode} setEraserMode={setEraserMode}
                vertexRemovalRadius={vertexRemovalRadius} setVertexRemovalRadius={setVertexRemovalRadius}
                onSelectSmartShapePreset={presetId => {
                    setPendingSavedPatternId(undefined);
                    setPendingSmartShapeGeneratorName(undefined);
                    setPendingSmartShapePresetId(presetId);
                    setActiveTab('smart'); setShapeType('smart'); setSelectedShapeIds([]);
                }}
                onSelectSavedPattern={patternItemId => {
                    setPendingSmartShapePresetId(undefined);
                    setPendingSmartShapeGeneratorName(undefined);
                    setPendingSavedPatternId(patternItemId);
                    setActiveTab('smart'); setShapeType('smart'); setSelectedShapeIds([]);
                }}
                onSelectSmartShapeGenerator={generatorName => {
                    setPendingSavedPatternId(undefined);
                    setPendingSmartShapePresetId(undefined);
                    setPendingSmartShapeGeneratorName(generatorName);
                    setActiveTab('smart'); setShapeType('smart'); setSelectedShapeIds([]);
                }}
            />
            )}

            {/* The smart-shape form lives INSIDE the Insert Shape panel (ShapeToolbar.tsx), in a host slot it
                registers; portaled in here because the form needs this component's state. */}
            {activeTab === 'smart' && smartFormHost && pendingSavedPatternId && createPortal(
                    <SavedPatternForm
                        key={`saved-pattern-${pendingSavedPatternId}`}
                        patternItemId={pendingSavedPatternId}
                        onPreviewUpdate={polys => { setGhostPolygons(polys); setGhostColors(null); }}
                        onCommit={(polygons, label, args) =>
                            insertSmartShape(polygons, label, false, SAVED_PATTERN_SHAPE, args, undefined, undefined, true, false, false, undefined, undefined, undefined, undefined)}
                        imageLayers={imageLayerOptions}
                        sizeFollowsCamera={shapeInsertMode === 'draw' ? false : sizeFollowsCamera}
                        insertApiRef={smartInsertApiRef}
                    />,
                smartFormHost,
            )}
            {activeTab === 'smart' && smartFormHost && !pendingSavedPatternId && createPortal(
                    <SmartShapeForm
                        // Key forces a remount: initialPresetId/initialShapeName are only read
                        // on mount, so picking another catalog entry while the tab is open
                        // would otherwise keep showing the first selection's form.
                        key={`smart-${pendingSmartShapePresetId ?? ''}-${pendingSmartShapeGeneratorName ?? ''}`}
                        onPreviewUpdate={(polys, colors) => { setGhostPolygons(polys); setGhostColors(colors ?? null); }}
                        getInsertCenter={getInsertCenter}
                        onInsert={(polygons, label, dumb, shapeName, args, keepPartsSeparate, grouping, groupColorRule, resolvedColors, presetId) =>
                            insertSmartShape(polygons, label, dumb, shapeName, args, undefined, undefined, true, keepPartsSeparate, false, grouping, groupColorRule, resolvedColors, presetId)}
                        positionFollowsCamera={positionFollowsCamera}
                        onPositionFollowsCameraChange={setPositionFollowsCamera}
                        onPositionFollowsCameraReset={resetPositionFollow}
                        insertMethod={shapeInsertMode}
                        insertApiRef={smartInsertApiRef}
                        sizeFollowsCamera={shapeInsertMode === 'draw' ? false : sizeFollowsCamera}
                        onSizeFollowsCameraChange={setSizeFollowsCamera}
                        initialPresetId={pendingSmartShapePresetId}
                        hideShapeSelector
                        initialShapeName={pendingSmartShapeGeneratorName}
                        existingLabels={Object.values(shapes).map(s => s.label ?? '')}
                        preloadedShapesData={preloadedShapesData}
                        preloadedRandomizersData={preloadedRandomizersData}
                        preloadedWiggleDefaults={preloadedWiggleDefaults}
                        onStartAnchorPick={onStartAnchorPick}
                                    onCancelAnchorPick={onCancelAnchorPick}
                        imageLayers={imageLayerOptions}
                        shapeLayers={shapesLayerOptions}
                        onOffsetMarkersChange={setOffsetMarkers}
                        onShapeBoxChange={setShapeBox}
                        onCutMarkersChange={setCutMarkers}
                        onRingMarkersChange={setRingMarkers}
                        onAddMarkersChange={setAddMarkers}
                        ghostAnchorOffsetRef={ghostAnchorOffsetRef}
                    />,
                smartFormHost,
            )}

            {/* CANVAS */}
            {/* `p-0` removes Bootstrap's Col gutter so the canvas sits flush against the toolbar. */}
            <Col className="d-flex flex-column p-0" style={{ height: '100%', minHeight: 0 }}>
                <GlassFrame edge="header">
                    {/* Height-map mode reuses isImageMode's "hide shape-drawing controls" gate; the
                        undo/redo stack choice stays keyed on the real `isImageMode` (height-map
                        layers use the shapes undo stack). */}
                    <CanvasHeaderTools
                        shapeType={shapeType} setShapeType={setShapeType}
                        substractMode={substractMode} setSubstractMode={setSubstractMode}
                        autoMergeOnDraw={autoMergeOnDraw} setAutoMergeOnDraw={setAutoMergeOnDraw}
                        colorFillConfig={colorFillConfig} setColorFillConfig={setColorFillConfig}
                        preloadedRandomizersData={preloadedRandomizersData}
                        imageLayerOptions={imageLayerOptions}
                        shapesLayerOptions={shapesLayerOptions}
                        isImageMode={isImageMode || isHeightMapMode}
                        canUndo={isImageMode ? imgUndoStack.length > 0 : undoStack.length > 0}
                        canRedo={isImageMode ? imgRedoStack.length > 0 : redoStack.length > 0}
                        onUndo={isImageMode ? () => imgUndo() : undoLast}
                        onRedo={isImageMode ? () => imgRedo() : redoLast}
                        undoLabel={formatActionLabel(isImageMode ? imgUndoStack[imgUndoStack.length - 1]?.type : undoStack[undoStack.length - 1]?.label)}
                        redoLabel={formatActionLabel(isImageMode ? imgRedoStack[0]?.type : redoStack[0]?.label)}
                        onStartAnchorPick={onStartAnchorPick}
                        selectedShapeIds={selectedShapeIds}
                        shapes={shapes}
                        onCombination={handleCombination}
                        onOpenCombinationPanel={() => windowManagerOpenOrFocusPanel('combination', {
                            title: 'Combination Tools',
                            defaultBounds: { x: 160, y: 120, width: 320, height: 300 },
                        })}
                        onUngroup={ungroupShape}
                    />
                </GlassFrame>
                {/* 'tool-config' and 'color-fill-config' are excluded: ShapeToolbar.tsx and
                    CanvasHeaderTools.tsx render them (they need local state). Rendering them here
                    too produced duplicate FloatingPanels on the same panel id. */}
                {Object.values(windowManagerPanels).filter(p => p.kind !== 'tool-config' && p.kind !== 'color-fill-config' && !p.kind.startsWith('3d:')).map((panel) => (
                    <FloatingPanel key={panel.id} panelId={panel.id}
                        {...getPanelChrome(panel.kind, panelChromeDeps)}
                    >
                        {panel.kind === 'test-panel' && <TestPanelContent />}
                        {panel.kind.startsWith('height-map-layer-editor:') && (() => {
                            const layerId = panel.kind.slice('height-map-layer-editor:'.length);
                            const layer = uniLayers.find(l => l.id === layerId) as HeightMapLayerMeta | undefined;
                            if (!layer) return null;
                            return (
                                <HeightMapLabPanel
                                    compositeId={layerId}
                                    initialLayers={layer.layers}
                                    initialBounds={layer.bounds}
                                    initialBlendMode={layer.blendMode}
                                    onChange={(layers, bounds, previewImage, blendMode) => uniUpdateLayerProps(layerId,
                                        previewImage !== undefined ? { layers, bounds, previewImage, blendMode } : { layers, bounds, blendMode })}
                                    shapeEntries={loadedShapeEntries}
                                    shapesFullData={shapesDataForPattern}
                                    onStartPicking={onStartChainPicking}
                                    hidePreviewImage
                                />
                            );
                        })()}
                        {/* Stateless; hands new-layer requests to the editor panel above (see
                            AddHeightLayerPanel). */}
                        {panel.kind.startsWith('height-map-add-layer:') && (
                            <AddHeightLayerPanel compositeId={panel.kind.slice('height-map-add-layer:'.length)} />
                        )}
                        {panel.kind === 'height-map-lab' && <HeightMapLabPanel />}
                        {panel.kind === 'height-brush-config' && <HeightBrushConfigPanel />}
                        {panel.kind === 'layers' && (
                            <UnifiedLayersPanel
                                layers={uniLayers}
                                shapeCountByLayerId={shapeCountByLayerId}
                                activeId={uniActiveId}
                                othersHidden={uniOthersHidden}
                                onSetActive={uniSetActive}
                                onAddShapesLayer={uniAddShapesLayer}
                                onAddImageLayer={uniAddImageLayer}
                                onAddFontLayer={uniAddFontLayer}
                                onAddHeightMapLayer={uniAddHeightMapLayer}
                                onEditHeightMapLayer={id => {
                                    const layer = uniLayers.find(l => l.id === id);
                                    windowManagerOpenOrFocusPanel(`height-map-layer-editor:${id}`, {
                                        title: layer?.name ?? 'Height Map Layer',
                                        defaultBounds: { x: 200, y: 100, width: 480, height: 620 },
                                    });
                                }}
                                onRemoveLayer={id => {
                                    uniRemoveLayer(id);
                                    setShapesPerLayer(prev => { const next = { ...prev }; delete next[id]; return next; });
                                }}
                                onDuplicateLayer={uniDuplicateLayer}
                                onToggleAllVisibility={uniToggleAllVisibility}
                                onUpdateLayerProps={uniUpdateLayerProps}
                                onExportLayer={uniExportLayer}
                                onExportCombinedLayers={uniExportCombinedLayers}
                                maximized={panel.maximized}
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
                        )}
                        {panel.kind === 'shapes-list' && (
                            <ShapesList
                                shapes={activeLayerShapes}
                                selectedShapeIds={selectedShapeIds}
                                hoveredShapeId={hoveredShapeId}
                                setHoveredShapeId={setHoveredShapeId}
                                onSelectShape={(id, e) => {
                                    // Color Fill: a list row click paints, like a canvas click.
                                    if (shapeType === 'color-fill') { void applyColorFill(id, colorFillConfig); return; }
                                    selectShapes(e.nativeEvent, [[id, [], []]]);
                                }}
                                onDelete={(id) => deleteShapes([id])}
                                onRename={renameShape}
                                onUngroup={ungroupShape}
                                onEditShape={(id) => openShapeEditPanel(id)}
                                hiddenShapeIds={hiddenShapeIds}
                                onToggleVisibility={toggleShapeVisibility}
                                onToggleAllVisibility={toggleAllVisibility}
                                unlockedGroupIds={unlockedGroupIds}
                                onToggleGroupUnlock={toggleGroupUnlock}
                                onToggleAllGroupLock={toggleAllGroupLock}
                                onClearAll={() => clearAll('action')}
                                onZoomToShape={zoomToShape}
                                maximized={panel.maximized}
                                allShapes={allShapesDict}
                                activeLayerId={uniActiveId}
                                onActivateLayer={uniSetActive}
                                layerColors={Object.fromEntries(uniLayers.flatMap(l => l.kind === 'shapes' ? [[l.id, { fill: l.color, edge: l.edgeColor, fillMode: l.fillColorMode, edgeMode: l.edgeColorMode }]] : []))}
                                onStyleShape={(id, patch) => applyStyleToIds([id], patch)}
                                layerNames={Object.fromEntries(shapesLayerOptions.map(l => [l.id, l.name]))}
                            />
                        )}
                        {panel.kind === 'pattern-draw' && (
                            <PatternDrawPanel
                                selectedShapeIds={selectedShapeIds}
                                shapes={shapes}
                                onInsertCellShape={rings => {
                                    const inst = createSvgShape(getActiveContainer(), rings);
                                    (inst.node as SVGElement).classList.add('dumb-shape');
                                    withoutPatternWrap(() => createShapes(new MouseEvent('click'), [{ shapeInstance: inst, shapeClass: 'dumb-shape', id: '', labelBase: 'Pattern cell' }]));
                                }}
                            />
                        )}
                        {panel.kind === 'channels' && (
                            // Without this Context, ChannelsPanel's ReactivePicker sees the empty
                            // default and shows "no layers".
                            <ReactiveLayersContext.Provider value={{ imageLayers: imageLayerOptions, shapeLayers: shapesLayerOptions }}>
                                <ChannelsPanel maximized={panel.maximized} />
                            </ReactiveLayersContext.Provider>
                        )}
                        {panel.kind === 'combination' && (
                            <CombinationPanel
                                selectedShapeIds={selectedShapeIds}
                                shapes={shapes}
                                onApply={handleCombination}
                                onHoverShape={handleCombinationHoverShape}
                                onClearSelection={() => setSelectedShapeIds([])}
                                onUngroup={ungroupShape}
                                onAlign={handleAlignSelected}
                            />
                        )}
                        {/* Insert/Position/Export are ImageLayerPanel renders via `section`; the 3
                            Services toolbar buttons share one panel (see ImageToolbar.tsx). */}
                        {panel.kind === 'image-insert' && (
                            <ImageLayerPanel
                                section="insert"
                                selectedLayer={activeImageLayer}
                                selectedId={uniActiveId}
                                onLoadFromImageEl={handleLoadImageFromEl}
                                onLoadFromUrl={imgLoadFromUrl}
                                onUpdateLayerProps={uniUpdateLayerProps}
                            />
                        )}
                        {panel.kind === 'image-position' && (
                            <ImageLayerPanel
                                section="position"
                                selectedLayer={activeImageLayer}
                                selectedId={uniActiveId}
                                onLoadFromImageEl={handleLoadImageFromEl}
                                onLoadFromUrl={imgLoadFromUrl}
                                onUpdateLayerProps={uniUpdateLayerProps}
                                onFitToLayer={handleFitToLayer}
                                onEdgeExtend={addEdgeExtendedLayer}
                                onApplyFilter={uniApplyFilter}
                            />
                        )}
                        {panel.kind === 'image-export' && (
                            <ImageLayerPanel
                                section="export"
                                selectedLayer={activeImageLayer}
                                selectedId={uniActiveId}
                                onLoadFromImageEl={handleLoadImageFromEl}
                                onLoadFromUrl={imgLoadFromUrl}
                                onUpdateLayerProps={uniUpdateLayerProps}
                                onExportLayer={(layer, format, fileName) =>
                                    uniExportLayer({ ...layer, kind: 'image' }, format, fileName)}
                            />
                        )}
                        {panel.kind === 'image-filters' && (
                            <ImageFiltersPanel
                                selectedLayer={activeImageLayer}
                                onApplyFilter={uniApplyFilter}
                            />
                        )}
                        {panel.kind === 'image-services' && (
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
                        {panel.kind === 'pattern' && (
                            <CreatePatternPanel
                                panelActive={!panel.minimized}
                                toolActive={shapeType === 'pattern'}
                                shapeEntries={shapeEntries}
                                shapesData={shapesDataForPattern}
                                preloadedLatticesData={preloadedLatticesData}
                                onInsertCenterElement={handleInsertCenterElementCb}
                                getMotifShapes={ids => collectMotif(ids, shapesRef.current)}
                                onInsertMotifShapes={insertMotifShapes}
                                onCurvatureHandleChange={setCurvatureHandle}
                                onAnchorMarkerChange={m => {
                                    if (m) { latticeMarkerRef.current = m; setOffsetMarkers([m]); return; }
                                    // Clearing removes the pattern panel's OWN marker only: a minimized panel clears it too, and that must not take the handles of
                                    // a smart shape made meanwhile (its anchor / centre handle) with it.
                                    const own = latticeMarkerRef.current;
                                    latticeMarkerRef.current = null;
                                    if (own && offsetMarkersRef.current?.[0] === own) setOffsetMarkers(null);
                                }}
                                onCellBoxChange={setCellBox}
                                getDrawingArea={() => drawingAreaRef.current}
                                clientToWorld={(clientX, clientY) => {
                                    const svgEl = drawInstance.current?.node as SVGSVGElement | undefined;
                                    const ctm = svgEl?.getScreenCTM();
                                    if (!svgEl || !ctm) return null;
                                    const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
                                    return { x: pt.x, y: pt.y };
                                }}
                                onStartAnchorPick={onStartAnchorPick}
                                onCancelAnchorPick={onCancelAnchorPick}
                                externalSelection={pendingLatticeSelection}
                                onExternalSelectionApplied={() => setPendingLatticeSelection(null)}
                                onGhostUpdate={(polys, centerIndex, placed) => {
                                    // Clearing only clears the pattern panel's OWN preview: a minimized panel clears its lattice preview, and that must not wipe the
                                    // preview of a smart shape made meanwhile (it would stay gone until a parameter changed and it was fetched again).
                                    const own = latticeGhostRef.current;
                                    latticeGhostRef.current = polys; latticeGhostCenterRef.current = centerIndex; latticeGhostPlacedRef.current = !!placed;
                                    const shown = ghostPolygonsRef.current;
                                    if (polys !== null || shown === own || shown === patternGhostRef.current) { setGhostColors(null); setGhostPolygons(polys); }
                                }}
                                positionFollowsCamera={positionFollowsCamera}
                                onPositionFollowsCameraChange={setPositionFollowsCamera}
                                onPositionFollowsCameraReset={resetPositionFollow}
                                sizeFollowsCamera={sizeFollowsCamera}
                                onSizeFollowsCameraChange={setSizeFollowsCamera}
                                getInsertCenter={getInsertCenter}
                                ghostAnchorOffsetRef={ghostAnchorOffsetRef}
                                defaultModuleLabel={lastModuleId}
                                shapeLayers={shapesLayerOptions}
                                activeLayerId={uniActiveId}
                                imageLayers={imageLayerOptions}
                                onAddShapesLayer={uniAddShapesLayer}
                                onRun={handleCreatePattern}
                                onStampHover={at => {
                                    // Stamp: the pattern preview (reactive inputs at their defaults) follows the pointer, centred on it; away from the canvas it returns to where it was.
                                    const g = ghostGroupRef.current, bb = ghostBboxRef.current, h = ghostHandlesGroupRef.current;
                                    if (!g) return;
                                    if (!at || !bb) { g.removeAttribute('transform'); h?.removeAttribute('transform'); return; }
                                    const t = `translate(${at.x},${at.y}) translate(${-(bb.minX + bb.maxX) / 2},${-(bb.minY + bb.maxY) / 2})`;
                                    g.setAttribute('transform', t); h?.setAttribute('transform', t);
                                }}
                                onPreviewUpdate={polys => {
                                    const own = patternGhostRef.current;
                                    patternGhostRef.current = polys;
                                    if (polys !== null || ghostPolygonsRef.current === own || ghostPolygonsRef.current === latticeGhostRef.current) setGhostPolygons(polys);
                                }}
                                isRunning={createPatternRunning}
                                error={createPatternError}
                            />
                        )}
                        {/* Shape-edit panel (props/text/smart/module by `activeTab`). Always restores
                            its remembered position, never anchors to the right-click. */}
                        {panel.kind === 'shape-edit' && (
                            <>
                            {activeTab === 'props' && shapeEditPanelOpen && (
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
                                                onMirror={handleMirrorSelected}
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
                                                onPreviewSmartUpdate={(polys, colors) => {
                                                    // Edit Shape: the ghost of what the shape would become, positioned over the shape (its centre stays).
                                                    const selId = useEditorStore.getState().selectedShapeIds[0]?.[0];
                                                    const sel = selId ? shapesRef.current[selId] : undefined;
                                                    if (!sel || polys.length === 0) { setGhostRecenter(true); setGhostPolygons(null); setGhostColors(null); return; }
                                                    const pts = (rings: { exterior: [number, number][] }[]) => rings.flatMap(r => r.exterior);
                                                    const bb = (p: [number, number][]) => { const xs = p.map(q => q[0]), ys = p.map(q => q[1]); return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }; };
                                                    const oldC = bb(allShapePoints(sel.shapeInstance.rings) as [number, number][]);
                                                    const newC = bb(polys.flatMap(poly => poly.flatMap(ring => ring)) as [number, number][]);
                                                    void pts;
                                                    const dx = oldC.x - newC.x, dy = oldC.y - newC.y;
                                                    setGhostRecenter(false);
                                                    setGhostPolygons(polys.map(poly => poly.map(ring => ring.map(([x, y]) => [x + dx, y + dy]))));
                                                    setGhostColors(colors ?? null);
                                                }}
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
                                        </>
                                    ) : (
                                        <div className="text-center py-5 text-muted shadow-sm rounded bg-white">
                                            <i className="bi bi-cursor d-block mb-2" style={{ fontSize: '1.5rem opacity 0.3' }}></i>
                                            <p className="small mb-0">Select dump shapes,<br/>to inspect & modify</p>
                                        </div>
                                    )}
                                </div>
                            )}

                            {activeTab === 'text' && (editTextShapeId === null || shapeEditPanelOpen) && (
                                <TextToolPanel
                                    onClose={() => setActiveTab('props')}
                                    onPreviewUpdate={(d, positionOffset) => { setGhostTextPathD(d); setGhostTextPositionOffset(positionOffset ?? null); }}
                                    onInsert={(params, pathD) => insertTextShape(params, pathD, editTextShapeId ?? undefined)}
                                    initialParams={(() => {
                                        const origin = editTextShapeId ? shapes[editTextShapeId]?.origin : undefined;
                                        return origin?.type === 'text' ? origin.textParams : undefined;
                                    })()}
                                    fontLayerOptions={fontLayerOptionsForTextTool}
                                    resolveFontLayerPathD={layoutFontLayerText}
                                    onStartAnchorPick={onStartAnchorPick}
                                    onCancelAnchorPick={onCancelAnchorPick}
                                />
                            )}

                            {activeTab === 'module' && (
                                <ChainModulesPanel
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
                            </>
                        )}
                    </FloatingPanel>
                ))}
                {apiError && (
                    <div className="alert alert-danger alert-dismissible py-1 px-2 mb-0" role="alert" style={{ fontSize: '0.8rem', whiteSpace: 'pre-wrap', maxHeight: '8rem', overflowY: 'auto', flexShrink: 0 }}>
                        {apiError}
                        <button type="button" className="btn-close" style={{ fontSize: '0.65rem' }} aria-label="Close" onClick={() => setApiError(null)}></button>
                    </div>
                )}
                {/* Canvas */}
                <div ref={drawingAreaRef} id="drawing-area" data-testid="shapes-canvas"
                    // Scopes the `.hovered`-shape cursor rule (index.css) to these two tools;
                    // `color-fill-tool-active` also gets the bucket cursor.
                    className={
                        shapeType === 'click-only-selection' ? 'click-select-active'
                        : shapeType === 'color-fill' ? 'color-fill-tool-active'
                        : undefined
                    }
                    // onContextMenu is a document-level listener above (portaled handles sit outside this div).
                    style={{ flex: 1, minHeight: 0, overflow: 'hidden', position: 'relative', cursor: isPanning ? 'grabbing' : (shapeType === 'pan' || isSpacePanArmed ? 'grab' : undefined) } as React.CSSProperties}>
                    {/* `--zoom` is set on documentElement by ZoomInputUI; do not override it here
                        (that would force a `zoom` subscription on this component). */}
                    {/* MUST be declared before CanvasViewSync: sibling layout effects fire in
                        declaration order, and CanvasViewSync reads the bbox/group written here. */}
                    <GhostContentSync
                        drawInstance={drawInstance} ghostGroupRef={ghostGroupRef} bboxRef={ghostBboxRef}
                        ghostPolygons={ghostPolygons} ghostColors={ghostColors} ghostTextPathD={ghostTextPathD}
                        latticeCenterIndex={ghostPolygons !== null && ghostPolygons === latticeGhostRef.current ? latticeGhostCenterRef.current : null}
                        latticeCenterHighlight
                        patternPreview={ghostPolygons !== null && ghostPolygons === patternGhostRef.current}
                    />
                    {/* Updates the main viewbox and the ghost transform in one call so they never desync. */}
                    <CanvasViewSync
                        drawInstance={drawInstance} ghostGroupRef={ghostGroupRef} bboxRef={ghostBboxRef}
                        ghostHandlesGroupRef={ghostHandlesGroupRef}
                        ghostPolygons={ghostPolygons} ghostColors={ghostColors}
                        ghostTextPathD={ghostTextPathD} ghostTextPositionOffset={ghostTextPositionOffset}
                        // The Create Pattern preview is drawn where the pattern really is (its lattice position: pinned, or at the origin): that is where it is inserted and where the
                        // image-reactive inputs read, so moving it to the view centre (as for a shape not yet placed) made the insert land elsewhere.
                        ghostRecenter={ghostRecenter && activeTab !== 'module' && !(ghostPolygons !== null && (ghostPolygons === patternGhostRef.current || (ghostPolygons === latticeGhostRef.current && latticeGhostPlacedRef.current)))}
                        ghostAnchorOffsetRef={ghostAnchorOffsetRef}
                        positionFollowsCamera={positionFollowsCamera}
                        frozenViewCenter={frozenViewCenterRef.current}
                        followOffset={followOffset}
                        ghostOverrideRef={ghostOverrideRef}
                        ghostHiddenRef={ghostHiddenRef}
                    />
                    {/* Always mounted: self-gates on `showGrid || snapToGrid`. */}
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
                            // Needs `!isImageMode`: the overlay is a separate render path from the
                            // panels, and would show a stale lattice preview over an image layer.
                            showLatticeElement={false}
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
                        <SvgHeightMapLayers
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            layers={uniLayers.filter(l => l.kind === 'height-map') as HeightMapLayerMeta[]}
                            shapesFullData={shapesDataForPattern}
                            onSelectSubLayer={(heightMapLayerId) => {
                                const layer = uniLayers.find(l => l.id === heightMapLayerId);
                                windowManagerOpenOrFocusPanel(`height-map-layer-editor:${heightMapLayerId}`, {
                                    title: layer?.name ?? 'Height Map Layer',
                                    defaultBounds: { x: 200, y: 100, width: 480, height: 620 },
                                });
                            }}
                        />
                        {/* Only for the ACTIVE height-map layer; others stay unshaded. */}
                        {isHeightMapMode && activeHeightMapLayer && (
                            <HeightMapInactiveOverlay
                                svgRef={drawInstance.current.node as SVGSVGElement}
                                bounds={activeHeightMapLayer.bounds}
                            />
                        )}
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
                    {/* Own zoom/viewBoxCenter subscriptions, so this component needn't subscribe. */}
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
                            onMirror={() => handleMirrorSelected(90, 'group')}
                            onMirrorHorizontal={() => handleMirrorSelected(0, 'group')}
                            rotatePivot={resolvedRotatePivot}
                            skewPivot={resolvedSkewPivot}
                            onPivotDragStart={bboxDragHandlers.onPivotDragStart}
                            isPivotDragging={isPivotDragging}
                            vertexPriority={selectVertices && selectedShapeIds.some(([, , ptids]) => ptids.length > 0)}
                            onPromoteShapes={promoteSelectedShapes}
                        />
                    )}
                    {/* Pattern Draw: the rest of the canvas is greyed out around the cell */}
                    {svgIsReady && drawInstance.current && patternDraw.active && patternDraw.cell && (
                        <PatternDrawOverlay svgRef={drawInstance.current.node as SVGSVGElement} cell={patternDraw.cell} />
                    )}
                    {/* Draggable curvature handle for the currently-open LatticeElementForm */}
                    {svgIsReady && drawInstance.current && curvatureHandle && (
                        <CurvatureHandleOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            handle={curvatureHandle}
                        />
                    )}
                    {/* Canvas-center brush tip preview while the config menu is open and the mouse is
                        off-canvas. Gated off by BRUSH_TIP_CENTER_PREVIEW_ENABLED (panel is transparent). */}
                    {svgIsReady && drawInstance.current && (
                        <BrushTipPreviewOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            show={brushMenuOpen && (panelControlDragging || (BRUSH_TIP_CENTER_PREVIEW_ENABLED && !mouseOverDrawingAreaReactive))}
                            center={viewBoxCenter}
                            linePenOptions={linePenOptions}
                        />
                    )}
                    {/* Pending Extract Stencil Layers result, shown until explicitly inserted */}
                    {svgIsReady && drawInstance.current && (
                        <StencilPreviewOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            imgLayer={stencilPreview?.layer ?? null}
                            stencilData={stencilPreview?.data ?? null}
                        />
                    )}
                    {/* Detail Map painted on the main canvas, over the real image */}
                    {svgIsReady && drawInstance.current && (
                        <DetailMapCanvasOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            layer={isPaintingDetailMap && activeImageLayer?.pixels ? (activeImageLayer as ImageLayerEntry) : null}
                            onUpdateLayerProps={uniUpdateLayerProps}
                        />
                    )}
                    {/* Ring-radius visualization (read-only). The four smart-shape overlays here
                        need `!isImageMode`: their marker state isn't cleared when SmartShapeForm
                        unmounts, so they'd render stale handles over an image layer. */}
                    {svgIsReady && drawInstance.current && selectedShapeIds.length >= 1 && !isImageMode && (
                        <RingOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            selectedShapeIds={selectedShapeIds}
                            shapes={shapes}
                        />
                    )}
                    {/* Cut-line handles: after BoundingBoxOverlay/RingOverlay so they portal in on top. */}
                    {svgIsReady && drawInstance.current && cutMarkers && !isImageMode && (
                        <CutOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            markers={cutMarkers}
                            // Markers come from the insert-mode form (camera-lockable ghost) or the
                            // update-mode one in ShapePropsPanel; `activeTab === 'smart'` tells them apart.
                            transformTarget={activeTab === 'smart' ? ghostHandlesGroupRef.current : null}
                        />
                    )}
                    {/* Ring-radius handles and add-cut/add-ring buttons; foreground order as CutOverlay. */}
                    {svgIsReady && drawInstance.current && (ringMarkers || addMarkers) && !isImageMode && (
                        <RingHandleOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            ringMarkers={ringMarkers}
                            addMarkers={addMarkers}
                            transformTarget={activeTab === 'smart' ? ghostHandlesGroupRef.current : null}
                        />
                    )}
                    {/* Anchor/vanishing_point/concentric_offset markers. Must stay LAST: its
                        re-append effect then fires after the others', so it wins hit-testing when
                        a ring/cut handle coincides with it. */}
                    {svgIsReady && drawInstance.current && !isImageMode && (
                        <AreaHintOverlay svgRef={drawInstance.current.node as SVGSVGElement} />
                    )}
                    {svgIsReady && drawInstance.current && shapeBox && shapeType === 'smart' && !isImageMode && (
                        <CellBoxOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            box={shapeBox}
                            transformTarget={ghostHandlesGroupRef.current}
                        />
                    )}
                    {svgIsReady && drawInstance.current && cellBox && shapeType === 'pattern' && !isImageMode && (
                        <CellBoxOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            box={cellBox}
                            transformTarget={ghostHandlesGroupRef.current}
                        />
                    )}
                    {svgIsReady && drawInstance.current && offsetMarkers && !isImageMode && (
                        <OffsetPointsOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            markers={offsetMarkers}
                            transformTarget={activeTab === 'smart' || shapeType === 'pattern' ? ghostHandlesGroupRef.current : null}
                        />
                    )}
                </div>
                {contextMenu && (
                    <CanvasContextMenu
                        contextMenu={contextMenu}
                        contextMenuRef={contextMenuRef}
                        setContextMenu={setContextMenu}
                        selectedShapeIdsCount={selectedShapeIds.length}
                        copySelectedShapes={copySelectedShapes}
                        cutSelectedShapes={cutSelectedShapes}
                        pasteClipboardShapes={pasteClipboardShapes}
                        pasteClipboardShapesPlain={pasteClipboardShapesPlain}
                        onEdit={() => openShapeEditPanel()}
                        nearbyHandles={nearbyHandles}
                        rightClickedShapeId={contextMenuTargetShapeId}
                        onEditHoverChange={hovering => setHoveredShapeId(hovering && contextMenuTargetShapeId !== null ? contextMenuTargetShapeId : -1)}
                    />
                )}
                {ambiguousMenu && (
                    <AmbiguousClickMenu
                        menu={ambiguousMenu}
                        menuRef={ambiguousMenuRef}
                        onHoverCandidate={previewCandidate}
                        onLeaveCandidate={clearHighlight}
                        onPickCandidate={pickCandidate}
                    />
                )}
                {/* Join Path markers: live with Vector Path tool + auto-merge toggle. */}
                {svgIsReady && drawInstance.current && joinPathActive && (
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
                    hasImageLayerImage={uniLayers.some(l => l.kind === 'image' && !!(l as ImageLayerEntry).dataUrl)}
                    setShowImageBackground={isImageMode ? undefined : setShowImageBackground}
                    cursorPosRef={cursorPosRef}
                    fontGoTo={isFontMode && activeFontLayer ? {
                        focusedUnicode: activeFontLayer.selectedUnicode,
                        onGoTo: selectAndZoomToGlyph,
                    } : undefined}
                    onOpenLayers={() => windowManagerOpenOrFocusPanel('layers', {
                        neverRestoreMinimized: true,
                        title: 'Layers',
                        minimizedVariant: 'bubble',
                        // `height` is a rough guess (panel is autoHeight); `anchorBottomMargin` corrects
                        // using the real height. First-open default only (floatingPanelStorage.ts
                        // remembers afterward).
                        defaultBounds: {
                            x: Math.max(20, window.innerWidth - 720),
                            y: Math.max(20, window.innerHeight - 460),
                            width: 360,
                            height: 400,
                        },
                        anchorBottomMargin: 20,
                    })}
                    layerCount={uniLayers.length}
                    onOpenShapesList={isImageMode ? undefined : () => windowManagerOpenOrFocusPanel('shapes-list', {
                        neverRestoreMinimized: true,
                        minimizedVariant: 'bubble',
                        title: 'Shapes List',
                        defaultBounds: {
                            x: Math.max(20, window.innerWidth - 380),
                            y: Math.max(20, window.innerHeight - 460),
                            width: 340,
                            height: 400,
                        },
                    })}
                    shapeCount={Object.keys(activeLayerShapes).length}
                    onOpenChannels={() => windowManagerOpenOrFocusPanel('channels', {
                        neverRestoreMinimized: true,
                        // Minimizes to a bubble like the other panels (the default variant is a strip that stays on the header).
                        minimizedVariant: 'bubble',
                        title: 'Channels',
                        defaultBounds: { x: Math.max(20, window.innerWidth - 380), y: 40, width: 360, height: 420 },
                    })}
                    channelsActive={Object.values(windowManagerPanels).some(p => p.kind === 'channels' && !p.minimized)}
                    channelCount={Object.keys(channels).length}
                />
            </Col>

       {/* RIGHT PANEL -- font mode only; elsewhere the canvas column fills the full width. */}
            {isFontMode && (
            <Col md={4} lg={3} className="position-relative bg-light border-start shadow-sm d-flex flex-column p-0" style={{ minWidth: '280px', height: '100vh' }}>

                {/* TOP SECTION — Scrollable Content Area */}
                <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px' }}>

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

                    {/* Props/Text/Smart/Module tabs migrated to the 'shape-edit' FloatingPanel
                        (floating-panel migration step 1) -- rendered in the panel map above,
                        no longer gated on activeTab in this fixed side-panel column. */}

                </div>
            </Col>
            )}
        </>
    );
}

export default P_Shapes
