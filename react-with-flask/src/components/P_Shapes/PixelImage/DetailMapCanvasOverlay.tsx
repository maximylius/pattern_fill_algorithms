import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditorStore } from '../../../stores/editorStore';
import type { ImageLayer } from './useImageLayers';

interface Props {
    svgRef: SVGSVGElement;
    /** The active image layer being painted -- null (renders nothing) unless paint mode is on
     *  AND that layer has real pixels loaded. */
    layer: (ImageLayer & { id: string }) | null;
    onCommit: (layerId: string, dataUrl: string) => void;
}

/** ROADMAP: Detail Map painted directly on the main canvas over the real image (not a small side
 *  preview -- per correction, that's what "a working version" needed to actually mean). Portaled
 *  into the same SVG root `SvgImageLayers.tsx` renders the real `<image>` into, positioned with
 *  the exact same x/y/width/height/rotation as that real image so the tinted overlay sits exactly
 *  on top of it. Panning and image drag/resize/rotate/skew are disabled elsewhere
 *  (`usePanZoom.ts`/`SvgImageLayers.tsx`, both gated on `editorStore.isPaintingDetailMap`) while
 *  this is active, so a stroke can't accidentally move the canvas or the image out from under it.
 *
 *  KNOWN LIMITATION (MVP): the world-to-image-pixel coordinate mapping accounts for position,
 *  scale, and rotation, but NOT skew (`layer.skewX`/`skewY`) -- painting on a skewed image will be
 *  slightly offset near the edges. Skew is rarely combined with active painting in practice
 *  (skewY especially is a rarely-touched slider-only value); a real fix would need to invert the
 *  combined skewX+skewY matrix, not just rotation, left for a follow-up if it turns out to matter. */
export default function DetailMapCanvasOverlay({ svgRef, layer, onCommit }: Props) {
    const brush = useEditorStore(s => s.detailMapBrush);
    const bufferRef = useRef<Uint8ClampedArray | null>(null);
    const dimsRef = useRef({ w: 0, h: 0 });
    const paintingRef = useRef(false);
    const rafPendingRef = useRef(false);
    const [overlayHref, setOverlayHref] = useState<string | null>(null);
    const [isPointerDown, setIsPointerDown] = useState(false);

    const naturalW = layer?.pixels?.width ?? 0;
    const naturalH = layer?.pixels?.height ?? 0;

    // Load (or re-init) the paint buffer whenever the active layer identity/size changes.
    useEffect(() => {
        if (!layer || !naturalW || !naturalH) { bufferRef.current = null; setOverlayHref(null); return; }
        dimsRef.current = { w: naturalW, h: naturalH };
        if (layer.detailMap) {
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
            img.src = layer.detailMap;
        } else {
            bufferRef.current = new Uint8ClampedArray(naturalW * naturalH).fill(128);
            redrawOverlay();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-init on layer identity/size
    }, [layer?.id, naturalW, naturalH]);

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
            if (t >= 0) { img.data[idx] = 40; img.data[idx + 1] = 90; img.data[idx + 2] = 220; img.data[idx + 3] = Math.round(t * 180); }
            else        { img.data[idx] = 220; img.data[idx + 1] = 60; img.data[idx + 2] = 40; img.data[idx + 3] = Math.round(-t * 180); }
        }
        ctx.putImageData(img, 0, 0);
        setOverlayHref(off.toDataURL('image/png'));
    };

    const scheduleRedraw = () => {
        if (rafPendingRef.current) return;
        rafPendingRef.current = true;
        requestAnimationFrame(() => { rafPendingRef.current = false; redrawOverlay(); });
    };

    const worldToImageFrac = (worldX: number, worldY: number): { fx: number; fy: number } | null => {
        if (!layer) return null;
        const cx = layer.svgX + layer.svgW / 2, cy = layer.svgY + layer.svgH / 2;
        let x = worldX, y = worldY;
        if (layer.rotation) {
            const rad = (-layer.rotation * Math.PI) / 180;
            const dx = x - cx, dy = y - cy;
            x = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
            y = cy + dx * Math.sin(rad) + dy * Math.cos(rad);
        }
        return { fx: (x - layer.svgX) / layer.svgW, fy: (y - layer.svgY) / layer.svgH };
    };

    const stampAt = (worldX: number, worldY: number) => {
        const buf = bufferRef.current;
        if (!buf || !layer) return;
        const frac = worldToImageFrac(worldX, worldY);
        if (!frac) return;
        const cx = frac.fx * naturalW, cy = frac.fy * naturalH;
        // brush.size is defined directly as a radius in real image-pixel units (DetailMapPanel.tsx:
        // min 1, max half the image's longer side) -- used as-is here, no world<->pixel conversion.
        // Previously converted through a bogus svgW/naturalW ratio, which (since a layer's svgW is
        // usually far larger than its natural pixel width) shrank the effective radius drastically
        // -- the "400px is still very thin" bug.
        const r = brush.size;
        const target = brush.direction === 'detail' ? 0 : 255;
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
        onCommit(layer.id, off.toDataURL('image/png'));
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

    if (!layer || !naturalW || !naturalH) return null;

    const cx = layer.svgX + layer.svgW / 2, cy = layer.svgY + layer.svgH / 2;
    const rotateTransform = layer.rotation ? `rotate(${layer.rotation} ${cx} ${cy})` : undefined;

    return createPortal(
        <g transform={rotateTransform} className="detail-map-paint-overlay">
            {overlayHref && (
                <image
                    href={overlayHref}
                    x={layer.svgX} y={layer.svgY} width={layer.svgW} height={layer.svgH}
                    preserveAspectRatio="none"
                    style={{ pointerEvents: 'none', opacity: 0.9 }}
                />
            )}
            {/* Invisible hit target covering the same box -- painting works even where the tint is
                fully transparent (neutral areas), which a visible-pixels-only hit test wouldn't. */}
            <rect
                x={layer.svgX} y={layer.svgY} width={layer.svgW} height={layer.svgH}
                fill="transparent"
                style={{ pointerEvents: 'all', cursor: 'crosshair' }}
                onMouseDown={e => {
                    e.preventDefault(); e.stopPropagation();
                    paintingRef.current = true;
                    setIsPointerDown(true);
                    const w = toWorld(e.clientX, e.clientY);
                    if (w) stampAt(w.x, w.y);
                }}
            />
        </g>,
        svgRef
    );
}
