import React from 'react';
import { createPortal } from 'react-dom';
import { memo } from 'react';

interface SvgGridProps {
  svgRef: SVGSVGElement;
  showGrid: boolean;
  size?: number;
  showLatticeElement?: boolean;
  latticeElementType?: string;
  latticeElementParams?: any;
  polygonsToSvgPaths?: (polygons: any[]) => string[];
  generateLatticeElementPath?: (type: string, bounds: any, params: any) => string;
  showImageBackground?: boolean;
}

function SvgGrid({
  svgRef,
  showGrid,
  size = 50,
  showLatticeElement = false,
  latticeElementType = '',
  latticeElementParams = {},
  polygonsToSvgPaths,
  generateLatticeElementPath,
  showImageBackground = true,
}: SvgGridProps) {
  const [imageBg, setImageBg] = React.useState<{ src: string; width: number; height: number } | null>(null);

  React.useEffect(() => {
    if (!showImageBackground) { setImageBg(null); return; }
    const raw = localStorage.getItem('imageProcessingBackground');
    if (!raw) return;
    try { setImageBg(JSON.parse(raw)); } catch { /* ignore */ }
  }, [showImageBackground]);

  if (!showGrid && !showImageBackground) return null;

    const zoom_classes = ['zoom-025', 'zoom-050', 'zoom-100', 'zoom-200', 'zoom-300', 'zoom-500', 'zoom-1000'];
    const svg_units = 1000000;
    const tick_size = 20; // Length of tick marks perpendicular to axis

    // Generate axis tick positions for each zoom level
    const generateAxisTicks = (size: number, svg_units: number) => {
        const ticks = [];
        for (let i = -svg_units / 2; i <= svg_units / 2; i += size) {
            if (i !== 0) { // Skip origin (0,0)
                // Determine tick level: 10th (major), 5th (minor), or normal
                const absPos = Math.abs(i);
                let tickLevel = 'normal';
                if (absPos % (size * 10) === 0) {
                    tickLevel = '10th';
                } else if (absPos % (size * 5) === 0) {
                    tickLevel = '5th';
                }

                // X-axis ticks (vertical lines at regular x positions)
                ticks.push({ key: `x-${i}`, x: i, y1: -tick_size / 2, y2: tick_size / 2, type: 'x', level: tickLevel });
                // Y-axis ticks (horizontal lines at regular y positions)
                ticks.push({ key: `y-${i}`, x1: -tick_size / 2, x2: tick_size / 2, y: i, type: 'y', level: tickLevel });
            }
        }
        return ticks;
    };

    return createPortal(
    <>
        <defs id="grid-defs">
            {showGrid && zoom_classes.map((zoom_class, index) => {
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
            <pattern 
                id="hatch-pattern" 
                width="calc(10px + 100px / var(--zoom, 1))" 
                height="calc(10px + 100px / var(--zoom, 1))" 
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
                >
                <line 
                    x1="0" y1="0" x2="0" y2="calc(10px + 100px / var(--zoom, 1))" 
                    className='hatch-style'
                    stroke="rgb(var(--layer-color-lattice, var(--default-lattice-color)))" 
                    strokeWidth="calc(10px + 100px / var(--zoom, 1))" 
                />
                </pattern>
        </defs>

        <g id="background-elements">
            {/* Image background from Image Processing page */}
            {showImageBackground && imageBg && (
                <image
                    href={imageBg.src}
                    x={-imageBg.width / 2}
                    y={-imageBg.height / 2}
                    width={imageBg.width}
                    height={imageBg.height}
                    opacity={0.5}
                    style={{ imageRendering: 'pixelated' } as React.CSSProperties}
                />
            )}

            {/* One background rect per zoom level — CSS shows/hides via rect.grid-bg.zoom-xxx */}
            {showGrid && zoom_classes.map((zoom_class) => (
                <rect
                    key={zoom_class}
                    className={`grid-bg ${zoom_class}`}
                    x={-svg_units/2} y={-svg_units/2} width={svg_units} height={svg_units}
                    fill={`url(#js-grid-${zoom_class})`}
                />
            ))}

            {/* Axes through origin — in front of grid, behind polygons */}
            {showGrid && (
            <g id="coordinate-axis">
                <line x1={-svg_units/2} y1="0" x2={svg_units/2} y2="0" className="bg-coord-axis" />
                <line x1="0" y1={-svg_units/2} x2="0" y2={svg_units/2} className="bg-coord-axis" />
            </g>
            )}

            {/* Axis tick marks for all zoom levels */}
            {showGrid && zoom_classes.map((zoom_class, index) => {
                const w = size * 2 ** index;
                const ticks = generateAxisTicks(w, svg_units);
                return (
                    <g key={`ticks-${zoom_class}`} className={`axis-ticks ${zoom_class}`} data-tick-spacing={w}>
                        {ticks.map(tick =>
                            tick.type === 'x' ? (
                                <line key={tick.key} x1={tick.x} y1={tick.y1} x2={tick.x} y2={tick.y2} className="axis-tick" data-tick-level={tick.level} />
                            ) : (
                                <line key={tick.key} x1={tick.x1} y1={tick.y} x2={tick.x2} y2={tick.y} className="axis-tick" data-tick-level={tick.level} />
                            )
                        )}
                    </g>
                );
            })}

            {/* Lattice element overlay */}
            {showLatticeElement && polygonsToSvgPaths && generateLatticeElementPath && (() => {
                // If we have fetched polygons, render them individually so we can mark the centered one
                if (latticeElementParams.polygons && Array.isArray(latticeElementParams.polygons)) {
                    const paths = polygonsToSvgPaths(latticeElementParams.polygons);
                    const centeredIndex = latticeElementParams.centered_index ?? 0;
                    return (
                        <g key="background-lattice" className="background-lattice">
                            {paths.map((pathData, idx) => (
                                <path
                                    key={idx}
                                    className={`lattice-element ${idx === centeredIndex ? 'lattice-center' : ''}`}
                                    d={pathData}
                                />
                            ))}
                        </g>
                    );
                }

                // Fallback: render single path (legacy)
                const bounds = { minX: -svg_units / 2, maxX: svg_units / 2, minY: -svg_units / 2, maxY: svg_units / 2 };
                const pathData = generateLatticeElementPath(latticeElementType, bounds, latticeElementParams);
                return (
                    <g key="background-lattice" className="background-lattice">
                        <path className="lattice-element" d={pathData} />
                    </g>
                );
            })()}
        </g>
    </>,
    svgRef
    );
}

export default memo(SvgGrid);
