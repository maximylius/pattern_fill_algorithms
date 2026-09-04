/** Font Creator character-set + grid ordering — FONT_CREATOR.md §1/§5/§32b.
 *
 * Target coverage: Adobe Latin-1 (a font-industry glyph-coverage standard, superset of the
 * original hand-picked character list) — see the FONT_CREATOR.md discussion for why this was
 * chosen over a raw encoding like ISO-8859-15. Display order, agreed in that same discussion:
 * A-Z, a-z, digits/punctuation, ÄÖÜäöüß, then the rest of Adobe Latin-1 grouped by base letter
 * (uppercase immediately followed by its own lowercase), alphabetical by base letter. This is a
 * pure UI/display-order concern -- glyphs are still looked up by `unicode`, nothing here is
 * persisted per-font.
 */

import { lowestUnusedLabel } from '../../utils/labelUtils';

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const DIGITS_SYMBOLS = '0123456789!?.,:;"\'()[]{}<>_&@#$€%*+-=/|\\~^';
const GERMAN_UMLAUTS = 'ÄÖÜäöüß';

// Base letters (alphabetical) that have extended-Latin diacritic pairs in Adobe Latin-1, each as
// [uppercase group, lowercase group] so upper-then-lower-per-group ordering falls out naturally.
const DIACRITIC_GROUPS: [string, string][] = [
  ['ÀÁÂÃÅ', 'àáâãå'],
  ['Ç', 'ç'],
  ['ÈÉÊË', 'èéêë'],
  ['ÌÍÎÏ', 'ìíîï'],
  ['Ñ', 'ñ'],
  ['ÒÓÔÕ', 'òóôõ'],
  ['ÙÚÛ', 'ùúû'],
  ['Ý', 'ý'],
];

/** Ordered list of characters the grid ships with by default, in display order. */
export const DEFAULT_GLYPH_ORDER: string[] = [
  ...UPPER, ...LOWER, ...DIGITS_SYMBOLS, ...GERMAN_UMLAUTS,
  ...DIACRITIC_GROUPS.flatMap(([up, low]) => [...up, ...low]),
];

export const DEFAULT_UNICODE_ORDER: number[] = DEFAULT_GLYPH_ORDER.map(ch => ch.codePointAt(0)!);

/** Grid column count -- matches the original "first column capitals, second lowercase, then the
 *  rest spread across further columns" idea loosely: chunked into fixed-height columns for
 *  layout purposes only (FontGrid.tsx consumes this, not a persisted concept). */
export const GLYPH_COLUMN_HEIGHT = 26;

export function unicodeToChar(unicode: number): string {
  return String.fromCodePoint(unicode);
}

/** Label for a shape created via "Use default glyph": the plain glyph character if that name
 *  isn't already taken by another shape, else "{char} (default)" (and, if THAT'S also taken,
 *  numbered from there via the same `lowestUnusedLabel` scheme already used for auto-named image
 *  layers -- no separate fallback logic reinvented). */
export function computeDefaultGlyphLabel(glyphChar: string, existingLabels: string[]): string {
  if (!existingLabels.includes(glyphChar)) return glyphChar;
  return lowestUnusedLabel(`${glyphChar} (default)`, existingLabels);
}

/** Label for one stroke/shape within a glyph variant: positional, not collision-checked (each
 *  variant's strokes are numbered in the order they were assigned) -- variant 1 (index 0) is
 *  implicit ("A 1", "A 2", ...), variant 2+ gets a ".{n}" suffix on the glyph char
 *  ("A.2 1", "A.2 2", ...). */
export function computeStrokeLabel(glyphChar: string, variantIndex: number, strokeIndex: number): string {
  const variantPrefix = variantIndex === 0 ? glyphChar : `${glyphChar}.${variantIndex + 1}`;
  return `${variantPrefix} ${strokeIndex + 1}`;
}

/** Go-To field lookup: accepts a literal character or a numeric/hex unicode string ("65", "U+0041",
 *  "0x41") and returns the resolved unicode code point (regardless of whether it's part of the
 *  default grid set -- callers scroll/select it if a matching cell exists, else no-op). */
export function resolveGoToInput(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const hexMatch = /^(?:U\+|0x)([0-9a-fA-F]+)$/.exec(trimmed);
  if (hexMatch) return parseInt(hexMatch[1], 16);
  if (/^\d+$/.test(trimmed) && trimmed.length > 1) return parseInt(trimmed, 10);
  return trimmed.codePointAt(0) ?? null;
}
