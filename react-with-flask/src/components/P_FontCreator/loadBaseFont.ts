import type { Font } from 'opentype.js';
import { svgPathDToRings } from '../P_Shapes/VectorShape/textToRings';
import type { FontBaseMetrics, GlyphData, ShapeRings } from '../../types';
import { DEFAULT_UNICODE_ORDER, unicodeToChar } from './glyphCharacterSet';

/** Client-side base-font parsing for Font Creator, reusing the exact opentype.js API
 *  TextToolPanel.tsx already uses (lazy-loaded, WOFF/TTF/OTF supported natively) and the
 *  existing `svgPathDToRings` outline tracer (VectorShape/textToRings.ts) instead of writing a
 *  second SVG-path parser -- an imported glyph's outline is just another path 'd' string. */

export async function loadBaseFontFromArrayBuffer(buffer: ArrayBuffer): Promise<Font> {
  const opentype = await import('opentype.js');
  return opentype.parse(buffer);
}

export async function loadBaseFontFromUrl(url: string): Promise<Font> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching font from ${url}`);
  return loadBaseFontFromArrayBuffer(await res.arrayBuffer());
}

export function extractFontMetrics(font: Font, sourceFamilyName: string, sourceStyleName: string): FontBaseMetrics {
  const unitsPerEm = font.unitsPerEm || 1000;
  const os2 = (font.tables as Record<string, unknown> | undefined)?.os2 as
    { sTypoAscender?: number; sTypoDescender?: number; sCapHeight?: number; sxHeight?: number } | undefined;
  return {
    sourceFamilyName,
    sourceStyleName,
    unitsPerEm,
    ascender: font.ascender ?? os2?.sTypoAscender ?? Math.round(unitsPerEm * 0.8),
    descender: font.descender ?? os2?.sTypoDescender ?? -Math.round(unitsPerEm * 0.2),
    capHeight: os2?.sCapHeight ?? Math.round(unitsPerEm * 0.7),
    xHeight: os2?.sxHeight ?? Math.round(unitsPerEm * 0.5),
  };
}

/** Trace a single glyph's outline (at its native unitsPerEm scale, no font-size scaling applied
 *  here) into ShapeRings via the existing path-'d' ring tracer. Returns null if the font has no
 *  outline for this code point (e.g. missing glyph, whitespace). */
export function traceGlyphOutline(font: Font, unicode: number): ShapeRings | null {
  const glyph = font.charToGlyph(unicodeToChar(unicode));
  if (!glyph || !glyph.path || glyph.path.commands.length === 0) return null;
  const path = glyph.getPath(0, 0, font.unitsPerEm || 1000);
  const svg = path.toSVG(2);
  const m = svg.match(/\sd="([^"]+)"/);
  if (!m) return null;
  const rings = svgPathDToRings(m[1]);
  return rings.length > 0 ? rings : null;
}

/** Build the initial GlyphData set for the Adobe Latin-1 target character set
 *  (glyphCharacterSet.ts) -- every code point in the target set gets a cell, starting with NO
 *  variants (nothing drawn/overridden yet). Actual glyph editing produces `variants` later via
 *  the ordinary shape-drawing tools. Returned alongside a separate watermark-rings map so
 *  FontGrid can render the base font's own outline as a low-opacity reference without it being a
 *  real, user-editable variant. */
export function buildDefaultGlyphSet(font: Font): {
  glyphs: Record<number, GlyphData>;
  watermarks: Record<number, ShapeRings | null>;
  /** Base font's own advance width per glyph (font units, same space as the traced watermark
   *  rings) -- lets FontGrid/GlyphInspector draw the "how wide is this glyph" vertical guide
   *  lines (left origin + advance-width edge), the horizontal-axis counterpart to the
   *  baseline/x-height/cap-height/ascender/descender lines. */
  advanceWidths: Record<number, number>;
} {
  const glyphs: Record<number, GlyphData> = {};
  const watermarks: Record<number, ShapeRings | null> = {};
  const advanceWidths: Record<number, number> = {};
  for (const unicode of DEFAULT_UNICODE_ORDER) {
    const glyph = font.charToGlyph(unicodeToChar(unicode));
    glyphs[unicode] = {
      glyphName: glyph?.name || unicodeToChar(unicode),
      unicode,
      variants: [],
      overrides: {},
    };
    watermarks[unicode] = traceGlyphOutline(font, unicode);
    advanceWidths[unicode] = glyph?.advanceWidth ?? font.unitsPerEm ?? 1000;
  }
  return { glyphs, watermarks, advanceWidths };
}
