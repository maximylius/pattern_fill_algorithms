import { CgSmartphoneChip } from 'react-icons/cg';
import { useEditorStore } from '../../../stores/editorStore';
import { allExteriorPoints } from '../VectorShape/svg_shape';
import type { ShapesDict } from '../../../types';

interface SelectionCentroidMarkersProps {
    svgIsReady: boolean;
    shapes: ShapesDict;
}

/** Centroid markers (x for dumb shapes, a chip icon for smart shapes) plus the group-centroid +
 *  marker and the custom-rotation-center marker, shown over the current selection -- extracted
 *  out of `P_Shapes.tsx`'s render body into its own component with its own `zoom`/`viewBoxCenter`/
 *  `selectedShapeIds`/`rotCenterMode`/`customRotCenter` store subscriptions (all five are already
 *  store-backed) so this stays correctly live-reactive to the zoom joystick without requiring
 *  `P_Shapes.tsx` ITSELF to subscribe to `zoom` and re-render its entire ~4,400-line tree on every
 *  60Hz tick -- see the removal comment at that `zoom` subscription's old call site for the full
 *  performance-trace writeup. `shapes`/`svgIsReady` stay as plain props since neither changes at
 *  anywhere near that rate. */
export default function SelectionCentroidMarkers({ svgIsReady, shapes }: SelectionCentroidMarkersProps) {
    const zoom = useEditorStore(s => s.zoom);
    const viewBoxCenter = useEditorStore(s => s.viewBoxCenter);
    const selectedShapeIds = useEditorStore(s => s.selectedShapeIds);
    const rotCenterMode = useEditorStore(s => s.rotCenterMode);
    const customRotCenter = useEditorStore(s => s.customRotCenter);

    if (!svgIsReady || selectedShapeIds.length === 0) return null;

    const vbSize = 10000 / zoom;
    const vbX = viewBoxCenter.x - vbSize / 2;
    const vbY = viewBoxCenter.y - vbSize / 2;
    const r = vbSize * 0.012;
    const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
    if (ids.length === 0) return null;
    const shapeCentroids = ids.map(id => {
        const allPts = allExteriorPoints(shapes[id].shapeInstance.rings);
        const cx = allPts.reduce((s, [x]) => s + x, 0) / allPts.length;
        const cy = allPts.reduce((s, [, y]) => s + y, 0) / allPts.length;
        const isSmart = shapes[id].shapeClass === 'smart-shape';
        return [cx, cy, isSmart] as [number, number, boolean];
    });
    const allPts = ids.flatMap(id => allExteriorPoints(shapes[id].shapeInstance.rings));
    const gcx = allPts.reduce((s, [x]) => s + x, 0) / allPts.length;
    const gcy = allPts.reduce((s, [, y]) => s + y, 0) / allPts.length;

    return (
        <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 9 }}
            viewBox={`${vbX} ${vbY} ${vbSize} ${vbSize}`}>
            {/* Centroid markers: × for dumb shapes, a chip icon for smart shapes (roadmap 1.8) --
                easier to tell shape kinds apart at a glance in a multi-select without reading the
                Shapes List. */}
            {shapeCentroids.map(([cx, cy, isSmart], i) => (
                isSmart ? (
                    <g key={i} transform={`translate(${cx - r}, ${cy - r}) scale(${(2 * r) / 24})`}>
                        <CgSmartphoneChip color="red" size={24} />
                    </g>
                ) : (
                    <g key={i} stroke="red" strokeWidth={r * 0.15} strokeLinecap="round">
                        <line x1={cx - r} y1={cy - r} x2={cx + r} y2={cy + r} />
                        <line x1={cx + r} y1={cy - r} x2={cx - r} y2={cy + r} />
                    </g>
                )
            ))}
            {/* + marker at group centroid when multiple shapes selected */}
            {ids.length > 1 && (
                <g stroke="red" strokeWidth={r * 0.15} strokeLinecap="round">
                    <line x1={gcx - r} y1={gcy} x2={gcx + r} y2={gcy} />
                    <line x1={gcx} y1={gcy - r} x2={gcx} y2={gcy + r} />
                </g>
            )}
            {/* Custom rotation center marker */}
            {rotCenterMode === 'custom' && (() => {
                const [ccx, ccy] = customRotCenter;
                return (
                    <g stroke="royalblue" strokeWidth={r * 0.15} strokeLinecap="round">
                        <circle cx={ccx} cy={ccy} r={r * 0.5} fill="none" />
                        <line x1={ccx - r} y1={ccy} x2={ccx + r} y2={ccy} />
                        <line x1={ccx} y1={ccy - r} x2={ccx} y2={ccy + r} />
                    </g>
                );
            })()}
        </svg>
    );
}
