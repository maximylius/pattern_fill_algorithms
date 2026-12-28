import React, { useCallback, useLayoutEffect, useRef } from 'react';
import {
    GRID_LEVEL_RATIO,
    currentGridLevelIndex,
    gridLevelWidth,
    gridLevelZoomRange,
} from './svg_grid';
import { ZOOM_MIN, ZOOM_MAX } from '../ZoomTools/zoomBounds';
import { useEditorStore } from '../../../stores/editorStore';

/**
 * Replacement for svg_grid.tsx's SVG <pattern>-based background grid, built as a plain Canvas 2D
 * overlay instead. See CHANGELOG for the full investigation this replaces: the SVG <pattern>-fill
 * approach hit a still-unexplained browser rendering bug (wobbly/blocky dots after a wide zoom
 * sweep + a reposition of the referencing <rect>) that survived every fix attempted at the SVG
 * level. Rather than keep patching around an opaque browser optimization we don't control, this
 * draws the grid with direct canvas primitives -- no <pattern> raster cache, no SVG geometry-
 * attribute quirks, and (a first DOM-based version of this file proved out this specific point
 * live: ~13,000 dot-sub-elements took 1.8-4.4s to mount, an unacceptable stall on every level
 * transition) no per-frame DOM node churn at all. A canvas redraw of a few thousand primitives is
 * comfortably cheap for any modern browser -- this is the same technique real map/canvas tools use
 * for exactly this kind of large repeated-shape background.
 *
 * PRECISION NOTE: every dot's screen position is computed FRESH each redraw directly from the
 * current `zoom`/`viewBoxCenter` (plain JS doubles, computed independently each time -- never
 * chained from a previous frame's already-computed value), so there's no equivalent of the old
 * `panAnchor` "coarse re-snap" mechanism needed at all: canvas redraws are cheap enough that we
 * can simply recompute which grid cells are visible from scratch every time, sidestepping the
 * unbounded-coordinate-magnitude class of problem entirely rather than working around it.
 *
 * All the animated-size/color math is ported from svg_grid.tsx's CSS `calc(log()/pow()/clamp())`
 * expressions into plain `Math.log`/`Math.pow` -- the SAME formulas, just evaluated in JS instead
 * of relying on this browser's (repeatedly-buggy, this session found) CSS math-function support.
 */

const FINE_STROKE_RGB: [number, number, number] = [204, 204, 204];
const MAJOR_STROKE_RGB: [number, number, number] = [136, 136, 136];
const GRID_COLOR_SCHEMES: [[number, number, number], [number, number, number]][] = [
    [FINE_STROKE_RGB, MAJOR_STROKE_RGB],
    [[244, 130, 130], [178, 34, 34]],   // reds
    [[130, 170, 244], [30, 80, 180]],   // blues
    [[140, 220, 140], [40, 130, 40]],   // greens
];

// How generously drawing overshoots the current viewport (ROADMAP: "the zoom-grid overlay needs
// to be 30% wider... it can be fixed by setting MARGIN_HALF_MULTIPLIER = 2.4" -- width detection
// was underestimating vs. height; raised per that direct fix rather than re-deriving the root
// cause of the width/height asymmetry).
const MARGIN_HALF_MULTIPLIER = 2.4;

function clamp01(x: number): number {
    return x < 0 ? 0 : x > 1 ? 1 : x;
}

function mixColor(a: [number, number, number], b: [number, number, number], t: number): string {
    const r = a[0] * t + b[0] * (1 - t);
    const g = a[1] * t + b[1] * (1 - t);
    const bl = a[2] * t + b[2] * (1 - t);
    return `rgb(${r}, ${g}, ${bl})`;
}

interface RoleVisuals {
    dotSize: number;
    dotColor: string;
    plusDashWidth: number;
    plusArmLen: number;
}

/** Direct JS port of svg_grid.tsx's per-role size/color/plus formulas (see that file's own
 *  extensive BUG FIX comments for why each curve is shaped the way it is) -- same math, evaluated
 *  as plain numbers instead of CSS calc() strings. */
function computeRoleVisuals(
    zoom: number, w: number, role: 'fine' | 'major', fineMaxZoom: number,
    globalRamp: number, ownColor: [number, number, number], otherColor: [number, number, number],
): RoleVisuals {
    const baseDotSize = w * (role === 'fine' ? 0.03 : 0.045);
    let sizeFactor = 1;
    let colorFactor = 1;
    if (isFinite(fineMaxZoom)) {
        const logLevelMin = Math.log(fineMaxZoom / GRID_LEVEL_RATIO);
        const logRatio = Math.log(GRID_LEVEL_RATIO);
        const fraction = (Math.log(zoom) - logLevelMin) / logRatio;
        const sizeRamp = clamp01(fraction / 0.6);
        sizeFactor = role === 'fine' ? Math.pow(sizeRamp, 5) : clamp01(1 - fraction);
        colorFactor = role === 'fine'
            ? Math.min(clamp01(fraction / 0.3), clamp01((1 - fraction) / 0.6))
            : Math.max(0.5, clamp01(1 - fraction));
    }
    const dotSize = baseDotSize * sizeFactor;
    const dotColor = mixColor(ownColor, otherColor, colorFactor);
    const plusLenFactor = 0.0625 + 0.9375 * Math.pow(globalRamp, 6);
    return { dotSize, dotColor, plusDashWidth: dotSize / 8, plusArmLen: (w / 4) * plusLenFactor };
}

// ROADMAP ("when snap to grid is active the snap grid shall be shown -- reuse the other
// background grid logic, or even just integrate it in there"): a plain uniform grid of lines at
// the active snap spacing, drawn by this same overlay (shares its canvas, redraw scheduling, and
// margin-overshoot convention) rather than a second component -- distinct visual language (solid
// blue lines, not the decorative dot/plus grid's fading dots) since it communicates something
// different (exactly where new points will land, not just scale). Capped at MAX_SNAP_GRID_LINES
// per axis so a degenerate tiny spacing at a wide-open zoom can't iterate into the tens of
// thousands -- silently skips drawing rather than freezing the redraw, since this is a real
// (if unlikely) user-controlled input, not a fixed internal constant.
const MAX_SNAP_GRID_LINES = 400;

function drawSnapGrid(
    ctx: CanvasRenderingContext2D, spacing: number, origin: { x: number; y: number },
    viewBoxCenter: { x: number; y: number },
    scale: number, cx: number, cy: number, rectWidth: number, rectHeight: number,
) {
    if (spacing <= 0) return;
    // BUG FIX ("the leftmost and rightmost vertical grid lines is missing, the cells on the side
    // are thus double wide"): this used to derive iMin/iMax/jMin/jMax from a single SQUARE
    // `vbSize`-based half-world margin, shared identically between the x and y axes. But the
    // container is essentially never square (canvas width and height differ, often by a lot), and
    // `scale = min(rect.width, rect.height) / vbSize` means whichever axis is LONGER extends
    // further in world-space than `vbSize/2` alone covers -- the old 1.6x overshoot multiplier was
    // a guess at covering that gap, generous enough for a moderate aspect ratio but not a
    // guarantee for a wide/short (or narrow/tall) canvas, so the true edge column's line could
    // legitimately fall just outside the computed range and never get drawn. Fixed by computing
    // each axis's own half-world extent directly from that axis's REAL pixel dimension (the exact
    // inverse of the `screenX = (worldX - viewBoxCenter.x) * scale + cx` transform below, at
    // screenX=0 and screenX=rectWidth) instead of a shared square guess -- provably covers the
    // real visible canvas on both axes, independent of aspect ratio, with the same margin
    // multiplier layered on top for parity with the decorative dot/plus grid's own overshoot.
    const halfWorldX = (rectWidth / scale / 2) * MARGIN_HALF_MULTIPLIER;
    const halfWorldY = (rectHeight / scale / 2) * MARGIN_HALF_MULTIPLIER;
    // Lines sit at `origin + i*spacing` (ROADMAP: "specify the anchor coordinate (origin of the
    // snap-to-grid grid)") -- shift the visible-range math by `origin` before dividing into grid
    // steps, same idea as `snapPointToGrid`'s own origin-relative rounding.
    const iMin = Math.floor((viewBoxCenter.x - halfWorldX - origin.x) / spacing);
    const iMax = Math.ceil((viewBoxCenter.x + halfWorldX - origin.x) / spacing);
    const jMin = Math.floor((viewBoxCenter.y - halfWorldY - origin.y) / spacing);
    const jMax = Math.ceil((viewBoxCenter.y + halfWorldY - origin.y) / spacing);
    if (iMax - iMin > MAX_SNAP_GRID_LINES || jMax - jMin > MAX_SNAP_GRID_LINES) return;

    // BUG FIX ("the shapes that snap to the grid are a tiny bit offset to the north-west of the
    // grid"): the `Math.round(...) + 0.5` here targets the CENTER of a device pixel for crisp,
    // non-blurry 1px canvas strokes -- a common canvas technique, but it deliberately shifts the
    // drawn line's visual position by up to half a device pixel away from its true mathematical
    // coordinate. A snapped SHAPE (an SVG element, not this canvas) sits at the exact, un-nudged
    // coordinate `snapPointToGrid` computed -- so the two disagreed by that same half-pixel,
    // reading as the shape sitting "north-west" of its own grid line. Exact alignment with real
    // snapped content matters more here than this line's own crispness, so the pixel-center nudge
    // is dropped -- the line may anti-alias slightly softer at some zoom levels, but it now sits
    // exactly where snapped shapes actually land.
    ctx.strokeStyle = 'rgba(13,110,253,0.3)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = iMin; i <= iMax; i++) {
        const screenX = (origin.x + i * spacing - viewBoxCenter.x) * scale + cx;
        ctx.moveTo(screenX, 0);
        ctx.lineTo(screenX, rectHeight);
    }
    for (let j = jMin; j <= jMax; j++) {
        const screenY = (origin.y + j * spacing - viewBoxCenter.y) * scale + cy;
        ctx.moveTo(0, screenY);
        ctx.lineTo(rectWidth, screenY);
    }
    ctx.stroke();
}

function drawRole(
    ctx: CanvasRenderingContext2D, levelIndex: number, role: 'fine' | 'major',
    zoom: number, viewBoxCenter: { x: number; y: number }, scale: number,
    cx: number, cy: number, vbSize: number, fineMaxZoom: number, globalRamp: number,
    colorPair: [[number, number, number], [number, number, number]],
    origin: { x: number; y: number },
) {
    const w = gridLevelWidth(levelIndex);
    const [ownColor, otherColor] = role === 'fine' ? colorPair : [colorPair[1], colorPair[0]];
    const visuals = computeRoleVisuals(zoom, w, role, fineMaxZoom, globalRamp, ownColor, otherColor);
    if (visuals.dotSize <= 0 && visuals.plusArmLen <= 0) return;

    const halfWorld = (vbSize / 2) * MARGIN_HALF_MULTIPLIER;
    // ROADMAP ("decorative zoom grid automatically match the snap-grid's own origin once one is
    // set... but once its gone revert back to the original"): `origin` is `snapToGridOrigin` while
    // `snapToGrid` is on and a fresh `{x:0,y:0}` the instant it's off (computed by the caller every
    // redraw from the live store value, never frozen) -- same origin-relative range/position math
    // `drawSnapGrid` above already uses, just applied to the decorative dot/plus grid too.
    const iMin = Math.floor((viewBoxCenter.x - halfWorld - origin.x) / w);
    const iMax = Math.ceil((viewBoxCenter.x + halfWorld - origin.x) / w);
    const jMin = Math.floor((viewBoxCenter.y - halfWorld - origin.y) / w);
    const jMax = Math.ceil((viewBoxCenter.y + halfWorld - origin.y) / w);

    ctx.fillStyle = visuals.dotColor;
    const armLen = visuals.plusArmLen * scale;
    const dashW = visuals.plusDashWidth * scale;
    const radius = (visuals.dotSize / 2) * scale;
    for (let i = iMin; i <= iMax; i++) {
        const worldX = origin.x + i * w;
        const screenX = (worldX - viewBoxCenter.x) * scale + cx;
        for (let j = jMin; j <= jMax; j++) {
            const worldY = origin.y + j * w;
            const screenY = (worldY - viewBoxCenter.y) * scale + cy;
            if (armLen > 0.05 && dashW > 0.05) {
                ctx.fillRect(screenX - armLen, screenY - dashW / 2, armLen * 2, dashW);
                ctx.fillRect(screenX - dashW / 2, screenY - armLen, dashW, armLen * 2);
            }
            if (radius > 0.05) {
                ctx.beginPath();
                ctx.arc(screenX, screenY, radius, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }
}

interface CanvasGridOverlayProps {
    containerRef: React.RefObject<HTMLDivElement | null>;
    showGrid: boolean;
    colorScheme?: number;
}

// BUG FIX ("move that logic outside of P_Shapes"): `zoom`/`viewBoxCenter` used to be props passed
// down from P_Shapes.tsx's own `useEditorStore` subscriptions -- which meant keeping this
// overlay's redraw correct required P_Shapes ITSELF to stay subscribed to both and re-render its
// entire tree on every zoom-joystick tick AND every pan mousemove pixel (confirmed via a captured
// performance trace to be the actual ~200-300ms-per-frame cost, not this component's own canvas
// redraw). Subscribing directly here instead means only THIS small component re-renders/redraws.
export default function CanvasGridOverlay({ containerRef, showGrid, colorScheme = 0 }: CanvasGridOverlayProps) {
    const zoom = useEditorStore(s => s.zoom);
    const viewBoxCenter = useEditorStore(s => s.viewBoxCenter);
    const snapToGrid = useEditorStore(s => s.snapToGrid);
    const snapToGridSpacing = useEditorStore(s => s.snapToGridSpacing);
    const snapToGridOrigin = useEditorStore(s => s.snapToGridOrigin);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    // BUG FIX (verified live, real user impact: severe frame drops -- 6-28 dropped frames per
    // zoom-joystick tick, matched by a React "Maximum update depth exceeded" warning, both
    // reproducing consistently whenever the grid was shown and never when it was hidden): this
    // effect had NO dependency array, so it re-ran (full canvas redraw + a `getBoundingClientRect()`
    // call, which forces a synchronous layout) on EVERY render of this component, not just when
    // zoom/pan actually changed. Since a single zoom change triggers re-renders in several other
    // components subscribed to the same store value, this fired far more often than needed, each
    // time doing real synchronous work inside a `useLayoutEffect` (which blocks paint until it
    // completes) -- exactly the kind of thing that both drops frames and, at a high enough rate,
    // can trip React's own runaway-update heuristic. Fixed with an explicit dependency array so
    // this only re-runs when something it actually needs has changed.
    const redraw = useCallback(() => {
        const container = containerRef.current;
        const canvas = canvasRef.current;
        if ((!showGrid && !snapToGrid) || !container || !canvas) return;

        const rect = container.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        const pxW = Math.max(1, Math.round(rect.width * dpr));
        const pxH = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== pxW) canvas.width = pxW;
        if (canvas.height !== pxH) canvas.height = pxH;
        canvas.style.width = `${rect.width}px`;
        canvas.style.height = `${rect.height}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, rect.width, rect.height);

        const vbSize = 10000 / zoom;
        // Matches the SVG viewBox's own default preserveAspectRatio="xMidYMid meet" behavior --
        // uniform scale to fit entirely within the container, centered.
        const scale = Math.min(rect.width, rect.height) / vbSize;
        const cx = rect.width / 2;
        const cy = rect.height / 2;

        if (showGrid) {
            const currentLevelIndex = currentGridLevelIndex(zoom);
            const majorLevelIndex = Math.max(0, currentLevelIndex - 1);
            const fineMaxZoom = gridLevelZoomRange(currentLevelIndex).max;
            // REVERT: briefly tried removing ZOOM_MAX as an upper clamp entirely (letting this
            // ramp grow unclamped past 1) -- reverted, see zoomBounds.ts's own comment for why (a
            // real browser SVG rendering limit around zoom=1e10-1e11). ZOOM_MAX is a real ceiling
            // again (raised to 1e9), so `zoom` can never actually exceed it and this is back to a
            // plain 0-1 ramp between the two bounds.
            const globalRamp = clamp01(
                (Math.log(zoom) - Math.log(ZOOM_MIN)) / (Math.log(ZOOM_MAX) - Math.log(ZOOM_MIN)),
            );
            const colorPair = GRID_COLOR_SCHEMES[((colorScheme % GRID_COLOR_SCHEMES.length) + GRID_COLOR_SCHEMES.length) % GRID_COLOR_SCHEMES.length];
            // ROADMAP (answered "Yes, but revert once snap-to-grid is off again"): the decorative
            // grid's own origin follows snapToGridOrigin only while snapToGrid is actually on --
            // recomputed fresh every redraw (this callback's own dependency array already includes
            // `snapToGrid`/`snapToGridOrigin.x`/`.y`), so turning snap-to-grid off makes this fall
            // straight back to its true default {x:0,y:0} on the very next redraw, not a frozen
            // last-known value.
            const decorativeOrigin = snapToGrid ? snapToGridOrigin : { x: 0, y: 0 };

            // Major role painted first, fine role second/on top -- "larger grid rendered in front
            // of smaller grid" (matches svg_grid.tsx's own documented rationale).
            if (majorLevelIndex !== currentLevelIndex) {
                drawRole(ctx, majorLevelIndex, 'major', zoom, viewBoxCenter, scale, cx, cy, vbSize, fineMaxZoom, globalRamp, colorPair, decorativeOrigin);
            }
            drawRole(ctx, currentLevelIndex, 'fine', zoom, viewBoxCenter, scale, cx, cy, vbSize, fineMaxZoom, globalRamp, colorPair, decorativeOrigin);
        }

        // ROADMAP ("when snap to grid is active the snap grid shall be shown"): independent of
        // the decorative grid above -- draws (or doesn't) based purely on `snapToGrid`, so it
        // shows correctly whether or not "Show Grid" is also on.
        if (snapToGrid) {
            drawSnapGrid(ctx, snapToGridSpacing, snapToGridOrigin, viewBoxCenter, scale, cx, cy, rect.width, rect.height);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- viewBoxCenter.x/y (primitives)
        // used deliberately instead of the `viewBoxCenter` object itself, in case that object
        // isn't referentially stable across unrelated store updates (would defeat the whole point
        // of this dependency array if it were).
    }, [containerRef, showGrid, snapToGrid, snapToGridSpacing, snapToGridOrigin.x, snapToGridOrigin.y, zoom, viewBoxCenter.x, viewBoxCenter.y, colorScheme]);

    // BUG FIX ("the background grid appears only when the zoom is changed for the first time or
    // the user pans for the first time"): on a fresh mount, `containerRef.current` (the drawing
    // area's own ref, owned by the PARENT and passed down as a prop) is occasionally still null
    // at the exact moment this component's OWN layout effects run -- confirmed live via logging
    // (the parent's ref was already attached by the time the parent's own effect ran, but this
    // child's layout effect saw it as null slightly earlier in the same commit). Since
    // `containerRef` is a stable ref OBJECT (its identity never changes even once `.current` gets
    // populated), neither effect's dependency array would ever naturally re-fire once the ref
    // became available -- the grid then only ever drew because an UNRELATED zoom/pan store update
    // happened to give `redraw` a new identity later, incidentally retrying both effects. Fixed by
    // having both effects retry via `requestAnimationFrame` until the container is actually
    // present, instead of silently giving up for the rest of this component's lifetime.
    useLayoutEffect(() => {
        if (containerRef.current) { redraw(); return; }
        let raf = requestAnimationFrame(function retry() {
            if (containerRef.current) redraw();
            else raf = requestAnimationFrame(retry);
        });
        return () => cancelAnimationFrame(raf);
    }, [redraw, containerRef]);

    // Container resize (e.g. side panel toggling) doesn't change zoom/viewBoxCenter, so the main
    // effect above wouldn't otherwise catch it -- redraw on actual size changes too. Same
    // retry-until-available fix as the effect above, for the same reason.
    useLayoutEffect(() => {
        let observer: ResizeObserver | undefined;
        let raf: number | undefined;
        const attach = () => {
            const container = containerRef.current;
            if (!container || typeof ResizeObserver === 'undefined') {
                raf = requestAnimationFrame(attach);
                return;
            }
            observer = new ResizeObserver(() => redraw());
            observer.observe(container);
        };
        attach();
        return () => {
            observer?.disconnect();
            if (raf !== undefined) cancelAnimationFrame(raf);
        };
    }, [containerRef, redraw]);

    if (!showGrid && !snapToGrid) return null;
    return (
        <canvas
            ref={canvasRef}
            style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
        />
    );
}
