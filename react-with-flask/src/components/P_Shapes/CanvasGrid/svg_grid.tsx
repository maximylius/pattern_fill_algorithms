import React from 'react';
import { createPortal } from 'react-dom';
import { memo } from 'react';
import { COLORMAPS } from '../utils/colormaps';

interface SvgGridProps {
  svgRef: SVGSVGElement;
  showGrid: boolean;
  size?: number;
  showLatticeElement?: boolean;
  latticeElementType?: string;
  latticeElementParams?: Record<string, unknown>;
  polygonsToSvgPaths?: (polygons: number[][][][]) => string[];
  generateLatticeElementPath?: (
    type: string,
    bounds: { minX: number; maxX: number; minY: number; maxY: number },
    params: Record<string, unknown>,
  ) => string;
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
    // Axis ticks are generated across the full +/-svg_units/2 range at every zoom_class's tick
    // spacing, all up front, regardless of what's actually panned into view (CSS display:none
    // just hides inactive zoom classes, it doesn't stop them from existing in the DOM). At the
    // old 1,000,000 this alone was ~20,000 <line> elements -- 97.7% of the entire app's DOM,
    // measured directly. The min zoom (ZoomInput.tsx, 0.1) only ever needs +/-50,000
    // (viewBox size = 10000/zoom), so 150,000 comfortably covers the real usable range plus
    // panning margin at max zoom-out, for ~6x fewer tick elements with no visible change at any
    // zoom level anyone actually uses.
    const svg_units = 150000;
    const tick_size = 20; // Length of tick marks perpendicular to axis

    // One tile per zoom level, each spanning a full major-tick cycle (10x that level's spacing)
    // and containing every tick position within it (normal/5th/10th) -- tiled via a filled rect
    // instead of placing one <line> per tick position across the whole +/-svg_units/2 range. Same
    // technique the dot-grid pattern above already uses (29 <circle> total instead of one per
    // dot). tilePositions()[i] === 0 is the tile boundary (a "10th"-level tick, one per tile,
    // landing on a genuine unique world position every tileW units -- no duplication between
    // adjacent tiles).
    const tickLevelFor = (posInTile: number, w: number): string =>
        posInTile === 0 ? '10th' : posInTile === w * 5 ? '5th' : 'normal';
    const tilePositions = (w: number): number[] => Array.from({ length: 10 }, (_, i) => i * w);

    return createPortal(
    <>
        <defs id="grid-defs">
            {/* ROADMAP 45: "cmap is stored but not yet rendered" -- one shared <linearGradient>
                per colormap (not per shape), gradientUnits defaults to objectBoundingBox so each
                shape using `fill: url(#cmap-<name>)` gets the gradient mapped across its OWN
                bounding box for free, no per-shape gradient instances needed. See
                utils/colormaps.ts for the actual stop colors (shared with the picker dropdown). */}
            {COLORMAPS.map(({ name, stops }) => (
                <linearGradient key={name} id={`cmap-${name}`} x1="0" y1="0" x2="1" y2="1">
                    {stops.map((color, i) => (
                        <stop key={i} offset={`${(i / (stops.length - 1)) * 100}%`} stopColor={color} />
                    ))}
                </linearGradient>
            ))}
            {/* ROADMAP: hides the tick marks that land exactly at the true origin (0,0), where they
                overlapped the coordinate-axis lines and read as a "blurry square". White = shown,
                black = hidden; a small centered black square blanks out just the origin crossing,
                sized generously (10x the largest tick_size) so it fully covers every zoom level's
                thickest ("10th") tick stroke regardless of current zoom. */}
            <mask id="origin-tick-mask" maskUnits="userSpaceOnUse"
                x={-svg_units / 2} y={-svg_units / 2} width={svg_units} height={svg_units}>
                <rect x={-svg_units / 2} y={-svg_units / 2} width={svg_units} height={svg_units} fill="white" />
                <rect x={-tick_size * 5} y={-tick_size * 5} width={tick_size * 10} height={tick_size * 10} fill="black" />
            </mask>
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
            {showGrid && zoom_classes.map((zoom_class, index) => {
                const w = size * 2 ** index;
                const tileW = w * 10;
                const positions = tilePositions(w);
                return (
                    <React.Fragment key={`tick-defs-${zoom_class}`}>
                        <pattern id={`x-ticks-${zoom_class}`} width={tileW} height={tick_size} patternUnits="userSpaceOnUse">
                            {positions.map(pos => (
                                <line key={pos} x1={pos} x2={pos} y1={0} y2={tick_size}
                                    className="axis-tick" data-tick-level={tickLevelFor(pos, w)} />
                            ))}
                        </pattern>
                        <pattern id={`y-ticks-${zoom_class}`} width={tick_size} height={tileW} patternUnits="userSpaceOnUse">
                            {positions.map(pos => (
                                <line key={pos} y1={pos} y2={pos} x1={0} x2={tick_size}
                                    className="axis-tick" data-tick-level={tickLevelFor(pos, w)} />
                            ))}
                        </pattern>
                    </React.Fragment>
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
            {/* Same hatch look as the lattice-selected pattern above, mirrored to the opposite
                diagonal (rotate(-45) instead of rotate(45)) so a hovered shape reads as distinctly
                "hovered" rather than being confusable with a selected lattice, while still sharing
                the same visual language. */}
            <pattern
                id="hatch-pattern-hover"
                width="calc(10px + 100px / var(--zoom, 1))"
                height="calc(10px + 100px / var(--zoom, 1))"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(-45)"
                >
                <line
                    x1="0" y1="0" x2="0" y2="calc(10px + 100px / var(--zoom, 1))"
                    className='hatch-style'
                    stroke="rgb(var(--default-hover-hatch-color))"
                    strokeWidth="calc(10px + 100px / var(--zoom, 1))"
                />
                </pattern>
            {/* ROADMAP #41 dependency visualization -- a third hatch direction (rotate(90), a
                straight vertical, distinct from the existing 45°/-45° pair) marking a shape that
                depends on the currently-hovered channel (ChannelsPanel row hover). Same
                pink/magenta (#be185d) as the "Chnl" pill elsewhere, so the color itself already
                reads as "channel-related" before you even notice the hatch direction. */}
            <pattern
                id="hatch-pattern-channel-dep"
                width="calc(10px + 100px / var(--zoom, 1))"
                height="calc(10px + 100px / var(--zoom, 1))"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(90)"
                >
                <line
                    x1="0" y1="0" x2="0" y2="calc(10px + 100px / var(--zoom, 1))"
                    className='hatch-style'
                    stroke="#be185d"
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

            {/* Axis tick marks for all zoom levels — two thin strips filled with the tiled tick
                patterns defined above, instead of one <line> per tick position. */}
            {showGrid && zoom_classes.map((zoom_class, index) => {
                const w = size * 2 ** index;
                // Continuous fade keyed directly to --zoom instead of a discrete on/off bucket --
                // each doubling of w halves the zoom needed for the same on-screen tick spacing,
                // so the per-level slope simply doubles with index (same shape as the dot-grid's
                // r/opacity formulas above, generalized to all 7 levels instead of a hand-picked
                // literal list that silently missed the two coarsest levels).
                const slope = 0.3 * 2 ** index;
                const opacity = `clamp(0, calc(${slope} * var(--zoom, 1) - 0.4), 1)`;
                return (
                    <g key={`ticks-${zoom_class}`} className={`axis-ticks ${zoom_class}`}
                        style={{ opacity, pointerEvents: 'none' }}>
                        {/* Masked out right at the origin: without this, both strips' tick marks
                            overlap the coordinate-axis lines exactly at (0,0), reading as a
                            "blurry square" there. */}
                        <rect x={-svg_units / 2} y={-tick_size / 2} width={svg_units} height={tick_size}
                            fill={`url(#x-ticks-${zoom_class})`} mask="url(#origin-tick-mask)" />
                        <rect x={-tick_size / 2} y={-svg_units / 2} width={tick_size} height={svg_units}
                            fill={`url(#y-ticks-${zoom_class})`} mask="url(#origin-tick-mask)" />
                    </g>
                );
            })}

            {/* Lattice element overlay */}
            {showLatticeElement && polygonsToSvgPaths && generateLatticeElementPath && (() => {
                // If we have fetched polygons, render them individually so we can mark the centered one
                if (latticeElementParams.polygons && Array.isArray(latticeElementParams.polygons)) {
                    const paths = polygonsToSvgPaths(latticeElementParams.polygons as number[][][][]);
                    const centeredIndex = (latticeElementParams.centered_index as number | undefined) ?? 0;
                    // One <path> per cell here used to mean hundreds of DOM elements for a large
                    // lattice preview (e.g. a default 20x20 grid = 400 paths) just to give the
                    // center cell its own highlighted style. Only the center cell actually needs
                    // to be its own element for that -- every other cell shares identical styling,
                    // so they're merged into a single multi-subpath <path> (fill-rule evenodd,
                    // same technique used for every other multi-part shape in this app), cutting
                    // this down to at most 2 DOM elements regardless of lattice size.
                    const backgroundD = paths.filter((_, idx) => idx !== centeredIndex).join(' ');
                    const centerD = paths[centeredIndex];
                    return (
                        <g key="background-lattice" className="background-lattice">
                            {backgroundD && <path className="lattice-element" d={backgroundD} />}
                            {centerD && <path className="lattice-element lattice-center" d={centerD} />}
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
