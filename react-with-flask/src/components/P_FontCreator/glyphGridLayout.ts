import type { FontLayerMeta } from '../P_Shapes/LayerList/useUnifiedLayers';
import type { ShapeRings } from '../../types';
import { DEFAULT_UNICODE_ORDER, GLYPH_COLUMN_HEIGHT } from './glyphCharacterSet';

/** Single source of truth for the glyph grid's world-space geometry -- FontGrid.tsx (rendering),
 *  the "click a cell to zoom+focus" handler, and the "use default glyph" shape-creation action all
 *  need the EXACT same cell position/baseline math; previously this only lived inline in
 *  FontGrid.tsx, which would have made it easy for the zoom/shape-placement code to silently drift
 *  out of sync with what's actually drawn. */

export const CELL_SIZE = 1000;
export const CELL_GAP = 80;
export const CELL_PAD = CELL_SIZE * 0.10;

export function getCellIndex(unicode: number): number {
  return DEFAULT_UNICODE_ORDER.indexOf(unicode);
}

export function getCellOrigin(unicode: number): { x: number; y: number } | null {
  const idx = getCellIndex(unicode);
  if (idx < 0) return null;
  const col = Math.floor(idx / GLYPH_COLUMN_HEIGHT);
  const row = idx % GLYPH_COLUMN_HEIGHT;
  const stepX = CELL_SIZE + CELL_GAP;
  const stepY = CELL_SIZE + CELL_GAP;
  return { x: col * stepX, y: row * stepY };
}

export type GlyphBaselineTransform = { originX: number; originY: number; baselineY: number; scale: number; innerSize: number };

// Baseline ("the zero line") is a FIXED point within the cell -- it must not move when
// ascender/capHeight/xHeight/descender are edited (Global Options), only those other lines
// should move relative to it. Scale is likewise derived from `unitsPerEm` (the font's own fixed
// unit grid), not from the ascender-descender span, for the same reason: an em-span-based scale
// would rescale (and baselineY would shift) every time any metric value changed.
const BASELINE_FRACTION = 0.7; // fraction of the padded inner area, down from its top

/** World-space transform for placing glyph-local geometry (baseline at local y=0, opentype's
 *  already-SVG-oriented y-down convention -- see FontGrid.tsx's coordinate note) into a specific
 *  cell: translate by (originX, originY + baselineY) then scale by `scale`, uniformly. */
export function getGlyphBaselineTransform(unicode: number, fontLayer: FontLayerMeta): GlyphBaselineTransform | null {
  const origin = getCellOrigin(unicode);
  if (!origin) return null;
  const metrics = fontLayer.baseFont;
  const upm = metrics?.unitsPerEm || 1000;
  const innerSize = CELL_SIZE - 2 * CELL_PAD;
  const scale = (innerSize * 0.65) / upm;
  const baselineY = CELL_PAD + innerSize * BASELINE_FRACTION;
  return { originX: origin.x, originY: origin.y, baselineY, scale, innerSize };
}

/** World-space (canvas) bounding box of a glyph's cell -- for zoom-to-fit. */
export function getCellWorldBounds(unicode: number): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const origin = getCellOrigin(unicode);
  if (!origin) return null;
  return { minX: origin.x, minY: origin.y, maxX: origin.x + CELL_SIZE, maxY: origin.y + CELL_SIZE };
}

/** Transform glyph-local rings (as traced from a base font, or any glyph-local geometry) into
 *  this cell's world-space coordinates, for creating a real, editable dumb shape from them. */
export function transformRingsToCell(rings: ShapeRings, t: GlyphBaselineTransform): ShapeRings {
  return rings.map(({ exterior, holes }) => ({
    exterior: exterior.map(([x, y]) => [t.originX + CELL_PAD + x * t.scale, t.originY + t.baselineY + y * t.scale] as [number, number]),
    holes: holes.map(hole => hole.map(([x, y]) => [t.originX + CELL_PAD + x * t.scale, t.originY + t.baselineY + y * t.scale] as [number, number])),
  }));
}
