import { createPortal } from 'react-dom';

interface SvgGridProps {
  svgRef: SVGSVGElement;
  showGrid: boolean;
  size?: number;
}

function SvgGrid({ svgRef, showGrid, size = 50 }: SvgGridProps) {
    if (!showGrid) return null;
    const zoom_classes = ['zoom-025', 'zoom-050', 'zoom-100', 'zoom-200', 'zoom-300', 'zoom-500', 'zoom-1000'];
    const svg_units = 1000000;
    return createPortal(
    <>
        <defs id="grid-defs">
            {zoom_classes.map((zoom_class, index) => {
                const w = size * 2 ** index;
                return (
                    <pattern key={zoom_class} id={`js-grid-${zoom_class}`} width={w} height={w} patternUnits="userSpaceOnUse">
                        {/* Four corner circles — each tile contributes one quadrant per corner,
                            so adjacent tiles combine into a full circle at every grid intersection. */}
                        {([[0, 0], [w, 0], [0, w], [w, w]] as [number, number][]).map(([cx, cy]) => (
                            <circle key={`${cx}-${cy}`}
                                className={`grid ${zoom_class}`}
                                cx={cx} cy={cy}
                            />
                        ))}
                    </pattern>
                );
            })}
        </defs>
        {/* One background rect per zoom level — CSS shows/hides via rect.grid-bg.zoom-xxx */}
        {zoom_classes.map((zoom_class) => (
            <rect
                key={zoom_class}
                className={`grid-bg ${zoom_class}`}
                x={-svg_units/2} y={-svg_units/2} width={svg_units} height={svg_units}
                fill={`url(#js-grid-${zoom_class})`}
            />
        ))}
        {/* Axes through origin — in front of grid, behind polygons */}
        <line x1={-svg_units/2} y1="0" x2={svg_units/2} y2="0" className="bg-coord-axis" />
        <line x1="0" y1={-svg_units/2} x2="0" y2={svg_units/2} className="bg-coord-axis" />
    </>,
    svgRef
    );
}

export default SvgGrid;
