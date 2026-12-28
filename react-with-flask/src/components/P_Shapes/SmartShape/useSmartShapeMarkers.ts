import { useEffect, useRef, useMemo, type Dispatch, type SetStateAction } from 'react';
import type { CellBox } from '../LatticePattern/LatticeElementForm';
import { flattenListItems, explodeAndSetListValue, type ParamInfo, type ParamMode } from '../../../parameterHelpers';
import { computeInvalidParams, OFFSET_TRIPLES } from './smartShapeFormHelpers';
import { pointInPolygons, type OffsetMarker, type CutMarker, type RingMarker, type AddMarker } from './smartShapeMarkers';

/** Everything the markers need from the form: its args and what they were built from, the last backend geometry, and the callbacks that report the markers to the
 *  canvas. (Extracted from SmartShapeForm.tsx: the on-canvas handles of a smart shape -- offset points, ring / cut handles, add buttons, and the preview's box.) */
export interface SmartShapeMarkersInput {
    args: Record<string, unknown>;
    argsRef: { current: Record<string, unknown> };
    currentPolygons: number[][][][];
    cutBbox: { minX: number; minY: number; maxX: number; maxY: number } | undefined;
    cutCenter: { x: number; y: number } | undefined;
    cutChords: ([number, number] | null)[] | undefined;
    cutTransform: number[] | undefined;
    cutsEnabled: boolean;
    fetchPreview: (shapeName: string, currentArgs: Record<string, unknown>, onDone?: (polygons: number[][][][]) => void) => void;
    ghostAnchorOffsetRef: { current: { x: number; y: number } } | undefined;
    hasCutsParam: boolean;
    insertMethod: 'manual' | 'draw' | 'stamp';
    markerCallbacksRef: { current: { onOffsetMarkersChange?: (m: OffsetMarker[] | null) => void; onCutMarkersChange?: (m: CutMarker[] | null) => void; onRingMarkersChange?: (m: RingMarker[] | null) => void; onAddMarkersChange?: (m: AddMarker[] | null) => void } };
    mode: 'insert' | 'update';
    modes: Record<string, ParamMode>;
    onAddMarkersChange: ((m: AddMarker[] | null) => void) | undefined;
    onAnchorManuallyDragged: (() => void) | undefined;
    onCutMarkersChange: ((m: CutMarker[] | null) => void) | undefined;
    onOffsetMarkersChange: ((m: OffsetMarker[] | null) => void) | undefined;
    onRingMarkersChange: ((m: RingMarker[] | null) => void) | undefined;
    onShapeBoxChange: ((box: CellBox | null) => void) | undefined;
    polygonsAnchorRef: { current: { x: number; y: number } };
    positionOffset: { x: number; y: number } | undefined;
    presentOffsetTriples: (typeof OFFSET_TRIPLES)[number][];
    ringsEnabled: boolean;
    selectedShapeRef: { current: string };
    setArgs: Dispatch<SetStateAction<Record<string, unknown>>>;
    shapeParams: ParamInfo[];
    showMarkers: boolean;
    visibleParams: ParamInfo[];
}

/** The on-canvas handles of the insert / edit form: offset-triple markers, cut and ring handles, "+" add buttons and (for shapes sized by `scale` and
 *  `aspect_ratio`) the preview's bounding box. Computes them from the form's args and geometry, reports them to the canvas through the callbacks, and returns what
 *  the form's own JSX still needs. */
export function useSmartShapeMarkers(c: SmartShapeMarkersInput) {
    const { args, argsRef, currentPolygons, cutBbox, cutCenter, cutChords, cutTransform, cutsEnabled, fetchPreview, ghostAnchorOffsetRef, hasCutsParam, insertMethod, markerCallbacksRef, mode, modes, onAddMarkersChange, onAnchorManuallyDragged, onCutMarkersChange, onOffsetMarkersChange, onRingMarkersChange, onShapeBoxChange, polygonsAnchorRef, positionOffset, presentOffsetTriples, ringsEnabled, selectedShapeRef, setArgs, shapeParams, showMarkers, visibleParams } = c;

    // Offsets are a factor of the outer-radius reference: 'radius' (circle family) or 'scale'
    // (ngon); falls back to 1 (absolute) for shapes with neither.
    const offsetSizeRef = (args['radius'] ?? args['scale']) as unknown;
    const rOuter = typeof offsetSizeRef === 'number' && offsetSizeRef !== 0 ? offsetSizeRef : 1;

    // `rOuter` is right for anchor/vanishing_point/concentric_offset positioning (the backend
    // defines them as factors of scale/radius) but NOT for converting a ring/cut fraction to a
    // distance: an ngon's `scale` isn't its circumradius (a 4-gon at scale=100 has ~7.07). So
    // `rTrue` below is the max anchor-to-vertex distance in the last backend geometry, which also
    // equals `radius` for circle shapes. Falls back to `rOuter` until geometry arrives.
    const totalVertexCount = useMemo(
        () => currentPolygons.reduce((sum, poly) => sum + poly.reduce((s, ring) => s + ring.length, 0), 0),
        [currentPolygons]
    );

    const rTrue = useMemo(() => {
        if (currentPolygons.length === 0) return rOuter;
        // Fetch-time anchor, NOT the live one: see polygonsAnchorRef.
        const anchorAbsX = polygonsAnchorRef.current.x * rOuter, anchorAbsY = polygonsAnchorRef.current.y * rOuter;
        let maxDist = 0;
        for (const poly of currentPolygons) {
            for (const ring of poly) {
                for (const pt of ring) {
                    const d = Math.hypot(pt[0] - anchorAbsX, pt[1] - anchorAbsY);
                    if (d > maxDist) maxDist = d;
                }
            }
        }
        return maxDist > 0 ? maxDist : rOuter;
    }, [currentPolygons, rOuter]);

    // What a ring fraction is a fraction OF: the generator's own radius for the circle family (the cut result's farthest vertex, `rTrue`, shrinks
    // as soon as cuts remove the outer parts), the farthest vertex for shapes whose `scale` is no radius (the n-gon).
    const ringRef = typeof args['radius'] === 'number' && (args['radius'] as number) > 0 ? args['radius'] as number : rTrue;
    // The handles are laid out in the frame the shape was built in; the canvas shows it after the backend's size / rotate / skew steps.
    const postMap = useMemo(() => {
        const [ta, tb, td, te, tx, ty] = cutTransform ?? [1, 0, 0, 1, 0, 0];
        const det = ta * te - tb * td || 1;
        return {
            fwd: (x: number, y: number) => ({ x: ta * x + tb * y + tx, y: td * x + te * y + ty }),
            inv: (x: number, y: number) => ({ x: (te * (x - tx) - tb * (y - ty)) / det, y: (-td * (x - tx) + ta * (y - ty)) / det }),
        };
    }, [cutTransform]);

    // Ring handle angle: every ring center lies on the anchor-to-offset line (see `cx`/`cy` in
    // `ringMarkers`), so handles go on that same line, independent of polygon geometry. Shared by
    // all rings; straight up when there is no concentric offset.
    const ringAxisAngleRad = useMemo(() => {
        const anchorX = typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0;
        const anchorY = typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0;
        const anchorAbsX = anchorX * rOuter, anchorAbsY = anchorY * rOuter;
        const coX = typeof args['concentric_offset_x'] === 'number' ? args['concentric_offset_x'] as number : null;
        const coY = typeof args['concentric_offset_y'] === 'number' ? args['concentric_offset_y'] as number : null;
        if (coX === null && coY === null) return -Math.PI / 2;
        const offsetAbsX = anchorAbsX + (coX ?? 0) * rOuter, offsetAbsY = anchorAbsY + (coY ?? 0) * rOuter;
        const dx = offsetAbsX - anchorAbsX, dy = offsetAbsY - anchorAbsY;
        if (Math.hypot(dx, dy) < 1e-9) return -Math.PI / 2;
        return Math.atan2(dy, dx);
    }, [args, rOuter]);

    const updateOffsetFactor = (key: string, relX: number, relY: number) => {
        const xKey = `${key}_x`, yKey = `${key}_y`;
        const newArgs = { ...argsRef.current, [xKey]: relX, [yKey]: relY };
        setArgs(newArgs);
        const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
        if (newInvalid.size === 0) fetchPreview(selectedShapeRef.current, newArgs);
    };

    // Shared by ringMarkers' drag handles and offsetMarkers' tick-dots (both write the same flat
    // `rings` index). Surgical via explodeAndSetListValue: explodes only the Sequence chip
    // containing the index, leaving other chips untouched.
    const commitRingFraction = (flatIndex: number, newFraction: number) => {
        const ringsRaw = argsRef.current['rings'];
        const wasScalar = typeof ringsRaw === 'number';
        const clamped = Math.max(0, Math.min(1, newFraction));
        const newRings = wasScalar
            ? clamped
            : explodeAndSetListValue(Array.isArray(ringsRaw) ? ringsRaw : [], flatIndex, clamped);
        const newArgs = { ...argsRef.current, rings: newRings };
        setArgs(newArgs);
        const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
        if (newInvalid.size === 0) fetchPreview(selectedShapeRef.current, newArgs);
    };

    // Draggable on-canvas offset-triple markers, reported up via onOffsetMarkersChange.
    // vanishing_point/concentric_offset are anchor-relative; the anchor marker defines the origin.
    // World origin is plain (0,0), NOT viewBoxCenter: geometry is placed at raw backend coords, so
    // adding viewBoxCenter makes markers follow the pan instead of staying on the shape.
    // Tell the canvas how far the anchor marker was dragged from the camera centre, so the Manual-mode preview keeps that
    // offset as the camera moves (the recentering would otherwise cancel the drag, or have to be switched off).
    const anchorOffsetX = (typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0) * rOuter;
    const anchorOffsetY = (typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0) * rOuter;
    useEffect(() => {
        if (!ghostAnchorOffsetRef) return;
        ghostAnchorOffsetRef.current = mode === 'insert' && insertMethod === 'manual' ? { x: anchorOffsetX, y: anchorOffsetY } : { x: 0, y: 0 };
        return () => { ghostAnchorOffsetRef.current = { x: 0, y: 0 }; };
    }, [ghostAnchorOffsetRef, mode, insertMethod, anchorOffsetX, anchorOffsetY]);

    const offsetMarkers = useMemo<OffsetMarker[] | null>(() => {
        if (presentOffsetTriples.length === 0) return null;
        const anchorX = typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0;
        const anchorY = typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0;
        const anchorAbsX = anchorX * rOuter, anchorAbsY = anchorY * rOuter;
        const ringsArg = args['rings'];
        // Sequence chips are SeqItem objects, not numbers; flattenListItems expands them first or
        // a Seq-configured `rings` yields no tick marks.
        const ringFractions = typeof ringsArg === 'number' ? [ringsArg]
            : Array.isArray(ringsArg) ? flattenListItems(ringsArg).filter((v): v is number => typeof v === 'number')
            : undefined;
        // The concentric_offset overlay only makes sense with rings. `ringFractions` is a truthy
        // empty array after toggling off, so gate on ringsEnabled AND non-empty.
        const offsetTriplesForCanvas = presentOffsetTriples.filter(
            t => (t.key !== 'concentric_offset' || (ringsEnabled && ringFractions && ringFractions.length > 0))
                // The vanishing point sits on the anchor until it is moved: its arrow would only pile onto the anchor marker
                // there (set it from the Advanced section; it shows once it is away from the anchor).
                && (t.key !== 'vanishing_point' || Math.hypot(
                    typeof args['vanishing_point_x'] === 'number' ? args['vanishing_point_x'] as number : 0,
                    typeof args['vanishing_point_y'] === 'number' ? args['vanishing_point_y'] as number : 0) > 1e-9)
        );
        const sliceAngleDeg = typeof args['cut_axis'] === 'number' ? args['cut_axis'] as number : 0;
        // cut_axis is the cut assembly's shared rotation, not an x/y OFFSET_TRIPLE: modeled as a
        // point on the anchor-pivoted circle (radius rTrue); drag writes the atan2 angle.
        const cutAxisMarker: OffsetMarker[] = (hasCutsParam && cutsEnabled) ? [{
            key: 'cut_axis',
            label: 'Cut Axis',
            x: anchorAbsX + rTrue * Math.cos(sliceAngleDeg * Math.PI / 180),
            y: anchorAbsY + rTrue * Math.sin(sliceAngleDeg * Math.PI / 180),
            onDrag: (canvasX: number, canvasY: number) => {
                const angleDeg = Math.atan2(canvasY - anchorAbsY, canvasX - anchorAbsX) * 180 / Math.PI;
                const newArgs = { ...argsRef.current, cut_axis: angleDeg };
                setArgs(newArgs);
                const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
                if (newInvalid.size === 0) fetchPreview(selectedShapeRef.current, newArgs);
            },
        }] : [];
        return [...offsetTriplesForCanvas.map(t => {
            const isAnchor = t.key === 'anchor';
            const ox = typeof args[`${t.key}_x`] === 'number' ? args[`${t.key}_x`] as number : 0;
            const oy = (args[`${t.key}_y`] as number) ?? 0;
            const baseX = isAnchor ? 0 : anchorAbsX;
            const baseY = isAnchor ? 0 : anchorAbsY;
            const markerAbsX = ox * rOuter + baseX, markerAbsY = oy * rOuter + baseY;
            return {
                key: t.key,
                label: t.label,
                x: markerAbsX,
                y: markerAbsY,
                onDrag: (canvasX: number, canvasY: number) => {
                    // Disable ghost recentering FIRST, in the same tick (see
                    // `onAnchorManuallyDragged`), or its translate cancels the drag. No-op in update mode.
                    if (isAnchor) onAnchorManuallyDragged?.();
                    const relX = (canvasX - baseX) / rOuter;
                    const relY = (canvasY - baseY) / rOuter;
                    updateOffsetFactor(t.key, relX, relY);
                },
                ...(t.key === 'concentric_offset' && ringFractions ? {
                    ringFractions, rOuter: rTrue,
                    onDragRing: (i: number, mouseX: number, mouseY: number, startMouseX?: number, startMouseY?: number) => {
                        // `projectFraction` returns t (0 at anchor, 1 at offset), but the tick is drawn
                        // at `anchor + (concentric-anchor) * (1 - fraction)` (OffsetPointsOverlay),
                        // so fraction = 1 - t: negate the delta or the dot moves against the mouse.
                        const dx = markerAbsX - anchorAbsX, dy = markerAbsY - anchorAbsY;
                        const lenSq = dx * dx + dy * dy || 1;
                        const projectFraction = (mx: number, my: number) => {
                            const t2 = ((mx - anchorAbsX) * dx + (my - anchorAbsY) * dy) / lenSq;
                            return (t2 * Math.sqrt(lenSq)) / rTrue;
                        };
                        const curFraction = projectFraction(mouseX, mouseY);
                        if (startMouseX !== undefined && startMouseY !== undefined) {
                            const startFraction = projectFraction(startMouseX, startMouseY);
                            commitRingFraction(i, ringFractions[i] - (curFraction - startFraction));
                        } else {
                            commitRingFraction(i, 1 - curFraction);
                        }
                    },
                } : {}),
            };
        }), ...cutAxisMarker];
        // updateOffsetFactor is deliberately omitted from deps: it is redefined every render, so
        // including it recomputes this memo each render -> onOffsetMarkersChange -> parent
        // re-render -> loop ("Maximum update depth exceeded"). Safe: it only reads refs at call time.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [presentOffsetTriples, args, rOuter, rTrue, ringsEnabled, cutsEnabled, hasCutsParam]);

    useEffect(() => {
        markerCallbacksRef.current.onOffsetMarkersChange?.(showMarkers ? offsetMarkers : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [offsetMarkers, showMarkers, positionOffset?.x, positionOffset?.y]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => () => { onOffsetMarkersChange?.(null); }, []);

    // The preview's bounding box for a shape sized by `scale` (its width) and `aspect_ratio` (height / width): dragging the box handles regenerates it at the new
    // size (not a stretch: gaps, corner radius and, with a cell size, the NUMBER of cells follow), the rotate zones turn it (`rotation`). Cumulative from `begin`.
    const shapeBoxCallbackRef = useRef(onShapeBoxChange);
    shapeBoxCallbackRef.current = onShapeBoxChange;
    const shapeBoxBaseRef = useRef<{ scale: number; aspect: number; rot: number } | null>(null);
    /** Sets args and regenerates the preview now (like the on-canvas marker drags do), from the latest args. */
    const patchArgs = (patch: Record<string, unknown>) => {
        const next = { ...argsRef.current, ...patch };
        setArgs(next);
        fetchPreview(selectedShapeRef.current, next);
    };
    const hasBoxParams = shapeParams.some(p => p.name === 'scale') && shapeParams.some(p => p.name === 'aspect_ratio');
    useEffect(() => {
        const report = shapeBoxCallbackRef.current;
        if (!report) return;
        if (!hasBoxParams || !showMarkers || mode !== 'insert' || currentPolygons.length === 0) { report(null); return; }
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const poly of currentPolygons) for (const ring of poly) for (const [x, y] of ring) {
            if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
        const num = (v: unknown, name: string) => (typeof v === 'number' ? v : Number(shapeParams.find(p => p.name === name)?.default ?? (name === 'rotation' ? 0 : 1)));
        report({
            minX, maxX, minY, maxY,
            begin: () => { const a = argsRef.current; shapeBoxBaseRef.current = { scale: num(a['scale'], 'scale'), aspect: num(a['aspect_ratio'], 'aspect_ratio'), rot: num(a['rotation'], 'rotation') }; },
            scale: (fx, fy) => { const b = shapeBoxBaseRef.current; if (b) patchArgs({ scale: b.scale * fx, aspect_ratio: b.aspect * fy / fx }); },
            rotate: deg => { const b = shapeBoxBaseRef.current; if (b) patchArgs({ rotation: (((b.rot + deg) % 360) + 360) % 360 }); },
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads shapeParams for defaults only
    }, [currentPolygons, hasBoxParams, showMarkers, mode]);
    useEffect(() => () => { shapeBoxCallbackRef.current?.(null); }, []);

    // Draggable cut-line handles (math in CutMarker's doc). Writes use the generic debounced
    // fetchPreview/auto-commit path, so undo is a normal Ctrl+Z step.
    const cutMarkers = useMemo<CutMarker[] | null>(() => {
        const cutsRaw = args['cuts'];
        // flattenListItems expands Seq chips (see ringFractions above).
        const cutsList = typeof cutsRaw === 'number' ? [cutsRaw]
            : Array.isArray(cutsRaw) ? flattenListItems(cutsRaw).filter((v): v is number => typeof v === 'number')
            : [];
        if (cutsList.length < 2) return null;
        // Keep each value's pre-sort flat index so a drag commit alters just that entry via
        // explodeAndSetListValue, preserving Sequence chips (like commitRingFraction).
        const sortedPairs = cutsList.map((v, i) => ({ v, origIndex: i })).sort((a, b) => b.v - a.v);
        const sorted = sortedPairs.map(p => p.v);
        const anglesRaw = args['cut_angles'];
        const anglesList = typeof anglesRaw === 'number' ? [anglesRaw]
            : Array.isArray(anglesRaw) ? anglesRaw.filter((v): v is number => typeof v === 'number')
            : [0];
        const sliceAngleDeg = typeof args['cut_axis'] === 'number' ? args['cut_axis'] as number : 0;
        const anchorX = typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0;
        const anchorY = typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0;
        // For ngon-with-cuts the backend returns the real pivot/bbox; use them and ngon.py's
        // asymmetric `h = miny + v * (maxy - miny)`. Without cutBbox, fall back to the symmetric
        // [-rTrue, rTrue] approximation.
        const anchorAbsX = cutCenter ? cutCenter.x : anchorX * rOuter;
        const anchorAbsY = cutCenter ? cutCenter.y : anchorY * rOuter;
        // Inverse of the forward `p` formula above -- maps a local offset `p` (relative to
        // anchorAbsY) back to a 0..1 `cuts` fraction, asymmetric-bbox-aware.
        const pToValue = (p: number): number => {
            if (cutBbox) {
                const offsetMin = cutBbox.minY - anchorAbsY, offsetMax = cutBbox.maxY - anchorAbsY;
                const span = offsetMax - offsetMin;
                return span === 0 ? 0 : Math.max(0, Math.min(1, (p - offsetMin) / span));
            }
            return Math.max(0, Math.min(1, (p / rTrue + 1) / 2));
        };

        const commitPosition = (index: number, newP: number) => {
            const newValue = pToValue(newP);
            const origIndex = sortedPairs[index].origIndex;
            const newCuts = explodeAndSetListValue(Array.isArray(cutsRaw) ? cutsRaw : [], origIndex, newValue);
            const newArgs = { ...argsRef.current, cuts: newCuts };
            setArgs(newArgs);
            const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
            if (newInvalid.size === 0) fetchPreview(selectedShapeRef.current, newArgs);
        };
        // Keeping one endpoint fixed means a new line through it and the cursor, which also changes
        // the `cuts` fraction, so cut_angles AND cuts are committed in one args update.
        const commitAngleAndPosition = (index: number, newCombinedAngleDeg: number, newP: number) => {
            const explodedAngles: number[] = [];
            for (let i = 0; i < sorted.length; i++) explodedAngles.push(anglesList[i % anglesList.length] ?? 0);
            explodedAngles[index] = newCombinedAngleDeg - sliceAngleDeg;
            const newValue = pToValue(newP);
            const origIndex = sortedPairs[index].origIndex;
            const newCuts = explodeAndSetListValue(Array.isArray(cutsRaw) ? cutsRaw : [], origIndex, newValue);
            const newArgs = { ...argsRef.current, cut_angles: explodedAngles, cuts: newCuts };
            setArgs(newArgs);
            const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
            if (newInvalid.size === 0) fetchPreview(selectedShapeRef.current, newArgs);
        };

        // The cut lines are laid out in the frame the shape was cut in; the canvas shows the shape after the backend's transform (size, rotation, skew).
        const [ta, tb, td, te, tx, ty] = cutTransform ?? [1, 0, 0, 1, 0, 0];
        const tdet = ta * te - tb * td || 1;
        const fwd = (x: number, y: number) => ({ x: ta * x + tb * y + tx, y: td * x + te * y + ty });
        const inv = (x: number, y: number) => ({ x: (te * (x - tx) - tb * (y - ty)) / tdet, y: (-td * (x - tx) + ta * (y - ty)) / tdet });
        return sorted.map((v, i) => {
            // 0 and 1 are only there to close the interval (the outline itself), not cut lines: no handle for them.
            if (v <= 0 || v >= 1) return null;
            const p = cutBbox
                ? (cutBbox.minY + v * (cutBbox.maxY - cutBbox.minY)) - anchorAbsY
                : (v * 2 - 1) * rTrue;
            const rLine = cutBbox ? Math.max(cutBbox.maxX - cutBbox.minX, cutBbox.maxY - cutBbox.minY) / 2 : rTrue;
            const halfLen = Math.sqrt(Math.max(rLine * rLine - p * p, 0));
            const combinedAngleRad = ((anglesList[i % anglesList.length] ?? 0) + sliceAngleDeg) * Math.PI / 180;
            const cosA = Math.cos(combinedAngleRad), sinA = Math.sin(combinedAngleRad);
            const rot = (lx: number, ly: number) => ({
                x: lx * cosA - ly * sinA + anchorAbsX,
                y: lx * sinA + ly * cosA + anchorAbsY,
            });
            // The handle spans the line's real chord through the shape; a circle's chord is the fallback (no chord reported, or the line misses the shape).
            const chord = cutChords?.[i] ?? [-halfLen, halfLen];
            const e1 = fwd(rot(chord[1], p).x, rot(chord[1], p).y);
            const e2 = fwd(rot(chord[0], p).x, rot(chord[0], p).y);
            const mid = fwd(rot((chord[0] + chord[1]) / 2, p).x, rot((chord[0] + chord[1]) / 2, p).y);
            const anchorShown = fwd(anchorAbsX, anchorAbsY);
            return {
                key: `cut-${i}`,
                index: i,
                x1: e1.x, y1: e1.y, x2: e2.x, y2: e2.y, mx: mid.x, my: mid.y,
                anchorX: anchorShown.x, anchorY: anchorShown.y,
                onDragAngle: (shownX: number, shownY: number, endpointIndex: 0 | 1) => {
                    const { x: canvasX, y: canvasY } = inv(shownX, shownY);
                    // New line through the fixed endpoint and cursor: its angle is the direction
                    // angle (e2->e1 is +x before rotation); p' is the fixed point's y in the new frame.
                    const fixed = inv(endpointIndex === 0 ? e2.x : e1.x, endpointIndex === 0 ? e2.y : e1.y);
                    const dirX = canvasX - fixed.x, dirY = canvasY - fixed.y;
                    if (dirX === 0 && dirY === 0) return;
                    // Dragging e2 (fixed=e1) is the -x convention, hence the extra 180° below.
                    const rawAngle = Math.atan2(dirY, dirX);
                    const newCombinedAngleRad = endpointIndex === 0 ? rawAngle : rawAngle - Math.PI;
                    const newCombinedAngleDeg = newCombinedAngleRad * 180 / Math.PI;
                    const cosA2 = Math.cos(newCombinedAngleRad), sinA2 = Math.sin(newCombinedAngleRad);
                    const localX = fixed.x - anchorAbsX, localY = fixed.y - anchorAbsY;
                    const newP = -localX * sinA2 + localY * cosA2;
                    commitAngleAndPosition(i, newCombinedAngleDeg, newP);
                },
                onDragPosition: (shownX: number, shownY: number) => {
                    const { x: canvasX, y: canvasY } = inv(shownX, shownY);
                    const dx = canvasX - anchorAbsX, dy = canvasY - anchorAbsY;
                    // Inverse-rotate to the local frame; local y is the signed offset p.
                    const newP = -dx * sinA + dy * cosA;
                    commitPosition(i, newP);
                },
            };
        }).filter((m): m is NonNullable<typeof m> => m !== null);
        // fetchPreview/commit* omitted from deps for the same loop reason as offsetMarkers above.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [args, rOuter, rTrue, cutBbox, cutCenter, cutTransform, cutChords]);

    useEffect(() => {
        markerCallbacksRef.current.onCutMarkersChange?.(showMarkers ? cutMarkers : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cutMarkers, showMarkers, positionOffset?.x, positionOffset?.y]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => () => { onCutMarkersChange?.(null); }, []);

    // Draggable ring-radius handles (math in RingMarker's doc), same commit path as above.
    const ringMarkers = useMemo<RingMarker[] | null>(() => {
        const ringsRaw = args['rings'];
        const wasScalar = typeof ringsRaw === 'number';
        const fractions = wasScalar ? [ringsRaw as number]
            : Array.isArray(ringsRaw) ? flattenListItems(ringsRaw).filter((v): v is number => typeof v === 'number')
            : [];
        if (fractions.length === 0) return null;
        const anchorX = typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0;
        const anchorY = typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0;
        const anchorAbsX = anchorX * rOuter, anchorAbsY = anchorY * rOuter;
        const coX = typeof args['concentric_offset_x'] === 'number' ? args['concentric_offset_x'] as number : null;
        const coY = typeof args['concentric_offset_y'] === 'number' ? args['concentric_offset_y'] as number : null;
        const offsetAbsX = coX !== null ? anchorAbsX + coX * rOuter : anchorAbsX;
        const offsetAbsY = coY !== null ? anchorAbsY + coY * rOuter : anchorAbsY;

        return fractions.map((f, i) => {
            // Funneled ring center (matches OffsetPointsOverlay's live concentric-offset preview):
            // the true outer boundary stays on the anchor, inner rings pulled toward the offset
            // point as radius shrinks.
            const cx = anchorAbsX + (offsetAbsX - anchorAbsX) * (1 - Math.max(f, 0));
            const cy = anchorAbsY + (offsetAbsY - anchorAbsY) * (1 - Math.max(f, 0));
            // Placed along the anchor-to-offset axis (`ringAxisAngleRad`).
            const dist = Math.max(f, 0) * ringRef;
            // Straight up the ring axis, unless cuts removed the ring there: then the nearest angle where the ring still borders the shape.
            const pointAt = (a: number, r: number) => postMap.fwd(cx + r * Math.cos(a), cy + r * Math.sin(a));
            let handleAngle = ringAxisAngleRad;
            if (currentPolygons.length > 0 && dist > 0) {
                const eps = 0.025 * ringRef;
                for (let k = 0; k < 24; k++) {
                    const a = ringAxisAngleRad + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 12);
                    const inner = pointAt(a, Math.max(dist - eps, 0)), outer = pointAt(a, dist + eps);
                    if (pointInPolygons(currentPolygons, inner.x, inner.y) !== pointInPolygons(currentPolygons, outer.x, outer.y)) { handleAngle = a; break; }
                }
            }
            const onRing = pointAt(handleAngle, dist);
            const centre = postMap.fwd(cx, cy);
            return {
                key: `ring-${i}`,
                index: i,
                x: onRing.x, y: onRing.y,
                centerX: centre.x, centerY: centre.y,
                onDrag: (shownX: number, shownY: number) => {
                    // Deliberately anchor-relative, not funneled-center-relative (see RingMarker); back into the pre-transform frame first.
                    const { x: canvasX, y: canvasY } = postMap.inv(shownX, shownY);
                    const dx = canvasX - anchorAbsX, dy = canvasY - anchorAbsY;
                    commitRingFraction(i, Math.hypot(dx, dy) / ringRef);
                },
            };
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [args, rOuter, rTrue, ringRef, ringAxisAngleRad, postMap, currentPolygons]);

    useEffect(() => {
        markerCallbacksRef.current.onRingMarkersChange?.(showMarkers ? ringMarkers : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ringMarkers, showMarkers, positionOffset?.x, positionOffset?.y]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => () => { onRingMarkersChange?.(null); }, []);

    // "+" add-cut / add-ring buttons: one per kind, bisecting the largest gap between boundaries.
    const addMarkers = useMemo<AddMarker[] | null>(() => {
        const out: AddMarker[] = [];
        const anchorX = typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0;
        const anchorY = typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0;
        const anchorAbsX = anchorX * rOuter, anchorAbsY = anchorY * rOuter;

        // --- add-cut: largest gap among sorted `cuts` fractions (bounded by 0 and 1) ---
        const cutsRaw = args['cuts'];
        const cutsList = typeof cutsRaw === 'number' ? [cutsRaw]
            : Array.isArray(cutsRaw) ? cutsRaw.filter((v): v is number => typeof v === 'number')
            : [];
        if (cutsList.length >= 2) {
            const sorted = [...cutsList].sort((a, b) => a - b);
            const bounds = [0, ...sorted, 1];
            let bestGap = -1, bestMid = 0.5, bestInsertAt = 0;
            for (let i = 0; i < bounds.length - 1; i++) {
                const gap = bounds[i + 1] - bounds[i];
                if (gap > bestGap) { bestGap = gap; bestMid = (bounds[i] + bounds[i + 1]) / 2; bestInsertAt = i; }
            }
            if (bestGap > 0) {
                const anglesRaw = args['cut_angles'];
                const anglesList = typeof anglesRaw === 'number' ? [anglesRaw]
                    : Array.isArray(anglesRaw) ? anglesRaw.filter((v): v is number => typeof v === 'number')
                    : [0];
                const sliceAngleDeg = typeof args['cut_axis'] === 'number' ? args['cut_axis'] as number : 0;
                // Capture existing angles by cut *value* (cut_angles is indexed by descending-sorted
                // position, cycled): re-cycling over the longer array would reassign angles for
                // every cut past the insertion point, discarding custom endpoint-drag angles.
                const oldSortedDesc = [...cutsList].sort((a, b) => b - a);
                const oldAngleByValue = new Map(oldSortedDesc.map((v, i) => [v, anglesList[i % anglesList.length] ?? 0]));
                // New cut's angle: average of its neighbors (lone neighbor, or 0 if none).
                const neighborDescIdx = sorted.length - bestInsertAt; // its position once re-sorted descending
                const neighborAngles = [oldSortedDesc[neighborDescIdx - 1], oldSortedDesc[neighborDescIdx]]
                    .filter((v): v is number => v !== undefined)
                    .map(v => oldAngleByValue.get(v)!);
                const newCutAngle = neighborAngles.length > 0
                    ? neighborAngles.reduce((a, b) => a + b, 0) / neighborAngles.length
                    : 0;
                const combinedAngleRad = (newCutAngle + sliceAngleDeg) * Math.PI / 180;
                const p = (bestMid * 2 - 1) * rTrue;
                out.push({
                    key: 'add-cut',
                    x: anchorAbsX + p * -Math.sin(combinedAngleRad),
                    y: anchorAbsY + p * Math.cos(combinedAngleRad),
                    centerX: anchorAbsX,
                    centerY: anchorAbsY,
                    onClick: () => {
                        const newSortedDesc = [...cutsList, bestMid].sort((a, b) => b - a);
                        const exploded = newSortedDesc.map(v => v === bestMid ? newCutAngle : (oldAngleByValue.get(v) ?? 0));
                        const newArgs = { ...argsRef.current, cuts: newSortedDesc, cut_angles: exploded };
                        setArgs(newArgs);
                        const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
                        if (newInvalid.size === 0) fetchPreview(selectedShapeRef.current, newArgs);
                    },
                });
            }
        }

        // --- add-ring: largest gap among `rings` fractions (bounded by 0 and 1) ---
        const ringsRaw = args['rings'];
        const wasScalar = typeof ringsRaw === 'number';
        const ringFractionsForAdd = wasScalar ? [ringsRaw as number]
            : Array.isArray(ringsRaw) ? flattenListItems(ringsRaw).filter((v): v is number => typeof v === 'number')
            : [];
        if (ringFractionsForAdd.length >= 1) {
            const sorted = [...ringFractionsForAdd].sort((a, b) => a - b);
            const bounds = [0, ...sorted, 1];
            let bestGap = -1, bestMid = 0.5;
            for (let i = 0; i < bounds.length - 1; i++) {
                const gap = bounds[i + 1] - bounds[i];
                if (gap > bestGap) { bestGap = gap; bestMid = (bounds[i] + bounds[i + 1]) / 2; }
            }
            if (bestGap > 0) {
                const addAt = postMap.fwd(anchorAbsX, anchorAbsY - bestMid * ringRef), addCentre = postMap.fwd(anchorAbsX, anchorAbsY);
                out.push({
                    key: 'add-ring',
                    x: addAt.x,
                    y: addAt.y,
                    centerX: addCentre.x,
                    centerY: addCentre.y,
                    onClick: () => {
                        const newFractions = [...ringFractionsForAdd, bestMid];
                        const newArgs = { ...argsRef.current, rings: newFractions };
                        setArgs(newArgs);
                        const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
                        if (newInvalid.size === 0) fetchPreview(selectedShapeRef.current, newArgs);
                    },
                });
            }
        }

        return out.length > 0 ? out : null;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [args, rOuter, rTrue, ringRef, postMap]);

    useEffect(() => {
        markerCallbacksRef.current.onAddMarkersChange?.(showMarkers ? addMarkers : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [addMarkers, showMarkers, positionOffset?.x, positionOffset?.y]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => () => { onAddMarkersChange?.(null); }, []);

    /** Edit Shape, finalize: the shape takes the edited parameters (or a copy of it does), linked or as a plain polygon. */
    return { cutMarkers, offsetMarkers, rOuter, rTrue, totalVertexCount, updateOffsetFactor };
}
