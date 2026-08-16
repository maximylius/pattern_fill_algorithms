import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { cachedFetch } from './apiCache';
import { SVG } from '@svgdotjs/svg.js';
import type { Svg } from '@svgdotjs/svg.js';
import '@svgdotjs/svg.draw.js';
import { Col } from 'react-bootstrap';
import { CgSmartphoneChip } from 'react-icons/cg';
import SmartShapeForm, { type SmartShapesData, type RandomizersData, type ShapeParams, type OffsetMarker, type CutMarker, type RingMarker, type AddMarker } from './SmartShapeForm';
import { prepareArgsForApi } from './parameterHelpers';
import CombinationPanel, { type CombinationOp } from './CombinationPanel';
import ShapeModulePanel from './ChainModulesPanel';
import ShapePropsPanel from './ShapePropsPanel';
import LatticeElementPanel from './LatticeElementPanel';
import type { CurvatureHandle } from './LatticeElementForm';
import CurvatureHandleOverlay from './CurvatureHandleOverlay';
import CreatePatternPanel, { type CreatePatternParams, type ShapeLayerOption, type ImageLayerOption } from './CreatePatternPanel';
import ShapeToolbar from './ShapeToolbar';
import TextToolPanel from './TextToolPanel';
import { svgPathDToRings } from './textToRings';
import ShapeFooter from './ShapeFooter';
import { ZoomBridge } from './ZoomInput';
import ShapesList from './ShapesList';
import { useEditorStore } from './stores/editorStore';
import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap/dist/js/bootstrap.bundle.min.js';
import SvgGrid from './svg_grid';
import SvgPoints from './svg_points';
import BoundingBoxOverlay from './BoundingBoxOverlay';
import RingOverlay from './RingOverlay';
import { findLatticeCellAtPoint } from './latticeCellIndex';
import OffsetPointsOverlay from './OffsetPointsOverlay';
import CutOverlay from './CutOverlay';
import RingHandleOverlay from './RingHandleOverlay';
import SvgImageLayers from './components/SvgImageLayers';
import ImageFiltersPanel, { type DetectCandidate, NEW_LAYER_SENTINEL } from './components/P_Shapes/ImageFiltersPanel';
import UnifiedLayersPanel from './components/UnifiedLayersPanel';
import { useUnifiedLayers, type ImageLayerEntry } from './hooks/useUnifiedLayers';
import { computeImageSvgLayout, uid as imgUid } from './hooks/useImageLayers';
import { createSvgShape, createSvgShapeGroup, createSvgNestedGroupShape, SvgNestedGroupShape, ringsFromExterior, backendPolygonsToRings, ringsToPathD, transformRings, allExteriorPoints, cloneRings } from './svg_shape';
import type { PatternCell } from './svg_shape';
import type { ShapeRings, SvgShape } from './types';
import { getPreparedTip, drawStyledLine, DEFAULT_PEN_OPTIONS } from './components/P_Shapes/utils/line-polygon';
import type { LinePenOptions } from './components/P_Shapes/utils/line-polygon';
import { perfFetch } from './utils/perf';
import { extractApiErrorMessage } from './utils/apiError';
import { nextShapeLabel, nextSplitLabel } from './utils/shapeLabels';
import { appendOrMergeChainOp, chainNodeToShapeModule } from './shapeModule';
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

/** Derives the underlying symmetry-lattice class (used to pick which wallpaper groups make
 *  sense as a Repetition Pattern for a given lattice — see CreatePatternPanel's
 *  WALLPAPER_GROUPS) from the API lattice display name (the same string handed to
 *  handleInsertLatticeAsDumbShapes as `latticeName`). This is a coarse, name-based mapping —
 *  good enough to gate the dropdown, not a rigorous symmetry classification (e.g. quad lattices
 *  are always treated as 'rectangular' even when their generation params happen to make them
 *  square). Cairo-Pentagon and Einstein tilings don't fit any of the 5 standard 2D crystal
 *  systems cleanly, so they're mapped to 'other' (only p1/p2/custom offered). */
function apiLatticeNameToSymmetryType(latticeName: string | undefined | null): 'rectangular' | 'square' | 'hexagonal' | 'other' {
    const n = (latticeName || '').toLowerCase();
    if (n.includes('octagon')) return 'square';
    if (n.includes('quadrilateral')) return 'rectangular';
    if (n.includes('hexagon') || n.includes('triangle')) return 'hexagonal';
    return 'other';
}

/** Compute the translation needed to center pre-scaled polygon coords at viewBoxCenter.
 *  Polygons arriving from the API are already scaled by SHAPE_SCALE — no further
 *  scaling is applied here; only a centering translation. */
const SHAPE_SCALE = 1//000; // must match SHAPE_SCALE in api.py

function rotatePointsAround(points: Point[], angleDeg: number, cx: number, cy: number): Point[] {
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    return points.map(([x, y]) => [
        cx + (x - cx) * cos - (y - cy) * sin,
        cy + (x - cx) * sin + (y - cy) * cos,
    ]);
}

/**
 * Repositions the BoundingBoxOverlay's already-rendered SVG elements to match a new bbox,
 * via direct setAttribute calls instead of a React re-render — used during rotate/skew handle
 * drags, which already mutate shape geometry the same imperative way via .plot() each frame.
 * Going through setState/props here instead was tried first: it forced a full re-render of the
 * whole (huge) P_Shapes tree on every mousemove during the drag, slow enough that the browser
 * stopped responding to further input mid-drag. The math (handle positions/fractions/stick
 * length) must stay in sync with BoundingBoxOverlay.tsx's own render logic — this only updates
 * existing elements' attributes, it never adds/removes DOM nodes, so it's safe to call even if
 * some elements aren't present (e.g. no selection).
 */
function updateBboxOverlayDom(svgEl: SVGSVGElement, minX: number, maxX: number, minY: number, maxY: number) {
    const group = svgEl.querySelector('.selected-shapes-bbox');
    if (!group) return;
    const rect = group.querySelector('.bbox-rect:not(.bbox-rect-old)');
    if (rect) {
        rect.setAttribute('x', String(minX));
        rect.setAttribute('y', String(minY));
        rect.setAttribute('width', String(maxX - minX));
        rect.setAttribute('height', String(maxY - minY));
    }
    const setHandle = (pos: string, cx: number, cy: number) => {
        const el = group.querySelector(`.bbox-handle.${pos}`);
        if (el) { el.setAttribute('cx', String(cx)); el.setAttribute('cy', String(cy)); }
    };
    setHandle('nw', minX, minY); setHandle('ne', maxX, minY);
    setHandle('sw', minX, maxY); setHandle('se', maxX, maxY);
    setHandle('n', (minX + maxX) / 2, minY); setHandle('s', (minX + maxX) / 2, maxY);
    setHandle('e', maxX, (minY + maxY) / 2); setHandle('w', minX, (minY + maxY) / 2);

    const topY = minY;
    const bottomY = maxY;
    const bboxWidth = maxX - minX;
    const bboxHeight = maxY - minY;
    const stickLen = Math.max(bboxHeight * 0.25, bboxWidth * 0.1, 60) * 1.5;
    const handleTopY = topY - stickLen;
    const handleBottomY = bottomY + stickLen;
    (['buffer', 'rotate', 'skew'] as const).forEach((kind) => {
        const xFraction = kind === 'buffer' ? 0.25 : 0.5;
        const handleGroup = group.querySelector(`.transform-handle.${kind}`);
        if (!handleGroup) return;
        const onEdge = kind === 'buffer';
        const edgeY = kind === 'skew' ? bottomY : topY;
        const hx = minX + bboxWidth * xFraction;
        const hy = onEdge ? edgeY : (kind === 'skew' ? handleBottomY : handleTopY);
        const hit = handleGroup.querySelector('.transform-handle-hit');
        if (hit) { hit.setAttribute('cx', String(hx)); hit.setAttribute('cy', String(hy)); }
        const text = handleGroup.querySelector('.transform-handle-symbol');
        if (text) { text.setAttribute('x', String(hx)); text.setAttribute('y', String(hy)); }
        // The pivot line's handle-end follows the handle; its far end (the pivot itself) only
        // moves when the user drags the pivot marker/line directly, so it's left untouched here.
        // Both the visible dashed line and its wide invisible hit-line move together.
        for (const cls of ['.pivot-line', '.pivot-line-hit']) {
            const pivotLine = handleGroup.querySelector(cls);
            if (pivotLine) { pivotLine.setAttribute('x1', String(hx)); pivotLine.setAttribute('y1', String(hy)); }
        }
    });
}

function rotatePointsAroundCentroid(points: Point[], angleDeg: number): Point[] {
    if (points.length === 0) return points;
    const cx = points.reduce((s, [x]) => s + x, 0) / points.length;
    const cy = points.reduce((s, [, y]) => s + y, 0) / points.length;
    return rotatePointsAround(points, angleDeg, cx, cy);
}

function getOriginForPoints(points: Point[], origin: string | [number, number]): [number, number] {
    if (Array.isArray(origin)) return origin;
    if (points.length === 0) return [0, 0];
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    switch (origin) {
        case 'centroid': return [xs.reduce((a, b) => a + b, 0) / xs.length, ys.reduce((a, b) => a + b, 0) / ys.length];
        case 'bottom-left':  return [minX, minY];
        case 'bottom-right': return [maxX, minY];
        case 'top-left':     return [minX, maxY];
        case 'top-right':    return [maxX, maxY];
        default:             return [(minX + maxX) / 2, (minY + maxY) / 2]; // 'center'
    }
}

/** Generate polygon points for a dumb shape from anchor to current cursor. */
/** Rotate `points` by `angleDeg` around `center`. No-op for angleDeg === 0. */
function rotatePoints(points: Point[], angleDeg: number, center: Point): Point[] {
    if (!angleDeg) return points;
    const rad = (angleDeg * Math.PI) / 180;
    const cosA = Math.cos(rad), sinA = Math.sin(rad);
    const [ccx, ccy] = center;
    return points.map(([x, y]) => {
        const dx = x - ccx, dy = y - ccy;
        return [ccx + dx * cosA - dy * sinA, ccy + dx * sinA + dy * cosA] as Point;
    });
}

function dumbShapePoints(kind: DumbShapeKind, ax: number, ay: number, cx: number, cy: number, nSegements:number=64, rotationDeg: number = 0): Point[] {
    const points = dumbShapePointsUnrotated(kind, ax, ay, cx, cy, nSegements);
    return rotatePoints(points, rotationDeg, [(ax + cx) / 2, (ay + cy) / 2]);
}

function dumbShapePointsUnrotated(kind: DumbShapeKind, ax: number, ay: number, cx: number, cy: number, nSegements:number=64): Point[] {
    if (kind === 'square') {
        const size = Math.min(Math.abs(cx - ax), Math.abs(cy - ay));
        const ex = ax + Math.sign(cx - ax) * size;
        const ey = ay + Math.sign(cy - ay) * size;
        return [[ax, ay], [ex, ay], [ex, ey], [ax, ey], [ax, ay]];
    }
    if (kind === 'circle') {
        const size = Math.min(Math.abs(cx - ax), Math.abs(cy - ay));
        const r = size / 2;
        const mx = ax + Math.sign(cx - ax) * r;
        const my = ay + Math.sign(cy - ay) * r;
        return Array.from({ length: nSegements }, (_, i) => {
            const a = (i / nSegements) * Math.PI * 2;
            return [mx + Math.cos(a) * r, my + Math.sin(a) * r] as Point;
        });
    }
    if (kind === 'ellipse') {
        const rx = Math.abs(cx - ax) / 2;
        const ry = Math.abs(cy - ay) / 2;
        const mx = (ax + cx) / 2;
        const my = (ay + cy) / 2;
        return Array.from({ length: nSegements }, (_, i) => {
            const a = (i / nSegements) * Math.PI * 2;
            return [mx + Math.cos(a) * rx, my + Math.sin(a) * ry] as Point;
        });
    }
    if (kind === 'triangle-eq') {
        // Equilateral triangle inscribed in the bounding box.
        // Base spans the full width at the bottom; apex at horizontal centre, top.
        const bx = (ax + cx) / 2;  // apex x (mid of bounding box)
        const h = Math.abs(cy - ay);
        // Equilateral height = side * √3/2  →  side = h * 2/√3  →  half-base = h/√3
        const halfBase = h / Math.sqrt(3);
        const signX = Math.sign(cx - ax) || 1;
        const baseY = cy;                          // bottom edge follows cursor
        const apexY = ay;
        return [
            [bx - signX * halfBase, baseY],
            [bx + signX * halfBase, baseY],
            [bx, apexY],
            [bx - signX * halfBase, baseY],
        ];
    }
    if (kind === 'triangle-right') {
        // Right-angle triangle: right angle at anchor (top-left), hypotenuse diagonal.
        return [[ax, ay], [cx, ay], [ax, cy], [ax, ay]];
    }
    // rectangle
    return [[ax, ay], [cx, ay], [cx, cy], [ax, cy], [ax, ay]];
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

/** Returns all SVG shape instances belonging to a shape record. */
function getAllInstances(record: ShapeRecord): SvgShape[] {
    return [record.shapeInstance];
}

/** Normalise any tool/type string to one of the three stored shape classes. */
function toShapeClass(toolType: string): string {
    if (toolType === 'smart-shape') return 'smart-shape';
    if (toolType.includes('selection')) return 'selection';
    if (toolType === 'vector-path' || toolType === 'draw-vector-path') return 'line-shape';
    return 'dumb-shape';
}

/** Human-readable base label for auto-naming new shapes. */
function toDefaultLabel(toolType: string): string {
    switch (toolType) {
        case 'freehand':            return 'Freehand';
        case 'click-poly':          return 'Click';
        case 'draw-brush':          return 'Brush';
        case 'click-brush':         return 'Brush';
        case 'vector-path':         return 'Vector Path';
        case 'draw-vector-path':    return 'Vector Path';
        case 'rectangle':           return 'Rectangle';
        case 'square':              return 'Square';
        case 'circle':              return 'Circle';
        case 'ellipse':             return 'Ellipse';
        case 'freehand-selection':
        case 'rectangle-selection':
        case 'click-only-selection': return 'Selection';
        case 'dumb-shape':          return 'Shape';
        case 'smart-shape':         return 'Shape';
        case 'module-shape':        return 'Module';
        default:                    return toolType.replace(/-/g, ' ');
    }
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
    const [selectedShapeIds, setSelectedShapeIds] = useState<SelectedShapeEntry[]>([]);
    const [hoveredShapeId, setHoveredShapeId] = useState<ShapeId | number>(-1)
    const drawingAreaRef = useRef<HTMLDivElement | null>(null);
    const drawInstance = useRef<Svg | null>(null);
    const cursorPosRef = useRef<HTMLSpanElement | null>(null);
    const ghostGroupRef = useRef<SVGGElement | null>(null);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const shapeLayerGroupsRef = useRef<Map<string, any>>(new Map());
    const [currentShape, setCurrentShape] = useState<SvgPolygon | null>(null);
    const [shapesPerLayer, setShapesPerLayer] = useState<Record<string, ShapesDict>>({});
    const [undoStack, setUndoStack] = useState<UndoableAction[]>([]);
    const [redoStack, setRedoStack] = useState<UndoableAction[]>([]);
    // cleanRedoStack is called from many drawing-tool event handlers set up by useEffects whose
    // dependency arrays omit it (mostly gated on shapeType alone) -- without this ref, a stale
    // closure over `redoStack` from an earlier render could discard()/miss the wrong actions if
    // the user did some undo/redo without the effect re-subscribing in between. Reading via ref
    // makes cleanRedoStack's own identity irrelevant to staleness, matching the ref-read pattern
    // already used throughout this file for the same reason (shapesRef, selectedShapeIdsRef, ...).
    const redoStackRef = useRef(redoStack);
    useEffect(() => { redoStackRef.current = redoStack; }, [redoStack]);
    const [shapeType, setShapeType] = useState<string>("freehand");
    // Visible fetch-error surface for P_Shapes' own API calls (buffer/simplify/skeleton/union/
    // difference/re-roll/create-pattern/...), mirroring SmartShapeForm.tsx's `error` state pattern
    // instead of the previous console.error-and-silently-return behavior.
    const [apiError, setApiError] = useState<string | null>(null);
    const [outlineTool, setOutlineTool] = useState<'freehand' | 'click-poly'>('freehand');
    const [brushTool, setBrushTool] = useState<'draw-brush' | 'click-brush'>('draw-brush');
    const [vectorPathTool, setVectorPathTool] = useState<'draw-vector-path' | 'vector-path'>('draw-vector-path');
    // Single global drag/click-mode toggle for every tool that supports both interaction styles
    // (replaces the old per-tool right-click submenu toggle for Outline/Brush — those still exist
    // as separate `outlineTool`/`brushTool` state internally since each tool's handlers key off
    // their own specific mode strings, but are now driven FROM this one global switch instead of
    // being set independently per-tool). Default true (drag mode), per request.
    const [globalDragMode, setGlobalDragMode] = useState(true);
    useEffect(() => {
        const nextOutline = globalDragMode ? 'freehand' : 'click-poly';
        const nextBrush = globalDragMode ? 'draw-brush' : 'click-brush';
        const nextVectorPath = globalDragMode ? 'draw-vector-path' : 'vector-path';
        setOutlineTool(nextOutline);
        setBrushTool(nextBrush);
        setVectorPathTool(nextVectorPath);
        // If the currently active tool is one of the pairs this toggle controls, switch it live
        // too -- otherwise toggling Drag/Click while "Click Outline" is active would silently
        // leave you on a tool the toolbar no longer highlights as the current outline/line choice.
        setShapeType(prev => {
            if (prev === 'freehand' || prev === 'click-poly') return nextOutline;
            if (prev === 'draw-brush' || prev === 'click-brush') return nextBrush;
            if (prev === 'draw-vector-path' || prev === 'vector-path') return nextVectorPath;
            return prev;
        });
    }, [globalDragMode]);
    const [drawingMenuOpen, setDrawingMenuOpen] = useState(false);
    const drawingMenuRef = useRef<HTMLDivElement>(null);
    const [brushMenuOpen, setBrushMenuOpen] = useState(false);
    const brushMenuRef = useRef<HTMLDivElement>(null);
    const [dumbShapeType, setDumbShapeType] = useState<DumbShapeKind>('circle');
    const [nSegmentsDump, setnSegmentsDump] = useState<number>(64);
    const [rotationDumb, setRotationDumb] = useState<number>(0);
    const [dumbShapeMenuOpen, setDumbShapeMenuOpen] = useState(false);
    const dumbShapeMenuRef = useRef<HTMLDivElement>(null);
    const [selectionTool, setSelectionTool] = useState<'freehand-selection' | 'rectangle-selection' | 'click-only-selection'>('rectangle-selection');
    const [selectionMode, setSelectionMode] = useState<SelectionMode>('touched');
    const [selectionMenuOpen, setSelectionMenuOpen] = useState(false);
    const selectionMenuRef = useRef<HTMLDivElement>(null);
    const selectionModeRef = useRef<SelectionMode>('touched');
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
        allHidden: uniAllHidden,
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
    }, [isImageMode]);

    // Mirror uniActiveId into a ref so getActiveContainer() always reads the latest value
    // without relying on useEffect timing
    const uniActiveIdRef = useRef(uniActiveId);
    uniActiveIdRef.current = uniActiveId;

    // Per-layer shapes view — only the active layer's shapes are exposed as `shapes`
    const shapes: ShapesDict = shapesPerLayer[uniActiveId] ?? EMPTY_SHAPES;
    const setShapes = useCallback(
        (fn: ShapesDict | ((prev: ShapesDict) => ShapesDict)) => {
            const id = uniActiveIdRef.current;
            setShapesPerLayer(prev => ({
                ...prev,
                [id]: typeof fn === 'function' ? fn(prev[id] ?? {}) : fn,
            }));
        },
        []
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
    const [zoom, setZoom] = useState<number>(4);
    const [, setZoomStr] = useState('4');
    const zoomInputActiveRef = useRef(false);
    // Bridges to the REAL zoom source of truth: ZoomProvider's context state, which lives inside
    // ShapeFooter (below this component in the tree, see ZoomBridge). This file's own local
    // `zoom` state above is a separate, legacy value that nothing keeps in sync with the actual
    // zoom slider -- driving zoom from here (e.g. the wheel handler below) MUST go through this
    // ref, not that local state or a raw --zoom CSS var write, or it'll be invisible to (or get
    // silently overwritten by) the real context state the whole rest of the app actually reads.
    const zoomSetterRef = useRef<((zoom: number | ((prev: number) => number)) => void) | null>(null);
    const viewBoxCenter = useEditorStore(s => s.viewBoxCenter);
    const setViewBoxCenter = useEditorStore(s => s.setViewBoxCenter);
    const isPanning = useEditorStore(s => s.isPanning);
    const setIsPanning = useEditorStore(s => s.setIsPanning);
    const panStartRef = useRef<{ x: number; y: number } | null>(null);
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
    const selectedShapeIdsRef = useRef<SelectedShapeEntry[]>([]);
    type ClipboardShape = { rings: ShapeRings; shapeClass: string; label?: string };
    const [clipboard, setClipboard] = useState<ClipboardShape[] | null>(null);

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
        const mode = selectionModeRef.current;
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
     
    }, []);

    // Keep refs in sync so drawing-handler closures can read current values without re-registering
    useEffect(() => { linePenOptionsRef.current = linePenOptions; }, [linePenOptions]);
    useEffect(() => { shapesRef.current = shapes; }, [shapes]);
    useEffect(() => { selectedShapeIdsRef.current = selectedShapeIds; }, [selectedShapeIds]);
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
    }, [uniActiveId]);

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
            const svgPt = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            const vc = useEditorStore.getState().viewBoxCenter;
            anchorPickCallbackRef.current?.(
                Math.round(svgPt.x - vc.x),
                Math.round(svgPt.y - vc.y),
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

    useEffect(() => { selectionModeRef.current = selectionMode; }, [selectionMode]);
    const clipboardRef = useRef<ClipboardShape[] | null>(null);
    useEffect(() => { clipboardRef.current = clipboard; }, [clipboard]);
    const pushUndoableAction = (action: UndoableAction) => {
        setUndoStack(prev => [...prev, action]);
        setRedoStack([]);
    };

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

    const cleanRedoStack = () => {
        for (const action of redoStackRef.current) {
            action.discard?.();
        }
        setRedoStack([]);
    };

    // Just registers the DOM-node -> shapeId mapping; hover/click themselves are handled by ONE
    // delegated listener set on the SVG root (see the "Delegated hover/click" effect below)
    // instead of 3 listeners per shape (mouseenter/mouseleave/click) -- with potentially hundreds
    // of shapes on canvas, that's hundreds of DOM listeners for something a single root-level
    // listener handles just as precisely, since a bubbled event's e.target is always the actual
    // element under the cursor regardless of where the listener is attached.
    const addHoverListeners = (shape: SvgShape, id: ShapeId) => {
        elementToShapeIdRef.current.set(shape.node, id);
    };

    /** Auto-merge (roadmap: "auto merge simple shapes" toolbar toggle) — after a fresh dumb shape
     *  is drawn with the toggle on, iteratively absorb any existing dumb shapes it actually
     *  intersects (a real Shapely union, not just a bbox check — two bboxes can overlap without
     *  the shapes themselves touching). One pairwise /api/shapes/union call per candidate: a
     *  1-polygon result means they touched and got absorbed into the running geometry; anything
     *  else (still 2+ separate polygons) means they didn't really intersect, so that candidate is
     *  left alone. Lattice-background and hidden shapes are exempt, same as subtract/erase. Ends
     *  with a single combined undo step (mirrors union_shapes' hide-old/show-new pattern) so one
     *  Ctrl+Z undoes the whole cascade back to the freshly-drawn, still-separate shape. */
    const tryAutoMergeNewShape = async (newRec: { id: ShapeId; label: string; layerId?: string; shapeInstance: SvgShape }) => {
        const isEligible = (rec: ShapeRecord) =>
            rec.shapeClass === 'dumb-shape' &&
            !(rec.shapeInstance.node as Element).classList.contains('lattice-shape') &&
            !hiddenShapeIdsRef.current.has(rec.id);

        const toRawPolys = (rings: ShapeRings): Point[][][] => rings.map(({ exterior, holes }) => [exterior, ...holes]);
        const rawBBox = (polys: Point[][][]) => {
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const rings of polys) for (const ring of rings) for (const [x, y] of ring) {
                if (x < minX) minX = x; if (x > maxX) maxX = x;
                if (y < minY) minY = y; if (y > maxY) maxY = y;
            }
            return { minX, minY, maxX, maxY };
        };
        const overlap = (a: ReturnType<typeof rawBBox>, b: ReturnType<typeof rawBBox>) =>
            a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;

        let currentPolys = toRawPolys(newRec.shapeInstance.rings);
        const absorbed: ShapeRecord[] = [];
        const skipped = new Set<ShapeId>();

        for (let guard = 0; guard < 50; guard++) {
            const curBox = rawBBox(currentPolys);
            const candidate = Object.values(shapesRef.current).find(rec =>
                rec.id !== newRec.id && !absorbed.some(a => a.id === rec.id) && !skipped.has(rec.id) &&
                isEligible(rec) && overlap(curBox, rawBBox(toRawPolys(rec.shapeInstance.rings)))
            );
            if (!candidate) break;
            try {
                const response = await fetch('/api/shapes/union', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ shapes: [{ rings: currentPolys }, { rings: toRawPolys(candidate.shapeInstance.rings) }] }),
                });
                const data = await response.json();
                if (!data.polygons || data.polygons.length !== 1) { skipped.add(candidate.id); continue; }
                currentPolys = data.polygons;
                absorbed.push(candidate);
            } catch (err) {
                // Deliberately not surfaced via setApiError: this is a best-effort background
                // auto-merge tried against every nearby overlapping shape after an insert, not a
                // user-initiated action — a single candidate failing to union just means that pair
                // stays unmerged (skipped below) and the loop tries the next candidate; it isn't a
                // failure of the insert itself.
                console.error('Auto-merge union failed:', err);
                skipped.add(candidate.id);
            }
        }

        if (absorbed.length === 0) return;

        const mergedInstance = createSvgShape(getActiveContainer(), backendPolygonsToRings(currentPolys));
        (mergedInstance.node as SVGElement).classList.add('dumb-shape');
        const mergedId = `${Date.now()}_merged`;
        addHoverListeners(mergedInstance, mergedId);
        const mergedRecord: ShapeRecord = {
            id: mergedId, shapeClass: 'dumb-shape', shapeInstance: mergedInstance,
            label: newRec.label, layerId: newRec.layerId,
        };

        const sources = [{ id: newRec.id, shapeClass: 'dumb-shape', shapeInstance: newRec.shapeInstance, label: newRec.label, layerId: newRec.layerId } as ShapeRecord, ...absorbed];
        cleanRedoStack();
        pushUndoableAction({
            label: 'AUTO_MERGE',
            undo: () => {
                mergedRecord.shapeInstance.hide();
                sources.forEach(source => {
                    elementToShapeIdRef.current.set(source.shapeInstance.node, source.id);
                    source.shapeInstance.show();
                });
                setShapes(prev => {
                    const next = { ...prev };
                    delete next[mergedRecord.id];
                    for (const source of sources) next[source.id] = source;
                    return next;
                });
            },
            redo: () => {
                sources.forEach(source => source.shapeInstance.hide());
                mergedRecord.shapeInstance.show();
                elementToShapeIdRef.current.set(mergedRecord.shapeInstance.node, mergedRecord.id);
                setShapes(prev => {
                    const next = { ...prev, [mergedRecord.id]: mergedRecord };
                    for (const source of sources) delete next[source.id];
                    return next;
                });
            },
        });
        sources.forEach(source => source.shapeInstance.hide());
        setShapes(prev => {
            const next = { ...prev, [mergedRecord.id]: mergedRecord };
            for (const source of sources) delete next[source.id];
            return next;
        });
        setSelectedShapeIds([[mergedRecord.id, [], []]]);
    };

    const createShapes = (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType: OriginType = 'action', layerId?: string, allowAutoMerge: boolean = false) => {
        if (shapeObjArr.length === 0) return;
        if (shapeObjArr.length > 1 || !shapeObjArr[0].shapeClass.includes('selection')) {
            if (originType === 'action') {
                cleanRedoStack();
            }
            // Phase 1: All DOM mutations and side effects BEFORE setShapes.
            // React StrictMode double-invokes state setter callbacks in development,
            // so createSvgShape/addHoverListeners must NOT run inside setShapes.
            type PreparedShape = { finalInstance: SvgShape; shapeClass: string; id: ShapeId; label: string; origin?: ShapeOriginData; skeleton?: { path: Point[]; timestamps: number[] } };
            const preparedShapes: PreparedShape[] = [];
            const usedLabels = Object.values(shapesRef.current).map(s => s.label ?? '');
            for (const { shapeInstance, shapeClass, id, label, labelBase, origin, skeleton } of shapeObjArr) {
                if (!shapeInstance) continue;
                let finalInstance: SvgShape;
                if (typeof (shapeInstance as SvgPolygon).draw === 'function') {
                    const drawPoly = shapeInstance as SvgPolygon;
                    drawPoly.draw('done');
                    drawPoly.draw('stop');
                    const pts: Point[] = Array.from(drawPoly.node.points).map(p => [p.x, p.y] as Point);
                    const cssClasses = Array.from(drawPoly.node.classList);
                    // Use native DOM removal — svg.js remove() may silently fail after draw('stop')
                    // detaches the element from svg.js's internal parent tracking.
                    (drawPoly.node as unknown as Element).remove();
                    finalInstance = createSvgShape(getActiveContainer(), ringsFromExterior(pts), shapeClass === 'line-shape');
                    cssClasses.forEach(cls => (finalInstance.node as SVGElement).classList.add(cls));
                } else {
                    finalInstance = shapeInstance as SvgShape;
                }
                const currentId = id === '' ? Date.now().toString() : id;
                const autoLabel = label ?? nextShapeLabel(labelBase ?? toDefaultLabel(shapeClass), usedLabels);
                usedLabels.push(autoLabel);
                if (originType === 'action') {
                    addHoverListeners(finalInstance, currentId);
                } else {
                    finalInstance.show();
                }
                preparedShapes.push({ finalInstance, shapeClass, id: currentId, label: autoLabel, origin, skeleton });
            }
            sendSvgToBackend(preparedShapes.map(({ finalInstance, shapeClass, id, label }) => ({ shapeInstance: finalInstance, shapeClass, id, label })));
            // Phase 2: Pure state update — no DOM mutations or side effects.
            setShapes(prev => {
                const updatedShapes = { ...prev };
                for (const { finalInstance, shapeClass, id, label, origin, skeleton } of preparedShapes) {
                    updatedShapes[id] = {
                        id,
                        shapeClass,
                        shapeInstance: finalInstance,
                        label,
                        layerId: layerId ?? uniActiveIdRef.current,
                        ...(origin ? { origin } : {}),
                        ...(skeleton ? { skeleton } : {}),
                    };
                }
                return updatedShapes;
            });

            if (originType === 'action') {
                // Push preparedShapes (real generated ids + finalized instances), not the raw
                // input shapeObjArr — new shapes are created with id: '' and only get their
                // real id assigned above, so pushing the input verbatim breaks undo/redo lookup.
                const finalizedShapeObjArr: ShapeObjItem[] = preparedShapes.map(({ finalInstance, shapeClass, id, label, origin, skeleton }) => ({
                    shapeInstance: finalInstance, shapeClass, id, label, origin, skeleton,
                }));
                pushUndoableAction({
                    label: 'CREATE_SHAPES',
                    undo: () => deleteShapes(finalizedShapeObjArr.map(s => s.id), 'undo'),
                    // `e` is createShapes' own parameter, already in scope here — redoLast used to
                    // thread its own click/keyboard event through for this, but createShapes never
                    // actually reads `e` on this (non-selection) code path, so reusing the
                    // original triggering event is behaviorally identical.
                    redo: () => createShapes(e, finalizedShapeObjArr, 'redo'),
                    discard: () => discardCreatedShapes(finalizedShapeObjArr),
                });
                if (allowAutoMerge && autoMergeOnDrawRef.current && preparedShapes.length === 1 && preparedShapes[0].shapeClass === 'dumb-shape') {
                    const { finalInstance, id, label } = preparedShapes[0];
                    void tryAutoMergeNewShape({ id, label, layerId: layerId ?? uniActiveIdRef.current, shapeInstance: finalInstance });
                }
            }
            setCurrentShape(null);
        } else {
            const { shapeInstance, shapeClass: _shapeClass } = shapeObjArr[0];
            const drawPoly = shapeInstance as SvgPolygon;
            if (typeof drawPoly.draw === 'function') {
                drawPoly.draw('done');
                drawPoly.draw('stop');
            }
            // Selection shapes are not stored
            selectShapesLocally(e as MouseEvent, drawPoly);
            drawPoly.animate(300).opacity(0).after(() => drawPoly.remove());
        }
    };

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

    // Create/remove per-shapes-layer SVG groups as layers are added or deleted
    useEffect(() => {
        if (!drawInstance.current || !svgIsReady) return;
        const groups = shapeLayerGroupsRef.current;
        // Create groups for shapes layers that don't have one yet
        for (const layer of uniLayers) {
            if (layer.kind === 'shapes' && !groups.has(layer.id)) {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const g = (drawInstance.current as any).group();
                g.attr('id', `shapes-layer-${layer.id}`);
                g.node.classList.add('shapes-layer');
                g.node.style.setProperty('--layer-opacity', '1');
                groups.set(layer.id, g);
            }
        }
        // Remove groups for deleted layers
        const toDelete = [...groups.keys()].filter(id => !uniLayers.some(l => l.id === id));
        for (const id of toDelete) {
            groups.get(id).remove();
            groups.delete(id);
        }
    }, [uniLayers, svgIsReady]);

    // Sync layer color CSS variables to each shapes-layer SVG group
    useEffect(() => {
        const groups = shapeLayerGroupsRef.current;
        for (const layer of uniLayers) {
            if (layer.kind !== 'shapes') continue;
            const g = groups.get(layer.id);
            if (!g) continue;
            if (layer.color) {
                g.node.style.setProperty('--layer-color-dumb', layer.color);
                g.node.style.setProperty('--layer-color-smart', layer.color);
                g.node.style.setProperty('--layer-color-chain', layer.color);
            } else {
                g.node.style.removeProperty('--layer-color-dumb');
                g.node.style.removeProperty('--layer-color-smart');
                g.node.style.removeProperty('--layer-color-chain');
            }
            // --layer-opacity was hardcoded to '1' at group-creation time above with nothing
            // ever updating it afterward -- index.css already reads it everywhere
            // (fill-opacity: calc(0.5 * var(--layer-opacity, 1))), it just had no real control.
            g.node.style.setProperty('--layer-opacity', String(layer.opacity ?? 1));
        }
    }, [uniLayers]);

    // Sync visibility: add/remove 'hidden' class on shapes-layer SVG groups
    useEffect(() => {
        const groups = shapeLayerGroupsRef.current;
        for (const layer of uniLayers) {
            if (layer.kind !== 'shapes') continue;
            const g = groups.get(layer.id);
            if (!g) continue;
            if (layer.visible) g.removeClass('hidden'); else g.addClass('hidden');
        }
    }, [uniLayers]);

    // Mark the active shapes-layer group; block pointer events on inactive groups
    useEffect(() => {
        const groups = shapeLayerGroupsRef.current;
        groups.forEach((g, id) => {
            const isActive = id === uniActiveId;
            if (isActive) g.addClass('active-layer'); else g.removeClass('active-layer');
            g.node.style.pointerEvents = isActive ? '' : 'none';
        });
    }, [uniActiveId, svgIsReady]);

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
            if (hit) setHoveredShapeId(hit.id);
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
            selectShapes(e, [[hit.id, [], []]]);
        };

        svgEl.addEventListener('mouseover', handleOver);
        svgEl.addEventListener('mouseout', handleOut);
        svgEl.addEventListener('click', handleClick);
        return () => {
            svgEl.removeEventListener('mouseover', handleOver);
            svgEl.removeEventListener('mouseout', handleOut);
            svgEl.removeEventListener('click', handleClick);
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

    useEffect(() => {
        if (drawInstance.current) {
            const vbSize = 10000 / zoom;
            drawInstance.current.viewbox(
                viewBoxCenter.x - vbSize / 2,
                viewBoxCenter.y - vbSize / 2,
                vbSize,
                vbSize,
            );
        }
    }, [zoom, viewBoxCenter]);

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
    

    // Add color score result as a new image layer
    const addColorScoreLayer = useCallback((b64Image: string) => {
        // Capture source layer layout synchronously (before async image load)
        const srcLayout = (activeImageLayer && activeImageLayer.svgW)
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
                kind: 'image', id: imgUid(), name: 'Color Score', type: '1d',
                pixels, dataUrl: b64Image, ...layout,
                opacity: 0.8, rotation: 0, visible: true, collapsed: false,
            };
            setUniLayers(ls => [...ls, newLayer]);
            uniSetActive(newLayer.id);
            imgPushAction({ type: 'ADD', layer: newLayer });
        };
        img.src = b64Image;
    }, [activeImageLayer, viewBoxCenter, zoom, setUniLayers, uniSetActive, imgPushAction]);

    // Load image from URL into active image layer
    const imgLoadFromUrl = useCallback((url: string) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => uniLoadFromImageEl(img, viewBoxCenter.x, viewBoxCenter.y, zoom);
        img.onerror = () => alert('Could not load image — check the URL and CORS headers.');
        img.src = url.trim();
    }, [uniLoadFromImageEl, viewBoxCenter, zoom]);

    // Hover highlighting
    useEffect(() => {
        Object.entries(shapes).forEach(([_id, shape]) => {
            if (shape.shapeInstance) {
                try {
                    if (shape.id === hoveredShapeId) {
                        shape.shapeInstance.node.classList.add('hovered');
                    } else {
                        shape.shapeInstance.node.classList.remove('hovered');
                    }
                } catch (_err) {
                    console.warn("Konnte Stroke nicht anwenden für Shape:", shape.shapeInstance.node.classList);
                }
            }
        });
    }, [hoveredShapeId, shapes]);

    // Selection glow — shapes newly added to the selection (not ones that were already selected,
    // e.g. from a ctrl-click extending the selection or an unrelated re-render) get a one-shot
    // border-glow animation (.select-flash, ~1s, see selectFlash keyframes in index.css), then the
    // class is removed so it can play again next time that shape is newly selected. Deliberately
    // NOT cleaned up via the effect's own return function: this effect re-runs on every
    // selectedShapeIds change, and a cleanup tied to that would cancel an in-flight removal timer
    // the moment anything else touches the selection within that ~1s window, then (since that
    // later run typically finds no *newly* selected shapes) never reschedule it -- leaving the
    // class stuck on permanently. A bare fire-and-forget setTimeout has no such failure mode;
    // removing a class from an already-unmounted/removed node is a harmless no-op.
    const prevSelectedIdsRef = useRef<Set<ShapeId>>(new Set());
    useEffect(() => {
        const currentIds = new Set(selectedShapeIds.map(([id]) => id));
        const newlySelected = [...currentIds].filter(id => !prevSelectedIdsRef.current.has(id));
        prevSelectedIdsRef.current = currentIds;
        for (const id of newlySelected) {
            const node = shapesRef.current[id]?.shapeInstance.node as Element | undefined;
            if (!node) continue;
            node.classList.add('select-flash');
            setTimeout(() => node.classList.remove('select-flash'), 1000);
        }
    }, [selectedShapeIds]);

    // Visibility toggling
    useEffect(() => {
        Object.entries(shapes).forEach(([id, shape]) => {
            const hidden = hiddenShapeIds.has(id);
            const display = hidden ? 'none' : '';
            (shape.shapeInstance.node as SVGElement).style.display = display;
        });
    }, [hiddenShapeIds, shapes]);

    // Selected-shape z-order: promote each selected shape's own node to be the last child of the
    // SVG root, so it paints (and hit-tests) above the bbox overlay -- SVG has no z-index, paint
    // order is DOM order, and normally a shape lives inside its shapes-layer <g>, well before the
    // bbox overlay's own group (which is portaled straight into the SVG root). BoundingBoxOverlay
    // re-asserts ITSELF as the SVG root's last child in its own useLayoutEffect on every one of
    // its renders (no dependency array -- fires on unrelated re-renders too, e.g. hover), so
    // trying to win a "who's last" race from a separate, less-frequently-firing effect here is
    // fundamentally unreliable. Instead, the actual DOM move happens from INSIDE that same
    // effect via the onPromoteShapes callback below, guaranteed to run immediately after
    // BoundingBoxOverlay positions itself, every time -- no race. This function only does the
    // bookkeeping (recording each shape's original {parent, nextSibling} so deselecting can put
    // it back exactly where it came from) and the actual appendChild.
    const promotedShapeSlotsRef = useRef<Map<ShapeId, { parent: Node; nextSibling: Node | null }>>(new Map());
    const promoteSelectedShapes = useCallback((selectedIds: ShapeId[]) => {
        const svgRoot = drawInstance.current?.node as SVGSVGElement | undefined;
        if (!svgRoot) return;
        const slots = promotedShapeSlotsRef.current;
        for (const id of selectedIds) {
            const node = shapesRef.current[id]?.shapeInstance.node as Element | undefined;
            if (!node || !node.parentNode) continue;
            if (!slots.has(id) && node.parentNode !== svgRoot) {
                slots.set(id, { parent: node.parentNode, nextSibling: node.nextSibling });
            }
            if (svgRoot.lastElementChild !== node) svgRoot.appendChild(node);
        }
    }, []);

    // Restoration: whenever a shape drops OUT of the selection, put it back exactly where it was
    // (a regular useEffect is fine here -- unlike promotion, this only needs to happen once per
    // actual deselection, not race against anything that re-fires every render).
    useEffect(() => {
        const slots = promotedShapeSlotsRef.current;
        const selectedIds = new Set(selectedShapeIds.map(([id]) => id));
        for (const [id, slot] of [...slots.entries()]) {
            if (selectedIds.has(id)) continue;
            const node = shapesRef.current[id]?.shapeInstance.node as Element | undefined;
            if (node && node.parentNode) {
                slot.parent.insertBefore(node, slot.nextSibling);
            }
            slots.delete(id);
        }
    }, [selectedShapeIds]);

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

    // Turn off pointer-events when selected or when busy 
    useEffect(() => {
        if (svgIsReady && drawInstance.current) {
            // const interactable = (
            //     shapesInteractable && !(['freehand','click-poly','draw-brush', 'click-brush'].includes(shapeType))
            // )
            drawInstance.current.node.style.setProperty('pointer-events', shapesInteractable ? 'auto' : 'none');
        }
    }, [shapesInteractable, svgIsReady]);

    // Setup listeners to draw polygon by outline
    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea || !drawInstance.current) return;
        if (['pan', 
            'eraser', 
            'rectangle', 'circle', 'ellipse', 'square', 'triangle-eq', 'triangle-right',
            'draw-brush', 'click-brush'].includes(shapeType)) return;

            // Screen-space snap radius (px) for connecting a new Vector Path point to an existing
            // Vector Path's start/end point, so intentionally-connected paths share an exact
            // vertex instead of approximately overlapping. A plain O(n) scan over line-shape
            // endpoints -- fine for the number of shapes this app deals with, no spatial index
            // needed (unlike latticeCellIndex.ts's grid, which exists for much larger point sets).
            const VECTOR_PATH_SNAP_PX = 10;
            const isVectorPathTool = shapeType === 'vector-path' || shapeType === 'draw-vector-path';
            const snapToVectorPathEndpoint = (pt: Point, svgEl: SVGSVGElement): Point => {
                const ctm = svgEl.getScreenCTM();
                if (!ctm) return pt;
                // screen-units-per-svg-unit scale factor (this app's pan/zoom never rotates or
                // skews, so hypot(a,b) is the uniform scale) -- invert for svg-units-per-screen-px.
                const scale = Math.hypot(ctm.a, ctm.b) || 1;
                const thresholdSvg = VECTOR_PATH_SNAP_PX / scale;
                let closest: Point | null = null;
                let closestDist = thresholdSvg;
                for (const record of Object.values(shapesRef.current)) {
                    if (record.shapeClass !== 'line-shape') continue;
                    const exterior = record.shapeInstance.rings[0]?.exterior;
                    if (!exterior || exterior.length === 0) continue;
                    const endpoints = exterior.length > 1
                        ? [exterior[0], exterior[exterior.length - 1]]
                        : [exterior[0]];
                    for (const ep of endpoints) {
                        const d = Math.hypot(ep[0] - pt[0], ep[1] - pt[1]);
                        if (d < closestDist) { closestDist = d; closest = ep; }
                    }
                }
                return closest ?? pt;
            };
            const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            const raw: Point = [svgP.x, svgP.y];
            return isVectorPathTool ? snapToVectorPathEndpoint(raw, svgEl) : raw;
        };
        
        if (shapeType === 'click-only-selection') {
            const handleClick = (e: MouseEvent) => {
                if (draggingBodyRef.current || bboxDragRef.current) return;
                const target = e.target as Element;
                if (!(target instanceof SVGPathElement)) {
                    selectShapes(e, []);
                }
            };
            drawingArea.addEventListener('click', handleClick);
            return () => drawingArea.removeEventListener('click', handleClick);
        } 
        
        if (shapeType === 'click-poly' || shapeType === 'vector-path') {
            const isVectorPath = shapeType === 'vector-path';
            const minPoints = isVectorPath ? 2 : 3;
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];

            const handleClick = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                if (points.length === 0){
                    console.log("drawingArea", drawingArea)
                    drawingArea.style.setProperty('pointer-events', 'none');
                }

                console.log("Click for click-poly");
                points.push(getCoords(e));
                if (!poly) {
                    // A <polygon> always strokes an implicit closing segment back to the first
                    // point regardless of fill -- that's an SVG-spec behavior, not something
                    // fill:none suppresses. Vector Path must never visually close while drawing
                    // (matches the finalized open <path> it becomes on commit), so it uses a
                    // <polyline> instead, which never draws that closing segment.
                    poly = (isVectorPath
                        ? drawInstance.current!.polyline(points)
                        : drawInstance.current!.polygon(points)) as unknown as SvgPolygon;
                    poly.node.classList.add((substractMode || (splitPathMode && isVectorPath)) ? 'substract-shape' : toShapeClass(shapeType));
                    if (isVectorPath) {
                        poly.node.style.setProperty('fill', 'none');
                        poly.node.style.setProperty('stroke', 'red');
                        poly.node.style.setProperty('stroke-dasharray', '6 4');
                        poly.node.style.setProperty('stroke-width', '2');
                    }
                    console.log("new poly:", poly);
                }
                poly.plot(points);
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (!poly || draggingPoints.current) return;
                poly.plot([...points, getCoords(e)]);
            };

            const handleRightClick = (e: MouseEvent) => {
                if (points.length > 0) {
                    e.preventDefault();
                    if (points.length >= minPoints) {
                        if ((substractMode || splitPathMode) && isVectorPath) {
                            // Vector Path finalized in subtract or split-path mode: use it as a SPLIT cut
                            // (shapely.ops.split via /api/split-path) against every shape whose
                            // bounding box the path crosses, rather than leaving it as a plain
                            // decorative line-shape. Mirrors the bounding-box affected-shape scan
                            // performHoleSubtraction's callers use below.
                            const pathBounds = getPathBoundingBox(points);
                            const affectedShapeIds: ShapeId[] = [];
                            for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                                if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;
                                const shapeBounds = getShapeBoundingBox(shapeRecord.shapeInstance);
                                if (boundingBoxesIntersect(shapeBounds, pathBounds)) {
                                    affectedShapeIds.push(shapeId as ShapeId);
                                }
                            }
                            if (affectedShapeIds.length > 0) {
                                performPathSplit(affectedShapeIds, points);
                            }
                            fadeOutAndRemove(poly!.node as unknown as Element);
                        } else if (substractMode && !isVectorPath) {
                            const pathBounds = getPathBoundingBox(points);
                            const affectedShapeIds: ShapeId[] = [];
                            for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                                if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;
                                const shapeBounds = getShapeBoundingBox(shapeRecord.shapeInstance);
                                if (boundingBoxesIntersect(shapeBounds, pathBounds)) {
                                    affectedShapeIds.push(shapeId as ShapeId);
                                }
                            }
                            if (affectedShapeIds.length > 0) {
                                performHoleSubtraction(affectedShapeIds, points);
                            }
                            fadeOutAndRemove(poly!.node as unknown as Element);
                        } else {
                            if (!shapeType.includes('selection')) {
                                cleanRedoStack();
                            }
                            createShapes(e, [{ shapeInstance: poly!, shapeClass: toShapeClass(shapeType), id: '', labelBase: toDefaultLabel(shapeType) }], 'action', undefined, true);
                        }
                    }
                    if (!(substractMode || splitPathMode) || points.length < minPoints) stopDrawing(poly);
                    poly = null;
                    points = [];
                } else {
                    stopDrawing(poly);
                    poly = null;
                    points = [];
                }
                drawingArea.style.setProperty('pointer-events', shapesInteractable ? 'auto' : 'none');
            };

            drawingArea.addEventListener('click', handleClick);
            drawingArea.addEventListener('contextmenu', handleRightClick);
            drawingArea.addEventListener('mousemove', handleMouseMove);

            return () => {
                drawingArea.removeEventListener('click', handleClick);
                drawingArea.removeEventListener('contextmenu', handleRightClick);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
            };
        } else if (shapeType === 'draw-vector-path') {
            // Drag variant of Vector Path -- mousedown/mousemove/mouseup like Outline/Brush's
            // drag mode (per feedback: Vector Path shouldn't reinvent its own interaction model,
            // just adopt the same mousedown-drag-mouseup shape the other drag tools already use),
            // producing the same open, never-auto-closing <polyline> the click variant produces.
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];

            const handleMouseDown = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                points = [getCoords(e)];
                poly = drawInstance.current!.polyline(points) as unknown as SvgPolygon;
                poly.node.classList.add((substractMode || splitPathMode) ? 'substract-shape' : toShapeClass(shapeType));
                poly.node.style.setProperty('fill', 'none');
                poly.node.style.setProperty('stroke', 'red');
                poly.node.style.setProperty('stroke-dasharray', '6 4');
                poly.node.style.setProperty('stroke-width', '2');
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (!poly || points.length === 0 || draggingPoints.current) return;
                points.push(getCoords(e));
                poly.plot(points);
            };

            const handleMouseUp = (e: MouseEvent) => {
                if (!poly || points.length === 0) { poly = null; points = []; return; }
                if (points.length >= 2) {
                    if (substractMode || splitPathMode) {
                        // Drag-drawn Vector Path finalized in subtract or split-path mode -- same SPLIT-by-line
                        // behavior as the click-mode branch above, see performPathSplit.
                        const pathBounds = getPathBoundingBox(points);
                        const affectedShapeIds: ShapeId[] = [];
                        for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                            if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;
                            const shapeBounds = getShapeBoundingBox(shapeRecord.shapeInstance);
                            if (boundingBoxesIntersect(shapeBounds, pathBounds)) {
                                affectedShapeIds.push(shapeId as ShapeId);
                            }
                        }
                        if (affectedShapeIds.length > 0) {
                            performPathSplit(affectedShapeIds, points);
                        }
                        fadeOutAndRemove(poly.node as unknown as Element);
                    } else {
                        if (!shapeType.includes('selection')) cleanRedoStack();
                        createShapes(e, [{ shapeInstance: poly, shapeClass: toShapeClass(shapeType), id: '', labelBase: toDefaultLabel(shapeType) }], 'action', undefined, true);
                    }
                } else {
                    stopDrawing(poly);
                }
                poly = null;
                points = [];
            };

            drawingArea.addEventListener('mousedown', handleMouseDown);
            drawingArea.addEventListener('mousemove', handleMouseMove);
            window.addEventListener('mouseup', handleMouseUp);

            return () => {
                drawingArea.removeEventListener('mousedown', handleMouseDown);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
                window.removeEventListener('mouseup', handleMouseUp);
            };
        } else {
            const timestamp = { t0: 0 };
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];
            let anchor: Point | null = null;
            const isRectSelection = shapeType === 'rectangle-selection';

            const handleMouseDown = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                if (e.target instanceof Element && e.target.tagName === 'circle' && e.target.parentElement?.classList.contains('shape-points')) return;
                // Skip the whole bbox/transform-handle overlay (corner handles, rotate/skew/
                // buffer handles, pivot markers) — narrower than this before (only checked
                // .bbox-handle), which let clicks on the newer transform/pivot handles fall
                // through and start a phantom selection-rectangle drag underneath them.
                if (e.target instanceof Element && e.target.closest('.selected-shapes-bbox')) return;
                // Let body-drag take over when clicking on a selected shape
                if (e.target instanceof SVGPathElement && selectedShapeIdsRef.current.some(([id]) => (shapesRef.current[id]?.shapeInstance?.node as unknown as Element) === e.target)) return;
                e.preventDefault();
                e.stopPropagation();
                anchor = getCoords(e);
                points = [anchor];
                poly = drawInstance.current!.polygon(points) as unknown as SvgPolygon;
                // Substract mode only applies to actual drawing tools — a selection tool
                // (rectangle-selection/freehand-selection) shares this handler but must always
                // behave like plain "Add" mode: drag to select, never subtract.
                const className = (substractMode && !shapeType.includes('selection')) ? 'substract-shape' : toShapeClass(shapeType);
                poly.node.classList.add(className);
                timestamp.t0 = Date.now();
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (!poly || points.length === 0 || draggingPoints.current) return;
                if (isRectSelection && anchor) {
                    const [cx, cy] = getCoords(e);
                    points = [anchor, [cx, anchor[1]], [cx, cy], [anchor[0], cy]];
                } else {
                    points.push(getCoords(e));
                }
                poly.plot(points);
            };

            const handleMouseUp = (e: MouseEvent) => {
                if (!poly || points.length === 0 || draggingPoints.current) return;
                console.log("Time elapsed:", Date.now() - timestamp.t0, "Points drawn:", points.length);
                poly.draw('done');
                poly.draw('stop');
                // svg.draw.js's 'done'/'stop' finalize step reconciles the polygon against its
                // own internal point-tracking, which was never updated by our manual poly.plot()
                // calls above (we drive this tool's points ourselves, bypassing the plugin's
                // normal add-point flow) — that mismatch silently drops the last plotted point
                // (e.g. a rectangle selection ends up a 3-point triangle missing one corner,
                // undercovering the intended selection area). Re-plot from our own `points` to
                // guarantee the DOM stays in sync with what we actually drew.
                poly.plot(points);
                // "Was this just a click, not a real drag" heuristic: for freehand tracing,
                // points.length grows with drag distance/duration, so a low count means a tap.
                // rectangle-selection always plots exactly 4 corner points regardless of drag
                // distance, so points.length is useless there — use the actual diagonal drag
                // distance instead, otherwise a fast-but-real rectangle drag gets discarded as
                // an accidental click and the selection silently does nothing.
                // A genuine zero-movement click (mousedown+mouseup with no mousemove between --
                // Playwright's page.mouse.click() does exactly this, and a real fast click can
                // too) never gets past its initial single-point `points = [anchor]` from
                // handleMouseDown, since only handleMouseMove expands it to the 4-corner array.
                // points[2] was assumed to always exist for isRectSelection and crashed with an
                // uncaught TypeError otherwise, aborting this handler (including the deselect
                // logic below) before it could run.
                const isTrivialClick = Date.now() - timestamp.t0 < 300 && (isRectSelection
                    ? points.length < 4 || Math.hypot(points[2][0] - points[0][0], points[2][1] - points[0][1]) < 5
                    : points.length < 10);
                if (isTrivialClick) {
                    (poly.node as unknown as Element).remove();
                    // Roadmap 2.14: a trivial click (no real drag) with a selection tool active
                    // should clear the current selection when it didn't land on a shape --
                    // previously this branch just discarded the temp drag-preview shape and did
                    // nothing else, so the selection silently never cleared for
                    // rectangle-selection/freehand-selection (click-only-selection had its own
                    // separate handler that already did this correctly).
                    if (shapeType.includes('selection')) {
                        let el: Element | null = e.target as Element;
                        let hitId: ShapeId | null = null;
                        while (el && el !== drawingArea) {
                            const id = elementToShapeIdRef.current.get(el);
                            if (id) { hitId = id; break; }
                            el = el.parentElement;
                        }
                        if (!hitId) selectShapes(e, []);
                    }
                } else {
                    // Handle substract mode (Substract Polygon) — never for a selection tool,
                    // see the matching guard in handleMouseDown above.
                    if (substractMode && !shapeType.includes('selection')) {
                        const affectedShapeIds: ShapeId[] = [];
                        const pathBounds = getPathBoundingBox(points);

                        for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                            if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;
                            const shapeBounds = getShapeBoundingBox(shapeRecord.shapeInstance);
                            if (boundingBoxesIntersect(shapeBounds, pathBounds)) {
                                affectedShapeIds.push(shapeId as ShapeId);
                            }
                        }

                        if (affectedShapeIds.length > 0) {
                            performHoleSubtraction(affectedShapeIds, points);
                        }

                        fadeOutAndRemove(poly.node as unknown as Element);
                    } else {
                        // Normal shape creation for freehand and other modes
                        console.log("create freehand shape");
                        createShapes(e, [{ shapeInstance: poly, shapeClass: toShapeClass(shapeType), id: '', labelBase: toDefaultLabel(shapeType) }], 'action', undefined, true);
                    }
                }
                poly = null;
                points = [];
            };

            drawingArea.addEventListener('mousedown', handleMouseDown);
            drawingArea.addEventListener('mousemove', handleMouseMove);
            // mouseup must be caught on window, not drawingArea: if the button is released
            // after the cursor has left the canvas (e.g. a fast drag past its edge), an element-
            // scoped listener never fires, so `poly`/`points` never reset — the in-progress
            // selection rectangle is then abandoned mid-drag and any later mousemove over the
            // canvas (even with the button up, since handleMouseMove never checks e.buttons)
            // keeps dragging it around forever with no way to finalize or clean it up.
            window.addEventListener('mouseup', handleMouseUp);

            return () => {
                drawingArea.removeEventListener('mousedown', handleMouseDown);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
                window.removeEventListener('mouseup', handleMouseUp);
            };
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [shapeType, drawInstance, substractMode, splitPathMode, shapesInteractable]);

    // Setup listeners to draw simple shapes
    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea || !drawInstance.current) return;
        if (shapeType !== 'rectangle' && shapeType !== 'circle' && shapeType !== 'ellipse' && shapeType !== 'square' && shapeType !== 'triangle-eq' && shapeType !== 'triangle-right') return;

        const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            return [svgP.x, svgP.y];
        };
        const isDumb = (shapeType === 'circle' || shapeType === 'ellipse' || shapeType === 'square' || shapeType === 'triangle-eq' || shapeType === 'triangle-right');
        let poly: SvgPolygon | null = null;
        let anchorVisual: any = null; 
        let anchorLine: any = null; // Hilfslinie
        let anchor_x: number | null = null;
        let anchor_y: number | null = null;
        const timestamp = { t0: 0 };

        const getBoundaryShapePoints = (kind: DumbShapeKind, x1: number, y1: number, x2: number, y2: number): Point[] => {
            if (kind === 'circle' || kind === 'ellipse') {
                const centerX = (x1 + x2) / 2;
                const centerY = (y1 + y2) / 2;
                let rx = Math.abs(x2 - x1) / 2;
                let ry = Math.abs(y2 - y1) / 2;
                if (kind === 'circle') {
                    const radius = Math.sqrt(Math.pow(x2 - x1, 2) + Math.pow(y2 - y1, 2)) / 2;
                    rx = radius; ry = radius;
                }
                return dumbShapePoints(kind, centerX - rx, centerY - ry, centerX + rx, centerY + ry, nSegmentsDump, rotationDumb);
            }
            return dumbShapePoints(kind, x1, y1, x2, y2, nSegmentsDump, rotationDumb);
        };

        const handleMouseDown = (e: MouseEvent) => {
            if (isPanning || draggingBodyRef.current || e.button !== 0) return;
            // Never had a target-based guard here (unlike the freehand/selection tool's own
            // handleMouseDown) — clicking anywhere on the bbox/transform-handle overlay (corner
            // handles, rotate/skew/buffer handles, pivot markers) while a dumb-shape tool is
            // active fell through to here and started a phantom shape draw at that point,
            // discovered while debugging the rotate/skew pivot-marker drag misbehaving.
            if (e.target instanceof Element && e.target.closest('.selected-shapes-bbox')) return;
            drawingArea.style.setProperty('pointer-events', 'none');

            const [x, y] = getCoords(e);
            anchor_x = x;
            anchor_y = y;
            timestamp.t0 = Date.now();

            if (shapeType === 'circle' || shapeType === 'ellipse') {
                // Hilfslinie erstellen
                anchorLine = drawInstance.current!.line(x, y, x, y)
                    .addClass('circle-anchor');
                
                // Ankerpunkt erstellen
                anchorVisual = drawInstance.current!.circle(64)
                    .center(x, y)
                    .addClass('circle-anchor');

                // Sicherstellen, dass sie ganz oben liegen
                anchorLine.front();
                anchorVisual.front();
            }

            poly = drawInstance.current!.polygon([]) as unknown as SvgPolygon;
            poly.node.classList.add(substractMode ? 'substract-shape' : toShapeClass(shapeType));
        };

        const handleMouseMove = (e: MouseEvent) => {
            if (!poly || anchor_x === null || anchor_y === null || draggingPoints.current) return;
            const [cx, cy] = getCoords(e);
            
            if (shapeType === 'circle' || shapeType === 'ellipse') {
                poly.plot(getBoundaryShapePoints(shapeType as DumbShapeKind, anchor_x, anchor_y, cx, cy));
                
                // Linie und Punkt aktualisieren
                if (anchorLine) anchorLine.plot(anchor_x, anchor_y, cx, cy);
                if (anchorVisual) anchorVisual.front(); // Immer im Vordergrund halten
            } else if (isDumb) {
                poly.plot(dumbShapePoints(shapeType as DumbShapeKind, anchor_x, anchor_y, cx, cy, nSegmentsDump, rotationDumb));
            } else {
                poly.plot([[anchor_x, anchor_y], [cx, anchor_y], [cx, cy], [anchor_x, cy]]);
            }
        };

        const handleMouseUp = (e: MouseEvent) => {
            drawingArea.style.setProperty('pointer-events', shapesInteractable ? 'auto' : 'none');
            if (!poly || anchor_x === null || anchor_y === null) return;
            
            if (anchorVisual) { anchorVisual.remove(); anchorVisual = null; }
            if (anchorLine) { anchorLine.remove(); anchorLine = null; }

            const [cx, cy] = getCoords(e);
            if (Date.now() - timestamp.t0 < 250) {
                poly.remove();
            } else {
                // 1. Punkte wie gewohnt generieren
                let finalPoints = (shapeType === 'circle' || shapeType === 'ellipse' || shapeType == 'rectangle')
                    ? getBoundaryShapePoints(shapeType as DumbShapeKind, anchor_x, anchor_y, cx, cy)
                    : (isDumb ? dumbShapePoints(shapeType as DumbShapeKind, anchor_x, anchor_y, cx, cy, nSegmentsDump, rotationDumb)
                            : [[anchor_x, anchor_y], [cx, anchor_y], [cx, cy], [anchor_x, cy]]);
                
                // 2. WORKAROUND: Den letzten Punkt kopieren und ganz vorne einfügen
                // Dadurch hat ein Dreieck nun 4 Punkte [P3, P1, P2, P3]
                if (finalPoints.length > 2 && (shapeType === 'circle' || shapeType === 'ellipse')) {
                    const lastPoint = finalPoints[finalPoints.length - 1];
                    finalPoints = [[lastPoint[0], lastPoint[1]], ...finalPoints];
                }

                // 3. Das Polygon mit der neuen Punktliste aktualisieren
                poly.plot(finalPoints as any);

                if (substractMode) {
                    // Perform subtraction (mirrors freehand/line-tool subtract-mode logic)
                    const pathBounds = getPathBoundingBox(finalPoints as Point[]);
                    const affectedShapeIds: ShapeId[] = [];
                    for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                        if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;
                        const shapeBounds = getShapeBoundingBox(shapeRecord.shapeInstance);
                        if (boundingBoxesIntersect(shapeBounds, pathBounds)) {
                            affectedShapeIds.push(shapeId as ShapeId);
                        }
                    }
                    if (affectedShapeIds.length > 0) {
                        performHoleSubtraction(affectedShapeIds, finalPoints as Point[]);
                    }

                    fadeOutAndRemove(poly.node as unknown as Element);
                } else {
                    console.log("Punkte nach Workaround (Anzahl):", finalPoints.length);

                    // 4. Übergabe an createShapes
                    createShapes(e, [{
                        shapeInstance: poly,
                        shapeClass: toShapeClass(shapeType),
                        id: '',
                        labelBase: toDefaultLabel(shapeType)
                    }], 'action', undefined, true);
                }
            }
            poly = null; anchor_x = null; anchor_y = null;
        };



        drawingArea.addEventListener('mousedown', handleMouseDown);
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);

        return () => {
            drawingArea.removeEventListener('mousedown', handleMouseDown);
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
            if (anchorVisual) anchorVisual.remove();
            if (anchorLine) anchorLine.remove();
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [shapeType, drawInstance, substractMode, nSegmentsDump, rotationDumb]);

    // Setup listeners to draw lines
    useEffect(() => {
        if (shapeType !== 'draw-brush' && shapeType !== 'click-brush') return;
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea || !drawInstance.current) return;

        // --- States für diesen Effekt ---
        let previewPath: any = null;
        let tipPreviewCursor: any = null;
        let points: Point[] = [];
        let timestamps: number[] = [];
        let t0 = 0;

        // --- Hilfsfunktionen ---
        const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX; pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            return [svgP.x, svgP.y];
        };

        // --- Cursor & Preview Update ---
        const handleMouseMove = (e: MouseEvent) => {
            const pt = getCoords(e);
            const opts = linePenOptionsRef.current;
            const { tipPoints } = getPreparedTip(opts, tipCacheRef);

            // Gelber Cursor
            if (!tipPreviewCursor) {
                // TODO move the styling in index.css
                tipPreviewCursor = drawInstance.current!.polygon(tipPoints).fill('rgba(255, 255, 0, 0.5)').stroke({ color: '#ffd700', width: 1 }).attr('style', 'pointer-events: none');
            }
            tipPreviewCursor.plot(tipPoints.map(([tx, ty]) => [pt[0] + tx, pt[1] + ty])).front();

            // Zeichnungs-Vorschau
            if (previewPath && points.length > 0) {
                const currentPts = (shapeType === 'click-brush') ? [...points, pt] : points;
                const poly = drawStyledLine(currentPts, timestamps, opts, tipCacheRef);
                const validPolys = poly.filter(p => p.length >= 3);
                if (validPolys.length > 0) {
                    const d = validPolys.map(p => `M ${p.map(([x, y]) => `${x},${y}`).join(' L ')} Z`).join(' ');
                    previewPath.attr('d', d);
                }
            }
            
            if (shapeType === 'draw-brush' && previewPath) {
                const last = points[points.length - 1];
                if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) > 3) {
                    points.push(pt);
                    timestamps.push(Date.now() - t0);
                }
            }
        };

        const handleMouseDown = (e: MouseEvent) => {
            if (shapeType !== 'draw-brush' || e.button !== 0 || isPanning) return;
            console.log("Start drawing line.");
            drawingArea.style.setProperty('pointer-events', 'none');

            t0 = Date.now();
            points = [getCoords(e)];
            timestamps = [0];
            previewPath = drawInstance.current!.path("").addClass(substractMode ? 'substract-shape line-preview' : 'line-preview').opacity(0.6).attr('style', 'pointer-events: none');
        };

        const handleClick = (e: MouseEvent) => {
            if (shapeType !== 'click-brush' || e.button !== 0 || isPanning) return;
            if (points.length === 0) {
                drawingArea.style.setProperty('pointer-events', 'none');
                t0 = Date.now();
                previewPath = drawInstance.current!.path("").addClass(substractMode ? 'substract-shape  line-preview' : 'line-preview').opacity(0.6).attr('style', 'pointer-events: none');
            }
            points.push(getCoords(e));
            timestamps.push(Date.now() - t0);
        };
        
        const finishDrawing = async (e: MouseEvent, pts: Point[], ts: number[], startT: number, preview: any) => {
            console.log("finish-drawing.")
            drawingArea.style.setProperty('pointer-events', shapesInteractable ? 'auto' : 'none');
            const polyPts = drawStyledLine(pts, ts, linePenOptionsRef.current, tipCacheRef);
            console.log("polyPts",polyPts)

            // what does this next line try to prevent?
            if (!polyPts.some(p => p.length >= 3)) { 
                console.log("Not enough points to create a valid line.");
                preview?.remove(); return; 
            }
            const opts = linePenOptionsRef.current;
            console.log("linePenOptionsRef.current",linePenOptionsRef.current)
            let rings: ShapeRings = polyPts.map(pts => ({ exterior: pts, holes: [] as Point[][] }));
            console.log("rings", rings)
            if (opts.smoothOnCreate) {
                try {
                    const width = opts.penScaleX * 2;
                    const res = await perfFetch('draw-brush', '/api/line/post-process', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            rings: rings.map(r => [r.exterior, ...r.holes]),
                            smooth: linePenOptions.smoothOnCreate,
                            simplify_tolerance: (opts.smoothSimplifyTolerance / 100) * width,
                            buffer_distance: (opts.smoothBufferDistance / 100) * width,
                            pen_scale_y: opts.penScaleX * (opts.penScaleYPercent / 100), tip_rotation: opts.tipRotation,
                        }),
                    });
                    if (res.ok) {
                        const data = await res.json();
                        console.log("line-data",data)
                        if (data.polygons?.length > 0) {
                            rings = backendPolygonsToRings(data.polygons);
                            console.log("line-rings",rings)
                        }
                    }
                } catch {
                    // Smoothing fetch failed — fall back to the un-smoothed rings already computed above.
                }
            }

            preview?.remove();
            
            // SUBTRACT MODE LOGIC
            if (substractMode) {
                const pathBounds = getPathBoundingBox(polyPts.flat());
                const affectedIds = Object.entries(shapesRef.current)
                    .filter(([id, rec]) => !isShapeExemptFromSubtractErase(id as ShapeId, rec) && boundingBoxesIntersect(getShapeBoundingBox(rec.shapeInstance), pathBounds))
                    .map(([id]) => id as ShapeId);
                if (affectedIds.length > 0) performHoleSubtraction(affectedIds, polyPts.flat());
            } else {
                const svgShape = createSvgShape(getActiveContainer(), rings);
                const node = svgShape.node as SVGElement;
                node.setAttribute('fill', (opts as any).color || '#555');
                node.setAttribute('fill-rule', 'nonzero');
                node.classList.add('dumb-shape');
                createShapes(e, [{ shapeInstance: svgShape, shapeClass: 'dumb-shape', id: '', labelBase: 'Line', skeleton: { path: pts, timestamps: ts }, origin: { type: 'line', lineParams: { ...opts } } }], 'action', undefined, true);
            }
        };

        const handleFinish = (e: MouseEvent) => {
            console.log('handle-finish.')
            if (!previewPath) return;
            const p = [...points], t = [...timestamps], start = t0, prev = previewPath;
            previewPath = null; points = []; timestamps = [];
            console.log("preview existed")
            finishDrawing(e, p, t, start, prev);
        };

        // --- Event Listeners ---
        drawingArea.addEventListener('mousedown', handleMouseDown);
        drawingArea.addEventListener('click', handleClick);
        window.addEventListener('mousemove', handleMouseMove);
        const handleMouseUp = (e: MouseEvent) => { if (shapeType === 'draw-brush') handleFinish(e); };
        const handleContextMenu = (e: MouseEvent) => { e.preventDefault(); if (shapeType === 'click-brush') handleFinish(e); };
        window.addEventListener('mouseup', handleMouseUp);
        drawingArea.addEventListener('contextmenu', handleContextMenu);

        return () => {
            drawingArea.removeEventListener('mousedown', handleMouseDown);
            drawingArea.removeEventListener('click', handleClick);
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
            drawingArea.removeEventListener('contextmenu', handleContextMenu);
            if (tipPreviewCursor) tipPreviewCursor.remove();
            if (previewPath) previewPath.remove();
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [shapeType, isPanning, substractMode, linePenOptions, shapesInteractable]);

    // handle drag
    useEffect(() => {
        if (selectedShapeIds.length === 0) return;
        if (!shapesInteractable) return;
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea) return;

        const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            return [svgP.x, svgP.y];
        };

        const lastCoords: [number | null, number | null] = [null, null];

        const handleMouseDown = (e: MouseEvent) => {
            const target = e.target as Element;
            if (target instanceof SVGCircleElement && target.classList.contains('selected-vertex')) {
                e.preventDefault();
                // Save pre-drag snapshot for state finalization
                preVertexDragSnapshotRef.current = {};
                for (const [shapeId, , ptids] of selectedShapeIdsRef.current) {
                    if (ptids.length === 0) continue;
                    const shape = shapesRef.current[shapeId];
                    if (shape) {
                        preVertexDragSnapshotRef.current[shapeId] = cloneRings(shape.shapeInstance.rings);
                    }
                }
                const [startX, startY] = getCoords(e);
                lastCoords[0] = startX;
                lastCoords[1] = startY;
                draggingPoints.current = true;
            } else if (e.target instanceof SVGPathElement) {
                // Body drag: detect via elementToShapeIdRef
                const targetId = elementToShapeIdRef.current.get(e.target as object);
                const isSelected = targetId !== undefined && selectedShapeIds.some(([id]) => id === targetId);
                if (isSelected) {
                    e.preventDefault();
                    draggingBodyRef.current = true;
                    lastBodyCoordsRef.current = getCoords(e);
                    bodyDragOriginalRingsRef.current = {};
                    for (const [shapeId] of selectedShapeIds) {
                        const shape = shapesRef.current[shapeId];
                        if (shape) bodyDragOriginalRingsRef.current[shapeId] = cloneRings(shape.shapeInstance.rings);
                    }
                }
            }
        };

        /** Screen-space buffer-handle drag distance converted to SVG units, via the same
         *  getScreenCTM().inverse() mapping processTransformDrag/the mouseup finalize both need —
         *  correct regardless of zoom/pan. Dragging up = positive (outward) buffer. */
        const computeBufferDragDistance = (drag: { startX: number; startY: number }, curClientX: number, curClientY: number): number => {
            const svgEl = drawInstance.current?.node as SVGSVGElement;
            const ctm = svgEl?.getScreenCTM();
            if (!ctm) return 0;
            const inv = ctm.inverse();
            const toSvgPt = (clientX: number, clientY: number) => {
                const pt = svgEl.createSVGPoint();
                pt.x = clientX; pt.y = clientY;
                return pt.matrixTransform(inv);
            };
            const start = toSvgPt(drag.startX, drag.startY);
            const end = toSvgPt(curClientX, curClientY);
            return start.y - end.y;
        };

        // Throttles the periodic buffer-preview backend call (roundtrip cost means this can't run
        // every mousemove/rAF frame like rotate/skew's live .plot() does) — at most once every
        // 200ms, and never a second request while one's still in flight.
        let bufferPreviewInFlight = false;
        let bufferPreviewLastFetchTime = 0;
        const maybeFetchBufferPreview = (distance: number) => {
            if (Math.abs(distance) < 0.5) { setGhostPolygons(null); setBboxDragPreview(null); return; }
            const now = performance.now();
            if (bufferPreviewInFlight || now - bufferPreviewLastFetchTime < 200) return;
            bufferPreviewLastFetchTime = now;
            bufferPreviewInFlight = true;
            const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapesRef.current);
            const shapesData = ids.map(id => ({
                id, rings: shapesRef.current[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]),
            }));
            fetch('/api/shapes/transform', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'buffer', shapes: shapesData, kwargs: { distance } }),
            })
                .then(r => r.json())
                .then((data: { shapes?: { id: string; polygons: number[][][][] }[] }) => {
                    // Drag may have ended (or moved past the throttle window) while this was in
                    // flight — only apply if a buffer drag is still actually in progress.
                    if (!transformDragRef.current || transformDragRef.current.kind !== 'buffer') return;
                    const allPolys = (data.shapes ?? []).flatMap(s => s.polygons ?? []);
                    setGhostPolygons(allPolys.length ? allPolys : null);
                    if (allPolys.length === 0) { setBboxDragPreview(null); return; }
                    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                    for (const poly of allPolys) for (const ring of poly) for (const [x, y] of ring) {
                        if (x < minX) minX = x; if (x > maxX) maxX = x;
                        if (y < minY) minY = y; if (y > maxY) maxY = y;
                    }
                    if (minX !== Infinity) setBboxDragPreview({ minX, maxX, minY, maxY });
                })
                // Deliberately not surfaced via setApiError: this fires on every drag-throttle
                // tick during a live buffer-handle drag (up to 5x/sec), not a discrete user action —
                // a transient failure just means the ghost preview doesn't update for that tick;
                // the drag itself isn't blocked and the next tick retries.
                .catch(err => console.error('Buffer preview failed:', err))
                .finally(() => { bufferPreviewInFlight = false; });
        };

        /** Per-shape centroid of a ShapeRings — used as the rotate/skew pivot. */
        const ringsCentroid = (rings: ShapeRings): [number, number] => {
            const pts = rings.flatMap(r => r.exterior);
            if (pts.length === 0) return [0, 0];
            const cx = pts.reduce((s, [x]) => s + x, 0) / pts.length;
            const cy = pts.reduce((s, [, y]) => s + y, 0) / pts.length;
            return [cx, cy];
        };

        const processTransformDrag = (e: MouseEvent) => {
            const drag = transformDragRef.current;
            if (!drag) return;
            if (drag.kind === 'buffer') {
                // No live .plot() preview (that's rotate/skew below) — a periodic (throttled)
                // backend round-trip instead, rendered via the shared ghost-overlay mechanism.
                // The shape itself is only actually mutated once, on mouseup.
                maybeFetchBufferPreview(computeBufferDragDistance(drag, e.clientX, e.clientY));
                return;
            }
            const svgEl = drawInstance.current?.node as SVGSVGElement;
            if (!svgEl) return;
            const ctm = svgEl.getScreenCTM();
            if (!ctm) return;
            const inv = ctm.inverse();
            const toSvg = (clientX: number, clientY: number) => {
                const pt = svgEl.createSVGPoint();
                pt.x = clientX; pt.y = clientY;
                return pt.matrixTransform(inv);
            };
            const start = toSvg(drag.startX, drag.startY);
            const cur = toSvg(e.clientX, e.clientY);

            // Live "turn-knob" feedback: the handle itself spins/tilts around its pivot in step
            // with the drag (on top of the shape already rotating/skewing live), set below and
            // applied to .transform-handle-inner after updateBboxOverlayDom. Cleared on mouseup.
            let handleTurnDeg: number | null = null;
            let turnPivot: [number, number] | null = null;

            if (drag.kind === 'rotate') {
                // Angle delta measured from the shared bbox center (where the handle is drawn).
                // The pivot each shape actually rotates AROUND respects rotCenterMode — same
                // resolution the props-panel Rotate button uses (handleRotateSelected) — so the
                // on-canvas handle and the PROPS rotate stay consistent. 'group' shares one pivot
                // (the selection's combined centroid) across every shape; 'shape' (the default)
                // and any unrecognized mode fall back to each shape's own centroid, unchanged
                // from before this mode-awareness was added.
                const startAngle = Math.atan2(start.y - drag.centerY, start.x - drag.centerX);
                const curAngle = Math.atan2(cur.y - drag.centerY, cur.x - drag.centerX);
                const deltaDeg = ((curAngle - startAngle) * 180) / Math.PI;
                const mode = rotCenterModeRef.current;
                const ids = selectedShapeIds.map(([id]) => id).filter(id => transformOriginalRingsRef.current[id]);
                let groupPivot: [number, number] | null = null;
                if (mode === 'group' && ids.length > 1) {
                    const allPts = ids.flatMap(id => allExteriorPoints(transformOriginalRingsRef.current[id]));
                    if (allPts.length > 0) {
                        groupPivot = [
                            allPts.reduce((s, [x]) => s + x, 0) / allPts.length,
                            allPts.reduce((s, [, y]) => s + y, 0) / allPts.length,
                        ];
                    }
                }
                for (const shapeId of ids) {
                    const original = transformOriginalRingsRef.current[shapeId];
                    const shape = shapesRef.current[shapeId];
                    if (!original || !shape) continue;
                    let cx: number, cy: number;
                    if (groupPivot) {
                        [cx, cy] = groupPivot;
                    } else if (mode === 'origin') {
                        [cx, cy] = [0, 0];
                    } else if (mode === 'custom') {
                        [cx, cy] = customRotCenterRef.current;
                    } else if (mode === 'bottom-left' || mode === 'bottom-right' || mode === 'top-left' || mode === 'top-right') {
                        [cx, cy] = getOriginForPoints(allExteriorPoints(original), mode);
                    } else {
                        [cx, cy] = ringsCentroid(original);
                    }
                    const newRings: ShapeRings = original.map(r => ({
                        exterior: rotatePointsAround(r.exterior, deltaDeg, cx, cy),
                        holes: r.holes.map(h => rotatePointsAround(h, deltaDeg, cx, cy)),
                    }));
                    shape.shapeInstance.plot(newRings);
                }
                handleTurnDeg = deltaDeg;
                turnPivot = groupPivot ?? resolvedRotatePivotRef.current ?? [drag.centerX, drag.centerY];
            } else if (drag.kind === 'skew') {
                // Horizontal drag distance -> skew angle (deg), clamped to a sane range. Shears
                // around one shared pivot Y for the whole selection (resolvedSkewPivot — the
                // draggable marker's position, defaulting to the selection's combined centroid),
                // not each shape's own center, so multi-select skews as a single rigid group.
                const dx = cur.x - start.x;
                const skewDeg = Math.max(-80, Math.min(80, dx * 0.15));
                const tanX = Math.tan((skewDeg * Math.PI) / 180);
                const cy = resolvedSkewPivotRef.current ? resolvedSkewPivotRef.current[1] : drag.centerY;
                for (const [shapeId] of selectedShapeIds) {
                    const original = transformOriginalRingsRef.current[shapeId];
                    const shape = shapesRef.current[shapeId];
                    if (!original || !shape) continue;
                    const skewPts = (pts: Point[]) => pts.map(([x, y]) => [x + tanX * (y - cy), y] as Point);
                    const newRings: ShapeRings = original.map(r => ({
                        exterior: skewPts(r.exterior),
                        holes: r.holes.map(skewPts),
                    }));
                    shape.shapeInstance.plot(newRings);
                }
                // Negated: the skew handle sits BELOW the pivot (handleBottomY > pivot Y), and
                // SVG's rotate() is clockwise-positive, which swings a below-pivot point LEFT for
                // a positive angle — the opposite of the shape's own shear, where points below the
                // pivot move RIGHT for skewDeg > 0 (x' = x + tanX*(y-cy)). Negating makes the
                // handle track the same direction as the part of the shape nearest to it.
                handleTurnDeg = -skewDeg;
                turnPivot = resolvedSkewPivotRef.current ?? [drag.centerX, drag.centerY];
            }

            // Recompute the bbox from the just-applied live-preview geometry and push it straight
            // into the overlay's SVG attributes (bypassing setState/React entirely, same as the
            // shape's own .plot() calls above) so the handles follow the shape instead of staying
            // frozen. A React re-render per animation frame here was tried first and made the
            // whole (huge, ~5000-line) P_Shapes tree re-render on every mousemove during a drag,
            // which was slow enough to make the browser stop responding to further input mid-drag.
            let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
            for (const [shapeId] of selectedShapeIds) {
                const shape = shapesRef.current[shapeId];
                if (!shape) continue;
                for (const [x, y] of allExteriorPoints(shape.shapeInstance.rings)) {
                    pMinX = Math.min(pMinX, x); pMaxX = Math.max(pMaxX, x);
                    pMinY = Math.min(pMinY, y); pMaxY = Math.max(pMaxY, y);
                }
            }
            if (pMinX !== Infinity) updateBboxOverlayDom(svgEl, pMinX, pMaxX, pMinY, pMaxY);

            // Spin the handle itself around its pivot in step with the drag ("turn-knob" feedback,
            // requested on top of the shape already rotating/skewing live above). Applied to the
            // stick+hit-circle+symbol sub-group only — the pivot-line/marker are separate siblings
            // and must stay untouched, the pivot itself doesn't move just because the amount handle
            // is being dragged. Cleared on mouseup (see the drag-finalize handler).
            if (handleTurnDeg !== null && turnPivot) {
                const inner = svgEl.querySelector(`.transform-handle.${drag.kind} .transform-handle-inner`);
                inner?.setAttribute('transform', `rotate(${handleTurnDeg} ${turnPivot[0]} ${turnPivot[1]})`);
            }
        };

        /** Drags the rotate/skew pivot marker itself — repositions where that handle's transform
         *  is centered around, distinct from transformDragRef (which drives the rotate/skew
         *  amount via the main handle). Updates the marker + its line's far endpoint directly via
         *  setAttribute, same zero-React-render approach as the other live-preview drags; the
         *  final position is only committed to real state (customRotCenter/skewPivot) on mouseup. */
        const processPivotDrag = (e: MouseEvent) => {
            const drag = pivotDragRef.current;
            if (!drag) return;
            const svgEl = drawInstance.current?.node as SVGSVGElement;
            if (!svgEl) return;
            const ctm = svgEl.getScreenCTM();
            if (!ctm) return;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX; pt.y = e.clientY;
            const svgP = pt.matrixTransform(ctm.inverse());
            const group = svgEl.querySelector('.selected-shapes-bbox');
            const handleGroup = group?.querySelector(`.transform-handle.${drag.kind}`);
            const marker = handleGroup?.querySelector('.pivot-marker');
            if (marker) { marker.setAttribute('cx', String(svgP.x)); marker.setAttribute('cy', String(svgP.y)); }
            for (const cls of ['.pivot-line', '.pivot-line-hit']) {
                const line = handleGroup?.querySelector(cls);
                if (line) { line.setAttribute('x2', String(svgP.x)); line.setAttribute('y2', String(svgP.y)); }
            }
            pivotDragLastPosRef.current = [svgP.x, svgP.y];
        };

        const processBboxDrag = (e: MouseEvent) => {
            bboxRafIdRef.current = null;
            if (!bboxDragRef.current) return;
            const { startBbox, corner } = bboxDragRef.current;
            const svgEl = drawInstance.current?.node as SVGSVGElement;
            if (!svgEl) return;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const screenCoords = pt.matrixTransform(svgEl.getScreenCTM()?.inverse());
            const newX = screenCoords.x;
            const newY = screenCoords.y;

                let newMinX = startBbox.minX;
                let newMaxX = startBbox.maxX;
                let newMinY = startBbox.minY;
                let newMaxY = startBbox.maxY;

                // Corner dragging (all 4 corners)
                if (corner === 'nw' || corner === 'sw') {
                    if (newX < startBbox.maxX) newMinX = newX;
                    else { newMinX = startBbox.maxX; newMaxX = newX; }
                }
                if (corner === 'ne' || corner === 'se') {
                    if (newX > startBbox.minX) newMaxX = newX;
                    else { newMaxX = startBbox.minX; newMinX = newX; }
                }
                if (corner === 'nw' || corner === 'ne') {
                    if (newY < startBbox.maxY) newMinY = newY;
                    else { newMinY = startBbox.maxY; newMaxY = newY; }
                }
                if (corner === 'sw' || corner === 'se') {
                    if (newY > startBbox.minY) newMaxY = newY;
                    else { newMaxY = startBbox.minY; newMinY = newY; }
                }

                // Edge midpoint dragging (vertical stretching only)
                if (corner === 'n') {
                    if (newY < startBbox.maxY) newMinY = newY;
                    else { newMinY = startBbox.maxY; newMaxY = newY; }
                }
                if (corner === 's') {
                    if (newY > startBbox.minY) newMaxY = newY;
                    else { newMaxY = startBbox.minY; newMinY = newY; }
                }

                // Edge midpoint dragging (horizontal stretching only)
                if (corner === 'w') {
                    if (newX < startBbox.maxX) newMinX = newX;
                    else { newMinX = startBbox.maxX; newMaxX = newX; }
                }
                if (corner === 'e') {
                    if (newX > startBbox.minX) newMaxX = newX;
                    else { newMaxX = startBbox.minX; newMinX = newX; }
                }

                // Update drag preview
                setBboxDragPreview({ minX: newMinX, maxX: newMaxX, minY: newMinY, maxY: newMaxY });

                // Apply transformation to shapes in real-time during drag
                const oldW = startBbox.maxX - startBbox.minX;
                const oldH = startBbox.maxY - startBbox.minY;
                const newW = newMaxX - newMinX || 1;
                const newH = newMaxY - newMinY || 1;

                const scaleX = newW / oldW;
                const scaleY = newH / oldH;

                // Determine anchor point
                let anchorX: number;
                let anchorY: number;

                if (corner === 'ne') {
                    anchorX = startBbox.minX;
                    anchorY = startBbox.maxY;
                } else if (corner === 'nw') {
                    anchorX = startBbox.maxX;
                    anchorY = startBbox.maxY;
                } else if (corner === 'sw') {
                    anchorX = startBbox.maxX;
                    anchorY = startBbox.minY;
                } else if (corner === 'se') {
                    anchorX = startBbox.minX;
                    anchorY = startBbox.minY;
                } else if (corner === 'n') {
                    anchorX = 0;
                    anchorY = startBbox.maxY;
                } else if (corner === 's') {
                    anchorX = 0;
                    anchorY = startBbox.minY;
                } else if (corner === 'e') {
                    anchorX = startBbox.minX;
                    anchorY = 0;
                } else {
                    anchorX = startBbox.maxX;
                    anchorY = 0;
                }

                const isHorizontalEdge = corner === 'e' || corner === 'w';
                const isVerticalEdge = corner === 'n' || corner === 's';

                for (const [shapeId] of selectedShapeIds) {
                    const shape = shapes[shapeId];
                    if (!shape) continue;

                    // Use original rings stored at drag start, not current (already-transformed) rings
                    const originalRings = bboxOriginalRingsRef.current[shapeId] || shape.shapeInstance.rings;

                    const newRings = originalRings.map(ring => ({
                        exterior: ring.exterior.map(([x, y]) => {
                            let transformedX = x;
                            let transformedY = y;

                            if (isHorizontalEdge) {
                                transformedX = anchorX + (x - anchorX) * scaleX;
                            } else if (isVerticalEdge) {
                                transformedY = anchorY + (y - anchorY) * scaleY;
                            } else {
                                transformedX = anchorX + (x - anchorX) * scaleX;
                                transformedY = anchorY + (y - anchorY) * scaleY;
                            }

                            return [transformedX, transformedY] as Point;
                        }),
                        holes: ring.holes.map(hole => hole.map(([x, y]) => {
                            let transformedX = x;
                            let transformedY = y;

                            if (isHorizontalEdge) {
                                transformedX = anchorX + (x - anchorX) * scaleX;
                            } else if (isVerticalEdge) {
                                transformedY = anchorY + (y - anchorY) * scaleY;
                            } else {
                                transformedX = anchorX + (x - anchorX) * scaleX;
                                transformedY = anchorY + (y - anchorY) * scaleY;
                            }

                            return [transformedX, transformedY] as Point;
                        })),
                    }));

                    shape.shapeInstance.plot(newRings);
                }
                return;
        };

        const handleMouseMove = (e: MouseEvent) => {
            if (pivotDragRef.current) {
                pivotLastMouseEventRef.current = e;
                if (pivotRafIdRef.current === null) {
                    pivotRafIdRef.current = requestAnimationFrame(() => {
                        pivotRafIdRef.current = null;
                        const savedE = pivotLastMouseEventRef.current;
                        if (savedE) processPivotDrag(savedE);
                    });
                }
                return;
            }
            // Handle bounding box corner/edge dragging for scaling/flipping
            if (bboxDragRef.current) {
                bboxLastMouseEventRef.current = e;
                if (bboxRafIdRef.current === null) {
                    bboxRafIdRef.current = requestAnimationFrame(() => {
                        const savedE = bboxLastMouseEventRef.current;
                        if (savedE) processBboxDrag(savedE);
                    });
                }
                return;
            }
            // Rotate/skew handles live-preview via direct .plot(); buffer instead gets a
            // throttled backend-round-trip preview (see maybeFetchBufferPreview) since it can't
            // run every frame. All three only actually apply their change on mouseup.
            if (transformDragRef.current) {
                transformLastMouseEventRef.current = e;
                if (transformRafIdRef.current === null) {
                    transformRafIdRef.current = requestAnimationFrame(() => {
                        transformRafIdRef.current = null;
                        const savedE = transformLastMouseEventRef.current;
                        if (savedE) processTransformDrag(savedE);
                    });
                }
                return;
            }
            if (draggingBodyRef.current && lastBodyCoordsRef.current) {
                const [curX, curY] = getCoords(e);
                const [lastX, lastY] = lastBodyCoordsRef.current;
                const [dx, dy] = [curX - lastX, curY - lastY];
                for (const [shapeId] of selectedShapeIds) {
                    const shape = shapes[shapeId];
                    if (!shape) continue;
                    shape.shapeInstance.plot(transformRings(shape.shapeInstance.rings, ([x, y]) => [x + dx, y + dy]));
                }
                lastBodyCoordsRef.current = [curX, curY];
                return;
            }
            if (!draggingPoints.current) return;
            const [lastX, lastY] = lastCoords;
            if (lastX === null || lastY === null) return;
            const [currentX, currentY] = getCoords(e);
            const [difX, difY] = [currentX - lastX, currentY - lastY];
            for (const [shapeId, _pts, ptids] of selectedShapeIds) {
                if (shapeId in shapes) {
                    const curRings = shapes[shapeId].shapeInstance.rings;
                    const newRings: ShapeRings = [{
                        exterior: curRings[0].exterior.map(([x, y], ptid) =>
                            ptids.includes(ptid) ? [x + difX, y + difY] as Point : [x, y] as Point
                        ),
                        holes: curRings[0].holes,
                    }];
                    shapes[shapeId].shapeInstance.plot(newRings);
                }
            }
            lastCoords[0] = currentX;
            lastCoords[1] = currentY;
        };

        const handleMouseUp = (_e: MouseEvent) => {
            // Finalize a pivot-marker drag: commit the last imperatively-tracked position into
            // real state. Only now (not per-frame) since this doesn't need to be undo-tracked —
            // it's a tool setting, not a shape edit — so a plain setState is cheap here.
            if (pivotDragRef.current) {
                const { kind } = pivotDragRef.current;
                const pos = pivotDragLastPosRef.current;
                if (pos) {
                    if (kind === 'rotate') {
                        setRotCenterMode('custom');
                        setCustomRotCenter(pos);
                    } else {
                        setSkewPivot(pos);
                    }
                }
                pivotDragRef.current = null;
                pivotDragLastPosRef.current = null;
                return;
            }
            // Finalize rotate/skew/buffer handle drag
            if (transformDragRef.current) {
                const { kind } = transformDragRef.current;
                const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapesRef.current);

                if (kind === 'buffer') {
                    // Only the periodic preview (ghost overlay + bbox rect) was shown during the
                    // drag — shapesRef.current still holds the untouched geometry, so the existing
                    // async buffer helper (real backend call) is safe to call directly; it reads
                    // current state itself and pushes its own undo. Clear the now-stale preview
                    // immediately — the real commit below replaces the geometry shortly after.
                    setGhostPolygons(null);
                    setBboxDragPreview(null);
                    const distance = transformLastMouseEventRef.current
                        ? computeBufferDragDistance(transformDragRef.current, transformLastMouseEventRef.current.clientX, transformLastMouseEventRef.current.clientY)
                        : 0;
                    if (Math.abs(distance) > 0.5) handleBufferSelectedRef.current?.(distance);
                } else {
                    // Rotate/skew already live-previewed via direct .plot() against each shape's
                    // ORIGINAL captured rings — commit by diffing original vs the now-current
                    // (already-transformed) rings, exactly like the bbox-resize finalize below.
                    // Must NOT call handleRotateSelected/handleSkewSelected here: they re-read
                    // "current" state and would double-apply on top of the live preview.
                    const oldShapeArr: ShapeRecord[] = [];
                    const shapeUpdateArr: ShapeObjItem[] = [];
                    for (const id of ids) {
                        const original = transformOriginalRingsRef.current[id];
                        if (!original) continue;
                        oldShapeArr.push({ ...shapesRef.current[id], shapeInstance: shapesRef.current[id].shapeInstance });
                        shapeUpdateArr.push({
                            id,
                            shapeInstance: shapesRef.current[id].shapeInstance,
                            shapeClass: shapesRef.current[id].shapeClass,
                            label: shapesRef.current[id].label,
                        });
                    }
                    // Sync into the smart shape's own rotation/skew_x args, not just the rendered
                    // SVG -- same reasoning as the bbox-handle scale sync above. Scoped to the
                    // default per-shape-centroid pivot only (rotCenterMode 'shape', and for skew,
                    // only when no custom pivot marker has been dragged) -- that's the one case
                    // that maps cleanly onto apply_geom_transforms' rotation_origin/skew_origin
                    // ('centroid'), which pivots around the shape's OWN bbox center recomputed at
                    // build time, not an arbitrary point. Other pivot modes (group/origin/custom/
                    // corner) would need a real custom-origin capability (still open in ROADMAP)
                    // to reproduce exactly, so those are left SVG-only rather than guessed at.
                    const oldOriginSnapshot: Record<ShapeId, ShapeOriginData | undefined> = {};
                    const newOriginSnapshot: Record<ShapeId, ShapeOriginData | undefined> = {};
                    const svgElForRecompute = drawInstance.current?.node as SVGSVGElement | undefined;
                    const lastMouse = transformLastMouseEventRef.current;
                    if (svgElForRecompute && lastMouse) {
                        const ctm2 = svgElForRecompute.getScreenCTM();
                        if (ctm2) {
                            const inv2 = ctm2.inverse();
                            const toSvg2 = (clientX: number, clientY: number) => {
                                const pt = svgElForRecompute.createSVGPoint();
                                pt.x = clientX; pt.y = clientY;
                                return pt.matrixTransform(inv2);
                            };
                            const start2 = toSvg2(transformDragRef.current!.startX, transformDragRef.current!.startY);
                            const cur2 = toSvg2(lastMouse.clientX, lastMouse.clientY);
                            if (kind === 'rotate' && rotCenterModeRef.current === 'shape') {
                                const startAngle2 = Math.atan2(start2.y - transformDragRef.current!.centerY, start2.x - transformDragRef.current!.centerX);
                                const curAngle2 = Math.atan2(cur2.y - transformDragRef.current!.centerY, cur2.x - transformDragRef.current!.centerX);
                                const deltaDeg2 = ((curAngle2 - startAngle2) * 180) / Math.PI;
                                if (Math.abs(deltaDeg2) > 1e-6) {
                                    for (const id of ids) {
                                        const shape = shapesRef.current[id];
                                        const origin = shape?.origin;
                                        if (origin?.type === 'module') {
                                            // Module shapes: append/merge a `rotate` op onto the
                                            // chain instead of writing args — see
                                            // rebuildModuleShapeWithOp. Pivot around the same
                                            // point the live-preview .plot() above already used
                                            // (the transform handle's own center), as an absolute
                                            // origin so repeated drags merge cleanly.
                                            rebuildModuleShapeWithOpRef.current?.(id, 'rotate', {
                                                angle: deltaDeg2,
                                                origin: [transformDragRef.current!.centerX, transformDragRef.current!.centerY],
                                            });
                                            continue;
                                        }
                                        if (origin?.type !== 'smart') continue;
                                        oldOriginSnapshot[id] = origin;
                                        const oldRot = typeof origin.args['rotation'] === 'number' ? origin.args['rotation'] as number : 0;
                                        const newRot = ((oldRot + deltaDeg2) % 360 + 360) % 360;
                                        const newOrigin: ShapeOriginData = { ...origin, args: { ...origin.args, rotation: newRot, rotation_origin: 'centroid' } };
                                        shape.origin = newOrigin;
                                        newOriginSnapshot[id] = newOrigin;
                                    }
                                }
                            } else if (kind === 'skew' && !skewPivotRef.current) {
                                const dx2 = cur2.x - start2.x;
                                const skewDeg2 = Math.max(-80, Math.min(80, dx2 * 0.15));
                                if (Math.abs(skewDeg2) > 1e-6) {
                                    for (const id of ids) {
                                        const shape = shapesRef.current[id];
                                        const origin = shape?.origin;
                                        if (origin?.type === 'module') {
                                            rebuildModuleShapeWithOpRef.current?.(id, 'skew', {
                                                xs: skewDeg2,
                                                ys: 0,
                                                origin: [transformDragRef.current!.centerX, transformDragRef.current!.centerY],
                                            });
                                            continue;
                                        }
                                        if (origin?.type !== 'smart') continue;
                                        oldOriginSnapshot[id] = origin;
                                        const oldSkewX = typeof origin.args['skew_x'] === 'number' ? origin.args['skew_x'] as number : 0;
                                        const newOrigin: ShapeOriginData = { ...origin, args: { ...origin.args, skew_x: oldSkewX + skewDeg2, skew_origin: 'centroid' } };
                                        shape.origin = newOrigin;
                                        newOriginSnapshot[id] = newOrigin;
                                    }
                                }
                            }
                        }
                    }

                    // Capture "old" rings BEFORE the live-preview mutation for undo — original
                    // capture already serves that purpose via transformOriginalRingsRef.
                    if (shapeUpdateArr.length > 0) {
                        // Capture the final (already live-previewed) rings now, before anything
                        // else can touch them — redo needs its own snapshot since undo overwrites
                        // shapeInstance's rings in place back to the original.
                        const newRingsSnapshot: Record<ShapeId, ShapeRings> = {};
                        for (const id of ids) newRingsSnapshot[id] = cloneRings(shapesRef.current[id].shapeInstance.rings);
                        const originalRingsSnapshot = { ...transformOriginalRingsRef.current };

                        setShapes(prev => {
                            const updated = { ...prev };
                            for (const id of ids) if (id in updated) updated[id] = { ...updated[id] };
                            return updated;
                        });
                        cleanRedoStack();
                        pushUndoableAction({
                            label: kind === 'rotate' ? 'ROTATE_SHAPES' : 'SKEW_SHAPES',
                            undo: () => {
                                setShapes(prev => {
                                    const updated = { ...prev };
                                    for (const id of ids) {
                                        if (id in updated && originalRingsSnapshot[id]) {
                                            updated[id].shapeInstance.plot(originalRingsSnapshot[id]);
                                            updated[id] = { ...updated[id] };
                                            if (id in oldOriginSnapshot) {
                                                updated[id].origin = oldOriginSnapshot[id];
                                                shapesRef.current[id].origin = oldOriginSnapshot[id];
                                            }
                                        }
                                    }
                                    return updated;
                                });
                            },
                            redo: () => {
                                setShapes(prev => {
                                    const updated = { ...prev };
                                    for (const id of ids) {
                                        if (id in updated && newRingsSnapshot[id]) {
                                            updated[id].shapeInstance.plot(newRingsSnapshot[id]);
                                            updated[id] = { ...updated[id] };
                                            if (id in newOriginSnapshot) {
                                                updated[id].origin = newOriginSnapshot[id];
                                                shapesRef.current[id].origin = newOriginSnapshot[id];
                                            }
                                        }
                                    }
                                    return updated;
                                });
                            },
                        });
                        sendSvgToBackend(shapeUpdateArr);
                    }
                }

                // Clear the live turn-knob rotation set on .transform-handle-inner during the
                // drag (see processTransformDrag) — the next normal render recomputes the handle's
                // straight-stick position from scratch with no transform, so a leftover one here
                // would visually mis-rotate the handle until the next rotate/skew drag overwrites it.
                if (kind === 'rotate' || kind === 'skew') {
                    const svgEl = drawInstance.current?.node as SVGSVGElement | undefined;
                    const inner = svgEl?.querySelector(`.transform-handle.${kind} .transform-handle-inner`);
                    inner?.removeAttribute('transform');
                }

                transformDragRef.current = null;
                transformOriginalRingsRef.current = {};
                setActiveTransformHandle(null);
                return;
            }

            // Finalize bounding box drag
            if (bboxDragRef.current && bboxDragPreview) {
                const { startBbox, corner } = bboxDragRef.current;
                const { minX: newMinX, maxX: newMaxX, minY: newMinY, maxY: newMaxY } = bboxDragPreview;

                // Store old shapes for undo
                const oldShapeArr: ShapeRecord[] = [];
                const shapeUpdateArr: ShapeObjItem[] = [];
                const moduleOpsToApply: { shapeId: ShapeId; params: Record<string, unknown> }[] = [];

                // Calculate scale factors
                const oldW = startBbox.maxX - startBbox.minX;
                const oldH = startBbox.maxY - startBbox.minY;
                const newW = newMaxX - newMinX || 1;
                const newH = newMaxY - newMinY || 1;

                const scaleX = newW / oldW;
                const scaleY = newH / oldH;

                // Determine anchor point based on corner being dragged
                let anchorX: number;
                let anchorY: number;

                if (corner === 'ne') {
                    anchorX = startBbox.minX;
                    anchorY = startBbox.maxY;
                } else if (corner === 'nw') {
                    anchorX = startBbox.maxX;
                    anchorY = startBbox.maxY;
                } else if (corner === 'sw') {
                    anchorX = startBbox.maxX;
                    anchorY = startBbox.minY;
                } else if (corner === 'se') {
                    anchorX = startBbox.minX;
                    anchorY = startBbox.minY;
                } else if (corner === 'n') {
                    anchorX = 0;
                    anchorY = startBbox.maxY;
                } else if (corner === 's') {
                    anchorX = 0;
                    anchorY = startBbox.minY;
                } else if (corner === 'e') {
                    anchorX = startBbox.minX;
                    anchorY = 0;
                } else {
                    anchorX = startBbox.maxX;
                    anchorY = 0;
                }

                const isHorizontalEdge = corner === 'e' || corner === 'w';
                const isVerticalEdge = corner === 'n' || corner === 's';
                const effScaleX = isVerticalEdge ? 1 : scaleX;
                const effScaleY = isHorizontalEdge ? 1 : scaleY;
                const bboxCenterX = (startBbox.minX + startBbox.maxX) / 2;
                const bboxCenterY = (startBbox.minY + startBbox.maxY) / 2;

                setShapes(prev => {
                    const updated = { ...prev };
                    for (const [shapeId] of selectedShapeIds) {
                        if (!(shapeId in prev)) continue;

                        // Store old state for undo
                        oldShapeArr.push({ ...prev[shapeId] });

                        // Use original rings stored at drag start, not current rings
                        const originalRings = bboxOriginalRingsRef.current[shapeId] || prev[shapeId].shapeInstance.rings;

                        // Apply transformation
                        const newRings = originalRings.map(ring => ({
                            exterior: ring.exterior.map(([x, y]) => {
                                let newX = x;
                                let newY = y;

                                if (isHorizontalEdge) {
                                    newX = anchorX + (x - anchorX) * scaleX;
                                } else if (isVerticalEdge) {
                                    newY = anchorY + (y - anchorY) * scaleY;
                                } else {
                                    newX = anchorX + (x - anchorX) * scaleX;
                                    newY = anchorY + (y - anchorY) * scaleY;
                                }

                                return [newX, newY] as Point;
                            }),
                            holes: ring.holes.map(hole => hole.map(([x, y]) => {
                                let newX = x;
                                let newY = y;

                                if (isHorizontalEdge) {
                                    newX = anchorX + (x - anchorX) * scaleX;
                                } else if (isVerticalEdge) {
                                    newY = anchorY + (y - anchorY) * scaleY;
                                } else {
                                    newX = anchorX + (x - anchorX) * scaleX;
                                    newY = anchorY + (y - anchorY) * scaleY;
                                }

                                return [newX, newY] as Point;
                            })),
                        }));

                        updated[shapeId].shapeInstance.plot(newRings);

                        // Sync the smart shape's own data (scale_x/scale_y args), not just the
                        // rendered SVG -- otherwise the resize is invisible to the SMART tab and
                        // gets silently discarded the next time the shape is regenerated from its
                        // args (e.g. tweaking an unrelated param). apply_geom_transforms scales
                        // around scale_origin ('center' by default, the shape's own bbox center)
                        // while this handle scales around a fixed drag corner -- the two pivots
                        // differ by (corner - center) * (1 - scale), so that delta is folded into
                        // anchor_x/anchor_y (already a factor of the shape's own radius/scale) to
                        // compensate, keeping the backend-regenerated position matching this
                        // handle-driven one. Approximate for organically-distorted shapes (wiggle
                        // etc., where a true affine re-scale and a from-scratch regeneration at
                        // the new scale aren't pixel-identical) -- acceptable, not exact by design.
                        let origin = updated[shapeId].origin;
                        if (origin?.type === 'smart') {
                            const oldArgs = origin.args ?? {};
                            const oldScaleX = typeof oldArgs.scale_x === 'number' ? oldArgs.scale_x : 1;
                            const oldScaleY = typeof oldArgs.scale_y === 'number' ? oldArgs.scale_y : 1;
                            const oldAnchorX = typeof oldArgs.anchor_x === 'number' ? oldArgs.anchor_x : 0;
                            const oldAnchorY = typeof oldArgs.anchor_y === 'number' ? oldArgs.anchor_y : 0;
                            const rOuter = (typeof oldArgs.radius === 'number' && oldArgs.radius !== 0) ? oldArgs.radius
                                : (typeof oldArgs.scale === 'number' && oldArgs.scale !== 0) ? oldArgs.scale : 1;
                            const dxAbs = (anchorX - bboxCenterX) * (1 - effScaleX);
                            const dyAbs = (anchorY - bboxCenterY) * (1 - effScaleY);
                            origin = {
                                ...origin,
                                args: {
                                    ...oldArgs,
                                    scale_x: oldScaleX * effScaleX,
                                    scale_y: oldScaleY * effScaleY,
                                    anchor_x: oldAnchorX + dxAbs / rOuter,
                                    anchor_y: oldAnchorY + dyAbs / rOuter,
                                },
                            };
                            updated[shapeId] = { ...updated[shapeId], origin };
                        } else if (origin?.type === 'module') {
                            // Module shapes don't have their own args to write scale into — per
                            // ROADMAP, they instead get the equivalent `scale` op appended (or
                            // merged with the last op, if it's also a same-origin scale) to the
                            // end of their own chain; queued here and rebuilt via
                            // /api/chain/execute right after this setShapes commits (see
                            // moduleOpsToApply below) rather than inside this updater, which must
                            // stay side-effect-free.
                            moduleOpsToApply.push({ shapeId, params: { xfact: effScaleX, yfact: effScaleY, origin: [anchorX, anchorY] } });
                        }

                        shapeUpdateArr.push({ id: shapeId, shapeInstance: updated[shapeId].shapeInstance, shapeClass: updated[shapeId].shapeClass, label: updated[shapeId].label, origin });
                    }
                    sendSvgToBackend(shapeUpdateArr.map(({ id }) => updated[id]));
                    return updated;
                });
                for (const { shapeId, params } of moduleOpsToApply) rebuildModuleShapeWithOpRef.current?.(shapeId, 'scale', params);

                // Add to undo stack
                cleanRedoStack();
                pushUndoableAction({
                    label: 'UPDATE_SHAPES',
                    undo: () => updateShapes(oldShapeArr, 'undo'),
                    redo: () => updateShapes(shapeUpdateArr, 'redo'),
                });

                // Clear drag state and stored original rings
                bboxDragRef.current = null;
                bboxOriginalRingsRef.current = {};
                setBboxDragPreview(null);
                return;
            }
            // Finalize body drag
            if (draggingBodyRef.current) {
                draggingBodyRef.current = false;
                lastBodyCoordsRef.current = null;
                // Snapshot-based (oldRings/newRings), same pattern as MOVE_VERTICES/BBOX_DRAG_SHAPES —
                // NOT the shapeInstance-swap pattern UPDATE_SHAPES uses, which aliases the same
                // live-mutated object as both "old" and "new" since .plot() mutates in place, so undo
                // never actually restored the pre-drag position. Only pushes an action if something
                // actually moved (a plain click on an already-selected shape shouldn't create a
                // no-op undo entry).
                const moves: Array<{ shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }> = [];
                for (const [shapeId] of selectedShapeIds) {
                    const shape = shapesRef.current[shapeId];
                    const oldRings = bodyDragOriginalRingsRef.current[shapeId];
                    if (!shape || !oldRings) continue;
                    const newRings = cloneRings(shape.shapeInstance.rings);
                    if (ringsAreEqual(oldRings, newRings)) continue;
                    moves.push({ shapeId, oldRings, newRings });
                }
                bodyDragOriginalRingsRef.current = {};
                if (moves.length > 0) {
                    cleanRedoStack();
                    setShapes(prev => {
                        const updated = { ...prev };
                        const toSend: ShapeObjItem[] = [];
                        for (const { shapeId } of moves) {
                            if (shapeId in prev) {
                                updated[shapeId] = { ...prev[shapeId] };
                                toSend.push({ id: shapeId, shapeInstance: prev[shapeId].shapeInstance, shapeClass: prev[shapeId].shapeClass });
                            }
                        }
                        sendSvgToBackend(toSend.map(({ id }) => updated[id]));
                        return updated;
                    });
                    pushUndoableAction({
                        label: 'MOVE_SHAPES',
                        undo: () => {
                            setShapes(prev => {
                                const next = { ...prev };
                                for (const { shapeId, oldRings } of moves) {
                                    if (shapeId in next) {
                                        next[shapeId].shapeInstance.plot(oldRings);
                                        next[shapeId] = { ...next[shapeId] };
                                    }
                                }
                                return next;
                            });
                        },
                        redo: () => {
                            setShapes(prev => {
                                const next = { ...prev };
                                for (const { shapeId, newRings } of moves) {
                                    if (shapeId in next) {
                                        next[shapeId].shapeInstance.plot(newRings);
                                        next[shapeId] = { ...next[shapeId] };
                                    }
                                }
                                return next;
                            });
                        },
                    });
                }
                return;
            }
            // Finalize vertex drag
            if (draggingPoints.current) {
                draggingPoints.current = false;
                lastCoords[0] = null;
                lastCoords[1] = null;
                // Collect moves: old rings from snapshot, new rings from current state
                const moves: Array<{ shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }> = [];
                for (const [shapeId, , ptids] of selectedShapeIdsRef.current) {
                    if (ptids.length === 0 || !(shapeId in shapesRef.current)) continue;
                    const snap = preVertexDragSnapshotRef.current[shapeId];
                    if (!snap) continue;
                    moves.push({
                        shapeId,
                        oldRings: snap,
                        newRings: cloneRings(shapesRef.current[shapeId].shapeInstance.rings),
                    });
                }
                if (moves.length > 0) {
                    cleanRedoStack();
                    setShapes(prev => {
                        const updated = { ...prev };
                        const toSend: ShapeObjItem[] = [];
                        for (const { shapeId } of moves) {
                            if (shapeId in prev) {
                                updated[shapeId] = { ...prev[shapeId] };
                                toSend.push({ id: shapeId, shapeInstance: prev[shapeId].shapeInstance, shapeClass: prev[shapeId].shapeClass });
                            }
                        }
                        sendSvgToBackend(toSend.map(({ id }) => updated[id]));
                        return updated;
                    });
                    pushUndoableAction({
                        label: 'MOVE_VERTICES',
                        undo: () => {
                            setShapes(prev => {
                                const next = { ...prev };
                                for (const { shapeId, oldRings } of moves) {
                                    if (shapeId in next) {
                                        next[shapeId].shapeInstance.plot(oldRings);
                                        next[shapeId] = { ...next[shapeId] };
                                    }
                                }
                                return next;
                            });
                        },
                        redo: () => {
                            setShapes(prev => {
                                const next = { ...prev };
                                for (const { shapeId, newRings } of moves) {
                                    if (shapeId in next) {
                                        next[shapeId].shapeInstance.plot(newRings);
                                        next[shapeId] = { ...next[shapeId] };
                                    }
                                }
                                return next;
                            });
                        },
                    });
                }
            }
        };

        drawingArea.addEventListener('mousedown', handleMouseDown);
        drawingArea.addEventListener('mousemove', handleMouseMove);
        drawingArea.addEventListener('mouseup', handleMouseUp);

        // Add global listeners for bbox/transform-handle dragging (needs to work even outside drawing area)
        const globalMouseMove = (e: MouseEvent) => {
            if (bboxDragRef.current || transformDragRef.current) {
                handleMouseMove(e);
            }
        };

        const globalMouseUp = (e: MouseEvent) => {
            if (bboxDragRef.current || transformDragRef.current) {
                handleMouseUp(e);
            }
        };

        window.addEventListener('mousemove', globalMouseMove);
        window.addEventListener('mouseup', globalMouseUp);

        return () => {
            drawingArea.removeEventListener('mousedown', handleMouseDown);
            drawingArea.removeEventListener('mousemove', handleMouseMove);
            drawingArea.removeEventListener('mouseup', handleMouseUp);
            window.removeEventListener('mousemove', globalMouseMove);
            window.removeEventListener('mouseup', globalMouseUp);
            if (bboxRafIdRef.current !== null) {
                cancelAnimationFrame(bboxRafIdRef.current);
                bboxRafIdRef.current = null;
            }
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [selectedShapeIds, drawInstance, shapesInteractable]);

    // Pan and zoom
    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea) return;

        const handleMouseDown = (e: MouseEvent) => {
            if (e.target instanceof Element && e.target.tagName === 'circle' && e.target.parentElement?.classList.contains('shape-points')) return;
            const isMiddleButton = e.button === 1;
            const shouldPan = isMiddleButton || shapeType === 'pan';
            if (!shouldPan) return;
            e.preventDefault();
            setIsPanning(true);
            panStartRef.current = { x: e.clientX, y: e.clientY };
        };

        const handleMouseMove = (e: MouseEvent) => {
            if (!isPanning || !panStartRef.current) return;
            const rect = drawingArea.getBoundingClientRect();
            const vb = drawInstance.current!.viewbox();
            const deltaX = e.clientX - panStartRef.current.x;
            const deltaY = e.clientY - panStartRef.current.y;
            setViewBoxCenter(prev => ({
                x: prev.x - (deltaX / rect.width) * vb.width,
                y: prev.y - (deltaY / rect.height) * vb.height,
            }));
            panStartRef.current = { x: e.clientX, y: e.clientY };
        };

        const handleMouseUp = () => {
            setIsPanning(false);
            panStartRef.current = null;
        };

        const handleWheel = (e: WheelEvent) => {
            e.preventDefault();
            const factor = Math.pow(1.1, -e.deltaY / 100);
            const rect = drawingArea.getBoundingClientRect();
            const vb = drawInstance.current!.viewbox();
            // Derived from the SVG's own live viewbox (vbSize = 10000 / zoom, same relationship
            // used everywhere else) rather than the --zoom CSS var: this file's local `zoom`
            // state and the real ZoomProvider context state (which actually owns --zoom) are two
            // disconnected values, and reading the CSS var here would silently pick up whichever
            // one last happened to win that race instead of the SVG's actual current zoom.
            const currentZoom = 10000 / vb.width;
            const newZoom = Math.max(0.1, Math.min(20, currentZoom * factor));
            const newVbSize = 10000 / newZoom;
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            const svgMouseX = vb.x + (mouseX / rect.width) * vb.width;
            const svgMouseY = vb.y + (mouseY / rect.height) * vb.height;
            const newCenter = {
                x: svgMouseX + newVbSize * (0.5 - mouseX / rect.width),
                y: svgMouseY + newVbSize * (0.5 - mouseY / rect.height),
            };
            setViewBoxCenter(newCenter);
            // This file's own local `zoom` state drives the "sync viewbox to [zoom,
            // viewBoxCenter]" effect a bit further down -- it MUST be updated here too, or that
            // effect re-fires off the viewBoxCenter change above using the OLD zoom value and
            // clobbers the size back to whatever it was (confirmed directly: an earlier version
            // of this handler set the viewbox imperatively here, and it got silently overwritten
            // a render later by exactly that effect, because only the center had changed as far
            // as local `zoom` was concerned). Setting both local zoom AND the real ZoomProvider
            // context zoom (via zoomSetterRef, see its declaration comment) in the same handler
            // keeps every consumer of "the current zoom" -- the viewbox-sync effect, the zoom
            // slider, and every --zoom-dependent CSS effect (grid dot size, tick opacity, hatch
            // pattern scale) -- agreeing, instead of picking one and silently desyncing the rest.
            setZoom(newZoom);
            zoomSetterRef.current?.(newZoom);
        };

        drawingArea.addEventListener('mousedown', handleMouseDown);
        drawingArea.addEventListener('mousemove', handleMouseMove);
        drawingArea.addEventListener('mouseup', handleMouseUp);
        drawingArea.addEventListener('wheel', handleWheel, { passive: false });

        return () => {
            drawingArea.removeEventListener('mousedown', handleMouseDown);
            drawingArea.removeEventListener('mousemove', handleMouseMove);
            drawingArea.removeEventListener('mouseup', handleMouseUp);
            drawingArea.removeEventListener('wheel', handleWheel);
        };
    }, [isPanning, shapeType, setIsPanning, setViewBoxCenter]);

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

    // Roadmap "Vector Path as a subtract shape actually splits a polygon" -- unlike
    // performHoleSubtraction (a polygon-vs-polygon boolean difference, cutting a hole), this
    // cuts each affected shape's polygon along the drawn line via /api/split-path (shapely.ops.
    // split server-side) and replaces the original shape with one new shape per resulting
    // piece. Called from the vector-path finalize branches below when substractMode is active.
    const performPathSplit = async (shapeIds: ShapeId[], pathPoints: Point[]) => {
        if (!drawInstance.current) return;
        try {
            const shapesToSplit = shapeIds.map(id => ({
                shapeId: id,
                rings: shapesRef.current[id]?.shapeInstance.rings
            }));

            const response = await fetch('/api/split-path', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ shapes: shapesToSplit, path: pathPoints })
            });

            if (!response.ok) {
                setApiError(`Path split failed: ${await extractApiErrorMessage(response)}`);
                return;
            }

            const data = await response.json();
            if (data.error) {
                setApiError(`Path split error: ${data.error}`);
                return;
            }

            const removedRecords: ShapeRecord[] = [];
            const addedRecords: ShapeRecord[] = [];
            const usedLabels = Object.values(shapesRef.current).map(s => s.label ?? '');

            for (const result of (data.results ?? [])) {
                if (!result.split || !result.pieces?.length) continue;
                const shapeId = result.shapeId as ShapeId;
                const origRecord = shapesRef.current[shapeId];
                if (!origRecord) continue;

                removedRecords.push(origRecord);

                (result.pieces as number[][][][][]).forEach((piecePolygons, i) => {
                    const rings = backendPolygonsToRings(piecePolygons);
                    if (rings.length === 0) return;
                    const instance = createSvgShape(getActiveContainer(), rings);
                    (instance.node as SVGElement).classList.add(origRecord.shapeClass);
                    const newId = `${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}` as ShapeId;
                    addHoverListeners(instance, newId);
                    const origLabel = origRecord.label ?? toDefaultLabel(origRecord.shapeClass);
                    const label = nextSplitLabel(origLabel, i + 1, usedLabels);
                    usedLabels.push(label);
                    addedRecords.push({ id: newId, shapeClass: origRecord.shapeClass, shapeInstance: instance, label, layerId: origRecord.layerId });
                });
            }

            if (addedRecords.length === 0) return;

            cleanRedoStack();
            for (const rec of removedRecords) {
                rec.shapeInstance.hide();
                delete shapesRef.current[rec.id];
            }
            for (const rec of addedRecords) {
                shapesRef.current[rec.id] = rec;
            }
            setShapes(prev => {
                const next = { ...prev };
                for (const rec of removedRecords) delete next[rec.id];
                for (const rec of addedRecords) next[rec.id] = rec;
                return next;
            });

            pushUndoableAction({
                label: 'SPLIT_PATH',
                undo: () => {
                    for (const rec of addedRecords) rec.shapeInstance.hide();
                    for (const rec of removedRecords) {
                        rec.shapeInstance.show();
                        elementToShapeIdRef.current.set(rec.shapeInstance.node, rec.id);
                    }
                    setShapes(prev => {
                        const next = { ...prev };
                        for (const rec of addedRecords) delete next[rec.id];
                        for (const rec of removedRecords) next[rec.id] = rec;
                        return next;
                    });
                },
                redo: () => {
                    for (const rec of removedRecords) rec.shapeInstance.hide();
                    for (const rec of addedRecords) {
                        rec.shapeInstance.show();
                        elementToShapeIdRef.current.set(rec.shapeInstance.node, rec.id);
                    }
                    setShapes(prev => {
                        const next = { ...prev };
                        for (const rec of removedRecords) delete next[rec.id];
                        for (const rec of addedRecords) next[rec.id] = rec;
                        return next;
                    });
                },
            });
        } catch (error) {
            console.error('Path split fetch error:', error);
            setApiError(`Path split failed: ${error}`);
        }
    };

    // Eraser tool for shapes and vertices modes
    useEffect(() => {
        if (shapeType !== 'eraser' || !drawingAreaRef.current || !drawInstance.current) return;
        const drawingArea = drawingAreaRef.current;

        let isDrawing = false;
        let eraserPath: Point[] = [];
        const affectedShapeIds: Set<ShapeId> = new Set();
        let deletedShapeIds: ShapeId[] = [];
        // Full records for anything deleted this stroke — a bare id isn't enough to restore a
        // shape on undo, and by the time handleEraserMouseUp ran, shapesRef.current[id] had
        // already been deleted, so re-deriving records from there always came up empty.
        let deletedRecords: ShapeRecord[] = [];
        let modifications: Array<{ shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }> = [];
        let cursorCircle: any = null;

        const handleEraserMouseDown = (e: MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();

            isDrawing = true;
            eraserPath = [];
            affectedShapeIds.clear();
            deletedShapeIds = [];
            deletedRecords = [];
            modifications = [];
            isErasingRef.current = true;

            const rect = drawingArea.getBoundingClientRect();
            const vb = drawInstance.current!.viewbox();
            const x = vb.x + ((e.clientX - rect.left) / rect.width) * vb.width;
            const y = vb.y + ((e.clientY - rect.top) / rect.height) * vb.height;
            eraserPath.push([x, y]);
        };

        const handleEraserMouseMove = (e: MouseEvent) => {
            if (!isDrawing) return;
            e.stopPropagation();

            const rect = drawingArea.getBoundingClientRect();
            const vb = drawInstance.current!.viewbox();
            const x = vb.x + ((e.clientX - rect.left) / rect.width) * vb.width;
            const y = vb.y + ((e.clientY - rect.top) / rect.height) * vb.height;
            eraserPath.push([x, y]);

            // Real-time deletion for shapes and vertices modes
            if (eraserMode === 'shapes') {
                handleRemoveShapes();
            } else if (eraserMode === 'vertices') {
                handleRemoveVertices();
            }
        };

        const handleRemoveShapes = () => {
            const lastPoint = eraserPath[eraserPath.length - 1];
            if (!lastPoint) return;

            for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                if (affectedShapeIds.has(shapeId as ShapeId)) continue; // Already marked for deletion
                // Whole-shape erase (unlike Remove Vertices below) doesn't need to inspect a
                // shape's own points, so it works the same for smart/module shapes as dumb ones —
                // was restricted to 'dumb-shape' only, which silently no-op'd the eraser over any
                // smart/module shape.

                // Skip lattice background/center elements unless explicitly selected first —
                // matching label text ("Lattice") missed the center element, whose label has
                // "Lattice" stripped out (e.g. "Quadrilateral Center").
                if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;

                if (isPointInShape(lastPoint, shapeRecord.shapeInstance.rings)) {
                    affectedShapeIds.add(shapeId as ShapeId);
                    deletedShapeIds.push(shapeId as ShapeId);
                    deletedRecords.push(shapeRecord);
                    shapeRecord.shapeInstance.hide();
                    delete shapesRef.current[shapeId as ShapeId];
                }
            }
        };

        const handleRemoveVertices = () => {
            const lastPoint = eraserPath[eraserPath.length - 1];
            if (!lastPoint) return;
            const tolerance = vertexRemovalRadius;

            for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                if (shapeRecord.shapeClass !== 'dumb-shape') continue;
                if (deletedShapeIds.includes(shapeId as ShapeId)) continue;
                if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;

                const oldRings = JSON.parse(JSON.stringify(shapeRecord.shapeInstance.rings));
                const newRings = removeVerticesNearPoint(shapeRecord.shapeInstance.rings, lastPoint, tolerance);

                if (!ringsAreEqual(oldRings, newRings)) {
                    // Check if shape should be deleted (less than 3 vertices total)
                    const totalVertices = newRings.reduce((sum, ring) => sum + ring.exterior.length, 0);
                    if (totalVertices < 3) {
                        deletedShapeIds.push(shapeId as ShapeId);
                        deletedRecords.push(shapeRecord);
                        shapeRecord.shapeInstance.hide();
                        delete shapesRef.current[shapeId as ShapeId];
                    } else {
                        shapeRecord.shapeInstance.plot(newRings);
                        modifications.push({
                            shapeId: shapeId as ShapeId,
                            oldRings,
                            newRings
                        });
                    }
                }
            }
        };

        const handleEraserMouseUp = (e: MouseEvent) => {
            if (!isDrawing || eraserPath.length === 0) return;
            isDrawing = false;
            isErasingRef.current = false;
            e.stopPropagation();

            if (eraserMode === 'shapes' && deletedRecords.length > 0) {
                // Snapshot into fresh consts — `deletedRecords` itself is a mutable `let` shared
                // across strokes (reset to [] on the next mousedown), so a closure referencing it
                // by name would see a LATER stroke's data by the time undo/redo actually runs.
                const erasedRecords = deletedRecords;
                setShapes(prev => {
                    const next = { ...prev };
                    for (const rec of erasedRecords) delete next[rec.id];
                    return next;
                });
                pushUndoableAction({
                    label: 'ERASE_SHAPES',
                    undo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const rec of erasedRecords) {
                                next[rec.id] = rec;
                                rec.shapeInstance.show();
                            }
                            return next;
                        });
                    },
                    redo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const rec of erasedRecords) {
                                rec.shapeInstance.hide();
                                delete next[rec.id];
                            }
                            return next;
                        });
                    },
                });
            } else if (eraserMode === 'vertices' && (modifications.length > 0 || deletedRecords.length > 0)) {
                // Same snapshotting concern as above — both are mutable `let`s shared across strokes.
                const erasedModifications = modifications;
                const erasedRecords = deletedRecords;
                setShapes(prev => {
                    const next = { ...prev };
                    for (const { shapeId } of erasedModifications) {
                        if (shapeId in next) next[shapeId] = { ...next[shapeId] };
                    }
                    for (const rec of erasedRecords) delete next[rec.id];
                    return next;
                });
                pushUndoableAction({
                    label: 'ERASE_VERTICES',
                    undo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const { shapeId, oldRings } of erasedModifications) {
                                if (shapeId in next) {
                                    next[shapeId].shapeInstance.plot(oldRings);
                                    next[shapeId] = { ...next[shapeId] };
                                }
                            }
                            for (const rec of erasedRecords) {
                                next[rec.id] = rec;
                                rec.shapeInstance.show();
                            }
                            return next;
                        });
                    },
                    redo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const { shapeId, newRings } of erasedModifications) {
                                if (shapeId in next) {
                                    next[shapeId].shapeInstance.plot(newRings);
                                    next[shapeId] = { ...next[shapeId] };
                                }
                            }
                            for (const rec of erasedRecords) {
                                rec.shapeInstance.hide();
                                delete next[rec.id];
                            }
                            return next;
                        });
                    },
                });
            }

            eraserPath = [];
            affectedShapeIds.clear();
        };

        const handleCursorMovement = (e: MouseEvent) => {
            // Create or update cursor circle for vertices mode
            if (eraserMode === 'vertices') {
                const rect = drawingArea.getBoundingClientRect();
                const vb = drawInstance.current!.viewbox();
                const x = vb.x + ((e.clientX - rect.left) / rect.width) * vb.width;
                const y = vb.y + ((e.clientY - rect.top) / rect.height) * vb.height;

                if (!cursorCircle) {
                    cursorCircle = drawInstance.current!.circle(vertexRemovalRadius * 2);
                    cursorCircle.fill('none');
                    cursorCircle.stroke({ color: '#ff0000', width: 2 });
                    cursorCircle.addClass('eraser-cursor');
                }
                cursorCircle.center(x, y);
            } else if (cursorCircle) {
                // Remove circle if not in vertices mode
                cursorCircle.remove();
                cursorCircle = null;
            }
        };

        const handleMouseLeave = () => {
            if (cursorCircle) {
                cursorCircle.remove();
                cursorCircle = null;
            }
        };

        drawingArea.addEventListener('mousedown', handleEraserMouseDown);
        drawingArea.addEventListener('mousemove', handleEraserMouseMove);
        drawingArea.addEventListener('mousemove', handleCursorMovement);
        drawingArea.addEventListener('mouseup', handleEraserMouseUp);
        drawingArea.addEventListener('mouseleave', handleMouseLeave);

        return () => {
            drawingArea.removeEventListener('mousedown', handleEraserMouseDown);
            drawingArea.removeEventListener('mousemove', handleEraserMouseMove);
            drawingArea.removeEventListener('mousemove', handleCursorMovement);
            drawingArea.removeEventListener('mouseup', handleEraserMouseUp);
            drawingArea.removeEventListener('mouseleave', handleMouseLeave);
            if (cursorCircle) {
                cursorCircle.remove();
                cursorCircle = null;
            }
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [shapeType, eraserMode, vertexRemovalRadius]);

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
        return !selectedShapeIdsRef.current.some(([id]) => id === shapeId);
    };

    // Helper function to get bounding box of a shape
    const getShapeBoundingBox = (shape: SvgShape): { minX: number; maxX: number; minY: number; maxY: number } => {
        const rings = shape.rings;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

        for (const ring of rings) {
            for (const [x, y] of ring.exterior) {
                minX = Math.min(minX, x);
                maxX = Math.max(maxX, x);
                minY = Math.min(minY, y);
                maxY = Math.max(maxY, y);
            }
            for (const hole of ring.holes) {
                for (const [x, y] of hole) {
                    minX = Math.min(minX, x);
                    maxX = Math.max(maxX, x);
                    minY = Math.min(minY, y);
                    maxY = Math.max(maxY, y);
                }
            }
        }
        return { minX, maxX, minY, maxY };
    };

    // Helper function to get bounding box of a path
    const getPathBoundingBox = (path: Point[]): { minX: number; maxX: number; minY: number; maxY: number } => {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const [x, y] of path) {
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x);
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y);
        }
        return { minX, maxX, minY, maxY };
    };

    // Helper function to check if bounding boxes intersect
    const boundingBoxesIntersect = (a: { minX: number; maxX: number; minY: number; maxY: number }, b: { minX: number; maxX: number; minY: number; maxY: number }): boolean => {
        return !(a.maxX < b.minX || b.maxX < a.minX || a.maxY < b.minY || b.maxY < a.minY);
    };

    // Helper function to check if a point is inside a shape using ray casting
    const isPointInShape = (point: Point, rings: ShapeRings): boolean => {
        for (const ring of rings) {
            if (isPointInRing(point, ring.exterior)) {
                // Check if inside any hole
                for (const hole of ring.holes) {
                    if (isPointInRing(point, hole)) return false;
                }
                return true;
            }
        }
        return false;
    };

    // Helper function for ray casting algorithm
    const isPointInRing = (point: Point, ring: Point[]): boolean => {
        const [px, py] = point;
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i];
            const [xj, yj] = ring[j];
            if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
                inside = !inside;
            }
        }
        return inside;
    };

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

    // Helper function to check if rings are equal
    const ringsAreEqual = (a: ShapeRings, b: ShapeRings): boolean => {
        return JSON.stringify(a) === JSON.stringify(b);
    };

    // Sync zoom display string when zoom changes externally (slider/scroll/fit)
    useEffect(() => {
        if (!zoomInputActiveRef.current)
            setZoomStr(zoom % 1 === 0 ? String(zoom) : parseFloat(zoom.toFixed(4)).toString());
    }, [zoom]);

    // Close drawing-tool dropdown on outside click
    useEffect(() => {
        if (!drawingMenuOpen) return;
        const handler = (e: MouseEvent) => {
            if (!drawingMenuRef.current?.contains(e.target as Node)) setDrawingMenuOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, [drawingMenuOpen]);

    // Close line-tool dropdown on outside click
    useEffect(() => {
        if (!brushMenuOpen) return;
        const handler = (e: MouseEvent) => {
            if (!brushMenuRef.current?.contains(e.target as Node)) setBrushMenuOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, [brushMenuOpen]);

    // Close dumb-shape dropdown on outside click
    useEffect(() => {
        if (!dumbShapeMenuOpen) return;
        const handler = (e: MouseEvent) => {
            if (!dumbShapeMenuRef.current?.contains(e.target as Node)) setDumbShapeMenuOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, [dumbShapeMenuOpen]);

    // Close selection dropdown on outside click
    useEffect(() => {
        if (!selectionMenuOpen) return;
        const handler = (e: MouseEvent) => {
            if (!selectionMenuRef.current?.contains(e.target as Node)) setSelectionMenuOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, [selectionMenuOpen]);

    // Close lattice-element dropdown on outside click
    useEffect(() => {
        if (!latticeMenuOpen) return;
        const handler = (e: MouseEvent) => {
            if (!latticeMenuRef.current?.contains(e.target as Node)) setLatticeMenuOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, [latticeMenuOpen]);

    const fitToShapes = () => {
        if (Object.keys(shapes).length === 0) return;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        Object.values(shapes).forEach(shape => {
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

    const handleInsertLatticeAsDumbShapes = (polygons: number[][][][], latticeName: string, centerOnly?: boolean, cellPositions?: [number, number, number][], targetLayerIdOverride?: string) => {
        if (!drawInstance.current) return;

        const baseLabel = centerOnly
            ? latticeName.replace(/\s*Lattice\s*/i, '').trim() + ' Center'
            : latticeName;
        const toInsert = centerOnly ? polygons.slice(0, 1) : polygons;
        const toInsertPositions = centerOnly ? cellPositions?.slice(0, 1) : cellPositions;

        // One merged multi-subpath <path> for the whole lattice (fill-rule evenodd), same as
        // before -- NOT one <path> per cell. A large lattice can have hundreds of cells, and one
        // DOM element with many subpaths is cheap for the browser to paint (a single element,
        // one hit-testable region), while hundreds of separate <path> elements each carry their
        // own DOM node, style/attribute storage, and svg.js wrapper overhead. "Which cell is
        // this point in" is instead answered by findLatticeCellAtPoint (latticeCellIndex.ts)
        // against the geometry + row/col/sub metadata kept in latticeCellPositionsByShapeIdRef
        // below, not by giving every cell its own DOM element to hit-test against.
        const combinedShapeRings: ShapeRings = toInsert.map(rings => ({
            exterior: rings[0] as Point[],
            holes: rings.slice(1) as Point[][]
        }));

        const id = `shape_${Date.now()}`;
        const container = targetLayerIdOverride ? getOrCreateShapeLayerGroup(targetLayerIdOverride) : getActiveContainer();
        const shapeInstance = createSvgShape(container, combinedShapeRings);
        (shapeInstance.node as SVGElement).classList.add('lattice-shape');
        if (toInsertPositions && toInsertPositions.length === combinedShapeRings.length) {
            latticeCellPositionsByShapeIdRef.current[id] = toInsertPositions;
        }
        latticeSymmetryByShapeIdRef.current[id] = apiLatticeNameToSymmetryType(latticeName);

        const shapeObjArr: ShapeObjItem[] = [{
            shapeInstance,
            shapeClass: 'dumb-shape',
            id,
            // labelBase (not label) so createShapes' existing nextShapeLabel auto-numbering
            // kicks in on a name collision -- was a fixed `label`, which every other shape type
            // gets auto-numbering for but this one bypassed entirely, so inserting the same
            // lattice type twice produced two identically-named shapes instead of "... 2".
            labelBase: baseLabel,
        }];

        if (shapeObjArr.length > 0) {
            const syntheticEvent = new MouseEvent('click');
            createShapes(syntheticEvent, shapeObjArr, 'action', targetLayerIdOverride);
            if (centerOnly) setLastLatticeCenterId(id);
            else setLastLatticeId(id);
        }
        return id;
    };

    /** Splits a single (row, col) cell out of an already-inserted lattice shape into its own real
     *  dumb-shape, exactly like the click-to-pick handler below does for a canvas click -- used by
     *  the ShapeModule panel's "lattice + row/col" bind-to-cell picker so it can hand `bind_to_cell`
     *  a real shape id for the specific cell the row/col dropdowns (or centroid auto-match) landed
     *  on. Reuses (never re-creates) an already-split cell for the same (lattice, row, col), so
     *  browsing the dropdowns doesn't leave a trail of orphan shapes on the canvas. */
    const materializeLatticeCell = useCallback((latticeId: ShapeId, row: number, col: number): ShapeId | null => {
        const key = `${latticeId}:${row}:${col}`;
        const cachedId = latticeCellShapeCacheRef.current[key];
        if (cachedId && shapesRef.current[cachedId]) return cachedId;
        const positions = latticeCellPositionsByShapeIdRef.current[latticeId];
        const record = shapesRef.current[latticeId];
        if (!positions || !record) return null;
        const idx = positions.findIndex(p => p[0] === row && p[1] === col);
        if (idx < 0) return null;
        const rings = record.shapeInstance.rings;
        const cellRing = rings[idx];
        if (!cellRing) return null;
        const cellPolygon: number[][][] = [cellRing.exterior, ...cellRing.holes];
        const newId = handleInsertLatticeAsDumbShapes([cellPolygon], `${record.label ?? 'Lattice'} Cell`, false, [positions[idx]]);
        if (newId) {
            cellParentLatticeIdRef.current[newId] = latticeId;
            latticeCellShapeCacheRef.current[key] = newId;
        }
        return newId ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, []);

    /** Reverse lookup for materializeLatticeCell / the click-to-pick handler: given a single-cell
     *  shape id that was split out of a lattice, returns which lattice + (row, col) it came from,
     *  so the ShapeModule panel can sync its row/col dropdowns after a canvas-click override. */
    const getLatticeCellForShapeId = useCallback((cellShapeId: ShapeId): { latticeId: ShapeId; row: number; col: number } | undefined => {
        const latticeId = cellParentLatticeIdRef.current[cellShapeId];
        if (!latticeId) return undefined;
        const pos = latticeCellPositionsByShapeIdRef.current[cellShapeId]?.[0];
        if (!pos) return undefined;
        return { latticeId, row: pos[0], col: pos[1] };
    }, []);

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

    const polygonsToSvgPaths = (polygons: number[][][][]): string[] => {
        return polygons.map(rings => {
            // rings = [[exterior_coords], [hole_coords], ...]
            if (!rings || rings.length === 0) return '';
            const paths: string[] = [];

            // Exterior ring (first ring)
            const exteriorCoords = rings[0];
            if (exteriorCoords && exteriorCoords.length > 0) {
                const points = exteriorCoords.map(([x, y]) => `${x},${y}`).join(' ');
                paths.push(`M ${points} Z`);
            }

            // Holes (remaining rings)
            for (let i = 1; i < rings.length; i++) {
                const holeCoords = rings[i];
                if (holeCoords && holeCoords.length > 0) {
                    const points = holeCoords.map(([x, y]) => `${x},${y}`).join(' ');
                    paths.push(`M ${points} Z`);
                }
            }
            return paths.join(' ');
        });
    };

    const generateLatticeElementPath = (type: string, bounds: { minX: number; maxX: number; minY: number; maxY: number }, params: Record<string, any> = {}): string => {
        // If we have fetched polygon data, convert it to path format
        if (params.polygons && Array.isArray(params.polygons) && params.polygons.length > 0) {
            const paths = polygonsToSvgPaths(params.polygons);
            return paths.join(' ');
        }

        // Fallback: generate simple grid pattern (legacy)
        const { minX, maxX, minY, maxY } = bounds;
        const w = maxX - minX;
        const h = maxY - minY;
        const cellSize = params.cellSize || Math.min(w, h) / 5;
        const paths: string[] = [];

        if (type === 'Square') {
            for (let x = minX; x <= maxX; x += cellSize) {
                paths.push(`M ${x} ${minY} L ${x} ${maxY}`);
            }
            for (let y = minY; y <= maxY; y += cellSize) {
                paths.push(`M ${minX} ${y} L ${maxX} ${y}`);
            }
        } else if (type === 'Hexagon') {
            const hexSize = cellSize / 1.5;
            const yOffset = (hexSize * Math.sqrt(3)) / 2;
            for (let y = minY; y <= maxY; y += yOffset) {
                for (let x = minX; x <= maxX; x += hexSize * 1.5) {
                    const offsetX = (Math.floor((y - minY) / yOffset) % 2) * (hexSize * 0.75);
                    const cx = x + offsetX;
                    const cy = y;
                    const hex = [];
                    for (let i = 0; i < 6; i++) {
                        const angle = (i * Math.PI) / 3;
                        const px = cx + hexSize * Math.cos(angle);
                        const py = cy + hexSize * Math.sin(angle);
                        hex.push(`${px},${py}`);
                    }
                    paths.push(`M ${hex.join(' L ')} Z`);
                }
            }
        } else if (type === 'Triangle') {
            const triSize = cellSize;
            for (let y = minY; y <= maxY; y += (triSize * Math.sqrt(3)) / 2) {
                for (let x = minX; x <= maxX; x += triSize) {
                    const isEven = Math.floor((y - minY) / ((triSize * Math.sqrt(3)) / 2)) % 2 === 0;
                    const offsetX = isEven ? 0 : triSize / 2;
                    const cx = x + offsetX;
                    paths.push(`M ${cx - triSize / 2},${y + (triSize * Math.sqrt(3)) / 3} L ${cx + triSize / 2},${y + (triSize * Math.sqrt(3)) / 3} L ${cx},${y - (2 * triSize * Math.sqrt(3)) / 3} Z`);
                }
            }
        } else if (type === 'Cairo Pentagon' || type === 'Octa-Square: Octagon' || type === 'Octa-Square: Square') {
            // Simple grid representation
            for (let x = minX; x <= maxX; x += cellSize) {
                paths.push(`M ${x} ${minY} L ${x} ${maxY}`);
            }
            for (let y = minY; y <= maxY; y += cellSize) {
                paths.push(`M ${minX} ${y} L ${maxX} ${y}`);
            }
        }

        return paths.join(' ');
    };

    const deleteShapes = (ids: ShapeId[], originType: OriginType = 'action') => {
        if (originType === 'action') {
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

    const updateShapes = (shapeUpdateArr: ShapeObjItem[], originType: OriginType = 'action') => {
        const oldShapeArr: ShapeRecord[] = [];
        setShapes(oldShapes => {
            const newShapes = { ...oldShapes };
            shapeUpdateArr.forEach(shapeUpdate => {
                const { id, shapeInstance, shapeClass, label, origin, skeleton } = shapeUpdate;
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
                    };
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

    const ungroupShape = (id: ShapeId) => {
        const record = shapes[id];
        if (!record) return;
        if (!drawInstance.current) return;
        cleanRedoStack();

        // Nested group (pattern): ungroup one level → one shape per cell
        if (record.shapeInstance instanceof SvgNestedGroupShape) {
            const cells = record.shapeInstance.cells.filter(c => c.rings.length > 0);
            if (cells.length === 0) return;
            const container = getActiveContainer();
            const newRecords: ShapeRecord[] = cells.map((cell, i) => {
                const newId = `${Date.now()}_${i}`;
                const inst = cell.rings.length > 1
                    ? createSvgShapeGroup(container, cell.rings)
                    : createSvgShape(container, cell.rings);
                (inst.node as SVGElement).id = cell.id;
                (inst.node as SVGElement).classList.add(record.shapeClass);
                addHoverListeners(inst, newId);
                return {
                    id: newId,
                    shapeClass: record.shapeClass,
                    shapeInstance: inst,
                    label: record.label ? `${record.label}_${i + 1}` : undefined,
                    layerId: record.layerId,
                };
            });
            record.shapeInstance.remove();
            const originalRings = record.shapeInstance.rings;
            pushUndoableAction({
                label: 'UNGROUP_SHAPE',
                undo: () => {
                    record.shapeInstance.plot(originalRings);
                    newRecords.forEach(rec => rec.shapeInstance.hide());
                    elementToShapeIdRef.current.set(record.shapeInstance.node, record.id);
                    setShapes(prev => {
                        const next = { ...prev, [record.id]: record };
                        for (const rec of newRecords) delete next[rec.id];
                        return next;
                    });
                },
                redo: () => {
                    record.shapeInstance.plot([originalRings[0]]);
                    elementToShapeIdRef.current.set(record.shapeInstance.node, record.id);
                    for (const rec of newRecords) {
                        elementToShapeIdRef.current.set(rec.shapeInstance.node, rec.id);
                        rec.shapeInstance.show();
                    }
                    setShapes(prev => {
                        const next = { ...prev, [record.id]: { ...record } };
                        for (const rec of newRecords) next[rec.id] = rec;
                        return next;
                    });
                },
            });
            setShapes(prev => {
                const next = { ...prev };
                delete next[id];
                for (const rec of newRecords) next[rec.id] = rec;
                return next;
            });
            setSelectedShapeIds(newRecords.map(r => [r.id, [], []] as SelectedShapeEntry));
            return;
        }

        // Flat group: ungroup into individual ring shapes (existing behaviour)
        if (record.shapeInstance.rings.length < 2) return;
        if (record.shapeClass === 'smart-shape') return;

        const rings = record.shapeInstance.rings;
        const newRecords: ShapeRecord[] = rings.slice(1).map((ring, i) => {
            const newId = `${Date.now()}_${i + 1}`;
            const inst = createSvgShape(getActiveContainer(),[ring]);
            (inst.node as SVGElement).classList.add(record.shapeClass);
            addHoverListeners(inst, newId);
            return {
                id: newId,
                shapeClass: record.shapeClass,
                shapeInstance: inst,
                label: record.label ? `${record.label}_${i + 2}` : undefined,
            };
        });

        // Update primary to only have first ring
        record.shapeInstance.plot([rings[0]]);
        const updatedPrimary: ShapeRecord = {
            ...record,
            label: record.label ? `${record.label}_1` : record.label,
        };

        pushUndoableAction({
            label: 'UNGROUP_SHAPE',
            undo: () => {
                record.shapeInstance.plot(rings);
                newRecords.forEach(rec => rec.shapeInstance.hide());
                elementToShapeIdRef.current.set(record.shapeInstance.node, record.id);
                setShapes(prev => {
                    const next = { ...prev, [record.id]: record };
                    for (const rec of newRecords) delete next[rec.id];
                    return next;
                });
            },
            redo: () => {
                record.shapeInstance.plot([rings[0]]);
                elementToShapeIdRef.current.set(record.shapeInstance.node, record.id);
                for (const rec of newRecords) {
                    elementToShapeIdRef.current.set(rec.shapeInstance.node, rec.id);
                    rec.shapeInstance.show();
                }
                setShapes(prev => {
                    const next = { ...prev, [record.id]: { ...record } };
                    for (const rec of newRecords) next[rec.id] = rec;
                    return next;
                });
            },
        });
        setShapes(prev => {
            const next = { ...prev, [id]: updatedPrimary };
            for (const rec of newRecords) next[rec.id] = rec;
            return next;
        });
        setSelectedShapeIds([[id, [], []], ...newRecords.map(r => [r.id, [], []] as SelectedShapeEntry)]);
    };

    // pos_id keeps its id/label (its geometry becomes pos - union(substract_ids)); the
    // substract_ids shapes get removed from the canvas, same as an eraser cut would — mirrors
    // union_shapes below, just with a base shape whose identity persists instead of a fresh
    // result id.
    const substract_shapes = async (pos_id: ShapeId, substract_ids: ShapeId[]) => {
        if (!(pos_id in shapes) || !drawInstance.current) return;
        const validSubtractIds = substract_ids.filter(id => id in shapes && id !== pos_id);
        if (validSubtractIds.length === 0) return;

        const posShape = shapes[pos_id];
        const posData = { rings: posShape.shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) };
        const subtractData = validSubtractIds.map(id => ({
            rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]),
        }));

        try {
            const response = await fetch('/api/shapes/difference', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pos: posData, subtract: subtractData }),
            });
            const data = await response.json();
            if (data.error) { setApiError(`Difference failed: ${data.error}`); return; }
            // Fully consumed (nothing left of pos) — leave everything untouched rather than
            // silently deleting the base shape out from under the user.
            if (!data.polygons || data.polygons.length === 0) return;

            const originalPosRings = cloneRings(posShape.shapeInstance.rings);
            const newRings = backendPolygonsToRings(data.polygons);
            const removedRecords = validSubtractIds.map(id => shapes[id]);

            const applyResult = () => {
                posShape.shapeInstance.plot(newRings);
                removedRecords.forEach(rec => rec.shapeInstance.hide());
                setShapes(prev => {
                    const next = { ...prev, [pos_id]: { ...posShape } };
                    for (const rec of removedRecords) delete next[rec.id];
                    return next;
                });
            };

            cleanRedoStack();
            pushUndoableAction({
                label: 'SUBTRACT_SHAPES',
                undo: () => {
                    posShape.shapeInstance.plot(originalPosRings);
                    removedRecords.forEach(rec => {
                        elementToShapeIdRef.current.set(rec.shapeInstance.node, rec.id);
                        rec.shapeInstance.show();
                    });
                    setShapes(prev => {
                        const next = { ...prev, [pos_id]: { ...posShape } };
                        for (const rec of removedRecords) next[rec.id] = rec;
                        return next;
                    });
                },
                redo: applyResult,
            });
            applyResult();
            setSelectedShapeIds([[pos_id, [], []]]);
        } catch (err) {
            console.error('Difference failed:', err);
            setApiError(`Difference failed: ${err}`);
        }
    };

    const union_shapes = async (triggerIds: ShapeId[]) => {
        const allIds = Array.from(new Set([...triggerIds, ...selectedShapeIds.map(([id]) => id)]))
            .filter(id => id in shapes);
        if (allIds.length < 2 || !drawInstance.current) return;

        const shapesData = allIds.map(id => ({
            rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]),
        }));

        try {
            const response = await fetch('/api/shapes/union', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ shapes: shapesData }),
            });
            if (!response.ok) { setApiError(`Union failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            if (data.error) { setApiError(`Union failed: ${data.error}`); return; }
            if (!data.polygons || data.polygons.length === 0) return;

            const primaryRecord = shapes[allIds[0]];
            const baseLabel = (primaryRecord.label ?? primaryRecord.shapeClass).replace(/ \d+$/, '');
            const shapeClass = allIds.every(id => shapes[id].shapeClass === 'dumb-shape') ? 'dumb-shape' : 'smart-shape';

            const rings = backendPolygonsToRings(data.polygons);
            const resultInstance = createSvgShape(getActiveContainer(),rings);
            (resultInstance.node as SVGElement).classList.add(shapeClass);
            const newId = Date.now().toString();
            const existingLabels = Object.values(shapes).filter(s => !allIds.includes(s.id)).map(s => s.label ?? '');
            const newLabel = nextShapeLabel(baseLabel, existingLabels);
            const resultRecord: ShapeRecord = { id: newId, shapeClass, shapeInstance: resultInstance, label: newLabel };
            addHoverListeners(resultInstance, newId);

            cleanRedoStack();
            const sources = allIds.map(id => shapes[id]);
            pushUndoableAction({
                label: 'UNION_SHAPES',
                undo: () => {
                    resultRecord.shapeInstance.hide();
                    sources.forEach(source => {
                        elementToShapeIdRef.current.set(source.shapeInstance.node, source.id);
                        source.shapeInstance.show();
                    });
                    setShapes(prev => {
                        const next = { ...prev };
                        delete next[resultRecord.id];
                        for (const source of sources) next[source.id] = source;
                        return next;
                    });
                },
                redo: () => {
                    sources.forEach(source => source.shapeInstance.hide());
                    resultRecord.shapeInstance.show();
                    elementToShapeIdRef.current.set(resultRecord.shapeInstance.node, resultRecord.id);
                    setShapes(prev => {
                        const next = { ...prev, [resultRecord.id]: resultRecord };
                        for (const source of sources) delete next[source.id];
                        return next;
                    });
                },
            });
            for (const id of allIds) shapes[id].shapeInstance.hide();
            setShapes(prev => {
                const next = { ...prev, [newId]: resultRecord };
                for (const id of allIds) delete next[id];
                return next;
            });
            setSelectedShapeIds([[newId, [], []]]);
        } catch (err) {
            console.error('Union failed:', err);
            setApiError(`Union failed: ${err}`);
        }
    };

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

    /** {id, label} pairs for CreatePatternPanel dropdowns */
    const shapeEntries = useMemo(
        () => allShapesAcrossLayers.map(s => ({ id: s.id, label: s.label ?? s.id })),
        [allShapesAcrossLayers]
    );

    /** Shapes layers for CreatePatternPanel output_layers dropdown */
    const shapesLayerOptions = useMemo<ShapeLayerOption[]>(
        () => uniLayers
            .filter(l => l.kind === 'shapes')
            .map(l => ({ id: l.id, name: l.name, color: (l as import('./hooks/useUnifiedLayers').ShapesLayerMeta).color })),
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
        }, {} as Record<string, import('./CreatePatternPanel').PatternShapeEntry>),
        [allShapesAcrossLayers]
    );

    const loadedShapeEntries = useMemo(
        () => allShapesAcrossLayers.map(s => ({ id: s.id, label: s.label ?? s.id })),
        [allShapesAcrossLayers]
    );

    // shapes is already scoped to the active layer — no filter needed
    const activeLayerShapes = shapes;

    const handleZoomChange = useCallback((zoom: number) => {
        if (drawInstance.current) {
            const vbSize = 10000 / zoom;
            drawInstance.current.viewbox(
                viewBoxCenter.x - vbSize / 2,
                viewBoxCenter.y - vbSize / 2,
                vbSize,
                vbSize
            );
        }
    }, [viewBoxCenter]);

    const handleCombinationHoverShape = useCallback((id: ShapeId | null) => {
        Object.values(shapesRef.current).forEach(shape => {
            const hovered = shape.id === id;
            shape.shapeInstance.node.classList.toggle('hovered', hovered);
        });
        setHoveredShapeId(id ?? -1);
    }, []);

    const handleLatticeUpdate = useCallback((latticeData: { name: string; args: Record<string, unknown>; row_index: number; col_index: number }) => {
        setLatticeElementParams(prev => ({ ...prev, ...latticeData }));
    }, []);

    const handleInsertCenterElementCb = useCallback((polygons: number[][][][], latticeName: string, cellPositions?: [number, number, number][]) => {
        const targetLayerId = candidateInsertTargetLayerIdRef.current;
        candidateInsertTargetLayerIdRef.current = undefined;
        handleInsertLatticeAsDumbShapes(polygons, latticeName, true, cellPositions, targetLayerId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleInsertLatticeCb = useCallback((polygons: number[][][][], latticeName: string, cellPositions?: [number, number, number][]) => {
        const targetLayerId = candidateInsertTargetLayerIdRef.current;
        candidateInsertTargetLayerIdRef.current = undefined;
        handleInsertLatticeAsDumbShapes(polygons, latticeName, false, cellPositions, targetLayerId);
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
    useEffect(() => {
        if (ghostGroupRef.current) {
            ghostGroupRef.current.remove();
            ghostGroupRef.current = null;
        }
        if (!drawInstance.current) return;

        const hasPolygons = ghostPolygons?.length;
        const hasTextPath = !!ghostTextPathD;
        if (!hasPolygons && !hasTextPath) return;

        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        g.classList.add('ghost-overlay');

        if (hasPolygons && ghostPolygons) {
            // Each poly is [exterior, ...holes] (backend polygon format) — rendering only poly[0]
            // as a plain <polygon> silently dropped every hole, so ring-shaped smart shapes (e.g.
            // circle rings) previewed as solid fills with no gaps between rings. Build a proper
            // evenodd <path> per part instead, same construction the real shape rendering uses.
            for (const poly of backendPolygonsToRings(ghostPolygons)) {
                if (poly.exterior.length < 2) continue;
                const svgPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                svgPath.setAttribute('d', ringsToPathD([poly]));
                svgPath.setAttribute('fill-rule', 'evenodd');
                g.appendChild(svgPath);
            }
        }

        if (hasTextPath && ghostTextPathD) {
            // Compute bounding box from the path rings and scale to view
            const rings = svgPathDToRings(ghostTextPathD);
            if (rings.length > 0) {
                const allPts = rings.flatMap(r => r.exterior);
                const xs = allPts.map(p => p[0]), ys = allPts.map(p => p[1]);
                const minX = Math.min(...xs), maxX = Math.max(...xs);
                const minY = Math.min(...ys), maxY = Math.max(...ys);
                const pw = maxX - minX || 1, ph = maxY - minY || 1;
                const targetSize = Math.min(zoom * 300, Math.min(window.innerWidth, window.innerHeight) * 0.3);
                const scale = targetSize / Math.max(pw, ph);
                const tx = viewBoxCenter.x - (minX + pw / 2) * scale;
                const ty = viewBoxCenter.y - (minY + ph / 2) * scale;
                const svgPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                svgPath.setAttribute('d', ghostTextPathD);
                svgPath.setAttribute('transform', `translate(${tx},${ty}) scale(${scale})`);
                g.appendChild(svgPath);
            }
        }

        drawInstance.current.node.appendChild(g);
        ghostGroupRef.current = g;
        // zoom is read above to compute targetSize -- was missing from deps, meaning the ghost
        // preview's size didn't update live if you zoomed while it was showing (e.g. dragging a
        // new text-shape preview). Real bug, not a stale-but-safe omission: fixed by adding it.
    }, [ghostPolygons, ghostTextPathD, viewBoxCenter, zoom]);

    const renameShape = (id: string, newLabel: string) => {
        setShapes(prev => ({ ...prev, [id]: { ...prev[id], label: newLabel } }));
    };

    /** Scale + translate raw shapely coordinates into SVG space and insert as shapes.
     *  When polygons has more than one part, a <g> with one <path> per part is created. */
    /** treatLabelAsFinal: when true, `label` is already a complete, possibly user-edited name
     *  (e.g. SmartShapeForm's instanceName, itself pre-suggested via nextShapeLabel) — use it
     *  verbatim unless it collides, instead of numbering it again on top of its own number. */
    const insertSmartShape = (polygons: number[][][][], label: string, dumb = false, shapeName?: string, args?: Record<string, unknown>, targetLayerId?: string, transform?: { scale: number; tx: number; ty: number }, treatLabelAsFinal = false) => {
        if (!drawInstance.current || polygons.length === 0) return;
        const cls = dumb ? 'dumb-shape' : 'smart-shape';
        const origin: ShapeOriginData | undefined = (!dumb && shapeName) ? { type: 'smart', shapeName, args: args ?? {} } : undefined;

        const rings = backendPolygonsToRings(polygons).map(({ exterior, holes }) => ({
            exterior: exterior.map(([x, y]) => [x, y] as Point),
            holes: holes.map(hole => hole.map(([x, y]) => [x, y] as Point)),
        }));

        const container = targetLayerId
            ? (shapeLayerGroupsRef.current.get(targetLayerId) ?? drawInstance.current!)
            : getActiveContainer();

        const inst = rings.length > 1
            ? createSvgShapeGroup(container, rings)
            : createSvgShape(container, rings);
        (inst.node as SVGElement).classList.add(cls);
        const existingLabels = Object.values(shapesRef.current).map(s => s.label ?? '');
        // The suggested `label` can be stale (e.g. SmartShapeForm's instance-name field only
        // re-suggests when the shape type or its "n" changes, not on every keystroke/insert), so
        // it may already carry a trailing " N" from a previous suggestion. Strip that before
        // treating it as a fresh base — otherwise a collision falls back to numbering the
        // already-numbered string itself ("...Polygon 1" + " 1" -> "...Polygon 1 1") instead of
        // incrementing ("...Polygon 1" -> "...Polygon 2").
        const uniqueLabel = treatLabelAsFinal && !existingLabels.includes(label)
            ? label
            : nextShapeLabel(label.replace(/ \d+$/, ''), existingLabels);
        createShapes(new MouseEvent('click'), [{ shapeInstance: inst, shapeClass: cls, id: '', label: uniqueLabel, origin }], 'action', targetLayerId ?? uniActiveIdRef.current);
        setGhostPolygons(null);
    };

    /** Turns the JSON from /api/image/infer-stencil-layers into real shapes: one merged shape
     *  per color layer, filled with that layer's hex_color, positioned/scaled to match the source
     *  image layer's current svgX/svgY/svgW/svgH placement on the canvas.
     *  Holes: the pipeline now emits `parent_id` on every `is_hole` polygon (the polygon_id of its
     *  direct-parent contour, from OpenCV's RETR_TREE hierarchy) -- exteriors are turned into rings
     *  first, then each hole polygon is nested under the ring whose polygon_id it references. A
     *  hole whose parent_id doesn't match any exterior in this layer (e.g. the parent contour got
     *  filtered out by the pipeline's min-area safeguard) is dropped rather than guessed at. */
    const insertStencilLayers = (imgLayer: ImageLayerEntry, stencilData: {
        metadata: { canvas_width: number; canvas_height: number };
        layers: Array<{ stack_order: number; hex_color: string; polygons: Array<{ polygon_id: string; is_hole: boolean; parent_id: string | null; points: [number, number][] }> }>;
    }, targetLayerIdOverride?: string) => {
        if (!drawInstance.current) return;
        const { canvas_width, canvas_height } = stencilData.metadata;
        if (!canvas_width || !canvas_height) return;
        const scaleX = imgLayer.svgW / canvas_width;
        const scaleY = imgLayer.svgH / canvas_height;
        const targetLayerId = targetLayerIdOverride ?? uniActiveIdRef.current;
        const container = targetLayerIdOverride ? getOrCreateShapeLayerGroup(targetLayerId) : getActiveContainer();

        const sortedLayers = [...stencilData.layers].sort((a, b) => a.stack_order - b.stack_order);
        // Build every color layer's shape first, then insert them all via ONE createShapes call
        // below -- createShapes pushes a single CREATE_SHAPES undo entry per call covering every
        // item in its shapeObjArr, so batching here (instead of the previous per-color
        // createShapes call in this loop) is what makes the whole stencil-extraction result
        // undo/redo as one Ctrl+Z step rather than one step per color layer.
        const shapeObjArr: ShapeObjItem[] = [];
        const usedLabels = Object.values(shapesRef.current).map(s => s.label ?? '');
        for (const sl of sortedLayers) {
            const toCanvasPoints = (points: [number, number][]) =>
                points.map(([x, y]) => [imgLayer.svgX + x * scaleX, imgLayer.svgY + y * scaleY] as Point);

            const exteriors = sl.polygons.filter(p => !p.is_hole && p.points.length >= 3);
            const rings = exteriors.map(p => ({
                id: p.polygon_id,
                exterior: toCanvasPoints(p.points),
                holes: [] as Point[][],
            }));
            const ringById = new Map(rings.map(r => [r.id, r]));

            for (const hole of sl.polygons) {
                if (!hole.is_hole || hole.points.length < 3) continue;
                const parent = hole.parent_id ? ringById.get(hole.parent_id) : undefined;
                if (!parent) continue; // parent contour was filtered out upstream -- drop rather than guess
                parent.holes.push(toCanvasPoints(hole.points));
            }
            if (rings.length === 0) continue;

            const inst = rings.length > 1 ? createSvgShapeGroup(container, rings) : createSvgShape(container, rings);
            (inst.node as SVGElement).classList.add('dumb-shape');
            (inst.node as SVGElement).setAttribute('fill', sl.hex_color);
            (inst.node as SVGElement).setAttribute('fill-rule', 'nonzero');
            const uniqueLabel = nextShapeLabel(`Stencil ${sl.hex_color}`, usedLabels);
            usedLabels.push(uniqueLabel);
            shapeObjArr.push({ shapeInstance: inst, shapeClass: 'dumb-shape', id: '', label: uniqueLabel });
        }
        if (shapeObjArr.length > 0) {
            createShapes(new MouseEvent('click'), shapeObjArr, 'action', targetLayerId, true);
        }
    };

    /** Detect Pattern's "Use this candidate" action: maps a ranked lattice candidate (v1/v2
     *  vectors, side lengths, interior angle, classified `lattice_type` string -- see
     *  `detect_pattern.py`'s `candidates_to_json`) onto a lattice-insert-panel pre-fill and opens
     *  the Lattice tab. `detect_pattern.py` only gives a generalized parallelogram (two edge
     *  vectors), which every non-hexagonal lattice_type classification ("Square"/"Rectangular"/
     *  "Rhombic (Diamond)"/"Oblique (Skewed Parallelogram) Lattice") is actually a special case
     *  of, so those all map onto 'Quadrilateral Lattice' with computed widths/heights/angles/
     *  scale/rotation args -- a real, usable pre-fill, not just the type. "Hexagonal (Honeycomb)
     *  Lattice" maps onto 'Hexagon Lattice' by name only: that generator's params (rings/radius
     *  based, not edge-vector based) don't correspond to v1/v2 in any direct way, so only the
     *  TYPE is pre-selected there and cell size is left for the user to dial in manually. */
    const handleUseDetectedCandidate = (candidate: DetectCandidate, targetLayerId?: string) => {
        candidateInsertTargetLayerIdRef.current = targetLayerId;
        const rotation = Math.atan2(candidate.v1[1], candidate.v1[0]) * 180 / Math.PI;
        const isHex = candidate.lattice_type.startsWith('Hexagonal');
        setPendingLatticeSelection(isHex
            ? { name: 'Hexagon Lattice' }
            : {
                name: 'Quadrilateral Lattice',
                args: {
                    widths: [1.0],
                    heights: [candidate.length_v2 / Math.max(candidate.length_v1, 1e-6)],
                    angles: [90 - candidate.angle], // shear from orthogonal, degrees
                    angle_row: true,
                    shifts: [0.0],
                    scale: candidate.length_v1,
                    rotation,
                },
            });
        setActiveTab('lattice');
    };

    /** Insert a pattern as a two-level nested SVG group: one outer <g id="patternId"> containing
     *  one <g id="cellId"> per cell. Ungrouping the outer group yields per-cell shapes. */
    const insertPatternGrouped = (patternId: string, cells: { cell_id: string; polygons: number[][][][] }[], targetLayerId?: string) => {
        if (!drawInstance.current || cells.length === 0) return;
        const container = targetLayerId
            ? (shapeLayerGroupsRef.current.get(targetLayerId) ?? drawInstance.current!)
            : getActiveContainer();

        const patternCells: PatternCell[] = cells
            .map(c => ({ id: c.cell_id, rings: backendPolygonsToRings(c.polygons) }))
            .filter(c => c.rings.length > 0);

        if (patternCells.length === 0) return;

        const inst = createSvgNestedGroupShape(container, patternId, patternCells);
        (inst.node as SVGElement).classList.add('smart-shape');
        const uniqueLabel = nextShapeLabel('Pattern', Object.values(shapesRef.current).map(s => s.label ?? ''));
        createShapes(new MouseEvent('click'), [{ shapeInstance: inst, shapeClass: 'smart-shape', id: '', label: uniqueLabel }], 'action', targetLayerId ?? uniActiveIdRef.current);
        setGhostPolygons(null);
    };

    /** Call the backend to create a pattern and insert the result as shapes.
     *  If cachedPolygons is provided (preview was current), skips the API call entirely. */
    const handleCreatePattern = async (params: CreatePatternParams, cachedPolygons?: number[][][][]) => {
        setCreatePatternRunning(true);
        setCreatePatternError(null);
        try {
            let polygons: number[][][][] | null = null;
            let insertedByLayer = false;
            if (cachedPolygons && cachedPolygons.length > 0) {
                // Preview result is up-to-date — no need to re-fetch
                polygons = cachedPolygons;
            } else {
                // Build image transform: prefer fit_colors image layer, fall back to activeImageLayer
                const fitImgLayer = params.output_layer_assignment.fit_colors?.imageLayerId
                    ? imageLayerOptions.find(l => l.id === params.output_layer_assignment.fit_colors!.imageLayerId) ?? null
                    : null;
                const imgLayerForTransform = fitImgLayer ?? (activeImageLayer && activeImageLayer.pixels ? {
                    svgX: activeImageLayer.svgX, svgY: activeImageLayer.svgY,
                    svgW: activeImageLayer.svgW, svgH: activeImageLayer.svgH,
                    imgW: activeImageLayer.pixels.width, imgH: activeImageLayer.pixels.height,
                    dataUrl: activeImageLayer.dataUrl,
                } : null);
                const imageTransform = imgLayerForTransform ? {
                    anchor: [imgLayerForTransform.svgX, imgLayerForTransform.svgY] as [number, number],
                    resolution: [
                        imgLayerForTransform.svgW / imgLayerForTransform.imgW,
                        imgLayerForTransform.svgH / imgLayerForTransform.imgH,
                    ] as [number, number],
                    dataUrl: imgLayerForTransform.dataUrl ?? null,
                } : null;

                const res = await fetch('/api/create-pattern', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        lattice: params.lattice,
                        face_element_repetition: params.face_element_repetition,
                        proj_meth: params.proj_meth,
                        seed: params.seed ?? null,
                        alternate: params.alternate,
                        alternate_axis: params.alternate_axis,
                        cell_positions: params.alternate ? latticeCellPositionsByShapeIdRef.current[params.lattice] : undefined,
                        shapes: shapesDataForPattern,
                        image_transform: imageTransform,
                        output_layer_assignment: {
                            layers: params.output_layer_assignment.layers,
                            split_multipolygons: params.output_layer_assignment.split_multipolygons,
                            rule: params.output_layer_assignment.rule,
                            ...(params.output_layer_assignment.fit_colors ? {
                                fit_colors: {
                                    background_color: params.output_layer_assignment.fit_colors.backgroundColorRgb,
                                    tile_size: params.output_layer_assignment.fit_colors.tileSize,
                                    aggregation: params.output_layer_assignment.fit_colors.aggregation,
                                    penalty_exponent: params.output_layer_assignment.fit_colors.penaltyExponent,
                                }
                            } : {}),
                        },
                    }),
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error ?? 'Unknown error');
                console.log("data create-pattern 0",data)
                if (data.geoms_by_layer) {
                    type FlatLayer = number[][][][];
                    type GroupedLayer = { pattern_id: string; cells: { cell_id: string; polygons: number[][][][] }[] };
                    const byLayer = data.geoms_by_layer as Record<string, FlatLayer | GroupedLayer>;
                    const sharedTransform = { scale: 1, tx: 0, ty: 0 };
                    for (const [layerId, layerData] of Object.entries(byLayer)) {
                        if (Array.isArray(layerData)) {
                            // Legacy flat format
                            if ((layerData as FlatLayer).length > 0) {
                                insertSmartShape(layerData as FlatLayer, 'Pattern', false, undefined, undefined, layerId, sharedTransform);
                            }
                        } else {
                            // Grouped format: {pattern_id, cells: [{cell_id, polygons}]}
                            const grouped = layerData as GroupedLayer;
                            insertPatternGrouped(grouped.pattern_id, grouped.cells, layerId);
                        }
                    }
                    insertedByLayer = true;
                } else {
                    polygons = Array.isArray(data.polygons) && data.polygons.length ? data.polygons as number[][][][] : null;
                }
            }
            if (!insertedByLayer && polygons) insertSmartShape(polygons, 'Pattern', false);
            // Persist output layer colors to layer metadata
            for (const entry of params.output_layer_assignment.layers) {
                if (entry.layerId && entry.color !== null) {
                    uniUpdateLayerProps(entry.layerId, { color: entry.color });
                }
            }
        } catch (e: unknown) {
            setCreatePatternError(e instanceof Error ? e.message : String(e));
        } finally {
            setCreatePatternRunning(false);
        }
    };

    /** Insert a text shape converted from opentype.js path data. */
    const insertTextShape = (textParams: TextShapeParams, pathD: string, existingId?: string) => {
        if (!drawInstance.current || !pathD) return;
        const rawRings = svgPathDToRings(pathD);
        if (rawRings.length === 0) return;

        // Path is already at fontSize scale (SVG units) — just centre in the viewport
        const allPts = rawRings.flatMap(r => [...r.exterior, ...r.holes.flat()]);
        const xs = allPts.map(p => p[0]), ys = allPts.map(p => p[1]);
        const minX = Math.min(...xs), maxX = Math.max(...xs);
        const minY = Math.min(...ys), maxY = Math.max(...ys);
        const pw = maxX - minX || 1, ph = maxY - minY || 1;
        const tx = viewBoxCenter.x - (minX + pw / 2);
        const ty = viewBoxCenter.y - (minY + ph / 2);

        const rings: ShapeRings = rawRings.map(({ exterior, holes }) => ({
            exterior: exterior.map(([x, y]) => [x + tx, y + ty] as Point),
            holes: holes.map(hole => hole.map(([x, y]) => [x + tx, y + ty] as Point)),
        }));

        const origin: ShapeOriginData = { type: 'text', textParams };
        const label = nextShapeLabel('Text', Object.values(shapesRef.current).map(s => s.label ?? ''));
        const inst = createSvgShape(getActiveContainer(), rings);
        (inst.node as SVGElement).classList.add('text-shape');

        if (existingId && existingId in shapes) {
            // Update existing text shape
            shapes[existingId].shapeInstance.plot(rings);
            setShapes(prev => ({ ...prev, [existingId]: { ...prev[existingId], origin } }));
        } else {
            createShapes(new MouseEvent('click'), [{ shapeInstance: inst, shapeClass: 'smart-shape', id: '', label, origin }]);
        }
        setGhostTextPathD(null);
    };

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
    }, [selectedShapeIds, shapes]);

    const handleCutSelected = useCallback(() => {
        handleCopySelected();
        deleteShapes(selectedShapeIds.map(([id]) => id));
        setSelectedShapeIds([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [selectedShapeIds, shapes]);

    const handleRotateSelected = useCallback((angleDeg: number) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        if (rotCenterMode === 'group' && ids.length > 1) {
            const allPts = ids.flatMap(id => allExteriorPoints(shapes[id].shapeInstance.rings));
            const gcx = allPts.reduce((s, [x]) => s + x, 0) / allPts.length;
            const gcy = allPts.reduce((s, [, y]) => s + y, 0) / allPts.length;
            applyTransformToSelected(pts => rotatePointsAround(pts, angleDeg, gcx, gcy));
        } else if (rotCenterMode === 'origin') {
            applyTransformToSelected(pts => rotatePointsAround(pts, angleDeg, 0, 0));
        } else if (rotCenterMode === 'custom') {
            applyTransformToSelected(pts => rotatePointsAround(pts, angleDeg, customRotCenter[0], customRotCenter[1]));
        } else if (['bottom-left', 'bottom-right', 'top-left', 'top-right'].includes(rotCenterMode)) {
            applyTransformToSelected(pts => { const [cx, cy] = getOriginForPoints(pts, rotCenterMode); return rotatePointsAround(pts, angleDeg, cx, cy); });
        } else {
            applyTransformToSelected(pts => rotatePointsAroundCentroid(pts, angleDeg));
        }
    }, [applyTransformToSelected, rotCenterMode, customRotCenter, selectedShapeIds, shapes]);

    const handleScaleSelected = useCallback((xfact: number, yfact: number, origin: string | [number, number] = 'center') => {
        applyTransformToSelected(pts => { const [cx, cy] = getOriginForPoints(pts, origin); return pts.map(([x, y]) => [cx + (x - cx) * xfact, cy + (y - cy) * yfact]); });
    }, [applyTransformToSelected]);

    const handleSkewSelected = useCallback((xs: number, ys: number, origin: string | [number, number] = 'center') => {
        applyTransformToSelected(pts => { const [cx, cy] = getOriginForPoints(pts, origin); const tanX = Math.tan((xs * Math.PI) / 180), tanY = Math.tan((ys * Math.PI) / 180); return pts.map(([x, y]) => [x + tanX * (y - cy), y + tanY * (x - cx)]); });
    }, [applyTransformToSelected]);

    const handleBufferSelected = useCallback(async (distance: number) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        const shapesData = ids.map(id => ({ id, rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) }));
        try {
            const response = await fetch('/api/shapes/transform', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'buffer', shapes: shapesData, kwargs: { distance } }),
            });
            if (!response.ok) { setApiError(`Buffer failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            applyRingsMapToShapes(ringsMap);
        } catch (err) {
            console.error('Buffer failed:', err);
            setApiError(`Buffer failed: ${err}`);
        }
    }, [selectedShapeIds, shapes, applyRingsMapToShapes]);
    useEffect(() => { handleBufferSelectedRef.current = handleBufferSelected; }, [handleBufferSelected]);

    const handleSimplifySelected = useCallback(async (tolerance: number) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        const shapesData = ids.map(id => ({ id, rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) }));
        try {
            const response = await fetch('/api/shapes/transform', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'simplify', shapes: shapesData, kwargs: { tolerance } }),
            });
            if (!response.ok) { setApiError(`Simplify failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            applyRingsMapToShapes(ringsMap);
        } catch (err) {
            console.error('Simplify failed:', err);
            setApiError(`Simplify failed: ${err}`);
        }
    }, [selectedShapeIds, shapes, applyRingsMapToShapes]);

    const handleAddSkeletonToSelected = useCallback(async (kwargs: { progress: number; hole_bias: number; join_style: number; mitre_limit: number; resolution: number; simplify_tolerance: number; dist_factor: number }) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        if (ids.length === 0 || !drawInstance.current) return;
        const shapesData = ids.map(id => ({ id, rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) }));
        try {
            const response = await fetch('/api/shapes/skeleton', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ shapes: shapesData, kwargs }),
            });
            if (!response.ok) { setApiError(`Skeleton failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            cleanRedoStack();
            const allExistingLabels = () => Object.values(shapes).map(s => s.label ?? '');
            for (const { id: origId, polygons } of data.shapes) {
                if (!polygons || polygons.length === 0) continue;
                const origShape = shapes[origId];
                const shapeClass = origShape?.shapeClass === 'dumb-shape' ? 'dumb-shape' : 'smart-shape';
                const origLabel = origShape?.label ?? origId;
                const skelLabel = nextShapeLabel(`${origLabel} Skel`, allExistingLabels());
                const rings = backendPolygonsToRings(polygons);
                const newId = Date.now().toString();
                const resultInstance = createSvgShape(getActiveContainer(),rings);
                (resultInstance.node as SVGElement).classList.add(shapeClass);
                addHoverListeners(resultInstance, newId);
                const resultRecord: ShapeRecord = { id: newId, shapeClass, shapeInstance: resultInstance, label: skelLabel };
                pushUndoableAction({
                    label: 'UNION_SHAPES',
                    undo: () => {
                        resultRecord.shapeInstance.hide();
                        setShapes(prev => {
                            const next = { ...prev };
                            delete next[resultRecord.id];
                            return next;
                        });
                    },
                    redo: () => {
                        resultRecord.shapeInstance.show();
                        elementToShapeIdRef.current.set(resultRecord.shapeInstance.node, resultRecord.id);
                        setShapes(prev => ({ ...prev, [resultRecord.id]: resultRecord }));
                    },
                });
                setShapes(prev => ({ ...prev, [newId]: resultRecord }));
            }
        } catch (err) {
            console.error('Skeleton failed:', err);
            setApiError(`Skeleton failed: ${err}`);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [selectedShapeIds, shapes, drawInstance]);

    const rerollSmartShape = async () => {
        if (selectedShapeIds.length !== 1) return;
        const id = selectedShapeIds[0][0];
        const shape = shapes[id];
        if (!shape || shape.origin?.type !== 'smart') return;
        const { shapeName, args } = shape.origin;
        if (!drawInstance.current) return;
        try {
            const res = await fetch('/api/load-interface/smart-shapes/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ shape_name: shapeName, args: prepareArgsForApi(args as Record<string, unknown>) }),
            });
            if (!res.ok) { setApiError(`Re-roll failed: ${await extractApiErrorMessage(res)}`); return; }
            const data = await res.json();
            if (data.error) { setApiError(`Re-roll failed: ${data.error}`); return; }
            if (!data.polygons?.length) return;
            const polygons: number[][][][] = data.polygons;
            const cls = shape.shapeClass;
            const rings = backendPolygonsToRings(polygons).map(({ exterior, holes }) => ({
                exterior: exterior.map(([x, y]: [number, number]) => [x, y] as Point),
                holes: holes.map(hole => hole.map(([x, y]: [number, number]) => [x, y] as Point)),
            }));
            getAllInstances(shape).forEach(inst => inst.hide());
            const newId = Date.now().toString();
            const newInst = createSvgShape(getActiveContainer(),rings);
            (newInst.node as SVGElement).classList.add(cls);
            addHoverListeners(newInst, newId);
            const newRecord: ShapeRecord = {
                id: newId, shapeClass: cls,
                shapeInstance: newInst,
                label: shape.label,
                origin: { type: 'smart', shapeName, args },
            };
            pushUndoableAction({
                label: 'UNION_SHAPES',
                undo: () => {
                    newRecord.shapeInstance.hide();
                    elementToShapeIdRef.current.set(shape.shapeInstance.node, shape.id);
                    shape.shapeInstance.show();
                    setShapes(prev => {
                        const next = { ...prev };
                        delete next[newRecord.id];
                        next[shape.id] = shape;
                        return next;
                    });
                },
                redo: () => {
                    shape.shapeInstance.hide();
                    newRecord.shapeInstance.show();
                    elementToShapeIdRef.current.set(newRecord.shapeInstance.node, newRecord.id);
                    setShapes(prev => {
                        const next = { ...prev, [newRecord.id]: newRecord };
                        delete next[shape.id];
                        return next;
                    });
                },
            });
            setShapes(prev => { const next = { ...prev, [newId]: newRecord }; delete next[id]; return next; });
            setSelectedShapeIds([[newId, [], []]]);
        } catch (e) {
            console.error('Re-roll failed:', e);
            setApiError(`Re-roll failed: ${e}`);
        }
    };

    /**
     * Batch re-roll smart-shape inputs for a shape module.
     * Unlike rerollSmartShape (which creates a new ID), this updates shapes in-place
     * so the module chain's shape references remain valid and the preview auto-regenerates
     * when shapesFullData changes.
     */
    const handleModuleReroll = async (
        toReroll: { id: string; shapeName: string; args: Record<string, unknown>; scale?: [number, number] }[]
    ) => {
        if (!drawInstance.current || toReroll.length === 0) return;
        try {
            const res = await fetch('/api/reroll', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    shapes: toReroll.map(s => ({
                        id: s.id,
                        shape_name: s.shapeName,
                        args: prepareArgsForApi(s.args),
                        scale: s.scale ?? [1, 1],
                    })),
                }),
            });
            if (!res.ok) { setApiError(`Module re-roll failed: ${await extractApiErrorMessage(res)}`); return; }
            const data = await res.json();
            const results: { id: string; polygons?: number[][][][]; realizations?: Record<string, unknown>; error?: string }[] = data.results ?? [];

            setShapes(prev => {
                const next = { ...prev };
                for (const result of results) {
                    const { id, polygons, realizations } = result;
                    if (!polygons?.length) continue;
                    const shape = next[id];
                    if (!shape || shape.origin?.type !== 'smart') continue;

                    const rings = backendPolygonsToRings(polygons).map(({ exterior, holes }) => ({
                        exterior: exterior.map(([x, y]: [number, number]) => [x, y] as Point),
                        holes: holes.map(hole => hole.map(([x, y]: [number, number]) => [x, y] as Point)),
                    }));

                    // Build updated args: merge realizations so the module re-executes
                    // with the same concrete values (no double-randomize on next chain run)
                    const prevOrigin = shape.origin as { type: 'smart'; shapeName: string; args: Record<string, unknown> };
                    const updatedArgs = { ...prevOrigin.args } as Record<string, unknown>;
                    if (realizations) {
                        for (const [k, realized] of Object.entries(realizations)) {
                            const existing = updatedArgs[k];
                            if (existing && typeof existing === 'object' && '__type__' in (existing as object)) {
                                updatedArgs[k] = { ...(existing as Record<string, unknown>), realization: realized };
                            } else if (Array.isArray(existing) && Array.isArray(realized)) {
                                updatedArgs[k] = (existing as unknown[]).map((item, i) =>
                                    item && typeof item === 'object' && '__type__' in (item as object)
                                        ? { ...(item as Record<string, unknown>), realization: (realized as unknown[])[i] }
                                        : item
                                );
                            }
                        }
                    }

                    // Rebuild the SVG instance with new rings (in-place, same ID)
                    getAllInstances(shape).forEach(inst => inst.hide());
                    const newInst = createSvgShape(getActiveContainer(), rings);
                    (newInst.node as SVGElement).classList.add(shape.shapeClass);
                    addHoverListeners(newInst, id);

                    next[id] = {
                        ...shape,
                        shapeInstance: newInst,
                        origin: { ...prevOrigin, args: updatedArgs },
                    };
                }
                return next;
            });
        } catch (e) {
            console.error('Module re-roll failed:', e);
            setApiError(`Module re-roll failed: ${e}`);
        }
    };

    /** Replace the currently selected smart shape with newly generated polygons (from the Edit shape form). */
    const updateSmartShape = (polygons: number[][][][], dumb = false, shapeName?: string, args?: Record<string, unknown>) => {
        if (selectedShapeIds.length !== 1 || !drawInstance.current || polygons.length === 0) return;
        const id = selectedShapeIds[0][0];
        const shape = shapes[id];
        if (!shape) return;
        cleanRedoStack();
        const cls = dumb ? 'dumb-shape' : 'smart-shape';
        const origin: ShapeOriginData | undefined = (!dumb && shapeName) ? { type: 'smart', shapeName, args: args ?? {} } : undefined;
        const rings = backendPolygonsToRings(polygons).map(({ exterior, holes }) => ({
            exterior: exterior.map(([x, y]) => [x, y] as Point),
            holes: holes.map(hole => hole.map(([x, y]) => [x, y] as Point)),
        }));
        getAllInstances(shape).forEach(inst => inst.hide());
        const newId = Date.now().toString();
        const newInst = createSvgShape(getActiveContainer(),rings);
        (newInst.node as SVGElement).classList.add(cls);
        addHoverListeners(newInst, newId);
        const newRecord: ShapeRecord = {
            id: newId, shapeClass: cls,
            shapeInstance: newInst,
            label: shape.label,
            origin,
        };
        pushUndoableAction({
            label: 'UNION_SHAPES',
            undo: () => {
                newRecord.shapeInstance.hide();
                elementToShapeIdRef.current.set(shape.shapeInstance.node, shape.id);
                shape.shapeInstance.show();
                setShapes(prev => {
                    const next = { ...prev };
                    delete next[newRecord.id];
                    next[shape.id] = shape;
                    return next;
                });
            },
            redo: () => {
                shape.shapeInstance.hide();
                newRecord.shapeInstance.show();
                elementToShapeIdRef.current.set(newRecord.shapeInstance.node, newRecord.id);
                setShapes(prev => {
                    const next = { ...prev, [newRecord.id]: newRecord };
                    delete next[shape.id];
                    return next;
                });
            },
        });
        setShapes(prev => { const next = { ...prev, [newId]: newRecord }; delete next[id]; return next; });
        setSelectedShapeIds([[newId, [], []]]);
        setGhostPolygons(null);
    };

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
    const handleCommitLineParams = useCallback(async (newParams: LinePenOptions) => {
        if (selectedShapeIds.length !== 1) return;
        const id = selectedShapeIds[0][0];
        const shape = shapesRef.current[id];
        if (!shape || !shape.skeleton || shape.origin?.type !== 'line') return;

        const baseline = (lineDragBaselineRef.current && lineDragBaselineRef.current.id === id)
            ? lineDragBaselineRef.current
            : { id, rings: cloneRings(shape.shapeInstance.rings), origin: shape.origin };
        lineDragBaselineRef.current = null;

        const polyPts = drawStyledLine(shape.skeleton.path, shape.skeleton.timestamps, newParams, tipCacheRef);
        let rings: ShapeRings = polyPts.map(pts => ({ exterior: pts, holes: [] as Point[][] }));
        if (newParams.smoothOnCreate) {
            try {
                const width = newParams.penScaleX * 2;
                const res = await perfFetch('draw-brush', '/api/line/post-process', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        rings: rings.map(r => [r.exterior, ...r.holes]),
                        smooth: newParams.smoothOnCreate,
                        simplify_tolerance: (newParams.smoothSimplifyTolerance / 100) * width,
                        buffer_distance: (newParams.smoothBufferDistance / 100) * width,
                        pen_scale_y: newParams.penScaleX * (newParams.penScaleYPercent / 100), tip_rotation: newParams.tipRotation,
                    }),
                });
                if (res.ok) {
                    const data = await res.json();
                    if (data.polygons?.length > 0) rings = backendPolygonsToRings(data.polygons);
                }
            } catch {
                // Smoothing fetch failed — fall back to the un-smoothed rings already computed above.
            }
        }

        const oldRings = baseline.rings;
        const oldOrigin = baseline.origin;
        const newRings = rings;
        shape.shapeInstance.plot(newRings);
        const newOrigin: ShapeOriginData = { type: 'line', lineParams: { ...newParams } };

        cleanRedoStack();
        setShapes(prev => {
            if (!(id in prev)) return prev;
            return { ...prev, [id]: { ...prev[id], origin: newOrigin } };
        });
        pushUndoableAction({
            label: 'UPDATE_LINE_PARAMS',
            undo: () => {
                setShapes(prev => {
                    if (!(id in prev)) return prev;
                    prev[id].shapeInstance.plot(oldRings);
                    return { ...prev, [id]: { ...prev[id], origin: oldOrigin } };
                });
            },
            redo: () => {
                setShapes(prev => {
                    if (!(id in prev)) return prev;
                    prev[id].shapeInstance.plot(newRings);
                    return { ...prev, [id]: { ...prev[id], origin: newOrigin } };
                });
            },
        });
        sendSvgToBackend([{ shapeInstance: shape.shapeInstance, shapeClass: shape.shapeClass, id, label: shape.label }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [selectedShapeIds]);

    /** Append (or merge-with-last, see `appendOrMergeChainOp`) a `rotate`/`scale`/`skew` operation
     *  onto a Module shape's own chain and rebuild it via `/api/chain/execute` — the module
     *  equivalent of how a smart shape's bbox/rotate/skew handle drag writes straight into
     *  `origin.args` and regenerates from its own recipe (see the smart-shape branches in the
     *  bbox-drag and rotate/skew-drag finalize blocks above) instead of only transforming the
     *  already-built polygon. Fire-and-forget: the raw affine transform already applied to the
     *  live SVG by the caller stays as the immediate visual result; this replaces it with the
     *  authoritative backend-rebuilt geometry (and the updated chain/module recipe) once the
     *  round-trip resolves. No-ops silently if the shape's origin isn't `type: 'module'` by then
     *  (e.g. selection changed mid-flight) or the rebuild fails.
     *  Note: only rotate/scale/skew/translate are additive (see ADDITIVE_OP_MERGERS in
     *  shapeModule.ts) — this helper is only ever called with those operation kinds. */
    const rebuildModuleShapeWithOp = useCallback(async (
        id: ShapeId,
        operation: 'rotate' | 'scale' | 'skew',
        params: Record<string, unknown>,
    ) => {
        const shape = shapesRef.current[id];
        const origin = shape?.origin;
        if (!shape || origin?.type !== 'module') return;
        const newChainNode = appendOrMergeChainOp(origin.chainNode, operation, params);
        try {
            const res = await fetch('/api/chain/execute', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chain: newChainNode, shapes: shapesDataForPattern }),
            });
            if (!res.ok) { console.error('Module chain rebuild failed:', await extractApiErrorMessage(res)); return; }
            const data = await res.json();
            if (data.error || !data.polygons?.length) { console.error('Module chain rebuild failed:', data.error); return; }

            const curShape = shapesRef.current[id];
            if (!curShape || curShape.origin?.type !== 'module') return; // selection/shape changed mid-flight
            const oldRings = cloneRings(curShape.shapeInstance.rings);
            const oldOrigin = curShape.origin;
            const newRings = backendPolygonsToRings(data.polygons);
            const newOrigin: ShapeOriginData = { type: 'module', module: chainNodeToShapeModule(newChainNode), chainNode: newChainNode };

            curShape.shapeInstance.plot(newRings);
            cleanRedoStack();
            setShapes(prev => (id in prev ? { ...prev, [id]: { ...prev[id], origin: newOrigin } } : prev));
            pushUndoableAction({
                label: 'UPDATE_SHAPES',
                undo: () => {
                    setShapes(prev => {
                        if (!(id in prev)) return prev;
                        prev[id].shapeInstance.plot(oldRings);
                        return { ...prev, [id]: { ...prev[id], origin: oldOrigin } };
                    });
                },
                redo: () => {
                    setShapes(prev => {
                        if (!(id in prev)) return prev;
                        prev[id].shapeInstance.plot(newRings);
                        return { ...prev, [id]: { ...prev[id], origin: newOrigin } };
                    });
                },
            });
            sendSvgToBackend([{ shapeInstance: curShape.shapeInstance, shapeClass: curShape.shapeClass, id, label: curShape.label }]);
        } catch (err) {
            console.error('Module chain rebuild failed:', err);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [shapesDataForPattern]);
    useEffect(() => { rebuildModuleShapeWithOpRef.current = rebuildModuleShapeWithOp; }, [rebuildModuleShapeWithOp]);

    /** Replace the currently selected shape module with newly computed polygons. */
    const updateModuleShape = (polygons: number[][][][], _label: string, dumb = false, module?: ShapeModuleData, chainNode?: ChainNodeData) => {
        if (selectedShapeIds.length !== 1 || !drawInstance.current || polygons.length === 0) return;
        const id = selectedShapeIds[0][0];
        const shape = shapes[id];
        if (!shape) return;
        cleanRedoStack();
        const cls = dumb ? 'dumb-shape' : 'module-shape';
        const origin: ShapeOriginData | undefined = (!dumb && module && chainNode) ? { type: 'module', module, chainNode } : undefined;
        const rings = backendPolygonsToRings(polygons);
        getAllInstances(shape).forEach(inst => inst.hide());
        const newId = Date.now().toString();
        const newInst = createSvgShape(getActiveContainer(),rings);
        (newInst.node as SVGElement).classList.add(cls);
        addHoverListeners(newInst, newId);
        const newRecord: ShapeRecord = {
            id: newId, shapeClass: cls,
            shapeInstance: newInst,
            label: shape.label,
            origin,
        };
        pushUndoableAction({
            label: 'UNION_SHAPES',
            undo: () => {
                newRecord.shapeInstance.hide();
                elementToShapeIdRef.current.set(shape.shapeInstance.node, shape.id);
                shape.shapeInstance.show();
                setShapes(prev => {
                    const next = { ...prev };
                    delete next[newRecord.id];
                    next[shape.id] = shape;
                    return next;
                });
            },
            redo: () => {
                shape.shapeInstance.hide();
                newRecord.shapeInstance.show();
                elementToShapeIdRef.current.set(newRecord.shapeInstance.node, newRecord.id);
                setShapes(prev => {
                    const next = { ...prev, [newRecord.id]: newRecord };
                    delete next[shape.id];
                    return next;
                });
            },
        });
        setShapes(prev => { const next = { ...prev, [newId]: newRecord }; delete next[id]; return next; });
        setSelectedShapeIds([[newId, [], []]]);
    };

    const insertModuleResult = (polygons: number[][][][], label: string, dumb = false, module?: ShapeModuleData, chainNode?: ChainNodeData) => {
        if (!drawInstance.current || polygons.length === 0) return;
        cleanRedoStack();
        const allExistingLabels = () => Object.values(shapes).map(s => s.label ?? '');
        const finalLabel = nextShapeLabel(label, allExistingLabels());
        const cls = dumb ? 'dumb-shape' : 'module-shape';
        const origin: ShapeOriginData | undefined = (!dumb && module && chainNode) ? { type: 'module', module, chainNode } : undefined;
        const rings = backendPolygonsToRings(polygons);
        const newId = Date.now().toString();
        const resultInstance = createSvgShape(getActiveContainer(),rings);
        (resultInstance.node as SVGElement).classList.add(cls);
        addHoverListeners(resultInstance, newId);
        const resultRecord: ShapeRecord = {
            id: newId, shapeClass: cls,
            shapeInstance: resultInstance,
            label: finalLabel,
            origin,
        };
        pushUndoableAction({
            label: 'UNION_SHAPES',
            undo: () => {
                resultRecord.shapeInstance.hide();
                setShapes(prev => {
                    const next = { ...prev };
                    delete next[resultRecord.id];
                    return next;
                });
            },
            redo: () => {
                resultRecord.shapeInstance.show();
                elementToShapeIdRef.current.set(resultRecord.shapeInstance.node, resultRecord.id);
                setShapes(prev => ({ ...prev, [resultRecord.id]: resultRecord }));
            },
        });
        setShapes(prev => ({ ...prev, [newId]: resultRecord }));
        if (!dumb) setLastModuleId(newId);
    };

    const handleRemoveCollinear = useCallback(async (kwargs: { tolerance: number }) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        const shapesData = ids.map(id => ({ id, rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) }));
        try {
            const response = await fetch('/api/shapes/transform', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'remove_collinear_points', shapes: shapesData, kwargs }),
            });
            if (!response.ok) { setApiError(`Remove collinear failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            applyRingsMapToShapes(ringsMap);
        } catch (err) { console.error('Remove collinear failed:', err); setApiError(`Remove collinear failed: ${err}`); }
    }, [selectedShapeIds, shapes, applyRingsMapToShapes]);

    const handleDensifyPolygon = useCallback(async (kwargs: { points_per_segment: number }) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        const shapesData = ids.map(id => ({ id, rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) }));
        try {
            const response = await fetch('/api/shapes/transform', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'densify_polygon', shapes: shapesData, kwargs }),
            });
            if (!response.ok) { setApiError(`Densify failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            applyRingsMapToShapes(ringsMap);
        } catch (err) { console.error('Densify failed:', err); setApiError(`Densify failed: ${err}`); }
    }, [selectedShapeIds, shapes, applyRingsMapToShapes]);

    const handleDensifySmart = useCallback(async (kwargs: { iterations: number; curvature_influence: number; sharp_corner_threshold: number }) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        const shapesData = ids.map(id => ({ id, rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) }));
        try {
            const response = await fetch('/api/shapes/transform', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'densify_smart', shapes: shapesData, kwargs }),
            });
            if (!response.ok) { setApiError(`Densify smart failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            applyRingsMapToShapes(ringsMap);
        } catch (err) { console.error('Densify smart failed:', err); setApiError(`Densify smart failed: ${err}`); }
    }, [selectedShapeIds, shapes, applyRingsMapToShapes]);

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
            const cb = clipboardRef.current;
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
            {/* LEFT PANEL — image filters (image mode) or narrow icon toolbar (shapes mode) */}
            {isImageMode ? (
                <Col md={2} lg={2} className="bg-light border-end p-0 shadow-sm" style={{ overflowY: 'auto', minWidth: '190px', fontSize: '0.8rem' }}>
                    <div className="d-flex align-items-center justify-content-between px-2 py-1 border-bottom bg-white">
                        <span className="fw-semibold" style={{ fontSize: '0.85rem' }}>Image Filters</span>
                        <div className="d-flex gap-1">
                            <button className="btn btn-sm btn-outline-secondary" onClick={imgUndo} disabled={imgUndoStack.length === 0} title="Undo (Ctrl+Z)">↩</button>
                            <button className="btn btn-sm btn-outline-secondary" onClick={imgRedo} disabled={imgRedoStack.length === 0} title="Redo (Ctrl+Y)">↪</button>
                        </div>
                    </div>
                    <ImageFiltersPanel
                        selectedLayer={activeImageLayer}
                        selectedId={isImageMode ? uniActiveId : null}
                        shapesLayers={shapesLayerOptions}
                        onCreateShapesFromStencilLayers={(layer, data, targetLayerId) =>
                            insertStencilLayers(layer as ImageLayerEntry, data, targetLayerId === NEW_LAYER_SENTINEL ? uniAddShapesLayer() : targetLayerId)}
                        onUseDetectedCandidate={(candidate, targetLayerId) =>
                            handleUseDetectedCandidate(candidate, targetLayerId === NEW_LAYER_SENTINEL ? uniAddShapesLayer() : targetLayerId)}
                        onApplyFilter={uniApplyFilter}
                        onLoadFromImageEl={(img, fileName) => {
                            // Cover the current shapes (lattice) bounding box if shapes exist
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
                        }}
                        onLoadFromUrl={imgLoadFromUrl}
                        onAddColorScoreLayer={addColorScoreLayer}
                    />
                </Col>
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
                linePenOptions={linePenOptions} setLinePenOptions={setLinePenOptions}
                shapes={shapes}
                autoMergeOnDraw={autoMergeOnDraw} setAutoMergeOnDraw={setAutoMergeOnDraw}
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
                <div ref={drawingAreaRef} id="drawing-area" data-testid="shapes-canvas" className={get_discrete_zoom_class(zoom)} style={{ flex: 1, minHeight: 0, overflow: 'hidden', position: 'relative', '--zoom': zoom, cursor: isPanning ? 'grabbing' : (shapeType === 'pan' ? 'grab' : undefined) } as React.CSSProperties}>
                    {svgIsReady && drawInstance.current && (
                        <>
                        <SvgGrid
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            showGrid={showGrid}
                            size={200}
                            showLatticeElement={activeTab==='lattice'}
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
                    {/* Draggable anchor/vanishing_point/concentric_offset markers for the
                        currently-open SmartShapeForm (insert or update mode) */}
                    {svgIsReady && drawInstance.current && offsetMarkers && (
                        <OffsetPointsOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            markers={offsetMarkers}
                        />
                    )}
                    {/* Draggable curvature handle for the currently-open LatticeElementForm */}
                    {svgIsReady && drawInstance.current && curvatureHandle && (
                        <CurvatureHandleOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            handle={curvatureHandle}
                        />
                    )}
                    {/* Ring-radius visualization for selected smart shapes with a `rings` arg —
                        first part of the interactive ring/cut editing feature (read-only for now). */}
                    {svgIsReady && drawInstance.current && selectedShapeIds.length >= 1 && (
                        <RingOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            selectedShapeIds={selectedShapeIds}
                            shapes={shapes}
                        />
                    )}
                    {/* Interactive cut-line handles (ROADMAP 0.3) — rendered last among the canvas
                        overlays (after BoundingBoxOverlay/RingOverlay) so its handles portal in
                        after theirs and sit in the foreground relative to the bbox handles. */}
                    {svgIsReady && drawInstance.current && cutMarkers && (
                        <CutOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            markers={cutMarkers}
                        />
                    )}
                    {/* Draggable ring-radius handles + "+" add-cut/add-ring buttons (ROADMAP 0.3,
                        remaining "improved handles" pieces) — rendered last, same foreground
                        reasoning as CutOverlay above. */}
                    {svgIsReady && drawInstance.current && (ringMarkers || addMarkers) && (
                        <RingHandleOverlay
                            svgRef={drawInstance.current.node as SVGSVGElement}
                            ringMarkers={ringMarkers}
                            addMarkers={addMarkers}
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
                    onFitToShapes={fitToShapes}
                    showImageBackground={isImageMode ? undefined : showImageBackground}
                    setShowImageBackground={isImageMode ? undefined : setShowImageBackground}
                    onZoomChange={handleZoomChange}
                    cursorPosRef={cursorPosRef}
                >
                    <ZoomBridge onReady={fn => { zoomSetterRef.current = fn; }} />
                </ShapeFooter>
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
                                { id: 'pattern', label: 'PATTERN', icon: 'bi-grid-3x3' }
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
                        </div>
                    </div>
                )}

                {/* TOP SECTION — Scrollable Content Area */}
                <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px' }}>
                    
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
                                    onInsert={(polygons, label, dumb, shapeName, args) =>
                                        insertSmartShape(polygons, label, dumb, shapeName, args, undefined, undefined, true)}
                                    existingLabels={Object.values(shapes).map(s => s.label ?? '')}
                                    preloadedShapesData={preloadedShapesData}
                                    preloadedRandomizersData={preloadedRandomizersData}
                                    preloadedWiggleDefaults={preloadedWiggleDefaults}
                                    onStartAnchorPick={onStartAnchorPick}
                                    imageLayers={imageLayerOptions}
                                    shapeLayers={shapesLayerOptions}
                                    viewBoxCenter={viewBoxCenter}
                                    onOffsetMarkersChange={setOffsetMarkers}
                                />
                            )}

                            {/* 4. MODULE TAB */}
                            {activeTab === 'module' && (
                                <ShapeModulePanel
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
                                        shapeEntries={loadedShapeEntries}
                                        shapesFullData={shapesDataForPattern}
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

                            
                        </div>
                    )}

                </div>
                        
                {/* LOWER AREA — ShapesList + UnifiedLayersPanel share a fixed max-height */}
                <div style={{ flexShrink: 0, maxHeight: '50%', display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
                    {/* ShapesList — scrollable, takes available space */}
                    <div className="bg-white" style={{ 
                        flex: 1, 
                        minHeight: '100px', // Verhindert, dass es komplett verschwindet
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
                                onSelectShape={(id, e) => selectShapes(e.nativeEvent, [[id, [], []]])}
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

                    {/* UnifiedLayersPanel — capped at 30vh so ShapesList always has room */}
                    <div style={{
                        flex: 1, 
                        minHeight: '200px', 
                        maxHeight: '10000px', // Optionaler Cap, damit Layers nicht alles dominiert
                        overflowY: 'auto',
                        background: '#f8f9fa',
                        borderTop: '1px solid #dee2e6'
                    }}>
                        <UnifiedLayersPanel
                            layers={uniLayers}
                            activeId={uniActiveId}
                            allHidden={uniAllHidden}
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
                            onFitToLayer={id => {
                                const layer = uniLayers.find(l => l.id === id);
                                if (!layer || layer.kind !== 'image') return;
                                const maxDim = Math.max(layer.svgW, layer.svgH, 1);
                                setZoom(Math.min(9000 / maxDim, 10));
                                setViewBoxCenter({ x: layer.svgX + layer.svgW / 2, y: layer.svgY + layer.svgH / 2 });
                            }}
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
