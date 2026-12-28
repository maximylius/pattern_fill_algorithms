import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { snapPointToGrid } from '../utils/snapToGrid';
import {
    applyJitterFilter, simplifyStrokeForFidelity, getScaledAndRotatedTip, computeLinePolygon,
} from '../utils/line-polygon';
import type { JitterFilterState, LinePenOptions } from '../utils/line-polygon';

export interface UseHeightBrushDrawingArgs {
    shapeType: string;
    isPanning: boolean;
    drawingAreaRef: RefObject<HTMLDivElement | null>;
    drawInstance: RefObject<Svg | null>;
    /** Direct ask ("to change the tip size and height and angle... configure jitter filter"):
     *  reuses the real Brush tool's OWN `LinePenOptions` shape/ref-mirror convention wholesale
     *  (`heightBrushLinePenOptions` in `editorStore.ts`) rather than a separate `radiusRef` --
     *  `penScaleX` is the tip size (doubles as the footprint radius), `penScaleYPercent`/`tipAngle`
     *  make it an anisotropic rotatable ellipse (see `_ellipse_tip_matrices`, height_layer.py),
     *  `jitterFilterMs` the live capture smoothing. Kept in sync via a ref so a config change
     *  mid-drag doesn't need to re-trigger this effect. */
    linePenOptionsRef: RefObject<LinePenOptions>;
    onCommitStroke: (points: [number, number][]) => void;
}

/** Owns the "Height Brush" tool's on-canvas stroke capture (direct ask: "we need the height brush
 *  tool"). Deliberately NOT built on the FULL `useLineBrushDrawing.ts` pipeline -- that hook's
 *  tapering/backend-smoothing-round-trip machinery exists for realistic INK strokes (pressure/
 *  width), none of which applies to a height-map centerline (no ink, no width). This is a
 *  minimal, purpose-built point capture: drag to draw, release to commit a `StrokeLayerDraft`
 *  (via `onCommitStroke`) onto the active Height Map layer -- the backend then turns `points` +
 *  whatever radius/peak/profile/tip shape the layer's own editor has configured into a real
 *  `StrokeHeight` HeightFunction + an elliptical-buffer footprint (see `height_layers_from_spec`'s
 *  'stroke' branch), the height profile applied PERPENDICULAR to this centerline.
 *
 *  BUG FIX (direct catch: "it draws like the outline tool not like the brush tool" / "its
 *  important that our brush stroke is tracked (we need the actual line (with same smoothing
 *  configuration))"): the centerline used to be captured as raw, unfiltered mouse samples (only a
 *  min-screen-distance throttle) -- jagged compared to the real Brush tool's captured line. This
 *  hook now reuses `applyJitterFilter` (live) and `simplifyStrokeForFidelity` (on release) from
 *  `line-polygon.ts` against the Height Brush's OWN `linePenOptions` -- same mechanism the real
 *  Brush tool uses, its own independent config slot (same "each tool gets its own slot of the
 *  same shape" convention `outlineLinePenOptions`/`vectorPathLinePenOptions` already established).
 *
 *  Direct follow-up ask ("missing the config option to configure jitter filter - and to change
 *  the tip size and height and angle. also we want the tip size to be shown. and it would be nice
 *  if the outline would be shown"): rather than building new tip-shape/sweep math from scratch,
 *  this reuses the real Brush tool's own tip-shape utilities from `line-polygon.ts` verbatim --
 *  `getScaledAndRotatedTip` for the idle TIP CURSOR (an ellipse outline following the raw mouse
 *  position, exactly like `useLineBrushDrawing.ts`'s own `tipPreviewCursor`), and
 *  `computeLinePolygon` (the same function that builds a real ink stroke's swept polygon) for the
 *  live drag OUTLINE -- called with `pressureDynamics`/`taperStart`/`taperEnd` forced to 0 so the
 *  preview polygon has the same CONSTANT cross-section the backend's elliptical-buffer footprint
 *  actually has (no ink-style speed-based width variation exists for a height centerline). */
export function useHeightBrushDrawing({
    shapeType, isPanning, drawingAreaRef, drawInstance, linePenOptionsRef, onCommitStroke,
}: UseHeightBrushDrawingArgs) {
    // BUG FIX (live catch: a drawn stroke never actually committed -- "no layers yet" in the
    // editor even after a real drag). Root cause: `onCommitStroke` is a fresh inline closure on
    // every render of the (very large, frequently re-rendering) parent component, and it sat in
    // this effect's OWN dependency array -- any re-render mid-drag tore down and reinstalled the
    // mousedown/mousemove/mouseup listeners, discarding the effect-local `points`/`isDrawing`
    // state a drag-in-progress depended on. Same ref-mirror fix `linePenOptionsRef` already uses
    // for the exact same reason, and the same convention `useLineBrushDrawing.ts`'s own dependency
    // array deliberately omits its frequently-changing callback props for.
    const onCommitStrokeRef = useRef(onCommitStroke);
    onCommitStrokeRef.current = onCommitStroke;

    // Own tip cache, same shape `getPreparedTip` expects elsewhere in this codebase (P_Shapes.tsx's
    // own `tipCacheRef`) -- kept separate since Height Brush's tip options (always `tipShape:
    // 'circle'`, no taper/pressure) diverge from the real ink Brush's, so sharing one cache would
    // just thrash it with alternating cache misses.
    const tipCacheRef = useRef({ lastOpts: '', prepared: { tipPoints: [] as [number, number][], lut: [] as unknown[] } });

    useEffect(() => {
        if (shapeType !== 'height-brush') return;
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea || !drawInstance.current) return;

        let points: [number, number][] = [];
        let timestamps: number[] = [];
        let t0 = 0;
        const jitterState: JitterFilterState = { filteredPt: null, lastFilterTime: 0 };
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let previewPath: any = null;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let tipCursor: any = null;
        let isDrawing = false;

        const getCoords = (e: MouseEvent): [number, number] => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX; pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            return snapPointToGrid([svgP.x, svgP.y]) as [number, number];
        };

        // Same "fixed physical screen-pixel spacing, not a fixed SVG-unit one" reasoning
        // `useLineBrushDrawing.ts`'s own `minCaptureSvgDist` uses -- keeps capture density
        // consistent across zoom levels.
        const MIN_CAPTURE_SCREEN_PX = 4;
        const minCaptureSvgDist = (): number => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const ctm = svgEl.getScreenCTM();
            const scale = ctm ? Math.hypot(ctm.a, ctm.b) : 1;
            return MIN_CAPTURE_SCREEN_PX / (scale || 1);
        };

        // Height Brush's own tip is always a plain/elliptical "circle" cross-section (no star/
        // square choice exposed -- the backend's `_ellipse_tip_matrices` only models an ellipse),
        // and has no ink-width concept, so taper/pressure are always forced off regardless of
        // whatever the shared `LinePenOptions` shape happens to carry from `DEFAULT_PEN_OPTIONS`.
        const previewOpts = () => ({
            ...linePenOptionsRef.current, tipShape: 'circle' as const,
            pressureDynamics: 0, taperStart: 0, taperEnd: 0, roundStart: 1, roundEnd: 1,
        });

        const redrawTipCursor = (pt: [number, number]) => {
            const tipPoints = getScaledAndRotatedTip(previewOpts());
            const plotted = tipPoints.map(([tx, ty]) => [pt[0] + tx, pt[1] + ty] as [number, number]);
            if (!tipCursor) {
                tipCursor = drawInstance.current!.polygon(plotted)
                    .fill({ color: '#f89441', opacity: 0.15 })
                    .stroke({ color: '#f89441', width: 1.5, opacity: 0.8 })
                    .attr('style', 'pointer-events: none')
                    .front();
            } else {
                tipCursor.plot(plotted).front();
            }
        };

        const redrawPreview = () => {
            if (!previewPath || points.length < 1) return;
            // Direct ask ("it would be nice if the outline would be shown"): reuses
            // `computeLinePolygon` -- the SAME function a real ink Brush stroke's own polygon is
            // built from -- so the live preview is the actual swept tip envelope, not an
            // approximate thick round-cap line.
            const poly = computeLinePolygon(points, timestamps, previewOpts(), tipCacheRef);
            if (poly.length >= 3) previewPath.plot(poly);
        };

        const handleMouseDown = (e: MouseEvent) => {
            if (e.button !== 0 || isPanning) return;
            isDrawing = true;
            drawingArea.style.setProperty('pointer-events', 'none');
            t0 = Date.now();
            const startPt = getCoords(e);
            points = [startPt];
            timestamps = [0];
            // Same "filteredPt starts at the true mousedown position" reasoning
            // `useLineBrushDrawing.ts`'s own jitterState init uses -- the stroke's start is never
            // itself lagged/smoothed away.
            jitterState.filteredPt = startPt;
            jitterState.lastFilterTime = t0;
            if (!previewPath) {
                previewPath = drawInstance.current!.polygon([startPt])
                    .fill({ color: '#f89441', opacity: 0.35 })
                    .stroke({ color: '#f89441', width: 1.5, opacity: 0.9 })
                    .attr('style', 'pointer-events: none')
                    .front();
            }
        };

        const handleMouseMove = (e: MouseEvent) => {
            const rawPt = getCoords(e);
            // Direct ask ("we want the tip size to be shown"): the tip cursor ALWAYS follows the
            // true raw mouse position (never the jitter-filtered one), same reasoning
            // `useLineBrushDrawing.ts`'s own `tipPreviewCursor` uses -- it's an aiming reticle
            // showing where the tip currently is, not part of the captured/smoothed stroke data.
            redrawTipCursor(rawPt);
            if (!isDrawing) return;
            const jitterFilterMs = linePenOptionsRef.current?.jitterFilterMs ?? 0;
            const pt = applyJitterFilter(rawPt, jitterState, jitterFilterMs);
            const last = points[points.length - 1];
            if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) > minCaptureSvgDist()) {
                points.push(pt);
                timestamps.push(Date.now() - t0);
                redrawPreview();
            }
        };

        const finish = () => {
            if (!isDrawing) return;
            isDrawing = false;
            drawingArea.style.setProperty('pointer-events', 'auto');
            if (previewPath) { previewPath.remove(); previewPath = null; }
            if (points.length >= 2) {
                // Same fidelity-preserving simplification pass the real Brush tool runs on
                // release, against the SAME Height Brush `linePenOptions` -- only its `points` are
                // used here (`finalScales` is an ink-width curve, meaningless for a height
                // centerline).
                const opts = linePenOptionsRef.current;
                const { points: simplified } = simplifyStrokeForFidelity(
                    points, timestamps, opts, opts?.shapeAngleToleranceDeg ?? 0,
                );
                onCommitStrokeRef.current(simplified.length >= 2 ? simplified : points);
            }
            points = [];
            timestamps = [];
        };

        const handleMouseUp = () => finish();
        const handleMouseLeaveWindow = () => { if (tipCursor) { tipCursor.remove(); tipCursor = null; } };
        // A stroke abandoned by leaving the canvas mid-drag still commits what was captured so
        // far, matching this codebase's general "never silently discard in-progress work" bias --
        // simpler than adding a separate cancel path for one edge case.
        drawingArea.addEventListener('mousedown', handleMouseDown);
        drawingArea.addEventListener('mouseleave', handleMouseLeaveWindow);
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);

        return () => {
            drawingArea.removeEventListener('mousedown', handleMouseDown);
            drawingArea.removeEventListener('mouseleave', handleMouseLeaveWindow);
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
            if (previewPath) previewPath.remove();
            if (tipCursor) tipCursor.remove();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- onCommitStroke/linePenOptionsRef
        // deliberately excluded, see the ref-mirror fix's own doc comment above.
    }, [shapeType, isPanning, drawingAreaRef, drawInstance, linePenOptionsRef]);
}
