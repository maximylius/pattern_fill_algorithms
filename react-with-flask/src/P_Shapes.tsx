import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { cachedFetch } from './apiCache';
import { SVG } from '@svgdotjs/svg.js';
import type { Svg } from '@svgdotjs/svg.js';
import '@svgdotjs/svg.draw.js';
import { Col } from 'react-bootstrap';
import { CgSmartphoneChip } from 'react-icons/cg';
import SmartShapeForm, { type SmartShapesData, type RandomizersData, type ShapeParams, type OffsetMarker, type CutMarker, type RingMarker, type AddMarker } from './components/P_Shapes/SmartShape/SmartShapeForm';
import { useCloseOnOutsideClick } from './hooks/useCloseOnOutsideClick';
import { prepareArgsForApi } from './parameterHelpers';
import { collectChainNodeLeafIds, chainNodeToShapeModule } from './shapeModule';
import CombinationPanel, { type CombinationOp } from './components/P_Shapes/VectorShape/CombinationPanel';
import ChainModulesPanel from './components/P_Shapes/ChainModule/ChainModulesPanel';
import ShapePropsPanel from './components/P_Shapes/SidePanel/ShapePropsPanel';
import LatticeElementPanel from './components/P_Shapes/LatticePattern/LatticeElementPanel';
import type { CurvatureHandle } from './components/P_Shapes/LatticePattern/LatticeElementForm';
import CurvatureHandleOverlay from './components/P_Shapes/LatticePattern/CurvatureHandleOverlay';
import BrushTipPreviewOverlay from './components/P_Shapes/VectorShape/BrushTipPreviewOverlay';
import CreatePatternPanel, { type ShapeLayerOption, type ImageLayerOption } from './components/P_Shapes/LatticePattern/CreatePatternPanel';
import ShapeToolbar, { DUMB_SHAPE_KINDS } from './components/P_Shapes/Toolbar/ShapeToolbar';
import TextToolPanel from './components/P_Shapes/VectorShape/TextToolPanel';
import ShapeFooter from './components/P_Shapes/Toolbar/ShapeFooter';
import ShapesList from './components/P_Shapes/VectorShape/ShapesList';
import { useEditorStore } from './stores/editorStore';
import { usePanZoom } from './components/P_Shapes/ZoomTools/usePanZoom';
import { useShapesLayerGroups } from './components/P_Shapes/LayerList/useShapesLayerGroups';
import { useSelectionRendering } from './components/P_Shapes/Selection/useSelectionRendering';
import { getOriginForPoints } from './components/P_Shapes/Transform/transformMath';
import { useSimpleShapeDrawing } from './components/P_Shapes/VectorShape/useSimpleShapeDrawing';
import { useLineBrushDrawing } from './components/P_Shapes/VectorShape/useLineBrushDrawing';
import { useEraserTool } from './components/P_Shapes/VectorShape/useEraserTool';
import { useTransformHandles } from './components/P_Shapes/Transform/useTransformHandles';
import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap/dist/js/bootstrap.bundle.min.js';
import SvgGrid from './components/P_Shapes/CanvasGrid/svg_grid';
import SvgPoints from './components/P_Shapes/Selection/svg_points';
import BoundingBoxOverlay from './components/P_Shapes/Transform/BoundingBoxOverlay';
import RingOverlay from './components/P_Shapes/SmartShape/RingOverlay';
import { findLatticeCellAtPoint } from './components/P_Shapes/LatticePattern/latticeCellIndex';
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
import ChannelsPanel from './components/P_Shapes/Channels/ChannelsPanel';
import { channelDependentShapeIds } from './components/P_Shapes/Channels/channelDependents';
import { useUnifiedLayers, type ImageLayerEntry } from './components/P_Shapes/LayerList/useUnifiedLayers';
import { computeImageSvgLayout, uid as imgUid, makeDetailMapParamState, makeDefaultDetailMapRanges } from './components/P_Shapes/PixelImage/useImageLayers';
import { createSvgShape, backendPolygonsToRings, allExteriorPoints, cloneRings, applyShapeStyleOverride } from './components/P_Shapes/VectorShape/svg_shape';
import { useUngroupShape } from './components/P_Shapes/VectorShape/useUngroupShape';
import { useRerollSmartShape } from './components/P_Shapes/SmartShape/useRerollSmartShape';
import { useCommitLineParams } from './components/P_Shapes/VectorShape/useCommitLineParams';
import { usePerformPathSplit } from './components/P_Shapes/VectorShape/usePerformPathSplit';
import { usePerformOpenAlongPath } from './components/P_Shapes/VectorShape/usePerformOpenAlongPath';
import { useCreateShapes } from './components/P_Shapes/VectorShape/useCreateShapes';
import { useCreatePatternHandler } from './components/P_Shapes/LatticePattern/useCreatePatternHandler';
import { useOutlineVectorPathDrawing } from './components/P_Shapes/VectorShape/useOutlineVectorPathDrawing';
import { useShapeBooleanOps } from './components/P_Shapes/VectorShape/useShapeBooleanOps';
import { useShapeOperationHandlers } from './components/P_Shapes/VectorShape/useShapeOperationHandlers';
import { useGhostPreviewOverlay } from './components/P_Shapes/VectorShape/useGhostPreviewOverlay';
import { useLatticeInsertion } from './components/P_Shapes/LatticePattern/useLatticeInsertion';
import { useSmartShapeInsertion } from './components/P_Shapes/SmartShape/useSmartShapeInsertion';
import { useTextShapeInsertion } from './components/P_Shapes/VectorShape/useTextShapeInsertion';
import { useModuleShapeHandlers } from './components/P_Shapes/ChainModule/useModuleShapeHandlers';
import { useStencilDetection } from './components/P_Shapes/PixelImage/useStencilDetection';
import { usePatternInsertion } from './components/P_Shapes/LatticePattern/usePatternInsertion';
import { useAutoMergeNewShape } from './components/P_Shapes/VectorShape/useAutoMergeNewShape';
import { polygonsToSvgPaths, generateLatticeElementPath } from './components/P_Shapes/CanvasGrid/latticeElementPath';
import type { ShapeRings, SvgShape } from './types';
import { drawStyledLine, DEFAULT_PEN_OPTIONS } from './components/P_Shapes/utils/line-polygon';
import type { LinePenOptions } from './components/P_Shapes/utils/line-polygon';
import { extractApiErrorMessage } from './utils/apiError';
import { nextShapeLabel, toDefaultLabel } from './utils/shapeLabels';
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

/** Map toolbar lattice types to API lattice names */
const LATTICE_TYPE_TO_API_NAME: Record<string, string> = {
    'Square': 'Quadrilateral Lattice',
    'Hexagon': 'Hexagon Lattice',
    'Triangle': 'Triangle Lattice',
    'Cairo Pentagon': 'Cairo-Pentagon Lattice',
    'Octa-Square: Octagon': 'Octagon Square Lattice',
    'Octa-Square: Square': 'Octagon Square Lattice',
};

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

// --- Geometry helpers for selection hit-testing ---

function pointInPolygon(px: number, py: number, polygon: Point[]): boolean {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [xi, yi] = polygon[i];
        const [xj, yj] = polygon[j];
        if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)
            inside = !inside;
    }
    return inside;
}

function segmentsIntersect(
    ax: number, ay: number, bx: number, by: number,
    cx: number, cy: number, dx: number, dy: number,
): boolean {
    const d1x = bx - ax, d1y = by - ay;
    const d2x = dx - cx, d2y = dy - cy;
    const cross = d1x * d2y - d1y * d2x;
    if (Math.abs(cross) < 1e-10) return false;
    const t = ((cx - ax) * d2y - (cy - ay) * d2x) / cross;
    const u = ((cx - ax) * d1y - (cy - ay) * d1x) / cross;
    return t > 0 && t < 1 && u > 0 && u < 1;
}

function polygonArea(poly: Point[]): number {
    let area = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
        area += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
    return Math.abs(area) / 2;
}

/** Sutherland-Hodgman: clip `polygon` against one half-plane defined by edge a→b */
function _clipByEdge(polygon: Point[], a: Point, b: Point): Point[] {
    const output: Point[] = [];
    const side = (p: Point) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const intersect = (p1: Point, p2: Point): Point => {
        const dx1 = p2[0] - p1[0], dy1 = p2[1] - p1[1];
        const dx2 = b[0] - a[0], dy2 = b[1] - a[1];
        const denom = dx1 * dy2 - dy1 * dx2;
        if (Math.abs(denom) < 1e-10) return p1;
        const t = ((a[0] - p1[0]) * dy2 - (a[1] - p1[1]) * dx2) / denom;
        return [p1[0] + t * dx1, p1[1] + t * dy1];
    };
    for (let i = 0; i < polygon.length; i++) {
        const curr = polygon[i];
        const prev = polygon[(i - 1 + polygon.length) % polygon.length];
        const currIn = side(curr) >= 0;
        const prevIn = side(prev) >= 0;
        if (currIn) {
            if (!prevIn) output.push(intersect(prev, curr));
            output.push(curr);
        } else if (prevIn) {
            output.push(intersect(prev, curr));
        }
    }
    return output;
}

function intersectionArea(subject: Point[], clip: Point[]): number {
    let poly = [...subject];
    for (let i = 0; i < clip.length; i++) {
        if (poly.length === 0) return 0;
        poly = _clipByEdge(poly, clip[i], clip[(i + 1) % clip.length]);
    }
    return polygonArea(poly);
}

function selectionHitTest(selPoly: Point[], shapePoly: Point[], mode: SelectionMode): boolean {
    if (shapePoly.length < 3) return false;
    if (mode === 'contained')
        return shapePoly.every(p => pointInPolygon(p[0], p[1], selPoly));
    if (mode === 'touched') {
        for (let i = 0; i < selPoly.length - 1; i++)
            for (let j = 0; j < shapePoly.length - 1; j++)
                if (segmentsIntersect(
                    selPoly[i][0], selPoly[i][1], selPoly[i + 1][0], selPoly[i + 1][1],
                    shapePoly[j][0], shapePoly[j][1], shapePoly[j + 1][0], shapePoly[j + 1][1],
                )) return true;
        return pointInPolygon(shapePoly[0][0], shapePoly[0][1], selPoly) ||
               pointInPolygon(selPoly[0][0], selPoly[0][1], shapePoly);
    }
    // majority
    const total = polygonArea(shapePoly);
    if (total < 1e-10) return false;
    return intersectionArea(shapePoly, selPoly) / total > 0.5;
}

/** Normalise any tool/type string to one of the three stored shape classes. */
function toShapeClass(toolType: string): string {
    if (toolType === 'smart-shape') return 'smart-shape';
    if (toolType.includes('selection')) return 'selection';
    if (toolType === 'vector-path' || toolType === 'draw-vector-path') return 'line-shape';
    return 'dumb-shape';
}

const get_discrete_zoom_class = (zoom:number)=>{
    if (zoom > 7) return 'zoom-1000';
    if (zoom > 5) return 'zoom-500';
    if (zoom > 3) return 'zoom-300';
    if (zoom > 2) return 'zoom-200';
    if (zoom > 1) return 'zoom-100';
    if (zoom > 0.5) return 'zoom-050';
    return 'zoom-025';
};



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
    const setUndoStack = useEditorStore(s => s.setUndoStack);
    const redoStack = useEditorStore(s => s.redoStack);
    const setRedoStack = useEditorStore(s => s.setRedoStack);
    const shapeType = useEditorStore(s => s.shapeType);
    const setShapeType = useEditorStore(s => s.setShapeType);

    // ROADMAP #41 dependency visualization -- toggles `.channel-dependent-highlight` (a distinct
    // hatch, see svg_grid.tsx/index.css) on every shape whose args reference whichever channel is
    // currently hovered in ChannelsPanel. Scoped to only this specific relationship (channel ->
    // shape) for now, not the broader chain-module leaf-shape dependency graph discussed alongside
    // it -- that's a separate, larger traversal (following ChainNodeData references by label
    // rather than a flat channelId scan) not yet built.
    const hoveredChannelId = useEditorStore(s => s.hoveredChannelId);
    useEffect(() => {
        const dependentIds = hoveredChannelId ? new Set(channelDependentShapeIds(shapesPerLayer, hoveredChannelId)) : new Set<string>();
        for (const dict of Object.values(shapesPerLayer)) {
            for (const [id, record] of Object.entries(dict)) {
                const node = record.shapeInstance.node as SVGElement;
                node.classList.toggle('channel-dependent-highlight', dependentIds.has(id));
            }
        }
    }, [hoveredChannelId, shapesPerLayer]);
    // Visible fetch-error surface for P_Shapes' own API calls (buffer/simplify/skeleton/union/
    // difference/re-roll/create-pattern/...), mirroring SmartShapeForm.tsx's `error` state pattern
    // instead of the previous console.error-and-silently-return behavior.
    const apiError = useEditorStore(s => s.apiError);
    const setApiError = useEditorStore(s => s.setApiError);
    const outlineTool = useEditorStore(s => s.outlineTool);
    const setOutlineTool = useEditorStore(s => s.setOutlineTool);
    const brushTool = useEditorStore(s => s.brushTool);
    const setBrushTool = useEditorStore(s => s.setBrushTool);
    const vectorPathTool = useEditorStore(s => s.vectorPathTool);
    const setVectorPathTool = useEditorStore(s => s.setVectorPathTool);
    const dumbShapeTool = useEditorStore(s => s.dumbShapeTool);
    const setDumbShapeTool = useEditorStore(s => s.setDumbShapeTool);
    const [selectionTool, setSelectionTool] = useState<'freehand-selection' | 'rectangle-selection' | 'click-only-selection'>('rectangle-selection');
    // Color Fill tool (ROADMAP: "a native way to color shapes distinctively... a Color
    // Fill tool with which we can click shapes in the shapes list and on the canvas"). The
    // currently-configured paint (fill + border color, either settable to 'transparent' = None)
    // gets applied to whatever shape is clicked next, on canvas OR in the Shapes List, while
    // shapeType === 'color-fill' -- reuses the same styleOverride/applyStyleToIds machinery the
    // Style panel already has, just targeting an explicitly-clicked shape instead of the current
    // selection. Defaults to a plain red fill with no border override (border stays default,
    // matching how a freshly-drawn shape looks before any Style edits).
    const [colorFillPatch, setColorFillPatch] = useState<Partial<ShapeStyleOverride>>({ color: '#ff0000' });
    // Single global drag/click-mode toggle for every tool that supports both interaction styles
    // (replaces the old per-tool right-click submenu toggle for Outline/Brush — those still exist
    // as separate `outlineTool`/`brushTool` state internally since each tool's handlers key off
    // their own specific mode strings, but are now driven FROM this one global switch instead of
    // being set independently per-tool). Default true (drag mode), per request. Selection tools
    // (freehand-selection/rectangle-selection) joined this toggle later -- their click variants
    // are `click-freehand-selection`/`click-rectangle-selection` (see
    // useOutlineVectorPathDrawing.ts), prefixed rather than renamed like the others since
    // `click-only-selection` already exists as an unrelated third, always-click tool and reusing
    // that name for the lasso/rectangle click variants would collide.
    const [globalDragMode, setGlobalDragMode] = useState(true);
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
    const [drawingMenuOpen, setDrawingMenuOpen] = useState(false);
    const drawingMenuRef = useRef<HTMLDivElement>(null);
    const [brushMenuOpen, setBrushMenuOpen] = useState(false);
    const brushMenuRef = useRef<HTMLDivElement>(null);
    const [dumbShapeType, setDumbShapeType] = useState<DumbShapeKind>('circle');
    const [nSegmentsDump, setnSegmentsDump] = useState<number>(64);
    const [rotationDumb, setRotationDumb] = useState<number>(0);
    const [dumbShapeMenuOpen, setDumbShapeMenuOpen] = useState(false);
    const dumbShapeMenuRef = useRef<HTMLDivElement>(null);
    const [colorFillMenuOpen, setColorFillMenuOpen] = useState(false);
    const colorFillMenuRef = useRef<HTMLDivElement>(null);
    const selectionMode = useEditorStore(s => s.selectionMode);
    const setSelectionMode = useEditorStore(s => s.setSelectionMode);
    const [selectionMenuOpen, setSelectionMenuOpen] = useState(false);
    const selectionMenuRef = useRef<HTMLDivElement>(null);
    const [eraserMode, setEraserMode] = useState<'shapes' | 'vertices'>('shapes');
    const [linePenOptions, setLinePenOptions] = useState<LinePenOptions>({ ...DEFAULT_PEN_OPTIONS });
    const linePenOptionsRef = useRef<LinePenOptions>({ ...DEFAULT_PEN_OPTIONS });
    const isErasingRef = useRef(false);
    // ── Unified layers ────────────────────────────────────────────────────────
    const {
        layers: uniLayers, setLayers: setUniLayers,
        activeId: uniActiveId,
        activeImageLayer,
        isImageMode,
        othersHidden: uniOthersHidden,
        undoStack: imgUndoStack, redoStack: imgRedoStack,
        setActive: uniSetActive,
        addShapesLayer: uniAddShapesLayer, addImageLayer: uniAddImageLayer,
        removeLayer: uniRemoveLayer, duplicateLayer: uniDuplicateLayer,
        updateLayerProps: uniUpdateLayerProps,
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
        groups.set(layerId, g);
        return g;
    };

    const [vertexRemovalRadius, setVertexRemovalRadius] = useState(20);
    const [substractMode, setSubstractMode] = useState(false);
    /** Split Path mode -- a dedicated 4th toggle alongside Add/Substract/Erase (not a variant of
     *  Substract). When active, a finalized Vector Path always runs performPathSplit() against
     *  every shape it crosses, regardless of whether Substract is also on. Previously splitting
     *  only happened by drawing a Vector Path while Substract was toggled on; this gives it its
     *  own explicit mode per the roadmap ask. */
    const [splitPathMode, setSplitPathMode] = useState(false);
    // ROADMAP "Split Path tool: adjustable into two modes": false (default) is the precise mode
    // (insert a new vertex exactly at the cut); true snaps to the nearest existing vertex on
    // either side instead, dropping the segment between them without adding new vertices.
    const [splitPathSnapToVertices, setSplitPathSnapToVertices] = useState(false);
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
    const [autoMergeOnDraw, setAutoMergeOnDraw] = useState(false);
    const autoMergeOnDrawRef = useRef(false);
    useEffect(() => { autoMergeOnDrawRef.current = autoMergeOnDraw; }, [autoMergeOnDraw]);
    const [latticeMenuOpen, setLatticeMenuOpen] = useState(false);
    const latticeMenuRef = useRef<HTMLDivElement>(null);
    const [selectVertices, setSelectVertices] = useState<boolean>(true);
    const [shapesInteractable, setShapesInteractable] = useState<boolean>(true);
    const [showGrid, setShowGrid] = useState<boolean>(true);
    const [showImageBackground, setShowImageBackground] = useState<boolean>(true);
    const zoom = useEditorStore(s => s.zoom);
    const setZoom = useEditorStore(s => s.setZoom);
    const [, setZoomStr] = useState('4');
    const zoomInputActiveRef = useRef(false);
    const viewBoxCenter = useEditorStore(s => s.viewBoxCenter);
    const setViewBoxCenter = useEditorStore(s => s.setViewBoxCenter);
    const isPanning = useEditorStore(s => s.isPanning);
    const isPaintingDetailMap = useEditorStore(s => s.isPaintingDetailMap);
    const [svgIsReady, setSvgIsReady] = useState<boolean>(false);
    const [showSmartShapeForm] = useState<boolean>(false);
    const [showShapeModule] = useState<boolean>(false);
    const [, setShowTextTool] = useState<boolean>(false);
    const [editTextShapeId, setEditTextShapeId] = useState<string | null>(null);
    const [createPatternRunning, setCreatePatternRunning] = useState<boolean>(false);
    const [createPatternError, setCreatePatternError] = useState<string | null>(null);
    const [lastLatticeId, setLastLatticeId] = useState<string | null>(null);
    const [lastLatticeCenterId, setLastLatticeCenterId] = useState<string | null>(null);
    const [lastModuleId, setLastModuleId] = useState<string | null>(null);
    const [preloadedShapesData, setPreloadedShapesData] = useState<SmartShapesData | undefined>();
    const [preloadedRandomizersData, setPreloadedRandomizersData] = useState<RandomizersData | undefined>();
    const [preloadedWiggleDefaults, setPreloadedWiggleDefaults] = useState<ShapeParams | undefined>();
    const [preloadedLatticesData, setPreloadedLatticesData] = useState<Record<string, any> | undefined>();
    const [ghostPolygons, setGhostPolygons] = useState<number[][][][] | null>(null);
    const [ghostTextPathD, setGhostTextPathD] = useState<string | null>(null);
    const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
    const [editingLabelVal, setEditingLabelVal] = useState('');
    const [shapesListCollapsed, setShapesListCollapsed] = useState(false);
    // LOWER AREA split between ShapesList and UnifiedLayersPanel -- percentage of the lower
    // area's height given to the Layers panel (ShapesList gets the rest). Previously a static
    // 50/50-ish split via maxHeight+overflow:hidden on the lower area container, which just
    // silently CLIPPED whatever didn't fit instead of letting either section scroll (the lower
    // area had no definite height of its own for its `flex: 1` children to distribute, so it
    // grew to fit content then got hard-clipped at the 50vh cap) -- confirmed as the cause of
    // "bottom layers can't be seen when scrolling, overflowing below the visible part of the
    // screen". Now a real percentage of a height-bounded container, adjustable via drag, with a
    // click-to-toggle expand/collapse on the same handle.
    const [layersSplitPct, setLayersSplitPct] = useState(50);
    const layersSplitDragRef = useRef<{ startY: number; startPct: number; moved: boolean; containerHeight: number } | null>(null);
    const lowerAreaRef = useRef<HTMLDivElement>(null);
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
    // Maps a single-cell shape id (split out of a lattice, via the click-pick handler below or
    // materializeLatticeCell) back to the lattice shape id it came from -- lets the ShapeModule
    // panel's "lattice + row/col" bind-to-cell UI resolve a canvas-clicked cell back to its
    // (lattice, row, col) for syncing the row/col dropdowns, since the split-out cell itself has
    // no other trace of which lattice or cell index it represents.
    const cellParentLatticeIdRef = useRef<Record<ShapeId, ShapeId>>({});
    // Reuses an already-split single-cell shape for a given (lattice, row, col) instead of
    // creating a new dumb-shape every time the row/col dropdowns change -- without this, browsing
    // through cells in the ShapeModule panel's lattice-cell picker would leave a trail of orphan
    // shapes on the canvas, one per value visited.
    const latticeCellShapeCacheRef = useRef<Record<string, ShapeId>>({});
    const bboxDragRef = useRef<{ corner: 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w'; startX: number; startY: number; startBbox: {minX: number, maxX: number, minY: number, maxY: number} } | null>(null);
    const bboxOriginalRingsRef = useRef<Record<ShapeId, ShapeRings>>({});
    const bboxRafIdRef = useRef<number | null>(null);
    const bboxLastMouseEventRef = useRef<MouseEvent | null>(null);
    const [bboxDragPreview, setBboxDragPreview] = useState<{minX: number, maxX: number, minY: number, maxY: number} | null>(null);
    // Rotate/skew/buffer handles (top-edge, see BoundingBoxOverlay) — separate drag state from
    // the corner-resize one above, since these apply a per-shape transform (angle/skew/distance)
    // rather than a bbox-relative scale.
    const transformDragRef = useRef<{ kind: 'rotate' | 'skew' | 'buffer'; startX: number; startY: number; centerX: number; centerY: number } | null>(null);
    const transformOriginalRingsRef = useRef<Record<ShapeId, ShapeRings>>({});
    const transformRafIdRef = useRef<number | null>(null);
    const transformLastMouseEventRef = useRef<MouseEvent | null>(null);
    const pivotRafIdRef = useRef<number | null>(null);
    const pivotLastMouseEventRef = useRef<MouseEvent | null>(null);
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
    const [activeTab, setActiveTab] = useState('lattice'); // 'props', 'text', 'smart', 'module', 'lattice', 'pattern'
    // ROADMAP item 10 (toolbox reorg): "When an InsertTool is active, Pan should auto-select;
    // leaving it reactivates whichever tool was active before." InsertTools here means the
    // activeTab-driven insert panels (Smart Shape/Shape Module/Lattice/Create Pattern) -- Text
    // uses its own separate `showTextTool` modal state, not activeTab, so it isn't covered by
    // this effect (a real, smaller gap, flagged rather than silently mishandled).
    const preInsertShapeTypeRef = useRef<string | null>(null);
    // Set right before WE force shapeType to 'pan' below, so the shapeType-watching effect can
    // tell "we just did that" apart from "the user manually picked a tool while an insert tab was
    // open" -- the latter should cancel the pending restore instead of later clobbering the
    // user's manual pick when they leave the tab.
    const justAutoPannedRef = useRef(false);
    const isInsertTab = (tab: string) => tab === 'smart' || tab === 'module' || tab === 'lattice' || tab === 'pattern';
    useEffect(() => {
        if (isInsertTab(activeTab)) {
            if (shapeType !== 'pan' && preInsertShapeTypeRef.current === null) {
                preInsertShapeTypeRef.current = shapeType;
                justAutoPannedRef.current = true;
                setShapeType('pan');
            }
        } else if (preInsertShapeTypeRef.current !== null) {
            justAutoPannedRef.current = true;
            setShapeType(preInsertShapeTypeRef.current);
            preInsertShapeTypeRef.current = null;
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-run on activeTab changes;
    // shapeType/setShapeType read via the store, not meant to retrigger this on every tool click.
    }, [activeTab]);
    useEffect(() => {
        if (justAutoPannedRef.current) { justAutoPannedRef.current = false; return; }
        // A manual tool pick while an insert tab is open and a restore is pending abandons that
        // restore -- the user's new manual choice should stick, not get overwritten when they
        // later leave the tab. Deliberately keyed on `shapeType` alone (not `activeTab` too) --
        // this must NOT re-fire just from moving between two insert tabs (e.g. Smart Shape to
        // Create Pattern) with no actual tool change, which would wrongly cancel a still-valid
        // pending restore (reproduced live: switching insert tabs cleared the ref before the
        // user ever left them, so leaving afterward silently failed to restore anything).
        if (isInsertTab(activeTab) && preInsertShapeTypeRef.current !== null) {
            preInsertShapeTypeRef.current = null;
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see comment above: intentionally
    // NOT reacting to activeTab changes here, only real shapeType changes.
    }, [shapeType]);
    // Image-layer editor's own tab strip, mirroring the shapes editor's activeTab above --
    // ROADMAP image-layer reorganization (task-bar-left/tabbed-panels-right, same as shapes).
    const [activeImageTab, setActiveImageTab] = useState<'image' | 'filters' | 'services'>('image');
    // Clear the shared ghost/preview state whenever the active tab changes — the panels that
    // populate it (SmartShapeForm, ChainModulesPanel, LatticeElementForm, CreatePatternPanel,
    // TextToolPanel) don't clear it on unmount themselves, so a preview would otherwise stay
    // visible on the canvas after switching away from the tab that generated it.
    useEffect(() => {
        setGhostPolygons(null);
        setGhostTextPathD(null);
         
    }, [activeTab]);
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
    const mouseOverDrawingArea = useRef(false);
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
    const setClipboard = useEditorStore(s => s.setClipboard);

    type RotCenterMode = 'shape' | 'group' | 'origin' | 'custom' | 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';
    const [rotCenterMode, setRotCenterMode] = useState<RotCenterMode>('shape');
    const [customRotCenter, setCustomRotCenter] = useState<[number, number]>([0, 0]);
    // The rotate handle's drag effect (below) isn't re-registered when these change (not in its
    // dependency array), so it reads through refs to avoid closing over stale values.
    const rotCenterModeRef = useRef<RotCenterMode>('shape');
    const customRotCenterRef = useRef<[number, number]>([0, 0]);
    // Skew has no equivalent to rotCenterMode's dropdown — the on-canvas skew handle always
    // pivots around one shared point for the whole selection: skewPivot if the user has dragged
    // it, otherwise the selection's own combined centroid (see resolvedSkewPivot below).
    const [skewPivot, setSkewPivot] = useState<[number, number] | null>(null);
    // Distinct from resolvedSkewPivotRef below: that one always resolves to a real point (falls
    // back to the selection's combined centroid), so it can't tell "using the default pivot"
    // apart from "user explicitly dragged the marker to the default's exact position". This ref
    // mirrors the raw `skewPivot` state (null = default, non-null = user-set) for that check.
    const skewPivotRef = useRef(skewPivot);
    useEffect(() => { skewPivotRef.current = skewPivot; }, [skewPivot]);
    const resolvedSkewPivotRef = useRef<[number, number] | null>(null);
    const resolvedRotatePivotRef = useRef<[number, number] | null>(null);
    // Which pivot marker (if any) is currently being dragged — separate from transformDragRef,
    // which drives the rotate/skew angle itself.
    const pivotDragRef = useRef<{ kind: 'rotate' | 'skew' } | null>(null);
    const pivotDragLastPosRef = useRef<[number, number] | null>(null);
    const [pickingRotCenter, setPickingRotCenter] = useState(false);
    const [pickingAnchor, setPickingAnchor] = useState(false);
    const anchorPickCallbackRef = useRef<((x: number, y: number) => void) | null>(null);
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
    const [pickingForChain, setPickingForChain] = useState(false);
    const chainPickCallbackRef = useRef<((id: string | null) => void) | null>(null);
    const tipCacheRef = useRef({
        lastOpts: "",
        prepared: { tipPoints: [] as Point[], lut: [] as any[] }
    });
    const sendSvgToBackend = async (shapeObjArr: ShapeObjItem[]) => {
        const shapesToSend = shapeObjArr.map(({ shapeInstance, shapeClass, id }) => ({
            type: shapeClass,
            id,
            rings: (shapeInstance as SvgShape).rings
                ? (shapeInstance as SvgShape).rings.map(({ exterior, holes }) => [exterior, ...holes])
                : [],
        }));
        try {
            const response = await fetch('/api/process-shapes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'CREATE_SHAPES', shapes: shapesToSend }),
            });
            if (!response.ok) {
                setApiError(`Shape sync failed: ${await extractApiErrorMessage(response)}`);
            }
        } catch (error) {
            console.error('Fehler beim Senden:', error);
            setApiError(`Shape sync failed: ${error}`);
        }
    };

    const deleteSvgsFromBackend = async (shapeIds: ShapeId[]) => {
        try {
            const response = await fetch('/api/delete-shapes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ids: shapeIds,
                    operation: 'DELETE_SHAPES',
                }),
            });
            if (!response.ok) {
                setApiError(`Shape delete sync failed: ${await extractApiErrorMessage(response)}`);
                return;
            }
            const data = await response.json();
            console.log('Del response:', data);
        } catch (error) {
            console.error('Fehler beim Senden:', error);
            setApiError(`Shape delete sync failed: ${error}`);
        }
    };

    const selectShapesLocally = (e: MouseEvent, shapeInstance: SvgPolygon) => {
        const selPoly: Point[] = Array.from(shapeInstance.node.points).map(p => [p.x, p.y] as Point);
        const mode = useEditorStore.getState().selectionMode;
        const matched: SelectedShapeEntry[] = [];
        for (const [id, record] of Object.entries(shapesRef.current)) {
            // Lattice background/center elements are decorative, not selectable shapes.
            if ((record.shapeInstance.node as Element).classList.contains('lattice-shape')) continue;
            const hit = selectionHitTest(selPoly, record.shapeInstance.rings[0]?.exterior ?? [], mode);
            if (!hit) continue;
            if (selectVerticesRef.current && record.shapeClass === 'dumb-shape') {
                // Only include vertices that fall inside the selection polygon
                const pts: Point[] = record.shapeInstance.rings[0]?.exterior ?? [];
                const selectedIndices = pts.reduce<number[]>((acc, pt, i) => {
                    if (pointInPolygon(pt[0], pt[1], selPoly)) acc.push(i);
                    return acc;
                }, []);
                matched.push([id as ShapeId, selectedIndices.map(i => pts[i]), selectedIndices]);
            } else {
                const allPts = allExteriorPoints(record.shapeInstance.rings);
                matched.push([id as ShapeId, allPts, allPts.map((_, i) => i)]);
            }
        }
        selectShapes(e, matched);
    };

    const selectShapes = (e: MouseEvent, selectedShapeIdPoints: SelectedShapeEntry[]) => {
        e.preventDefault();
        if (!Array.isArray(selectedShapeIdPoints)) {
            console.warn("selectShapes erwartet ein Array von IDs, erhielt stattdessen:", selectedShapeIdPoints);
            return;
        }

        setSelectedShapeIds(prev => {
            const prevArr = Array.isArray(prev) ? prev : [];
            const prevIds = prevArr.map(([id]) => id);
            const newIds = selectedShapeIdPoints.map(([id]) => id);
            if (e?.ctrlKey) {
                return [...prevArr.filter(([id]) => !newIds.includes(id)), ...selectedShapeIdPoints.filter(([id]) => !prevIds.includes(id))];
            }
            return selectedShapeIdPoints;
        });
    };

    // When a Module (ShapeModule/chain result), a draw-brush, or a smart shape is selected, open
    // the Shapes Properties panel -- was module-only; roadmap asked for the same on line/smart
    // shapes too, so their respective auto-expanding sections (ShapePropsPanel's editLineExpanded/
    // editSmartExpanded) are actually visible without an extra manual tab click.
    useEffect(() => {
        if (selectedShapeIds.length !== 1) return;
        const [id] = selectedShapeIds[0];
        const rec = shapes[id];
        if (!rec) return;
        if (rec.shapeClass === 'module-shape' || rec.origin?.type === 'line' || rec.origin?.type === 'smart') {
            setActiveTab('props');
        }
    }, [selectedShapeIds, shapes]);

    // Prefetch smart shape data on mount so panels open instantly
    useEffect(() => {
        cachedFetch<SmartShapesData>('/api/load-interface/smart-shapes').then(setPreloadedShapesData)
            .catch(e => { console.error(e); setApiError(`Failed to load smart shapes: ${e}`); });
        cachedFetch<RandomizersData>('/api/load-interface/randomizers').then(setPreloadedRandomizersData)
            .catch(e => { console.error(e); setApiError(`Failed to load randomizers: ${e}`); });
        cachedFetch<ShapeParams>('/api/load-interface/wiggle-params').then(setPreloadedWiggleDefaults)
            .catch(e => { console.error(e); setApiError(`Failed to load wiggle defaults: ${e}`); });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        cachedFetch<Record<string, any>>('/api/load-interface/lattice-elements').then(setPreloadedLatticesData)
            .catch(e => { console.error(e); setApiError(`Failed to load lattice elements: ${e}`); });

        // Fetch lattice geometries for all types with default configurations — sequentially, not
        // via Promise.all. Firing all 5 concurrently on every single app load was the actual
        // cause of "lattice load is slow at first" (see CHANGELOG): AbortController-based
        // cancellation elsewhere only stops the client from waiting, never the server from still
        // computing, so a burst of concurrent CPU-bound requests just thrashes the GIL instead of
        // running any faster in parallel. One at a time is both more correct and, per each type
        // becoming available as soon as its own request finishes, no worse for perceived speed.
        const latticeTypes = ['Quadrilateral Lattice', 'Hexagon Lattice', 'Triangle Lattice', 'Cairo-Pentagon Lattice', 'Octagon Square Lattice'];
        (async () => {
            for (const name of latticeTypes) {
                try {
                    const res = await fetch('/api/load-interface/lattice-elements/generate', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ name, args: {} })
                    });
                    const data = await res.json();
                    if (data && data.polygons && data.centered_index !== undefined) {
                        setPreGeneratedLattices(prev => ({ ...prev, [name]: { polygons: data.polygons, centered_index: data.centered_index } }));
                    }
                } catch (e) {
                    console.error(`Failed to fetch ${name}:`, e);
                    setApiError(`Failed to pre-load ${name}: ${e}`);
                }
            }
        })();
     
    }, [setApiError]);

    // Keep refs in sync so drawing-handler closures can read current values without re-registering
    useEffect(() => { linePenOptionsRef.current = linePenOptions; }, [linePenOptions]);
    useEffect(() => { shapesRef.current = shapes; }, [shapes]);
    useEffect(() => { unlockedGroupIdsRef.current = unlockedGroupIds; }, [unlockedGroupIds]);
    useEffect(() => { selectVerticesRef.current = selectVertices; }, [selectVertices]);
    useEffect(() => { rotCenterModeRef.current = rotCenterMode; }, [rotCenterMode]);
    useEffect(() => { customRotCenterRef.current = customRotCenter; }, [customRotCenter]);

    // Load pre-generated lattice data when type is selected
    useEffect(() => {
        if (latticeElementType) {
            const apiName = LATTICE_TYPE_TO_API_NAME[latticeElementType];
            if (apiName && preGeneratedLattices[apiName]) {
                const latticeData = preGeneratedLattices[apiName];
                setLatticeElementParams({
                    name: apiName,
                    polygons: latticeData.polygons,
                    centered_index: latticeData.centered_index,
                    args: {},
                    row_index: 0,
                    col_index: 0
                });
            }
        }
    }, [latticeElementType, preGeneratedLattices]);

    // Default rotation center: group centroid when multiple shapes selected, shape centroid otherwise
    useEffect(() => {
        setRotCenterMode(selectedShapeIds.length > 1 ? 'group' : 'shape');
    }, [selectedShapeIds.length]);

    // Clear selection when switching to a different layer
    useEffect(() => {
        setSelectedShapeIds([]);
    }, [uniActiveId, setSelectedShapeIds]);

    // SVG click handler for picking a custom rotation center
    useEffect(() => {
        if (!pickingRotCenter || !drawInstance.current || !drawingAreaRef.current) return;
        const svgEl = drawInstance.current.node as SVGSVGElement;
        const drawingArea = drawingAreaRef.current;
        const handler = (e: MouseEvent) => {
            e.stopPropagation();
            e.preventDefault();
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgPt = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            setCustomRotCenter([svgPt.x, svgPt.y]);
            setPickingRotCenter(false);
        };
        // Use capture so we intercept before any bubbling handlers (selection, drawing, etc.)
        drawingArea.addEventListener('click', handler, { capture: true, once: true });
        return () => drawingArea.removeEventListener('click', handler, { capture: true });
    }, [pickingRotCenter]);
    // SVG click handler for picking an anchor point for SmartShapeForm
    useEffect(() => {
        if (!pickingAnchor || !drawInstance.current || !drawingAreaRef.current) return;
        const svgEl = drawInstance.current.node as SVGSVGElement;
        const drawingArea = drawingAreaRef.current;
        drawingArea.style.cursor = 'crosshair';
        const handler = (e: MouseEvent) => {
            e.stopPropagation();
            e.preventDefault();
            drawingArea.style.cursor = '';
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            // Pan is implemented by shifting the <svg>'s own viewBox attribute (not a transform on
            // the shapes), so getScreenCTM().inverse() already resolves the click to the correct
            // absolute world coordinate -- shapes' own rings/anchor live in that same persistent
            // world space regardless of pan. Subtracting viewBoxCenter here (as this used to)
            // double-corrected for the pan offset: clicking the true world origin (0,0) after
            // panning away from center computed (-viewBoxCenter.x, -viewBoxCenter.y) instead of
            // (0,0) -- exactly the reported "treats canvas-middle as (0,0) regardless of pan" bug.
            const svgPt = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            anchorPickCallbackRef.current?.(
                Math.round(svgPt.x),
                Math.round(svgPt.y),
            );
            anchorPickCallbackRef.current = null;
            setPickingAnchor(false);
        };
        drawingArea.addEventListener('click', handler, { capture: true, once: true });
        return () => {
            drawingArea.removeEventListener('click', handler, { capture: true });
            drawingArea.style.cursor = '';
        };
    }, [pickingAnchor]);

    const onStartAnchorPick = (callback: (x: number, y: number) => void) => {
        anchorPickCallbackRef.current = callback;
        setPickingAnchor(true);
    };

    // Click-to-pick a shape label for ChainModulesPanel ShapeSelector
    useEffect(() => {
        if (!pickingForChain || !drawingAreaRef.current) return;
        const drawingArea = drawingAreaRef.current;
        const handler = (e: MouseEvent) => {
            e.stopPropagation();
            e.preventDefault();
            let pickedId: string | null = null;
            // Walk up from the click target to the nearest registered shape node — a click
            // on a multi-ring shape (SvgGroupShape, e.g. circle_segments/circle_sectors/ngon
            // with cuts) lands on an inner <path> child, not the <g> that's actually keyed
            // in elementToShapeIdRef, so a direct Map.get(target) would miss it.
            let el: Element | null = e.target as Element;
            while (el && el !== drawingArea) {
                const shapeId = elementToShapeIdRef.current.get(el);
                if (shapeId) { pickedId = shapeId; break; }
                el = el.parentElement;
            }
            // A "background lattice" hit (the merged multi-cell 'lattice-shape' inserted by the
            // Lattice tab / TEMP DEV auto-insert) resolves the WHOLE merged shape by the walk
            // above — for "bind to cell", the user wants the single cell they hovered/clicked,
            // not every cell in the lattice. Resolve the exact cell via the same point-in-polygon
            // spatial index used for hover elsewhere (findLatticeCellAtPoint), then split just
            // that cell out into its own real shape (so it has an id usable as a chain input) and
            // pick THAT instead. This was previously dead code — findLatticeCellAtPoint was
            // exported but never actually called anywhere, which is exactly why "hover and click
            // a background lattice element" silently did nothing useful before this fix.
            if (pickedId) {
                const positions = latticeCellPositionsByShapeIdRef.current[pickedId];
                const record = shapesRef.current[pickedId];
                if (positions && record && (record.shapeInstance.node as Element).classList.contains('lattice-shape')) {
                    const svgEl = drawInstance.current!.node as SVGSVGElement;
                    const pt = svgEl.createSVGPoint();
                    pt.x = e.clientX; pt.y = e.clientY;
                    const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
                    const rings = record.shapeInstance.rings;
                    const cellPos = findLatticeCellAtPoint(rings, positions, [svgP.x, svgP.y]);
                    if (cellPos) {
                        // Reuses materializeLatticeCell (also used by the ShapeModule panel's
                        // lattice+row/col picker) instead of duplicating the split-and-cache logic
                        // here -- keeps "clicking a cell" and "picking a cell by row/col" resolving
                        // to the exact same shape for the same (lattice, row, col).
                        pickedId = materializeLatticeCell(pickedId, cellPos[0], cellPos[1]);
                    }
                }
            }
            chainPickCallbackRef.current?.(pickedId);
            chainPickCallbackRef.current = null;
            setPickingForChain(false);
        };
        drawingArea.addEventListener('click', handler, { capture: true, once: true });
        return () => drawingArea.removeEventListener('click', handler, { capture: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [pickingForChain]);

    const onStartChainPicking = (onPicked: (id: string | null) => void) => {
        chainPickCallbackRef.current = onPicked;
        setPickingForChain(true);
    };

    const onChainHoverShape = (id: string | null) => {
        setHoveredShapeId(id ?? -1);
    };

    // Both now real store actions (editorStore.ts) -- these were plain closures that only ever
    // touched undoStack/redoStack, so they moved wholesale instead of staying as pass-through
    // wrappers. Bound to local consts so the ~30 existing call sites below didn't need touching.
    const pushUndoableAction = useEditorStore(s => s.pushUndoableAction);
    const cleanRedoStack = useEditorStore(s => s.cleanRedoStack);

    /** Discard-cleanup shared by every CREATE_SHAPES-style closure (createShapes itself, and the
     *  one-off copyAsDumb push): removes the just-created (but since-undone) SVG instances from
     *  the DOM/backend so they don't leak once the redo stack that was holding onto them is wiped. */
    const discardCreatedShapes = (createdShapeObjArr: Array<{ shapeInstance: { remove(): void }; id: ShapeId }>) => {
        const idsToDelete: ShapeId[] = [];
        for (const { shapeInstance, id } of createdShapeObjArr) {
            shapeInstance.remove();
            idsToDelete.push(id);
        }
        deleteSvgsFromBackend(idsToDelete);
    };

    // Color Fill tool state mirrored into refs -- the delegated canvas click handler below is
    // registered in a `useEffect` that only runs once (`[svgIsReady]`), so it needs fresh reads
    // of anything that changes over time via a ref rather than closing over the render-time
    // value directly (same reasoning as `uniActiveIdRef`/`deleteShapesRef` elsewhere in this
    // file). `applyStyleToIdsRef` is assigned right where `applyStyleToIds` itself is defined,
    // much later in this component (needs `shapes` in scope) -- safe because, like
    // `deleteShapesRef`, it's only ever invoked from a later user click, well after that
    // assignment has run at least once.
    const colorFillPatchRef = useRef(colorFillPatch);
    colorFillPatchRef.current = colorFillPatch;
    const applyStyleToIdsRef = useRef<(ids: ShapeId[], patch: Partial<ShapeStyleOverride>) => void>(() => {});
    // Double-click-to-focus (canvas click effect below only re-registers on `svgIsReady`, so it
    // can't close over `fitToShapes` directly without going stale) -- same ref-sync convention as
    // `applyStyleToIdsRef` above.
    const fitToShapesRef = useRef<(explicitIds?: string[]) => void>(() => {});

    // Just registers the DOM-node -> shapeId mapping; hover/click themselves are handled by ONE
    // delegated listener set on the SVG root (see the "Delegated hover/click" effect below)
    // instead of 3 listeners per shape (mouseenter/mouseleave/click) -- with potentially hundreds
    // of shapes on canvas, that's hundreds of DOM listeners for something a single root-level
    // listener handles just as precisely, since a bubbled event's e.target is always the actual
    // element under the cursor regardless of where the listener is attached.
    const addHoverListeners = (shape: SvgShape, id: ShapeId) => {
        elementToShapeIdRef.current.set(shape.node, id);
    };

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

    // ROADMAP 45: "apply to future dumb/smart/module shapes" persistent-default-store -- plain
    // per-session local state (not the Zustand store, not DB-persisted -- see its own doc comment
    // in useCreateShapes.ts for scope), set via the Style panel's "apply to future" checkboxes.
    // Ref-mirrored for the same reason every other non-Zustand piece of state createShapes reads
    // is mirrored: createShapes is a stable closure that must read the CURRENT value at call time.
    const [defaultStyleByClass, setDefaultStyleByClass] = useState<Record<'dumb' | 'smart' | 'module', ShapeStyleOverride>>({ dumb: {}, smart: {}, module: {} });
    const defaultStyleByClassRef = useRef(defaultStyleByClass);
    defaultStyleByClassRef.current = defaultStyleByClass;
    const setFutureStyleDefault = (classes: Array<'dumb' | 'smart' | 'module'>, patch: Partial<ShapeStyleOverride>) => {
        setDefaultStyleByClass(prev => {
            const next = { ...prev };
            for (const c of classes) next[c] = { ...next[c], ...patch };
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

    // Track cursor position in SVG coordinates — updates the display span directly (no state, no re-render)
    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea) return;
        const handler = (e: MouseEvent) => {
            const svgEl = drawInstance.current?.node as SVGSVGElement | undefined;
            if (!svgEl || !cursorPosRef.current) return;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgPt = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            cursorPosRef.current.textContent = `${Math.round(svgPt.x)}, ${Math.round(svgPt.y)}`;
        };
        const clearHandler = () => { if (cursorPosRef.current) cursorPosRef.current.textContent = ''; };
        drawingArea.addEventListener('mousemove', handler);
        drawingArea.addEventListener('mouseleave', clearHandler);
        return () => {
            drawingArea.removeEventListener('mousemove', handler);
            drawingArea.removeEventListener('mouseleave', clearHandler);
        };
    }, []);

    // Shapes-layer SVG group lifecycle (create/remove, color/opacity sync, visibility, active
    // marking) -- extracted to useShapesLayerGroups (components/P_Shapes/LayerList/).
    useShapesLayerGroups(shapeLayerGroupsRef, drawInstance, svgIsReady, uniLayers, uniActiveId);

    // ROADMAP 45: resolve each layer's colorPriority ('individual' | 'layer' | 'type') against
    // every shape it contains. 'individual' is the default/current behavior -- every shape-
    // mutation call site (createShapes, updateShapes, applyStyleToIds, ...) already applies the
    // shape's own styleOverride correctly for that case, so this effect skips those layers
    // entirely rather than duplicating that logic. For 'layer'/'type' it re-applies an EFFECTIVE
    // override on top of whatever those call sites just set: 'layer' forces the layer's own
    // color/edgeColor as an inline override (inline always beats the CSS class cascade those
    // per-shape calls rely on, so this correctly wins over any individual choice); 'type' clears
    // color/edgecolor entirely so the shape falls through to index.css's own --default-*-color
    // class rule (useShapesLayerGroups.ts already skips setting --layer-color-* in this mode so
    // the layer's own color can't leak through that cascade either). Keyed on `shapes` too so it
    // re-corrects after every mutation, not just when layer color config itself changes.
    useEffect(() => {
        for (const layer of uniLayers) {
            if (layer.kind !== 'shapes') continue;
            const priority = layer.colorPriority ?? 'individual';
            if (priority === 'individual') continue;
            const layerColor = layer.color ? `rgb(${layer.color.trim().split(/\s+/).join(',')})` : undefined;
            const layerEdgeColor = layer.edgeColor ? `rgb(${layer.edgeColor.trim().split(/\s+/).join(',')})` : undefined;
            for (const shape of Object.values(shapes)) {
                if (shape.layerId !== layer.id) continue;
                const effective: ShapeStyleOverride = priority === 'layer'
                    ? { ...shape.styleOverride, color: layerColor, edgecolor: layerEdgeColor }
                    : { ...shape.styleOverride, color: undefined, edgecolor: undefined };
                applyShapeStyleOverride(shape.shapeInstance.node as SVGElement, effective);
            }
        }
    }, [shapes, uniLayers]);

    // Delegated hover/click — ONE listener set on the SVG root instead of 3 per shape
    // (mouseenter/mouseleave/click), resolved via elementToShapeIdRef (walking up from e.target
    // to the nearest registered shape node, same pattern already used for chain-picking). Uses
    // the bubbling mouseover/mouseout (not mouseenter/mouseleave, which don't bubble and can't be
    // delegated) plus relatedTarget to only fire "left" when actually leaving the resolved shape,
    // not when moving between its own descendants -- e.target's hit-testing is exactly as precise
    // as it was when each shape had its own listener, since the browser computes it the same way
    // regardless of where the listener happens to be attached.
    useEffect(() => {
        const svgEl = drawInstance.current?.node as SVGSVGElement | undefined;
        if (!svgEl || !svgIsReady) return;

        const resolveShape = (target: EventTarget | null): { id: ShapeId; el: Element } | null => {
            let el = target as Element | null;
            while (el && el !== svgEl) {
                const id = elementToShapeIdRef.current.get(el);
                if (id) return { id, el };
                el = el.parentElement;
            }
            return null;
        };

        const handleOver = (e: MouseEvent) => {
            const hit = resolveShape(e.target);
            if (hit && !shapesRef.current[hit.id]?.isBackground) setHoveredShapeId(hit.id);
        };
        const handleOut = (e: MouseEvent) => {
            const leaving = resolveShape(e.target);
            if (!leaving) return;
            const entering = resolveShape(e.relatedTarget as Element | null);
            if (entering?.id !== leaving.id) setHoveredShapeId(-1);
        };
        const handleClick = (e: MouseEvent) => {
            const hit = resolveShape(e.target);
            if (!hit) return;
            // Lattice background/center elements are decorative, not selectable shapes.
            if (hit.el.classList.contains('lattice-shape')) return;
            // ROADMAP "Background Element" -- click-through, same as the lattice-shape guard above.
            if (shapesRef.current[hit.id]?.isBackground) return;
            // Color Fill tool: paint the clicked shape with the currently-configured style
            // instead of selecting it -- lets you click through several shapes in sequence,
            // painting each, without the normal select-tool behavior (single-select, opens the
            // Style panel, etc.) getting in the way.
            // shapeType already lives in the Zustand store (ROADMAP: cleanup of a leftover
            // ref-mirror from before the Zustand migration) -- read it fresh via getState()
            // instead of a manually-synced ref, same as every other stale-closure-avoidance
            // read in this delegated listener.
            if (useEditorStore.getState().shapeType === 'color-fill') {
                e.preventDefault();
                applyStyleToIdsRef.current([hit.id], colorFillPatchRef.current);
                return;
            }
            selectShapes(e, [[hit.id, [], []]]);
        };
        // Double-click a shape to focus/zoom onto it (roadmap ask). Reuses the same "Fit to
        // Shapes" zoom logic the footer button already calls, just scoped to this one shape
        // instead of the current selection/everything.
        const handleDblClick = (e: MouseEvent) => {
            const hit = resolveShape(e.target);
            if (!hit) return;
            if (hit.el.classList.contains('lattice-shape')) return;
            if (shapesRef.current[hit.id]?.isBackground) return;
            fitToShapesRef.current([hit.id]);
        };

        svgEl.addEventListener('mouseover', handleOver);
        svgEl.addEventListener('mouseout', handleOut);
        svgEl.addEventListener('click', handleClick);
        svgEl.addEventListener('dblclick', handleDblClick);
        return () => {
            svgEl.removeEventListener('mouseover', handleOver);
            svgEl.removeEventListener('mouseout', handleOut);
            svgEl.removeEventListener('click', handleClick);
            svgEl.removeEventListener('dblclick', handleDblClick);
        };
    }, [svgIsReady]);

    // Register keydown listener ONCE — delegates to ref so handler is never stale
    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            if (!isPageActiveRef.current) return;
            keyHandlerRef.current(e);
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, []);

    // Track mouse-over the drawing area (enables arrow-key movement)
    useEffect(() => {
        const el = drawingAreaRef.current;
        if (!el) return;
        const enter = () => { mouseOverDrawingArea.current = true; };
        const leave = () => { mouseOverDrawingArea.current = false; };
        el.addEventListener('mouseenter', enter);
        el.addEventListener('mouseleave', leave);
        return () => {
            el.removeEventListener('mouseenter', enter);
            el.removeEventListener('mouseleave', leave);
        };
    }, []);

    useEffect(() => {
        if (!drawInstance.current) return;
        if (!showGrid) {
            drawInstance.current.fill('#ffffff');
        } else {
            drawInstance.current.fill('none');
        }
    }, [showGrid]);


    // Export shapes SVG screenshot to localStorage so the Image Processing page can overlay it
    useEffect(() => {
        if (!drawInstance.current || !svgIsReady) return;
        const svgEl = drawInstance.current.node as SVGSVGElement;
        const rect = svgEl.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;

        const clone = svgEl.cloneNode(true) as SVGSVGElement;
        clone.setAttribute('width', String(rect.width));
        clone.setAttribute('height', String(rect.height));
        // Inline the essential shape CSS so the serialized SVG renders correctly
        const styleEl = document.createElementNS('http://www.w3.org/2000/svg', 'style');
        styleEl.textContent = `
            .shape { stroke: #000; stroke-width: 2; fill-opacity: 0.5; vector-effect: non-scaling-stroke; }
            .shape.dumb-shape  { fill: rgba(106,146,255,0.4); }
            .shape.smart-shape { fill: rgba(100,200,130,0.4); }
            .shape.chain-shape, .shape.module-shape { fill: rgba(255,150,40,0.4); }
        `;
        clone.insertBefore(styleEl, clone.firstChild);

        const svgData = new XMLSerializer().serializeToString(clone);
        const blob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
            const c = document.createElement('canvas');
            c.width = rect.width; c.height = rect.height;
            const ctx = c.getContext('2d');
            if (!ctx) { URL.revokeObjectURL(url); return; }
            ctx.drawImage(img, 0, 0, rect.width, rect.height);
            try {
                localStorage.setItem('shapesBackground', JSON.stringify({
                    src: c.toDataURL('image/png'), width: rect.width, height: rect.height,
                }));
            } catch { /* quota exceeded */ }
            URL.revokeObjectURL(url);
        };
        img.onerror = () => URL.revokeObjectURL(url);
        img.src = url;
    }, [shapes, svgIsReady]);

    // TEMP DEV CONVENIENCE — remove before shipping. Auto-loads a fixed local image into the
    // first image layer on startup (roadmap 2.2) so manual testing has an image to work with
    // without an upload every time. Skipped under automated/webdriver-controlled browsers so
    // the e2e suite's empty-canvas assumptions aren't disturbed, same as the hexagon auto-insert.
    useEffect(() => {
        if (navigator.webdriver) return;
        if (!svgIsReady) return;
        const startupPath = 'C:/Users/econometrics/Documents/Privat/pattern_fill_algorithms/pattern_pngs/Abstraction Moderne 2d.jpg';
        fetch(`/api/image/local-file?path=${encodeURIComponent(startupPath)}`)
            .then(r => r.json())
            .then(data => {
                if (data.image) {
                    const img = new Image();
                    img.onload = () => uniLoadFromImageEl(img, viewBoxCenter.x, viewBoxCenter.y, zoom);
                    img.src = data.image;
                }
            })
            // Deliberately silent: dev-convenience auto-load of a hardcoded local machine path,
            // not a user-initiated action — most machines won't have this file, and that's expected.
            .catch(() => {/* silently ignore */});
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [svgIsReady]);
    // Track mouse-over the drawing area (enables arrow-key movement)
    

    // Add an analysis-tool result image as a new image layer. `matchSourceLayout`: color-score
    // output is pixel-for-pixel the same size as its source, so it reuses the source layer's
    // current svgW/svgH/position outright; a crop-to-tile result is intentionally SMALLER than
    // its source, so that reuse would stretch it to the wrong size/aspect -- it always gets a
    // fresh layout computed from its own natural dimensions instead.
    const addAnalysisImageLayer = useCallback((b64Image: string, name: string, matchSourceLayout: boolean) => {
        const srcLayout = (matchSourceLayout && activeImageLayer && activeImageLayer.svgW)
            ? { svgX: activeImageLayer.svgX, svgY: activeImageLayer.svgY, svgW: activeImageLayer.svgW, svgH: activeImageLayer.svgH }
            : null;
        const img = new Image();
        img.onload = () => {
            const c = document.createElement('canvas');
            c.width = img.naturalWidth; c.height = img.naturalHeight;
            c.getContext('2d')!.drawImage(img, 0, 0);
            const pixels = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
            const layout = srcLayout
                ?? computeImageSvgLayout(img.naturalWidth, img.naturalHeight, viewBoxCenter.x, viewBoxCenter.y, zoom);
            const newLayer: ImageLayerEntry = {
                kind: 'image', id: imgUid(), name, type: '1d',
                pixels, dataUrl: b64Image, ...layout,
                opacity: 0.8, rotation: 0, skewX: 0, skewY: 0, visible: true, collapsed: false,
                detailMapOverall: null,
                detailMapBlur: makeDetailMapParamState(),
                detailMapMinArea: makeDetailMapParamState(),
                detailMapSimplify: makeDetailMapParamState(),
                detailMapVisible: true, detailMapOpacity: 0.5,
                detailMapRanges: makeDefaultDetailMapRanges(),
            };
            setUniLayers(ls => [...ls, newLayer]);
            uniSetActive(newLayer.id);
            imgPushAction({ type: 'ADD', layer: newLayer });
        };
        img.src = b64Image;
    }, [activeImageLayer, viewBoxCenter, zoom, setUniLayers, uniSetActive, imgPushAction]);
    const addColorScoreLayer = useCallback((b64Image: string) => addAnalysisImageLayer(b64Image, 'Color Score', true), [addAnalysisImageLayer]);
    const addCroppedTileLayer = useCallback((b64Image: string) => addAnalysisImageLayer(b64Image, 'Cropped Tile', false), [addAnalysisImageLayer]);
    // ROADMAP 50: "Pixel Extension / Edge Padding" -- same "lands as a new layer, not an in-place
    // mutation" convention as Cropped Tile/Color Score above (sidesteps having to recompute
    // svgX/svgY/svgW/svgH to keep the original content visually anchored after the image grows).
    const addEdgeExtendedLayer = useCallback((b64Image: string) => addAnalysisImageLayer(b64Image, 'Edge Extended', false), [addAnalysisImageLayer]);

    // Load image from URL into active image layer
    const imgLoadFromUrl = useCallback((url: string) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => uniLoadFromImageEl(img, viewBoxCenter.x, viewBoxCenter.y, zoom);
        img.onerror = () => alert('Could not load image — check the URL and CORS headers.');
        img.src = url.trim();
    }, [uniLoadFromImageEl, viewBoxCenter, zoom]);

    // Load image from a file/drag-drop <img> element -- covers the current shapes (lattice)
    // bounding box if shapes exist, otherwise falls back to the current viewport.
    const handleLoadImageFromEl = useCallback((img: HTMLImageElement, fileName?: string) => {
        let layoutOverride: { svgX: number; svgY: number; svgW: number; svgH: number } | undefined;
        const allShapes = Object.values(shapesPerLayer).flatMap(d => Object.values(d));
        if (allShapes.length > 0) {
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            allShapes.forEach(s => allExteriorPoints(s.shapeInstance.rings).forEach(([x, y]) => {
                if (x < minX) minX = x; if (x > maxX) maxX = x;
                if (y < minY) minY = y; if (y > maxY) maxY = y;
            }));
            if (minX !== Infinity) {
                const bW = maxX - minX, bH = maxY - minY;
                const scale = Math.max(bW / img.naturalWidth, bH / img.naturalHeight);
                const svgW = img.naturalWidth * scale, svgH = img.naturalHeight * scale;
                const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
                layoutOverride = { svgX: cx - svgW / 2, svgY: cy - svgH / 2, svgW, svgH };
            }
        }
        uniLoadFromImageEl(img, viewBoxCenter.x, viewBoxCenter.y, zoom, fileName, layoutOverride);
    }, [shapesPerLayer, uniLoadFromImageEl, viewBoxCenter, zoom]);

    // Sets the viewbox so this image layer fills the canvas.
    const handleFitToLayer = useCallback((id: string) => {
        const layer = uniLayers.find(l => l.id === id);
        if (!layer || layer.kind !== 'image') return;
        const maxDim = Math.max(layer.svgW, layer.svgH, 1);
        setZoom(Math.min(9000 / maxDim, 10));
        setViewBoxCenter({ x: layer.svgX + layer.svgW / 2, y: layer.svgY + layer.svgH / 2 });
    }, [uniLayers, setZoom, setViewBoxCenter]);

    // Hover highlight / selection-glow / hidden-visibility / z-order-promotion effects --
    // extracted to useSelectionRendering (components/P_Shapes/Selection/).
    const promoteSelectedShapes = useSelectionRendering(shapes, hoveredShapeId, selectedShapeIds, hiddenShapeIds, shapesRef, drawInstance);

    const toggleGroupUnlock = (id: ShapeId) => {
        setUnlockedGroupIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    const toggleAllVisibility = () => {
        const allIds = Object.keys(shapes);
        const allHidden = allIds.length > 0 && allIds.every(id => hiddenShapeIds.has(id));
        setHiddenShapeIds(allHidden ? new Set() : new Set(allIds));
    };

    const toggleAllGroupLock = () => {
        const groupIds = Object.entries(shapes)
            .filter(([, s]) => s.shapeInstance.rings.length > 1 && s.shapeClass !== 'smart-shape')
            .map(([id]) => id);
        const allLocked = groupIds.every(id => !unlockedGroupIds.has(id));
        setUnlockedGroupIds(allLocked ? new Set(groupIds) : new Set());
    };

    const toggleShapeVisibility = (id: ShapeId) => {
        setHiddenShapeIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    // Selection highlighting
    useEffect(() => {
        Object.entries(shapes).forEach(([_shapeId, shape]) => {
            if (shape.shapeInstance) {
                try {
                    if (selectedShapeIds.map(([id]) => id).includes(shape.id)) {
                        shape.shapeInstance.node.classList.add('selected');
                    } else {
                        shape.shapeInstance.node.classList.remove('selected');
                    }
                } catch (_err) {
                    console.warn("Konnte Stroke nicht anwenden für Shape:", shape.shapeInstance.node.classList);
                }
            }
        });
    }, [selectedShapeIds, shapes]);

    // Turn off pointer-events when selected or when busy, or while the Pan tool is active
    // (ROADMAP: "when the pan tool is active it shall disable interactions with the shapes" --
    // panning itself is handled by drawingAreaRef's own listener on the wrapping div, not the SVG
    // root, so making the SVG non-interactive here doesn't block the pan gesture, only shape
    // clicks/hovers/drags underneath it, same as the existing manual shapesInteractable toggle).
    // ROADMAP: "when using the drawing tool (outline, brush, vector, simple shapes) we want to
    // disable the ability to select a shape" -- same isDrawToolActive classification ShapeToolbar.tsx
    // uses to grey out its own Draw-only controls (Add/Substract/Erase, Auto-merge, ...), so a shape
    // can't get accidentally selected (popping its bbox handle) mid-draw.
    useEffect(() => {
        if (svgIsReady && drawInstance.current) {
            const dumbActive = (DUMB_SHAPE_KINDS as readonly string[]).includes(shapeType);
            const outlineActive = shapeType === 'freehand' || shapeType === 'click-poly';
            const brushActive = shapeType === 'draw-brush' || shapeType === 'click-brush';
            const vectorPathActive = shapeType === 'vector-path' || shapeType === 'draw-vector-path';
            const isDrawToolActive = outlineActive || brushActive || vectorPathActive || dumbActive;
            const interactable = shapesInteractable && shapeType !== 'pan' && !isDrawToolActive;
            drawInstance.current.node.style.setProperty('pointer-events', interactable ? 'auto' : 'none');
        }
    }, [shapesInteractable, shapeType, svgIsReady]);

    // Setup listeners to draw polygon by outline -- extracted to useOutlineVectorPathDrawing.
    // performHoleSubtraction/fadeOutAndRemove/isShapeExemptFromSubtractErase are all defined
    // further below in this component (each needs state/handlers not introduced yet at this
    // point), so this hook takes them ref-indirected — see useCreateShapes.ts's deleteShapesRef
    // for the established precedent/full reasoning. Each ref is kept fresh via a plain assignment
    // right where the real function is itself defined.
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


    // Setup listeners to draw lines -- extracted to useLineBrushDrawing

    const ringsAreEqual = (a: ShapeRings, b: ShapeRings): boolean => {
        return JSON.stringify(a) === JSON.stringify(b);
    };

    const updateShapes = (shapeUpdateArr: ShapeObjItem[], originType: OriginType = 'action') => {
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
        pivotDragLastPosRef, pivotLastMouseEventRef, pivotRafIdRef, bboxDragRef, bboxLastMouseEventRef,
        bboxRafIdRef, bboxDragPreview, bboxOriginalRingsRef, transformLastMouseEventRef,
        transformRafIdRef, transformOriginalRingsRef, rotCenterModeRef, customRotCenterRef,
        resolvedRotatePivotRef, resolvedSkewPivotRef, skewPivotRef, rebuildModuleShapeWithOpRef,
        handleBufferSelectedRef, setRotCenterMode, setCustomRotCenter, setSkewPivot, setGhostPolygons,
        setBboxDragPreview, setActiveTransformHandle, setShapes,
        updateShapes, sendSvgToBackend, ringsAreEqual,
    });

    // Pan and zoom -- extracted to usePanZoom (components/P_Shapes/ZoomTools/usePanZoom.ts)
    usePanZoom(drawingAreaRef, drawInstance);

    // Fade out a temporary substract-mode shape and remove it once the fade animation
    // genuinely finishes, instead of guessing its duration with a fixed setTimeout — which
    // can fire late (or very late) if the tab loses focus, since browsers throttle JS timers
    // in background tabs but keep CSS animations running normally, leaving the element visibly
    // stuck. The timeout is kept only as a fallback (e.g. reduced-motion disabling the animation).
    const fadeOutAndRemove = (node: Element) => {
        node.classList.add('fade-out');
        let removed = false;
        const remove = () => {
            if (removed) return;
            removed = true;
            node.remove();
        };
        node.addEventListener('animationend', remove, { once: true });
        setTimeout(remove, 1200);
    };
    fadeOutAndRemoveRef.current = fadeOutAndRemove;

    // Helper function to perform hole subtraction via backend
    const performHoleSubtraction = async (shapeIds: ShapeId[], holePath: Point[]) => {
        try {
            const shapesToSubtract = shapeIds.map(id => ({
                shapeId: id,
                rings: shapesRef.current[id]?.shapeInstance.rings
            }));

            const response = await fetch('/api/subtract-hole', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    shapes: shapesToSubtract,
                    hole_path: holePath
                })
            });

            if (!response.ok) {
                setApiError(`Hole subtraction failed: ${await extractApiErrorMessage(response)}`);
                return;
            }

            const data = await response.json();
            if (data.error) {
                setApiError(`Hole subtraction error: ${data.error}`);
                return;
            }

            // Apply the modified shapes and record for undo. Deleted shapes are hidden, not
            // destroyed, and their full record is kept (not just the id) — the same
            // hide-and-keep-the-record pattern DELETE_SHAPES/MERGE_SHAPES use — so undo can
            // actually bring them back; a bare id isn't enough to reconstruct a shape.
            const modifications: Array<{ shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }> = [];
            const deletedRecords: ShapeRecord[] = [];

            for (const result of data.results) {
                const shapeId = result.shapeId as ShapeId;
                const shapeRecord = shapesRef.current[shapeId];
                if (!shapeRecord) continue;

                if (result.deleted) {
                    deletedRecords.push(shapeRecord);
                    shapeRecord.shapeInstance.hide();
                    delete shapesRef.current[shapeId];
                } else if (result.rings) {
                    // Convert API format [[exterior, hole1, ...], ...] to ShapeRings format
                    const newRings: ShapeRings = result.rings.map((ring: any) => ({
                        exterior: ring[0] as Point[],
                        holes: ring.slice(1) as Point[][]
                    }));
                    const oldRings = shapeRecord.shapeInstance.rings;
                    shapeRecord.shapeInstance.plot(newRings);
                    modifications.push({
                        shapeId,
                        oldRings,
                        newRings
                    });
                }
            }

            if (modifications.length > 0 || deletedRecords.length > 0) {
                // Sync React state now — this mutated shapesRef.current directly (real-time
                // tools like this bypass setShapes for performance during the drag), but nothing
                // else was going to reconcile shapes state with it otherwise, leaving the Shapes
                // List etc. stale until some unrelated update happened to re-sync them.
                setShapes(prev => {
                    const next = { ...prev };
                    // shapeInstance.plot() already mutated the geometry in place above; spread
                    // a new object per touched id so React's shallow-compare notices the change.
                    for (const { shapeId } of modifications) {
                        if (shapeId in next) next[shapeId] = { ...next[shapeId] };
                    }
                    for (const rec of deletedRecords) delete next[rec.id];
                    return next;
                });
                pushUndoableAction({
                    label: 'ERASE_HOLES',
                    undo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const { shapeId, oldRings } of modifications) {
                                if (shapeId in next) {
                                    next[shapeId].shapeInstance.plot(oldRings);
                                    next[shapeId] = { ...next[shapeId] };
                                }
                            }
                            for (const rec of deletedRecords) {
                                next[rec.id] = rec;
                                rec.shapeInstance.show();
                            }
                            return next;
                        });
                    },
                    redo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const { shapeId, newRings } of modifications) {
                                if (shapeId in next) {
                                    next[shapeId].shapeInstance.plot(newRings);
                                    next[shapeId] = { ...next[shapeId] };
                                }
                            }
                            for (const rec of deletedRecords) {
                                rec.shapeInstance.hide();
                                delete next[rec.id];
                            }
                            return next;
                        });
                    },
                });
            }
        } catch (error) {
            console.error('Hole subtraction fetch error:', error);
            setApiError(`Hole subtraction failed: ${error}`);
        }
    };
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

    // Auto-collapse lattice panel when other panels open
    useEffect(() => {
        if (showSmartShapeForm || showShapeModule || selectedShapeIds.length >= 2) {
            setLatticePanelCollapsed(true);
        }
    }, [showSmartShapeForm, showShapeModule, selectedShapeIds.length]);

    // Shapes subtract/erase should never touch, regardless of whether their bounding box/point
    // happens to intersect the eraser path:
    //  - Hidden shapes (toggled off via the Shapes List's own eye icon) — the user can't see this
    //    geometry, so cutting/erasing it is confusing and almost certainly not what they meant.
    //  - Lattice background/center elements — decorative and typically much larger than the
    //    shapes a user actually means to hit — unless explicitly selected via the Shapes List
    //    first (a hidden lattice shape is still skipped even then; hidden always wins).
    const isShapeExemptFromSubtractErase = (shapeId: ShapeId, shapeRecord: ShapeRecord): boolean => {
        if (hiddenShapeIdsRef.current.has(shapeId)) return true;
        // 1D LineString shapes are open paths, not areas — never a valid subtract/erase target.
        if (shapeRecord.shapeInstance.isLine) return true;
        if (!(shapeRecord.shapeInstance.node as Element).classList.contains('lattice-shape')) return false;
        return !useEditorStore.getState().selectedShapeIds.some(([id]) => id === shapeId);
    };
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
        performHoleSubtraction, getActiveContainer, createShapes,
    });

    // Helper function to remove vertices near a point
    const removeVerticesNearPoint = (rings: ShapeRings, point: Point, tolerance: number): ShapeRings => {
        return rings.map(ring => ({
            exterior: ring.exterior.filter(pt => distancePoint(pt, point) > tolerance),
            holes: ring.holes.map(hole => hole.filter(pt => distancePoint(pt, point) > tolerance))
        }));
    };

    // Helper function to calculate distance between two points
    const distancePoint = (p1: Point, p2: Point): number => {
        const [x1, y1] = p1;
        const [x2, y2] = p2;
        return Math.sqrt((x1 - x2) ** 2 + (y1 - y2) ** 2);
    };

    // Eraser tool for shapes and vertices modes -- extracted to useEraserTool
    useEraserTool({
        shapeType, eraserMode, vertexRemovalRadius, drawingAreaRef, drawInstance, shapesRef,
        isShapeExemptFromSubtractErase, removeVerticesNearPoint, ringsAreEqual, isErasingRef,
        setShapes,
    });

    // Sync zoom display string when zoom changes externally (slider/scroll/fit)
    useEffect(() => {
        if (!zoomInputActiveRef.current)
            setZoomStr(zoom % 1 === 0 ? String(zoom) : parseFloat(zoom.toFixed(4)).toString());
    }, [zoom]);

    // Close-on-outside-click for the 6 toolbar dropdowns (drawing/brush/dumb-shape/color-fill/
    // selection/lattice-element) -- was 6 copies of the same 6-line effect, extracted into
    // useCloseOnOutsideClick (ROADMAP "best practice standards": reuse instead of reinventing).
    useCloseOnOutsideClick(drawingMenuOpen, drawingMenuRef, () => setDrawingMenuOpen(false));
    useCloseOnOutsideClick(brushMenuOpen, brushMenuRef, () => setBrushMenuOpen(false));
    useCloseOnOutsideClick(dumbShapeMenuOpen, dumbShapeMenuRef, () => setDumbShapeMenuOpen(false));
    useCloseOnOutsideClick(colorFillMenuOpen, colorFillMenuRef, () => setColorFillMenuOpen(false));
    useCloseOnOutsideClick(selectionMenuOpen, selectionMenuRef, () => setSelectionMenuOpen(false));
    useCloseOnOutsideClick(latticeMenuOpen, latticeMenuRef, () => setLatticeMenuOpen(false));

    // Fits to `explicitIds` if given (e.g. double-click-to-focus on one shape), else the current
    // selection if anything's selected, else falls back to every shape (postponed-roadmap ask,
    // picked up: previously always fit all shapes regardless of selection).
    const fitToShapes = (explicitIds?: string[]) => {
        if (Object.keys(shapes).length === 0) return;
        const selectedIds = (explicitIds ?? selectedShapeIds.map(([id]) => id)).filter(id => id in shapes);
        const targetShapes = selectedIds.length > 0
            ? selectedIds.map(id => shapes[id])
            : Object.values(shapes);
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        targetShapes.forEach(shape => {
            allExteriorPoints(shape.shapeInstance.rings).forEach(([x, y]) => {
                minX = Math.min(minX, x);
                maxX = Math.max(maxX, x);
                minY = Math.min(minY, y);
                maxY = Math.max(maxY, y);
            });
        });
        if (minX === Infinity) return;
        const shapeW = maxX - minX;
        const shapeH = maxY - minY;
        const maxDim = Math.max(shapeW, shapeH, 1);
        const newZoom = Math.min(9000 / maxDim, 10);
        setZoom(newZoom);
        setViewBoxCenter({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 });
    };
    fitToShapesRef.current = fitToShapes;

    const { handleInsertLatticeAsDumbShapes, materializeLatticeCell, getLatticeCellForShapeId } = useLatticeInsertion({
        drawInstance, getActiveContainer, getOrCreateShapeLayerGroup, shapesRef,
        latticeCellPositionsByShapeIdRef, latticeSymmetryByShapeIdRef, cellParentLatticeIdRef,
        latticeCellShapeCacheRef, createShapes, setLastLatticeId, setLastLatticeCenterId,
    });

    // TEMP DEV CONVENIENCE — remove before shipping. Auto-inserts the Hexagon center
    // element + background lattice on load so manual testing doesn't need the extra clicks
    // every time. Mirrors LatticeElementForm's initWithLattice()+handleUpdate() flow exactly,
    // including restoring last-used args from localStorage ('lattice-element-form-last') —
    // using raw backend defaults instead produced a visibly smaller lattice than what the
    // Lattice tab itself shows, since that tab remembers your last-used settings per lattice.
    const devAutoInsertedHexRef = useRef(false);
    useEffect(() => {
        // Skip entirely under automated/webdriver-controlled browsers (Playwright, Selenium, ...)
        // so the e2e suite's empty-canvas assumptions and timing aren't disturbed by this.
        if (navigator.webdriver) return;
        if (!svgIsReady || devAutoInsertedHexRef.current) return;
        devAutoInsertedHexRef.current = true;
        (async () => {
            try {
                const latticesData = await cachedFetch<Record<string, { name: string; default: unknown }[]>>('/api/load-interface/lattice-elements');
                const hexName = Object.keys(latticesData).find(n => /hexagon/i.test(n));
                if (!hexName) return;
                const params = latticesData[hexName] ?? [];
                const defaultArgs: Record<string, unknown> = {};
                params.forEach(p => { defaultArgs[p.name] = p.default; });

                let saved: Record<string, unknown> = {};
                try { saved = JSON.parse(localStorage.getItem('lattice-element-form-last') ?? 'null') ?? {}; } catch { /* ignore */ }
                const args = (saved.selectedLattice === hexName && saved.args && typeof saved.args === 'object')
                    ? saved.args as Record<string, unknown>
                    : defaultArgs;
                const nrows = typeof defaultArgs['nrows'] === 'number' ? (defaultArgs['nrows'] as number) : 10;
                const ncols = typeof defaultArgs['ncols'] === 'number' ? (defaultArgs['ncols'] as number) : 10;
                const rowIndex = typeof saved.rowIndex === 'number' && saved.selectedLattice === hexName ? saved.rowIndex : Math.floor(nrows / 2);
                const colIndex = typeof saved.colIndex === 'number' && saved.selectedLattice === hexName ? saved.colIndex : Math.floor(ncols / 2);
                const elIndex = typeof saved.elIndex === 'number' && saved.selectedLattice === hexName ? saved.elIndex : 0;

                const res = await fetch('/api/load-interface/lattice-elements/generate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        name: hexName,
                        args: prepareArgsForApi(args),
                        row_index: rowIndex,
                        col_index: colIndex,
                        el_index: elIndex,
                    }),
                });
                const data = await res.json();
                if (!res.ok || data.error || !data.polygons?.length) return;
                const centerIdx = data.centered_index ?? 0;
                const cellPositions: [number, number, number][] | undefined = data.cell_positions;
                handleInsertLatticeAsDumbShapes([data.polygons[centerIdx]], hexName, true, cellPositions ? [cellPositions[centerIdx]] : undefined);
                handleInsertLatticeAsDumbShapes(data.polygons, hexName, false, cellPositions);
            } catch {
                // dev convenience only — never let this block real app startup
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [svgIsReady]);


    const deleteShapes = (ids: ShapeId[], originType: OriginType = 'action') => {
        // ROADMAP: "warning when the user deletes... a shape on which other shapes depend --
        // 'deleting will corrupt X shapes'". A ShapeModule chain shape references its source
        // shapes by id (ChainNodeData.shapes, recursively -- see collectChainNodeLeafIds' own
        // doc comment) but its BUILT geometry is a one-time snapshot, not live-linked -- deleting
        // a referenced source shape doesn't touch that snapshot, but breaks the chain's ability
        // to ever be rebuilt again (reroll, a bbox-handle transform, or a project reload that
        // re-resolves leaf shapes -- see sendSvgToBackend's own leafShapes-resolution comment):
        // the id it looks up just won't exist anymore. Only gated on 'action' (a real, new
        // user-initiated delete) -- undo/redo replays of an already-confirmed delete must never
        // re-prompt or be blockable.
        if (originType === 'action') {
            const targetSet = new Set(ids);
            const dependents = Object.values(shapesRef.current).filter(rec =>
                rec.origin?.type === 'module' && !targetSet.has(rec.id) &&
                collectChainNodeLeafIds(rec.origin.chainNode).some(leafId => targetSet.has(leafId))
            );
            if (dependents.length > 0) {
                const names = dependents.map(d => d.label || d.id).join(', ');
                const proceed = window.confirm(
                    `Deleting will corrupt ${dependents.length} shape${dependents.length > 1 ? 's' : ''} that depend${dependents.length > 1 ? '' : 's'} on this: ${names}.\n\n` +
                    `They'll no longer be reconstructable the next time they're rebuilt (reroll, a transform-handle drag, or reloading the project). Delete anyway?`
                );
                if (!proceed) return;
            }
            cleanRedoStack();
        }
        if (ids.includes(hoveredShapeId as ShapeId)) setHoveredShapeId(-1);

        if (ids.length > 0) {
            setShapes(prev => {
                const newShapes = { ...prev };
                ids.forEach(id => {
                    if (newShapes[id]) {
                        newShapes[id].shapeInstance.hide();
                        delete newShapes[id];
                    }
                });
                return newShapes;
            });
            if (originType === 'action') {
                // shapesRef.current, not `shapes` -- deleteShapes is called from event handlers
                // set up by useEffects that don't always re-subscribe when `shapes` changes, so a
                // stale closure reading `shapes` directly could build the undo record from an old
                // snapshot (missing shapes added since, or resurrecting an already-stale instance
                // on undo). The ref always reflects the latest shapes regardless of which render's
                // closure is calling this.
                const shapeRecords = ids.map(id => shapesRef.current[id]);
                pushUndoableAction({
                    label: 'DELETE_SHAPES',
                    undo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const rec of shapeRecords) {
                                next[rec.id] = rec;
                                rec.shapeInstance.show();
                            }
                            return next;
                        });
                    },
                    redo: () => deleteShapes(shapeRecords.map(r => r.id), 'redo'),
                });
            }
        }
    };
    // Keep createShapes' undo closure calling the real, current deleteShapes — see
    // deleteShapesRef's own comment near createShapes' definition for why this indirection
    // exists instead of just referencing deleteShapes directly.
    deleteShapesRef.current = deleteShapes;

    const deleteVertices = (selectedShapeIds: SelectedShapeEntry[], originType: OriginType = 'action') => {
        setShapes(oldShapes => {
            const newShapes = { ...oldShapes };
            const ids_to_delete: ShapeId[] = [];
            const shapeUpdateArr: ShapeObjItem[] = [];
            const oldShapeArr: ShapeRecord[] = [];
            for (const [id, pts, ptids] of selectedShapeIds) {
                if (id in oldShapes) {
                    const exterior = oldShapes[id].shapeInstance.rings[0]?.exterior ?? [];
                    if (pts.length === 0 || exterior.length - pts.length < 3) {
                        ids_to_delete.push(id);
                    } else {
                        oldShapeArr.push({ ...oldShapes[id] });
                        const newExterior = exterior.filter((_xy: Point, ptid: number) => !ptids.includes(ptid));
                        const newRings: ShapeRings = [{ exterior: newExterior, holes: oldShapes[id].shapeInstance.rings[0].holes }];
                        newShapes[id].shapeInstance.plot(newRings);
                        shapeUpdateArr.push({ id, shapeInstance: newShapes[id].shapeInstance, shapeClass: newShapes[id].shapeClass });
                    }
                }
            }
            sendSvgToBackend(shapeUpdateArr.map(({ id }) => newShapes[id]));
            if (originType === 'action') {
                if (shapeUpdateArr.length > 0) {
                    pushUndoableAction({
                        label: 'UPDATE_SHAPES',
                        undo: () => updateShapes(oldShapeArr, 'undo'),
                        redo: () => updateShapes(shapeUpdateArr, 'redo'),
                    });
                }
                if (ids_to_delete.length > 0) {
                    const deletedRecords = ids_to_delete.map(id => oldShapes[id]);
                    pushUndoableAction({
                        label: 'DELETE_SHAPES',
                        undo: () => {
                            setShapes(prev => {
                                const next = { ...prev };
                                for (const rec of deletedRecords) {
                                    next[rec.id] = rec;
                                    rec.shapeInstance.show();
                                }
                                return next;
                            });
                        },
                        redo: () => deleteShapes(deletedRecords.map(r => r.id), 'redo'),
                    });
                }
            }
            setSelectedShapeIds([]);
            return newShapes;
        });
    };

    const clearAll = (originType: OriginType = 'action') => {
        if (originType === 'action') {
            const clearedShapes: ShapesDict = { ...shapes };
            pushUndoableAction({
                label: 'CLEAR_ALL',
                undo: () => {
                    setShapes(clearedShapes);
                    Object.values(clearedShapes).forEach(shape => shape.shapeInstance.show());
                },
                redo: () => clearAll('redo'),
            });
        }
        setHoveredShapeId(-1);
        Object.entries(shapes).forEach(([_shapeId, shape]) => {
            shape.shapeInstance.hide();
        });
        setShapes({});
        setCurrentShape(null);
    };

    const merge_shapes = (triggerIds: ShapeId[]) => {
        const allIds = Array.from(new Set([...triggerIds, ...selectedShapeIds.map(([id]) => id)]))
            .filter(id => id in shapes);
        if (allIds.length < 2 || !drawInstance.current) return;
        cleanRedoStack();

        const records = allIds.map(id => shapes[id]);
        // Combine all rings from all source shapes into one SvgPathShape
        const combinedRings: ShapeRings = records.flatMap(r => r.shapeInstance.rings);
        const primary = records[0];

        const mergedInstance = createSvgShape(getActiveContainer(),combinedRings);
        (mergedInstance.node as SVGElement).classList.add(primary.shapeClass);
        addHoverListeners(mergedInstance, primary.id);

        // Hide source instances (they're still in undo stack for restore)
        records.forEach(r => r.shapeInstance.hide());

        const mergedRecord: ShapeRecord = {
            ...primary,
            shapeInstance: mergedInstance,
            label: primary.label,
        };

        pushUndoableAction({
            label: 'MERGE_SHAPES',
            undo: () => {
                mergedRecord.shapeInstance.hide();
                records.forEach(source => {
                    elementToShapeIdRef.current.set(source.shapeInstance.node, source.id);
                    source.shapeInstance.show();
                });
                setShapes(prev => {
                    const next = { ...prev };
                    delete next[mergedRecord.id];
                    for (const source of records) next[source.id] = source;
                    return next;
                });
            },
            redo: () => {
                records.forEach(source => source.shapeInstance.hide());
                mergedRecord.shapeInstance.show();
                elementToShapeIdRef.current.set(mergedRecord.shapeInstance.node, mergedRecord.id);
                setShapes(prev => {
                    const next = { ...prev, [mergedRecord.id]: mergedRecord };
                    for (const id of records.slice(1).map(s => s.id)) delete next[id];
                    return next;
                });
            },
        });
        setShapes(prev => {
            const next = { ...prev, [primary.id]: mergedRecord };
            for (const id of allIds.slice(1)) delete next[id];
            return next;
        });
        setSelectedShapeIds([[primary.id, [], []]]);
    };

    // Roadmap 2.9: convert/copy selected smart shapes to plain dumb shapes, undo-aware.
    // Both discard the origin recipe (no longer re-editable via SmartShapeForm) but keep
    // identical geometry. Convert replaces the smart shape in place; Copy leaves it untouched
    // and adds a new dumb shape alongside it. Either way, selection moves to the new dumb shapes.
    const selectedSmartShapeIds = () => selectedShapeIds.map(([id]) => id).filter(id => shapes[id]?.shapeClass === 'smart-shape');

    const copyAsDumb = () => {
        const smartIds = selectedSmartShapeIds();
        if (smartIds.length === 0 || !drawInstance.current) return;
        cleanRedoStack();

        const usedLabels = Object.values(shapes).map(s => s.label ?? '');
        const newRecords: ShapeRecord[] = smartIds.map(id => {
            const src = shapes[id];
            const instance = createSvgShape(getActiveContainer(), cloneRings(src.shapeInstance.rings));
            (instance.node as SVGElement).classList.add('dumb-shape');
            const newId = `${Date.now()}_${id}`;
            const label = nextShapeLabel((src.label ?? 'Shape').replace(/ \d+$/, ''), usedLabels);
            usedLabels.push(label);
            addHoverListeners(instance, newId);
            return { id: newId, shapeClass: 'dumb-shape', shapeInstance: instance, label, layerId: src.layerId };
        });

        pushUndoableAction({
            label: 'CREATE_SHAPES',
            undo: () => deleteShapes(newRecords.map(r => r.id), 'undo'),
            redo: () => createShapes(new MouseEvent('click'), newRecords, 'redo'),
            discard: () => discardCreatedShapes(newRecords),
        });
        setShapes(prev => {
            const next = { ...prev };
            for (const rec of newRecords) next[rec.id] = rec;
            return next;
        });
        setSelectedShapeIds(newRecords.map(rec => [rec.id, [], []]));
    };

    const convertToDumb = () => {
        const smartIds = selectedSmartShapeIds();
        if (smartIds.length === 0 || !drawInstance.current) return;
        cleanRedoStack();

        const usedLabels = Object.values(shapes).map(s => s.label ?? '');
        const conversions = smartIds.map(id => {
            const oldRecord = shapes[id];
            const instance = createSvgShape(getActiveContainer(), cloneRings(oldRecord.shapeInstance.rings));
            (instance.node as SVGElement).classList.add('dumb-shape');
            const label = nextShapeLabel((oldRecord.label ?? 'Shape').replace(/ \d+$/, ''), usedLabels);
            usedLabels.push(label);
            const newRecord: ShapeRecord = { id, shapeClass: 'dumb-shape', shapeInstance: instance, label, layerId: oldRecord.layerId };
            oldRecord.shapeInstance.hide();
            addHoverListeners(instance, id);
            return { oldRecord, newRecord };
        });

        pushUndoableAction({
            label: 'CONVERT_TO_DUMB',
            undo: () => {
                for (const { oldRecord, newRecord } of conversions) {
                    newRecord.shapeInstance.hide();
                    elementToShapeIdRef.current.set(oldRecord.shapeInstance.node, oldRecord.id);
                    oldRecord.shapeInstance.show();
                }
                setShapes(prev => {
                    const next = { ...prev };
                    for (const { oldRecord } of conversions) next[oldRecord.id] = oldRecord;
                    return next;
                });
            },
            redo: () => {
                for (const { oldRecord, newRecord } of conversions) {
                    oldRecord.shapeInstance.hide();
                    elementToShapeIdRef.current.set(newRecord.shapeInstance.node, newRecord.id);
                    newRecord.shapeInstance.show();
                }
                setShapes(prev => {
                    const next = { ...prev };
                    for (const { newRecord } of conversions) next[newRecord.id] = newRecord;
                    return next;
                });
            },
        });
        setShapes(prev => {
            const next = { ...prev };
            for (const { newRecord } of conversions) next[newRecord.id] = newRecord;
            return next;
        });
        setSelectedShapeIds(conversions.map(c => [c.newRecord.id, [], []]));
    };

    /** Combine Path's simpler, explicitly-permitted alternative (ROADMAP: "a
     *  Properties-panel action to convert selected polygon(s) <-> Vector Path(s)"), rather than a
     *  full "close gaps between separate open paths, snapping to open edge points" tool. Toggles
     *  every eligible selected shape's line-shape/dumb-shape class (and the underlying
     *  SvgPathShape's `isLine` flag) in place, keeping the same id/rings/label -- a polygon opens
     *  into an unclosed line (no visual change beyond the closing segment disappearing and picking
     *  up the line-shape stroke style), a line closes into a filled polygon. Only single-ring,
     *  hole-free shapes are eligible: `SvgPathShape` (created by `createSvgShape`, not
     *  `createSvgShapeGroup`) always has exactly one ring and no holes for a genuine Vector Path,
     *  and closing a polygon that already HAS holes into a "line" wouldn't have anywhere to put
     *  them (a LineString has no holes concept) -- `canConvertPathPolygon` below gates on exactly
     *  this, so the panel button simply doesn't appear otherwise. */
    const convertPathPolygonEligible = (rec: ShapeRecord | undefined): boolean => {
        if (!rec) return false;
        if (rec.shapeClass !== 'dumb-shape' && rec.shapeClass !== 'line-shape') return false;
        if (rec.shapeInstance.isLine === undefined) return false; // SvgGroupShape/multi-part -- not eligible
        if (rec.shapeInstance.rings.length !== 1) return false;
        if (!rec.shapeInstance.isLine && rec.shapeInstance.rings[0].holes.length > 0) return false;
        return true;
    };

    const convertPathPolygon = () => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => convertPathPolygonEligible(shapes[id]));
        if (ids.length === 0 || !drawInstance.current) return;
        cleanRedoStack();

        const conversions = ids.map(id => {
            const oldRecord = shapes[id];
            const toLine = !oldRecord.shapeInstance.isLine;
            const instance = createSvgShape(getActiveContainer(), cloneRings(oldRecord.shapeInstance.rings), toLine);
            (instance.node as SVGElement).classList.add(toLine ? 'line-shape' : 'dumb-shape');
            const newRecord: ShapeRecord = { id, shapeClass: toLine ? 'line-shape' : 'dumb-shape', shapeInstance: instance, label: oldRecord.label, layerId: oldRecord.layerId, styleOverride: oldRecord.styleOverride };
            oldRecord.shapeInstance.hide();
            addHoverListeners(instance, id);
            return { oldRecord, newRecord };
        });

        pushUndoableAction({
            label: 'CONVERT_PATH_POLYGON',
            undo: () => {
                for (const { oldRecord, newRecord } of conversions) {
                    newRecord.shapeInstance.hide();
                    elementToShapeIdRef.current.set(oldRecord.shapeInstance.node, oldRecord.id);
                    oldRecord.shapeInstance.show();
                }
                setShapes(prev => {
                    const next = { ...prev };
                    for (const { oldRecord } of conversions) next[oldRecord.id] = oldRecord;
                    return next;
                });
            },
            redo: () => {
                for (const { oldRecord, newRecord } of conversions) {
                    oldRecord.shapeInstance.hide();
                    elementToShapeIdRef.current.set(newRecord.shapeInstance.node, newRecord.id);
                    newRecord.shapeInstance.show();
                }
                setShapes(prev => {
                    const next = { ...prev };
                    for (const { newRecord } of conversions) next[newRecord.id] = newRecord;
                    return next;
                });
            },
        });
        setShapes(prev => {
            const next = { ...prev };
            for (const { newRecord } of conversions) next[newRecord.id] = newRecord;
            return next;
        });
        setSelectedShapeIds(conversions.map(c => [c.newRecord.id, [], []]));
    };

    /** ROADMAP "Convert any polygon into an n-gon smart shape (infer the specs)" -- a hand-drawn
     *  or otherwise-dumb polygon with no holes, exactly one ring. Extracts side lengths + interior
     *  angles (create_ngon's own `angles`/`side_lengths` params reproduce ANY simple polygon
     *  exactly, not just regular ones), then a rigid rotation+anchor to place it back at the
     *  original position. Only handles the no-holes case (per the ROADMAP item's own scope --
     *  holes aren't "perfect rings" in general, so mapping them onto create_ngon's `rings` radial-
     *  fraction model isn't a clean 1:1 translation, left for a follow-up). */
    const convertToSmartNgonEligible = (rec: ShapeRecord | undefined): boolean => {
        if (!rec) return false;
        if (rec.shapeClass !== 'dumb-shape' && rec.shapeClass !== 'simple-shape' && rec.shapeClass !== 'line-shape') return false;
        if (rec.shapeInstance.rings.length !== 1) return false;
        const ring = rec.shapeInstance.rings[0];
        if (ring.holes.length > 0) return false;
        if (rec.shapeInstance.isLine) return false; // an open path has no interior angles to solve for
        return ring.exterior.length >= 3;
    };

    const convertToSmartNgon = async () => {
        if (selectedShapeIds.length !== 1) return;
        const id = selectedShapeIds[0][0];
        const rec = shapes[id];
        if (!convertToSmartNgonEligible(rec)) return;

        let pts = rec.shapeInstance.rings[0].exterior.map(([x, y]) => [x, y] as Point);
        // Drop a duplicated closing point (exterior[0] === exterior[last]) if present -- create_ngon
        // wants exactly n distinct vertices.
        if (pts.length > 1) {
            const [fx, fy] = pts[0], [lx, ly] = pts[pts.length - 1];
            if (fx === lx && fy === ly) pts = pts.slice(0, -1);
        }
        const n = pts.length;
        if (n < 3) return;

        // Normalize winding to match create_ngon's own convention (its `world_dirs` turn formula
        // always builds vertices in the direction that gives a POSITIVE raw shoelace sum, verified
        // against a known square case: (0,0)(1,0)(1,1)(0,1) turning by 180-90=90 at each vertex).
        let shoelace = 0;
        for (let i = 0; i < n; i++) {
            const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % n];
            shoelace += x0 * y1 - x1 * y0;
        }
        if (shoelace < 0) pts = pts.slice().reverse();

        const sideLengths: number[] = [];
        const angles: number[] = [];
        for (let i = 0; i < n; i++) {
            const cur = pts[i], next = pts[(i + 1) % n], prev = pts[(i - 1 + n) % n];
            sideLengths.push(Math.hypot(next[0] - cur[0], next[1] - cur[1]));
            const einX = cur[0] - prev[0], einY = cur[1] - prev[1];
            const eoutX = next[0] - cur[0], eoutY = next[1] - cur[1];
            const cross = einX * eoutY - einY * eoutX;
            const dot = einX * eoutX + einY * eoutY;
            const turnDeg = Math.atan2(cross, dot) * 180 / Math.PI;
            angles.push(180 - turnDeg);
        }

        // ROADMAP: a regular (all-equal-interior-angles) polygon with >=16 sides reads as a near-
        // circle to the eye -- interpret it as a Circle Segments smart shape instead of an
        // N-Sided Polygon with 16+ explicit side_lengths/angles entries.
        const angleSpread = Math.max(...angles) - Math.min(...angles);
        if (n >= 16 && angleSpread < 0.5) {
            let cx = 0, cy = 0;
            for (const [x, y] of pts) { cx += x; cy += y; }
            cx /= n; cy /= n;
            const radius = pts.reduce((s, [x, y]) => s + Math.hypot(x - cx, y - cy), 0) / n;
            // circle_segments.py builds vertex 0 at local (0, radius) (angles=linspace(0,2pi,...),
            // sin(0)=0, cos(0)=1) BEFORE cut_axis's shapely `rotate` (standard CCW-positive
            // convention) is applied around (concentric_offset*radius) -- concentric_offset is
            // explicitly zeroed below so that pivot is the true center, matching anchor_x/anchor_y.
            // Solve cut_axis so that rotated (0,radius) lands on this polygon's real vertex-0
            // direction from center: rotate(0,r,θ) = (-r sinθ, r cosθ) = (dx,dy) => θ = atan2(-dx,dy).
            const dx = pts[0][0] - cx, dy = pts[0][1] - cy;
            const sliceAngleDeg = Math.atan2(-dx, dy) * 180 / Math.PI;
            const circleArgs = {
                radius, n_segments: n + 1, cut_axis: sliceAngleDeg,
                anchor_x: cx, anchor_y: cy, concentric_offset_x: 0, concentric_offset_y: 0,
                rings: [], cuts: [], clip: true,
            };
            try {
                const response = await fetch('/api/load-interface/smart-shapes/generate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ shape_name: 'Circle Segments', args: circleArgs }),
                });
                if (!response.ok) { setApiError(`Convert to Smart Ngon failed: ${await extractApiErrorMessage(response)}`); return; }
                const data = await response.json();
                if (data.error || !data.polygons) { setApiError(`Convert to Smart Ngon failed: ${data.error ?? 'no polygons returned'}`); return; }
                updateSmartShape(data.polygons as number[][][][], false, 'Circle Segments', circleArgs);
            } catch (err) {
                setApiError(`Convert to Smart Ngon failed: ${err}`);
            }
            return;
        }

        // Reproduce create_ngon's own canonical (anchor=0, rotation=0, scale=1) vertex build --
        // same cumulative-direction formula as ngon.py's `world_dirs`/`pts_raw`/`curr_center` --
        // purely to solve for the rotation+anchor that place it back at the real position, no
        // network round-trip needed for this part.
        const worldDirs = [0];
        for (let i = 0; i < n - 1; i++) worldDirs.push(worldDirs[worldDirs.length - 1] + (180 - angles[(i + 1) % n]));
        const raw: Point[] = [[0, 0]];
        for (let i = 0; i < n - 1; i++) {
            const rad = worldDirs[i] * Math.PI / 180;
            const [px, py] = raw[raw.length - 1];
            raw.push([px + Math.cos(rad) * sideLengths[i], py + Math.sin(rad) * sideLengths[i]]);
        }
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const [x, y] of raw) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
        const bcx = (minX + maxX) / 2, bcy = (minY + maxY) / 2;
        const canonical = raw.map(([x, y]) => [x - bcx, y - bcy] as Point);

        // Solve rotation from edge-0 direction, then anchor from vertex-0 position -- exact for a
        // rigid transform, not an approximation, since side_lengths/angles already guarantee an
        // identical shape (apply_geom_transforms rotates around this same shape's own bbox center,
        // which by construction equals the anchor point, so anchor + rotate-by-θ commute cleanly:
        // final = anchor_point + rotate(canonical, θ)).
        const angC = Math.atan2(canonical[1][1] - canonical[0][1], canonical[1][0] - canonical[0][0]);
        const angT = Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]);
        const rotationDeg = (((angT - angC) * 180 / Math.PI) % 360 + 360) % 360;
        const rad = rotationDeg * Math.PI / 180;
        const cos = Math.cos(rad), sin = Math.sin(rad);
        const c0 = canonical[0];
        const c0rotX = c0[0] * cos - c0[1] * sin, c0rotY = c0[0] * sin + c0[1] * cos;
        const anchorX = pts[0][0] - c0rotX, anchorY = pts[0][1] - c0rotY;

        const finalArgs = {
            n, side_lengths: sideLengths, angles, scale: 1, rotation: rotationDeg,
            anchor_x: anchorX, anchor_y: anchorY, rings: [], equiangular: false, equilateral: false,
            parallel: false,
        };
        try {
            const response = await fetch('/api/load-interface/smart-shapes/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ shape_name: 'N-Sided Polygon', args: finalArgs }),
            });
            if (!response.ok) { setApiError(`Convert to Smart Ngon failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            if (data.error || !data.polygons) { setApiError(`Convert to Smart Ngon failed: ${data.error ?? 'no polygons returned'}`); return; }
            updateSmartShape(data.polygons as number[][][][], false, 'N-Sided Polygon', finalArgs);
        } catch (err) {
            setApiError(`Convert to Smart Ngon failed: ${err}`);
        }
    };

    const ungroupShape = useUngroupShape({
        shapes, drawInstance, getActiveContainer, elementToShapeIdRef, setShapes,
        addHoverListeners,
    });

    const { substract_shapes, union_shapes } = useShapeBooleanOps({
        shapes, selectedShapeIds, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners,
    });

    const handleCombination = (op: CombinationOp, leftIds: string[], rightIds: string[]) => {
        const allIds = [...leftIds, ...rightIds];
        if      (op === 'group')              merge_shapes(allIds);
        else if (op === 'union')              union_shapes(allIds);
        else if (op === 'difference-left')    substract_shapes(leftIds[0],  rightIds);
        else if (op === 'difference-right')   substract_shapes(rightIds[0], leftIds);
        // intersection, difference-symmetric: to be implemented with backend
    };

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

    /** Where the on-canvas rotate handle currently pivots around — drawn as a dashed line +
     *  draggable marker in BoundingBoxOverlay. null when rotCenterMode is 'shape' (the default)
     *  with more than one shape selected, since each shape then spins around its own separate
     *  centroid and there's no single point to show. */
    const resolvedRotatePivot = useMemo<[number, number] | null>(() => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        if (ids.length === 0) return null;
        if (rotCenterMode === 'custom') return customRotCenter;
        if (rotCenterMode === 'origin') return [0, 0];
        const allPts = ids.flatMap(id => allExteriorPoints(shapes[id].shapeInstance.rings));
        if (allPts.length === 0) return null;
        if (rotCenterMode === 'bottom-left' || rotCenterMode === 'bottom-right' || rotCenterMode === 'top-left' || rotCenterMode === 'top-right') {
            return getOriginForPoints(allPts, rotCenterMode);
        }
        if (rotCenterMode === 'group' || ids.length === 1) {
            return [
                allPts.reduce((s, [x]) => s + x, 0) / allPts.length,
                allPts.reduce((s, [, y]) => s + y, 0) / allPts.length,
            ];
        }
        return null; // 'shape' mode, multiple shapes: no single shared pivot
    }, [selectedShapeIds, shapes, rotCenterMode, customRotCenter]);
    useEffect(() => { resolvedRotatePivotRef.current = resolvedRotatePivot; }, [resolvedRotatePivot]);

    /** Skew's pivot — always a single shared point for the whole selection (no per-shape mode
     *  like rotate has). Defaults to the selection's own combined centroid until dragged. */
    const resolvedSkewPivot = useMemo<[number, number] | null>(() => {
        if (skewPivot) return skewPivot;
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        if (ids.length === 0) return null;
        const allPts = ids.flatMap(id => allExteriorPoints(shapes[id].shapeInstance.rings));
        if (allPts.length === 0) return null;
        return [
            allPts.reduce((s, [x]) => s + x, 0) / allPts.length,
            allPts.reduce((s, [, y]) => s + y, 0) / allPts.length,
        ];
    }, [skewPivot, selectedShapeIds, shapes]);
    useEffect(() => { resolvedSkewPivotRef.current = resolvedSkewPivot; }, [resolvedSkewPivot]);

    /** All shapes across every shapes-layer, not just the currently-active one. CreatePatternPanel
     *  (lattice/face-element pickers) and ChainModulesPanel reference shapes by id regardless of
     *  which layer happens to be active for drawing — scoping shapeEntries/shapesDataForPattern to
     *  just `shapes` (the active layer only) meant switching to ANY other layer (a fresh empty
     *  shapes layer, an image layer, ...) made those panels silently look like the project had zero
     *  shapes. Confirmed via Playwright: adding a new empty shapes layer collapsed the Lattice
     *  dropdown to just "Background Lattice" and permanently disabled the Create Pattern button,
     *  with zero indication why — this is almost certainly what "still can't create a pattern,
     *  button stays disabled" was hitting. */
    const allShapesAcrossLayers = useMemo(
        () => Object.values(shapesPerLayer).flatMap(d => Object.values(d)),
        [shapesPerLayer]
    );

    /** How many shapes each shapes layer holds -- shown in UnifiedLayersPanel next to inactive
     *  shapes layers (roadmap ask: "when not active the shapes layer shall inform how many
     *  shapes it has"). `shapesPerLayer` only has entries for layers with >=1 shape ever added,
     *  so this is just its own per-layer object sizes, not derived from `uniLayers`. */
    const shapeCountByLayerId = useMemo(
        () => Object.fromEntries(Object.entries(shapesPerLayer).map(([id, dict]) => [id, Object.keys(dict).length])),
        [shapesPerLayer]
    );

    /** {id, label} pairs for CreatePatternPanel dropdowns */
    const shapeEntries = useMemo(
        () => allShapesAcrossLayers.map(s => ({ id: s.id, label: s.label ?? s.id })),
        [allShapesAcrossLayers]
    );

    /** Shapes layers for CreatePatternPanel output_layers dropdown */
    const shapesLayerOptions = useMemo<ShapeLayerOption[]>(
        () => uniLayers
            .filter(l => l.kind === 'shapes')
            .map(l => ({ id: l.id, name: l.name, color: (l as import('./components/P_Shapes/LayerList/useUnifiedLayers').ShapesLayerMeta).color })),
        [uniLayers]
    );

    /** Image layers (with pixel data) for CreatePatternPanel fit_colors selector */
    const imageLayerOptions = useMemo<ImageLayerOption[]>(
        () => uniLayers
            .filter((l): l is ImageLayerEntry => l.kind === 'image' && l.pixels != null)
            .map(l => ({
                id: l.id,
                name: l.name,
                svgX: l.svgX,
                svgY: l.svgY,
                svgW: l.svgW,
                svgH: l.svgH,
                imgW: l.pixels!.width,
                imgH: l.pixels!.height,
                dataUrl: l.dataUrl,
            })),
        [uniLayers]
    );

    /** Reduced shape data keyed by ID: origin params for smart/module, geom rings for simple */
    const shapesDataForPattern = useMemo(
        () => allShapesAcrossLayers.reduce((acc, s) => {
            if (s.origin?.type === 'smart' || s.origin?.type === 'module') {
                acc[s.id] = { id: s.id, label: s.label ?? s.id, shapeClass: s.shapeClass, origin: s.origin };
            } else {
                const geom = s.shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) as unknown as number[][][];
                acc[s.id] = { id: s.id, label: s.label ?? s.id, shapeClass: s.shapeClass, geom };
            }
            return acc;
        }, {} as Record<string, import('./components/P_Shapes/LatticePattern/CreatePatternPanel').PatternShapeEntry>),
        [allShapesAcrossLayers]
    );

    const loadedShapeEntries = useMemo(
        () => allShapesAcrossLayers.map(s => ({ id: s.id, label: s.label ?? s.id, shapeClass: s.shapeClass })),
        [allShapesAcrossLayers]
    );

    // shapes is already scoped to the active layer — no filter needed
    const activeLayerShapes = shapes;

    const handleCombinationHoverShape = useCallback((id: ShapeId | null) => {
        Object.values(shapesRef.current).forEach(shape => {
            const hovered = shape.id === id;
            shape.shapeInstance.node.classList.toggle('hovered', hovered);
        });
        setHoveredShapeId(id ?? -1);
    }, [setHoveredShapeId]);

    const handleLatticeUpdate = useCallback((latticeData: { name: string; args: Record<string, unknown>; row_index: number; col_index: number }) => {
        setLatticeElementParams(prev => ({ ...prev, ...latticeData }));
    }, []);

    const handleInsertCenterElementCb = useCallback((polygons: number[][][][], latticeName: string, cellPositions?: [number, number, number][], args?: Record<string, unknown>) => {
        const targetLayerId = candidateInsertTargetLayerIdRef.current;
        candidateInsertTargetLayerIdRef.current = undefined;
        handleInsertLatticeAsDumbShapes(polygons, latticeName, true, cellPositions, targetLayerId, args);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleInsertLatticeCb = useCallback((polygons: number[][][][], latticeName: string, cellPositions?: [number, number, number][], args?: Record<string, unknown>) => {
        const targetLayerId = candidateInsertTargetLayerIdRef.current;
        candidateInsertTargetLayerIdRef.current = undefined;
        handleInsertLatticeAsDumbShapes(polygons, latticeName, false, cellPositions, targetLayerId, args);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    function undoLast(_e: KeyboardEvent | React.MouseEvent) {
        if (undoStack.length === 0) return;
        const action = undoStack[undoStack.length - 1];
        action.undo();
        setUndoStack(prev => prev.slice(0, -1));
        setRedoStack(prev => [action, ...prev]);
    }

    const redoLast = (_e: KeyboardEvent | React.MouseEvent) => {
        if (redoStack.length === 0) return;
        const action = redoStack[0];
        action.redo();
        setRedoStack(prev => prev.slice(1));
        setUndoStack(prev => [...prev, action]);
    };

    // Render ghost polygons/path imperatively inside the main SVG (always on top by DOM order)
    useGhostPreviewOverlay({ drawInstance, ghostGroupRef, ghostPolygons, ghostTextPathD, viewBoxCenter, zoom });

    const renameShape = (id: string, newLabel: string) => {
        setShapes(prev => ({ ...prev, [id]: { ...prev[id], label: newLabel, updatedAt: new Date().toISOString() } }));
    };

    const { insertSmartShape, updateSmartShape } = useSmartShapeInsertion({
        shapes, selectedShapeIds, drawInstance, getActiveContainer, shapeLayerGroupsRef,
        shapesRef, uniActiveIdRef, elementToShapeIdRef, setShapes, setGhostPolygons,
        addHoverListeners, createShapes,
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

    /** Apply a point transform to all currently selected shapes (undo-aware, label-preserving). */
    const applyTransformToSelected = useCallback((getNewPts: (pts: Point[]) => Point[]) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        const oldShapeArr: ShapeRecord[] = [];
        const shapeUpdateArr: ShapeObjItem[] = [];
        setShapes(prev => {
            const updated = { ...prev };
            for (const id of ids) {
                if (id in prev) {
                    oldShapeArr.push({ ...prev[id] });
                    const newRings: ShapeRings = prev[id].shapeInstance.rings.map(({ exterior, holes }) => ({
                        exterior: getNewPts(exterior),
                        holes: holes.map(h => getNewPts(h)),
                    }));
                    prev[id].shapeInstance.plot(newRings);
                    shapeUpdateArr.push({ id, shapeInstance: prev[id].shapeInstance, shapeClass: prev[id].shapeClass, label: prev[id].label });
                    updated[id] = { ...prev[id] };
                }
            }
            sendSvgToBackend(shapeUpdateArr.map(({ id }) => updated[id]));
            return updated;
        });
        pushUndoableAction({
            label: 'UPDATE_SHAPES',
            undo: () => updateShapes(oldShapeArr, 'undo'),
            redo: () => updateShapes(shapeUpdateArr, 'redo'),
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [selectedShapeIds, shapes]);

    /** Apply a rings map (from API result) to shapes — label-preserving. */
    const applyRingsMapToShapes = useCallback((ringsMap: Record<ShapeId, number[][][][]>) => {
        const oldShapeArr: ShapeRecord[] = [];
        const shapeUpdateArr: ShapeObjItem[] = [];
        setShapes(prev => {
            const updated = { ...prev };
            for (const [id, backendPolys] of Object.entries(ringsMap)) {
                if (id in prev) {
                    oldShapeArr.push({ ...prev[id] });
                    const newRings = backendPolygonsToRings(backendPolys);
                    prev[id].shapeInstance.plot(newRings);
                    shapeUpdateArr.push({ id, shapeInstance: prev[id].shapeInstance, shapeClass: prev[id].shapeClass, label: prev[id].label });
                    updated[id] = { ...prev[id] };
                }
            }
            sendSvgToBackend(shapeUpdateArr.map(({ id }) => updated[id]));
            return updated;
        });
        pushUndoableAction({
            label: 'UPDATE_SHAPES',
            undo: () => updateShapes(oldShapeArr, 'undo'),
            redo: () => updateShapes(shapeUpdateArr, 'redo'),
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [shapes]);

    const handleCopySelected = useCallback(() => {
        const items = selectedShapeIds
            .filter(([id]) => id in shapes)
            .map(([id]) => ({
                rings: cloneRings(shapes[id].shapeInstance.rings),
                shapeClass: shapes[id].shapeClass,
                label: shapes[id].label,
            }));
        if (items.length > 0) setClipboard(items);
    }, [selectedShapeIds, shapes, setClipboard]);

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

    // Style-section apply (ROADMAP 2.20). Pure client-side (no backend round-trip): patches
    // `styleOverride` on every selected shape and applies it as inline CSS immediately. A key
    // explicitly set to `undefined` in `patch` clears that field's override (back to the
    // `--layer-color-*`/`--default-*` cascade default); a key omitted from `patch` entirely
    // leaves that shape's existing override for that field untouched.
    const applyStyleToIds = useCallback((ids: ShapeId[], patch: Partial<ShapeStyleOverride>) => {
        const validIds = ids.filter(id => id in shapes);
        if (validIds.length === 0) return;
        const oldShapeArr: ShapeRecord[] = [];
        const shapeUpdateArr: ShapeObjItem[] = [];
        setShapes(prev => {
            const next = { ...prev };
            for (const id of validIds) {
                oldShapeArr.push(prev[id]);
                const mergedOverride: ShapeStyleOverride = { ...prev[id].styleOverride };
                for (const [k, v] of Object.entries(patch)) {
                    const key = k as keyof ShapeStyleOverride;
                    if (v === undefined) delete mergedOverride[key];
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- assigning a
                    // known-matching value back onto its own key, generic over ShapeStyleOverride's
                    // several distinct field types
                    else (mergedOverride as any)[key] = v;
                }
                const hasAnyOverride = Object.keys(mergedOverride).length > 0;
                const newRecord: ShapeRecord = { ...prev[id], styleOverride: hasAnyOverride ? mergedOverride : undefined, updatedAt: new Date().toISOString() };
                next[id] = newRecord;
                applyShapeStyleOverride(newRecord.shapeInstance.node as SVGElement, newRecord.styleOverride);
                shapeUpdateArr.push({
                    id, shapeInstance: newRecord.shapeInstance, shapeClass: newRecord.shapeClass,
                    label: newRecord.label, styleOverride: newRecord.styleOverride,
                });
            }
            return next;
        });
        pushUndoableAction({
            label: 'APPLY_STYLE',
            undo: () => updateShapes(oldShapeArr.map(r => ({ id: r.id, shapeInstance: r.shapeInstance, shapeClass: r.shapeClass, label: r.label, styleOverride: r.styleOverride })), 'undo'),
            redo: () => updateShapes(shapeUpdateArr, 'redo'),
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [shapes]);
    applyStyleToIdsRef.current = applyStyleToIds;

    // Style-section apply (ROADMAP 2.20). Pure client-side (no backend round-trip): patches
    // `styleOverride` on every selected shape and applies it as inline CSS immediately. A key
    // explicitly set to `undefined` in `patch` clears that field's override (back to the
    // `--layer-color-*`/`--default-*` cascade default); a key omitted from `patch` entirely
    // leaves that shape's existing override for that field untouched. Thin wrapper over
    // applyStyleToIds (shared with the Color Fill tool below, which targets an explicit clicked
    // shape instead of the current selection).
    const handleApplyStyle = useCallback((patch: Partial<ShapeStyleOverride>) => {
        applyStyleToIds(selectedShapeIds.map(([id]) => id), patch);
    }, [selectedShapeIds, applyStyleToIds]);

    // ROADMAP "Background Element" -- toggles `isBackground` on every currently-selected shape.
    // Same undo/redo shape as applyStyleToIds just above, minus the merge-vs-clear complexity
    // (isBackground is a plain boolean, not a partial-patch object).
    const handleToggleBackground = useCallback((checked: boolean) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        if (ids.length === 0) return;
        const oldShapeArr: ShapeRecord[] = [];
        setShapes(prev => {
            const next = { ...prev };
            for (const id of ids) {
                oldShapeArr.push(prev[id]);
                next[id] = { ...prev[id], isBackground: checked };
            }
            return next;
        });
        pushUndoableAction({
            label: 'TOGGLE_BACKGROUND',
            undo: () => setShapes(prev => {
                const next = { ...prev };
                for (const r of oldShapeArr) if (r.id in next) next[r.id] = { ...next[r.id], isBackground: r.isBackground };
                return next;
            }),
            redo: () => setShapes(prev => {
                const next = { ...prev };
                for (const id of ids) if (id in next) next[id] = { ...next[id], isBackground: checked };
                return next;
            }),
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [selectedShapeIds, shapes]);

    // ------------------------------------------------------------------------------------------
    // Whole-project save/load (ROADMAP_DATABASE.md's File-menu ask: "everything on canvas" --
    // layers, dumb shapes, smart shapes, lattices, image layers). Registered into
    // useEditorStore's fileMenuHandlers slot below so the top-nav File menu (App.tsx, which has
    // no access to this component's local state) can trigger these without prop-drilling through
    // the 3 simultaneously-mounted pages.
    //
    // Scope cut, honestly flagged rather than silently guessed at: shape_modules (operation-chain
    // shapes) and text/line-origin shapes are saved/reloaded as baked-geometry dumb shapes only --
    // their own recipe (origin.type 'module'/'text'/'line') is NOT round-tripped, only their
    // current rings. Reconstructing a ShapeModuleData tree or a font/text recipe through this same
    // path is real additional work (the backend's shape_modules table exists per §1.3, but mapping
    // ShapeModuleData's recursive shape/args/kwargs into shape_ref_json/skeleton_ref_json/
    // dependencies edges correctly needs its own pass, not something to get wrong here). Smart
    // shapes and Lattice-tab insertions DO round-trip their full recipe (regenerated via the same
    // /api/load-interface/*/generate calls Re-roll and the Lattice tab already use), since those
    // origin types are simple func+args with no nested structure.
    // ------------------------------------------------------------------------------------------

    const buildProjectSnapshot = useCallback((projectId: string, name: string, props?: Record<string, unknown>) => {
        // Read via refs/getState(), NOT the closed-over uniLayers/shapesPerLayer params -- this
        // function is wrapped in useCallback, so its closure freezes at creation time; a caller
        // that waits before invoking it (e.g. onNew, deliberately deferring past a canvas reset)
        // still needs to see whatever the CURRENT state is at call time, not what it was when
        // this particular closure instance was created. See uniLayersRef's own comment for the
        // live-reproduced bug this fixes.
        const currentLayers = uniLayersRef.current;
        const currentShapesPerLayer = useEditorStore.getState().shapesPerLayer;
        // Flat id -> record map across ALL layers, for resolving a module chain's leaf
        // references (which can point at a shape on a DIFFERENT layer than the module itself).
        const allShapesById: Record<string, ShapeRecord> = {};
        for (const dict of Object.values(currentShapesPerLayer)) Object.assign(allShapesById, dict);

        // A leaf reference resolves to a real regeneratable recipe only for a smart-shape leaf
        // (matching /api/chain/execute's own _resolve_leaf, which only special-cases
        // origin.type==='smart' -- a module/lattice/dumb/text/line leaf falls back to its current
        // baked geometry, same documented scope cut as everything else here).
        const resolveLeafShape = (id: string): { geom: unknown } | { origin: unknown } | null => {
            const rec = allShapesById[id];
            if (!rec) return null;
            if (rec.origin?.type === 'smart') {
                return { origin: { type: 'smart', shapeName: rec.origin.shapeName, args: prepareArgsForApi(rec.origin.args) } };
            }
            return { geom: rec.shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) };
        };

        const layersPayload = currentLayers.map((layer, position) => {
            if (layer.kind === 'image') {
                const { svgX, svgY, svgW, svgH, rotation, dataUrl } = layer;
                return {
                    layer_id: layer.id, kind: 'image' as const, name: layer.name, position,
                    visible: layer.visible, opacity: layer.opacity,
                    props: { svgX, svgY, svgW, svgH, rotation, dataUrl },
                };
            }
            const layerShapes = currentShapesPerLayer[layer.id] ?? {};
            const dumbShapesOut: Array<{ shape_id: string; rings: unknown; label?: string; style_override?: unknown }> = [];
            const smartShapesOut: Array<{ shape_id: string; func: string; args: unknown; label?: string }> = [];
            const latticesOut: Array<{ lattice_id: string; func: string; args: unknown; label?: string; center_only?: boolean }> = [];
            const shapeModulesOut: Array<{ module_id: string; label?: string; chain_node: unknown; leaf_shapes: Record<string, unknown> }> = [];
            for (const [id, rec] of Object.entries(layerShapes)) {
                if (rec.origin?.type === 'smart') {
                    smartShapesOut.push({ shape_id: id, func: rec.origin.shapeName, args: prepareArgsForApi(rec.origin.args), label: rec.label });
                } else if (rec.origin?.type === 'lattice') {
                    latticesOut.push({ lattice_id: id, func: rec.origin.latticeElementType, args: prepareArgsForApi(rec.origin.args), label: rec.label, center_only: rec.origin.centerOnly });
                } else if (rec.origin?.type === 'module') {
                    // Full recipe (ROADMAP_DATABASE.md ask: module chains can depend on other
                    // smart/dumb/module shapes, referenced from multiple input fields). chainNode
                    // is already fully self-contained recursively (see collectChainNodeLeafIds'
                    // own comment) -- only its externally-referenced leaf ids need resolving here.
                    const leafIds = collectChainNodeLeafIds(rec.origin.chainNode);
                    const leafShapes: Record<string, unknown> = {};
                    for (const leafId of leafIds) {
                        const resolved = resolveLeafShape(leafId);
                        if (resolved) leafShapes[leafId] = resolved;
                    }
                    shapeModulesOut.push({ module_id: id, label: rec.label, chain_node: rec.origin.chainNode, leaf_shapes: leafShapes });
                } else {
                    // Dumb shape, or a text/line origin -- baked-geometry fallback per the scope
                    // cut noted above (module origins are handled above, not here, as of this fix).
                    dumbShapesOut.push({ shape_id: id, rings: rec.shapeInstance.rings, label: rec.label, style_override: rec.styleOverride });
                }
            }
            return {
                layer_id: layer.id, kind: 'shapes' as const, name: layer.name, position,
                visible: layer.visible, opacity: layer.opacity,
                props: { color: layer.color },
                dumb_shapes: dumbShapesOut, smart_shapes: smartShapesOut, lattices: latticesOut,
                shape_modules: shapeModulesOut,
            };
        });
        return {
            project_id: projectId, name, props: props ?? {}, layers: layersPayload,
            channels: useEditorStore.getState().channels,
        };
    }, []);

    const saveProjectToBackend = useCallback(async (name: string, projectIdOverride?: string, props?: Record<string, unknown>) => {
        const projectId = projectIdOverride ?? useEditorStore.getState().currentProjectId ?? crypto.randomUUID();
        const snapshot = buildProjectSnapshot(projectId, name, props);
        try {
            const res = await fetch('/api/projects/save', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot),
            });
            const data = await res.json();
            if (!res.ok || data.error) { setApiError(`Save failed: ${data.error ?? res.status}`); return; }
            useEditorStore.getState().setCurrentProject(projectId, name);
        } catch (e) {
            setApiError(`Save failed: ${String(e)}`);
        }
    }, [buildProjectSnapshot, setApiError]);

    // Drag-to-resize the ShapesList/Layers split inside the LOWER AREA (see layersSplitPct's own
    // comment). A plain click (no real mouse movement between down/up) toggles between the
    // default 50/50 split and an "expanded" 85% for the Layers panel, satisfying "expand by
    // clicking on it or dragging it" with a single handle rather than two separate controls.
    const handleLayersSplitDragStart = (e: React.MouseEvent) => {
        e.preventDefault();
        const containerHeight = lowerAreaRef.current?.getBoundingClientRect().height ?? 1;
        layersSplitDragRef.current = { startY: e.clientY, startPct: layersSplitPct, moved: false, containerHeight };
        const onMove = (ev: MouseEvent) => {
            const drag = layersSplitDragRef.current;
            if (!drag) return;
            const deltaY = ev.clientY - drag.startY;
            if (Math.abs(deltaY) > 3) drag.moved = true;
            // Dragging DOWN grows ShapesList (shrinks Layers), i.e. moving the handle down means
            // less % for Layers -- the handle sits ABOVE the Layers panel (see JSX below).
            const deltaPct = (deltaY / drag.containerHeight) * 100;
            const next = Math.min(85, Math.max(15, drag.startPct - deltaPct));
            setLayersSplitPct(next);
        };
        const onUp = () => {
            const drag = layersSplitDragRef.current;
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            if (drag && !drag.moved) {
                // Plain click, no drag -- toggle expand/collapse.
                setLayersSplitPct(p => (p >= 70 ? 50 : 85));
            }
            layersSplitDragRef.current = null;
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    // Hard reset for New Project / before loading an Open'd project -- NOT undoable (unlike
    // clearAll, which only clears the active layer's shapes and stays on the undo stack). Resets
    // straight through useUnifiedLayers' own setLayers/setActiveId (bypassing its ADD/REMOVE
    // undo-action bookkeeping entirely) since "start fresh" shouldn't be Ctrl+Z-able back into
    // the previous project's state.
    const resetCanvasForNewOrOpenProject = useCallback(() => {
        Object.values(shapesPerLayer).forEach(dict => Object.values(dict).forEach(rec => rec.shapeInstance.hide()));
        setShapesPerLayer(() => ({}));
        useEditorStore.getState().setUndoStack([]);
        useEditorStore.getState().setRedoStack([]);
        useEditorStore.getState().setChannels({});
        setSelectedShapeIds([]);
        const freshShapesLayer = { kind: 'shapes' as const, id: `layer_${Date.now()}`, name: 'Shapes Layer 1', visible: true, collapsed: false, color: null, opacity: 1 };
        setUniLayers([freshShapesLayer]);
        uniSetActive(freshShapesLayer.id);
        return freshShapesLayer.id;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, []);

    const openProjectFromBackend = useCallback(async (projectId: string) => {
        try {
            const res = await fetch(`/api/projects/${projectId}`);
            const data = await res.json();
            if (!res.ok || data.error) { setApiError(`Open failed: ${data.error ?? res.status}`); return; }

            const resetDefaultLayerId = resetCanvasForNewOrOpenProject();
            // Wait a tick so the fresh single default layer from the reset above is actually
            // committed before we start adding the loaded project's own layers on top of it --
            // otherwise addShapesLayer/addImageLayer below could race the reset's setUniLayers.
            await new Promise(r => setTimeout(r, 0));
            // Restore channels BEFORE any smart-shape reload below -- a channel-bound shape's
            // reload request needs the registry already populated (also sent explicitly in that
            // request's own body, since this store write and the fetch below could otherwise race).
            useEditorStore.getState().setChannels(data.channels ?? {});

            let firstRealLayerId: string | null = null;
            for (const layer of data.layers ?? []) {
                if (layer.kind === 'image') {
                    const newLayerId = uniAddImageLayer();
                    if (firstRealLayerId === null) firstRealLayerId = newLayerId;
                    const p = layer.props ?? {};
                    uniUpdateLayerProps(newLayerId, {
                        name: layer.name, visible: layer.visible, opacity: layer.opacity,
                        svgX: p.svgX, svgY: p.svgY, svgW: p.svgW, svgH: p.svgH, rotation: p.rotation,
                        dataUrl: p.dataUrl ?? null,
                    });
                    if (p.dataUrl) {
                        const img = new Image();
                        img.onload = () => {
                            const c = document.createElement('canvas');
                            c.width = img.naturalWidth; c.height = img.naturalHeight;
                            c.getContext('2d')!.drawImage(img, 0, 0);
                            const pixels = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
                            uniUpdateLayerProps(newLayerId, { pixels });
                        };
                        img.src = p.dataUrl;
                    }
                    continue;
                }

                const newLayerId = uniAddShapesLayer();
                if (firstRealLayerId === null) firstRealLayerId = newLayerId;
                uniUpdateLayerProps(newLayerId, { name: layer.name, visible: layer.visible, opacity: layer.opacity, color: layer.props?.color ?? null });
                const container = getOrCreateShapeLayerGroup(newLayerId);

                // Every insertion below reuses the ORIGINAL id it was saved under (shape_id/
                // lattice_id/module_id), not a freshly-minted one -- a shape_module's saved
                // chain_node/leaf_shapes reference these leaves BY ID, and generating new ids on
                // every reload would silently dangle any such reference (confirmed live: a
                // reopened module's chain showed an unresolved raw id instead of the leaf's
                // name). Reusing the id also means anything ELSE that referenced these shapes
                // keeps working, and is simply the more correct semantics for "the same shape,
                // reloaded" in general.
                // Wrapped like the smart_shapes/lattices/shape_modules loops below -- one
                // malformed row previously aborted the ENTIRE outer `for (const layer of
                // data.layers)` loop uncaught (confirmed live: it silently skipped every layer
                // and shape after the bad one, including the orphan-default-layer cleanup at the
                // end of this function, leaving a stray placeholder layer behind).
                for (const ds of layer.dumb_shapes ?? []) {
                    try {
                        const inst = createSvgShape(container, ds.rings);
                        (inst.node as SVGElement).classList.add('dumb-shape');
                        createShapes(new MouseEvent('click'), [{
                            shapeInstance: inst, shapeClass: 'dumb-shape', id: ds.shape_id, label: ds.label,
                            styleOverride: ds.style_override ?? undefined,
                        }], 'action', newLayerId);
                    } catch { /* one bad dumb shape shouldn't abort the rest of the project load */ }
                }

                for (const ss of layer.smart_shapes ?? []) {
                    try {
                        const res2 = await fetch('/api/load-interface/smart-shapes/generate', {
                            method: 'POST', headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ shape_name: ss.func, args: ss.args, channels: data.channels ?? {} }),
                        });
                        const gen = await res2.json();
                        if (!res2.ok || gen.error || !gen.polygons?.length) continue;
                        const rings = backendPolygonsToRings(gen.polygons);
                        const inst = createSvgShape(container, rings);
                        (inst.node as SVGElement).classList.add('smart-shape');
                        createShapes(new MouseEvent('click'), [{
                            shapeInstance: inst, shapeClass: 'smart-shape', id: ss.shape_id, label: ss.label,
                            origin: { type: 'smart', shapeName: ss.func, args: ss.args },
                        }], 'action', newLayerId);
                    } catch { /* one bad smart shape shouldn't abort the rest of the project load */ }
                }

                for (const lat of layer.lattices ?? []) {
                    try {
                        const res3 = await fetch('/api/load-interface/lattice-elements/generate', {
                            method: 'POST', headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ name: lat.func, args: lat.args }),
                        });
                        const gen = await res3.json();
                        if (!res3.ok || gen.error || !gen.polygons?.length) continue;
                        // Reuses the exact same insertion path the Lattice tab's own "Insert
                        // Lattice"/"Insert Center Element" buttons go through (not a hand-rolled
                        // duplicate) -- this is what gets the "Background Lattice" treatment
                        // right: latticeCellPositionsByShapeIdRef/latticeSymmetryByShapeIdRef
                        // populated for cell-picking/bind-to-cell, matching how a fresh Lattice-
                        // tab insertion behaves, not just a generic dumb shape that happens to
                        // look like one.
                        handleInsertLatticeAsDumbShapes(
                            gen.polygons, lat.func, !!lat.center_only, gen.cell_positions,
                            newLayerId, lat.args, lat.lattice_id,
                        );
                    } catch { /* same reasoning as smart shapes above */ }
                }

                for (const sm of layer.shape_modules ?? []) {
                    if (!sm.chain_node) continue; // saved without a recipe (older row, or a scope-cut origin) -- nothing to rebuild
                    try {
                        const res4 = await fetch('/api/chain/execute', {
                            method: 'POST', headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ chain: sm.chain_node, shapes: sm.leaf_shapes ?? {} }),
                        });
                        const gen = await res4.json();
                        if (!res4.ok || gen.error || !gen.polygons?.length) continue;
                        const rings = backendPolygonsToRings(gen.polygons);
                        const inst = createSvgShape(container, rings);
                        (inst.node as SVGElement).classList.add('module-shape');
                        createShapes(new MouseEvent('click'), [{
                            shapeInstance: inst, shapeClass: 'module-shape', id: sm.module_id, label: sm.label,
                            origin: { type: 'module', module: chainNodeToShapeModule(sm.chain_node), chainNode: sm.chain_node },
                        }], 'action', newLayerId);
                    } catch { /* same reasoning as smart shapes/lattices above -- one bad module shouldn't abort the rest of the project load */ }
                }
            }

            // The reset above always leaves one placeholder "Shapes Layer 1" behind so the canvas
            // isn't ever briefly layer-less -- once the project's own real layers have been added
            // on top of it, that placeholder is a genuine orphan (an extra empty layer the user
            // never saved) and must be removed, not just outnumbered. Only if the project actually
            // had at least one layer of its own -- an empty project should keep the placeholder so
            // the canvas still has somewhere to draw.
            if (firstRealLayerId !== null) uniRemoveLayer(resetDefaultLayerId);

            useEditorStore.getState().setCurrentProject(projectId, data.project?.name ?? 'Untitled');
        } catch (e) {
            setApiError(`Open failed: ${String(e)}`);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [resetCanvasForNewOrOpenProject, setApiError]);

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
            const items = selectedShapeIds.filter(([id]) => id in shapes).map(([id]) => ({
                rings: cloneRings(shapes[id].shapeInstance.rings),
                shapeClass: shapes[id].shapeClass,
                label: shapes[id].label,
            }));
            if (items.length > 0) setClipboard(items);
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyX') {
            const items = selectedShapeIds.filter(([id]) => id in shapes).map(([id]) => ({
                rings: cloneRings(shapes[id].shapeInstance.rings),
                shapeClass: shapes[id].shapeClass,
                label: shapes[id].label,
            }));
            if (items.length > 0) {
                setClipboard(items);
                deleteShapes(selectedShapeIds.map(([id]) => id));
                setSelectedShapeIds([]);
            }
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyV') {
            const cb = useEditorStore.getState().clipboard;
            if (!cb?.length || !drawInstance.current) return;
            const vbc = useEditorStore.getState().viewBoxCenter;
            const allPts = cb.flatMap(c => c.rings.flatMap(r => r.exterior));
            const cx = allPts.reduce((s, [x]) => s + x, 0) / allPts.length;
            const cy = allPts.reduce((s, [, y]) => s + y, 0) / allPts.length;
            const [dx, dy] = [vbc.x - cx, vbc.y - cy];
            const shapeObjArr = cb.map(c => {
                const movedRings: ShapeRings = c.rings.map(({ exterior, holes }) => ({
                    exterior: exterior.map(([x, y]) => [x + dx, y + dy] as Point),
                    holes: holes.map(hole => hole.map(([x, y]) => [x + dx, y + dy] as Point)),
                }));
                const inst = createSvgShape(getActiveContainer(),movedRings);
                (inst.node as SVGElement).classList.add(c.shapeClass);
                return { shapeInstance: inst, shapeClass: c.shapeClass, id: '', labelBase: (c.label ?? toDefaultLabel(c.shapeClass)).replace(/ \d+$/, '') };
            });
            createShapes(new MouseEvent('click'), shapeObjArr);
        } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
            if (selectedShapeIds.length > 0 && mouseOverDrawingArea.current) {
                e.preventDefault();
                // Step size: 1% of the current visible area, scaled by modifiers
                const vbSize = 10000 / zoom;
                const baseStep = vbSize / 100;
                const step = (e.metaKey || e.ctrlKey) ? baseStep * 10
                           : e.shiftKey              ? baseStep * 0.1
                           : baseStep;
                const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
                const dy = e.key === 'ArrowUp'   ? -step : e.key === 'ArrowDown'  ? step : 0;
                applyTransformToSelected(pts => pts.map(([x, y]) => [x + dx, y + dy]));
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
                outlineTool={outlineTool} setOutlineTool={setOutlineTool}
                brushTool={brushTool} setBrushTool={setBrushTool}
                globalDragMode={globalDragMode} setGlobalDragMode={setGlobalDragMode}
                vectorPathTool={vectorPathTool}
                drawingMenuOpen={drawingMenuOpen} setDrawingMenuOpen={setDrawingMenuOpen}
                drawingMenuRef={drawingMenuRef}
                brushMenuOpen={brushMenuOpen} setBrushMenuOpen={setBrushMenuOpen}
                brushMenuRef={brushMenuRef}
                dumbShapeType={dumbShapeType} setDumbShapeType={setDumbShapeType}
                nSegmentsDump={nSegmentsDump} setnSegmentsDump={setnSegmentsDump}
                rotationDumb={rotationDumb} setRotationDumb={setRotationDumb}
                dumbShapeMenuOpen={dumbShapeMenuOpen} setDumbShapeMenuOpen={setDumbShapeMenuOpen}
                dumbShapeMenuRef={dumbShapeMenuRef}
                selectionTool={selectionTool} setSelectionTool={setSelectionTool}
                selectionMode={selectionMode} setSelectionMode={setSelectionMode}
                selectionMenuOpen={selectionMenuOpen} setSelectionMenuOpen={setSelectionMenuOpen}
                selectionMenuRef={selectionMenuRef}
                activeTab={activeTab} setActiveTab={setActiveTab}
                onOpenTextTool={() => { setEditTextShapeId(null); setShowTextTool(true); }}
                latticeElementType={latticeElementType} setLatticeElementType={setLatticeElementType}
                latticeMenuOpen={latticeMenuOpen} setLatticeMenuOpen={setLatticeMenuOpen}
                latticeMenuRef={latticeMenuRef}
                setSelectedShapeIds={setSelectedShapeIds}
                onEndClickPolygon={endClickPolygon}
                eraserMode={eraserMode} setEraserMode={setEraserMode}
                vertexRemovalRadius={vertexRemovalRadius} setVertexRemovalRadius={setVertexRemovalRadius}
                substractMode={substractMode} setSubstractMode={setSubstractMode}
                splitPathMode={splitPathMode} setSplitPathMode={setSplitPathMode}
                splitPathSnapToVertices={splitPathSnapToVertices} setSplitPathSnapToVertices={setSplitPathSnapToVertices}
                linePenOptions={linePenOptions} setLinePenOptions={setLinePenOptions}
                shapes={shapes}
                autoMergeOnDraw={autoMergeOnDraw} setAutoMergeOnDraw={setAutoMergeOnDraw}
                colorFillPatch={colorFillPatch} setColorFillPatch={setColorFillPatch}
                colorFillMenuOpen={colorFillMenuOpen} setColorFillMenuOpen={setColorFillMenuOpen}
                colorFillMenuRef={colorFillMenuRef}
            />
            )}

            {/* CANVAS */}
            <Col className="bg-white d-flex flex-column" style={{ height: '100%', minHeight: 0 }}>
                {/* Header */}
                <div className="d-flex align-items-center justify-content-between px-2 border-bottom bg-light" style={{ flexShrink: 0, height: '2rem' }}>
                    <small className="text-muted fw-semibold">{isImageMode ? 'Image Processing' : 'Drawing Area'}</small>
                    <small className="text-muted">{get_discrete_zoom_class(zoom)}</small>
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
                <div ref={drawingAreaRef} id="drawing-area" data-testid="shapes-canvas" className={get_discrete_zoom_class(zoom)} onContextMenu={e => e.preventDefault()} style={{ flex: 1, minHeight: 0, overflow: 'hidden', position: 'relative', '--zoom': zoom, cursor: isPanning ? 'grabbing' : (shapeType === 'pan' ? 'grab' : undefined) } as React.CSSProperties}>
                    {svgIsReady && drawInstance.current && (
                        <>
                        <SvgGrid
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            showGrid={showGrid}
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
                            onMoveLayer={(id, x, y) => uniUpdateLayerProps(id, { svgX: x, svgY: y })}
                            onResizeLayer={(id, x, y, w, h) => uniUpdateLayerProps(id, { svgX: x, svgY: y, svgW: w, svgH: h })}
                            onRotateLayer={(id, rotation) => uniUpdateLayerProps(id, { rotation })}
                            onSkewLayer={(id, skewX) => uniUpdateLayerProps(id, { skewX })}
                        />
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
                    {/* Centroid markers overlay */}
                    {svgIsReady && selectedShapeIds.length > 0 && (() => {
                        const vbSize = 10000 / zoom;
                        const vbX = viewBoxCenter.x - vbSize / 2;
                        const vbY = viewBoxCenter.y - vbSize / 2;
                        const r = vbSize * 0.012;
                        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
                        const shapeCentroids = ids.map(id => {
                            const allPts = allExteriorPoints(shapes[id].shapeInstance.rings);
                            const cx = allPts.reduce((s, [x]) => s + x, 0) / allPts.length;
                            const cy = allPts.reduce((s, [, y]) => s + y, 0) / allPts.length;
                            const isSmart = shapes[id].shapeClass === 'smart-shape';
                            return [cx, cy, isSmart] as [number, number, boolean];
                        });
                        const allPts = ids.flatMap(id => allExteriorPoints(shapes[id].shapeInstance.rings));
                        const gcx = allPts.reduce((s, [x]) => s + x, 0) / allPts.length;
                        const gcy = allPts.reduce((s, [, y]) => s + y, 0) / allPts.length;
                        return (
                            <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 9 }}
                                viewBox={`${vbX} ${vbY} ${vbSize} ${vbSize}`}>
                                {/* Centroid markers: × for dumb shapes, a chip icon for smart
                                    shapes (roadmap 1.8) -- easier to tell shape kinds apart at a
                                    glance in a multi-select without reading the Shapes List. */}
                                {shapeCentroids.map(([cx, cy, isSmart], i) => (
                                    isSmart ? (
                                        <g key={i} transform={`translate(${cx - r}, ${cy - r}) scale(${(2 * r) / 24})`}>
                                            <CgSmartphoneChip color="red" size={24} />
                                        </g>
                                    ) : (
                                        <g key={i} stroke="red" strokeWidth={r * 0.15} strokeLinecap="round">
                                            <line x1={cx - r} y1={cy - r} x2={cx + r} y2={cy + r} />
                                            <line x1={cx + r} y1={cy - r} x2={cx - r} y2={cy + r} />
                                        </g>
                                    )
                                ))}
                                {/* + marker at group centroid when multiple shapes selected */}
                                {ids.length > 1 && (
                                    <g stroke="red" strokeWidth={r * 0.15} strokeLinecap="round">
                                        <line x1={gcx - r} y1={gcy} x2={gcx + r} y2={gcy} />
                                        <line x1={gcx} y1={gcy - r} x2={gcx} y2={gcy + r} />
                                    </g>
                                )}
                                {/* Custom rotation center marker */}
                                {rotCenterMode === 'custom' && (() => {
                                    const [ccx, ccy] = customRotCenter;
                                    return (
                                        <g stroke="royalblue" strokeWidth={r * 0.15} strokeLinecap="round">
                                            <circle cx={ccx} cy={ccy} r={r * 0.5} fill="none" />
                                            <line x1={ccx - r} y1={ccy} x2={ccx + r} y2={ccy} />
                                            <line x1={ccx} y1={ccy - r} x2={ccx} y2={ccy + r} />
                                        </g>
                                    );
                                })()}
                            </svg>
                        );
                    })()}
                    {/* Bounding box overlay — resize handles, single shape or multi-select */}
                    {svgIsReady && drawInstance.current && selectedShapeIds.length >= 1 && (
                        <BoundingBoxOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            selectedShapeIds={selectedShapeIds}
                            shapes={shapes}
                            onDragStart={(dragState) => {
                                bboxDragRef.current = dragState;
                                // Store original rings for all selected shapes
                                bboxOriginalRingsRef.current = {};
                                for (const [shapeId] of selectedShapeIds) {
                                    if (shapeId in shapes) {
                                        bboxOriginalRingsRef.current[shapeId] = shapes[shapeId].shapeInstance.rings.map(ring => ({
                                            exterior: [...ring.exterior],
                                            holes: ring.holes.map(hole => [...hole])
                                        }));
                                    }
                                }
                            }}
                            onDragEnd={() => {
                                // Finalize bbox drag - shapes are already transformed during drag
                                if (bboxDragRef.current) {
                                    const shapeUpdateArr: ShapeObjItem[] = [];
                                    const bboxDragData: Array<{ id: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }> = [];

                                    setShapes(prev => {
                                        const updated = { ...prev };
                                        for (const [shapeId] of selectedShapeIds) {
                                            if (!(shapeId in prev)) continue;
                                            // Store both original and transformed rings for undo/redo
                                            if (bboxOriginalRingsRef.current[shapeId]) {
                                                bboxDragData.push({
                                                    id: shapeId,
                                                    oldRings: bboxOriginalRingsRef.current[shapeId],
                                                    newRings: updated[shapeId].shapeInstance.rings.map(ring => ({
                                                        exterior: [...ring.exterior],
                                                        holes: ring.holes.map(hole => [...hole])
                                                    }))
                                                });
                                            }

                                            // Shapes are already transformed during drag, just update state
                                            updated[shapeId] = { ...prev[shapeId] };
                                            shapeUpdateArr.push({ id: shapeId, shapeInstance: updated[shapeId].shapeInstance, shapeClass: updated[shapeId].shapeClass, label: updated[shapeId].label });
                                        }
                                        sendSvgToBackend(shapeUpdateArr.map(({ id }) => updated[id]));
                                        return updated;
                                    });

                                    cleanRedoStack();
                                    // Only bboxDragData (oldRings/newRings) is captured for undo/redo —
                                    // shapeUpdateArr was already sent to the backend above and isn't
                                    // needed again here (the old dispatcher never read it either).
                                    pushUndoableAction({
                                        label: 'BBOX_DRAG_SHAPES',
                                        undo: () => {
                                            setShapes(prev => {
                                                const next = { ...prev };
                                                for (const { id, oldRings } of bboxDragData) {
                                                    if (id in next) {
                                                        next[id].shapeInstance.plot(oldRings);
                                                        next[id] = { ...next[id] };
                                                    }
                                                }
                                                return next;
                                            });
                                        },
                                        redo: () => {
                                            setShapes(prev => {
                                                const next = { ...prev };
                                                for (const { id, newRings } of bboxDragData) {
                                                    if (id in next) {
                                                        next[id].shapeInstance.plot(newRings);
                                                        next[id] = { ...next[id] };
                                                    }
                                                }
                                                return next;
                                            });
                                        },
                                    });

                                    bboxDragRef.current = null;
                                    bboxOriginalRingsRef.current = {};
                                    setBboxDragPreview(null);
                                }
                            }}
                            dragPreview={bboxDragPreview}
                            activeHandle={activeTransformHandle}
                            onHandleDragStart={(kind, e) => {
                                const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
                                if (ids.length === 0) return;
                                let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                                transformOriginalRingsRef.current = {};
                                for (const id of ids) {
                                    const rings = shapes[id].shapeInstance.rings;
                                    transformOriginalRingsRef.current[id] = cloneRings(rings);
                                    for (const [x, y] of allExteriorPoints(rings)) {
                                        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
                                        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
                                    }
                                }
                                transformDragRef.current = {
                                    kind,
                                    startX: e.clientX,
                                    startY: e.clientY,
                                    centerX: (minX + maxX) / 2,
                                    centerY: (minY + maxY) / 2,
                                };
                                setActiveTransformHandle(kind);
                            }}
                            rotatePivot={resolvedRotatePivot}
                            skewPivot={resolvedSkewPivot}
                            onPivotDragStart={(kind) => {
                                pivotDragRef.current = { kind };
                                const start = kind === 'rotate' ? resolvedRotatePivot : resolvedSkewPivot;
                                pivotDragLastPosRef.current = start ?? null;
                            }}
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
                    {/* Brush tip preview — visible at canvas center while the brush config menu is open */}
                    {svgIsReady && drawInstance.current && (
                        <BrushTipPreviewOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            show={brushMenuOpen}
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
                {/* Footer */}
                <ShapeFooter
                    showGrid={showGrid} setShowGrid={setShowGrid}
                    selectVertices={selectVertices} toggleSelectVertices={toggleSelectVertices}
                    shapesInteractable={shapesInteractable} toggleShapesInteractable={toggleShapesInteractable}
                    canUndo={isImageMode ? imgUndoStack.length > 0 : undoStack.length > 0}
                    canRedo={isImageMode ? imgRedoStack.length > 0 : redoStack.length > 0}
                    onUndo={isImageMode ? () => imgUndo() : undoLast}
                    onRedo={isImageMode ? () => imgRedo() : redoLast}
                    undoLabel={formatActionLabel(isImageMode ? imgUndoStack[imgUndoStack.length - 1]?.type : undoStack[undoStack.length - 1]?.label)}
                    redoLabel={formatActionLabel(isImageMode ? imgRedoStack[0]?.type : redoStack[0]?.label)}
                    onFitToShapes={fitToShapes}
                    showImageBackground={isImageMode ? undefined : showImageBackground}
                    setShowImageBackground={isImageMode ? undefined : setShowImageBackground}
                    cursorPosRef={cursorPosRef}
                />
            </Col>

       {/* RIGHT PANEL */}
            <Col md={4} lg={3} className="position-relative bg-light border-start shadow-sm d-flex flex-column p-0" style={{ minWidth: '280px', height: '100vh' }}>
            
                {/* TAB NAVIGATION */}
                {!isImageMode && (
                    <div className="bg-white border-bottom">
                        <ul className="nav nav-tabs nav-fill border-0" style={{ fontSize: '0.65rem', fontWeight: '700' }}>
                            {[
                                { id: 'props', label: 'PROPS', icon: 'bi-sliders' },
                                { id: 'text', label: 'TEXT', icon: 'bi-type' },
                                { id: 'smart', label: 'SMART', icon: 'bi-magic' },
                                { id: 'module', label: 'MODULE', icon: 'bi-box-seam' },
                                { id: 'lattice', label: 'LATTICE', icon: 'bi-box-seam' },
                                { id: 'pattern', label: 'PATTERN', icon: 'bi-grid-3x3' },
                                { id: 'channels', label: 'CHANNELS', icon: 'bi-share' }
                            ].map((tab) => (
                                <li className="nav-item" key={tab.id}>
                                    <button 
                                        className={`nav-link py-2 rounded-0 border-0 d-flex flex-column align-items-center ${activeTab === tab.id ? 'active border-bottom border-primary border-3' : 'text-muted opacity-75'}`}
                                        onClick={() => setActiveTab(tab.id)}
                                    >
                                        <i className={`bi ${tab.icon} mb-1`} style={{ fontSize: '1rem' }}></i>
                                        <span>{tab.label}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                        
                        {/* HIERARCHIE-VERANSCHAULICHUNG (Breadcrumb-Style Info) */}
                        <div className="px-2 py-1 bg-light border-bottom d-flex align-items-center justify-content-center text-muted" style={{ fontSize: '0.55rem', letterSpacing: '0.5px' }}>
                            {activeTab === 'props' && <span>BASIS: dump shapes</span>}
                            {activeTab === 'text' && <span>BASIS: text shapes</span>}
                            {activeTab === 'smart' && <span>BASIS: smart shapes</span>}
                            {activeTab === 'module' && <span><i className="bi bi-arrow-right"></i>Module combining shapes</span>}
                            {activeTab === 'lattice' && <span><i className="bi bi-arrow-right"></i> Lattice to repeat pattern along</span>}
                            {activeTab === 'pattern' && <span><i className="bi bi-arrow-right"></i> Final: Module + Gitter (Lattice)</span>}
                            {activeTab === 'channels' && <span>Shared value sources any shape's params can bind to</span>}
                        </div>
                    </div>
                )}

                {/* TAB NAVIGATION — image mode, mirroring the shapes tab strip above (ROADMAP
                    image-layer reorganization: task-bar-left/tabbed-panels-right, same layout). */}
                {isImageMode && (
                    <div className="bg-white border-bottom">
                        <ul className="nav nav-tabs nav-fill border-0" style={{ fontSize: '0.65rem', fontWeight: '700' }}>
                            {[
                                { id: 'image', label: 'IMAGE', icon: 'bi-image' },
                                { id: 'filters', label: 'FILTERS', icon: 'bi-sliders' },
                                { id: 'services', label: 'SERVICES', icon: 'bi-magic' },
                            ].map((tab) => (
                                <li className="nav-item" key={tab.id}>
                                    <button
                                        className={`nav-link py-2 rounded-0 border-0 d-flex flex-column align-items-center ${activeImageTab === tab.id ? 'active border-bottom border-primary border-3' : 'text-muted opacity-75'}`}
                                        onClick={() => setActiveImageTab(tab.id as 'image' | 'filters' | 'services')}
                                    >
                                        <i className={`bi ${tab.icon} mb-1`} style={{ fontSize: '1rem' }}></i>
                                        <span>{tab.label}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                        <div className="px-2 py-1 bg-light border-bottom d-flex align-items-center justify-content-center text-muted" style={{ fontSize: '0.55rem', letterSpacing: '0.5px' }}>
                            {activeImageTab === 'image' && <span>Load, rotate, and size the image layer</span>}
                            {activeImageTab === 'filters' && <span>Pixel-transform operations</span>}
                            {activeImageTab === 'services' && <span>Detect Pattern, Extract Stencil Layers, Pixel Color Score</span>}
                        </div>
                    </div>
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

                    {!isImageMode && (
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
                                                onStartPickCenter={() => setPickingRotCenter(true)}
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
                                                onUpdateSmartShape={updateSmartShape}
                                                onPreviewSmartUpdate={setGhostPolygons}
                                                preloadedShapesData={preloadedShapesData}
                                                preloadedRandomizersData={preloadedRandomizersData}
                                                preloadedWiggleDefaults={preloadedWiggleDefaults}
                                                viewBoxCenter={viewBoxCenter}
                                                onStartAnchorPick={onStartAnchorPick}
                                                onOffsetMarkersChange={setOffsetMarkers}
                                                onCutMarkersChange={setCutMarkers}
                                                onRingMarkersChange={setRingMarkers}
                                                onAddMarkersChange={setAddMarkers}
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
                                />
                            )}

                            {/* 3. SMART SHAPE TAB */}
                            {activeTab === 'smart' && (
                                <SmartShapeForm
                                    onClose={() => setActiveTab('props')}
                                    onPreviewUpdate={setGhostPolygons}
                                    onInsert={(polygons, label, dumb, shapeName, args, keepPartsSeparate) =>
                                        insertSmartShape(polygons, label, dumb, shapeName, args, undefined, undefined, true, keepPartsSeparate)}
                                    existingLabels={Object.values(shapes).map(s => s.label ?? '')}
                                    preloadedShapesData={preloadedShapesData}
                                    preloadedRandomizersData={preloadedRandomizersData}
                                    preloadedWiggleDefaults={preloadedWiggleDefaults}
                                    onStartAnchorPick={onStartAnchorPick}
                                    imageLayers={imageLayerOptions}
                                    shapeLayers={shapesLayerOptions}
                                    viewBoxCenter={viewBoxCenter}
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
                                editingLabelId={editingLabelId}
                                setEditingLabelId={setEditingLabelId}
                                editingLabelVal={editingLabelVal}
                                setEditingLabelVal={setEditingLabelVal}
                                collapsed={shapesListCollapsed}
                                setCollapsed={setShapesListCollapsed}
                                onSelectShape={(id, e) => {
                                    // Color Fill tool: clicking a Shapes List row paints it too,
                                    // same as clicking it on canvas (ROADMAP: "click
                                    // shapes in the shapes list and on the canvas").
                                    if (shapeType === 'color-fill') { applyStyleToIds([id], colorFillPatch); return; }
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
