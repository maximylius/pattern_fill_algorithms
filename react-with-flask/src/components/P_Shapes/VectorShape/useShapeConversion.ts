import type { RefObject } from 'react';
import { createSvgShape, cloneRings } from './svg_shape';
import { nextShapeLabel } from '../../../utils/shapeLabels';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { useEditorStore } from '../../../stores/editorStore';
import type { ShapeId, ShapeRecord, ShapesDict, SelectedShapeEntry, SvgShape, ShapeObjItem, OriginType, Point, ShapeRings } from '../../../types';

/** The exact ring-transform half of "convert a closed polygon -> open line-shape representation"
 *  (BUG FIX this pulls out of `convertPathPolygon` below: "converting a polygon to vector path is
 *  missing one closing edge" -- a closed ring's exterior never repeats its first point at the
 *  end; the SVG `Z` command draws that last-vertex-to-first-vertex edge implicitly. Dropping `Z`
 *  for the open-path representation loses that edge entirely unless it's made explicit by
 *  duplicating the first point onto the end, which is exactly what this does). Extracted as its
 *  own pure, SVG-instance-free function so BOTH `convertPathPolygon` (below) and the Eraser's
 *  `edges`-mode auto-convert-then-edge-delete path (`useEraserTool.ts`) apply the IDENTICAL fix
 *  rather than each re-deriving it and risking re-introducing the bug in one of the two places. */
export function closeLinePolygonRing(rings: ShapeRings): ShapeRings {
    const cloned = cloneRings(rings);
    const ext = cloned[0].exterior;
    if (ext.length >= 2) {
        const [fx, fy] = ext[0], [lx, ly] = ext[ext.length - 1];
        if (fx !== lx || fy !== ly) ext.push([fx, fy]);
    }
    return cloned;
}

export interface UseShapeConversionArgs {
    shapes: ShapesDict;
    selectedShapeIds: SelectedShapeEntry[];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches useShapeBooleanOps.ts's
    // own established convention for these untyped svg.js-adjacent params.
    drawInstance: RefObject<any>;
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
    deleteShapes: (ids: ShapeId[], originType?: OriginType) => void;
    createShapes: (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType?: OriginType, layerId?: string, allowAutoMerge?: boolean) => void;
    discardCreatedShapes: (records: Array<{ shapeInstance: { remove(): void }; id: ShapeId }>) => void;
    updateSmartShape: (polygons: number[][][][], dumb?: boolean, shapeName?: string, args?: Record<string, unknown>) => void;
}

/** ROADMAP 2.9: convert/copy selected smart shapes to plain dumb shapes, undo-aware. Both discard
 *  the origin recipe (no longer re-editable via SmartShapeForm) but keep identical geometry.
 *  Convert replaces the smart shape in place; Copy leaves it untouched and adds a new dumb shape
 *  alongside it. Either way, selection moves to the new dumb shapes. Extracted verbatim from
 *  P_Shapes.tsx (ROADMAP.md's "continue the P_Shapes refactor" ask) -- placed in its own file
 *  rather than folded into useShapeBooleanOps.ts since this isn't a boolean op (no backend
 *  round-trip, no Combination Tools panel involvement), just filed alongside it in the same
 *  category since both are shape-transformation hooks for VectorShape's own dumb/smart-shape
 *  model. `deleteShapes`/`createShapes`/`discardCreatedShapes` are passed in directly (not ref-
 *  indirected) since by the time P_Shapes.tsx calls this hook, all three are already defined --
 *  no forward-reference issue here unlike `deleteShapesRef`'s own reason for existing. */
export function useShapeConversion(args: UseShapeConversionArgs) {
    const {
        shapes, selectedShapeIds, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners, deleteShapes, createShapes, discardCreatedShapes,
        updateSmartShape,
    } = args;

    const selectedSmartShapeIds = () => selectedShapeIds.map(([id]) => id).filter(id => shapes[id]?.shapeClass === 'smart-shape');

    const copyAsDumb = () => {
        const smartIds = selectedSmartShapeIds();
        if (smartIds.length === 0 || !drawInstance.current) return;
        useEditorStore.getState().cleanRedoStack();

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

        useEditorStore.getState().pushUndoableAction({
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
        useEditorStore.getState().setSelectedShapeIds(newRecords.map(rec => [rec.id, [], []]));
    };

    const convertToDumb = () => {
        const smartIds = selectedSmartShapeIds();
        if (smartIds.length === 0 || !drawInstance.current) return;
        useEditorStore.getState().cleanRedoStack();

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

        useEditorStore.getState().pushUndoableAction({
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
        useEditorStore.getState().setSelectedShapeIds(conversions.map(c => [c.newRecord.id, [], []]));
    };

    /** Combine Path's simpler, explicitly-permitted alternative (ROADMAP: "a Properties-panel
     *  action to convert selected polygon(s) <-> Vector Path(s)"), rather than a full "close gaps
     *  between separate open paths, snapping to open edge points" tool. Toggles every eligible
     *  selected shape's line-shape/dumb-shape class (and the underlying SvgPathShape's `isLine`
     *  flag) in place, keeping the same id/rings/label -- a polygon opens into an unclosed line, a
     *  line closes into a filled polygon. Only single-ring, hole-free shapes are eligible. */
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
        useEditorStore.getState().cleanRedoStack();

        const conversions = ids.map(id => {
            const oldRecord = shapes[id];
            const toLine = !oldRecord.shapeInstance.isLine;
            // Reuse the exact same closing-edge fix `closeLinePolygonRing` provides (see its own
            // doc comment) -- toDumb's own reverse direction has no equivalent fixup needed (a
            // line-shape's `isLine` flag toggling off just means the SVG `Z` command starts
            // implicitly closing it again, no missing-edge risk).
            const newRings = toLine ? closeLinePolygonRing(oldRecord.shapeInstance.rings) : cloneRings(oldRecord.shapeInstance.rings);
            const instance = createSvgShape(getActiveContainer(), newRings, toLine);
            (instance.node as SVGElement).classList.add(toLine ? 'line-shape' : 'dumb-shape');
            const newRecord: ShapeRecord = { id, shapeClass: toLine ? 'line-shape' : 'dumb-shape', shapeInstance: instance, label: oldRecord.label, layerId: oldRecord.layerId, styleOverride: oldRecord.styleOverride };
            oldRecord.shapeInstance.hide();
            addHoverListeners(instance, id);
            return { oldRecord, newRecord };
        });

        useEditorStore.getState().pushUndoableAction({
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
        useEditorStore.getState().setSelectedShapeIds(conversions.map(c => [c.newRecord.id, [], []]));
    };

    /** ROADMAP "Convert any polygon into an n-gon smart shape (infer the specs)" -- a hand-drawn
     *  or otherwise-dumb polygon with no holes, exactly one ring. Extracts side lengths + interior
     *  angles (create_ngon's own `angles`/`side_lengths` params reproduce ANY simple polygon
     *  exactly, not just regular ones), then a rigid rotation+anchor to place it back at the
     *  original position. Only handles the no-holes case. */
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
        // circle to the eye -- interpret it as a Circle Sectors (n=1, full-disc) smart shape
        // instead of an N-Sided Polygon with 16+ explicit side_lengths/angles entries.
        // (Circle Segments used to be the shape used here; it was deleted as a redundant special
        // case of circle_sectors(n=1, ...) and this call site was updated accordingly.)
        const angleSpread = Math.max(...angles) - Math.min(...angles);
        if (n >= 16 && angleSpread < 0.5) {
            let cx = 0, cy = 0;
            for (const [x, y] of pts) { cx += x; cy += y; }
            cx /= n; cy /= n;
            const radius = pts.reduce((s, [x, y]) => s + Math.hypot(x - cx, y - cy), 0) / n;
            // circle_sectors.py (n=1) builds vertex 0 at local (0, radius) (angles=linspace(0,2pi,...),
            // sin(0)=0, cos(0)=1) BEFORE cut_axis's shapely `rotate` (standard CCW-positive
            // convention) is applied around (concentric_offset*radius) -- concentric_offset is
            // explicitly zeroed below so that pivot is the true center, matching anchor_x/anchor_y.
            // Solve cut_axis so that rotated (0,radius) lands on this polygon's real vertex-0
            // direction from center: rotate(0,r,θ) = (-r sinθ, r cosθ) = (dx,dy) => θ = atan2(-dx,dy).
            const dx = pts[0][0] - cx, dy = pts[0][1] - cy;
            const sliceAngleDeg = Math.atan2(-dx, dy) * 180 / Math.PI;
            const circleArgs = {
                n: 1, radius, n_segments: n + 1, cut_axis: sliceAngleDeg,
                anchor_x: cx, anchor_y: cy, concentric_offset_x: 0, concentric_offset_y: 0,
                rings: [], cuts: [], clip: true,
            };
            try {
                const response = await fetch('/api/load-interface/smart-shapes/generate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ shape_name: 'Circle Sectors', args: circleArgs }),
                });
                if (!response.ok) { useEditorStore.getState().setApiError(`Convert to Smart Ngon failed: ${await extractApiErrorMessage(response)}`); return; }
                const data = await response.json();
                if (data.error || !data.polygons) { useEditorStore.getState().setApiError(`Convert to Smart Ngon failed: ${data.error ?? 'no polygons returned'}`); return; }
                updateSmartShape(data.polygons as number[][][][], false, 'Circle Sectors', circleArgs);
            } catch (err) {
                useEditorStore.getState().setApiError(`Convert to Smart Ngon failed: ${err}`);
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
            if (!response.ok) { useEditorStore.getState().setApiError(`Convert to Smart Ngon failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            if (data.error || !data.polygons) { useEditorStore.getState().setApiError(`Convert to Smart Ngon failed: ${data.error ?? 'no polygons returned'}`); return; }
            updateSmartShape(data.polygons as number[][][][], false, 'N-Sided Polygon', finalArgs);
        } catch (err) {
            useEditorStore.getState().setApiError(`Convert to Smart Ngon failed: ${err}`);
        }
    };

    return {
        copyAsDumb, convertToDumb,
        convertPathPolygonEligible, convertPathPolygon,
        convertToSmartNgonEligible, convertToSmartNgon,
    };
}
