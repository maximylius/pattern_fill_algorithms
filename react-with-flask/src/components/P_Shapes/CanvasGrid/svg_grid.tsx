import React from 'react';
import { createPortal } from 'react-dom';
import { memo } from 'react';
import { COLORMAPS } from '../utils/colormaps';
import { ZOOM_MIN, ZOOM_MAX } from '../ZoomTools/zoomBounds';
import { useEditorStore } from '../../../stores/editorStore';

interface SvgGridProps {
  svgRef: SVGSVGElement;
  showGrid: boolean;
  /** Discrete index into GRID_LEVELS (currentGridLevelIndex(zoom)); changes only at level thresholds,
   *  so this memoized component does not re-render on every wheel tick. */
  currentLevelIndex: number;
  /** Center of the background rect/axis extent. Quantize before passing (see P_Shapes.tsx), or this
   *  re-renders every pan frame. Dot phase is unaffected: pattern tiling is anchored at world (0,0). */
  panAnchor?: { x: number; y: number };
  /** Index into GRID_COLOR_SCHEMES. */
  colorScheme?: number;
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

// Discrete-level design: a table of `<pattern>` defs, only 2 mounted at once (current + a coarser
// "major" overlay painted in front). A continuous calc(--zoom) tile size does not render correctly
// (tile geometry drifts across the zoom range).
// GRID_LEVEL_RATIO is an integer so a coarser level's dots are always an exact subset of the finer
// level's (shared origin).
export const GRID_LEVEL_RATIO = 5;
type GridLevel = { cls: string; w: number; maxZoom: number };
// Anchor level has w=1000 at refZoom=1 (~10x10 dots on screen); refZoom = maxZoom / sqrt(ratio),
// so maxZoomAnchor = sqrt(ratio).
const GRID_LEVEL_MAXZOOM_ANCHOR = Math.sqrt(GRID_LEVEL_RATIO);
// 10/20 covers roughly 1e-7 to 1e6, past the app's 0.01-1000 zoom bounds on both sides.
const GRID_LEVEL_ANCHOR_INDEX = 10;
export const GRID_LEVEL_COUNT = 20;
const GRID_LEVELS: GridLevel[] = Array.from({ length: GRID_LEVEL_COUNT }, (_, i) => {
  const offset = i - GRID_LEVEL_ANCHOR_INDEX;
  return {
    cls: `L${i}`,
    w: 1000 * Math.pow(GRID_LEVEL_RATIO, -offset),
    maxZoom: i === GRID_LEVEL_COUNT - 1 ? Infinity : GRID_LEVEL_MAXZOOM_ANCHOR * Math.pow(GRID_LEVEL_RATIO, offset),
  };
});
/** Index of the level whose range contains `zoom`. */
export function currentGridLevelIndex(zoom: number): number {
  for (let i = 0; i < GRID_LEVELS.length; i++) if (zoom <= GRID_LEVELS[i].maxZoom) return i;
  return GRID_LEVELS.length - 1;
}
/** This level's zoom range (used by CanvasGridOverlay.tsx for worst-case dot-count sizing). */
export function gridLevelZoomRange(index: number): { min: number; max: number } {
  const level = GRID_LEVELS[index];
  const min = index === 0 ? 0 : GRID_LEVELS[index - 1].maxZoom;
  return { min, max: level.maxZoom };
}
/** This level's tile spacing (used by P_Shapes.tsx to quantize `panAnchor`). */
export function gridLevelWidth(index: number): number {
  return GRID_LEVELS[index].w;
}
// Each entry is [fine, major] as "r, g, b" strings.
const GRID_COLOR_SCHEMES: [string, string][] = [
  ['204, 204, 204', '136, 136, 136'], // grays (original/default)
  ['244, 130, 130', '178, 34, 34'],   // reds
  ['130, 170, 244', '30, 80, 180'],   // blues
  ['140, 220, 140', '40, 130, 40'],   // greens
];

function SvgGrid({
  svgRef,
  showGrid,
  currentLevelIndex,
  panAnchor = { x: 0, y: 0 },
  colorScheme = 0,
  size = 50,
  showLatticeElement = false,
  latticeElementType = '',
  latticeElementParams = {},
  polygonsToSvgPaths,
  generateLatticeElementPath,
  showImageBackground = true,
}: SvgGridProps) {
  const centerHover = useEditorStore(s => s.latticeCenterHover);
  // The lattice preview's pan/zoom follow (its `camera_ref` transform) is applied in CanvasViewSync, in the same call as the viewbox.
  const [FINE_STROKE_RGB, MAJOR_STROKE_RGB] = GRID_COLOR_SCHEMES[((colorScheme % GRID_COLOR_SCHEMES.length) + GRID_COLOR_SCHEMES.length) % GRID_COLOR_SCHEMES.length];
  const [imageBg, setImageBg] = React.useState<{ src: string; width: number; height: number } | null>(null);

  React.useEffect(() => {
    if (!showImageBackground) { setImageBg(null); return; }
    const raw = localStorage.getItem('imageProcessingBackground');
    if (!raw) return;
    try { setImageBg(JSON.parse(raw)); } catch { /* ignore */ }
  }, [showImageBackground]);

  // Must check showLatticeElement: the instance with showGrid/showImageBackground false is the
  // only renderer of the lattice element preview.
  if (!showGrid && !showImageBackground && !showLatticeElement) return null;

    // Only the current level (fine role) and its coarser neighbor (major overlay) mount. Level 0 has
    // no coarser neighbor and reuses itself.
    const fineLevel = GRID_LEVELS[currentLevelIndex];
    const majorLevel = GRID_LEVELS[Math.max(0, currentLevelIndex - 1)];

    // Global (not per-level) ramp over the app's whole zoom range, linear in log-zoom;
    // --min/max-zoom-level are set by ZoomInput.tsx from zoomBounds.ts.
    const globalRampExpr = `clamp(0, (log(var(--zoom, 1)) - log(var(--min-zoom-level, ${ZOOM_MIN}))) / (log(var(--max-zoom-level, ${ZOOM_MAX})) - log(var(--min-zoom-level, ${ZOOM_MIN}))), 1)`;
    // Plus-arm length factor: floored at 1/16, reaching 1 at the finest zoom. Uses pow() on the
    // clamped [0,1] ramp so no negative log()-derived value reaches clamp()/min()/max().
    const plusLenFactorExpr = `(0.0625 + 0.9375 * pow(${globalRampExpr}, 6))`;

    // Rect/axis extent must scale with the level's tile spacing, not be a fixed huge constant:
    // at high zoom a ~1e6 extent exceeds float32 precision and dots wobble. Size each rect off its
    // OWN level's width; sharing the coarser one inflates the fine rect's ratio 5x and brings the
    // wobble back from ~25x zoom.
    const fineSvgUnits = fineLevel.w * 30;
    const majorSvgUnits = majorLevel.w * 30;
    const svg_units = fineSvgUnits;

    return createPortal(
    <>
        <defs id="grid-defs">
            {/* One shared gradient per colormap; objectBoundingBox units map it across each shape's own bbox. */}
            {COLORMAPS.map(({ name, stops }) => (
                <linearGradient key={name} id={`cmap-${name}`} x1="0" y1="0" x2="1" y2="1">
                    {stops.map((color, i) => (
                        <stop key={i} offset={`${(i / (stops.length - 1)) * 100}%`} stopColor={color} />
                    ))}
                </linearGradient>
            ))}
            {showGrid && [
                { level: fineLevel, role: 'fine' as const },
                // Skip major at level 0 (fineLevel === majorLevel): both would share a React key.
                ...(majorLevel !== fineLevel ? [{ level: majorLevel, role: 'major' as const }] : []),
            ].map(({ level, role }) => {
                // GRID_LEVELS.w is calibrated against size=200.
                const w = level.w * (size / 200);
                // Dot size is a fixed fraction of tile spacing in world units (not screen px), so
                // dot/spacing ratio stays constant at every zoom.
                const baseDotSize = w * (role === 'fine' ? 0.03 : 0.045);
                // Size/color fades are driven by `fraction`: progress (0..1) of zoom through the
                // fine level's range, via CSS log()/clamp() on var(--zoom). Fine fades in, major
                // shrinks out so its unmount is invisible. Flat 1 when maxZoom is Infinity.
                const fineMaxZoom = fineLevel.maxZoom;
                let sizeFactorExpr = '1';
                let colorFactorExpr = '1';
                if (isFinite(fineMaxZoom)) {
                    const logLevelMin = Math.log(fineMaxZoom / GRID_LEVEL_RATIO);
                    const logRatio = Math.log(GRID_LEVEL_RATIO);
                    const fraction = `((log(var(--zoom, 1)) - ${logLevelMin}) / ${logRatio})`;
                    const sizeRampExpr = `clamp(0, ${fraction} / 0.6, 1)`;
                    // Browser quirk: clamp()/min()/max() fail to resolve when an argument is a
                    // negative log()-derived value, so never subtract before clamping; use pow() on
                    // the already-clamped [0,1] ramp instead.
                    sizeFactorExpr = role === 'fine'
                        ? `pow(${sizeRampExpr}, 5)`
                        : `clamp(0, (1 - ${fraction}) / 1, 1)`;
                    // Color has its own span, independent of size. Major only fades halfway toward
                    // fine (floor 0.5); size carries it to zero. Fine rises, holds, then darkens
                    // ahead of the role swap; both min() inputs are clamped first (see quirk above).
                    colorFactorExpr = role === 'fine'
                        ? `min(clamp(0, ${fraction} / 0.3, 1), clamp(0, (1 - ${fraction}) / 0.6, 1))`
                        : `clamp(0.5, (1 - ${fraction}) / 1, 1)`;
                }
                const dotSize = `calc(${baseDotSize} * ${sizeFactorExpr})`;
                // Each dot's color mixes between its own role color and the other role's, weighted
                // by colorFactorExpr, so the role swap is gradual instead of a discrete jump.
                const ownColor = role === 'fine' ? FINE_STROKE_RGB : MAJOR_STROKE_RGB;
                const otherColor = role === 'fine' ? MAJOR_STROKE_RGB : FINE_STROKE_RGB;
                const dotStroke = `color-mix(in srgb, rgb(${ownColor}) calc(${colorFactorExpr} * 100%), rgb(${otherColor}) calc((1 - ${colorFactorExpr}) * 100%))`;
                // Browser quirk: SVG geometry attributes (rect width/height/rx, line x1/x2, pattern
                // tile size) do not resolve calc() with custom properties; paint properties
                // (stroke-width, opacity, stroke) do. So the dot is a zero-length round-capped line
                // sized via stroke-width, and the plus arms are scaled with CSS transform (not
                // stroke-dasharray, which renders short dashes aliased/pixelated).
                // Plus arms: same stroke as the dot, width dotSize/8, max length w/4.
                const plusDashWidth = `calc(${dotSize} / 8)`;
                const plusMaxArmLen = w / 4;
                const plusScaleXExpr = `scaleX(calc(${plusLenFactorExpr}))`;
                const plusScaleYExpr = `scaleY(calc(${plusLenFactorExpr}))`;
                // Same pattern id/key for a level regardless of role, so a role flip updates in
                // place and index.css's `transition` animates it instead of popping.
                return (
                    <pattern key={level.cls} id={`js-grid-${level.cls}`} width={w} height={w} patternUnits="userSpaceOnUse">
                        <g className={role === 'fine' ? 'grid' : 'grid-major'}>
                            {/* Four corner dots: adjacent tiles combine into a full dot per intersection. */}
                            {([[0, 0], [w, 0], [0, w], [w, w]] as [number, number][]).map(([x, y], i) => (
                                <React.Fragment key={i}>
                                    {/* transformOrigin must be pinned to this corner: SVG defaults to the pattern's local (0,0). */}
                                    <line className="grid-dot-plus" x1={x - plusMaxArmLen} y1={y} x2={x + plusMaxArmLen} y2={y} strokeWidth={plusDashWidth} stroke={dotStroke} strokeLinecap="butt" style={{ transform: plusScaleXExpr, transformOrigin: `${x}px ${y}px` }} />
                                    <line className="grid-dot-plus" x1={x} y1={y - plusMaxArmLen} x2={x} y2={y + plusMaxArmLen} strokeWidth={plusDashWidth} stroke={dotStroke} strokeLinecap="butt" style={{ transform: plusScaleYExpr, transformOrigin: `${x}px ${y}px` }} />
                                    <line className="grid-dot-round" x1={x} y1={y} x2={x} y2={y} strokeWidth={dotSize} stroke={dotStroke} />
                                </React.Fragment>
                            ))}
                        </g>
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
            {/* Vertical hatch marking a shape that depends on the hovered channel (pink, like the "Chnl" pill). */}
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
            {/* Neutral gray hatch for shapes not interactable with the current tool. */}
            <pattern
                id="hatch-pattern-exempt"
                width="calc(10px + 100px / var(--zoom, 1))"
                height="calc(10px + 100px / var(--zoom, 1))"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
                >
                <line
                    x1="0" y1="0" x2="0" y2="calc(10px + 100px / var(--zoom, 1))"
                    className='hatch-style'
                    stroke="#999"
                    strokeWidth="calc(6px + 60px / var(--zoom, 1))"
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

            {/* Major rect is second so it paints in front of fine. Keyed by level: mutating a
                long-lived pattern-filled rect's fill/x/y after a wide --zoom sweep triggers a stale repaint. */}
            {showGrid && (
                <rect
                    key={fineLevel.cls}
                    x={panAnchor.x - fineSvgUnits/2} y={panAnchor.y - fineSvgUnits/2} width={fineSvgUnits} height={fineSvgUnits}
                    fill={`url(#js-grid-${fineLevel.cls})`}
                />
            )}
            {showGrid && majorLevel !== fineLevel && (
                <rect
                    key={majorLevel.cls}
                    x={panAnchor.x - majorSvgUnits/2} y={panAnchor.y - majorSvgUnits/2} width={majorSvgUnits} height={majorSvgUnits}
                    fill={`url(#js-grid-${majorLevel.cls})`}
                />
            )}

            {/* Axes stay on world x=0/y=0; only their extent follows panAnchor. */}
            {true && showGrid && (
            <g id="coordinate-axis">
                <line x1={panAnchor.x - svg_units/2} y1="0" x2={panAnchor.x + svg_units/2} y2="0" className="bg-coord-axis" />
                <line x1="0" y1={panAnchor.y - svg_units/2} x2="0" y2={panAnchor.y + svg_units/2} className="bg-coord-axis" />
            </g>
            )}

            {/* Lattice element overlay */}
            {showLatticeElement && polygonsToSvgPaths && generateLatticeElementPath && (() => {
                // If we have fetched polygons, render them individually so we can mark the centered one
                if (latticeElementParams.polygons && Array.isArray(latticeElementParams.polygons)) {
                    const paths = polygonsToSvgPaths(latticeElementParams.polygons as number[][][][]);
                    const centeredIndex = (latticeElementParams.centered_index as number | undefined) ?? 0;
                    // Non-center cells share one multi-subpath <path>: at most 2 DOM elements.
                    const backgroundD = paths.filter((_, idx) => idx !== centeredIndex).join(' ');
                    const centerD = paths[centeredIndex];
                    return (
                        <g key="background-lattice" className="background-lattice">
                            {backgroundD && <path className="lattice-element" d={backgroundD} />}
                            {centerD && <path className={`lattice-element lattice-center${centerHover ? ' center-element' : ''}`} d={centerD} />}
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
