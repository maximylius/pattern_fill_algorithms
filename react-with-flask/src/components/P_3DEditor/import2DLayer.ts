import type { Point, ShapeRecord, ShapeRings, ShapesDict } from '../../types';
import { SvgColorGroupedShape, SvgGroupShape } from '../P_Shapes/VectorShape/svg_shape';

export interface LayerBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Style fallback for shapes with no `styleOverride` of their own -- "r g b" (0-255) format
 *  matching `ShapesLayerMeta.color`/`edgeColor`, as published via `layerNamesRegistry`. */
export interface LayerStyle {
  color?: string | null;
  edgeColor?: string | null;
  /** The layer's "Layer Color" background rect fill (ROADMAP 45) -- painted behind every shape,
   *  same as it renders behind shapes in the 2D editor's own canvas. */
  backgroundColor?: string | null;
}

function rgbTripleToCss(rgb: string | null | undefined): string | undefined {
  if (!rgb) return undefined;
  const parts = rgb.trim().split(/\s+/).map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return undefined;
  return `rgb(${parts[0]}, ${parts[1]}, ${parts[2]})`;
}

/** Visibility toggling in this app is purely DOM-level (svg.js's `.hide()/.show()` set/clear
 *  `style.display: none` on the shape's own SVG node -- see `svg_shape.ts`) rather than a
 *  serializable field on `ShapeRecord`. `SvgShape.node` is public, so this checks it directly
 *  rather than needing any change to that shared file. */
function isShapeVisible(shape: ShapeRecord): boolean {
  return (shape.shapeInstance.node as unknown as SVGElement).style.display !== 'none';
}

function visibleShapesOf(shapesDict: ShapesDict | undefined): ShapeRecord[] {
  if (!shapesDict) return [];
  return Object.values(shapesDict).filter(isShapeVisible);
}

/** Shared bbox computation -- the actual extent of a layer's VISIBLE shapes (not the editor's
 *  full/infinite canvas plane, and not hidden shapes either), used both by the raster preview
 *  below and by the real warp round-trip (`materializeWarpedShapes.ts`'s caller) so both stay
 *  geometrically consistent with each other. Returns null for an empty/all-hidden layer. */
export function computeLayerBounds(shapesDict: ShapesDict | undefined): LayerBounds | null {
  const shapes = visibleShapesOf(shapesDict);
  if (shapes.length === 0) return null;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const shape of shapes) {
    for (const { exterior } of shape.shapeInstance.rings) {
      for (const [x, y] of exterior) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (!isFinite(minX) || !isFinite(minY) || !isFinite(maxX) || !isFinite(maxY)) return null;
  return { minX, minY, maxX, maxY };
}

/** Plain-array wire format for `/api/project-2d-layer/warp`'s `shapes` field -- VISIBLE shapes
 *  only, matching `computeLayerBounds`/`renderLayerToCanvas`. */
export function shapesDictToWirePayload(shapesDict: ShapesDict): { id: string; rings: { exterior: Point[]; holes: Point[][] }[] }[] {
  return visibleShapesOf(shapesDict).map(shape => ({
    id: shape.id,
    rings: shape.shapeInstance.rings.map(r => ({ exterior: r.exterior, holes: r.holes })),
  }));
}

/** One fillable/strokeable piece of a shape's geometry, already resolved to its actual on-screen
 *  color -- see `resolveShapeRenderParts`. Usually one part per shape; a group-color-ruled or
 *  per-ring-styled shape yields several, one per distinct color bucket. */
interface RenderPart {
  rings: ShapeRings;
  fill: string;
  stroke?: string;
  strokeWidth: number;
  opacity: number;
}

/** Reads a color straight off a live (possibly `display:none`-ancestor) SVG element via
 *  `getComputedStyle` -- non-layout presentation properties like `fill`/`stroke` resolve
 *  correctly regardless of whether the element or an ancestor is hidden, so this works even
 *  while the 2D editor page isn't the currently-visible one. Returns undefined for `'none'`
 *  (explicitly no stroke) or an empty computed value. */
function computedColor(el: SVGElement, prop: 'fill' | 'stroke'): string | undefined {
  const v = getComputedStyle(el)[prop];
  return v && v !== 'none' ? v : undefined;
}

/** Resolves a shape down to the exact colors it actually renders with in the 2D editor --
 *  individual `styleOverride`, this layer's own color, a group-color-rule's per-bucket colors, or
 *  the CSS class-based type default -- by reading the shape's own live SVG rendering rather than
 *  re-deriving the resolution priority ourselves (that logic already lives in `P_Shapes.tsx`'s
 *  colorPriority effect and `useGroupColorRule.ts`, baked into the node/its paths; duplicating it
 *  here would just be a second place to keep in sync). Three cases, by shape-instance kind:
 *  - `SvgColorGroupedShape` (a group-color-ruled shape): each `colorGroups` bucket already carries
 *    its own resolved rings + hex color as a plain property -- no DOM read needed at all.
 *  - `SvgGroupShape` (one `<path>` per ring, e.g. multi-polygon pattern output): `pathNodes` is
 *    index-aligned with `rings`, so each ring gets its own computed fill/stroke.
 *  - Anything else (a plain single-path shape): one computed fill/stroke for the whole shape. */
function resolveShapeRenderParts(shape: ShapeRecord, fallbackColor: string, fallbackEdgeColor?: string): RenderPart[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const inst = shape.shapeInstance as any;
  const strokeWidth = shape.styleOverride?.linewidth ?? 1;
  const rootNode = inst.node as unknown as SVGElement;
  const opacity = shape.styleOverride?.opacity ?? parseFloat(getComputedStyle(rootNode).opacity || '1') ?? 1;

  if (inst instanceof SvgColorGroupedShape) {
    const stroke = shape.styleOverride?.edgecolor ?? fallbackEdgeColor;
    return inst.colorGroups.map(cg => ({ rings: cg.rings, fill: cg.color, stroke, strokeWidth, opacity }));
  }

  if (inst instanceof SvgGroupShape) {
    const nodes = inst.pathNodes;
    return (inst.rings as ShapeRings).map((ring, i) => {
      const node = nodes[i] as unknown as SVGElement | undefined;
      const fill = (node && computedColor(node, 'fill')) ?? fallbackColor;
      const stroke = (node && computedColor(node, 'stroke')) ?? fallbackEdgeColor;
      return { rings: [ring], fill, stroke, strokeWidth, opacity };
    });
  }

  const fill = computedColor(rootNode, 'fill') ?? fallbackColor;
  const stroke = computedColor(rootNode, 'stroke') ?? fallbackEdgeColor;
  return [{ rings: inst.rings as ShapeRings, fill, stroke, strokeWidth, opacity }];
}

/** Rasterizes one 2D-editor shapes layer's current geometry into a canvas, cropped to the actual
 *  extent of its VISIBLE shapes (not the editor's full/infinite canvas plane, and not hidden
 *  shapes -- a shape toggled off in the 2D editor shouldn't appear in the 3D projection either).
 *  Reads plain numeric ring data (`shapeInstance.rings`) directly from the store for GEOMETRY
 *  (bounds/positions), since a `display:none`-hidden SVG's `getBBox()` reads as empty/zero in most
 *  browsers -- but reads actual COLOR straight off each shape's live rendering (`getComputedStyle`/
 *  `colorGroups`, see `resolveShapeRenderParts`), since non-layout presentation properties resolve
 *  correctly regardless of page visibility. Callers re-run this from a live `shapesPerLayer`
 *  subscription, so drawing a new shape (or recoloring one) and switching back to the 3D editor
 *  just shows it, no explicit re-sync step needed. (Per-shape visibility IS read from the DOM node
 *  directly -- see `isShapeVisible` -- since that state isn't in the data model at all.)
 *
 *  `layerStyle` (optional): last-resort fallback color/edge-color (this layer's own face/edge
 *  color) for the rare case a shape's computed style comes back empty. */
export function renderLayerToCanvas(shapesDict: ShapesDict | undefined, maxDimension = 512, layerStyle?: LayerStyle): HTMLCanvasElement | null {
  const shapes = visibleShapesOf(shapesDict);
  if (shapes.length === 0) return null;

  const bounds = computeLayerBounds(shapesDict);
  if (!bounds) return null;
  const { minX, minY, maxX, maxY } = bounds;

  const width = Math.max(maxX - minX, 1);
  const height = Math.max(maxY - minY, 1);
  const scale = maxDimension / Math.max(width, height);
  const canvasW = Math.max(1, Math.round(width * scale));
  const canvasH = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const toCanvasPoint = ([x, y]: Point): [number, number] => [(x - minX) * scale, (y - minY) * scale];

  const ringsToPath2D = (rings: ShapeRings): Path2D => {
    const path = new Path2D();
    for (const { exterior, holes } of rings) {
      for (const ring of [exterior, ...holes]) {
        if (ring.length === 0) continue;
        const [sx, sy] = toCanvasPoint(ring[0]);
        path.moveTo(sx, sy);
        for (let i = 1; i < ring.length; i++) {
          const [px, py] = toCanvasPoint(ring[i]);
          path.lineTo(px, py);
        }
        path.closePath();
      }
    }
    return path;
  };

  const fallbackColor = rgbTripleToCss(layerStyle?.color) ?? '#808080';
  const fallbackEdgeColor = rgbTripleToCss(layerStyle?.edgeColor);

  const backgroundColor = rgbTripleToCss(layerStyle?.backgroundColor);
  if (backgroundColor) {
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, canvasW, canvasH);
  }

  for (const shape of shapes) {
    for (const part of resolveShapeRenderParts(shape, fallbackColor, fallbackEdgeColor)) {
      const path = ringsToPath2D(part.rings);
      ctx.globalAlpha = part.opacity;
      ctx.fillStyle = part.fill;
      ctx.fill(path, 'evenodd');
      if (part.stroke) {
        ctx.strokeStyle = part.stroke;
        ctx.lineWidth = part.strokeWidth;
        ctx.stroke(path);
      }
    }
  }
  ctx.globalAlpha = 1;

  return canvas;
}
