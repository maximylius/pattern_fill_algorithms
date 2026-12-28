import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { HeightMapLayerMeta } from './useUnifiedLayers';
import { draftToSpec } from '../FloatingPanels/HeightMapLabPanel';
import { heightToColor, heightToLineColor } from '../../../heightMapColormap';
import { useEditorStore } from '../../../stores/editorStore';
import { currentGridLevelIndex, gridLevelWidth, GRID_LEVEL_COUNT } from '../CanvasGrid/svg_grid';

interface Props {
  svgRef: SVGSVGElement;
  layers: HeightMapLayerMeta[];
  /** Direct ask ("the user shall be able to draw which parts of the height maps shall be active.
   *  ie drawing a shape and the height map is intersected with this shape(s)") -- sent alongside
   *  every grid fetch so a layer's own `mask` (if any) can resolve against the CURRENT shape
   *  geometry, same `shapesDataForPattern` wire format `HeightMapLabPanel.tsx`'s own fetch and
   *  `/api/chain/execute` already use. Optional so this component doesn't hard-require it when no
   *  layer happens to use masking. */
  shapesFullData?: Record<string, unknown>;
  /** Direct ask ("shall be clickable... like our shapes"): fired when the user clicks a
   *  sub-layer's own outline -- `P_Shapes.tsx` opens/focuses that composite's editor panel. */
  onSelectSubLayer?: (heightMapLayerId: string, subLayerId: string) => void;
}

// BUG FIX (direct catch: "i thought you have mathematical functions that define the full space?
// why do you use pixels that are not responsive to zoom level?"): a genuinely fair hit -- fetching
// ONE fixed-resolution grid and never re-sampling it as the user zooms recreates exactly the
// "baked-in resolution" problem a raster image has, just relabeled as `<rect>`s. Since the
// underlying HeightFunctions really are continuous, the right fix is to re-sample at a resolution
// that tracks the CURRENT zoom -- more zoom, more cells (finer detail); less zoom, fewer cells
// (still correct, just coarser, and cheaper).
//
// BUG FIX follow-up (direct question: "does the cell size really need to depend on the extent at
// all? cant we make it work like our standard zoom grid: for a zoom range the cell size is x svg
// units, then zooming in it gets finer in intervals and zooming out it gets coarser?" -- "this way
// we always have between a maximum and minimum number of pixels on the screen"): the ORIGINAL
// formula picked a fixed CELL COUNT per axis from zoom alone (`BASE_RESOLUTION * sqrt(zoom)`),
// which means cell SIZE (world units) was actually `boundsWidth / count` -- coupled to each
// layer's own bounds extent, exactly the coupling the question called out (a huge-bounds layer's
// cells silently got huge too, at the identical zoom/resolution numbers a small-bounds layer used).
// Fixed by reusing the app's OWN existing zoom-level grid table (`svg_grid.tsx`'s `GRID_LEVELS`,
// the same one driving the visible background reference dot-grid) directly: cell SIZE is now
// `gridLevelWidth(currentGridLevelIndex(zoom))` -- a pure function of zoom, independent of any
// layer's bounds, stepping in the SAME discrete 5x intervals the background grid already steps in
// (so height-map cells visually align with that grid at every zoom level, a free side benefit of
// reusing the table instead of inventing a parallel one). Cell COUNT (the actual `resolution`
// number sent to the backend) is then DERIVED per layer as `boundsExtent / cellSize`, clamped to
// [MIN_RESOLUTION, MAX_RESOLUTION] purely as a real-DOM-element-count safety ceiling/floor, not as
// the thing driving cell size -- "always between a maximum and minimum number of pixels on
// screen" is exactly what the grid-level table was already built to guarantee for the background
// grid, now inherited here for free.
const MIN_RESOLUTION = 20;
const MAX_RESOLUTION = 400; // hard ceiling -- resolution^2 real DOM <rect> elements, not free
// Direct follow-up ask ("the resolution of the height maps shapes shall be one level deeper than
// what is currently used"): one level FINER than the background grid's own current level -- a
// higher `GRID_LEVELS` index means a SMALLER `w` (see that table's own construction, `w` scales
// by `GRID_LEVEL_RATIO^-offset`), so "one level deeper" is `currentGridLevelIndex(zoom) + 1`,
// clamped to the table's own last real index (the final entry's `maxZoom` is already `Infinity`,
// so there's no valid level past it).
const resolutionForBounds = (zoom: number, boundsWidth: number, boundsHeight: number): number => {
  const levelIndex = Math.min(currentGridLevelIndex(zoom) + 1, GRID_LEVEL_COUNT - 1);
  const cellSize = gridLevelWidth(levelIndex);
  const longerExtent = Math.max(boundsWidth, boundsHeight, 1e-9);
  const cellCount = Math.round(longerExtent / cellSize);
  return Math.max(MIN_RESOLUTION, Math.min(MAX_RESOLUTION, cellCount));
};

interface GridResult {
  heights: (number | null)[][];
  gridWidth: number;
  gridHeight: number;
  minHeight: number;
  maxHeight: number;
  /** Direct ask ("the Strokes and inserted element shall get an outline and shall be clickable
   *  and editable like our shapes"): {subLayerId: geom_to_coords(...)} for every LayerDraft
   *  inside this composite, in WORLD space (already reflects each sub-layer's own `transform`) --
   *  see `/api/height-layers/preview`'s own doc comment on `layerFootprints`. */
  layerFootprints: Record<string, number[][][][]>;
  /** BUG FIX (direct catch: "its way to coarse. its not adapting to the zoom level"): the rect
   *  actually FETCHED/sampled -- the layer's own full `bounds` intersected with the current
   *  viewport (see the fetch effect's own doc comment on why) -- NOT necessarily `layer.bounds`
   *  itself. Rendering must use THIS rect for cell positions, not `layer.bounds`, since a fetch
   *  covering only the visible sub-region is sized differently. */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

/** Renders each visible Height Map Layer as a real grid of native SVG `<rect>` cells (direct ask:
 *  "in the svg i want to see a fine grid that shows the heightmap. that height map shall also be
 *  colored according to height" -- and the clarifying correction that followed: "i thought that
 *  you are not implementing pixels data but contionous functions" -- the underlying
 *  `HeightLayer`/`HeightFunction` model on the backend stays a real continuous function; `heights`
 *  here is a finite SAMPLING of it taken purely for this vector rendering, the same relationship a
 *  smooth curve has to the polyline of points an SVG `<path>` actually draws from it -- not a
 *  rasterized/pixel reduction of the model itself). GRID LINES are the dominant visual element,
 *  fill is a light tint only (follow-up: "i also am less interested in the color than in the grid
 *  lines (a bit like in the example pictures)" -- referring back to the wavy-checkerboard/
 *  wireframe-sphere reference images that originally motivated this whole feature).
 *
 *  Fetches its OWN `heights` grid per layer (independent of whatever `HeightMapLabPanel` instance
 *  may or may not currently be open for that layer), RE-FETCHING as zoom changes so the sampled
 *  resolution actually tracks how much detail is visible on screen (see `resolutionForZoom`'s own
 *  doc comment -- a fixed resolution regardless of zoom would just be a raster image wearing a
 *  grid costume). Portaled into the main SVG root exactly like `SvgImageLayers.tsx` does for Image
 *  Layers, so this genuinely lives in the same `<svg>` every other layer renders into, not a
 *  separate element tree. */
export default function SvgHeightMapLayers({ svgRef, layers, shapesFullData, onSelectSubLayer }: Props) {
  const [gridsById, setGridsById] = useState<Record<string, GridResult>>({});
  const requestGenRef = useRef<Record<string, number>>({});
  const zoom = useEditorStore(s => s.zoom);
  const viewBoxCenter = useEditorStore(s => s.viewBoxCenter);
  // Tracks a signature of what was actually last FETCHED per layer (its own spec content + the
  // resolution used) -- re-fetching only when this signature changes means a small zoom wiggle
  // that still rounds to the same cell count doesn't refire a request, while either a real zoom
  // change (different resolution) or a content edit (different spec, same resolution) does.
  const fetchedSignatureRef = useRef<Record<string, string>>({});
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Fetch each visible layer's own sampled grid whenever its own layer stack/bounds change, OR
  // the zoom level changes enough to call for a different resolution (see `resolutionForBounds`'s
  // own doc comment on why this exists at all). Debounced so a smooth zoom drag doesn't fire a
  // request per animation frame. Keyed by a plain JSON signature (not just layer.id) so an edit
  // to an already-fetched layer re-fetches -- `layers`/`bounds` live on the layer object itself
  // (persisted), so this effect's dependency is just "the layers array reference changed," which
  // happens on every relevant edit via `onUpdateLayerProps`'s immutable update.
  // BUG FIX (direct catch: "its way to coarse. its not adapting to the zoom level"): fetching/
  // sampling the layer's own FULL `bounds` every time was harmless back when a fresh layer
  // defaulted to a 4,000-unit bounds -- but that default is now 400,000 units (direct ask: "make
  // the height layer apply everywhere by default... make it 100x bigger"), and `resolutionForBounds`
  // caps the total cell COUNT at `MAX_RESOLUTION` (400) as a real-DOM-element-count safety limit --
  // so `cellCount = 400,000 / cellSize` blows straight past that cap at almost any zoom, PERMANENTLY
  // clamping to 400 cells across the full 400,000 units (1,000-unit cells) regardless of zoom. The
  // cap was never meant to be the thing setting cell size, just a ceiling for a genuinely large
  // VISIBLE area -- fixed by only fetching/rendering the layer's bounds INTERSECTED with the
  // current viewport (same "why sample what's off-screen" reasoning as the height-map-to-3D-import
  // fix): the visible extent stays a few thousand units regardless of how big the authoring bounds
  // are, so the cap only ever kicks in for a genuinely dense view, and cell size tracks zoom again.
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      // BUG FIX (live catch: "only the center rectangle of the screen shows the colored height
      // map grid - panning will shift that window and reveal the heightmap to the side"): a plain
      // `10000 / zoom` square (matching `CanvasViewSync.tsx`'s own viewBox formula) is the SVG's
      // own viewBox size, but the root SVG's default `preserveAspectRatio="xMidYMid meet"` fits
      // that square into the drawing area's actual (usually wider-than-tall) CSS box -- the truly
      // VISIBLE world rect is bigger on whichever axis the container is wider on, not a plain
      // square. Deriving it from `getScreenCTM()` instead of re-deriving the aspect-ratio math by
      // hand sidesteps that entirely -- ask the browser what world coordinates the actual visible
      // corners map to. Padded 25% per axis on top of that (direct ask: "if its a performance
      // guard to only render pixels in view... ensure to cover the full screen with a small
      // padding") so a small pan/zoom doesn't show a raw unfetched edge before the next debounced
      // fetch lands.
      const ctm = svgRef.getScreenCTM();
      const rect = svgRef.getBoundingClientRect();
      let visMinX = viewBoxCenter.x - 5000, visMaxX = viewBoxCenter.x + 5000;
      let visMinY = viewBoxCenter.y - 5000, visMaxY = viewBoxCenter.y + 5000;
      if (ctm) {
        const inv = ctm.inverse();
        const pt = svgRef.createSVGPoint();
        const toWorld = (px: number, py: number) => { pt.x = px; pt.y = py; return pt.matrixTransform(inv); };
        const corners = [
          toWorld(rect.left, rect.top), toWorld(rect.right, rect.top),
          toWorld(rect.left, rect.bottom), toWorld(rect.right, rect.bottom),
        ];
        const rawMinX = Math.min(...corners.map(c => c.x)), rawMaxX = Math.max(...corners.map(c => c.x));
        const rawMinY = Math.min(...corners.map(c => c.y)), rawMaxY = Math.max(...corners.map(c => c.y));
        const padX = (rawMaxX - rawMinX) * 0.25, padY = (rawMaxY - rawMinY) * 0.25;
        visMinX = rawMinX - padX; visMaxX = rawMaxX + padX;
        visMinY = rawMinY - padY; visMaxY = rawMaxY + padY;
      }
      for (const layer of layers) {
        if (!layer.visible) continue;
        const { minX, minY, maxX, maxY } = layer.bounds;
        const fetchMinX = Math.max(minX, visMinX), fetchMaxX = Math.min(maxX, visMaxX);
        const fetchMinY = Math.max(minY, visMinY), fetchMaxY = Math.min(maxY, visMaxY);
        if (fetchMaxX <= fetchMinX || fetchMaxY <= fetchMinY) continue; // layer entirely off-screen
        const fetchBounds = { minX: fetchMinX, minY: fetchMinY, maxX: fetchMaxX, maxY: fetchMaxY };
        // Resolution computed PER LAYER now (each layer's own VISIBLE extent), not once globally
        // -- see `resolutionForBounds`'s own doc comment for why cell SIZE no longer depends on
        // extent at all, only the resulting cell COUNT does.
        const targetResolution = resolutionForBounds(zoom, fetchMaxX - fetchMinX, fetchMaxY - fetchMinY);
        // `shapesFullData` folded into the signature too -- a masked layer must re-fetch when the
        // referenced shape's geometry itself changes, not just when this layer's own stack/bounds
        // do (the "stays live" behavior this feature was explicitly asked for). `fetchBounds`
        // itself is part of the signature (not just `layer.bounds`) so panning re-fetches too.
        const signature = `${targetResolution}|${JSON.stringify(fetchBounds)}|${JSON.stringify(layer.layers)}|${layer.blendMode ?? 'override'}|${JSON.stringify(shapesFullData ?? {})}`;
        if (fetchedSignatureRef.current[layer.id] === signature) continue; // nothing actually changed
        fetchedSignatureRef.current[layer.id] = signature;
        const myGen = (requestGenRef.current[layer.id] ?? 0) + 1;
        requestGenRef.current[layer.id] = myGen;
        fetch('/api/height-layers/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            layers: layer.layers.map(draftToSpec),
            bounds: fetchBounds,
            resolution: targetResolution,
            blendMode: layer.blendMode ?? 'override',
            shapes: shapesFullData ?? {},
          }),
        })
          .then(r => r.json())
          .then(data => {
            if (requestGenRef.current[layer.id] !== myGen) return; // superseded
            if (data.error) return;
            setGridsById(prev => ({
              ...prev,
              [layer.id]: {
                heights: data.heights, gridWidth: data.gridWidth, gridHeight: data.gridHeight,
                minHeight: data.minHeight, maxHeight: data.maxHeight,
                layerFootprints: data.layerFootprints ?? {},
                bounds: fetchBounds,
              },
            }));
          })
          .catch(() => {});
      }
    }, 250);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  // `viewBoxCenter` changes continuously during a pan drag -- intentionally left unquantized here
  // (unlike `svg_grid.tsx`'s own `panAnchor`): this effect re-arms its 250ms debounce on every
  // dependency change without ever actually calling `fetch` until the timer fires, so a fast pan
  // gesture never fires more than one real request -- exactly once, for wherever the user stops.
  }, [layers, zoom, viewBoxCenter, shapesFullData]);

  return createPortal(
    <g id="height-map-layers" className="height-map-layer-group">
      {layers.map(layer => {
        if (!layer.visible) return null;
        const grid = gridsById[layer.id];
        if (!grid) return null;
        const { minX, minY, maxX, maxY } = grid.bounds;
        const cellW = (maxX - minX) / grid.gridWidth;
        const cellH = (maxY - minY) / grid.gridHeight;
        const span = Math.max(grid.maxHeight - grid.minHeight, 1e-9);
        const cells: React.ReactElement[] = [];
        for (let row = 0; row < grid.gridHeight; row++) {
          for (let col = 0; col < grid.gridWidth; col++) {
            const h = grid.heights[row]?.[col];
            if (h === null || h === undefined) continue; // uncovered -- leave transparent
            const t = (h - grid.minHeight) / span;
            cells.push(
              <rect
                key={`${row}_${col}`}
                x={minX + col * cellW}
                y={minY + row * cellH}
                width={cellW}
                height={cellH}
                fill={heightToColor(t)}
                fillOpacity={0.25}
                stroke={heightToLineColor(t)}
                strokeWidth={Math.max(cellW, cellH) * 0.06}
                style={{ pointerEvents: 'none' }}
              />
            );
          }
        }
        // Direct ask ("the Strokes and inserted element shall get an outline and shall be
        // clickable and editable like our shapes"): one real outline `<path>` per sub-layer
        // (LayerDraft), built from `layerFootprints` -- a visible boundary PLUS a click target
        // (unlike the height-colored `<rect>` cells above, which stay `pointer-events: none` so
        // they never steal clicks meant for the canvas underneath).
        const outlines: React.ReactElement[] = [];
        for (const [subLayerId, parts] of Object.entries(grid.layerFootprints)) {
          for (let partIdx = 0; partIdx < parts.length; partIdx++) {
            const rings = parts[partIdx];
            const d = rings.map(ring => `M ${ring.map(([x, y]) => `${x},${y}`).join(' L ')} Z`).join(' ');
            outlines.push(
              <path
                key={`outline_${subLayerId}_${partIdx}`}
                d={d}
                fill="none"
                stroke="#f89441"
                strokeWidth={Math.max(cellW, cellH) * 0.5}
                strokeOpacity={0.85}
                style={{ pointerEvents: onSelectSubLayer ? 'stroke' : 'none', cursor: onSelectSubLayer ? 'pointer' : undefined }}
                onClick={onSelectSubLayer ? () => onSelectSubLayer(layer.id, subLayerId) : undefined}
              />
            );
          }
        }
        return <g key={layer.id}>{cells}{outlines}</g>;
      })}
    </g>,
    svgRef
  );
}
