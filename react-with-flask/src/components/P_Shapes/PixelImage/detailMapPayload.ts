import { type ImageLayer, type DetailMapParamState } from './useImageLayers';

/** A 1x1 gray (128 = neutral) PNG data URL -- resizes to a uniformly-neutral map of any
 *  resolution server-side. Used as a fallback so `simplify`'s Default value can apply globally
 *  even when nothing's been painted (see `buildDetailMapsPayload`'s own doc comment for why this
 *  needs a real map, unlike blur/min-area). */
export const BLANK_NEUTRAL_MAP =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVQIHWNoAAAAggCB8KrjIgAAAABJRU5ErkJggg==';

/** ROADMAP "multi-parameter detail maps": resolves each pipeline parameter's effective map --
 *  its own diverged map if it has one, else the overall/default map (matching DetailMapPanel.tsx's
 *  "synced" concept) -- into the `detail_maps` dict shape `PipelineConfig.detail_maps` expects
 *  server-side. `undefined` (not an empty object) when nothing at all has been painted, so the
 *  request body omits the field entirely rather than sending a dict of nulls.
 *
 *  ROADMAP: "simplify tolerance... default value shall apply globally [even unpainted] -- it's
 *  the user's fault/wish if they move the default to a larger value." Unlike blur/min-area (whose
 *  Default is a separate top-level field always sent regardless of any map), `simplify`'s entire
 *  pipeline stage is skipped server-side unless a `'simplify'` key is present in `detail_maps` at
 *  all (see `adaptive_simplify_contour`'s own doc comment for why -- unconditionally applying one
 *  tolerance to every contour is what caused the original verified regression this stage's opt-in
 *  design exists to avoid). So `simplify` gets a synthetic all-neutral placeholder map whenever no
 *  real one exists, purely so the Default value actually reaches the pipeline -- the user has
 *  explicitly accepted that setting Default away from 0 with nothing painted now behaves like the
 *  old disabled global-tolerance stage (uniform across every contour), same trade-off, opt-in by
 *  their own choice of value rather than by a map. */
export function buildDetailMapsPayload(layer: ImageLayer | null): Record<string, string> | undefined {
  if (!layer) return undefined;
  const overall = layer.detailMapOverall ?? undefined;
  const resolve = (param: DetailMapParamState) => (param.synced ? overall : param.map ?? undefined);
  const maps: Record<string, string> = {};
  const blur = resolve(layer.detailMapBlur);
  const minArea = resolve(layer.detailMapMinArea);
  const simplify = resolve(layer.detailMapSimplify);
  if (blur) maps.blur = blur;
  if (minArea) maps.min_area = minArea;
  maps.simplify = simplify ?? BLANK_NEUTRAL_MAP;
  return Object.keys(maps).length > 0 ? maps : undefined;
}

/** ROADMAP: "some of its properties need to be pixel adjustable values as well" -- these
 *  fraction-based settings (min-area/tiny-region/repair/coverage are AREA fractions of the whole
 *  image; smoothing/simplify are DISTANCE fractions of the image diagonal, matching each field's
 *  own backend doc comment in infer_stencil_layers_new.py) are genuinely resolution-independent
 *  by design, so the field itself stays a fraction -- but a raw percentage means nothing without
 *  knowing the loaded image's actual size, so these compute the equivalent pixel count/length for
 *  display next to each field, given the current image's real dimensions. */
export function areaFractionToPxLabel(fraction: number, layer: ImageLayer | null): string | null {
  if (!layer?.pixels) return null;
  return `≈ ${Math.round(fraction * layer.pixels.width * layer.pixels.height).toLocaleString()} px²`;
}
export function distanceFractionToPxLabel(fraction: number, layer: ImageLayer | null): string | null {
  if (!layer?.pixels) return null;
  const diagonal = Math.hypot(layer.pixels.width, layer.pixels.height);
  return `≈ ${(fraction * diagonal).toFixed(1)} px`;
}

/** ROADMAP: "a slider for each parameter... default = neutral color, min = smooth color, max =
 *  detail color" -- sends each parameter's user-tunable range only when that parameter actually
 *  has a map in play (a range with no map to apply it to does nothing server-side), keyed to
 *  match `PipelineConfig.detail_param_ranges`'s own key names. */
export function buildDetailParamRangesPayload(
  layer: ImageLayer | null, maps: Record<string, string> | undefined,
): Record<string, Record<string, number>> | undefined {
  if (!layer || !maps) return undefined;
  const ranges: Record<string, Record<string, number>> = {};
  if (maps.blur) ranges.blur = { detail: layer.detailMapRanges.blur.detail, smooth: layer.detailMapRanges.blur.smooth };
  if (maps.min_area) {
    const r = layer.detailMapRanges.minArea;
    ranges.min_area = { detail: r.detail, neutral: r.neutral ?? 0.00002, smooth: r.smooth };
  }
  if (maps.simplify) {
    const r = layer.detailMapRanges.simplify;
    ranges.simplify = { detail: r.detail, neutral: r.neutral ?? 0, smooth: r.smooth };
  }
  return Object.keys(ranges).length > 0 ? ranges : undefined;
}
