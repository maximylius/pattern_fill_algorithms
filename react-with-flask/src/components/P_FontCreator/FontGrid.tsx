import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { FontLayerMeta } from '../P_Shapes/LayerList/useUnifiedLayers';
import type { ShapeRings } from '../../types';
import { DEFAULT_UNICODE_ORDER, GLYPH_COLUMN_HEIGHT, unicodeToChar } from './glyphCharacterSet';
import { CELL_SIZE, CELL_GAP, CELL_PAD, getGlyphBaselineTransform, getCellOrigin } from './glyphGridLayout';
import PairRuleGrid from './PairRuleGrid';
import { ringsToPathD } from './ringsToPathD';

interface FontGridProps {
  svgRef: SVGSVGElement;
  fontLayer: FontLayerMeta;
  selectedUnicode: number | null;
  /** Fires only when a DIFFERENT cell than the currently active one is clicked -- clicking the
   *  already-active cell is a no-op (per the "click a letter to zoom+focus, then its bbox click
   *  does nothing" ask). */
  onSelectGlyph: (unicode: number) => void;
  onUseDefaultGlyph: (unicode: number) => void;
  /** ROADMAP item 4, first real slice: composes an accented glyph (e.g. "Ä") from the plain base
   *  letter's own drawn variant ("A") + the accent-mark contours isolated from the base font's own
   *  traced watermark, instead of only offering a full from-scratch re-trace. Bakes a real,
   *  immediately editable shape (not a live component reference -- that part of FONT_CREATOR.md
   *  §32c's design isn't built yet). Only ever called for a glyph in `composableAccentedUnicodes`. */
  onComposeAccentedGlyph: (unicode: number) => void;
  /** Which currently-empty glyphs are eligible for the "Compose from base + accent" button --
   *  NFD-decomposable AND the base letter already has a drawn variant. */
  composableAccentedUnicodes: Set<number>;
  onSelectVariant: (unicode: number, index: number) => void;
  onAddVariant: (unicode: number) => void;
  onSetVariantWeight: (unicode: number, variantId: string, weight: number) => void;
  /** Tags a variant as the dedicated master for a style ('regular'|'italic'|'bold'|'boldItalic') --
   *  P_Shapes.tsx's style-resolution effect looks this up first, before falling back to
   *  FontLayerMeta.styleFallback's transform config. Assigning a non-regular tag strips it from
   *  whichever other variant held it (enforced in P_Shapes.tsx), so each tag stays unique per glyph. */
  onSetVariantStyle: (unicode: number, variantId: string, style: 'regular' | 'italic' | 'bold' | 'boldItalic') => void;
  /** Deletes a variant AND its shapes (routes through the app's normal delete-shapes path, so
   *  undo/redo and the "will corrupt N dependent shapes" warning apply) -- fixes variants leaving
   *  orphaned, untracked shapes on the canvas when removed. */
  onDeleteVariant: (unicode: number, index: number) => void;
  /** Server-computed geometry for the currently selected glyph's italic/bold fallback, when that
   *  fallback's configured operation is topology-changing (Buffer, Simplify, ...) rather than a
   *  live SVG transform -- P_Shapes.tsx round-trips through `/api/chain/execute` (the same path
   *  ChainModulesPanel.tsx's own live chain preview uses) since these operations have no client-
   *  side equivalent. Null/undefined when no such fallback is active for the selected glyph. */
  fallbackGeometry?: ShapeRings | null;
  /** Candidate shapes (label + id) from this font layer's linked input layers, for the "import
   *  shapes" button -- built by P_Shapes.tsx since only it has access to shapesPerLayer for those
   *  OTHER layers. */
  importCandidates: { id: string; label: string }[];
  onImportShape: (unicode: number, shapeId: string) => void;
  /** ROADMAP item 9's remaining gap: assigns whatever's currently selected on canvas (unclaimed by
   *  any variant) into the focused glyph's active variant -- for a shape drawn outside the cell
   *  bounds (so auto-assign-on-draw never claims it) and not from a linked layer (so "import
   *  shape" doesn't offer it either). No-op when nothing eligible is selected. */
  onAssignSelectedShapes: () => void;
  onSetVariantFollowsMetrics: (unicode: number, variantId: string, followsMetrics: boolean) => void;
  /** ROADMAP item 3a: each glyph's currently active variant's REAL geometry (world coordinates,
   *  same space every shape lives in), for the pair-rule preview -- falls back to the base-font
   *  watermark (`previewWatermarks`/`fontLayer.watermarks`) only when a glyph has no drawn variant
   *  yet. P_Shapes.tsx builds this since only it has access to `shapes`. */
  activeVariantRingsByUnicode?: Record<number, ShapeRings | null>;
  onSetPairRule: (leftGlyphName: string, rightGlyphName: string, dx: number, dy: number) => void;
  onSetPairRandomization: (leftGlyphName: string, rightGlyphName: string, axis: 'dx' | 'dy', min: number, max: number) => void;
  onToggleGlyphStyleAxis: (unicode: number, axis: 'italic' | 'bold') => void;
  /** Live preview override: while a base font is staged (picked in the dropdown but not yet
   *  "Set as Default"), the grid shows THIS font's watermarks/metrics instead of the applied
   *  layer's, so switching the dropdown updates the canvas immediately. Falls back to
   *  fontLayer.watermarks/baseFont when not provided. */
  previewWatermarks?: Record<number, ShapeRings | null>;
  previewBaseFont?: FontLayerMeta['baseFont'];
  previewAdvanceWidths?: Record<number, number>;
}

const MAX_VARIANTS = 9;
const VARIANT_SQUARE = 55;
const VARIANT_GAP = 10;

/** Finite, portal-rendered glyph-cell grid -- NOT CanvasGrid/svg_grid.tsx's infinite zoom-tiled
 *  dot/tick grid (wrong shape for a fixed glyph layout, see FONT_CREATOR.md discussion). Cells
 *  are laid out in fixed columns (GLYPH_COLUMN_HEIGHT rows tall) in the agreed glyph order
 *  (glyphCharacterSet.ts), positioned via the shared glyphGridLayout.ts (also used by the
 *  click-to-zoom and "use default glyph" handlers in P_Shapes.tsx, so cell math can't drift out of
 *  sync between rendering and those actions). Only renders the reference grid + base-font
 *  watermark + per-cell metric guide lines + (for the active cell only) an on-canvas action button
 *  -- actual glyph geometry (variants) renders through the ordinary svg_shape.ts primitives on
 *  this layer's own shapesPerLayer entry, same as any other layer.
 *
 *  Coordinate note: opentype.js's getPath() already returns SVG-oriented coordinates (y grows
 *  downward, baseline at y=0, ascenders at NEGATIVE y) -- it's built to draw directly onto a
 *  canvas/SVG with no extra flip, same as TextToolPanel.tsx's existing use of font.getPath().
 *  Placing the origin at the cell's baseline and scaling POSITIVELY in both axes is correct. */
export default function FontGrid({
  svgRef, fontLayer, selectedUnicode, onSelectGlyph, onUseDefaultGlyph, onComposeAccentedGlyph, composableAccentedUnicodes, onSelectVariant, onAddVariant, onSetVariantWeight,
  onSetVariantStyle, onDeleteVariant, fallbackGeometry, activeVariantRingsByUnicode, importCandidates, onImportShape, onAssignSelectedShapes, onSetVariantFollowsMetrics, onSetPairRule, onSetPairRandomization, onToggleGlyphStyleAxis,
  previewWatermarks, previewBaseFont, previewAdvanceWidths,
}: FontGridProps) {
  const [importOpenFor, setImportOpenFor] = useState<number | null>(null);
  const [pairCandidateUnicode, setPairCandidateUnicode] = useState<number | null>(null);
  const cellsPerColumn = GLYPH_COLUMN_HEIGHT;
  const stepX = CELL_SIZE + CELL_GAP;
  const stepY = CELL_SIZE + CELL_GAP;
  const metrics = previewBaseFont ?? fontLayer.baseFont;
  const watermarks = previewWatermarks ?? fontLayer.watermarks;
  const advanceWidths = previewAdvanceWidths ?? fontLayer.advanceWidths;
  const previewLayer = previewBaseFont ? { ...fontLayer, baseFont: previewBaseFont } : fontLayer;

  return createPortal(
    <g className="font-grid" pointerEvents="none">
      {DEFAULT_UNICODE_ORDER.map((unicode, idx) => {
        const col = Math.floor(idx / cellsPerColumn);
        const row = idx % cellsPerColumn;
        const x = col * stepX;
        const y = row * stepY;
        const isSelected = selectedUnicode === unicode;
        const watermark = watermarks[unicode];
        const hasVariant = (fontLayer.glyphs[unicode]?.variants.length ?? 0) > 0;
        const t = getGlyphBaselineTransform(unicode, previewLayer);
        const innerSize = t?.innerSize ?? (CELL_SIZE - 2 * CELL_PAD);
        const baselineY = t?.baselineY ?? innerSize * 0.8 + CELL_PAD;
        const scale = t?.scale ?? 1;
        const guideY = (v: number) => baselineY - v * scale;

        return (
          <g key={unicode} transform={`translate(${x},${y})`}>
            <rect
              x={0} y={0} width={CELL_SIZE} height={CELL_SIZE}
              fill={isSelected ? 'rgba(111,66,193,0.08)' : 'none'}
              stroke={isSelected ? '#6f42c1' : '#ccc'}
              strokeWidth={isSelected ? 6 : 1.5}
              pointerEvents="all"
              style={{ cursor: isSelected ? 'default' : 'pointer' }}
              onClick={() => { if (!isSelected) onSelectGlyph(unicode); }}
            />
            {/* 10% padding guide */}
            <rect
              x={CELL_PAD} y={CELL_PAD} width={innerSize} height={innerSize}
              fill="none" stroke="#eee" strokeWidth={1} pointerEvents="none"
            />
            {/* Per-cell metric helper lines (FONT_CREATOR.md guide-line note: baseline/x-height/
                cap-height/ascender/descender), only once a base font is loaded. Widths are fixed
                WORLD units (not zoom-relative) sized to actually be visible at a 1000-unit cell
                scale -- the first version used sub-1-unit widths, invisible except the thickest. */}
            {metrics && (
              <>
                <line x1={CELL_PAD} y1={guideY(0)} x2={CELL_PAD + innerSize} y2={guideY(0)} stroke="#0d6efd" strokeWidth={5} />
                <line x1={CELL_PAD} y1={guideY(metrics.xHeight)} x2={CELL_PAD + innerSize} y2={guideY(metrics.xHeight)} stroke="#28a745" strokeWidth={3} strokeDasharray="18,14" />
                <line x1={CELL_PAD} y1={guideY(metrics.capHeight)} x2={CELL_PAD + innerSize} y2={guideY(metrics.capHeight)} stroke="#fd7e14" strokeWidth={3} strokeDasharray="18,14" />
                <line x1={CELL_PAD} y1={guideY(metrics.ascender)} x2={CELL_PAD + innerSize} y2={guideY(metrics.ascender)} stroke="#e83e8c" strokeWidth={3} strokeDasharray="14,10" />
                <line x1={CELL_PAD} y1={guideY(metrics.descender)} x2={CELL_PAD + innerSize} y2={guideY(metrics.descender)} stroke="#e83e8c" strokeWidth={3} strokeDasharray="14,10" />
                {/* Vertical guide lines marking the glyph's WIDTH -- left origin (pen start) and
                    the advance-width edge (pen end / where the next glyph begins). Horizontal-
                    axis counterpart to the baseline/x-height/etc. lines above. */}
                <line x1={CELL_PAD} y1={CELL_PAD} x2={CELL_PAD} y2={CELL_PAD + innerSize} stroke="#6f42c1" strokeWidth={2} strokeDasharray="10,8" />
                <line
                  x1={CELL_PAD + (advanceWidths[unicode] ?? 0) * scale} y1={CELL_PAD}
                  x2={CELL_PAD + (advanceWidths[unicode] ?? 0) * scale} y2={CELL_PAD + innerSize}
                  stroke="#6f42c1" strokeWidth={2} strokeDasharray="10,8" />
              </>
            )}
            {/* Base-font watermark, low opacity, only shown while no user variant overrides it */}
            {watermark && !hasVariant && (
              <path
                d={ringsToPathD(watermark)}
                transform={`translate(${CELL_PAD},${baselineY}) scale(${scale},${scale})`}
                fill="#999" opacity={0.25} pointerEvents="none"
              />
            )}
            {!watermark && !hasVariant && (
              <text x={CELL_SIZE / 2} y={CELL_SIZE / 2} textAnchor="middle" dominantBaseline="central"
                fontSize={CELL_SIZE * 0.5} fill="#ccc" pointerEvents="none">
                {unicodeToChar(unicode)}
              </text>
            )}
            <text x={CELL_PAD} y={CELL_SIZE - CELL_PAD * 0.3} fontSize={CELL_SIZE * 0.06} fill="#aaa" pointerEvents="none">
              U+{unicode.toString(16).toUpperCase().padStart(4, '0')}
            </text>

            {/* Italic/Bold toggle buttons -- same square styling as the variant switcher. Toggling
                shifts which variant is shown (a dedicated italic/bold/bold-italic variant if the
                glyph has one tagged, per P_Shapes.tsx's resolution effect) or synthesizes one via
                the font's styleFallback config. Prepopulated/always available once a base font is
                loaded (not gated on hasVariant) -- toggling works immediately, per the ask. */}
            {isSelected && metrics && (() => {
              const toggle = fontLayer.glyphs[unicode]?.activeStyleToggle ?? { italic: false, bold: false };
              const styleBtn = (axis: 'italic' | 'bold', label: string, yOff: number) => (
                <g transform={`translate(${-CELL_PAD - 40},${yOff})`} pointerEvents="all" style={{ cursor: 'pointer' }}
                  onClick={() => onToggleGlyphStyleAxis(unicode, axis)}>
                  <title>Toggle {axis}</title>
                  <rect x={-27.5} y={-27.5} width={55} height={55} rx={6}
                    fill={toggle[axis] ? '#6f42c1' : '#fff'} stroke="#6f42c1" strokeWidth={2} />
                  <text textAnchor="middle" dominantBaseline="central" fontSize={32}
                    fill={toggle[axis] ? '#fff' : '#6f42c1'} pointerEvents="none">{label}</text>
                </g>
              );
              return (
                <>
                  {styleBtn('italic', 'I', CELL_SIZE / 2 - 170)}
                  {styleBtn('bold', 'B', CELL_SIZE / 2 - 115)}
                </>
              );
            })()}

            {/* Server-computed italic/bold fallback overlay (topology-changing ops only -- Buffer/
                Simplify/etc, round-tripped through /api/chain/execute since they have no live SVG
                transform equivalent). The basis variant's own real shapes are hidden (opacity 0,
                via P_Shapes.tsx) while this is showing, so only ONE geometry is ever visible. */}
            {isSelected && fallbackGeometry && (
              <path d={ringsToPathD(fallbackGeometry)} fill="#333" pointerEvents="none" />
            )}

            {/* Active-glyph-only on-canvas action buttons, just outside the left edge of the box
                (original idea note: SVG buttons next to the active glyph): "use default glyph"
                and "import shapes from other layers" (the rest of that note's list -- add
                variant, odds, follows-metrics checkbox -- render above the box / next to odds,
                below). */}
            {isSelected && watermark && !hasVariant && (
              <g transform={`translate(${-CELL_PAD - 40},${CELL_SIZE / 2 - 55})`} pointerEvents="all" style={{ cursor: 'pointer' }}
                onClick={() => onUseDefaultGlyph(unicode)}>
                <title>Use the base font outline as this glyph&apos;s first variant</title>
                <circle r={45} fill="#6f42c1" opacity={0.9} />
                <text textAnchor="middle" dominantBaseline="central" fill="white" fontSize={40} pointerEvents="none">v</text>
                {/* ROADMAP: "i dont know what the V ... buttons are supposed to do" -- the SVG
                    <title> tooltip above already explains it on hover, but hover-only affordance
                    is easy to miss; a short always-visible caption answers the question without
                    needing to hover at all. */}
                <text textAnchor="middle" y={68} fontSize={13} fill="#888" pointerEvents="none">use default</text>
              </g>
            )}
            {/* ROADMAP item 4: compose this accented glyph from the base letter's own drawn
                variant + the accent-mark contours in the base font's traced watermark, instead of
                only offering a full from-scratch re-trace or a plain base-font copy that discards
                any custom edits already made to the plain base letter. */}
            {isSelected && composableAccentedUnicodes.has(unicode) && (
              <g transform={`translate(${-CELL_PAD - 40},${CELL_SIZE / 2 + 275})`} pointerEvents="all" style={{ cursor: 'pointer' }}
                onClick={() => onComposeAccentedGlyph(unicode)}>
                <title>Compose from the base letter&apos;s own drawn variant + the accent mark</title>
                <circle r={45} fill="#fd7e14" opacity={0.9} />
                <text textAnchor="middle" dominantBaseline="central" fill="white" fontSize={30} pointerEvents="none">◌+</text>
                <text textAnchor="middle" y={68} fontSize={13} fill="#888" pointerEvents="none">compose</text>
              </g>
            )}
            {isSelected && importCandidates.length > 0 && (
              <g transform={`translate(${-CELL_PAD - 40},${CELL_SIZE / 2 + 55})`} pointerEvents="all" style={{ cursor: 'pointer' }}
                onClick={() => setImportOpenFor(importOpenFor === unicode ? null : unicode)}>
                <title>Import a shape from a linked layer, centered into this glyph</title>
                <circle r={45} fill="#0d6efd" opacity={0.9} />
                <text textAnchor="middle" dominantBaseline="central" fill="white" fontSize={34} pointerEvents="none">⇩</text>
                <text textAnchor="middle" y={68} fontSize={13} fill="#888" pointerEvents="none">import</text>
              </g>
            )}
            {isSelected && importOpenFor === unicode && (
              <foreignObject x={-CELL_PAD - 260} y={CELL_SIZE / 2 + 20} width={200} height={70}>
                <select autoFocus style={{ width: '100%', fontSize: 16, padding: 4 }}
                  onChange={e => { if (e.target.value) { onImportShape(unicode, e.target.value); setImportOpenFor(null); } }}>
                  <option value="">Import shape…</option>
                  {importCandidates.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </foreignObject>
            )}
            {/* Manually assign whatever's currently SELECTED on canvas to this glyph's active
                variant -- covers a shape drawn OUTSIDE the cell bounds (auto-assign-on-draw never
                claims it) and not on a linked layer (import picker doesn't offer it either),
                ROADMAP item 9's remaining gap. No-op (button just does nothing) if nothing eligible
                is currently selected -- kept simple rather than computing eligibility here too. */}
            {isSelected && (
              <g transform={`translate(${-CELL_PAD - 40},${CELL_SIZE / 2 + 165})`} pointerEvents="all" style={{ cursor: 'pointer' }}
                onClick={onAssignSelectedShapes}>
                <title>Assign the currently selected shape(s) to this glyph's active variant</title>
                <circle r={45} fill="#20c997" opacity={0.9} />
                <text textAnchor="middle" dominantBaseline="central" fill="white" fontSize={34} pointerEvents="none">✓</text>
                <text textAnchor="middle" y={68} fontSize={13} fill="#888" pointerEvents="none">assign selected</text>
              </g>
            )}

            {/* Variant switcher: numbered squares above the active glyph's box (1-9), left-aligned
                to the cell's own left edge (not centered), "+" to add one more (up to
                MAX_VARIANTS). Clicking a number makes it the active/previewed variant
                (P_Shapes.tsx hides every other variant's shapes and shows this one's, same
                convention as the existing shape-merge undo/redo hide()/show()). The active
                variant's odds/weight input sits directly to the right of the row -- this is the
                ONLY place weight is editable now (no more duplicate list in the side panel). */}
            {isSelected && (() => {
              const glyph = fontLayer.glyphs[unicode];
              const variantCount = glyph?.variants.length ?? 0;
              const activeIdx = glyph?.activeVariantIndex ?? 0;
              const activeVariant = glyph?.variants[activeIdx];
              return (
                <g transform={`translate(${CELL_PAD},${-VARIANT_SQUARE - 20})`} pointerEvents="all">
                  {Array.from({ length: variantCount }).map((_, i) => (
                    <g key={i} transform={`translate(${i * (VARIANT_SQUARE + VARIANT_GAP)},0)`}>
                      <g style={{ cursor: 'pointer' }} onClick={() => onSelectVariant(unicode, i)}>
                        <rect width={VARIANT_SQUARE} height={VARIANT_SQUARE} rx={6}
                          fill={i === activeIdx ? '#6f42c1' : '#fff'}
                          stroke="#6f42c1" strokeWidth={2} />
                        <text x={VARIANT_SQUARE / 2} y={VARIANT_SQUARE / 2} textAnchor="middle" dominantBaseline="central"
                          fontSize={28} fill={i === activeIdx ? '#fff' : '#6f42c1'} pointerEvents="none">
                          {i + 1}
                        </text>
                      </g>
                      {/* Small delete badge, top-right corner of the square -- also deletes the
                          variant's own shapes (not just the data record), fixing the orphaned-
                          shapes bug (ROADMAP item 9). */}
                      <g transform={`translate(${VARIANT_SQUARE - 4},-4)`} style={{ cursor: 'pointer' }}
                        onClick={e => { e.stopPropagation(); onDeleteVariant(unicode, i); }}>
                        <title>Delete this variant (and its shapes)</title>
                        <circle r={16} fill="#dc3545" />
                        <text textAnchor="middle" dominantBaseline="central" fontSize={20} fill="#fff" pointerEvents="none">×</text>
                      </g>
                    </g>
                  ))}
                  {variantCount < MAX_VARIANTS && (
                    <g transform={`translate(${variantCount * (VARIANT_SQUARE + VARIANT_GAP)},0)`}
                      style={{ cursor: 'pointer' }} onClick={() => onAddVariant(unicode)}>
                      <title>Add a new (blank) variant</title>
                      <rect width={VARIANT_SQUARE} height={VARIANT_SQUARE} rx={6}
                        fill="#f8f9fa" stroke="#aaa" strokeWidth={2} strokeDasharray="4,4" />
                      <text x={VARIANT_SQUARE / 2} y={VARIANT_SQUARE / 2} textAnchor="middle" dominantBaseline="central"
                        fontSize={30} fill="#888" pointerEvents="none">
                        +
                      </text>
                    </g>
                  )}
                  {activeVariant && (() => {
                    const afterSquaresX = (variantCount + (variantCount < MAX_VARIANTS ? 1 : 0)) * (VARIANT_SQUARE + VARIANT_GAP) + 10;
                    return (
                      <>
                        {variantCount > 1 && (
                          <foreignObject x={afterSquaresX} y={0} width={130} height={VARIANT_SQUARE}>
                            <div style={{ display: 'flex', alignItems: 'center', height: `${VARIANT_SQUARE}px`, gap: 4 }}>
                              <span style={{ fontSize: 20, color: '#888', fontFamily: 'sans-serif' }}>odds</span>
                              <input type="number" min={0} step={0.1} value={activeVariant.weight}
                                onChange={e => onSetVariantWeight(unicode, activeVariant.id, Math.max(0, parseFloat(e.target.value) || 0))}
                                style={{ width: 60, fontSize: 20, padding: '2px 4px' }} />
                            </div>
                          </foreignObject>
                        )}
                        {/* "a checkbox default on whether the symbol adjusts to changes in
                            lineheight or spacings" (original idea note) -- default on. */}
                        <foreignObject x={afterSquaresX + (variantCount > 1 ? 150 : 0)} y={0} width={190} height={VARIANT_SQUARE}>
                          <label style={{ display: 'flex', alignItems: 'center', height: `${VARIANT_SQUARE}px`, gap: 6, fontSize: 18, color: '#666', fontFamily: 'sans-serif', cursor: 'pointer' }}>
                            <input type="checkbox" checked={activeVariant.followsMetrics ?? true}
                              onChange={e => onSetVariantFollowsMetrics(unicode, activeVariant.id, e.target.checked)}
                              style={{ width: 20, height: 20 }} />
                            follows spacing
                          </label>
                        </foreignObject>
                        {/* Style tag -- marks this variant as THE dedicated italic/bold/bold-italic
                            master for the glyph (looked up first by P_Shapes.tsx's I/B resolution
                            effect, ahead of the font-wide transform fallback). "Regular" isn't a
                            real tag choice here since variant 1 is implicitly regular by default;
                            offered anyway so a non-first variant can explicitly reclaim it. */}
                        {/* ROADMAP: "the italic and bold dropdown is unnecessary we can use the
                            button instead" -- replaced the 4-option <select> with 4 small toggle
                            buttons, same visual language as the variant-switcher squares above
                            them (a `<select>` needing 2 clicks-and-a-scan to see the current value
                            vs. a button row showing every option and the current pick at a glance). */}
                        <foreignObject x={afterSquaresX + (variantCount > 1 ? 150 : 0) + 200} y={0} width={220} height={VARIANT_SQUARE}>
                          <div style={{ display: 'flex', gap: 4, height: `${VARIANT_SQUARE}px` }} title="Tag this variant as the dedicated master for a style">
                            {(['regular', 'italic', 'bold', 'boldItalic'] as const).map(styleOpt => (
                              <button key={styleOpt} type="button"
                                onClick={() => onSetVariantStyle(unicode, activeVariant.id, styleOpt)}
                                style={{
                                  flex: 1, fontSize: 14, padding: '0 4px', cursor: 'pointer', borderRadius: 4,
                                  border: '2px solid #6f42c1',
                                  background: (activeVariant.style ?? 'regular') === styleOpt ? '#6f42c1' : '#fff',
                                  color: (activeVariant.style ?? 'regular') === styleOpt ? '#fff' : '#6f42c1',
                                  fontWeight: styleOpt === 'bold' || styleOpt === 'boldItalic' ? 'bold' : 'normal',
                                  fontStyle: styleOpt === 'italic' || styleOpt === 'boldItalic' ? 'italic' : 'normal',
                                }}>
                                {styleOpt === 'regular' ? 'Reg' : styleOpt === 'italic' ? 'Ital' : styleOpt === 'bold' ? 'Bold' : 'B+I'}
                              </button>
                            ))}
                          </div>
                        </foreignObject>
                      </>
                    );
                  })()}
                </g>
              );
            })()}

            {/* Pair-rule (bilateral spacing) editor -- on-canvas, attached to the box's RIGHT edge
                the same way the variant switcher is attached to its TOP edge (a picker list of
                small per-glyph buttons, not a separate floating panel or a second small grid of
                thumbnails). Picking a candidate renders it directly INSIDE this big box, appended
                past the focused glyph's advance-width edge at the pair's dx/dy, tinted to read as
                secondary/"behind" the focused glyph -- reusing this cell's own already-computed
                baseline/scale instead of a second small preview transform. */}
            {isSelected && metrics && (() => {
              const candidateWatermark = pairCandidateUnicode != null ? watermarks[pairCandidateUnicode] : null;
              const candidateRealRings = pairCandidateUnicode != null ? activeVariantRingsByUnicode?.[pairCandidateUnicode] : null;
              const candidateGlyph = pairCandidateUnicode != null ? fontLayer.glyphs[pairCandidateUnicode] : null;
              const focusedAdvance = advanceWidths[unicode] ?? 0;
              const glyphName = fontLayer.glyphs[unicode]?.glyphName;
              const pairKey = candidateGlyph && glyphName ? `${glyphName}|${candidateGlyph.glyphName}` : null;
              const rule = pairKey ? fontLayer.pairRules[pairKey] : null;
              const dx = rule?.dx ?? 0, dy = rule?.dy ?? 0;
              const dxRand = rule?.dxRandomization ?? { min: 0, max: 0 };
              const dyRand = rule?.dyRandomization ?? { min: 0, max: 0 };
              // ROADMAP item 3a: prefer the candidate glyph's ACTUAL drawn variant geometry over
              // the base-font watermark -- real geometry lives in world coordinates already
              // positioned at the candidate's OWN cell, so it needs a plain translate (candidate
              // cell origin -> this cell's origin, plus advance-width + dx/dy), not the watermark's
              // design-space "translate then scale" transform. Falls back to the watermark only
              // when the candidate has no drawn variant yet (same as everywhere else in this file).
              const candidateOrigin = pairCandidateUnicode != null ? getCellOrigin(pairCandidateUnicode) : null;
              const realOffsetX = candidateOrigin ? (x - candidateOrigin.x) + focusedAdvance * scale + dx * scale : 0;
              const realOffsetY = candidateOrigin ? (y - candidateOrigin.y) + dy * scale : 0;
              return (
                <>
                  {candidateRealRings ? (
                    <path
                      d={ringsToPathD(candidateRealRings)}
                      transform={`translate(${realOffsetX},${realOffsetY})`}
                      fill="#6f42c1" opacity={0.4} pointerEvents="none"
                    />
                  ) : candidateWatermark && (
                    <path
                      d={ringsToPathD(candidateWatermark)}
                      transform={`translate(${CELL_PAD + focusedAdvance * scale + dx * scale},${baselineY + dy * scale}) scale(${scale},${scale})`}
                      fill="#6f42c1" opacity={0.4} pointerEvents="none"
                    />
                  )}
                  {pairCandidateUnicode != null && (
                    <>
                      {/* dx slider -- horizontal, along the TOP inside edge of the box */}
                      <foreignObject x={CELL_PAD} y={CELL_PAD * 0.15} width={innerSize} height={26} pointerEvents="all">
                        <input type="range" min={-500} max={500} step={5} value={dx}
                          onChange={e => glyphName && candidateGlyph && onSetPairRule(glyphName, candidateGlyph.glyphName, parseFloat(e.target.value), dy)}
                          style={{ width: '100%' }} />
                      </foreignObject>
                      {/* dy slider -- vertical, along the RIGHT inside edge of the box */}
                      <foreignObject x={CELL_SIZE - CELL_PAD * 1.1} y={CELL_PAD} width={26} height={innerSize} pointerEvents="all">
                        <input type="range" min={-500} max={500} step={5} value={dy}
                          onChange={e => glyphName && candidateGlyph && onSetPairRule(glyphName, candidateGlyph.glyphName, dx, parseFloat(e.target.value))}
                          style={{ writingMode: 'vertical-lr' as React.CSSProperties['writingMode'], transform: 'rotate(180deg)', height: '100%' }} />
                      </foreignObject>
                    </>
                  )}
                  {/* The candidate-picker grid itself moved OUT of this per-cell `<g>` -- see the
                      top-level render right after this `.map()` loop for why. */}
                </>
              );
            })()}
          </g>
        );
      })}
      {/* ROADMAP: "any click within [the pair-candidate buttons] will not be considered a click on
          the neighbouring glyph box" -- root cause confirmed: this picker grid is 6 columns wide
          (~230 SVG units) but only sits `CELL_GAP` (80 units) past the selected cell's right edge,
          so it visually and hit-test-wise OVERLAPPED the next glyph cell's own background `<rect>`
          -- and since that next cell renders LATER in this `.map()` (later in DOM = on top for
          both painting and pointer hit-testing in SVG, there's no z-index here), clicks in the
          overlap strip landed on the neighbor's rect instead of our buttons. Fixed by rendering
          this picker as its own top-level sibling AFTER the whole per-glyph `.map()` above,
          guaranteeing it paints on top of every glyph cell (selected or not) regardless of
          horizontal overlap -- recomputes the same handful of per-glyph values the removed inline
          copy used, but now against `selectedUnicode` specifically since this only ever renders
          for the one selected cell anyway. */}
      {selectedUnicode != null && metrics && (() => {
        const unicode = selectedUnicode;
        const idx = DEFAULT_UNICODE_ORDER.indexOf(unicode);
        if (idx < 0) return null;
        const col = Math.floor(idx / cellsPerColumn);
        const row = idx % cellsPerColumn;
        const x = col * stepX;
        const y = row * stepY;
        const candidateGlyph = pairCandidateUnicode != null ? fontLayer.glyphs[pairCandidateUnicode] : null;
        const glyphName = fontLayer.glyphs[unicode]?.glyphName;
        const pairKey = candidateGlyph && glyphName ? `${glyphName}|${candidateGlyph.glyphName}` : null;
        const rule = pairKey ? fontLayer.pairRules[pairKey] : null;
        const dx = rule?.dx ?? 0, dy = rule?.dy ?? 0;
        const dxRand = rule?.dxRandomization ?? { min: 0, max: 0 };
        const dyRand = rule?.dyRandomization ?? { min: 0, max: 0 };
        return (
          <foreignObject x={x + CELL_SIZE + 20} y={y} width={230} height={CELL_SIZE} pointerEvents="all">
            <PairRuleGrid
              pairCandidateUnicode={pairCandidateUnicode}
              onSelectPairCandidate={setPairCandidateUnicode}
              dx={dx} dy={dy}
              dxRandomization={dxRand} dyRandomization={dyRand}
              onChangeDxRandomization={(min, max) => glyphName && candidateGlyph && onSetPairRandomization(glyphName, candidateGlyph.glyphName, 'dx', min, max)}
              onChangeDyRandomization={(min, max) => glyphName && candidateGlyph && onSetPairRandomization(glyphName, candidateGlyph.glyphName, 'dy', min, max)}
            />
          </foreignObject>
        );
      })()}
    </g>,
    svgRef
  );
}
