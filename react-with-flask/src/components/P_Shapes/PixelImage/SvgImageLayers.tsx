import { createPortal } from 'react-dom';
import { useRef } from 'react';
import type { ImageLayer } from './useImageLayers';
import type { ImageLayerEntry } from '../LayerList/useUnifiedLayers';
import { useEditorStore } from '../../../stores/editorStore';

interface Props {
  svgRef: SVGSVGElement;
  layers: (ImageLayer | ImageLayerEntry)[];
  selectedId: string | null;
  isImageMode: boolean;
  onSelectLayer: (id: string) => void;
  onMoveLayer: (id: string, svgX: number, svgY: number) => void;
  /** ROADMAP: "dragging a bbox handle creates many individual undo actions -- collapse to one
   *  per whole drag." `onMoveLayer`/`onResizeLayer`/`onRotateLayer`/`onSkewLayer` above stay the
   *  LIVE per-mousemove-tick updates (no undo entry); each of these Commit variants fires exactly
   *  ONCE at drag end with the true pre-drag prev props (captured at mousedown) and the final
   *  values, so exactly one undo entry represents the whole drag. Optional so a caller not
   *  wired up yet degrades to "no undo entry at all for this drag" rather than a crash — still
   *  strictly better than "many entries," never worse. */
  onMoveLayerCommit?: (id: string, prevX: number, prevY: number, nextX: number, nextY: number) => void;
  onResizeLayerCommit?: (id: string, prev: { x: number; y: number; w: number; h: number }, next: { x: number; y: number; w: number; h: number }) => void;
  onRotateLayerCommit?: (id: string, prevRotation: number, nextRotation: number) => void;
  onSkewLayerCommit?: (id: string, prevSkewX: number, nextSkewX: number) => void;
  /** Corner-drag resize — called continuously during the drag with the new bbox. */
  onResizeLayer?: (id: string, svgX: number, svgY: number, svgW: number, svgH: number) => void;
  /** Rotate-handle drag — called continuously during the drag with the new rotation (degrees). */
  onRotateLayer?: (id: string, rotation: number) => void;
  /** Skew-handle drag (ROADMAP "parity with shapes") — called continuously with the new skewX
   *  (degrees). Horizontal-drag-only, same one-axis convention as the shape editor's own on-canvas
   *  skew handle (useTransformHandles.ts's 'skew' branch) — skewY stays slider-only in
   *  ImageLayerPanel, matching how shapes only expose skew_y via the props panel too. */
  onSkewLayer?: (id: string, skewX: number) => void;
}

type Corner = 'nw' | 'ne' | 'sw' | 'se';

/** Rotate point (px,py) by `deg` degrees around (cx,cy). */
function rotatePoint(px: number, py: number, cx: number, cy: number, deg: number): { x: number; y: number } {
  const rad = deg * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const dx = px - cx, dy = py - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

export default function SvgImageLayers({
  svgRef, layers, selectedId, isImageMode, onSelectLayer, onMoveLayer, onResizeLayer, onRotateLayer,
  onSkewLayer, onMoveLayerCommit, onResizeLayerCommit, onRotateLayerCommit, onSkewLayerCommit,
}: Props) {
  // ROADMAP: Detail Map painted directly on the main canvas -- image drag/resize/rotate/skew
  // handles must go inert while actively painting, or a stray drag mid-stroke would move/resize
  // the very image being painted on.
  const isPaintingDetailMap = useEditorStore(s => s.isPaintingDetailMap);
  // ROADMAP: "the handles have not symbols and stay in place... try to reuse the logic from the
  // shapes bbox" -- same `stickLen = 370 / zoom` convention BoundingBoxOverlay.tsx uses, a fixed
  // SCREEN-pixel offset (scales inversely with zoom so it's constant on screen) rather than the
  // old `layer.svgH * 0.12` (a fraction of the IMAGE's own size) -- for a large "fit to size"
  // image that fraction could be enormous in SVG-world units, pushing the rotate/skew handles
  // far outside the visible viewport entirely (confirmed live: rendered up in the browser's own
  // navbar, nowhere near the canvas -- not actually "stuck", just permanently off-screen and
  // never draggable).
  const zoom = useEditorStore(s => s.zoom);
  const stickLen = 370 / zoom;
  const dragRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const resizeRef = useRef<{
    id: string; corner: Corner; rotation: number;
    // Fixed opposite corner and drag-start corner, both in WORLD space at drag start.
    fixedWorld: { x: number; y: number };
  } | null>(null);
  const rotateRef = useRef<{ id: string; cx: number; cy: number; startAngle: number; startRotation: number } | null>(null);
  const skewRef = useRef<{ id: string; cx: number; cy: number } | null>(null);

  const toSvgPt = (clientX: number, clientY: number) => {
    const pt = svgRef.createSVGPoint();
    pt.x = clientX; pt.y = clientY;
    return pt.matrixTransform(svgRef.getScreenCTM()!.inverse());
  };

  const handleResizeMouseDown = (e: React.MouseEvent, layer: ImageLayer, corner: Corner) => {
    if (!onResizeLayer) return;
    e.preventDefault(); e.stopPropagation();
    const cx = layer.svgX + layer.svgW / 2, cy = layer.svgY + layer.svgH / 2;
    const rotation = layer.rotation ?? 0;
    // The opposite corner in LOCAL (unrotated) space stays fixed; rotate it into world space
    // once up front so the drag math below never needs to re-derive it mid-drag.
    const oppositeLocal = {
      x: corner.includes('w') ? layer.svgX + layer.svgW : layer.svgX,
      y: corner.includes('n') ? layer.svgY + layer.svgH : layer.svgY,
    };
    const fixedWorld = rotatePoint(oppositeLocal.x, oppositeLocal.y, cx, cy, rotation);
    const prevRect = { x: layer.svgX, y: layer.svgY, w: layer.svgW, h: layer.svgH };
    let lastRect = prevRect;
    resizeRef.current = { id: layer.id, corner, rotation, fixedWorld };

    const onMove = (ev: MouseEvent) => {
      const r = resizeRef.current;
      if (!r || !onResizeLayer) return;
      const worldPt = toSvgPt(ev.clientX, ev.clientY);
      // Un-rotate both the fixed corner and the live drag point around the fixed corner isn't
      // meaningful (rotation pivot is the shape's center, which moves as W/H change) — instead
      // un-rotate the drag point around the FIXED corner using the shape's rotation, which is
      // equivalent for computing the new axis-aligned local rect since the fixed corner doesn't
      // move under that same rotation.
      const localDrag = rotatePoint(worldPt.x, worldPt.y, r.fixedWorld.x, r.fixedWorld.y, -r.rotation);
      const x0 = Math.min(localDrag.x, r.fixedWorld.x);
      const x1 = Math.max(localDrag.x, r.fixedWorld.x);
      const y0 = Math.min(localDrag.y, r.fixedWorld.y);
      const y1 = Math.max(localDrag.y, r.fixedWorld.y);
      lastRect = { x: x0, y: y0, w: Math.max(x1 - x0, 1), h: Math.max(y1 - y0, 1) };
      onResizeLayer(r.id, lastRect.x, lastRect.y, lastRect.w, lastRect.h);
    };
    const onUp = () => {
      resizeRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (lastRect !== prevRect) onResizeLayerCommit?.(layer.id, prevRect, lastRect);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleRotateMouseDown = (e: React.MouseEvent, layer: ImageLayer) => {
    if (!onRotateLayer) return;
    e.preventDefault(); e.stopPropagation();
    const cx = layer.svgX + layer.svgW / 2, cy = layer.svgY + layer.svgH / 2;
    const startPt = toSvgPt(e.clientX, e.clientY);
    const startAngle = Math.atan2(startPt.y - cy, startPt.x - cx) * 180 / Math.PI;
    const prevRotation = layer.rotation ?? 0;
    let lastRotation = prevRotation;
    rotateRef.current = { id: layer.id, cx, cy, startAngle, startRotation: prevRotation };

    const onMove = (ev: MouseEvent) => {
      const r = rotateRef.current;
      if (!r || !onRotateLayer) return;
      const pt = toSvgPt(ev.clientX, ev.clientY);
      const angle = Math.atan2(pt.y - r.cy, pt.x - r.cx) * 180 / Math.PI;
      lastRotation = r.startRotation + (angle - r.startAngle);
      onRotateLayer(r.id, lastRotation);
    };
    const onUp = () => {
      rotateRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (lastRotation !== prevRotation) onRotateLayerCommit?.(layer.id, prevRotation, lastRotation);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleSkewMouseDown = (e: React.MouseEvent, layer: ImageLayer) => {
    if (!onSkewLayer) return;
    e.preventDefault(); e.stopPropagation();
    const cx = layer.svgX + layer.svgW / 2, cy = layer.svgY + layer.svgH / 2;
    const prevSkewX = layer.skewX ?? 0;
    let lastSkewX = prevSkewX;
    skewRef.current = { id: layer.id, cx, cy };

    const onMove = (ev: MouseEvent) => {
      const s = skewRef.current;
      if (!s || !onSkewLayer) return;
      const pt = toSvgPt(ev.clientX, ev.clientY);
      // ROADMAP: "the skewness is too sensitive. try to reuse the logic from the shapes bbox" --
      // ported directly from useTransformHandles.ts's 'skew' branch: the angle tracks the mouse
      // directly from the pivot (atan2, in SVG world coords), no arbitrary drag-distance-to-
      // degrees sensitivity factor, and no dependency on zoom/scale at all -- an angle between
      // two points in the same coordinate space is invariant to uniform scaling. The skew handle
      // hangs straight down from the pivot (the image's own center here, same as rotate's pivot),
      // so the angle is measured from that "straight down" direction (atan2(dx, dy), not the more
      // usual atan2(dy, dx)) -- dx=0 (cursor directly below the pivot) is skewDeg=0.
      const skewDeg = Math.max(-80, Math.min(80, (Math.atan2(pt.x - s.cx, pt.y - s.cy) * 180) / Math.PI));
      lastSkewX = skewDeg;
      onSkewLayer(s.id, skewDeg);
    };
    const onUp = () => {
      skewRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (lastSkewX !== prevSkewX) onSkewLayerCommit?.(layer.id, prevSkewX, lastSkewX);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleMouseDown = (e: React.MouseEvent<SVGImageElement>, layer: ImageLayer) => {
    if (!isImageMode) return;
    e.stopPropagation();
    onSelectLayer(layer.id);
    const pt = svgRef.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const svgPt = pt.matrixTransform(svgRef.getScreenCTM()!.inverse());
    dragRef.current = { id: layer.id, startX: svgPt.x, startY: svgPt.y, origX: layer.svgX, origY: layer.svgY };
    const prevX = layer.svgX, prevY = layer.svgY;
    let lastX = prevX, lastY = prevY;

    const onMove = (ev: MouseEvent) => {
      if (!dragRef.current) return;
      const mp = svgRef.createSVGPoint();
      mp.x = ev.clientX; mp.y = ev.clientY;
      const sp = mp.matrixTransform(svgRef.getScreenCTM()!.inverse());
      lastX = dragRef.current.origX + (sp.x - dragRef.current.startX);
      lastY = dragRef.current.origY + (sp.y - dragRef.current.startY);
      onMoveLayer(dragRef.current.id, lastX, lastY);
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (lastX !== prevX || lastY !== prevY) onMoveLayerCommit?.(layer.id, prevX, prevY, lastX, lastY);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return createPortal(
    <g id="image-layers" className="image-layer-group">
      {layers.map(layer => {
        if (!layer.visible || !layer.dataUrl) return null;
        const isSelected = isImageMode && selectedId === layer.id;
        const cx = layer.svgX + layer.svgW / 2;
        const cy = layer.svgY + layer.svgH / 2;
        // Rotate wraps skew (both pivot on the image's own center) -- same composition order as
        // the shape editor's Transform group (ROADMAP "skew support for images, parity with
        // shapes"), applied around a translate-to-origin/translate-back pair since SVG's
        // skewX/skewY always pivot at (0,0).
        //
        // ROADMAP fix: skew is applied to the <image> element ONLY now, not to the outer group
        // that also holds the bbox rect / resize handles / rotate stick / skew stick+handle --
        // those used to sit inside the SAME skewed group, so the skew handle visually sheared
        // away from its own drag math as skewX grew (toSvgPt() converts the mouse position into
        // plain, unskewed SVG-viewBox coordinates, but the handle's displayed position kept
        // drifting under its own accumulating transform), which is exactly what read as "too
        // sensitive" -- the handle and the math it drove increasingly disagreed on where "the
        // handle" was. Rotation stays on the outer group (a rigid transform -- handles rotating
        // WITH the shape is the expected, already-fine behavior, only skew's non-rigid shear was
        // the problem) so only the image content itself skews, while the bbox outline and every
        // handle (including skew's own) stay in a stable, predictable frame.
        const skewX = layer.skewX ?? 0, skewY = layer.skewY ?? 0;
        const skewTransform = (skewX || skewY)
          ? `translate(${cx} ${cy}) skewX(${skewX}) skewY(${skewY}) translate(${-cx} ${-cy})`
          : undefined;
        const rotateTransform = layer.rotation ? `rotate(${layer.rotation} ${cx} ${cy})` : undefined;
        return (
          <g key={layer.id} transform={rotateTransform}>
            <image
              href={layer.dataUrl}
              x={layer.svgX}
              y={layer.svgY}
              width={layer.svgW}
              height={layer.svgH}
              opacity={isSelected && isPaintingDetailMap ? layer.opacity * 0.5 : layer.opacity}
              preserveAspectRatio="none"
              transform={skewTransform}
              style={{ cursor: isImageMode && !isPaintingDetailMap ? 'move' : 'default', pointerEvents: isImageMode && !isPaintingDetailMap ? 'all' : 'none' }}
              onMouseDown={e => handleMouseDown(e, layer)}
            />
            {isSelected && (
              <rect
                x={layer.svgX} y={layer.svgY}
                width={layer.svgW} height={layer.svgH}
                fill="none"
                stroke="#0d6efd"
                strokeWidth={Math.max(layer.svgW, layer.svgH) * 0.003}
                strokeDasharray={`${layer.svgW * 0.015} ${layer.svgW * 0.008}`}
                pointerEvents="none"
              />
            )}
            {isSelected && onResizeLayer && !isPaintingDetailMap && (
              <>
                {([
                  ['nw', layer.svgX, layer.svgY],
                  ['ne', layer.svgX + layer.svgW, layer.svgY],
                  ['sw', layer.svgX, layer.svgY + layer.svgH],
                  ['se', layer.svgX + layer.svgW, layer.svgY + layer.svgH],
                ] as [Corner, number, number][]).map(([corner, hx, hy]) => (
                  <circle
                    key={corner}
                    className={'image-layer-handle image-layer-handle-' + corner}
                    cx={hx}
                    cy={hy}
                    r="calc(150px / var(--zoom, 1))"
                    onMouseDown={e => handleResizeMouseDown(e, layer, corner)}
                    style={{ pointerEvents: 'all', cursor: corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize' }}
                  />
                ))}
              </>
            )}
            {isSelected && onRotateLayer && !isPaintingDetailMap && (
              <>
                <line
                  x1={layer.svgX + layer.svgW / 2} y1={layer.svgY}
                  x2={layer.svgX + layer.svgW / 2} y2={layer.svgY - stickLen}
                  className="image-layer-rotate-stick"
                  pointerEvents="none"
                />
                <circle
                  className="image-layer-handle image-layer-rotate-handle"
                  cx={layer.svgX + layer.svgW / 2}
                  cy={layer.svgY - stickLen}
                  r="calc(150px / var(--zoom, 1))"
                  onMouseDown={e => handleRotateMouseDown(e, layer)}
                  style={{ pointerEvents: 'all', cursor: 'grab' }}
                />
                <text
                  x={layer.svgX + layer.svgW / 2}
                  y={layer.svgY - stickLen}
                  textAnchor="middle"
                  dominantBaseline="central"
                  style={{ pointerEvents: 'none', fontSize: 'calc(210px / var(--zoom, 1))', userSelect: 'none', fill: '#0d6efd' }}
                >
                  ↻
                </text>
              </>
            )}
            {isSelected && onSkewLayer && !isPaintingDetailMap && (
              // ROADMAP: "still the skew handle stays in place" -- skew is deliberately applied
              // to the <image> only, not this outer <g> (see its own doc comment above), so
              // nothing here naturally moves as skewX changes, unlike rotate's handle which
              // "orbits for free" as a side effect of the whole group's rigid rotation. Shapes'
              // own skew handle has exactly the same problem structurally, solved by spinning the
              // handle's own sub-group around the pivot to track the drag ("live turn-knob" --
              // see useTransformHandles.ts's handleTurnDeg/.transform-handle-inner) -- ported
              // here the same way, just computed straight from layer.skewX every render instead
              // of via imperative DOM (images already fully re-render on every mousemove drag
              // step, unlike shapes' deliberately-bypassed-React live-preview path, so there's no
              // performance reason to avoid a plain declarative transform here).
              <g transform={`rotate(${-(layer.skewX ?? 0)} ${cx} ${cy})`}>
                <line
                  x1={layer.svgX + layer.svgW / 2} y1={layer.svgY + layer.svgH}
                  x2={layer.svgX + layer.svgW / 2} y2={layer.svgY + layer.svgH + stickLen}
                  className="image-layer-skew-stick"
                  pointerEvents="none"
                />
                <circle
                  className="image-layer-handle image-layer-skew-handle"
                  cx={layer.svgX + layer.svgW / 2}
                  cy={layer.svgY + layer.svgH + stickLen}
                  r="calc(150px / var(--zoom, 1))"
                  onMouseDown={e => handleSkewMouseDown(e, layer)}
                  style={{ pointerEvents: 'all', cursor: 'ew-resize' }}
                />
                <text
                  x={layer.svgX + layer.svgW / 2}
                  y={layer.svgY + layer.svgH + stickLen}
                  textAnchor="middle"
                  dominantBaseline="central"
                  style={{ pointerEvents: 'none', fontSize: 'calc(210px / var(--zoom, 1))', userSelect: 'none', fill: '#0d6efd' }}
                >
                  ◫
                </text>
              </g>
            )}
          </g>
        );
      })}
    </g>,
    svgRef
  );
}
