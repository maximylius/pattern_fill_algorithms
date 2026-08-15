import { createPortal } from 'react-dom';
import { useRef } from 'react';
import type { ImageLayer } from '../hooks/useImageLayers';
import type { ImageLayerEntry } from '../hooks/useUnifiedLayers';

interface Props {
  svgRef: SVGSVGElement;
  layers: (ImageLayer | ImageLayerEntry)[];
  selectedId: string | null;
  isImageMode: boolean;
  onSelectLayer: (id: string) => void;
  onMoveLayer: (id: string, svgX: number, svgY: number) => void;
  /** Corner-drag resize — called continuously during the drag with the new bbox. */
  onResizeLayer?: (id: string, svgX: number, svgY: number, svgW: number, svgH: number) => void;
  /** Rotate-handle drag — called continuously during the drag with the new rotation (degrees). */
  onRotateLayer?: (id: string, rotation: number) => void;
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
}: Props) {
  const dragRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const resizeRef = useRef<{
    id: string; corner: Corner; rotation: number;
    // Fixed opposite corner and drag-start corner, both in WORLD space at drag start.
    fixedWorld: { x: number; y: number };
  } | null>(null);
  const rotateRef = useRef<{ id: string; cx: number; cy: number; startAngle: number; startRotation: number } | null>(null);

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
      onResizeLayer(r.id, x0, y0, Math.max(x1 - x0, 1), Math.max(y1 - y0, 1));
    };
    const onUp = () => {
      resizeRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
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
    rotateRef.current = { id: layer.id, cx, cy, startAngle, startRotation: layer.rotation ?? 0 };

    const onMove = (ev: MouseEvent) => {
      const r = rotateRef.current;
      if (!r || !onRotateLayer) return;
      const pt = toSvgPt(ev.clientX, ev.clientY);
      const angle = Math.atan2(pt.y - r.cy, pt.x - r.cx) * 180 / Math.PI;
      onRotateLayer(r.id, r.startRotation + (angle - r.startAngle));
    };
    const onUp = () => {
      rotateRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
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

    const onMove = (ev: MouseEvent) => {
      if (!dragRef.current) return;
      const mp = svgRef.createSVGPoint();
      mp.x = ev.clientX; mp.y = ev.clientY;
      const sp = mp.matrixTransform(svgRef.getScreenCTM()!.inverse());
      onMoveLayer(
        dragRef.current.id,
        dragRef.current.origX + (sp.x - dragRef.current.startX),
        dragRef.current.origY + (sp.y - dragRef.current.startY),
      );
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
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
        const rotateTransform = layer.rotation ? `rotate(${layer.rotation} ${cx} ${cy})` : undefined;
        return (
          <g key={layer.id} transform={rotateTransform}>
            <image
              href={layer.dataUrl}
              x={layer.svgX}
              y={layer.svgY}
              width={layer.svgW}
              height={layer.svgH}
              opacity={layer.opacity}
              preserveAspectRatio="none"
              style={{ cursor: isImageMode ? 'move' : 'default', pointerEvents: isImageMode ? 'all' : 'none' }}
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
            {isSelected && onResizeLayer && (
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
                    r={Math.max(layer.svgW, layer.svgH) * 0.012}
                    onMouseDown={e => handleResizeMouseDown(e, layer, corner)}
                    style={{ pointerEvents: 'all', cursor: corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize' }}
                  />
                ))}
              </>
            )}
            {isSelected && onRotateLayer && (
              <>
                <line
                  x1={layer.svgX + layer.svgW / 2} y1={layer.svgY}
                  x2={layer.svgX + layer.svgW / 2} y2={layer.svgY - layer.svgH * 0.12}
                  className="image-layer-rotate-stick"
                  pointerEvents="none"
                />
                <circle
                  className="image-layer-handle image-layer-rotate-handle"
                  cx={layer.svgX + layer.svgW / 2}
                  cy={layer.svgY - layer.svgH * 0.12}
                  r={Math.max(layer.svgW, layer.svgH) * 0.014}
                  onMouseDown={e => handleRotateMouseDown(e, layer)}
                  style={{ pointerEvents: 'all', cursor: 'grab' }}
                />
              </>
            )}
          </g>
        );
      })}
    </g>,
    svgRef
  );
}
