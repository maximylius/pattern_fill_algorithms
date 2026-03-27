import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { SVG } from '@svgdotjs/svg.js';
import type { Svg } from '@svgdotjs/svg.js';
import '@svgdotjs/svg.draw.js';
import { Col } from 'react-bootstrap';
import SmartShapeForm, { type SmartShapesData, type RandomizersData, type ShapeParams } from './SmartShapeForm';
import CombinationPanel, { type CombinationOp } from './CombinationPanel';
import ChainModulesPanel from './ChainModulesPanel';
import ShapePropsPanel from './ShapePropsPanel';
import LatticeElementPanel from './LatticeElementPanel';
import ShapeToolbar from './ShapeToolbar';
import ShapeFooter from './ShapeFooter';
import ShapesList from './ShapesList';
import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap/dist/js/bootstrap.bundle.min.js';
import SvgGrid from './svg_grid';
import SvgPoints from './svg_points';
import BoundingBoxOverlay from './BoundingBoxOverlay';
import { createSvgShape, ringsFromExterior, backendPolygonsToRings, transformRings, allExteriorPoints, cloneRings } from './svg_shape';
import type { ShapeRings, SvgShape } from './types';
import type {
    Point,
    ShapeId,
    SelectedShapeEntry,
    SvgPolygon,
    ShapeRecord,
    ShapesDict,
    ShapeObjItem,
    OriginType,
    UndoRedoAction,
    DumbShapeKind,
    SelectionMode,
    ShapeOriginData,
    ChainNodeData,
} from './types';

/** Map toolbar lattice types to API lattice names */
const LATTICE_TYPE_TO_API_NAME: Record<string, string> = {
    'Square': 'Lattice',
    'Hexagon': 'Hexagon Lattice',
    'Triangle': 'Triangle Lattice',
    'Kairo Pentagon': 'Kairo-Pentagon Lattice',
    'Octa-Square: Octagon': 'Octagon Square Lattice',
    'Octa-Square: Square': 'Octagon Square Lattice',
};

/** Shared bbox + scale/translate computation for ghost overlay and insert. */
function computeShapeTransform(polygons: number[][][][], zoom: number, viewBoxCenter: { x: number; y: number }) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    polygons.forEach(part => part[0].forEach(([x, y]) => {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }));
    const vbSize = 10000 / zoom;
    const scale = (vbSize * 0.4) / Math.max(maxX - minX, maxY - minY, 1);
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    return {
        scale,
        tx: viewBoxCenter.x - cx * scale,
        ty: viewBoxCenter.y - cy * scale,
        vbSize,
        vbX: viewBoxCenter.x - vbSize / 2,
        vbY: viewBoxCenter.y - vbSize / 2,
    };
}


function rotatePointsAround(points: Point[], angleDeg: number, cx: number, cy: number): Point[] {
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    return points.map(([x, y]) => [
        cx + (x - cx) * cos - (y - cy) * sin,
        cy + (x - cx) * sin + (y - cy) * cos,
    ]);
}

function rotatePointsAroundCentroid(points: Point[], angleDeg: number): Point[] {
    if (points.length === 0) return points;
    const cx = points.reduce((s, [x]) => s + x, 0) / points.length;
    const cy = points.reduce((s, [, y]) => s + y, 0) / points.length;
    return rotatePointsAround(points, angleDeg, cx, cy);
}

function scalePointsAroundCentroid(points: Point[], xfact: number, yfact: number): Point[] {
    if (points.length === 0) return points;
    const cx = points.reduce((s, [x]) => s + x, 0) / points.length;
    const cy = points.reduce((s, [, y]) => s + y, 0) / points.length;
    return points.map(([x, y]) => [cx + (x - cx) * xfact, cy + (y - cy) * yfact]);
}

function skewPointsAroundCentroid(points: Point[], xsDeg: number, ysDeg: number): Point[] {
    if (points.length === 0) return points;
    const cx = points.reduce((s, [x]) => s + x, 0) / points.length;
    const cy = points.reduce((s, [, y]) => s + y, 0) / points.length;
    const tanX = Math.tan((xsDeg * Math.PI) / 180);
    const tanY = Math.tan((ysDeg * Math.PI) / 180);
    return points.map(([x, y]) => [
        x + tanX * (y - cy),
        y + tanY * (x - cx),
    ]);
}


function lowestUnusedLabel(base: string, existingLabels: string[]): string {
    if (!existingLabels.includes(base)) return base;
    const prefix = base + ' ';
    const used = new Set(
        existingLabels
            .filter(l => l.startsWith(prefix))
            .map(l => parseInt(l.slice(prefix.length)))
            .filter(n => Number.isInteger(n) && n > 0)
    );
    let i = 1;
    while (used.has(i)) i++;
    return `${base} ${i}`;
}


/** Generate polygon points for a dumb shape from anchor to current cursor. */
function dumbShapePoints(kind: DumbShapeKind, ax: number, ay: number, cx: number, cy: number): Point[] {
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
        return Array.from({ length: 64 }, (_, i) => {
            const a = (i / 64) * Math.PI * 2;
            return [mx + Math.cos(a) * r, my + Math.sin(a) * r] as Point;
        });
    }
    if (kind === 'ellipse') {
        const rx = Math.abs(cx - ax) / 2;
        const ry = Math.abs(cy - ay) / 2;
        const mx = (ax + cx) / 2;
        const my = (ay + cy) / 2;
        return Array.from({ length: 64 }, (_, i) => {
            const a = (i / 64) * Math.PI * 2;
            return [mx + Math.cos(a) * rx, my + Math.sin(a) * ry] as Point;
        });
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
    return 'dumb-shape';
}

/** Human-readable base label for auto-naming new shapes. */
function toDefaultLabel(toolType: string): string {
    switch (toolType) {
        case 'freehand':            return 'Freehand';
        case 'click-poly':          return 'Click';
        case 'rectangle':           return 'Rectangle';
        case 'square':              return 'Square';
        case 'circle':              return 'Circle';
        case 'ellipse':             return 'Ellipse';
        case 'freehand-selection':
        case 'rectangle-selection':
        case 'click-only-selection': return 'Selection';
        default:                    return toolType;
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
function P_Shapes() {
    const selectedVerticesRef = useRef<SVGGElement | null>(null);
    const [selectedShapeIds, setSelectedShapeIds] = useState<SelectedShapeEntry[]>([]);
    const [hoveredShapeId, setHoveredShapeId] = useState<ShapeId | number>(-1)
    const drawingAreaRef = useRef<HTMLDivElement | null>(null);
    const drawInstance = useRef<Svg | null>(null);
    const [currentShape, setCurrentShape] = useState<SvgPolygon | null>(null);
    const [shapes, setShapes] = useState<ShapesDict>({});
    const [undoStack, setUndoStack] = useState<UndoRedoAction[]>([]);
    const [redoStack, setRedoStack] = useState<UndoRedoAction[]>([]);
    const [shapeType, setShapeType] = useState<string>("freehand");
    const [drawingTool, setDrawingTool] = useState<'freehand' | 'click-poly'>('freehand');
    const [drawingMenuOpen, setDrawingMenuOpen] = useState(false);
    const drawingMenuRef = useRef<HTMLDivElement>(null);
    const [dumbShapeType, setDumbShapeType] = useState<DumbShapeKind>('circle');
    const [dumbShapeMenuOpen, setDumbShapeMenuOpen] = useState(false);
    const dumbShapeMenuRef = useRef<HTMLDivElement>(null);
    const [selectionTool, setSelectionTool] = useState<'freehand-selection' | 'rectangle-selection' | 'click-only-selection'>('rectangle-selection');
    const [selectionMode, setSelectionMode] = useState<SelectionMode>('touched');
    const [selectionMenuOpen, setSelectionMenuOpen] = useState(false);
    const selectionMenuRef = useRef<HTMLDivElement>(null);
    const selectionModeRef = useRef<SelectionMode>('touched');
    const [eraserMode, setEraserMode] = useState<'shapes' | 'vertices'>('shapes');
    const [eraserMenuOpen, setEraserMenuOpen] = useState(false);
    const eraserMenuRef = useRef<HTMLDivElement>(null);
    const eraserActionsRef = useRef<Array<{ type: string; data: any }>>([]);
    const isErasingRef = useRef(false);
    const [vertexRemovalRadius, setVertexRemovalRadius] = useState(20);
    const [substractMode, setSubstractMode] = useState(false);
    const [latticeMenuOpen, setLatticeMenuOpen] = useState(false);
    const latticeMenuRef = useRef<HTMLDivElement>(null);
    const [selectVertices, setSelectVertices] = useState<boolean>(true);
    const [showGrid, setShowGrid] = useState<boolean>(true);
    const [zoom, setZoom] = useState<number>(1);
    const [zoomStr, setZoomStr] = useState('1');
    const zoomInputActiveRef = useRef(false);
    const [viewBoxCenter, setViewBoxCenter] = useState<{x: number, y: number}>({x: 0, y: 0});
    const [isPanning, setIsPanning] = useState<boolean>(false);
    const panStartRef = useRef<{ x: number; y: number } | null>(null);
    const [svgIsReady, setSvgIsReady] = useState<boolean>(false);
    const [showSmartShapeForm, setShowSmartShapeForm] = useState<boolean>(false);
    const [showChainModules, setShowChainModules] = useState<boolean>(false);
    const [preloadedShapesData, setPreloadedShapesData] = useState<SmartShapesData | undefined>();
    const [preloadedRandomizersData, setPreloadedRandomizersData] = useState<RandomizersData | undefined>();
    const [preloadedWiggleDefaults, setPreloadedWiggleDefaults] = useState<ShapeParams | undefined>();
    const [preloadedLatticesData, setPreloadedLatticesData] = useState<Record<string, any> | undefined>();
    const [ghostPolygons, setGhostPolygons] = useState<number[][][][] | null>(null);
    const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
    const [editingLabelVal, setEditingLabelVal] = useState('');
    const [shapesListCollapsed, setShapesListCollapsed] = useState(false);
    const [hiddenShapeIds, setHiddenShapeIds] = useState<Set<ShapeId>>(new Set());
    const bboxDragRef = useRef<{ corner: 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w'; startX: number; startY: number; startBbox: {minX: number, maxX: number, minY: number, maxY: number} } | null>(null);
    const bboxOriginalRingsRef = useRef<Record<ShapeId, ShapeRings>>({});
    const [bboxDragPreview, setBboxDragPreview] = useState<{minX: number, maxX: number, minY: number, maxY: number} | null>(null);
    const [showLatticeElement, setShowLatticeElement] = useState<boolean>(true);
    const [latticePanelCollapsed, setLatticePanelCollapsed] = useState<boolean>(false);
    const [latticeElementType, setLatticeElementType] = useState<'Square' | 'Hexagon' | 'Triangle' | 'Kairo Pentagon' | 'Octa-Square: Octagon' | 'Octa-Square: Square' | ''>('Square');
    const [latticeElementParams, setLatticeElementParams] = useState<Record<string, any>>({});
    const [preGeneratedLattices, setPreGeneratedLattices] = useState<Record<string, { polygons: number[][][][]; centered_index: number }>>({});
    /** Grouped dumb shapes whose parts should all move together on body-drag */
    const [unlockedGroupIds, setUnlockedGroupIds] = useState<Set<ShapeId>>(new Set());
    const unlockedGroupIdsRef = useRef<Set<ShapeId>>(new Set());
    const shapeInstanceRef = useRef<SvgPolygon | null>(currentShape);
    const draggingPoints = { current: false };
    const draggingBodyRef = useRef(false);
    const lastBodyCoordsRef = useRef<Point | null>(null);
    const mouseOverDrawingArea = useRef(false);
    const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
    /** Tracks selectVertices without stale closure issues in event handlers */
    const selectVerticesRef = useRef(selectVertices);
    /** Pre-vertex-drag snapshot of shape points for state finalization */
    const preVertexDragSnapshotRef = useRef<Record<ShapeId, ShapeRings>>({});
    /** Maps each SVG polygon node → its current owning ShapeId, updated on merge/ungroup. */
    const elementToShapeIdRef = useRef<WeakMap<object, ShapeId>>(new WeakMap());
    /** Refs to current shapes/selection so drawing handlers can read them without re-registering */
    const shapesRef = useRef<ShapesDict>({});
    const selectedShapeIdsRef = useRef<SelectedShapeEntry[]>([]);
    type ClipboardShape = { rings: ShapeRings; shapeClass: string; label?: string };
    const [clipboard, setClipboard] = useState<ClipboardShape[] | null>(null);

    type RotCenterMode = 'shape' | 'group' | 'origin' | 'custom';
    const [rotCenterMode, setRotCenterMode] = useState<RotCenterMode>('shape');
    const [customRotCenter, setCustomRotCenter] = useState<[number, number]>([0, 0]);
    const [pickingRotCenter, setPickingRotCenter] = useState(false);
    const [pickingForChain, setPickingForChain] = useState(false);
    const chainPickCallbackRef = useRef<((label: string | null) => void) | null>(null);

    const sendSvgToBackend = async (shapeObjArr: ShapeObjItem[]) => {
        const shapesToSend = shapeObjArr.map(({ shapeInstance, shapeClass, id }) => ({
            type: shapeClass,
            id,
            rings: (shapeInstance as SvgShape).rings
                ? (shapeInstance as SvgShape).rings.map(({ exterior, holes }) => [exterior, ...holes])
                : [],
        }));
        console.log("Sending shapes to backend:", shapesToSend);
        try {
            await fetch('/api/process-shapes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'CREATE_SHAPES', shapes: shapesToSend }),
            });
        } catch (error) {
            console.error('Fehler beim Senden:', error);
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
            const data = await response.json();
            console.log('Del response:', data);
        } catch (error) {
            console.error('Fehler beim Senden:', error);
        }
    };

    const selectShapesLocally = (e: MouseEvent, shapeInstance: SvgPolygon) => {
        const selPoly: Point[] = Array.from(shapeInstance.node.points).map(p => [p.x, p.y] as Point);
        const mode = selectionModeRef.current;
        const matched: SelectedShapeEntry[] = [];
        for (const [id, record] of Object.entries(shapesRef.current)) {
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

    // Prefetch smart shape data on mount so panels open instantly
    useEffect(() => {
        fetch('/api/load-interface/smart-shapes').then(r => r.json()).then(setPreloadedShapesData).catch(console.error);
        fetch('/api/load-interface/randomizers').then(r => r.json()).then(setPreloadedRandomizersData).catch(console.error);
        fetch('/api/load-interface/wiggle-params').then(r => r.json()).then(setPreloadedWiggleDefaults).catch(console.error);
        fetch('/api/load-interface/lattice-elements').then(r => r.json()).then(setPreloadedLatticesData).catch(console.error);

        // Fetch lattice geometries for all types with default configurations
        const latticeTypes = ['Quadrilateral Lattice', 'Hexagon Lattice', 'Triangle Lattice', 'Kairo-Pentagon Lattice', 'Octagon Square Lattice'];
        Promise.all(
            latticeTypes.map(name =>
                fetch('/api/load-interface/lattice-elements/generate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name, args: {} })
                })
                    .then(r => r.json())
                    .then(data => ({ name, data }))
                    .catch(e => { console.error(`Failed to fetch ${name}:`, e); return { name, data: null }; })
            )
        ).then(results => {
            const generated: Record<string, { polygons: number[][][][]; centered_index: number }> = {};
            results.forEach(({ name, data }) => {
                if (data && data.polygons && data.centered_index !== undefined) {
                    generated[name] = { polygons: data.polygons, centered_index: data.centered_index };
                }
            });
            setPreGeneratedLattices(generated);
        }).catch(console.error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Keep refs in sync so drawing-handler closures can read current values without re-registering
    useEffect(() => { shapesRef.current = shapes; }, [shapes]);
    useEffect(() => { selectedShapeIdsRef.current = selectedShapeIds; }, [selectedShapeIds]);
    useEffect(() => { unlockedGroupIdsRef.current = unlockedGroupIds; }, [unlockedGroupIds]);
    useEffect(() => { selectVerticesRef.current = selectVertices; }, [selectVertices]);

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
    // Click-to-pick a shape label for ChainModulesPanel ShapeSelector
    useEffect(() => {
        if (!pickingForChain || !drawingAreaRef.current) return;
        const drawingArea = drawingAreaRef.current;
        const handler = (e: MouseEvent) => {
            e.stopPropagation();
            e.preventDefault();
            const target = e.target as Element;
            let label: string | null = null;
            if (target instanceof SVGPathElement) {
                const shapeId = elementToShapeIdRef.current.get(target);
                if (shapeId) {
                    const shape = shapesRef.current[shapeId];
                    label = shape?.label ?? shapeId;
                }
            }
            chainPickCallbackRef.current?.(label);
            chainPickCallbackRef.current = null;
            setPickingForChain(false);
        };
        drawingArea.addEventListener('click', handler, { capture: true, once: true });
        return () => drawingArea.removeEventListener('click', handler, { capture: true });
    }, [pickingForChain]);

    const onStartChainPicking = (onPicked: (label: string | null) => void) => {
        chainPickCallbackRef.current = onPicked;
        setPickingForChain(true);
    };

    const onChainHoverShape = (label: string | null) => {
        if (label === null) { setHoveredShapeId(-1); return; }
        const entry = Object.values(shapesRef.current).find(s => (s.label ?? s.id) === label);
        if (entry) setHoveredShapeId(entry.id);
    };

    useEffect(() => { selectionModeRef.current = selectionMode; }, [selectionMode]);
    const clipboardRef = useRef<ClipboardShape[] | null>(null);
    useEffect(() => { clipboardRef.current = clipboard; }, [clipboard]);
    const viewBoxCenterRef = useRef(viewBoxCenter);
    useEffect(() => { viewBoxCenterRef.current = viewBoxCenter; }, [viewBoxCenter]);

    const pushAction = (action: UndoRedoAction) => {
        setUndoStack(prev => [...prev, action]);
        setRedoStack([]);
    };

    const cleanRedoStack = () => {
        for (const action of redoStack) {
            if (action.type === "CREATE_SHAPES") {
                const idsToDelete: ShapeId[] = [];
                for (const { shapeInstance, id } of action.data.shapeObjArr) {
                    shapeInstance.remove();
                    idsToDelete.push(id);
                }
                deleteSvgsFromBackend(idsToDelete);
            }
        }
        setRedoStack([]);
    };

    const addHoverListeners = (shape: SvgShape, id: ShapeId) => {
        elementToShapeIdRef.current.set(shape.node, id);
        shape.on('mouseenter', () => {
            const currentId = elementToShapeIdRef.current.get(shape.node) ?? id;
            setHoveredShapeId(currentId);
        });
        shape.on('mouseleave', () => setHoveredShapeId(-1));
        shape.on('click', (e: Event) => {
            const currentId = elementToShapeIdRef.current.get(shape.node) ?? id;
            selectShapes(e as MouseEvent, [[currentId, [], []]]);
        });
    };

    const createShapes = (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType: OriginType = 'action') => {
        if (shapeObjArr.length === 0) return;
        if (shapeObjArr.length > 1 || !shapeObjArr[0].shapeClass.includes('selection')) {
            if (originType === 'action') {
                cleanRedoStack();
            }
            // Phase 1: All DOM mutations and side effects BEFORE setShapes.
            // React StrictMode double-invokes state setter callbacks in development,
            // so createSvgShape/addHoverListeners must NOT run inside setShapes.
            type PreparedShape = { finalInstance: SvgShape; shapeClass: string; id: ShapeId; label: string; origin?: ShapeOriginData };
            const preparedShapes: PreparedShape[] = [];
            const usedLabels = Object.values(shapesRef.current).map(s => s.label ?? '');
            for (const { shapeInstance, shapeClass, id, label, labelBase, origin } of shapeObjArr) {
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
                    finalInstance = createSvgShape(drawInstance.current!, ringsFromExterior(pts));
                    cssClasses.forEach(cls => (finalInstance.node as SVGElement).classList.add(cls));
                } else {
                    finalInstance = shapeInstance as SvgShape;
                }
                const currentId = id === '' ? Date.now().toString() : id;
                const autoLabel = label ?? lowestUnusedLabel(labelBase ?? shapeClass, usedLabels);
                usedLabels.push(autoLabel);
                if (originType === 'action') {
                    addHoverListeners(finalInstance, currentId);
                } else {
                    finalInstance.show();
                }
                preparedShapes.push({ finalInstance, shapeClass, id: currentId, label: autoLabel, origin });
            }
            sendSvgToBackend(preparedShapes.map(({ finalInstance, shapeClass, id, label }) => ({ shapeInstance: finalInstance, shapeClass, id, label })));
            // Phase 2: Pure state update — no DOM mutations or side effects.
            setShapes(prev => {
                const updatedShapes = { ...prev };
                for (const { finalInstance, shapeClass, id, label, origin } of preparedShapes) {
                    updatedShapes[id] = {
                        id,
                        shapeClass,
                        shapeInstance: finalInstance,
                        label,
                        ...(origin ? { origin } : {}),
                    };
                }
                return updatedShapes;
            });

            if (originType === 'action') {
                pushAction({ type: "CREATE_SHAPES", data: { shapeObjArr } });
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
            createShapes(e.nativeEvent as MouseEvent, [{ shapeInstance: currentShape, shapeClass: "dumb-shape", id: '', labelBase: 'Click' }]);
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

    // Register keydown listener ONCE — delegates to ref so handler is never stale
    useEffect(() => {
        const handler = (e: KeyboardEvent) => keyHandlerRef.current(e);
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
                } catch (err) {
                    console.warn("Konnte Stroke nicht anwenden für Shape:", shape.shapeInstance.node.classList);
                }
            }
        });
    }, [hoveredShapeId, shapes]);

    // Visibility toggling
    useEffect(() => {
        Object.entries(shapes).forEach(([id, shape]) => {
            const hidden = hiddenShapeIds.has(id);
            const display = hidden ? 'none' : '';
            (shape.shapeInstance.node as SVGElement).style.display = display;
        });
    }, [hiddenShapeIds, shapes]);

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
                } catch (err) {
                    console.warn("Konnte Stroke nicht anwenden für Shape:", shape.shapeInstance.node.classList);
                }
            }
        });
    }, [selectedShapeIds, shapes]);

    // Setup drawing listeners
    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea || !drawInstance.current) return;
        if (shapeType === 'pan') return;
        // Skip drawing listeners if eraser tool is active (handles its own drawing)
        if (shapeType === 'eraser') return;

        const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            return [svgP.x, svgP.y];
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
        } else if (shapeType === 'click-poly') {
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];

            const handleClick = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                console.log("Click for click-poly");
                points.push(getCoords(e));
                if (!poly) {
                    poly = drawInstance.current!.polygon(points) as unknown as SvgPolygon;
                    poly.node.classList.add(toShapeClass(shapeType));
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
                    if (points.length >= 3) {
                        if (!shapeType.includes('selection')) {
                            cleanRedoStack();
                        }
                        createShapes(e, [{ shapeInstance: poly!, shapeClass: toShapeClass(shapeType), id: '', labelBase: toDefaultLabel(shapeType) }]);
                    }
                    stopDrawing(poly);
                    poly = null;
                    points = [];
                } else {
                    stopDrawing(poly);
                    poly = null;
                    points = [];
                }
            };

            drawingArea.addEventListener('click', handleClick);
            drawingArea.addEventListener('contextmenu', handleRightClick);
            drawingArea.addEventListener('mousemove', handleMouseMove);

            return () => {
                drawingArea.removeEventListener('click', handleClick);
                drawingArea.removeEventListener('contextmenu', handleRightClick);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
            };
        } else if (shapeType.includes('rectangle') || shapeType === 'circle' || shapeType === 'ellipse' || shapeType === 'square') {
            const isDumb = (shapeType === 'circle' || shapeType === 'ellipse' || shapeType === 'square');
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];
            let anchor_x: number | null = null;
            let anchor_y: number | null = null;
            const timestamp = { t0: 0 };

            const handleMouseDown = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                if (e.target instanceof Element && e.target.tagName === 'circle' && e.target.parentElement?.classList.contains('shape-points')) return;
                if (e.target instanceof Element && e.target.classList.contains('bbox-handle')) return; // Skip if clicking bbox handle
                if (e.target instanceof SVGPathElement && selectedShapeIdsRef.current.some(([id]) => (shapesRef.current[id]?.shapeInstance?.node as unknown as Element) === e.target)) return;
                const current_coords = getCoords(e);
                anchor_x = current_coords[0];
                anchor_y = current_coords[1];
                poly = drawInstance.current!.polygon(points) as unknown as SvgPolygon;
                poly.node.classList.add(toShapeClass(shapeType));
                timestamp.t0 = Date.now();
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (!poly || anchor_x === null || anchor_y === null || draggingPoints.current) return;
                const [current_x, current_y] = getCoords(e);
                if (isDumb) {
                    poly.plot(dumbShapePoints(shapeType as DumbShapeKind, anchor_x, anchor_y, current_x, current_y));
                } else {
                    poly.plot([
                        [anchor_x, anchor_y],
                        [current_x, anchor_y],
                        [current_x, current_y],
                        [anchor_x, current_y],
                    ]);
                }
            };

            const handleMouseUp = (e: MouseEvent) => {
                if (!poly || draggingPoints.current) return;
                if (Date.now() - timestamp.t0 < 350 - 250 * (shapeType.includes('selection') ? 1 : 0)) {
                    poly.draw('done');
                    poly.draw('stop');
                    (poly.node as unknown as Element).remove();
                } else {
                    const [current_x, current_y] = getCoords(e);
                    if (isDumb) {
                        poly.plot(dumbShapePoints(shapeType as DumbShapeKind, anchor_x!, anchor_y!, current_x, current_y));
                    } else {
                        poly.plot([
                            [anchor_x!, anchor_y!],
                            [current_x, anchor_y!],
                            [current_x, current_y],
                            [anchor_x!, current_y],
                            [anchor_x!, anchor_y!],
                        ]);
                    }
                    createShapes(e, [{ shapeInstance: poly, shapeClass: toShapeClass(shapeType), id: '', labelBase: toDefaultLabel(shapeType) }]);
                }
                poly = null;
                points = [];
            };

            drawingArea.addEventListener('mousedown', handleMouseDown);
            drawingArea.addEventListener('mousemove', handleMouseMove);
            drawingArea.addEventListener('mouseup', handleMouseUp);

            return () => {
                drawingArea.removeEventListener('mousedown', handleMouseDown);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
                drawingArea.removeEventListener('mouseup', handleMouseUp);
            };
        } else {
            const timestamp = { t0: 0 };
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];

            const handleMouseDown = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                if (e.target instanceof Element && e.target.tagName === 'circle' && e.target.parentElement?.classList.contains('shape-points')) return;
                if (e.target instanceof Element && e.target.classList.contains('bbox-handle')) return; // Skip if clicking bbox handle
                // Let body-drag take over when clicking on a selected shape
                if (e.target instanceof SVGPathElement && selectedShapeIdsRef.current.some(([id]) => (shapesRef.current[id]?.shapeInstance?.node as unknown as Element) === e.target)) return;
                e.preventDefault();
                e.stopPropagation();
                points = [getCoords(e)];
                poly = drawInstance.current!.polygon(points) as unknown as SvgPolygon;
                // Use different class for substract mode
                const className = substractMode ? 'substract-shape' : toShapeClass(shapeType);
                poly.node.classList.add(className);
                timestamp.t0 = Date.now();
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (!poly || points.length === 0 || draggingPoints.current) return;
                points.push(getCoords(e));
                poly.plot(points);
            };

            const handleMouseUp = (e: MouseEvent) => {
                if (!poly || points.length === 0 || draggingPoints.current) return;
                console.log("Time elapsed:", Date.now() - timestamp.t0, "Points drawn:", points.length);
                poly.draw('done');
                poly.draw('stop');
                if (Date.now() - timestamp.t0 < 300 && points.length < 10) {
                    (poly.node as unknown as Element).remove();
                } else {
                    // Handle substract mode (Substract Polygon)
                    if (substractMode) {
                        // Apply fade-out animation
                        poly.node.classList.add('fade-out');

                        // Perform subtraction after animation starts
                        const affectedShapeIds: ShapeId[] = [];
                        const pathBounds = getPathBoundingBox(points);

                        for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                            if (shapeRecord.shapeClass !== 'dumb-shape') continue;
                            const shapeBounds = getShapeBoundingBox(shapeRecord.shapeInstance);
                            if (boundingBoxesIntersect(shapeBounds, pathBounds)) {
                                affectedShapeIds.push(shapeId as ShapeId);
                            }
                        }

                        if (affectedShapeIds.length > 0) {
                            performHoleSubtraction(affectedShapeIds, points);
                        }

                        // Remove element after fade-out animation
                        const polyElement = poly.node as unknown as Element;
                        setTimeout(() => {
                            polyElement.remove();
                        }, 1000);
                    } else {
                        // Normal shape creation for freehand and other modes
                        console.log("create freehand shape");
                        createShapes(e, [{ shapeInstance: poly, shapeClass: toShapeClass(shapeType), id: '', labelBase: toDefaultLabel(shapeType) }]);
                    }
                }
                poly = null;
                points = [];
            };

            drawingArea.addEventListener('mousedown', handleMouseDown);
            drawingArea.addEventListener('mousemove', handleMouseMove);
            drawingArea.addEventListener('mouseup', handleMouseUp);

            return () => {
                drawingArea.removeEventListener('mousedown', handleMouseDown);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
                drawingArea.removeEventListener('mouseup', handleMouseUp);
            };
        }
    }, [shapeType, drawInstance, substractMode]);

    useEffect(() => {
        if (selectedShapeIds.length === 0) return;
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
                }
            }
        };

        const handleMouseMove = (e: MouseEvent) => {
            // Handle bounding box corner/edge dragging for scaling/flipping
            if (bboxDragRef.current) {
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
                let flipX = false;
                let flipY = false;

                // Corner dragging (all 4 corners)
                if (corner === 'nw' || corner === 'sw') {
                    if (newX < startBbox.maxX) newMinX = newX;
                    else { newMinX = startBbox.maxX; newMaxX = newX; flipX = true; }
                }
                if (corner === 'ne' || corner === 'se') {
                    if (newX > startBbox.minX) newMaxX = newX;
                    else { newMaxX = startBbox.minX; newMinX = newX; flipX = true; }
                }
                if (corner === 'nw' || corner === 'ne') {
                    if (newY < startBbox.maxY) newMinY = newY;
                    else { newMinY = startBbox.maxY; newMaxY = newY; flipY = true; }
                }
                if (corner === 'sw' || corner === 'se') {
                    if (newY > startBbox.minY) newMaxY = newY;
                    else { newMaxY = startBbox.minY; newMinY = newY; flipY = true; }
                }

                // Edge midpoint dragging (vertical stretching only)
                if (corner === 'n') {
                    if (newY < startBbox.maxY) newMinY = newY;
                    else { newMinY = startBbox.maxY; newMaxY = newY; flipY = true; }
                }
                if (corner === 's') {
                    if (newY > startBbox.minY) newMaxY = newY;
                    else { newMaxY = startBbox.minY; newMinY = newY; flipY = true; }
                }

                // Edge midpoint dragging (horizontal stretching only)
                if (corner === 'w') {
                    if (newX < startBbox.maxX) newMinX = newX;
                    else { newMinX = startBbox.maxX; newMaxX = newX; flipX = true; }
                }
                if (corner === 'e') {
                    if (newX > startBbox.minX) newMaxX = newX;
                    else { newMaxX = startBbox.minX; newMinX = newX; flipX = true; }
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
            // Finalize bounding box drag
            if (bboxDragRef.current && bboxDragPreview) {
                const { startBbox, corner } = bboxDragRef.current;
                const { minX: newMinX, maxX: newMaxX, minY: newMinY, maxY: newMaxY } = bboxDragPreview;

                // Store old shapes for undo
                const oldShapeArr: ShapeRecord[] = [];
                const shapeUpdateArr: ShapeObjItem[] = [];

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
                        shapeUpdateArr.push({ id: shapeId, shapeInstance: updated[shapeId].shapeInstance, shapeClass: updated[shapeId].shapeClass, label: updated[shapeId].label });
                    }
                    sendSvgToBackend(shapeUpdateArr.map(({ id }) => updated[id]));
                    return updated;
                });

                // Add to undo stack
                cleanRedoStack();
                pushAction({ type: "UPDATE_SHAPES", data: { shapeUpdateArr, oldShapeArr } });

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
                const oldShapeArr: ShapeRecord[] = [];
                const shapeUpdateArr: ShapeObjItem[] = [];
                setShapes(prev => {
                    const updated = { ...prev };
                    for (const [shapeId] of selectedShapeIds) {
                        if (shapeId in prev) {
                            oldShapeArr.push({ ...prev[shapeId] });
                            shapeUpdateArr.push({ id: shapeId, shapeInstance: prev[shapeId].shapeInstance, shapeClass: prev[shapeId].shapeClass, label: prev[shapeId].label });
                            updated[shapeId] = { ...prev[shapeId] };
                        }
                    }
                    sendSvgToBackend(shapeUpdateArr.map(({ id }) => updated[id]));
                    return updated;
                });
                pushAction({ type: "UPDATE_SHAPES", data: { shapeUpdateArr, oldShapeArr } });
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
                    pushAction({ type: 'MOVE_VERTICES', data: { moves } });
                }
            }
        };

        drawingArea.addEventListener('mousedown', handleMouseDown);
        drawingArea.addEventListener('mousemove', handleMouseMove);
        drawingArea.addEventListener('mouseup', handleMouseUp);

        // Add global listeners for bbox dragging (needs to work even outside drawing area)
        const globalMouseMove = (e: MouseEvent) => {
            if (bboxDragRef.current) {
                handleMouseMove(e);
            }
        };

        const globalMouseUp = (e: MouseEvent) => {
            if (bboxDragRef.current) {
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
        };
    }, [selectedShapeIds, drawInstance]);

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
            const factor = e.deltaY > 0 ? 0.9 : 1.1;
            const rect = drawingArea.getBoundingClientRect();
            const vb = drawInstance.current!.viewbox();
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
            const svgMouseX = vb.x + (mouseX / rect.width) * vb.width;
            const svgMouseY = vb.y + (mouseY / rect.height) * vb.height;
            setZoom(prev => {
                const newZoom = Math.max(0.1, Math.min(10, prev * factor));
                const newVbSize = 10000 / newZoom;
                setViewBoxCenter({
                    x: svgMouseX + newVbSize * (0.5 - mouseX / rect.width),
                    y: svgMouseY + newVbSize * (0.5 - mouseY / rect.height),
                });
                return newZoom;
            });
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
    }, [isPanning, shapeType]);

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
                console.error('Hole subtraction failed:', response.status);
                return;
            }

            const data = await response.json();
            if (data.error) {
                console.error('Hole subtraction error:', data.error);
                return;
            }

            // Apply the modified shapes and record for undo
            const modifications: Array<{ shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }> = [];
            const deletedIds: ShapeId[] = [];

            for (const result of data.results) {
                const shapeId = result.shapeId as ShapeId;
                const shapeRecord = shapesRef.current[shapeId];
                if (!shapeRecord) continue;

                if (result.deleted) {
                    deletedIds.push(shapeId);
                    shapeRecord.shapeInstance.remove();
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

            if (modifications.length > 0 || deletedIds.length > 0) {
                pushUndoAction({
                    type: 'ERASE_HOLES',
                    data: { modifications, deletedIds }
                });
            }
        } catch (error) {
            console.error('Hole subtraction fetch error:', error);
        }
    };

    // Eraser tool for shapes and vertices modes
    useEffect(() => {
        if (shapeType !== 'eraser' || !drawingAreaRef.current || !drawInstance.current) return;
        const drawingArea = drawingAreaRef.current;

        let isDrawing = false;
        let eraserPath: Point[] = [];
        let affectedShapeIds: Set<ShapeId> = new Set();
        let deletedShapeIds: ShapeId[] = [];
        let modifications: Array<{ shapeId: ShapeId; oldRings: ShapeRings }> = [];
        let eraserPathElement: any = null;
        let cursorCircle: any = null;

        const handleEraserMouseDown = (e: MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();

            isDrawing = true;
            eraserPath = [];
            affectedShapeIds.clear();
            deletedShapeIds = [];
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
                if (shapeRecord.shapeClass !== 'dumb-shape') continue;

                // Skip background lattice elements
                if (shapeRecord.shapeClass === 'lattice-element' || shapeRecord.label?.includes('Lattice')) continue;

                if (isPointInShape(lastPoint, shapeRecord.shapeInstance.rings)) {
                    affectedShapeIds.add(shapeId as ShapeId);
                    deletedShapeIds.push(shapeId as ShapeId);
                    shapeRecord.shapeInstance.remove();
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

                const oldRings = JSON.parse(JSON.stringify(shapeRecord.shapeInstance.rings));
                const newRings = removeVerticesNearPoint(shapeRecord.shapeInstance.rings, lastPoint, tolerance);

                if (!ringsAreEqual(oldRings, newRings)) {
                    // Check if shape should be deleted (less than 3 vertices total)
                    const totalVertices = newRings.reduce((sum, ring) => sum + ring.exterior.length, 0);
                    if (totalVertices < 3) {
                        deletedShapeIds.push(shapeId as ShapeId);
                        shapeRecord.shapeInstance.remove();
                        delete shapesRef.current[shapeId as ShapeId];
                    } else {
                        shapeRecord.shapeInstance.plot(newRings);
                        modifications.push({
                            shapeId: shapeId as ShapeId,
                            oldRings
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

            if (eraserMode === 'shapes' && deletedShapeIds.length > 0) {
                const deletedRecords = deletedShapeIds
                    .map(id => {
                        const rec = shapesRef.current[id];
                        return rec ? { ...rec } : null;
                    })
                    .filter(Boolean);

                if (deletedRecords.length > 0) {
                    pushUndoAction({
                        type: 'ERASE_SHAPES',
                        data: { shapeIds: deletedShapeIds, shapeRecords: deletedRecords }
                    });
                }
            } else if (eraserMode === 'vertices' && (modifications.length > 0 || deletedShapeIds.length > 0)) {
                pushUndoAction({
                    type: 'ERASE_VERTICES',
                    data: {
                        modifications,
                        deletedShapeIds,
                        deletedRecords: deletedShapeIds.map(id => shapesRef.current[id]).filter(Boolean)
                    }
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
    }, [shapeType, eraserMode, vertexRemovalRadius]);

    // Auto-collapse lattice panel when other panels open
    useEffect(() => {
        if (showSmartShapeForm || showChainModules || selectedShapeIds.length >= 2) {
            setLatticePanelCollapsed(true);
        }
    }, [showSmartShapeForm, showChainModules, selectedShapeIds.length]);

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
        const [px, py] = point;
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

    // Helper function to create a hole in a shape
    const createHoleInShape = (rings: ShapeRings, path: Point[]): ShapeRings => {
        // Simplified: add the path as a hole to the first ring
        if (rings.length === 0 || path.length < 3) return rings;
        const newRings = [...rings];
        newRings[0] = {
            ...newRings[0],
            holes: [...newRings[0].holes, path]
        };
        return newRings;
    };

    // Helper function to check if rings are equal
    const ringsAreEqual = (a: ShapeRings, b: ShapeRings): boolean => {
        return JSON.stringify(a) === JSON.stringify(b);
    };

    // Helper function to push undo action
    const pushUndoAction = (action: any) => {
        setUndoStack(prev => [...prev, action]);
        setRedoStack([]);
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

    const handleInsertLatticeAsDumbShapes = (polygons: number[][][][], latticeName: string, centerOnly?: boolean) => {
        if (!drawInstance.current) return;

        const baseLabel = latticeName.replace(/\s+/g, '_');
        const toInsert = centerOnly ? polygons.slice(0, 1) : polygons;

        // Group all lattice elements into a single shape with multiple polygon parts
        const combinedShapeRings: ShapeRings = toInsert.map(rings => ({
            exterior: rings[0] as Point[],
            holes: rings.slice(1) as Point[][]
        }));

        const id = `shape_${Date.now()}`;
        const shapeInstance = createSvgShape(drawInstance.current!, combinedShapeRings);

        const shapeObjArr: ShapeObjItem[] = [{
            shapeInstance,
            shapeClass: 'dumb-shape',
            id,
            label: baseLabel,
        }];

        if (shapeObjArr.length > 0) {
            // Use a synthetic event since we're not coming from a real user interaction
            const syntheticEvent = new MouseEvent('click');
            createShapes(syntheticEvent, shapeObjArr, 'action');
        }
    };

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
        } else if (type === 'Kairo Pentagon' || type === 'Octa-Square: Octagon' || type === 'Octa-Square: Square') {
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
                pushAction({ type: "DELETE_SHAPES", data: { shapeRecords: ids.map(id => shapes[id]) } });
            }
        }
    };

    const updateShapes = (shapeUpdateArr: ShapeObjItem[], originType: OriginType = 'action') => {
        const oldShapeArr: ShapeRecord[] = [];
        setShapes(oldShapes => {
            const newShapes = { ...oldShapes };
            shapeUpdateArr.forEach(shapeUpdate => {
                const { id, shapeInstance, shapeClass } = shapeUpdate;
                if (newShapes[id]) {
                    if (id in oldShapes) {
                        oldShapeArr.push(oldShapes[id]);
                    }
                    newShapes[id] = { id, shapeInstance: shapeInstance as SvgShape, shapeClass };
                }
            });
            sendSvgToBackend(shapeUpdateArr.map(({ id }) => newShapes[id]));
            return newShapes;
        });
        if (originType === 'action') {
            pushAction({ type: "UPDATE_SHAPES", data: { shapeUpdateArr, oldShapeArr } });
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
                    pushAction({ type: "UPDATE_SHAPES", data: { shapeUpdateArr, oldShapeArr } });
                }
                if (ids_to_delete.length > 0) {
                    pushAction({ type: "DELETE_SHAPES", data: { shapeRecords: ids_to_delete.map(id => oldShapes[id]) } });
                }
            }
            setSelectedShapeIds([]);
            return newShapes;
        });
    };

    const rotateAll = (angle: number, originType: OriginType = 'action') => {
        Object.entries(shapes).forEach(([_shapeId, shape]) => {
            const r = (shape.shapeInstance.transform().rotate || 0) + angle;
            shape.shapeInstance.animate(300).transform({ rotate: r });
        });
        if (originType === 'action') {
            pushAction({ type: "ROTATE_ALL", data: { angle } });
        }
    };

    const clearAll = (originType: OriginType = 'action') => {
        if (originType === 'action') {
            pushAction({ type: "CLEAR_ALL", data: { shapes: { ...shapes } } });
        }
        setHoveredShapeId(-1);
        Object.entries(shapes).forEach(([_shapeId, shape]) => {
            shape.shapeInstance.hide();
        });
        setShapes({});
        setCurrentShape(null);
    };

    const startSelectionRect = () => {};
    const startSelectionFreehand = () => {};

    const merge_shapes = (triggerIds: ShapeId[]) => {
        const allIds = Array.from(new Set([...triggerIds, ...selectedShapeIds.map(([id]) => id)]))
            .filter(id => id in shapes);
        if (allIds.length < 2 || !drawInstance.current) return;
        cleanRedoStack();

        const records = allIds.map(id => shapes[id]);
        // Combine all rings from all source shapes into one SvgPathShape
        const combinedRings: ShapeRings = records.flatMap(r => r.shapeInstance.rings);
        const primary = records[0];

        const mergedInstance = createSvgShape(drawInstance.current!, combinedRings);
        (mergedInstance.node as SVGElement).classList.add(primary.shapeClass);
        addHoverListeners(mergedInstance, primary.id);

        // Hide source instances (they're still in undo stack for restore)
        records.forEach(r => r.shapeInstance.hide());

        const mergedRecord: ShapeRecord = {
            ...primary,
            shapeInstance: mergedInstance,
            label: primary.label,
        };

        pushAction({ type: 'MERGE_SHAPES', data: { merged: mergedRecord, sources: records } });
        setShapes(prev => {
            const next = { ...prev, [primary.id]: mergedRecord };
            for (const id of allIds.slice(1)) delete next[id];
            return next;
        });
        setSelectedShapeIds([[primary.id, [], []]]);
    };

    const ungroupShape = (id: ShapeId) => {
        const record = shapes[id];
        if (!record || record.shapeInstance.rings.length < 2) return;
        if (record.shapeClass === 'smart-shape') return;
        if (!drawInstance.current) return;
        cleanRedoStack();

        const rings = record.shapeInstance.rings;
        const newRecords: ShapeRecord[] = rings.slice(1).map((ring, i) => {
            const newId = `${Date.now()}_${i + 1}`;
            const inst = createSvgShape(drawInstance.current!, [ring]);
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

        pushAction({ type: 'UNGROUP_SHAPE', data: { source: record, created: newRecords, originalRings: rings } });
        setShapes(prev => {
            const next = { ...prev, [id]: updatedPrimary };
            for (const rec of newRecords) next[rec.id] = rec;
            return next;
        });
        setSelectedShapeIds([[id, [], []], ...newRecords.map(r => [r.id, [], []] as SelectedShapeEntry)]);
    };

    const substract_shapes = (pos_id: ShapeId, substract_ids: ShapeId[], keep_pos = true, keep_substract_ids = true) => {
        console.log("Substracting shapes:", substract_ids, "from", pos_id);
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
            const data = await response.json();
            if (!data.polygons || data.polygons.length === 0) return;

            const primaryRecord = shapes[allIds[0]];
            const baseLabel = (primaryRecord.label ?? primaryRecord.shapeClass).replace(/ \d+$/, '');
            const shapeClass = allIds.every(id => shapes[id].shapeClass === 'dumb-shape') ? 'dumb-shape' : 'smart-shape';

            const rings = backendPolygonsToRings(data.polygons);
            const resultInstance = createSvgShape(drawInstance.current!, rings);
            (resultInstance.node as SVGElement).classList.add(shapeClass);
            const newId = Date.now().toString();
            const existingLabels = Object.values(shapes).filter(s => !allIds.includes(s.id)).map(s => s.label ?? '');
            const newLabel = lowestUnusedLabel(baseLabel, existingLabels);
            const resultRecord: ShapeRecord = { id: newId, shapeClass, shapeInstance: resultInstance, label: newLabel };
            addHoverListeners(resultInstance, newId);

            cleanRedoStack();
            const sources = allIds.map(id => shapes[id]);
            pushAction({ type: 'UNION_SHAPES', data: { result: resultRecord, sources } });
            for (const id of allIds) shapes[id].shapeInstance.hide();
            setShapes(prev => {
                const next = { ...prev, [newId]: resultRecord };
                for (const id of allIds) delete next[id];
                return next;
            });
            setSelectedShapeIds([[newId, [], []]]);
        } catch (err) {
            console.error('Union failed:', err);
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

    const filteredShapes = useMemo(() => {
        console.log("shapes", shapes);
        return Object.fromEntries(
            selectedShapeIds
                .filter(([id]) => id in shapes)
                .map(([id]) => [id, shapes[id]])
        );
    }, [selectedShapeIds, shapes]);


    function undoLast(_e: KeyboardEvent | React.MouseEvent) {
        console.log("Undo stack before undo:", undoStack);
        if (undoStack.length === 0) return;
        const lastAction = undoStack[undoStack.length - 1];
        console.log("undoing action:", lastAction);
        if (lastAction.type === "CREATE_SHAPES") {
            deleteShapes(lastAction.data.shapeObjArr.map(s => s.id), 'undo');
        } else if (lastAction.type === "UPDATE_SHAPES") {
            updateShapes(lastAction.data.oldShapeArr, 'undo');
        } else if (lastAction.type === "DELETE_SHAPES") {
            const { shapeRecords } = lastAction.data;
            setShapes(prev => {
                const next = { ...prev };
                for (const rec of shapeRecords) {
                    next[rec.id] = rec;
                    rec.shapeInstance.show();
                }
                return next;
            });
        } else if (lastAction.type === "ROTATE_ALL") {
            rotateAll(-lastAction.data.angle, 'undo');
        } else if (lastAction.type === "CLEAR_ALL") {
            console.log("Restoring shapes:", lastAction.data.shapes);
            setShapes(lastAction.data.shapes);
            Object.entries(lastAction.data.shapes).forEach(([_shapeId, shape]) => {
                (shape as ShapeRecord).shapeInstance.show();
            });
        } else if (lastAction.type === 'MERGE_SHAPES') {
            const { merged, sources } = lastAction.data;
            merged.shapeInstance.hide();
            sources.forEach((source: ShapeRecord) => {
                elementToShapeIdRef.current.set(source.shapeInstance.node, source.id);
                source.shapeInstance.show();
            });
            setShapes(prev => {
                const next = { ...prev };
                delete next[merged.id];
                for (const source of sources) next[source.id] = source;
                return next;
            });
        } else if (lastAction.type === 'UNGROUP_SHAPE') {
            const { source, created, originalRings } = lastAction.data;
            // Restore combined rings on the primary instance, hide split-off instances
            source.shapeInstance.plot(originalRings);
            created.forEach((rec: ShapeRecord) => rec.shapeInstance.hide());
            elementToShapeIdRef.current.set(source.shapeInstance.node, source.id);
            setShapes(prev => {
                const next = { ...prev, [source.id]: source };
                for (const rec of created) delete next[rec.id];
                return next;
            });
        } else if (lastAction.type === 'UNION_SHAPES') {
            const { result, sources } = lastAction.data;
            result.shapeInstance.hide();
            sources.forEach((source: ShapeRecord) => {
                elementToShapeIdRef.current.set(source.shapeInstance.node, source.id);
                source.shapeInstance.show();
            });
            setShapes(prev => {
                const next = { ...prev };
                delete next[result.id];
                for (const source of sources) next[source.id] = source;
                return next;
            });
        } else if (lastAction.type === 'MOVE_VERTICES') {
            setShapes(prev => {
                const next = { ...prev };
                for (const { shapeId, oldRings } of lastAction.data.moves) {
                    if (shapeId in next) {
                        next[shapeId].shapeInstance.plot(oldRings);
                        next[shapeId] = { ...next[shapeId] };
                    }
                }
                return next;
            });
        } else if (lastAction.type === 'BBOX_DRAG_SHAPES') {
            setShapes(prev => {
                const next = { ...prev };
                for (const { id, oldRings } of lastAction.data.bboxDragData) {
                    if (id in next) {
                        next[id].shapeInstance.plot(oldRings);
                        next[id] = { ...next[id] };
                    }
                }
                return next;
            });
        }
        setUndoStack(prev => prev.slice(0, -1));
        setRedoStack(prev => [lastAction, ...prev]);
    }

    const redoLast = (e: KeyboardEvent | React.MouseEvent) => {
        console.log("Redo stack before redo:", redoStack);
        if (redoStack.length === 0) return;
        const nextAction = redoStack[0];
        const nativeE = 'nativeEvent' in e ? e.nativeEvent as MouseEvent : e as KeyboardEvent;
        if (nextAction.type === "CREATE_SHAPES") {
            createShapes(nativeE, nextAction.data.shapeObjArr, 'redo');
        } else if (nextAction.type === "UPDATE_SHAPES") {
            updateShapes(nextAction.data.shapeUpdateArr, 'redo');
        } else if (nextAction.type === "DELETE_SHAPES") {
            deleteShapes(nextAction.data.shapeRecords.map(r => r.id), 'redo');
        } else if (nextAction.type === "ROTATE_ALL") {
            rotateAll(nextAction.data.angle, 'redo');
        } else if (nextAction.type === "CLEAR_ALL") {
            clearAll('redo');
        } else if (nextAction.type === 'MERGE_SHAPES') {
            const { merged, sources } = nextAction.data;
            sources.forEach((source: ShapeRecord) => source.shapeInstance.hide());
            merged.shapeInstance.show();
            elementToShapeIdRef.current.set(merged.shapeInstance.node, merged.id);
            setShapes(prev => {
                const next = { ...prev, [merged.id]: merged };
                for (const id of sources.slice(1).map((s: ShapeRecord) => s.id)) delete next[id];
                return next;
            });
        } else if (nextAction.type === 'UNGROUP_SHAPE') {
            const { source, created, originalRings } = nextAction.data;
            // Re-split: restore primary to first ring only, show created instances
            source.shapeInstance.plot([originalRings[0]]);
            elementToShapeIdRef.current.set(source.shapeInstance.node, source.id);
            for (const rec of created) {
                elementToShapeIdRef.current.set(rec.shapeInstance.node, rec.id);
                rec.shapeInstance.show();
            }
            setShapes(prev => {
                const next = { ...prev, [source.id]: { ...source } };
                for (const rec of created) next[rec.id] = rec;
                return next;
            });
        } else if (nextAction.type === 'UNION_SHAPES') {
            const { result, sources } = nextAction.data;
            sources.forEach((source: ShapeRecord) => source.shapeInstance.hide());
            result.shapeInstance.show();
            elementToShapeIdRef.current.set(result.shapeInstance.node, result.id);
            setShapes(prev => {
                const next = { ...prev, [result.id]: result };
                for (const source of sources) delete next[source.id];
                return next;
            });
        } else if (nextAction.type === 'MOVE_VERTICES') {
            setShapes(prev => {
                const next = { ...prev };
                for (const { shapeId, newRings } of nextAction.data.moves) {
                    if (shapeId in next) {
                        next[shapeId].shapeInstance.plot(newRings);
                        next[shapeId] = { ...next[shapeId] };
                    }
                }
                return next;
            });
        } else if (nextAction.type === 'BBOX_DRAG_SHAPES') {
            setShapes(prev => {
                const next = { ...prev };
                for (const { id, newRings } of nextAction.data.bboxDragData) {
                    if (id in next) {
                        next[id].shapeInstance.plot(newRings);
                        next[id] = { ...next[id] };
                    }
                }
                return next;
            });
        }
        setRedoStack(prev => prev.slice(1));
        setUndoStack(prev => [...prev, nextAction]);
    };

    const ghostTransform = useMemo(
        () => ghostPolygons?.length ? computeShapeTransform(ghostPolygons, zoom, viewBoxCenter) : null,
        [ghostPolygons, zoom, viewBoxCenter],
    );

    const renameShape = (id: string, newLabel: string) => {
        setShapes(prev => ({ ...prev, [id]: { ...prev[id], label: newLabel } }));
    };

    /** Scale + translate raw shapely coordinates into SVG space and insert as shapes. */
    const insertSmartShape = (polygons: number[][][][], label: string, dumb = false, shapeName?: string, args?: Record<string, unknown>) => {
        if (!drawInstance.current || polygons.length === 0) return;
        const cls = dumb ? 'dumb-shape' : 'smart-shape';
        const origin: ShapeOriginData | undefined = (!dumb && shapeName) ? { type: 'smart', shapeName, args: args ?? {} } : undefined;

        // Compute bounding box from exteriors for placement
        const { scale, tx, ty } = computeShapeTransform(polygons, zoom, viewBoxCenter);

        // Convert and scale all rings
        const rings = backendPolygonsToRings(polygons).map(({ exterior, holes }) => ({
            exterior: exterior.map(([x, y]) => [x * scale + tx, y * scale + ty] as Point),
            holes: holes.map(hole => hole.map(([x, y]) => [x * scale + tx, y * scale + ty] as Point)),
        }));

        const inst = createSvgShape(drawInstance.current!, rings);
        (inst.node as SVGElement).classList.add(cls);
        createShapes(new MouseEvent('click'), [{ shapeInstance: inst, shapeClass: cls, id: '', label, origin }]);
        setGhostPolygons(null);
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
        pushAction({ type: "UPDATE_SHAPES", data: { shapeUpdateArr, oldShapeArr } });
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
        pushAction({ type: "UPDATE_SHAPES", data: { shapeUpdateArr, oldShapeArr } });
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
    }, [selectedShapeIds, shapes]);

    const handlePaste = useCallback(() => {
        if (!clipboard || clipboard.length === 0 || !drawInstance.current) return;
        // Compute centroid of all clipboard exterior points combined
        const allPts = clipboard.flatMap(c => c.rings.flatMap(r => r.exterior));
        const cx = allPts.reduce((s, [x]) => s + x, 0) / allPts.length;
        const cy = allPts.reduce((s, [, y]) => s + y, 0) / allPts.length;
        const dx = viewBoxCenter.x - cx;
        const dy = viewBoxCenter.y - cy;

        const ts = Date.now();
        const existingLabels = Object.values(shapes).map(s => s.label ?? '');
        const shapeObjArr: ShapeObjItem[] = clipboard.map((c, idx) => {
            const movedRings: ShapeRings = c.rings.map(({ exterior, holes }) => ({
                exterior: exterior.map(([x, y]) => [x + dx, y + dy] as Point),
                holes: holes.map(hole => hole.map(([x, y]) => [x + dx, y + dy] as Point)),
            }));
            const inst = createSvgShape(drawInstance.current!, movedRings);
            (inst.node as SVGElement).classList.add(c.shapeClass);
            const baseLabel = c.label ?? c.shapeClass;
            const newLabel = lowestUnusedLabel(baseLabel, existingLabels);
            existingLabels.push(newLabel);
            return { shapeInstance: inst, shapeClass: c.shapeClass, id: (ts + idx).toString(), label: newLabel };
        });
        createShapes(new MouseEvent('click'), shapeObjArr);
    }, [clipboard, viewBoxCenter, shapes, drawInstance]);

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
        } else {
            applyTransformToSelected(pts => rotatePointsAroundCentroid(pts, angleDeg));
        }
    }, [applyTransformToSelected, rotCenterMode, customRotCenter, selectedShapeIds, shapes]);

    const handleScaleSelected = useCallback((xfact: number, yfact: number) => {
        applyTransformToSelected(pts => scalePointsAroundCentroid(pts, xfact, yfact));
    }, [applyTransformToSelected]);

    const handleSkewSelected = useCallback((xs: number, ys: number) => {
        applyTransformToSelected(pts => skewPointsAroundCentroid(pts, xs, ys));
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
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            applyRingsMapToShapes(ringsMap);
        } catch (err) {
            console.error('Buffer failed:', err);
        }
    }, [selectedShapeIds, shapes, applyRingsMapToShapes]);

    const handleSimplifySelected = useCallback(async (tolerance: number) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        const shapesData = ids.map(id => ({ id, rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) }));
        try {
            const response = await fetch('/api/shapes/transform', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'simplify', shapes: shapesData, kwargs: { tolerance } }),
            });
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            applyRingsMapToShapes(ringsMap);
        } catch (err) {
            console.error('Simplify failed:', err);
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
            const data = await response.json();
            cleanRedoStack();
            const allExistingLabels = () => Object.values(shapes).map(s => s.label ?? '');
            for (const { id: origId, polygons } of data.shapes) {
                if (!polygons || polygons.length === 0) continue;
                const origShape = shapes[origId];
                const shapeClass = origShape?.shapeClass === 'dumb-shape' ? 'dumb-shape' : 'smart-shape';
                const origLabel = origShape?.label ?? origId;
                const skelLabel = lowestUnusedLabel(`${origLabel} Skel`, allExistingLabels());
                const rings = backendPolygonsToRings(polygons);
                const newId = Date.now().toString();
                const resultInstance = createSvgShape(drawInstance.current!, rings);
                (resultInstance.node as SVGElement).classList.add(shapeClass);
                addHoverListeners(resultInstance, newId);
                const resultRecord: ShapeRecord = { id: newId, shapeClass, shapeInstance: resultInstance, label: skelLabel };
                pushAction({ type: 'UNION_SHAPES', data: { result: resultRecord, sources: [] } });
                setShapes(prev => ({ ...prev, [newId]: resultRecord }));
            }
        } catch (err) {
            console.error('Skeleton failed:', err);
        }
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
                body: JSON.stringify({ shape_name: shapeName, args }),
            });
            if (!res.ok) return;
            const data = await res.json();
            if (data.error || !data.polygons?.length) return;
            const polygons: number[][][][] = data.polygons;
            const { scale, tx, ty } = computeShapeTransform(polygons, zoom, viewBoxCenter);
            const cls = shape.shapeClass;
            const rings = backendPolygonsToRings(polygons).map(({ exterior, holes }) => ({
                exterior: exterior.map(([x, y]: [number, number]) => [x * scale + tx, y * scale + ty] as Point),
                holes: holes.map(hole => hole.map(([x, y]: [number, number]) => [x * scale + tx, y * scale + ty] as Point)),
            }));
            getAllInstances(shape).forEach(inst => inst.hide());
            const newId = Date.now().toString();
            const newInst = createSvgShape(drawInstance.current!, rings);
            (newInst.node as SVGElement).classList.add(cls);
            addHoverListeners(newInst, newId);
            const newRecord: ShapeRecord = {
                id: newId, shapeClass: cls,
                shapeInstance: newInst,
                label: shape.label,
                origin: { type: 'smart', shapeName, args },
            };
            pushAction({ type: 'UNION_SHAPES', data: { result: newRecord, sources: [shape] } });
            setShapes(prev => { const next = { ...prev, [newId]: newRecord }; delete next[id]; return next; });
            setSelectedShapeIds([[newId, [], []]]);
        } catch (e) {
            console.error('Re-roll failed:', e);
        }
    };

    /** Replace the currently selected smart shape with newly generated polygons (from the Edit shape form). */
    const updateSmartShape = (polygons: number[][][][], dumb = false, shapeName?: string, args?: Record<string, unknown>) => {
        if (selectedShapeIds.length !== 1 || !drawInstance.current || polygons.length === 0) return;
        const id = selectedShapeIds[0][0];
        const shape = shapes[id];
        if (!shape) return;
        cleanRedoStack();
        const { scale, tx, ty } = computeShapeTransform(polygons, zoom, viewBoxCenter);
        const cls = dumb ? 'dumb-shape' : 'smart-shape';
        const origin: ShapeOriginData | undefined = (!dumb && shapeName) ? { type: 'smart', shapeName, args: args ?? {} } : undefined;
        const rings = backendPolygonsToRings(polygons).map(({ exterior, holes }) => ({
            exterior: exterior.map(([x, y]) => [x * scale + tx, y * scale + ty] as Point),
            holes: holes.map(hole => hole.map(([x, y]) => [x * scale + tx, y * scale + ty] as Point)),
        }));
        getAllInstances(shape).forEach(inst => inst.hide());
        const newId = Date.now().toString();
        const newInst = createSvgShape(drawInstance.current!, rings);
        (newInst.node as SVGElement).classList.add(cls);
        addHoverListeners(newInst, newId);
        const newRecord: ShapeRecord = {
            id: newId, shapeClass: cls,
            shapeInstance: newInst,
            label: shape.label,
            origin,
        };
        pushAction({ type: 'UNION_SHAPES', data: { result: newRecord, sources: [shape] } });
        setShapes(prev => { const next = { ...prev, [newId]: newRecord }; delete next[id]; return next; });
        setSelectedShapeIds([[newId, [], []]]);
        setGhostPolygons(null);
    };

    /** Replace the currently selected chain shape with newly computed polygons (from the Edit shape form). */
    const updateChainShape = (polygons: number[][][][], _label: string, dumb = false, chain?: unknown) => {
        if (selectedShapeIds.length !== 1 || !drawInstance.current || polygons.length === 0) return;
        const id = selectedShapeIds[0][0];
        const shape = shapes[id];
        if (!shape) return;
        cleanRedoStack();
        const cls = dumb ? 'dumb-shape' : 'chain-shape';
        const origin: ShapeOriginData | undefined = (!dumb && chain) ? { type: 'chain', chain: chain as ChainNodeData } : undefined;
        const rings = backendPolygonsToRings(polygons);
        getAllInstances(shape).forEach(inst => inst.hide());
        const newId = Date.now().toString();
        const newInst = createSvgShape(drawInstance.current!, rings);
        (newInst.node as SVGElement).classList.add(cls);
        addHoverListeners(newInst, newId);
        const newRecord: ShapeRecord = {
            id: newId, shapeClass: cls,
            shapeInstance: newInst,
            label: shape.label,
            origin,
        };
        pushAction({ type: 'UNION_SHAPES', data: { result: newRecord, sources: [shape] } });
        setShapes(prev => { const next = { ...prev, [newId]: newRecord }; delete next[id]; return next; });
        setSelectedShapeIds([[newId, [], []]]);
    };

    const insertChainResult = (polygons: number[][][][], label: string, dumb = false, chain?: unknown) => {
        if (!drawInstance.current || polygons.length === 0) return;
        cleanRedoStack();
        const allExistingLabels = () => Object.values(shapes).map(s => s.label ?? '');
        const finalLabel = lowestUnusedLabel(label, allExistingLabels());
        const cls = dumb ? 'dumb-shape' : 'chain-shape';
        const origin: ShapeOriginData | undefined = (!dumb && chain) ? { type: 'chain', chain: chain as ChainNodeData } : undefined;
        const rings = backendPolygonsToRings(polygons);
        const newId = Date.now().toString();
        const resultInstance = createSvgShape(drawInstance.current!, rings);
        (resultInstance.node as SVGElement).classList.add(cls);
        addHoverListeners(resultInstance, newId);
        const resultRecord: ShapeRecord = {
            id: newId, shapeClass: cls,
            shapeInstance: resultInstance,
            label: finalLabel,
            origin,
        };
        pushAction({ type: 'UNION_SHAPES', data: { result: resultRecord, sources: [] } });
        setShapes(prev => ({ ...prev, [newId]: resultRecord }));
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
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            applyRingsMapToShapes(ringsMap);
        } catch (err) { console.error('Remove collinear failed:', err); }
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
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            applyRingsMapToShapes(ringsMap);
        } catch (err) { console.error('Densify failed:', err); }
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
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            applyRingsMapToShapes(ringsMap);
        } catch (err) { console.error('Densify smart failed:', err); }
    }, [selectedShapeIds, shapes, applyRingsMapToShapes]);

    // Update key handler ref each render — no stale closures, no dependency issues
    keyHandlerRef.current = (e: KeyboardEvent) => {
        // Ignore events fired inside input/textarea elements
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

        if (e.key === 'Enter' && currentShape) {
            createShapes(e, [{ shapeInstance: currentShape, shapeClass: "dumb-shape", id: '', labelBase: 'Click' }]);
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
            const vbc = viewBoxCenterRef.current;
            const allPts = cb.flatMap(c => c.rings.flatMap(r => r.exterior));
            const cx = allPts.reduce((s, [x]) => s + x, 0) / allPts.length;
            const cy = allPts.reduce((s, [, y]) => s + y, 0) / allPts.length;
            const [dx, dy] = [vbc.x - cx, vbc.y - cy];
            const shapeObjArr = cb.map(c => {
                const movedRings: ShapeRings = c.rings.map(({ exterior, holes }) => ({
                    exterior: exterior.map(([x, y]) => [x + dx, y + dy] as Point),
                    holes: holes.map(hole => hole.map(([x, y]) => [x + dx, y + dy] as Point)),
                }));
                const inst = createSvgShape(drawInstance.current!, movedRings);
                (inst.node as SVGElement).classList.add(c.shapeClass);
                return { shapeInstance: inst, shapeClass: c.shapeClass, id: '', labelBase: (c.label ?? c.shapeClass).replace(/ \d+$/, '') };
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
            {/* LEFT PANEL — narrow icon toolbar */}
            <ShapeToolbar
                shapeType={shapeType} setShapeType={setShapeType}
                currentShape={currentShape}
                drawingTool={drawingTool} setDrawingTool={setDrawingTool}
                drawingMenuOpen={drawingMenuOpen} setDrawingMenuOpen={setDrawingMenuOpen}
                drawingMenuRef={drawingMenuRef}
                dumbShapeType={dumbShapeType} setDumbShapeType={setDumbShapeType}
                dumbShapeMenuOpen={dumbShapeMenuOpen} setDumbShapeMenuOpen={setDumbShapeMenuOpen}
                dumbShapeMenuRef={dumbShapeMenuRef}
                selectionTool={selectionTool} setSelectionTool={setSelectionTool}
                selectionMode={selectionMode} setSelectionMode={setSelectionMode}
                selectionMenuOpen={selectionMenuOpen} setSelectionMenuOpen={setSelectionMenuOpen}
                selectionMenuRef={selectionMenuRef}
                showSmartShapeForm={showSmartShapeForm} setShowSmartShapeForm={setShowSmartShapeForm}
                showChainModules={showChainModules} setShowChainModules={setShowChainModules}
                showLatticeElement={showLatticeElement} setShowLatticeElement={setShowLatticeElement}
                latticeElementType={latticeElementType} setLatticeElementType={setLatticeElementType}
                latticeMenuOpen={latticeMenuOpen} setLatticeMenuOpen={setLatticeMenuOpen}
                latticeMenuRef={latticeMenuRef}
                setSelectedShapeIds={setSelectedShapeIds}
                onEndClickPolygon={endClickPolygon}
                eraserMode={eraserMode} setEraserMode={setEraserMode}
                eraserMenuOpen={eraserMenuOpen} setEraserMenuOpen={setEraserMenuOpen}
                eraserMenuRef={eraserMenuRef}
                vertexRemovalRadius={vertexRemovalRadius} setVertexRemovalRadius={setVertexRemovalRadius}
                substractMode={substractMode} setSubstractMode={setSubstractMode}
            />

            {/* CANVAS */}
            <Col className="bg-white d-flex flex-column" style={{ height: '100%', minHeight: 0 }}>
                {/* Header */}
                <div className="d-flex align-items-center justify-content-between px-2 border-bottom bg-light" style={{ flexShrink: 0, height: '2rem' }}>
                    <small className="text-muted fw-semibold">Drawing Area</small>
                    <small className="text-muted">{get_discrete_zoom_class(zoom)}</small>
                </div>
                {/* Canvas */}
                <div ref={drawingAreaRef} id="drawing-area" className={get_discrete_zoom_class(zoom)} style={{ flex: 1, minHeight: 0, overflow: 'hidden', position: 'relative', '--zoom': zoom } as React.CSSProperties}>
                    {svgIsReady && drawInstance.current && (
                        <>
                        <SvgGrid svgRef={drawInstance.current.node as SVGSVGElement} showGrid={showGrid} size={200} />
                        {selectVertices && (
                            <SvgPoints
                                svgRef={drawInstance.current.node as SVGSVGElement}
                                selectedShapeIds={selectedShapeIds}
                                filteredShapes={filteredShapes}
                                selectedVerticesRef={selectedVerticesRef}
                                zoom={zoom}
                            />
                        )}
                        </>
                    )}
                    {/* Ghost preview overlay — matches the main SVG viewBox exactly */}
                    {ghostTransform && ghostPolygons && (
                        <svg
                            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 10 }}
                            viewBox={`${ghostTransform.vbX} ${ghostTransform.vbY} ${ghostTransform.vbSize} ${ghostTransform.vbSize}`}
                        >
                            {ghostPolygons.map((poly, i) => (
                                <polygon key={i}
                                    points={poly[0].map(([x, y]) => `${x * ghostTransform.scale + ghostTransform.tx},${y * ghostTransform.scale + ghostTransform.ty}`).join(' ')}
                                    fill="rgba(13, 110, 253, 0.15)"
                                    stroke="rgba(13, 110, 253, 0.7)"
                                    strokeWidth={ghostTransform.vbSize * 0.0008}
                                    strokeDasharray={`${ghostTransform.vbSize * 0.003} ${ghostTransform.vbSize * 0.002}`}
                                />
                            ))}
                        </svg>
                    )}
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
                            return [cx, cy] as [number, number];
                        });
                        const allPts = ids.flatMap(id => allExteriorPoints(shapes[id].shapeInstance.rings));
                        const gcx = allPts.reduce((s, [x]) => s + x, 0) / allPts.length;
                        const gcy = allPts.reduce((s, [, y]) => s + y, 0) / allPts.length;
                        return (
                            <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 9 }}
                                viewBox={`${vbX} ${vbY} ${vbSize} ${vbSize}`}>
                                {/* X markers at each shape's centroid */}
                                {shapeCentroids.map(([cx, cy], i) => (
                                    <g key={i} stroke="red" strokeWidth={r * 0.15} strokeLinecap="round">
                                        <line x1={cx - r} y1={cy - r} x2={cx + r} y2={cy + r} />
                                        <line x1={cx + r} y1={cy - r} x2={cx - r} y2={cy + r} />
                                    </g>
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
                    {/* Bounding box overlay for multiple selected shapes */}
                    {svgIsReady && selectedShapeIds.length >= 2 && (
                        <BoundingBoxOverlay
                            selectedShapeIds={selectedShapeIds}
                            shapes={shapes}
                            zoom={zoom}
                            viewBoxCenter={viewBoxCenter}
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
                                    pushAction({ type: "BBOX_DRAG_SHAPES", data: { bboxDragData, shapeUpdateArr } });

                                    bboxDragRef.current = null;
                                    bboxOriginalRingsRef.current = {};
                                    setBboxDragPreview(null);
                                }
                            }}
                            dragPreview={bboxDragPreview}
                        />
                    )}
                    {/* Lattice Element Overlay */}
                    {showLatticeElement && svgIsReady && (() => {
                        const vbSize = 10000 / zoom;
                        const vbX = viewBoxCenter.x - vbSize / 2;
                        const vbY = viewBoxCenter.y - vbSize / 2;
                        const bounds = { minX: vbX, maxX: vbX + vbSize, minY: vbY, maxY: vbY + vbSize };

                        // If we have fetched polygons, render them individually so we can mark the centered one
                        if (latticeElementParams.polygons && Array.isArray(latticeElementParams.polygons)) {
                            const paths = polygonsToSvgPaths(latticeElementParams.polygons);
                            const centeredIndex = latticeElementParams.centered_index ?? 0;

                            return (
                                <svg
                                    className='lattice-element-overlay'
                                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 5 }}
                                    viewBox={`${vbX} ${vbY} ${vbSize} ${vbSize}`}
                                >
                                    {paths.map((pathData, idx) => (
                                        <path
                                            key={idx}
                                            className={`lattice-element ${idx === centeredIndex ? 'center-element' : ''}`}
                                            d={pathData}
                                        />
                                    ))}
                                </svg>
                            );
                        }

                        // Fallback: render single path (legacy)
                        const pathData = generateLatticeElementPath(latticeElementType, bounds, latticeElementParams);
                        return (
                            <svg
                                className='lattice-element-overlay'
                                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 5 }}
                                viewBox={`${vbX} ${vbY} ${vbSize} ${vbSize}`}
                            >
                                <path className="lattice-element" d={pathData} />
                            </svg>
                        );
                    })()}
                </div>
                {/* Footer */}
                <ShapeFooter
                    zoom={zoom} setZoom={setZoom}
                    zoomStr={zoomStr} setZoomStr={setZoomStr}
                    zoomInputActiveRef={zoomInputActiveRef}
                    showGrid={showGrid} setShowGrid={setShowGrid}
                    selectVertices={selectVertices} onToggleSelectVertices={toggleSelectVertices}
                    canUndo={undoStack.length > 0} canRedo={redoStack.length > 0}
                    onUndo={undoLast} onRedo={redoLast}
                    onFitToShapes={fitToShapes}
                />
            </Col>

            {/* RIGHT PANEL */}
            <Col md={4} lg={3} className="position-relative bg-light border-end p-3 shadow-sm" style={{ overflowY: 'auto', minWidth: '370px' }}>

                {selectedShapeIds.length > 0 && (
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
                        selectedSmartOrigin={(() => {
                            if (selectedShapeIds.length !== 1) return undefined;
                            const o = shapes[selectedShapeIds[0][0]]?.origin;
                            return o?.type === 'smart' ? o : undefined;
                        })()}
                        onReroll={rerollSmartShape}
                        onUpdateSmartShape={updateSmartShape}
                        onPreviewSmartUpdate={setGhostPolygons}
                        preloadedShapesData={preloadedShapesData}
                        preloadedRandomizersData={preloadedRandomizersData}
                        preloadedWiggleDefaults={preloadedWiggleDefaults}
                    />
                )}

                {showChainModules && (
                    <ChainModulesPanel
                        onClose={() => setShowChainModules(false)}
                        loadedShapeLabels={Object.values(shapes).map(s => s.label ?? s.id)}
                        loadedShapesData={Object.values(shapes).reduce((acc, s) => {
                            const label = s.label ?? s.id;
                            acc[label] = s.shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) as unknown as number[][][];
                            return acc;
                        }, {} as Record<string, number[][][]>)}
                        onInsert={insertChainResult}
                        selectedShapeLabels={selectedShapeIds.map(([id]) => shapesRef.current[id]?.label ?? id)}
                        onStartPicking={onStartChainPicking}
                        onHoverShape={onChainHoverShape}
                        selectedChainOrigin={(() => {
                            if (selectedShapeIds.length !== 1) return undefined;
                            const o = shapes[selectedShapeIds[0][0]]?.origin;
                            return o?.type === 'chain' ? o.chain : undefined;
                        })()}
                        onUpdateChain={updateChainShape}
                    />
                )}

                {showSmartShapeForm && (
                    <SmartShapeForm
                        onClose={() => { setShowSmartShapeForm(false); setGhostPolygons(null); }}
                        onPreviewUpdate={setGhostPolygons}
                        onInsert={insertSmartShape}
                        existingLabels={Object.values(shapes).map(s => s.label ?? '')}
                        preloadedShapesData={preloadedShapesData}
                        preloadedRandomizersData={preloadedRandomizersData}
                        preloadedWiggleDefaults={preloadedWiggleDefaults}
                    />
                )}

                {selectedShapeIds.length >= 2 && (
                    <CombinationPanel
                        selectedShapeIds={selectedShapeIds}
                        shapes={shapes}
                        onApply={handleCombination}
                        onHoverShape={id => {
                            Object.values(shapesRef.current).forEach(shape => {
                                const hovered = shape.id === id;
                                shape.shapeInstance.node.classList.toggle('hovered', hovered);
                            });
                            setHoveredShapeId(id ?? -1);
                        }}
                        onClearSelection={() => setSelectedShapeIds([])}
                    />
                )}

                <ShapesList
                    shapes={shapes}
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

                {showLatticeElement && (
                    <LatticeElementPanel
                        show={showLatticeElement}
                        onClose={() => setShowLatticeElement(false)}
                        collapsed={latticePanelCollapsed}
                        setCollapsed={setLatticePanelCollapsed}
                        preloadedLatticesData={preloadedLatticesData}
                        onUpdate={(latticeData) => {
                            setLatticeElementParams(prev => ({
                                ...prev,
                                ...latticeData,
                            }));
                        }}
                        onInsertCenterElement={(polygons, latticeName) => {
                            handleInsertLatticeAsDumbShapes(polygons, latticeName, true);
                        }}
                        onInsertLattice={(polygons, latticeName) => {
                            handleInsertLatticeAsDumbShapes(polygons, latticeName, false);
                        }}
                    />
                )}
            </Col>
        </>
    );
}

export default P_Shapes
