import { useEffect, useRef } from 'react';
import { rasterizeSvgRegion, getLiveDrawingSvg, projectWorldRectToScreen, type WorldRect } from './svgLensSnapshot';
import { GLASS_BACKDROP_EVENT, type GlassScreenRect } from './glassZoom';
import { useEditorStore } from '../../../stores/editorStore';
import { getShapeBoundingBox } from '../VectorShape/shapeGeometry';
import { peekAndClearDrawFineRefresh, bboxNearFrame, peekAndClearBackdropAppearanceDirty } from './drawFineTrigger';
import type { ShapeId, ShapeRings } from '../../../types';

/** One shared full-viewport backdrop snapshot for all glass surfaces, two levels:
 *  - FINE: margin-buffered capture (`FINE_MARGIN`x viewport, same zoom); small pans/zooms reuse it.
 *  - COARSE: much wider capture (`COARSE_MARGIN`x) at the same pixel budget (lower detail per
 *    world unit); only needs to avoid showing a gap during a fast zoom-out.
 *
 *  Positioning is decoupled from content and re-projected every frame via the SVG's live CTM
 *  (`projectWorldRectToScreen`), so the image tracks pan/zoom even if its pixels are stale. Fine is
 *  preferred while it still covers the viewport, else coarse; never blank.
 *
 *  Mounted ONCE (P_Shapes.tsx). Broadcasts `--glass-backdrop*` custom properties on
 *  `documentElement`; glass surfaces read them with `background-attachment: fixed`. Custom
 *  properties (not React state) keep per-frame updates out of React re-renders. */

const RASTER_SCALE = 1;
// Large margin gives feDisplacementMap more backdrop to sample near the fine edge, so sub-pixel
// displacement doesn't hit empty space and show a white line at a chrome boundary.
const FINE_MARGIN = 2.2;
const COARSE_MARGIN = 7;
// Captures happen only on real triggers (pan/zoom drift, committed shape change, appearance
// change, bbox-near-frame selection/draw); a blind interval re-rasterized a static scene
// constantly. These backstops are just a long self-healing safety net.
const FINE_BACKSTOP_MS = 4000;
const COARSE_BACKSTOP_MS = 15000;
// Once the live viewport's center has drifted this fraction of a level's own half-margin away from
// its captured center, request a fresh capture for that level immediately.
const FINE_DRIFT_TRIGGER = 0.6;
const COARSE_DRIFT_TRIGGER = 0.6;

interface LevelState {
    url: string | null;
    worldRect: WorldRect | null;
    lastRun: number;
    inFlight: boolean;
}

// FINE-level history cache. Per-shape version token keyed by the `.rings` array REFERENCE
// (`ShapeRecord.updatedAt` isn't bumped on every mutation, so it can't be the key). Invariant:
// every mutation path replaces `.rings` with a new array via `.plot()` (never in-place), and
// CREATE_SHAPES redo re-passes the original instance, so the same rings/token returns on redo.
const shapeVersionTokens = new WeakMap<ShapeRings, number>();
let nextShapeVersionToken = 1;
function shapeVersionToken(rings: ShapeRings): number {
    let t = shapeVersionTokens.get(rings);
    if (t === undefined) {
        t = nextShapeVersionToken++;
        shapeVersionTokens.set(rings, t);
    }
    return t;
}

/** FINE-level cache key over every input the picture depends on (view, shape tokens/colors,
 *  selection/hover); a match means the exact picture was captured before. */
function buildFineHistoryKey(zoom: number, viewBoxCenter: { x: number; y: number }): string {
    const state = useEditorStore.getState();
    const shapeParts: string[] = [];
    for (const layerShapes of Object.values(state.shapesPerLayer)) {
        for (const [id, rec] of Object.entries(layerShapes)) {
            // Color edits (styleOverride/resolvedColors) leave rings untouched, so they must be in
            // the key or a stale-colored image would be restored.
            shapeParts.push(`${id}:${shapeVersionToken(rec.shapeInstance.rings)}:${JSON.stringify(rec.styleOverride)}:${JSON.stringify(rec.resolvedColors)}`);
        }
    }
    shapeParts.sort();
    const selectedIds = state.selectedShapeIds.map(([id]) => id).sort();
    return JSON.stringify({
        z: zoom,
        vx: viewBoxCenter.x, vy: viewBoxCenter.y,
        ww: window.innerWidth, wh: window.innerHeight,
        shapes: shapeParts, sel: selectedIds, hov: state.hoveredShapeId,
    });
}

interface FineHistoryEntry { key: string; worldRect: WorldRect; url: string; }
const FINE_HISTORY_SIZE = 5;


function computePaddedScreenRect(top: number, marginFactor: number): DOMRect {
    const vw = window.innerWidth, vh = window.innerHeight - top;
    const padW = vw * (marginFactor - 1) / 2, padH = vh * (marginFactor - 1) / 2;
    return new DOMRect(-padW, top - padH, vw + padW * 2, vh + padH * 2);
}

/** Does `worldRect` still contain the CURRENT viewport (tested in projected screen space)? */
function stillCovers(svg: SVGSVGElement, worldRect: WorldRect, top: number): boolean {
    const projected = projectWorldRectToScreen(svg, worldRect);
    if (!projected) return false;
    const vw = window.innerWidth, vh = window.innerHeight;
    const shrink = 0.05; // small inset so we refresh a touch before the edge is actually reached
    const insetX = projected.width * shrink, insetY = projected.height * shrink;
    return projected.left + insetX <= 0 && projected.top + insetY <= top
        && projected.right - insetX >= vw && projected.bottom - insetY >= vh;
}

export function GlassBackdropSync() {
    useEffect(() => {
        const fine: LevelState = { url: null, worldRect: null, lastRun: 0, inFlight: false };
        const coarse: LevelState = { url: null, worldRect: null, lastRun: 0, inFlight: false };
        let raf = 0;
        let cancelled = false;
        // Recent FINE captures, most-recently-used first; reused when the key matches.
        const fineHistory: FineHistoryEntry[] = [];
        const recordFineHistory = (key: string, worldRect: WorldRect, url: string) => {
            const existingIdx = fineHistory.findIndex(e => e.key === key);
            if (existingIdx !== -1) fineHistory.splice(existingIdx, 1);
            fineHistory.unshift({ key, worldRect, url });
            if (fineHistory.length > FINE_HISTORY_SIZE) fineHistory.length = FINE_HISTORY_SIZE;
        };

        // `shapesPerLayer` gets a new reference only on a committed change (not ghost/drag preview,
        // not selection). Drives BOTH levels; starts true to force the initial capture.
        let shapesDirty = true;
        // Selection/hover-proximity trigger drives FINE only (selection doesn't affect coarse).
        let fineOnlyDirty = false;
        const unsubShapes = useEditorStore.subscribe((state, prevState) => {
            if (state.shapesPerLayer !== prevState.shapesPerLayer) shapesDirty = true;
        });

        // Selection/hover changes refresh FINE only when an affected shape sits near the chrome frame.
        const findShapeBBox = (id: ShapeId | number): { minX: number; maxX: number; minY: number; maxY: number } | null => {
            const perLayer = useEditorStore.getState().shapesPerLayer;
            for (const layerShapes of Object.values(perLayer)) {
                const rec = layerShapes[id as ShapeId];
                if (rec) return getShapeBoundingBox(rec.shapeInstance);
            }
            return null;
        };
        const checkSelectionProximity = (ids: (ShapeId | number)[]) => {
            const svg = getLiveDrawingSvg();
            if (!svg) return;
            for (const id of ids) {
                if (id === -1 || id == null) continue;
                const bbox = findShapeBBox(id);
                if (bbox && bboxNearFrame(svg, bbox)) { fineOnlyDirty = true; return; }
            }
        };
        const unsubSelection = useEditorStore.subscribe((state, prevState) => {
            if (state.selectedShapeIds === prevState.selectedShapeIds && state.hoveredShapeId === prevState.hoveredShapeId) return;
            const changedIds = new Set<ShapeId | number>();
            for (const [id] of state.selectedShapeIds) changedIds.add(id);
            for (const [id] of prevState.selectedShapeIds) changedIds.add(id);
            changedIds.add(state.hoveredShapeId);
            changedIds.add(prevState.hoveredShapeId);
            checkSelectionProximity([...changedIds]);
        });
        // Panels update themselves via GLASS_BACKDROP_EVENT (dispatched below only on real motion).
        // Never read computed style here: a read right after a write forces a sync style flush
        // every frame. Chrome zoom comes from the in-memory `getChromeZoom()` instead.
        // The title bar's feDisplacementMap filter has no fast path and lags during motion, so
        // `glass-motion` on documentElement (see index.css) drops the distortion while moving.
        let lastProjected: { x: number; y: number; w: number; h: number } | null = null;
        // Custom-property writes invalidate style for all referencing elements even when the value
        // is unchanged, so writes are gated on actual change.
        let lastWrittenUrl: string | null = null;

        // The mouse-follow glint (`--mouse-x/-y`) is disabled by simply not writing them here;
        // glass.css defaults park it off-screen.

        const captureLevel = (level: LevelState, marginFactor: number, now: number, fineHistoryKey?: string) => {
            const svg = getLiveDrawingSvg();
            if (!svg) return;
            const navbar = document.querySelector('header .navbar') as HTMLElement | null;
            const top = navbar ? navbar.getBoundingClientRect().bottom : 0;
            const screenRect = computePaddedScreenRect(top, marginFactor);
            const w = Math.round(window.innerWidth * RASTER_SCALE);
            const h = Math.round((window.innerHeight - top) * RASTER_SCALE);
            if (w <= 0 || h <= 0) return;
            level.inFlight = true;
            level.lastRun = now;
            rasterizeSvgRegion(svg, screenRect, w, h)
                .then((res) => {
                    if (cancelled || !res) return;
                    level.url = res.url;
                    level.worldRect = res.worldRect;
                    if (fineHistoryKey) recordFineHistory(fineHistoryKey, res.worldRect, res.url);
                })
                .catch((err) => {
                    // Logged, not swallowed: failures (tainted-canvas SecurityError, Image load)
                    // otherwise leave no backdrop at all with no trace.
                    console.error('[glass backdrop] rasterizeSvgRegion failed', err);
                })
                .finally(() => { level.inFlight = false; });
        };

        const tick = (t: number) => {
            if (cancelled) return;
            const svg = getLiveDrawingSvg();
            const navbar = document.querySelector('header .navbar') as HTMLElement | null;
            const top = navbar ? navbar.getBoundingClientRect().bottom : 0;

            if (svg) {
                const fineDrifted = fine.worldRect ? !stillCovers(svg, {
                    x: fine.worldRect.x + fine.worldRect.w * (1 - FINE_DRIFT_TRIGGER) / 2,
                    y: fine.worldRect.y + fine.worldRect.h * (1 - FINE_DRIFT_TRIGGER) / 2,
                    w: fine.worldRect.w * FINE_DRIFT_TRIGGER,
                    h: fine.worldRect.h * FINE_DRIFT_TRIGGER,
                }, top) : true;
                const coarseDrifted = coarse.worldRect ? !stillCovers(svg, {
                    x: coarse.worldRect.x + coarse.worldRect.w * (1 - COARSE_DRIFT_TRIGGER) / 2,
                    y: coarse.worldRect.y + coarse.worldRect.h * (1 - COARSE_DRIFT_TRIGGER) / 2,
                    w: coarse.worldRect.w * COARSE_DRIFT_TRIGGER,
                    h: coarse.worldRect.h * COARSE_DRIFT_TRIGGER,
                }, top) : true;
                const drawDirty = peekAndClearDrawFineRefresh();
                // Layer-level appearance lives outside the store `shapesDirty` watches; drives BOTH levels.
                const appearanceDirty = peekAndClearBackdropAppearanceDirty();
                if (!fine.inFlight && (fineDrifted || shapesDirty || fineOnlyDirty || drawDirty || appearanceDirty || t - fine.lastRun > FINE_BACKSTOP_MS)) {
                    // Restore from history when the exact picture was captured before. Skipped when
                    // `appearanceDirty`: the key doesn't cover layer opacity/color, so a hit would
                    // restore a stale image.
                    const zoomNow = useEditorStore.getState().zoom;
                    const centerNow = useEditorStore.getState().viewBoxCenter;
                    const key = buildFineHistoryKey(zoomNow, centerNow);
                    const cached = !appearanceDirty && fineHistory.find(e => e.key === key);
                    if (cached) {
                        fine.url = cached.url;
                        fine.worldRect = cached.worldRect;
                        fine.lastRun = t;
                        recordFineHistory(cached.key, cached.worldRect, cached.url);
                    } else {
                        captureLevel(fine, FINE_MARGIN, t, key);
                    }
                }
                if (!coarse.inFlight && (coarseDrifted || shapesDirty || appearanceDirty || t - coarse.lastRun > COARSE_BACKSTOP_MS)) {
                    captureLevel(coarse, COARSE_MARGIN, t);
                }
                shapesDirty = false;
                fineOnlyDirty = false;

                const useFine = !!fine.worldRect && stillCovers(svg, fine.worldRect, top);
                const active = useFine ? fine : (coarse.worldRect ? coarse : fine);
                if (active.url && active.worldRect) {
                    const screen = projectWorldRectToScreen(svg, active.worldRect);
                    if (screen) {
                        // Compared against the last WRITTEN position so sub-threshold drift accumulates.
                        const EPS = 0.5;
                        const moved = !lastProjected
                            || Math.abs(screen.left - lastProjected.x) > EPS
                            || Math.abs(screen.top - lastProjected.y) > EPS
                            || Math.abs(screen.width - lastProjected.w) > EPS
                            || Math.abs(screen.height - lastProjected.h) > EPS;
                        const urlChanged = active.url !== lastWrittenUrl;

                        if (urlChanged) {
                            document.documentElement.style.setProperty('--glass-backdrop', `url(${active.url})`);
                            lastWrittenUrl = active.url;
                        }
                        if (moved) {
                            const s = document.documentElement.style;
                            s.setProperty('--glass-backdrop-pos-x', `${screen.left}px`);
                            s.setProperty('--glass-backdrop-pos-y', `${screen.top}px`);
                            s.setProperty('--glass-backdrop-size-w', `${screen.width}px`);
                            s.setProperty('--glass-backdrop-size-h', `${screen.height}px`);
                            lastProjected = { x: screen.left, y: screen.top, w: screen.width, h: screen.height };
                        }
                        // Motion keys on this frame's own delta, not the write-gated one.
                        document.documentElement.classList.toggle('glass-motion', moved);

                        // Chrome gets no pre-scale here (it would misalign the per-pixel
                        // refraction at edges); panels handle their own zoom (glassZoom.ts).
                        if (moved) {
                            window.dispatchEvent(new CustomEvent<GlassScreenRect>(GLASS_BACKDROP_EVENT, {
                                detail: { left: screen.left, top: screen.top, width: screen.width, height: screen.height },
                            }));
                        }
                    }
                }
            }
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => {
            cancelled = true;
            cancelAnimationFrame(raf);
            unsubShapes();
            unsubSelection();
        };
    }, []);
    return null;
}
