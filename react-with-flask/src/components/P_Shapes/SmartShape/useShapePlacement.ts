import { useEffect, useRef } from 'react';
import { useEditorStore } from '../../../stores/editorStore';

/** Where a shape that follows an image layer (Voronoi Pattern, Vein Network) lies on the canvas, in the terms its generator takes (`place_*` args): the canvas
 *  position of the generator's origin, the canvas units per unit of the shape, and the canvas centre of the preview (to notice later that the shape was moved). */
export interface ShapePlacement { place_x: number; place_y: number; place_scale: number; place_cx: number; place_cy: number }

const TOLERANCE = 1.5; // canvas units of drift that make a read of the image stale

/** The placement of the insert preview. The preview's bounding-box centre is put on `getInsertCenter()` (the middle of the view, or where it was frozen) plus
 *  the anchor offset, scaled by the ghost's extra scale `k` -- the same rule the insert uses (`centeringOffset`) -- so the generator's origin (the box centre) lies at
 *  `target - k * boxCentre`, where `boxCentre` is the raw bounding-box centre of the last result (0 until there is one; a refetch corrects the small difference).
 *
 *  `enabled`: the shape follows an image (it has `place_*` params and an `image_layer`), in insert mode. Then the preview is regenerated when the view moves the
 *  preview over another part of the image (pan, zoom, position / size following), so what it reads is always what lies under it. */
export function useShapePlacement(args: {
    enabled: boolean;
    getInsertCenter?: () => { x: number; y: number };
    ghostAnchorOffsetRef?: { current: { x: number; y: number } };
    refetch: () => void;
}) {
    const { enabled } = args;
    const boxCentre = useRef({ x: 0, y: 0 });
    const lastSent = useRef<ShapePlacement | null>(null);
    const latest = useRef(args);
    latest.current = args;

    const compute = (): ShapePlacement => {
        const a = latest.current;
        const store = useEditorStore.getState();
        const centre = a.getInsertCenter?.() ?? store.viewBoxCenter;
        const k = store.ghostExtraScale || 1;
        const ao = a.ghostAnchorOffsetRef?.current ?? { x: 0, y: 0 };
        const tx = centre.x + k * ao.x, ty = centre.y + k * ao.y;
        return { place_x: tx - k * boxCentre.current.x, place_y: ty - k * boxCentre.current.y, place_scale: k, place_cx: tx, place_cy: ty };
    };
    const drifted = (p: ShapePlacement, q: ShapePlacement | null) =>
        !q || Math.hypot(p.place_x - q.place_x, p.place_y - q.place_y) > TOLERANCE || Math.abs(p.place_scale - q.place_scale) > 0.01;

    /** The placement to send with the next request (remembered as what the shown preview was made with). */
    const forRequest = (): ShapePlacement => { const p = compute(); lastSent.current = p; return p; };
    /** A result arrived: remember its bounding-box centre; true when the placement it was made with is now off by more than the tolerance (the box centre moved). */
    const noteResult = (polygons: number[][][][]): boolean => {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const poly of polygons) for (const ring of poly) for (const [x, y] of ring) {
            if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
        if (!isFinite(minX)) return false;
        boxCentre.current = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
        return latest.current.enabled && drifted(compute(), lastSent.current);
    };

    // The preview moved over another part of the image: read it again (debounced; the camera is still moving).
    useEffect(() => {
        if (!enabled) return;
        let timer: number | null = null;
        const unsub = useEditorStore.subscribe((s, prev) => {
            if (s.viewBoxCenter === prev.viewBoxCenter && s.zoom === prev.zoom && s.ghostExtraScale === prev.ghostExtraScale) return;
            if (timer !== null) window.clearTimeout(timer);
            timer = window.setTimeout(() => { if (drifted(compute(), lastSent.current)) latest.current.refetch(); }, 400);
        });
        return () => { unsub(); if (timer !== null) window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads everything else through refs
    }, [enabled]);

    return { forRequest, noteResult, lastSent };
}
