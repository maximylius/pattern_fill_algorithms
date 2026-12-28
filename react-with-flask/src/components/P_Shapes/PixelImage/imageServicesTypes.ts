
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
