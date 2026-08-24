import { useState, useRef, useEffect } from 'react';
import { Button, Form, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { FaTrash } from 'react-icons/fa';
import { uid, type ImageLayer, type DetailMapParamState } from './useImageLayers';
import DetectPatternAdjustModal from './DetectPatternAdjustModal';
import DetailMapPanel from './DetailMapPanel';
import { MinDefaultMaxSlider } from '../InputFields/MinDefaultMaxSlider';
import type { FaceElementShapeEntry, FaceElementShapeData } from '../LatticePattern/LatticeElementForm';

const CMAPS = ['binary', 'Reds', 'Blues', 'Greens', 'viridis', 'plasma', 'inferno', 'gray', 'hot', 'cool', 'RdYlGn'];

/** Seam-quality heuristic for one repeat-vector direction -- see `seam_quality_for_vector()` in
 * `detect_pattern.py` for exactly how it's computed (block-wise normalized cross-correlation of
 * the image against itself shifted by the vector). `null` when not computed (candidate ranked
 * past the backend's seam-quality cutoff). */
export type SeamQuality = { mean_corr: number; corr_uniformity: number | null; seam_quality: 'good' | 'uneven' | 'poor' | 'unknown' } | null;

export type DetectCandidate = {
  v1: [number, number]; v2: [number, number];
  length_v1: number; length_v2: number; angle: number;
  lattice_type: string; confidence_score: number;
  seam_quality_v1?: SeamQuality; seam_quality_v2?: SeamQuality;
  // Extra score-breakdown fields from the improved detect_pattern.py pipeline -- present on
  // real detected candidates (not the synthetic "whole image is one tile" one), shown in the
  // expanded modal view only, no compact-row change to keep the row itself uncluttered.
  translation_score?: number; mean_translation_corr?: number; min_translation_corr?: number;
  corr_v1?: number; corr_v2?: number; corr_v1_plus_v2?: number; corr_v1_minus_v2?: number;
  cell_area?: number;
  /** Denser confirmation-pass reconstruction error (samples_per_axis=12 vs the 25-sample grid
   * every candidate gets during ranking) -- only present on the handful of top-ranked candidates
   * `run_lattice_pipeline`'s `full_verify_top_n` actually re-checks. Lower is better (it's an
   * error, not a score) -- unlike confidence_score, NOT normalized/relative. */
  full_reconstruction_error?: number;
};

export type StencilResult = {
  metadata: { canvas_width: number; canvas_height: number; mode_applied: string; total_layers: number };
  layers: Array<{
    layer_id: number; stack_order: number; hex_color: string;
    polygons: Array<{ polygon_id: string; is_hole: boolean; parent_id: string | null; points: [number, number][] }>;
  }>;
};

/** One scored palette option from /api/image/infer-stencil-palette-preview -- picking one and
 * passing its `candidate_id` back to /api/image/infer-stencil-layers as `selected_candidate_id`
 * skips the pipeline's own default (highest-scoring) choice. Backend: `summarize_palette_candidate()`
 * in infer_stencil_layers_new.py. */
export type StencilPaletteCandidate = {
  candidate_id: number; source: string; colors: string[];
  scores: { total: number; color_fidelity: number; [key: string]: number };
};

/** Minimal shape of a shapes layer, for the target-layer picker -- just enough to label a
 * dropdown option, not the full `ShapesLayerMeta` from useUnifiedLayers.ts. */
export type ShapesLayerOption = { id: string; name: string };

/** Sentinel passed as `targetLayerId` to `onCreateShapesFromStencilLayers`/`onUseDetectedCandidate`
 * meaning "create a new shapes layer first, then target that" -- resolved by the caller (P_Shapes.tsx),
 * which is the only place that knows how to actually create one (`uniAddShapesLayer`). */
export const NEW_LAYER_SENTINEL = '__new__';

interface Props {
  selectedLayer: ImageLayer | null;
  onAddColorScoreLayer: (b64Image: string) => void;
  /** Detail Map (ROADMAP) lives here, in Extract Stencil's own sub-tab, since it's the only
   *  consumer -- not in the generic Image Layer panel it started in. */
  onUpdateLayerProps: (id: string, props: Partial<ImageLayer>) => void;
  /** Existing SHAPES layers (not image layers) to offer in the "Insert into" target-layer picker,
   * shared by both Extract Stencil Layers and Detect Pattern's "Use this candidate" -- both land
   * their result as dumb shapes in whichever shapes layer is picked here (or a fresh one via
   * `NEW_LAYER_SENTINEL`). */
  shapesLayers: ShapesLayerOption[];
  /** Turns the JSON returned by /api/image/infer-stencil-layers into real shapes on the canvas,
   * positioned/scaled to match this image layer's current svgX/svgY/svgW/svgH placement.
   * `targetLayerId` is either an existing shapes-layer id from `shapesLayers`, or
   * `NEW_LAYER_SENTINEL` to create a fresh one first. Only called from the explicit "Insert into
   * Layer" button now (ROADMAP: preview-before-insert) -- generation itself only calls
   * `onPreviewStencilLayers` below. */
  onCreateShapesFromStencilLayers?: (layer: ImageLayer, stencilData: StencilResult, targetLayerId: string) => void;
  /** ROADMAP: preview-before-insert, generalized to every Extract Stencil Layers generation (not
   * just when a Detail Map was used). Called with the fresh result right after a successful
   * generation so the parent can render it on canvas (`StencilPreviewOverlay.tsx`); called with
   * `null` to clear that preview (on insert, on discard, or replaced by a fresh generation). */
  onPreviewStencilLayers?: (layer: ImageLayer, stencilData: StencilResult | null) => void;
  /** "Use this candidate" on a Detect Pattern result -- opens the existing lattice-insert flow
   * pre-filled from the candidate's detected geometry (see P_Shapes.tsx's
   * `handleUseDetectedCandidate`/`candidateToLatticeSelection` for exactly what's mapped).
   * `targetLayerId` is either an existing shapes-layer id from `shapesLayers`, or
   * `NEW_LAYER_SENTINEL` to create a fresh one first. */
  onUseDetectedCandidate?: (candidate: DetectCandidate, targetLayerId: string) => void;
  /** "Crop to tile" on a Detect Pattern result (ROADMAP LOW item, backend `crop_to_tile()` +
   * `POST /api/image/detect-pattern/crop-tile` already existed but had no frontend caller until
   * now) -- adds the cropped-to-bounding-box result as a brand new image layer (never overwrites
   * the source layer) so the crop is just another undoable ADD action, same as Color Score. */
  onAddCroppedTileLayer?: (b64Image: string) => void;
  /** Existing on-canvas shapes, for the "Segmentation Constraints" section below -- lets the user
   *  mark "these regions must stay separate / these regions must group together" by referencing
   *  normal shapes drawn over the image instead of a new freehand-drawing tool. Same {id,label}
   *  shape LatticeElementForm's own face-element picker already uses. */
  shapeEntries?: FaceElementShapeEntry[];
  /** Full per-id shape data for the entries above -- only `geom` (dumb-shape ring coordinates, in
   *  SVG canvas units) is used here; smart/module shapes (no `geom`) can't be used as a
   *  constraint region and are filtered out of the picker. */
  shapesFullData?: Record<string, FaceElementShapeData>;
}

/** One named "must separate" / "group together" region for Extract Stencil Layers'
 *  segmentation_constraints -- multiple shapes assigned to the SAME group get unioned into one
 *  shared mask/layer (group together); different groups always end up on different layers (keep
 *  separate) -- see build_constraint_masks()'s docstring in infer_stencil_layers_new.py, this is
 *  the same "polygons under one id" mechanism, just driven from existing on-canvas shapes rather
 *  than freehand drawing. */
type ConstraintGroup = { id: string; name: string; shapeIds: string[] };

/** ROADMAP "multi-parameter detail maps": resolves each pipeline parameter's effective map --
 *  its own diverged map if it has one, else the overall/default map (matching DetailMapPanel.tsx's
 *  "synced" concept) -- into the `detail_maps` dict shape `PipelineConfig.detail_maps` expects
 *  server-side. `undefined` (not an empty object) when nothing at all has been painted, so the
 *  request body omits the field entirely rather than sending a dict of nulls. */
function buildDetailMapsPayload(layer: ImageLayer | null): Record<string, string> | undefined {
  if (!layer) return undefined;
  const overall = layer.detailMapOverall ?? undefined;
  const resolve = (param: DetailMapParamState) => (param.synced ? overall : param.map ?? undefined);
  const maps: Record<string, string> = {};
  const blur = resolve(layer.detailMapBlur);
  const minArea = resolve(layer.detailMapMinArea);
  const simplify = resolve(layer.detailMapSimplify);
  if (blur) maps.blur = blur;
  if (minArea) maps.min_area = minArea;
  if (simplify) maps.simplify = simplify;
  return Object.keys(maps).length > 0 ? maps : undefined;
}

/** ROADMAP: "some of its properties need to be pixel adjustable values as well" -- these
 *  fraction-based settings (min-area/tiny-region/repair/coverage are AREA fractions of the whole
 *  image; smoothing/simplify are DISTANCE fractions of the image diagonal, matching each field's
 *  own backend doc comment in infer_stencil_layers_new.py) are genuinely resolution-independent
 *  by design, so the field itself stays a fraction -- but a raw percentage means nothing without
 *  knowing the loaded image's actual size, so these compute the equivalent pixel count/length for
 *  display next to each field, given the current image's real dimensions. */
function areaFractionToPxLabel(fraction: number, layer: ImageLayer | null): string | null {
  if (!layer?.pixels) return null;
  return `≈ ${Math.round(fraction * layer.pixels.width * layer.pixels.height).toLocaleString()} px²`;
}
function distanceFractionToPxLabel(fraction: number, layer: ImageLayer | null): string | null {
  if (!layer?.pixels) return null;
  const diagonal = Math.hypot(layer.pixels.width, layer.pixels.height);
  return `≈ ${(fraction * diagonal).toFixed(1)} px`;
}

/** ROADMAP: "a slider for each parameter... default = neutral color, min = smooth color, max =
 *  detail color" -- sends each parameter's user-tunable range only when that parameter actually
 *  has a map in play (a range with no map to apply it to does nothing server-side), keyed to
 *  match `PipelineConfig.detail_param_ranges`'s own key names. */
function buildDetailParamRangesPayload(
  layer: ImageLayer | null, maps: Record<string, string> | undefined,
): Record<string, Record<string, number>> | undefined {
  if (!layer || !maps) return undefined;
  const ranges: Record<string, Record<string, number>> = {};
  if (maps.blur) ranges.blur = { detail: layer.detailMapRanges.blur.detail, smooth: layer.detailMapRanges.blur.smooth };
  if (maps.min_area) {
    const r = layer.detailMapRanges.minArea;
    ranges.min_area = { detail: r.detail, neutral: r.neutral ?? 1, smooth: r.smooth };
  }
  if (maps.simplify) {
    const r = layer.detailMapRanges.simplify;
    ranges.simplify = { detail: r.detail, neutral: r.neutral ?? 0, smooth: r.smooth };
  }
  return Object.keys(ranges).length > 0 ? ranges : undefined;
}

export default function ImageServicesPanel({
  selectedLayer, shapesLayers, onAddColorScoreLayer, onUpdateLayerProps,
  onCreateShapesFromStencilLayers, onPreviewStencilLayers, onUseDetectedCandidate, onAddCroppedTileLayer,
  shapeEntries, shapesFullData,
}: Props) {
  // ROADMAP: each of the three services (Detect Pattern, Extract Stencil Layers, Pixel Color
  // Score) gets its own sub-tab instead of all three being stacked in one scrolling panel.
  const [activeService, setActiveService] = useState<'detect' | 'stencil' | 'colorscore'>('detect');
  // ROADMAP: preview-before-insert -- the layer+result generation just produced, held here until
  // the user explicitly clicks "Insert into Layer" (or discards/regenerates). The canvas-side
  // preview itself is owned by the parent (via onPreviewStencilLayers), this is just this panel's
  // own copy so its Insert/Discard buttons know what to commit.
  const [pendingStencil, setPendingStencil] = useState<{ layer: ImageLayer; data: StencilResult } | null>(null);
  // Clear a pending preview if the selected image layer changes (switching layers mid-preview
  // would otherwise leave a stale canvas overlay pointing at the wrong layer's placement) or when
  // this panel unmounts (navigating away without inserting/discarding).
  const pendingStencilRef = useRef(pendingStencil);
  pendingStencilRef.current = pendingStencil;
  useEffect(() => {
    return () => {
      if (pendingStencilRef.current) {
        onPreviewStencilLayers?.(pendingStencilRef.current.layer, null);
        setPendingStencil(null);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selectedLayer?.id is the real
    // dependency (re-run this cleanup-on-change when the layer identity changes); onPreviewStencilLayers
    // is a stable prop-passed callback, re-running for its identity alone isn't needed.
  }, [selectedLayer?.id]);
  const [detecting, setDetecting] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [detectResults, setDetectResults] = useState<DetectCandidate[] | null>(null);
  const [stenciling, setStenciling] = useState(false);
  const [stencilError, setStencilError] = useState<string | null>(null);
  const [stencilInfo, setStencilInfo] = useState<{ total_layers: number; polygons: number } | null>(null);
  const [stencilNumColors, setStencilNumColors] = useState(4);
  // Expressed as % of the image's total pixel count (postponed-roadmap ask, picked up) rather
  // than a raw pixel count, which meant nothing without knowing the image's resolution -- 0.1%
  // default, +/-0.05% step. Converted to the raw min_area_pixels the backend actually wants right
  // before the request fires.
  const [stencilMinAreaPercent, setStencilMinAreaPercent] = useState(0.1);
  const [stencilMode, setStencilMode] = useState<'overlap' | 'jigsaw'>('overlap');
  // Optional explicit target colors for stencil K-means (Priority 4 roadmap ask: "what about
  // defining not only the number of layers but the colors that each layer shall take"). Empty
  // list means "let K-means auto-pick" (existing behavior, unchanged). Kept independent of
  // `stencilNumColors` -- when non-empty, its length drives the backend's num_colors instead.
  const [stencilTargetColors, setStencilTargetColors] = useState<string[]>([]);
  const [useTargetColors, setUseTargetColors] = useState(false);
  // Advanced PipelineConfig overrides (ROADMAP: expose more of the pipeline's settings to the
  // UI -- these previously always used PipelineConfig's own dataclass defaults with no way to
  // adjust them per-image). `null` in each field's state means "use the pipeline default" and
  // is omitted from the request entirely, matching api.py's own "field absent -> default" rule.
  const [advancedOpen, setAdvancedOpen] = useState(true);
  // Detail Map (ROADMAP) -- collapsed by default, same convention as the other Extract Stencil
  // sections. Lives here now (moved from the generic Image Layer panel) since this is its only
  // real consumer.
  const [detailMapOpen, setDetailMapOpen] = useState(true);
  const [maxDimension, setMaxDimension] = useState<number | null>(null);
  // Promoted out of "Advanced settings" (ROADMAP: "the sliders should not be hidden under detail
  // map tabs but visible up top... i wonder why Min area looks different in the detail map than
  // in the tab above") -- this IS the plain value used when this layer has no blur detail map at
  // all, shown right next to its own min/default/max effect-range slider below, rather than
  // living in a separate section in different units. Real number now (was nullable/omit-if-null)
  // since it's a primary control, not a buried override -- always sent.
  const [boundarySmoothingFraction, setBoundarySmoothingFraction] = useState(0.15);
  const [smoothBoundaries, setSmoothBoundaries] = useState<boolean | null>(null);
  const [tinyRegionAreaFraction, setTinyRegionAreaFraction] = useState<number | null>(null);
  const [maxAutoRepairGapFraction, setMaxAutoRepairGapFraction] = useState<number | null>(null);
  const [finalCoverageToleranceFraction, setFinalCoverageToleranceFraction] = useState<number | null>(null);
  const [requireFullCoverage, setRequireFullCoverage] = useState<boolean | null>(null);
  // Segmentation constraints ("keep separate" / "group together") -- see ConstraintGroup's own
  // doc comment. `constraintsOpen` collapsed by default, same convention as Advanced settings.
  const [constraintsOpen, setConstraintsOpen] = useState(true);
  const [constraintGroups, setConstraintGroups] = useState<ConstraintGroup[]>([]);
  const usableShapeEntries = (shapeEntries ?? []).filter(e => (shapesFullData?.[e.id]?.geom?.length ?? 0) > 0);
  // Color Groups -- ROADMAP: "an option where you can put in additional colors and say I want
  // this green shade and this green shade to be part of the same layer, or this shade and this
  // shade to be on separate layers." Distinct from the shape-based constraints above: this
  // operates on literal entered RGB values, not drawn regions. Colors in the SAME group get
  // merged onto one shared output layer; colors in DIFFERENT groups are guaranteed to stay apart
  // (every entered color across every group becomes its own explicit K-means seed color, so two
  // different-group shades can't accidentally collapse into one cluster before this ever runs).
  const [colorGroupsOpen, setColorGroupsOpen] = useState(true);
  const [colorGroups, setColorGroups] = useState<{ id: string; name: string; colors: string[] }[]>([]);
  // Palette-candidate preview (FRONTEND TODO on generate_palette_candidates() in
  // infer_stencil_layers_new.py): lets the user see the scored palette options and pick one
  // before the (slower) full geometry pass runs, instead of always taking the pipeline's own
  // highest-scoring candidate. `null` selection means "let the pipeline decide" (unchanged
  // default behavior) -- only set once the user actually clicks a card.
  const [previewingPalettes, setPreviewingPalettes] = useState(false);
  const [paletteError, setPaletteError] = useState<string | null>(null);
  const [paletteCandidates, setPaletteCandidates] = useState<StencilPaletteCandidate[] | null>(null);
  const [selectedCandidateId, setSelectedCandidateId] = useState<number | null>(null);
  // Detect Pattern's candidate review is a modal (DetectPatternAdjustModal) -- see its own file
  // header for why: automatic "pick the winner" ranking proved unreliable, so instead every
  // detected vector is offered as a selectable option and the human judges the seam live.
  const [showAdjustModal, setShowAdjustModal] = useState(false);
  // Target shapes layer for both Extract Stencil Layers and Detect Pattern's "Use this
  // candidate" -- shared by the two tools since both insert into "an existing or a new shape
  // layer" per the same request, always landing as dumb shapes. Defaults to the first existing
  // shapes layer if any, else "+ New Layer"; re-defaults whenever the available layers go from
  // none to some (e.g. first layer ever created) so a stale NEW_LAYER_SENTINEL choice doesn't
  // linger once a real option exists -- but otherwise leaves the user's own choice alone,
  // including across layer-list changes made elsewhere in the app while this panel stays open.
  const [targetLayerId, setTargetLayerId] = useState<string>(shapesLayers[0]?.id ?? NEW_LAYER_SENTINEL);
  const prevHadShapesLayers = useRef(shapesLayers.length > 0);
  if (!prevHadShapesLayers.current && shapesLayers.length > 0) {
    prevHadShapesLayers.current = true;
    if (targetLayerId === NEW_LAYER_SENTINEL) setTargetLayerId(shapesLayers[0].id);
  } else if (shapesLayers.length === 0) {
    prevHadShapesLayers.current = false;
  }
  // ROADMAP: "the dropdown is not refreshed correctly ... re-evaluate whether it's pointing
  // towards a valid layer." `targetLayerId` is otherwise only ever re-defaulted on the
  // none-to-some transition above -- if the layer it's currently pointing at gets removed (or a
  // project reload swaps in a fresh set of layer ids for what looks like the same named layers),
  // the stale id lingers in state, the `<Form.Select>` silently shows nothing selected, and a
  // submit would call `getOrCreateShapeLayerGroup(staleId)`, which happily fabricates a brand
  // new orphan SVG group under that dead id -- shapes land in a layer nothing in the Layers panel
  // ever points at. Re-validate on every render instead: if the current choice (not the sentinel)
  // no longer names a real shapes layer, snap back to the first existing one, or the sentinel if
  // none exist.
  if (targetLayerId !== NEW_LAYER_SENTINEL && !shapesLayers.some(l => l.id === targetLayerId)) {
    setTargetLayerId(shapesLayers[0]?.id ?? NEW_LAYER_SENTINEL);
  }

  const hexToRgb = (hex: string): [number, number, number] => [
    parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16),
  ];

  // Color score params
  interface ColorWeight { id: string; color: string; weight: number; }
  const [colorWeights, setColorWeights] = useState<ColorWeight[]>([
    { id: uid(), color: '#000000', weight: 0.0 },
    { id: uid(), color: '#dddddd', weight: 1.0 },
  ]);
  const [scoreSigma, setScoreSigma] = useState(15.0);
  const [scoreCmap,  setScoreCmap]  = useState('binary');
  const [scoreLoading, setScoreLoading] = useState(false);

  const hasPixels = !!selectedLayer?.pixels;

  const runDetectPattern = async () => {
    if (!selectedLayer?.dataUrl) return;
    setDetecting(true);
    setDetectError(null);
    try {
      const res = await fetch('/api/image/detect-pattern', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: selectedLayer.dataUrl }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setDetectError(data.error ?? `Request failed (${res.status})`);
      } else {
        setDetectResults(data.candidates ?? []);
      }
    } catch (e) {
      setDetectError(String(e));
    } finally {
      setDetecting(false);
    }
  };

  /** Priority 2 roadmap ask: "its not unusual for the image to be exactly one tile of the
   * patterns ... for this case i want a button that when clicked is just laying out the
   * rectangular image as tiling." Builds a synthetic full-image DetectCandidate (v1 = image
   * width along x, v2 = image height along y -- i.e. a plain axis-aligned rectangle) and feeds it
   * through the exact same `onUseDetectedCandidate` flow real detected candidates use, so it
   * reuses `handleUseDetectedCandidate`'s existing Quadrilateral-Lattice pre-fill in P_Shapes.tsx
   * instead of inventing a separate insert path. */
  const useWholeImageAsTile = () => {
    const w = selectedLayer?.pixels?.width;
    const h = selectedLayer?.pixels?.height;
    if (!w || !h || !onUseDetectedCandidate) return;
    const synthetic: DetectCandidate = {
      v1: [w, 0], v2: [0, h],
      length_v1: w, length_v2: h, angle: 90,
      lattice_type: w === h ? 'Square Lattice' : 'Rectangular Lattice',
      confidence_score: NaN, // not a detected/scored candidate -- whole image taken as-is
    };
    onUseDetectedCandidate(synthetic, targetLayerId);
  };

  // ROADMAP LOW item: `crop_to_tile()` + `POST /api/image/detect-pattern/crop-tile` existed
  // backend-side with no frontend caller. Crops the source image to the axis-aligned bounding
  // box of the candidate's own tile parallelogram (anchored at the image origin, matching the
  // preview grid's own center tile) and lands the result as a brand new image layer via
  // `onAddCroppedTileLayer` -- never overwrites the source, so it's a plain undoable ADD like
  // Color Score, and the user can compare the crop against the original side by side.
  const [croppingTile, setCroppingTile] = useState(false);
  const runCropToTile = async (candidate: DetectCandidate) => {
    if (!selectedLayer?.dataUrl || !onAddCroppedTileLayer) return;
    setCroppingTile(true);
    try {
      const res = await fetch('/api/image/detect-pattern/crop-tile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: selectedLayer.dataUrl, v1: candidate.v1, v2: candidate.v2 }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        alert(`Crop to tile error: ${data.error ?? `Request failed (${res.status})`}`);
      } else if (data.image) {
        onAddCroppedTileLayer(data.image);
      }
    } catch (e) {
      alert(`Crop to tile error: ${String(e)}`);
    } finally {
      setCroppingTile(false);
    }
  };

  /** "Preview Palettes" -- runs only image load + palette-candidate scoring (fast, no production
   * geometry) so the user can pick a candidate before committing to the slower full extraction.
   * Backend: generate_palette_preview() / POST /api/image/infer-stencil-palette-preview. */
  const runPreviewPalettes = async () => {
    if (!selectedLayer?.dataUrl) return;
    setPreviewingPalettes(true);
    setPaletteError(null);
    try {
      const res = await fetch('/api/image/infer-stencil-palette-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: selectedLayer.dataUrl,
          num_colors: stencilNumColors,
          target_colors: useTargetColors && stencilTargetColors.length > 0
            ? stencilTargetColors.map(hexToRgb) : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setPaletteError(data.error ?? `Request failed (${res.status})`);
        setPaletteCandidates(null);
      } else {
        setPaletteCandidates(data.candidates as StencilPaletteCandidate[]);
        setSelectedCandidateId(null); // reset to "let the pipeline decide" on a fresh preview
      }
    } catch (e) {
      setPaletteError(String(e));
      setPaletteCandidates(null);
    } finally {
      setPreviewingPalettes(false);
    }
  };

  /** Converts a group's assigned shapes' `geom` rings (SVG canvas-unit coordinates, the same
   *  space `insertStencilLayers` in useStencilDetection.ts already converts INTO) back into
   *  ORIGINAL source-image pixel coordinates -- the inverse of that same transform -- so they
   *  can be sent as `segmentation_constraints` polygons. Only exteriors are used (a constraint
   *  region doesn't need to distinguish holes, it just needs to mark "this area belongs together
   *  / apart"). Smart/module shapes (no `geom`) were already filtered out of `usableShapeEntries`. */
  const buildSegmentationConstraints = (): Record<string, unknown> | undefined => {
    if (!selectedLayer?.pixels || constraintGroups.length === 0) return undefined;
    const pixelW = selectedLayer.pixels.width, pixelH = selectedLayer.pixels.height;
    const { svgX, svgY, svgW, svgH } = selectedLayer;
    const toImagePixels = (pt: number[]): [number, number] => [
      (pt[0] - svgX) / svgW * pixelW,
      (pt[1] - svgY) / svgH * pixelH,
    ];
    const mustSeparate: { id: string; polygons: [number, number][][] }[] = [];
    for (const group of constraintGroups) {
      const polygons: [number, number][][] = [];
      for (const shapeId of group.shapeIds) {
        // FaceElementShapeData.geom's declared type (number[][][]) is one level too shallow --
        // the real runtime shape is [ringGroup][ring][point][x,y], same 4-level cast
        // CreatePatternPanel.tsx already uses for the same field.
        const geom = shapesFullData?.[shapeId]?.geom as unknown as number[][][][] | undefined;
        if (!geom) continue;
        for (const rings of geom) {
          const exterior = rings[0]; // rings[0] = exterior, rings[1:] = holes (unused here)
          if (exterior && exterior.length >= 3) {
            polygons.push(exterior.map(pt => toImagePixels(pt)));
          }
        }
      }
      if (polygons.length > 0) mustSeparate.push({ id: group.id, polygons });
    }
    return mustSeparate.length > 0 ? { must_separate: mustSeparate } : undefined;
  };

  const runInferStencilLayers = async () => {
    if (!selectedLayer?.dataUrl) return;
    setStenciling(true);
    setStencilError(null);
    try {
      const totalPixels = selectedLayer.pixels ? selectedLayer.pixels.width * selectedLayer.pixels.height : 0;
      const minAreaPixels = totalPixels > 0 ? (stencilMinAreaPercent / 100) * totalPixels : 150;
      const detailMaps = buildDetailMapsPayload(selectedLayer);
      const res = await fetch('/api/image/infer-stencil-layers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: selectedLayer.dataUrl,
          num_colors: stencilNumColors,
          min_area_pixels: minAreaPixels,
          mode: stencilMode,
          target_colors: useTargetColors && stencilTargetColors.length > 0
            ? stencilTargetColors.map(hexToRgb) : undefined,
          segmentation_constraints: buildSegmentationConstraints(),
          color_groups: colorGroups.filter(g => g.colors.length > 0).length > 0
            ? colorGroups.filter(g => g.colors.length > 0).map(g => ({ id: g.id, colors: g.colors.map(hexToRgb) }))
            : undefined,
          selected_candidate_id: selectedCandidateId ?? undefined,
          // ROADMAP "multi-parameter detail maps": each key resolves to that parameter's own
          // diverged map if it has one, else falls back to the overall map (same "synced" concept
          // DetailMapPanel.tsx's UI shows) -- see PipelineConfig.detail_maps in
          // infer_stencil_layers_new.py for what each key drives server-side.
          detail_maps: detailMaps,
          // ROADMAP: "a slider for each parameter... default = neutral color, min = smooth
          // color, max = detail color" -- see PipelineConfig.detail_param_ranges for the
          // server-side semantics.
          detail_param_ranges: buildDetailParamRangesPayload(selectedLayer, detailMaps),
          ...(maxDimension !== null ? { max_dimension: maxDimension } : {}),
          boundary_smoothing_fraction: boundarySmoothingFraction / 100,
          ...(smoothBoundaries !== null ? { smooth_boundaries: smoothBoundaries } : {}),
          ...(tinyRegionAreaFraction !== null ? { tiny_region_area_fraction: tinyRegionAreaFraction } : {}),
          ...(maxAutoRepairGapFraction !== null ? { max_auto_repair_gap_fraction: maxAutoRepairGapFraction } : {}),
          ...(finalCoverageToleranceFraction !== null ? { final_coverage_tolerance_fraction: finalCoverageToleranceFraction } : {}),
          ...(requireFullCoverage !== null ? { require_full_coverage: requireFullCoverage } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setStencilError(data.error ?? `Request failed (${res.status})`);
      } else {
        const stencilData = data as StencilResult;
        const polyCount = stencilData.layers.reduce((n, l) => n + l.polygons.length, 0);
        setStencilInfo({ total_layers: stencilData.metadata.total_layers, polygons: polyCount });
        // ROADMAP: preview-before-insert (generalized to every generation, not just Detail-Map-
        // influenced ones) -- hold the result here + notify the parent to render it on canvas,
        // instead of immediately creating real shapes. Insertion now only happens from the
        // explicit "Insert into Layer" button below.
        setPendingStencil({ layer: selectedLayer, data: stencilData });
        onPreviewStencilLayers?.(selectedLayer, stencilData);
      }
    } catch (e) {
      setStencilError(String(e));
    } finally {
      setStenciling(false);
    }
  };

  const applyColorScore = async () => {
    if (!selectedLayer?.pixels) return;
    setScoreLoading(true);
    try {
      const tmp = document.createElement('canvas');
      tmp.width = selectedLayer.pixels.width; tmp.height = selectedLayer.pixels.height;
      tmp.getContext('2d')!.putImageData(selectedLayer.pixels, 0, 0);
      const imageB64 = tmp.toDataURL('image/png');
      const resp = await fetch('/api/image/pixel-color-score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: imageB64,
          colors: colorWeights.map(cw => cw.color),
          weights: colorWeights.map(cw => cw.weight),
          sigma: scoreSigma,
          cmap: scoreCmap,
        }),
      });
      const data = await resp.json();
      if (data.error) { alert(`Color score error: ${data.error}`); return; }
      onAddColorScoreLayer(data.image);
    } finally {
      setScoreLoading(false);
    }
  };

  const tabBtn = (key: typeof activeService, label: string) => (
    <button type="button" onClick={() => setActiveService(key)}
      style={{
        flex: 1, fontSize: '0.68rem', padding: '4px 2px', border: 'none', borderBottom: activeService === key ? '2px solid #0d6efd' : '2px solid transparent',
        background: 'transparent', color: activeService === key ? '#0d6efd' : '#666', fontWeight: activeService === key ? 600 : 400, cursor: 'pointer',
      }}>
      {label}
    </button>
  );

  return (
    <>
    <div style={{ overflowY: 'auto', fontSize: '0.8rem' }}>
      <div className="d-flex" style={{ borderBottom: '1px solid #dee2e6', padding: '0 4px' }}>
        {tabBtn('detect', 'Detect Pattern')}
        {tabBtn('stencil', 'Extract Stencil')}
        {tabBtn('colorscore', 'Color Score')}
      </div>
      <div style={{ padding: '8px' }}>

      {activeService === 'detect' && (
        <>
          <div className="d-flex align-items-center gap-1 mb-1">
            <span style={{ fontSize: '0.65rem', color: '#666', width: '3.8rem', flexShrink: 0 }}>Insert into</span>
            <Form.Select size="sm" value={targetLayerId} onChange={e => setTargetLayerId(e.target.value)}
              style={{ fontSize: '0.65rem' }}>
              {shapesLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              <option value={NEW_LAYER_SENTINEL}>+ New Layer</option>
            </Form.Select>
          </div>
          <div style={{ fontSize: '0.6rem', color: '#888', marginBottom: '4px' }}>
            "Use this candidate" lands its result as dumb shapes in the layer picked above.
          </div>
          <Button size="sm" variant="outline-secondary" className="w-100 mb-1" style={{ fontSize: '0.72rem' }}
            disabled={detecting || !selectedLayer?.dataUrl}
            onClick={runDetectPattern}>
            {detecting ? 'Detecting…' : 'Detect Pattern'}
          </Button>
          {onUseDetectedCandidate && (
            <OverlayTrigger placement="top" overlay={
              <Tooltip>Skips detection entirely: treats the whole image as exactly one rectangular
                tile and opens the Lattice tab pre-filled to tile it edge-to-edge, for images that are
                already a single crop of a repeating pattern.</Tooltip>
            }>
              <Button size="sm" variant="outline-secondary" className="w-100 mb-1" style={{ fontSize: '0.72rem' }}
                disabled={!selectedLayer?.pixels}
                onClick={useWholeImageAsTile}>
                Whole image is one tile
              </Button>
            </OverlayTrigger>
          )}
          {detectError && !detecting && (
            <div style={{ fontSize: '0.65rem', color: '#dc3545', marginBottom: '4px' }}>{detectError}</div>
          )}
          {detectResults && (
            <div style={{ marginBottom: '4px' }}>
              {detectResults.length === 0 ? (
                <div style={{ fontSize: '0.65rem', color: '#888' }}>No repeating lattice detected.</div>
              ) : (
                <>
                  <div style={{ fontSize: '0.65rem', color: '#666', marginBottom: '3px' }}>
                    Found {detectResults.length} candidate(s) — up to {detectResults.length * 2} raw
                    vectors to pick from.
                  </div>
                  <Button size="sm" variant="outline-primary" className="w-100 mb-1" style={{ fontSize: '0.72rem' }}
                    onClick={() => setShowAdjustModal(true)}>
                    Adjust & Use…
                  </Button>
                  {onAddCroppedTileLayer && (
                    <Button size="sm" variant="outline-secondary" className="w-100 mb-1" style={{ fontSize: '0.68rem' }}
                      disabled={croppingTile}
                      onClick={() => runCropToTile(detectResults[0])}>
                      {croppingTile ? 'Cropping…' : 'Crop to tile (top candidate)'}
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
          {onUseDetectedCandidate && (
            <DetectPatternAdjustModal
              show={showAdjustModal}
              onHide={() => setShowAdjustModal(false)}
              candidates={detectResults ?? []}
              imageLayer={selectedLayer}
              shapesLayers={shapesLayers}
              targetLayerId={targetLayerId}
              setTargetLayerId={setTargetLayerId}
              onUse={onUseDetectedCandidate}
            />
          )}
        </>
      )}

      {activeService === 'stencil' && (
        <>
          {/* ROADMAP: "the sliders should not be hidden under detail map tabs but visible up
              top" -- Min Area / Blur / Simplify each get their plain "no map" value AND their
              min/default/max effect-range slider right here, always visible, instead of split
              between this tab (a single field) and Detail Map's own sub-tabs (a differently-
              unitted range editor) -- that split is what made "Min area looks different in the
              detail map than in the tab above" true in the first place. */}
          {selectedLayer && (
            <div className="mb-2" style={{ borderBottom: '1px solid #eee', paddingBottom: '6px' }}>
              <div style={{ fontSize: '0.65rem', fontWeight: 700, color: '#666', marginBottom: 4 }}>
                Detail Parameters
              </div>

              <div className="d-flex align-items-center gap-1 mb-1">
                <span style={{ fontSize: '0.62rem', color: '#666', width: '6.5rem', flexShrink: 0 }}>Min area % (no map)</span>
                <Form.Control size="sm" type="number" min={0} max={100} step={0.05}
                  value={stencilMinAreaPercent}
                  onChange={e => setStencilMinAreaPercent(Math.max(0, Number(e.target.value) || 0))}
                  style={{ fontSize: '0.62rem' }} />
                {areaFractionToPxLabel(stencilMinAreaPercent / 100, selectedLayer) && (
                  <span style={{ fontSize: '0.58rem', color: '#999', flexShrink: 0 }}>
                    {areaFractionToPxLabel(stencilMinAreaPercent / 100, selectedLayer)}
                  </span>
                )}
              </div>
              <MinDefaultMaxSlider label="Min-Area Multiplier (applies once a Min Area map is painted)"
                unit="×" min={0.01} max={50} step={0.01}
                detail={selectedLayer.detailMapRanges.minArea.detail}
                default={selectedLayer.detailMapRanges.minArea.neutral ?? 1}
                smooth={selectedLayer.detailMapRanges.minArea.smooth}
                onChange={patch => onUpdateLayerProps(selectedLayer.id, {
                  detailMapRanges: {
                    ...selectedLayer.detailMapRanges,
                    minArea: {
                      ...selectedLayer.detailMapRanges.minArea,
                      ...(patch.detail !== undefined ? { detail: patch.detail } : {}),
                      ...(patch.default !== undefined ? { neutral: patch.default } : {}),
                      ...(patch.smooth !== undefined ? { smooth: patch.smooth } : {}),
                    },
                  },
                })} />

              <div className="d-flex align-items-center gap-1 mb-1 mt-2">
                <span style={{ fontSize: '0.62rem', color: '#666', width: '6.5rem', flexShrink: 0 }}>Smoothing % (no map)</span>
                <Form.Control size="sm" type="number" min={0} step={0.01}
                  value={boundarySmoothingFraction}
                  onChange={e => setBoundarySmoothingFraction(Math.max(0, Number(e.target.value) || 0))}
                  style={{ fontSize: '0.62rem' }} />
                {distanceFractionToPxLabel(boundarySmoothingFraction / 100, selectedLayer) && (
                  <span style={{ fontSize: '0.58rem', color: '#999', flexShrink: 0 }}>
                    {distanceFractionToPxLabel(boundarySmoothingFraction / 100, selectedLayer)}
                  </span>
                )}
              </div>
              <MinDefaultMaxSlider label="Blur Multiplier (applies once a Blur map is painted)"
                unit="×" min={0.01} max={10} step={0.01}
                detail={selectedLayer.detailMapRanges.blur.detail}
                default={1}
                smooth={selectedLayer.detailMapRanges.blur.smooth}
                showDefaultHandle={false}
                onChange={patch => onUpdateLayerProps(selectedLayer.id, {
                  detailMapRanges: {
                    ...selectedLayer.detailMapRanges,
                    blur: {
                      ...selectedLayer.detailMapRanges.blur,
                      ...(patch.detail !== undefined ? { detail: patch.detail } : {}),
                      ...(patch.smooth !== undefined ? { smooth: patch.smooth } : {}),
                    },
                  },
                })} />

              <div className="mt-2">
                <MinDefaultMaxSlider label="Simplify Tolerance % (only active once a Simplify map is painted -- no always-on baseline)"
                  unit="%" min={0} max={2} step={0.01}
                  detail={selectedLayer.detailMapRanges.simplify.detail * 100}
                  default={(selectedLayer.detailMapRanges.simplify.neutral ?? 0) * 100}
                  smooth={selectedLayer.detailMapRanges.simplify.smooth * 100}
                  onChange={patch => onUpdateLayerProps(selectedLayer.id, {
                    detailMapRanges: {
                      ...selectedLayer.detailMapRanges,
                      simplify: {
                        ...selectedLayer.detailMapRanges.simplify,
                        ...(patch.detail !== undefined ? { detail: patch.detail / 100 } : {}),
                        ...(patch.default !== undefined ? { neutral: patch.default / 100 } : {}),
                        ...(patch.smooth !== undefined ? { smooth: patch.smooth / 100 } : {}),
                      },
                    },
                  })} />
              </div>
            </div>
          )}

          {/* ROADMAP: "the advanced settings group shall be moved up top as well... some of its
              properties need to be pixel adjustable values as well" -- moved up from the bottom
              of the panel (still collapsible, but open by default alongside every other section
              now), and each fraction field shows its equivalent pixel size/count for the
              currently loaded image right next to it, since a bare percentage means nothing
              without knowing the real resolution. */}
          <div className="mb-2" style={{ borderTop: '1px solid #eee', paddingTop: '4px' }}>
            <div onClick={() => setAdvancedOpen(o => !o)}
              style={{ cursor: 'pointer', fontSize: '0.65rem', fontWeight: 600, color: '#666', userSelect: 'none' }}>
              {advancedOpen ? '▾' : '▸'} Advanced settings
            </div>
            {advancedOpen && (
              <div className="mt-1">
                <div className="d-flex align-items-center gap-1 mb-1">
                  <OverlayTrigger placement="top" overlay={
                    <Tooltip>Longer side, in pixels -- NOT width×height. The image is downscaled
                      only if max(width, height) exceeds this; e.g. a 3000×2000 photo with this
                      set to 1600 becomes 1600×1067, keeping its aspect ratio.</Tooltip>
                  }>
                    <span style={{ fontSize: '0.62rem', color: '#666', width: '6rem', flexShrink: 0, borderBottom: '1px dotted #999', cursor: 'help' }}>Max side (px)</span>
                  </OverlayTrigger>
                  <Form.Control size="sm" type="number" min={100} step={100}
                    placeholder="1600 (default)"
                    value={maxDimension ?? ''}
                    onChange={e => setMaxDimension(e.target.value === '' ? null : Number(e.target.value))}
                    style={{ fontSize: '0.62rem' }} />
                </div>
                <div className="d-flex align-items-center gap-1 mb-1">
                  <span style={{ fontSize: '0.62rem', color: '#666', width: '6rem', flexShrink: 0 }}>Tiny region %</span>
                  <Form.Control size="sm" type="number" min={0} step={0.001}
                    placeholder="0.005 (default)"
                    value={tinyRegionAreaFraction !== null ? tinyRegionAreaFraction * 100 : ''}
                    onChange={e => setTinyRegionAreaFraction(e.target.value === '' ? null : Number(e.target.value) / 100)}
                    style={{ fontSize: '0.62rem' }} />
                  {areaFractionToPxLabel((tinyRegionAreaFraction ?? 0.00005), selectedLayer) && (
                    <span style={{ fontSize: '0.58rem', color: '#999', flexShrink: 0 }}>
                      {areaFractionToPxLabel(tinyRegionAreaFraction ?? 0.00005, selectedLayer)}
                    </span>
                  )}
                </div>
                <Form.Check type="checkbox" id="stencil-smooth-boundaries" className="mb-1"
                  label={<span style={{ fontSize: '0.62rem', color: '#666' }}>Smooth boundaries (Blur's Default % lives with its slider above, not here)</span>}
                  checked={smoothBoundaries ?? true}
                  onChange={e => setSmoothBoundaries(e.target.checked)} />
                <Form.Check type="checkbox" id="stencil-require-full-coverage" className="mb-1"
                  label={<span style={{ fontSize: '0.62rem', color: '#666' }}>Require full coverage (error instead of silent gaps)</span>}
                  checked={requireFullCoverage ?? true}
                  onChange={e => setRequireFullCoverage(e.target.checked)} />
                <div className="d-flex align-items-center gap-1 mb-1">
                  <span style={{ fontSize: '0.62rem', color: '#666', width: '6rem', flexShrink: 0 }}>Max auto-repair %</span>
                  <Form.Control size="sm" type="number" min={0} step={0.01}
                    placeholder="0.2 (default)"
                    value={maxAutoRepairGapFraction !== null ? maxAutoRepairGapFraction * 100 : ''}
                    onChange={e => setMaxAutoRepairGapFraction(e.target.value === '' ? null : Number(e.target.value) / 100)}
                    style={{ fontSize: '0.62rem' }} />
                  {areaFractionToPxLabel(maxAutoRepairGapFraction ?? 0.002, selectedLayer) && (
                    <span style={{ fontSize: '0.58rem', color: '#999', flexShrink: 0 }}>
                      {areaFractionToPxLabel(maxAutoRepairGapFraction ?? 0.002, selectedLayer)}
                    </span>
                  )}
                </div>
                <div className="d-flex align-items-center gap-1 mb-1">
                  <span style={{ fontSize: '0.62rem', color: '#666', width: '6rem', flexShrink: 0 }}>Coverage tolerance %</span>
                  <Form.Control size="sm" type="number" min={0} step={0.1}
                    placeholder="2 (default)"
                    value={finalCoverageToleranceFraction !== null ? finalCoverageToleranceFraction * 100 : ''}
                    onChange={e => setFinalCoverageToleranceFraction(e.target.value === '' ? null : Number(e.target.value) / 100)}
                    style={{ fontSize: '0.62rem' }} />
                  {areaFractionToPxLabel(finalCoverageToleranceFraction ?? 0.02, selectedLayer) && (
                    <span style={{ fontSize: '0.58rem', color: '#999', flexShrink: 0 }}>
                      {areaFractionToPxLabel(finalCoverageToleranceFraction ?? 0.02, selectedLayer)}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="mb-2" style={{ borderTop: '1px solid #eee', paddingTop: '4px' }}>
            <div onClick={() => setDetailMapOpen(o => !o)}
              style={{ cursor: 'pointer', fontSize: '0.65rem', fontWeight: 600, color: '#666', userSelect: 'none' }}>
              {detailMapOpen ? '▾' : '▸'} Detail Map (paint the maps these sliders drive)
            </div>
            {detailMapOpen && (
              <DetailMapPanel selectedLayer={selectedLayer} onUpdateLayerProps={onUpdateLayerProps} />
            )}
          </div>

          <Form.Check type="checkbox" id="stencil-use-target-colors" className="mb-1"
            label={<span style={{ fontSize: '0.65rem', color: '#666' }}>Force layer colors (instead of auto-picked)</span>}
            checked={useTargetColors}
            onChange={e => setUseTargetColors(e.target.checked)} />
          {useTargetColors && (
            <div style={{ marginBottom: '4px' }}>
              {stencilTargetColors.map((hex, i) => (
                <div key={i} className="d-flex align-items-center gap-1 mb-1">
                  <input type="color" value={hex}
                    onChange={e => setStencilTargetColors(cs => cs.map((c, ci) => ci === i ? e.target.value : c))}
                    style={{ width: '1.5rem', height: '1.5rem', padding: 0, border: 'none', cursor: 'pointer', borderRadius: '2px', flexShrink: 0 }} />
                  <span style={{ fontSize: '0.62rem', color: '#888' }}>{hex}</span>
                  <Button size="sm" variant="link" style={{ padding: 0, color: '#dc3545', flexShrink: 0, marginLeft: 'auto' }}
                    onClick={() => setStencilTargetColors(cs => cs.filter((_, ci) => ci !== i))}>
                    <FaTrash size={10} />
                  </Button>
                </div>
              ))}
              <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.65rem' }}
                onClick={() => setStencilTargetColors(cs => [...cs, '#808080'])}>
                + Layer color
              </Button>
              <div style={{ fontSize: '0.6rem', color: '#888', marginTop: '2px' }}>
                Used as K-means starting centers (still refined from the image, not a literal nearest-color
                snap) — the number of colors above is overridden by this list's length while checked.
              </div>
            </div>
          )}

          {/* ROADMAP: "an option where you can put in additional colors and say I want this
              green shade and this green shade to be part of the same layer, or this shade and
              this shade to be on separate layers." Operates on literal entered RGB values, NOT
              drawn regions (that's the "By shape/region" section below, a different mechanism
              for a different ask). Colors in the SAME group get merged onto one shared output
              layer; colors in DIFFERENT groups are guaranteed to stay apart (every entered color
              becomes its own explicit K-means seed before classification even runs, so two
              different-group shades can't quietly collapse into one cluster first). */}
          <div className="mb-2" style={{ borderTop: '1px solid #eee', paddingTop: '4px' }}>
            <div onClick={() => setColorGroupsOpen(o => !o)}
              style={{ cursor: 'pointer', fontSize: '0.65rem', fontWeight: 600, color: '#666', userSelect: 'none' }}>
              {colorGroupsOpen ? '▾' : '▸'} Colors
            </div>
            {colorGroupsOpen && (
              <div className="mt-1">
                {/* ROADMAP: "colors shall be moved down into a colors section where color groups
                    is also" -- the K-means color count now lives with Color Groups, since both
                    control the same underlying palette. */}
                <div className="d-flex align-items-center gap-1 mb-2">
                  <span style={{ fontSize: '0.65rem', color: '#666', width: '3.8rem', flexShrink: 0 }}>Colors</span>
                  <Form.Control size="sm" type="number" min={2} max={12}
                    value={stencilNumColors}
                    onChange={e => setStencilNumColors(Math.max(2, Math.min(12, Number(e.target.value) || 4)))}
                    style={{ fontSize: '0.65rem' }} />
                </div>
                {colorGroups.map((group, gi) => (
                  <div key={group.id} className="mb-2" style={{ border: '1px solid #eee', borderRadius: '4px', padding: '4px' }}>
                    <div className="d-flex align-items-center gap-1 mb-1">
                      <Form.Control size="sm" value={group.name}
                        placeholder={`Group ${gi + 1}`}
                        onChange={e => setColorGroups(gs => gs.map(g => g.id === group.id ? { ...g, name: e.target.value } : g))}
                        style={{ fontSize: '0.65rem' }} />
                      <Button size="sm" variant="link" style={{ padding: 0, color: '#dc3545', flexShrink: 0 }}
                        onClick={() => setColorGroups(gs => gs.filter(g => g.id !== group.id))}>
                        <FaTrash size={10} />
                      </Button>
                    </div>
                    <div className="d-flex flex-wrap gap-1 mb-1">
                      {group.colors.map((hex, ci) => (
                        <div key={ci} className="d-flex align-items-center gap-1">
                          <input type="color" value={hex}
                            onChange={e => setColorGroups(gs => gs.map(g => g.id !== group.id ? g : {
                              ...g, colors: g.colors.map((c, i) => i === ci ? e.target.value : c),
                            }))}
                            style={{ width: '1.3rem', height: '1.3rem', padding: 0, border: 'none', cursor: 'pointer', borderRadius: '2px' }} />
                          <Button size="sm" variant="link" style={{ padding: 0, color: '#dc3545' }}
                            onClick={() => setColorGroups(gs => gs.map(g => g.id !== group.id ? g : {
                              ...g, colors: g.colors.filter((_, i) => i !== ci),
                            }))}>
                            <FaTrash size={8} />
                          </Button>
                        </div>
                      ))}
                    </div>
                    <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.62rem' }}
                      onClick={() => setColorGroups(gs => gs.map(g => g.id !== group.id ? g : { ...g, colors: [...g.colors, '#808080'] }))}>
                      + Color
                    </Button>
                  </div>
                ))}
                <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.65rem' }}
                  onClick={() => setColorGroups(gs => [...gs, { id: uid(), name: '', colors: [] }])}>
                  + Add group
                </Button>
                {colorGroups.length > 0 && (
                  <div style={{ fontSize: '0.6rem', color: '#888', marginTop: '4px' }}>
                    Colors in the same group become one shared layer; colors in different groups
                    are guaranteed to stay on separate layers.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* ROADMAP: region-based version of the same idea, using drawn shapes instead of
              literal colors -- reuses existing on-canvas shapes as region markers instead of a
              new freehand-drawing tool: draw a simple shape over the sky, assign it to a group,
              and that whole area is forced onto one layer, distinct from any other group. Two
              shapes in the SAME group = "group together" (forced onto one shared layer even if
              they'd segment differently); two different groups = "keep separate" (never allowed
              to collapse onto the same layer) -- see ConstraintGroup's own doc comment and
              build_constraint_masks() in infer_stencil_layers_new.py for why these are actually
              the same underlying mechanism. */}
          <div className="mb-2" style={{ borderTop: '1px solid #eee', paddingTop: '4px' }}>
            <div onClick={() => setConstraintsOpen(o => !o)}
              style={{ cursor: 'pointer', fontSize: '0.65rem', fontWeight: 600, color: '#666', userSelect: 'none' }}>
              {constraintsOpen ? '▾' : '▸'} Segmentation Constraints (by shape/region)
            </div>
            {constraintsOpen && (
              <div className="mt-1">
                {usableShapeEntries.length === 0 ? (
                  <div style={{ fontSize: '0.6rem', color: '#888' }}>
                    Draw a shape (outline, simple shape, ...) over the image on a shapes layer first,
                    then come back here to assign it to a group.
                  </div>
                ) : (
                  <>
                    {constraintGroups.map((group, gi) => (
                      <div key={group.id} className="mb-2" style={{ border: '1px solid #eee', borderRadius: '4px', padding: '4px' }}>
                        <div className="d-flex align-items-center gap-1 mb-1">
                          <Form.Control size="sm" value={group.name}
                            placeholder={`Group ${gi + 1}`}
                            onChange={e => setConstraintGroups(gs => gs.map(g => g.id === group.id ? { ...g, name: e.target.value } : g))}
                            style={{ fontSize: '0.65rem' }} />
                          <Button size="sm" variant="link" style={{ padding: 0, color: '#dc3545', flexShrink: 0 }}
                            onClick={() => setConstraintGroups(gs => gs.filter(g => g.id !== group.id))}>
                            <FaTrash size={10} />
                          </Button>
                        </div>
                        {/* Multi-select dropdown (ROADMAP: "shall allow to select the shapes via
                            dropdown menu not via click") instead of a checkbox list -- ctrl/cmd-
                            click (or shift-click for a range) to select more than one, standard
                            native <select multiple> behavior. */}
                        <Form.Select multiple
                          value={group.shapeIds}
                          onChange={e => {
                            const selected = Array.from(e.target.selectedOptions).map(o => o.value);
                            setConstraintGroups(gs => gs.map(g => g.id !== group.id ? g : { ...g, shapeIds: selected }));
                          }}
                          style={{ fontSize: '0.62rem', height: 'auto', padding: '2px' }}
                          htmlSize={Math.min(6, Math.max(3, usableShapeEntries.length))}>
                          {usableShapeEntries.map(entry => (
                            <option key={entry.id} value={entry.id}>{entry.label}</option>
                          ))}
                        </Form.Select>
                      </div>
                    ))}
                    <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.65rem' }}
                      onClick={() => setConstraintGroups(gs => [...gs, { id: uid(), name: '', shapeIds: [] }])}>
                      + Add group
                    </Button>
                    <div style={{ fontSize: '0.6rem', color: '#888', marginTop: '4px' }}>
                      Shapes in the same group are forced onto one shared layer ("group together");
                      shapes in different groups never collapse onto the same layer ("keep separate").
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          <Button size="sm" variant="outline-secondary" className="w-100 mb-1" style={{ fontSize: '0.72rem' }}
            disabled={previewingPalettes || !selectedLayer?.dataUrl}
            onClick={runPreviewPalettes}>
            {previewingPalettes ? 'Scoring palettes…' : 'Preview Palettes'}
          </Button>
          {paletteError && !previewingPalettes && (
            <div style={{ fontSize: '0.65rem', color: '#dc3545', marginBottom: '4px' }}>{paletteError}</div>
          )}
          {paletteCandidates && paletteCandidates.length > 0 && (
            <div className="mb-1">
              <div style={{ fontSize: '0.6rem', color: '#888', marginBottom: '3px' }}>
                Pick a palette (highest-scoring is used by default) — extraction below will use it.
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                {paletteCandidates.map(c => {
                  const selected = selectedCandidateId === c.candidate_id;
                  return (
                    <div key={c.candidate_id}
                      onClick={() => setSelectedCandidateId(selected ? null : c.candidate_id)}
                      style={{
                        display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer',
                        padding: '3px 4px', borderRadius: '4px',
                        border: selected ? '1px solid #0d6efd' : '1px solid #ddd',
                        background: selected ? 'rgba(13,110,253,0.08)' : 'transparent',
                      }}>
                      <div style={{ display: 'flex', flexShrink: 0 }}>
                        {c.colors.map((hex, i) => (
                          <div key={i} style={{ width: '0.85rem', height: '0.85rem', background: hex, border: '1px solid rgba(0,0,0,0.15)' }} />
                        ))}
                      </div>
                      <span style={{ fontSize: '0.62rem', color: '#666' }}>
                        #{c.candidate_id} · score {c.scores.total.toFixed(3)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {/* ROADMAP: "mode shall be moved to above the button extract stencil layers" */}
          <div className="d-flex align-items-center gap-1 mb-1">
            <span style={{ fontSize: '0.65rem', color: '#666', width: '3.8rem', flexShrink: 0 }}>Mode</span>
            <Form.Select size="sm" value={stencilMode}
              onChange={e => setStencilMode(e.target.value as 'overlap' | 'jigsaw')}
              style={{ fontSize: '0.65rem' }}>
              <option value="overlap">Overlap</option>
              {/* Re-enabled -- repair_coverage()'s two real coverage bugs are fixed (see
                  infer_stencil_layers_new.py), verified against a real photo at 99.99% coverage. */}
              <option value="jigsaw">Jigsaw</option>
            </Form.Select>
          </div>
          <Button size="sm" variant="outline-secondary" className="w-100 mb-1" style={{ fontSize: '0.72rem' }}
            disabled={stenciling || !selectedLayer?.dataUrl}
            onClick={runInferStencilLayers}>
            {stenciling ? 'Extracting…' : pendingStencil ? 'Regenerate Preview' : 'Extract Stencil Layers'}
          </Button>
          {stencilError && !stenciling && (
            <div style={{ fontSize: '0.65rem', color: '#dc3545', marginBottom: '4px' }}>{stencilError}</div>
          )}
          {/* ROADMAP: preview-before-insert -- generation only shows a real-colored preview on
              canvas (StencilPreviewOverlay.tsx, via onPreviewStencilLayers) until this "Insert
              into Layer" is clicked. Applies to every generation now, not just when a Detail Map
              shaped it. */}
          {stencilInfo && pendingStencil && (
            <div style={{ border: '1px solid #cfe2ff', background: '#f0f6ff', borderRadius: '4px', padding: '6px', marginBottom: '4px' }}>
              <div style={{ fontSize: '0.65rem', color: '#666', marginBottom: '4px' }}>
                Preview: {stencilInfo.total_layers} layer(s), {stencilInfo.polygons} shape(s) — shown on
                canvas, not yet inserted.
              </div>
              <div className="d-flex align-items-center gap-1 mb-1">
                <span style={{ fontSize: '0.65rem', color: '#666', width: '3.8rem', flexShrink: 0 }}>Insert into</span>
                <Form.Select size="sm" value={targetLayerId} onChange={e => setTargetLayerId(e.target.value)}
                  style={{ fontSize: '0.65rem' }}>
                  {shapesLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                  <option value={NEW_LAYER_SENTINEL}>+ New Layer</option>
                </Form.Select>
              </div>
              <div className="d-flex gap-1">
                <Button size="sm" variant="primary" className="flex-grow-1" style={{ fontSize: '0.68rem' }}
                  onClick={() => {
                    onCreateShapesFromStencilLayers?.(pendingStencil.layer, pendingStencil.data, targetLayerId);
                    setPendingStencil(null);
                  }}>
                  Insert into Layer
                </Button>
                <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem' }}
                  onClick={() => {
                    setPendingStencil(null);
                    if (selectedLayer) onPreviewStencilLayers?.(selectedLayer, null);
                  }}>
                  Discard
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      {activeService === 'colorscore' && (
        <>
          {colorWeights.map((cw) => (
            <div key={cw.id} className="d-flex align-items-center gap-1 mb-1">
              <input type="color" value={cw.color}
                onChange={e => setColorWeights(ws => ws.map(w => w.id === cw.id ? { ...w, color: e.target.value } : w))}
                style={{ width: '1.5rem', height: '1.5rem', padding: 0, border: 'none', cursor: 'pointer', borderRadius: '2px', flexShrink: 0 }} />
              <Form.Control size="sm" type="number" value={cw.weight} min={-2} max={2} step={0.1}
                onChange={e => setColorWeights(ws => ws.map(w => w.id === cw.id ? { ...w, weight: parseFloat(e.target.value) } : w))}
                style={{ fontSize: '0.72rem', width: '4rem' }} />
              <Button size="sm" variant="link" style={{ padding: 0, color: '#dc3545', flexShrink: 0 }}
                onClick={() => setColorWeights(ws => ws.filter(w => w.id !== cw.id))}>
                <FaTrash size={10} />
              </Button>
            </div>
          ))}
          <Button size="sm" variant="outline-secondary" className="mb-1" style={{ fontSize: '0.72rem' }}
            onClick={() => setColorWeights(ws => [...ws, { id: uid(), color: '#00ff00', weight: 1.0 }])}>
            + Color
          </Button>
          <div className="d-flex align-items-center gap-1 mb-1">
            <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0, width: '1.5rem' }}>σ</span>
            <Form.Control size="sm" type="number" value={scoreSigma} min={1} max={100} step={1}
              onChange={e => setScoreSigma(Number(e.target.value) || 15)}
              style={{ fontSize: '0.72rem', width: '4.5rem' }} />
            <Form.Select size="sm" value={scoreCmap} onChange={e => setScoreCmap(e.target.value)}
              style={{ fontSize: '0.72rem' }}>
              {CMAPS.map(cm => <option key={cm}>{cm}</option>)}
            </Form.Select>
          </div>
          <Button size="sm" variant="primary" className="w-100"
            style={{ fontSize: '0.72rem' }}
            disabled={!hasPixels || colorWeights.length === 0 || scoreLoading}
            onClick={applyColorScore}>
            {scoreLoading ? 'Computing…' : 'Apply Color Score'}
          </Button>
        </>
      )}

      </div>
    </div>

    </>
  );
}
