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
}

export default function SvgImageLayers({
  svgRef, layers, selectedId, isImageMode, onSelectLayer, onMoveLayer,
}: Props) {
  const dragRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null);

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
          </g>
        );
      })}
    </g>,
    svgRef
  );
}
