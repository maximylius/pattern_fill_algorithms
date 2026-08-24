import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditorStore } from '../../../stores/editorStore';
import type { ImageLayer, DetailMapParamState } from './useImageLayers';

interface Props {
    svgRef: SVGSVGElement;
    /** The active image layer being painted -- null (renders nothing) unless paint mode is on
     *  AND that layer has real pixels loaded. */
    layer: (ImageLayer & { id: string }) | null;
    onUpdateLayerProps: (layerId: string, props: Partial<ImageLayer>) => void;
}

const PARAM_FIELD = {
    blur: 'detailMapBlur',
    minArea: 'detailMapMinArea',
    simplify: 'detailMapSimplify',
} as const;

/** ROADMAP: Detail Map painted directly on the main canvas over the real image (not a small side
 *  preview -- per correction, that's what "a working version" needed to actually mean). Portaled
 *  into the same SVG root `SvgImageLayers.tsx` renders the real `<image>` into, positioned with
 *  the exact same x/y/width/height/rotation as that real image so the tinted overlay sits exactly
 *  on top of it. Panning and image drag/resize/rotate/skew are disabled elsewhere
 *  (`usePanZoom.ts`/`SvgImageLayers.tsx`, both gated on `editorStore.isPaintingDetailMap`) while
 *  this is active, so a stroke can't accidentally move the canvas or the image out from under it.
 *
 *  ROADMAP "multi-parameter detail maps": paints whichever map `editorStore.detailMapActiveParam`
 *  currently selects -- the overall/default map, or one of the per-parameter maps. A per-parameter
 *  map that's still `synced` reads through the overall map directly (no independent buffer exists
 *  yet); the first stroke on it clones the overall map's current pixels into its own buffer and
 *  flips `synced` to false (see `sourceUrl`/the mousedown handler below) so it stops tracking the
 *  overall map from that point on. Re-syncing (discarding the divergence) is a DetailMapPanel.tsx
 *  control, not this component's concern -- it just resets that param's state back to
 *  `{ map: null, synced: true }`, which this component picks back up automatically since its
 *  buffer-load effect depends on the resolved `sourceUrl`.
 *
 *  KNOWN LIMITATION (MVP): the world-to-image-pixel coordinate mapping accounts for position,
 *  scale, and rotation, but NOT skew (`layer.skewX`/`skewY`) -- painting on a skewed image will be
 *  slightly offset near the edges. Skew is rarely combined with active painting in practice
 *  (skewY especially is a rarely-touched slider-only value); a real fix would need to invert the
 *  combined skewX+skewY matrix, not just rotation, left for a follow-up if it turns out to matter. */
export default function DetailMapCanvasOverlay({ svgRef, layer, onUpdateLayerProps }: Props) {
    const brush = useEditorStore(s => s.detailMapBrush);
    const activeParam = useEditorStore(s => s.detailMapActiveParam);
    const bufferRef = useRef<Uint8ClampedArray | null>(null);
    const dimsRef = useRef({ w: 0, h: 0 });
    const paintingRef = useRef(false);
    const rafPendingRef = useRef(false);
    const [overlayHref, setOverlayHref] = useState<string | null>(null);
    const [isPointerDown, setIsPointerDown] = useState(false);
    // ROADMAP: "the brush for the detail map shall appear as a circle of the size of its effect
    // (or whatever shape it has)" -- cursor-following indicator, in the SAME pre-rotation local
    // frame the paint overlay itself lives in (so it stays visually aligned if the image is
    // rotated). Throttled via rAF (same pattern as scheduleRedraw below) rather than a React
    // state update on every raw mousemove, to keep a fast mouse from over-rendering.
    const [cursorLocal, setCursorLocal] = useState<{ x: number; y: number } | null>(null);
    const cursorRafPendingRef = useRef(false);
    const pendingCursorRef = useRef<{ x: number; y: number } | null>(null);

    const naturalW = layer?.pixels?.width ?? 0;
    const naturalH = layer?.pixels?.height ?? 0;

    const paramState: DetailMapParamState | null =
        layer && activeParam !== 'overall' ? layer[PARAM_FIELD[activeParam]] : null;
    const isDiverged = !!paramState && !paramState.synced;
    // Still-synced per-parameter maps read straight through the overall map -- no independent
    // buffer exists for them yet.
    const sourceUrl = isDiverged ? paramState!.map : (layer?.detailMapOverall ?? null);

    // Load (or re-init) the paint buffer whenever the active layer/param/its source changes.
    useEffect(() => {
        if (!layer || !naturalW || !naturalH) { bufferRef.current = null; setOverlayHref(null); return; }
        dimsRef.current = { w: naturalW, h: naturalH };
        if (sourceUrl) {
            const img = new Image();
            img.onload = () => {
                const off = document.createElement('canvas');
                off.width = naturalW; off.height = naturalH;
                const ctx = off.getContext('2d')!;
                ctx.drawImage(img, 0, 0, naturalW, naturalH);
                const data = ctx.getImageData(0, 0, naturalW, naturalH).data;
                const buf = new Uint8ClampedArray(naturalW * naturalH);
                for (let i = 0; i < buf.length; i++) buf[i] = data[i * 4];
                bufferRef.current = buf;
                redrawOverlay();
            };
            img.src = sourceUrl;
        } else {
            bufferRef.current = new Uint8ClampedArray(naturalW * naturalH).fill(128);
            redrawOverlay();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-init on layer identity/size/source change
    }, [layer?.id, naturalW, naturalH, activeParam, sourceUrl]);

    const redrawOverlay = () => {
        const buf = bufferRef.current;
        if (!buf || !naturalW || !naturalH) return;
        const off = document.createElement('canvas');
        off.width = naturalW; off.height = naturalH;
        const ctx = off.getContext('2d')!;
        const img = ctx.createImageData(naturalW, naturalH);
        for (let i = 0; i < buf.length; i++) {
            const v = buf[i];
            const t = (v - 128) / 128; // -1..1
            const idx = i * 4;
            // ROADMAP: "the detail map shall have a default color of white" -- neutral (t=0) is
            // now a visible white tint rather than fully transparent, so the overlay confirms
            // it's active even before anything's painted; painted pixels blend from white toward
            // blue (detail) or red (smooth) as they move away from neutral. Alpha stays constant
            // (opacity is a separate, layer-level multiplier applied where this is rendered) --
            // only the color itself carries the detail/smooth signal now.
            if (t >= 0) {
                img.data[idx] = Math.round(255 - t * (255 - 40));
                img.data[idx + 1] = Math.round(255 - t * (255 - 90));
                img.data[idx + 2] = Math.round(255 - t * (255 - 220));
            } else {
                const s = -t;
                img.data[idx] = Math.round(255 - s * (255 - 220));
                img.data[idx + 1] = Math.round(255 - s * (255 - 60));
                img.data[idx + 2] = Math.round(255 - s * (255 - 40));
            }
            img.data[idx + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        setOverlayHref(off.toDataURL('image/png'));
    };

    const scheduleRedraw = () => {
        if (rafPendingRef.current) return;
        rafPendingRef.current = true;
        requestAnimationFrame(() => { rafPendingRef.current = false; redrawOverlay(); });
    };

    /** World point -> the pre-rotation "local" frame the paint overlay's own `<g transform=rotate>`
     *  lives in (i.e. undoes rotation only, matches layer.svgX/Y/W/H directly). Shared by
     *  worldToImageFrac (which goes one step further into image-pixel fractions) and the cursor
     *  indicator (which needs to stay in this frame so it rotates along with the image, same as
     *  the tint overlay and hit-rect do). */
    const worldToLocal = (worldX: number, worldY: number): { x: number; y: number } | null => {
        if (!layer) return null;
        const cx = layer.svgX + layer.svgW / 2, cy = layer.svgY + layer.svgH / 2;
        let x = worldX, y = worldY;
        if (layer.rotation) {
            const rad = (-layer.rotation * Math.PI) / 180;
            const dx = x - cx, dy = y - cy;
            x = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
            y = cy + dx * Math.sin(rad) + dy * Math.cos(rad);
        }
        return { x, y };
    };

    const worldToImageFrac = (worldX: number, worldY: number): { fx: number; fy: number } | null => {
        if (!layer) return null;
        const local = worldToLocal(worldX, worldY);
        if (!local) return null;
        return { fx: (local.x - layer.svgX) / layer.svgW, fy: (local.y - layer.svgY) / layer.svgH };
    };

    const stampAt = (worldX: number, worldY: number) => {
        const buf = bufferRef.current;
        if (!buf || !layer) return;
        const frac = worldToImageFrac(worldX, worldY);
        if (!frac) return;
        const cx = frac.fx * naturalW, cy = frac.fy * naturalH;
        // brush.size is defined directly as a radius in real image-pixel units (DetailMapPanel.tsx:
        // min 1, max half the image's longer side) -- used as-is here, no world<->pixel conversion.
        const r = brush.size;
        // 'neutral' (ROADMAP: third paint color) repaints back toward the unpainted midpoint
        // instead of toward either extreme.
        const target = brush.direction === 'detail' ? 0 : brush.direction === 'smooth' ? 255 : 128;
        const minX = Math.max(0, Math.floor(cx - r)), maxX = Math.min(naturalW - 1, Math.ceil(cx + r));
        const minY = Math.max(0, Math.floor(cy - r)), maxY = Math.min(naturalH - 1, Math.ceil(cy + r));
        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
                const dx = x - cx, dy = y - cy;
                let dist: number;
                if (brush.shape === 'circle') dist = Math.sqrt(dx * dx + dy * dy) / r;
                else dist = Math.max(Math.abs(dx), Math.abs(dy)) / r;
                if (dist > 1) continue;
                const falloff = brush.fade <= 0 ? 1 : Math.max(0, 1 - dist / Math.max(1e-3, brush.fade));
                const idx = y * naturalW + x;
                buf[idx] = buf[idx] + (target - buf[idx]) * brush.intensity * falloff;
            }
        }
        scheduleRedraw();
    };

    /** Marks the currently-active per-parameter map as diverged from the overall map (a no-op if
     *  already diverged, or if painting the overall map itself). Called on the very first stroke
     *  of a paint gesture, before any pixels change, so DetailMapPanel.tsx's sync UI updates
     *  immediately rather than waiting for mouseup's commit(). The buffer itself doesn't need
     *  cloning here -- it's already loaded from the overall map's current pixels (see `sourceUrl`
     *  above), so painting into it in place already IS "diverge from a clone of the overall map". */
    const breakSyncIfNeeded = () => {
        if (!layer || activeParam === 'overall' || !paramState || !paramState.synced) return;
        onUpdateLayerProps(layer.id, { [PARAM_FIELD[activeParam]]: { ...paramState, synced: false } });
    };

    const commit = () => {
        const buf = bufferRef.current;
        if (!buf || !layer || !naturalW || !naturalH) return;
        const off = document.createElement('canvas');
        off.width = naturalW; off.height = naturalH;
        const ctx = off.getContext('2d')!;
        const img = ctx.createImageData(naturalW, naturalH);
        for (let i = 0; i < buf.length; i++) {
            const v = buf[i];
            img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        const dataUrl = off.toDataURL('image/png');
        if (activeParam === 'overall') {
            onUpdateLayerProps(layer.id, { detailMapOverall: dataUrl });
        } else {
            onUpdateLayerProps(layer.id, { [PARAM_FIELD[activeParam]]: { map: dataUrl, synced: false } });
        }
    };

    const toWorld = (clientX: number, clientY: number) => {
        const ctm = svgRef.getScreenCTM();
        if (!ctm) return null;
        const pt = svgRef.createSVGPoint();
        pt.x = clientX; pt.y = clientY;
        return pt.matrixTransform(ctm.inverse());
    };

    useEffect(() => {
        if (!isPointerDown) return;
        const onMove = (e: MouseEvent) => {
            const w = toWorld(e.clientX, e.clientY);
            if (w) stampAt(w.x, w.y);
        };
        const onUp = () => { setIsPointerDown(false); paintingRef.current = false; redrawOverlay(); commit(); };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- brush/layer read fresh via refs/closures each mount of this effect (isPointerDown toggling remounts it)
    }, [isPointerDown]);

    const scheduleCursorUpdate = (pos: { x: number; y: number } | null) => {
        pendingCursorRef.current = pos;
        if (cursorRafPendingRef.current) return;
        cursorRafPendingRef.current = true;
        requestAnimationFrame(() => {
            cursorRafPendingRef.current = false;
            setCursorLocal(pendingCursorRef.current);
        });
    };

    if (!layer || !naturalW || !naturalH) return null;

    const cx = layer.svgX + layer.svgW / 2, cy = layer.svgY + layer.svgH / 2;
    const rotateTransform = layer.rotation ? `rotate(${layer.rotation} ${cx} ${cy})` : undefined;
    // brush.size is an image-pixel radius; layer.svgW spans naturalW image pixels, so this ratio
    // converts it back into the local (pre-rotation) world units the cursor indicator is drawn in.
    const cursorR = brush.size * (layer.svgW / naturalW);
    const opacity = layer.detailMapVisible ? (layer.detailMapOpacity ?? 0.5) : 0;

    return createPortal(
        <g transform={rotateTransform} className="detail-map-paint-overlay">
            {overlayHref && (
                <image
                    href={overlayHref}
                    x={layer.svgX} y={layer.svgY} width={layer.svgW} height={layer.svgH}
                    preserveAspectRatio="none"
                    style={{ pointerEvents: 'none', opacity }}
                />
            )}
            {/* Invisible hit target covering the same box -- painting works even where the tint is
                fully transparent (e.g. Show overlay off), which a visible-pixels-only hit test wouldn't. */}
            <rect
                x={layer.svgX} y={layer.svgY} width={layer.svgW} height={layer.svgH}
                fill="transparent"
                style={{ pointerEvents: 'all', cursor: 'none' }}
                onMouseDown={e => {
                    e.preventDefault(); e.stopPropagation();
                    paintingRef.current = true;
                    setIsPointerDown(true);
                    breakSyncIfNeeded();
                    const w = toWorld(e.clientX, e.clientY);
                    if (w) stampAt(w.x, w.y);
                }}
                onMouseMove={e => {
                    const w = toWorld(e.clientX, e.clientY);
                    const local = w ? worldToLocal(w.x, w.y) : null;
                    scheduleCursorUpdate(local);
                }}
                onMouseLeave={() => scheduleCursorUpdate(null)}
            />
            {/* ROADMAP: "the brush for the detail map shall appear as a circle of the size of its
                effect (or whatever shape it has)" -- cursor-following preview, sized/shaped to
                match what stampAt() will actually paint. Lives in the same rotated <g> as the hit
                rect so a square brush's edges stay aligned to the image, not the screen. */}
            {cursorLocal && (
                brush.shape === 'circle' ? (
                    <circle
                        cx={cursorLocal.x} cy={cursorLocal.y} r={cursorR}
                        fill="none" stroke="#fff" strokeWidth={Math.max(1, cursorR * 0.02)}
                        style={{ pointerEvents: 'none', mixBlendMode: 'difference' }}
                    />
                ) : (
                    <rect
                        x={cursorLocal.x - cursorR} y={cursorLocal.y - cursorR}
                        width={cursorR * 2} height={cursorR * 2}
                        fill="none" stroke="#fff" strokeWidth={Math.max(1, cursorR * 0.02)}
                        style={{ pointerEvents: 'none', mixBlendMode: 'difference' }}
                    />
                )
            )}
        </g>,
        svgRef
    );
}
