import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { useEditorStore } from '../../../stores/editorStore';
import type { GhostBounds } from '../VectorShape/useGhostPreviewOverlay';

/** Where the ghost preview is drawn while a Stamp/Draw gesture owns it: written straight to the ghost
 *  group's `transform` (no React state, so following the mouse never re-renders anything), and read
 *  by `CanvasViewSync` so a rebuilt ghost lands in the same spot instead of snapping to the camera.
 *  `sx`/`sy` are signed: a negative one mirrors the shape on that axis. */
export interface GhostOverride { cx: number; cy: number; sx: number; sy: number }

/** What the form's insert API takes for Draw: signed factors that fit the previewed shape's bounding
 *  box to the dragged box, applied as a one-off Scale step before the shape is regenerated. */
export interface DrawBoxInsert { fx: number; fy: number }
/** Returns a promise (Draw) that resolves once the shape has really been inserted: the final-size regeneration takes a moment, and the preview stays until then. */
export type SmartInsertApi = (box?: DrawBoxInsert) => void | Promise<void>;

interface Args {
    /** Only the smart-shape form's insert methods other than Manual are gesture-driven. */
    active: boolean;
    method: 'manual' | 'draw' | 'stamp';
    lockProportions: boolean;
    /** Draw: negative scale on the axis the pointer moved against, so the shape flips with the drag direction. */
    mirror: boolean;
    drawInstance: RefObject<Svg | null>;
    drawingAreaRef: RefObject<HTMLDivElement | null>;
    ghostGroupRef: RefObject<SVGGElement | null>;
    ghostHandlesGroupRef: { current: SVGGElement | null };
    bboxRef: RefObject<GhostBounds | null>;
    ghostOverrideRef: { current: GhostOverride | null };
    /** Shared with `CanvasViewSync`, which re-applies it after every ghost rebuild (each rebuild creates a fresh `<g>`). */
    ghostHiddenRef: { current: boolean };
    /** Consumed (reset to null) by `insertSmartShape` the moment it uses it. */
    centerOverrideRef: { current: { x: number; y: number } | null };
    insertApiRef: { current: SmartInsertApi | null };
    isSpacePanArmed: boolean;
}

const MIN_DRAW_SCREEN_PX = 4;
const CLICK_SLOP_PX = 4;

/** Stamp (the outline follows the mouse, a clean click inserts it there) and Draw (drag a box from corner
 *  to opposite corner, the previewed shape is rescaled to it, and on release it is regenerated at its final
 *  position). Both reuse the ghost preview already built by the form: moving or rescaling it is just a
 *  transform on its `<g>`, so nothing is recalculated in the backend while the mouse moves.
 *
 *  The ghost is hidden whenever the gesture isn't using it: it would only sit at the camera centre, in the
 *  way of nothing the user is doing. Stamp shows it while the pointer is over the canvas, Draw only during a drag. */
export function useShapeInsertGestures({
    active, method, lockProportions, mirror, drawInstance, drawingAreaRef, ghostGroupRef, ghostHandlesGroupRef,
    bboxRef, ghostOverrideRef, ghostHiddenRef, centerOverrideRef, insertApiRef, isSpacePanArmed,
}: Args) {
    useEffect(() => {
        const area = drawingAreaRef.current;
        if (!area || !active || method === 'manual') return;

        const setVisible = (visible: boolean) => {
            ghostHiddenRef.current = !visible;
            const v = visible ? '' : 'hidden';
            const g = ghostGroupRef.current;
            if (g) g.style.visibility = v;
            const h = ghostHandlesGroupRef.current;
            if (h) h.style.visibility = v;
        };
        setVisible(false);
        if (isSpacePanArmed) return () => setVisible(true);

        const toWorld = (e: MouseEvent) => {
            const svgEl = drawInstance.current?.node as SVGSVGElement | undefined;
            const ctm = svgEl?.getScreenCTM();
            if (!svgEl || !ctm) return null;
            const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
            return { x: p.x, y: p.y, scale: Math.hypot(ctm.a, ctm.b) || 1 };
        };
        const place = (o: GhostOverride | null, visible = false) => {
            ghostOverrideRef.current = o;
            const g = ghostGroupRef.current;
            const bbox = bboxRef.current;
            if (!g || !bbox || !o) { setVisible(false); return; }
            const bcx = (bbox.minX + bbox.maxX) / 2, bcy = (bbox.minY + bbox.maxY) / 2;
            const t = `translate(${o.cx},${o.cy}) scale(${o.sx},${o.sy}) translate(${-bcx},${-bcy})`;
            g.setAttribute('transform', t);
            ghostHandlesGroupRef.current?.setAttribute('transform', t);
            setVisible(visible);
        };

        let raf = 0;
        let pending: (() => void) | null = null;
        const schedule = (fn: () => void) => {
            pending = fn;
            if (!raf) raf = requestAnimationFrame(() => { raf = 0; const f = pending; pending = null; f?.(); });
        };

        // ---- Draw -------------------------------------------------------------------------------
        let anchor: { x: number; y: number } | null = null;
        let lastBox: { cx: number; cy: number; fx: number; fy: number; wPx: number; hPx: number } | null = null;
        const boxFor = (cur: { x: number; y: number; scale: number }) => {
            const bbox = bboxRef.current;
            if (!anchor || !bbox) return null;
            const w0 = Math.max(1e-6, bbox.maxX - bbox.minX), h0 = Math.max(1e-6, bbox.maxY - bbox.minY);
            const dx = cur.x - anchor.x, dy = cur.y - anchor.y;
            const dirX = dx < 0 ? -1 : 1, dirY = dy < 0 ? -1 : 1;
            let fx = Math.abs(dx) / w0, fy = Math.abs(dy) / h0;
            // Locked: one uniform factor, the larger of the two so the shape reaches the pointer on its
            // longer side; the anchor corner stays put either way.
            if (lockProportions) { fx = fy = Math.max(fx, fy); }
            const w = w0 * fx, h = h0 * fy;
            // Signed factors flip the shape on the axes dragged against (the anchor corner stays put).
            return { cx: anchor.x + dirX * w / 2, cy: anchor.y + dirY * h / 2, fx: mirror ? dirX * fx : fx, fy: mirror ? dirY * fy : fy, wPx: w * cur.scale, hPx: h * cur.scale };
        };

        // mouseup is listened for on `window` (a drag can end outside the canvas), so only a press that
        // STARTED on the canvas may complete a gesture: a click on a panel or the toolbar must not stamp.
        let downInArea = false;
        let downClient = { x: 0, y: 0 };
        const onDown = (e: MouseEvent) => {
            if (e.button !== 0) return;
            downInArea = true;
            downClient = { x: e.clientX, y: e.clientY };
            if (method !== 'draw') return;
            const p = toWorld(e);
            if (!p) return;
            anchor = { x: p.x, y: p.y };
            lastBox = null;
        };
        const onMove = (e: MouseEvent) => {
            const p = toWorld(e);
            if (!p) return;
            if (method === 'stamp') {
                const sc = useEditorStore.getState().ghostExtraScale;
                schedule(() => place({ cx: p.x, cy: p.y, sx: sc, sy: sc }, true));
            } else if (anchor) {
                schedule(() => {
                    const b = boxFor(p);
                    if (!b) return;
                    lastBox = b;
                    place({ cx: b.cx, cy: b.cy, sx: b.fx || 1e-6, sy: b.fy || 1e-6 }, true);
                });
            }
        };
        const onLeave = (e: MouseEvent) => {
            if (method !== 'stamp') return;
            // Onto a panel: the window listener below shows the Manual-mode preview there instead.
            if ((e.relatedTarget as Element | null)?.closest?.('.floating-panel')) return;
            schedule(() => place(null));
        };
        const onUp = (e: MouseEvent) => {
            if (e.button !== 0 || !downInArea) return;
            downInArea = false;
            const p = toWorld(e);
            if (!p) return;
            if (method === 'stamp') {
                // A drag is the canvas being panned, not a stamp: only a clean click inserts.
                if (Math.hypot(e.clientX - downClient.x, e.clientY - downClient.y) > CLICK_SLOP_PX) return;
                centerOverrideRef.current = { x: p.x, y: p.y };
                insertApiRef.current?.();
                return;
            }
            if (!anchor) return;
            const b = boxFor(p) ?? lastBox;
            anchor = null;
            if (!b || Math.abs(b.wPx) < MIN_DRAW_SCREEN_PX || Math.abs(b.hPx) < MIN_DRAW_SCREEN_PX) { place(null); return; }
            centerOverrideRef.current = { x: b.cx, y: b.cy };
            const inserted = insertApiRef.current?.({ fx: b.fx, fy: b.fy });
            if (inserted && typeof (inserted as Promise<void>).then === 'function') {
                // The shape is regenerated at its final size first; hiding the preview now left a gap with neither the preview nor the shape. It stays at the
                // box until the insert has happened (at most a few seconds: a failed request must not leave it there).
                place({ cx: b.cx, cy: b.cy, sx: b.fx || 1e-6, sy: b.fy || 1e-6 }, true);
                const timeout = new Promise<void>(resolve => setTimeout(resolve, 6000));
                void Promise.race([inserted, timeout]).catch(() => { /* the form reports its own errors */ }).finally(() => place(null));
            } else place(null);
        };

        // While the pointer is over a panel (the Insert Shape panel, where the shape is being set up) the preview shows as it
        // does in Manual mode, at the camera centre, so the user sees what the shape will look like; back over the canvas
        // the gesture takes it over again.
        let overPanel = false;
        const onWindowMove = (e: MouseEvent) => {
            const inPanel = !!(e.target as Element | null)?.closest?.('.floating-panel');
            if (inPanel === overPanel || anchor) return;
            overPanel = inPanel;
            if (inPanel) {
                ghostOverrideRef.current = null;
                ghostGroupRef.current?.removeAttribute('transform');
                ghostHandlesGroupRef.current?.removeAttribute('transform');
                setVisible(true);
            } else {
                setVisible(false);
            }
        };

        area.addEventListener('mousedown', onDown);
        area.addEventListener('mousemove', onMove);
        window.addEventListener('mousemove', onWindowMove);
        area.addEventListener('mouseleave', onLeave);
        window.addEventListener('mouseup', onUp);
        return () => {
            area.removeEventListener('mousedown', onDown);
            area.removeEventListener('mousemove', onMove);
            window.removeEventListener('mousemove', onWindowMove);
            area.removeEventListener('mouseleave', onLeave);
            window.removeEventListener('mouseup', onUp);
            cancelAnimationFrame(raf);
            ghostOverrideRef.current = null;
            const g = ghostGroupRef.current;
            if (g) g.removeAttribute('transform');
            setVisible(true);
        };
    }, [active, method, lockProportions, mirror, isSpacePanArmed, drawInstance, drawingAreaRef, ghostGroupRef, ghostHandlesGroupRef, bboxRef, ghostOverrideRef, ghostHiddenRef, centerOverrideRef, insertApiRef]);
}
