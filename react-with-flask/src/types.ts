import type { Polygon } from '@svgdotjs/svg.js';
import type { RandomizerValue } from './parameterHelpers';

export type Point = [number, number];
export type ShapeId = string;

/** [shapeId, selected point coords, flat indices into `allShapePoints(rings)` (every ring's exterior
 *  AND holes, ring-by-ring)]. Mutations must go through `rebuildRingsFromFlatPoints`/`filterRingsByFlatIndex`. */
export type SelectedShapeEntry = [ShapeId, Point[], number[]];

/** One polygon part: an exterior ring plus zero or more hole rings. */
export type PolygonRings = { exterior: Point[]; holes: Point[][] };

/** All polygon parts for a shape (single-element for simple shapes). */
export type ShapeRings = PolygonRings[];

/** Wraps an SVG <path fill-rule="evenodd">; implemented by SvgPathShape (svg_shape.ts). */
export interface SvgShape {
  rings: ShapeRings;
  /** True for a 1D LineString shape (open polyline, laser-cutting cut line, no fill). */
  readonly isLine?: boolean;
  readonly node: Element;
  plot(rings: ShapeRings): void;
  show(): void;
  hide(): void;
  remove(): void;
  transform(): { rotate?: number };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  animate(duration: number): any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  opacity(o: number): any;
  on(event: string, handler: (e: Event) => void): void;
}

/** Transient drawing-phase polygon (svg.draw.js); converted to SvgShape in createShapes(). */
export interface SvgPolygon {
  _array: Point[];
  node: {
    points: Array<{ x: number; y: number }>;
    classList: DOMTokenList;
    style: CSSStyleDeclaration;
  };
  draw(action?: string): SvgPolygon;
  plot(points: Point[]): void;
  show(): void;
  hide(): void;
  remove(): void;
  transform(): { rotate?: number };
  animate(duration: number): {
    transform: (t: { rotate: number }) => void;
    opacity: (o: number) => { after: (cb: () => void) => void };
  };
  opacity(o: number): { after: (cb: () => void) => void };
  on(event: string, handler: (e: Event) => void): void;
}

/**
 * Per-shape style override. Unset fields fall through to the CSS-variable layer default
 * (index.css `--layer-color-*`/`--default-*`); set fields win via inline style.
 *
 * `cmap` (name from `COLORMAPS`) wins over `color` and renders as `fill: url(#cmap-<name>)`,
 * a shared objectBoundingBox `<linearGradient>` def rendered by svg_grid.tsx.
 */
export interface ShapeStyleOverride {
  cmap?: string;
  color?: string;       // fill
  edgecolor?: string;   // stroke
  linewidth?: number;   // stroke-width (px)
  linestyle?: 'solid' | 'dashed' | 'dotted';
  opacity?: number;     // 0-1, applied as CSS `opacity` (whole-element, on top of any fill-opacity)
}

// Structural grouping metadata mirroring the backend's `GroupedGeom`/`grouping` response
// (smart_shape_helpers.py::GroupedGeom). `groupKeys` is index-aligned with `shapeInstance.rings`
// (same order as the backend's `geom.geoms`), one tuple per axis in `groupBy`. A cut splitting one
// part duplicates its key across the pieces, as on the backend.
export type ShapeGrouping = {
  groupBy: string[];
  groupKeys: number[][];
};

// Implicit single-group stand-in for ungrouped shapes: `resolve_group_color_rule` is keyed off
// `group_keys`, so this lets them use the same color-rule machinery with no special-casing.
export const IMPLICIT_SINGLE_GROUP: ShapeGrouping = { groupBy: ['shape'], groupKeys: [[0]] };

/** Real grouping or the implicit fallback. Color-rule call sites use this; Explode must read
 *  `.grouping` directly (nothing to explode from the implicit slot). */
export function getEffectiveGrouping(grouping: ShapeGrouping | undefined): ShapeGrouping {
  return grouping ?? IMPLICIT_SINGLE_GROUP;
}

// A plain hex string (Static, deliberately not wrapped) or a real ChannelBinding.
export type ChannelBindingLike = string | ChannelBinding;

export type GroupColorRule = {
  // Subset/order of the shape's `grouping.groupBy` this rule colors by (e.g. ['ring'] on a
  // ['ring','element'] shape).
  groupBy: string[];
  // Keyed by `JSON.stringify(subKey)`; plain object (not Map) so it persists via JSON as-is.
  perKeyBindings?: Record<string, ChannelBindingLike>;
  // Fallback for keys with no `perKeyBindings` entry; Static = only this set, as a hex string.
  defaultBinding?: ChannelBindingLike;
  // Colour fitting: every piece is coloured with what the image layer holds under it (its mean colour), or -- with a palette -- the palette colour / colour image
  // that fits it best; overrides the bindings for the pieces the image can colour.
  imageFit?: ImageFit;
};

/** A colour source: a '#rrggbb' string or a colour image `{ image_layer: id }`. */
export type ColorSourceValue = string | { image_layer: string };
export type ImageFit = { layerId: string; palette: ColorSourceValue[] };

// Hierarchical (cascading) color rule, frontend-only (backend counterpart
// `channels.py::resolve_hierarchical_color_rule` is not wired to any route). Each level is sparse;
// a polygon takes the MOST SPECIFIC non-empty level. Sibling levels (Ring vs Element) tie-break by
// `groupBy` axis order (earlier wins), matching the backend's `_axis_subsets_by_specificity`.
export type GroupColorRuleLevel = {
  perKeyBindings?: Record<string, ChannelBindingLike>;
  defaultBinding?: ChannelBindingLike;
};

export type HierarchicalGroupColorRule = {
  imageFit?: ImageFit;
  // Keyed by comma-joined, `groupBy`-ordered axis subset ("" = Whole shape, "ring,element" = Polygon).
  // An absent level is empty (cascade continues past it).
  levels: Record<string, GroupColorRuleLevel>;
};

export interface ShapeRecord {
  id: ShapeId;
  shapeClass: string;
  shapeInstance: SvgShape;   // always an SvgPathShape; rings holds all polygon parts + holes
  label?: string;
  layerId?: string;          // which shapes layer this shape belongs to
  origin?: ShapeOriginData;  // generation recipe for smart/chain shapes
  skeleton?: { path: Point[]; timestamps: number[] };
  styleOverride?: ShapeStyleOverride;
  // Present whenever the backend returned `grouping` (circle_sectors/circle_rays), regardless of
  // `meld`; absent for every other shape.
  grouping?: ShapeGrouping;
  // Color rule (only meaningful with `grouping`). Kept separate from `grouping` because that mirrors
  // the backend response 1:1.
  groupColorRule?: GroupColorRule;
  // UI-authored hierarchical rule; `groupColorRule` is its flattened form (what is sent/rendered;
  // see `flattenHierarchicalRule`). Not persisted by useProjectPersistence.ts, so reopening
  // reconstructs from the flattened form only.
  groupColorRuleLevels?: HierarchicalGroupColorRule;
  // Last-resolved hex per `JSON.stringify(subKey)`; persisted so a dangling reference (deleted
  // channel, vanished group key) degrades to the last known color. See `resolve_group_color_rule`.
  resolvedColors?: Record<string, string>;
  // Non-interactable: click/hover pass through (same as the `lattice-shape` classList skip in P_Shapes.tsx).
  isBackground?: boolean;
  /** ISO 8601. `createdAt` is set once in `useCreateShapes.ts` and carried across replace-in-place.
   *  `updatedAt` is only touched on smart-shape edits; many other mutations edit geometry in place
   *  via refs and do NOT update it. */
  createdAt?: string;
  updatedAt?: string;
  /** World-space translation over a smart shape's raw (origin-centered) backend geometry. Set at
   *  insert time, REAPPLIED on every regenerate. Translation only: rotate/scale/skew from bbox
   *  handles are discarded on regenerate. Text uses its own placement, not this field. */
  positionOffset?: { x: number; y: number };
  /** Vector from the shape's bounding-box centre to its anchor point (the backend's `anchorPoint`), when the generator reports one. Editing the shape pins the anchor point, not the box centre. */
  anchorFromBox?: { x: number; y: number };
}

export type ShapesDict = Record<ShapeId, ShapeRecord>;

export interface ShapeObjItem {
  shapeInstance: SvgPolygon | SvgShape;  // SvgPolygon during drawing; SvgShape after createShapes()
  shapeClass: string;
  id: ShapeId;
  label?: string;      // exact final label (used as-is)
  labelBase?: string;  // base for auto-numbering: createShapes appends " N"
  origin?: ShapeOriginData;
  skeleton?: { path: Point[]; timestamps: number[] };
  styleOverride?: ShapeStyleOverride;
  isBackground?: boolean;
  grouping?: ShapeGrouping;
  groupColorRule?: GroupColorRule;
  groupColorRuleLevels?: HierarchicalGroupColorRule;
  resolvedColors?: Record<string, string>;
  positionOffset?: { x: number; y: number };
  /** Vector from the shape's bounding-box centre to its anchor point (the backend's `anchorPoint`), when the generator reports one. Editing the shape pins the anchor point, not the box centre. */
  anchorFromBox?: { x: number; y: number };
}

// ---------------------------------------------------------------------------
// ShapeModuleData — mirrors Python's ShapeModule class in shape_operations.py
// ---------------------------------------------------------------------------

/** Recursive operation node, 1:1 with Python's ShapeModule. `operation` null = identity/leaf;
 *  `shapeInstance` is ONLY present at the outermost level after a successful build. */
export type ShapeModuleData = {
  shape: ShapeModuleData | string;
  operation: string | null;
  args: (ShapeModuleData | string | unknown)[];
  kwargs: Record<string, unknown>;
  skeleton: ShapeModuleData | string | null;
  shapeClass: 'ShapeModule' | 'dumb-shape' | 'smart-shape';
  shapeInstance?: number[][][][];          // only at outermost level, set after build
};

// JSON-serializable chain node (internal editor format, used for /api/chain/execute)
export type ChainNodeData = {
  id: string;
  shapes: string[];
  ops: ChainNodeOpData[];
  // Root-only: numpy reseed before rebuilding (mirrors ShapeModule's `seed`); set by `ungroupShape`
  // so rebuilt geometry is reproducible.
  seed?: number;
};
export type ChainNodeOpData = {
  id: string;
  operation: string | null;
  params: Record<string, unknown>;
  paramModes: Record<string, string>;
  secondaryInput: ChainNodeData;
  collapsed: boolean;
};

// Text shape params — stored in origin so it can be re-edited
export type TextShapeParams = {
  text: string;
  fontUrl: string;
  fontSize: number;
  letterSpacing: number;
  // When set, text resolves through this Font Creator layer's glyph variants instead of `fontUrl`.
  // Single-line only; glyph rotation/metric-stretch/stroke transforms are NOT composed (they are
  // live SVG attributes on the original nodes, not baked into rings).
  fontLayerId?: string;
  /** Separate font file for bold; used by `textToPathD` instead of the `BOLD_STAMP_OFFSETS` faux-bold. */
  boldFontUrl?: string;
  /** Per-character style, index-aligned with `text` (newline entries are inert). `bold` is a
   *  stamped approximation; underline/strikethrough are one shape per same-styled RUN per line.
   *  Kept in sync with `text` edits only for append/trim-at-end (`resyncCharStyles`); a mid-text
   *  edit resets the whole array. */
  charStyles?: Array<{ bold?: boolean; italic?: boolean; underline?: boolean; strikethrough?: boolean; fontSize?: number }>;
  /** Line-height multiplier of fontSize between rows. Default 1.2. */
  lineHeightMult?: number;
  /** Relative to the WIDEST line (no fixed box width; lines break only on typed newlines).
   *  'justify' leaves the last line, and lines with no space, unstretched. */
  textAlign?: 'left' | 'center' | 'right' | 'justify';
  /** Transform-panel ops applied after insertion, replayed in order on regenerated geometry so a
   *  text edit doesn't discard them. Only anchor-free or own-center variants are recorded; ops
   *  around a custom pivot/canvas origin/group center can't replay meaningfully and are NOT recorded. */
  postOps?: Array<
    | { op: 'buffer'; kwargs: { distance: number } }
    | { op: 'rotate'; kwargs: { angleDeg: number } }
    | { op: 'scale'; kwargs: { xfact: number; yfact: number } }
    | { op: 'skew'; kwargs: { xs: number; ys: number } }
  >;
  /** Delta added to `viewBoxCenter` on a FRESH insert only (`existingId` undefined); edits re-center
   *  on the shape's own current bbox center and ignore it. */
  positionOffset?: { x: number; y: number };
};

// Origin recipe for smart/chain shapes — lets them be re-edited later
export type ShapeOriginData =
  | {
      type: 'smart'; shapeName: string; args: Record<string, unknown>;
      // Set when created via a `shapePresets.ts` preset; ShapePropsPanel's "Generalize" steps up from it.
      presetId?: string;
      // True once a manual geometry edit (Substract/Eraser) diverged rings from `args`/`presetId`.
      // "Restore Smart" re-runs `args` and clears it.
      modifiedSinceGenerate?: boolean;
    }
  | { type: 'module'; module: ShapeModuleData; chainNode: ChainNodeData }
  | { type: 'text'; textParams: TextShapeParams }
  // lineParams is really LinePenOptions (components/P_Shapes/utils/line-polygon.ts) — kept as
  // Record<string, unknown> here to avoid a circular import (that module imports Point/ShapeRings
  // from this file); cast at the point of use instead.
  | { type: 'line'; lineParams: Record<string, unknown> }
  // Lattice-tab insertion, distinct from 'smart' even for generators available in both panels
  // (tiled reference grid vs single instance; must be told apart on reload). `latticeElementType`
  // is the display name and doubles as the key into the backend's get_lattice_function_map().
  | { type: 'lattice'; latticeElementType: string; args: Record<string, unknown>; centerOnly?: boolean }
  // "Explode" leaf: one group-key selection out of a parent smart shape's `grouping`; resolved
  // backend-side (`select_group` in api.py). Re-runs the parent generator from
  // `parentArgs`/`parentScale` and re-resolves `selection`. `parentId` is a live reference (if the
  // parent still exists) for useGroupExplode.ts recompute; the parent's generator/args are
  // denormalized here so the leaf survives parent deletion.
  | {
      type: 'group-member';
      parentId: ShapeId;
      parentShapeName: string;
      parentArgs: Record<string, unknown>;
      parentScale?: [number, number];
      selection: GroupSemanticSelection;
    };

// Wire format of the backend's `resolve_group_selection`. `groupBy`: ordered subset of the parent's
// axis names; `keys`: tuples matching `groupBy`, OR'd together.
export type GroupSemanticSelection = { groupBy: string[]; keys: number[][] };

export type SelectionMode = 'touched' | 'contained' | 'majority';

// ---------------------------------------------------------------------------
// Font Creator data model (FONT_CREATOR.md). Glyphs are NOT plain shapes: each holds *variants*,
// each a `ChainNodeData` composition. Persisted in FontLayerMeta (useUnifiedLayers.ts) via layers.props_json.
// ---------------------------------------------------------------------------

export type RandomDistribution = 'uniform';

export type ParamRandomization = {
  enabled: boolean;
  min: number;
  max: number;
  distribution: RandomDistribution;
};

// Glyph/variant `overrides` (Partial<>) layer over the font's `globalParameters`; undefined inherits.
export type GlyphTransformParams = {
  rotation: number;
  rotationRandomization?: ParamRandomization;
  // italic/bold are not scalars: they are dedicated variants (GlyphVariant.style) plus a font-wide
  // fallback (FontLayerMeta.styleFallback).
  positionX: number;
  positionY: number;
  positionXRandomization?: ParamRandomization;
  positionYRandomization?: ParamRandomization;
  stroke: { width: number; wiggle: number };
  underline: {
    enabled: boolean; offsetY: number; startX: number; endX: number; thickness: number;
    wiggle: number; startShape: string; endShape: string;
  };
  strikethrough: {
    enabled: boolean; offsetY: number; startX: number; endX: number; thickness: number;
    wiggle: number; startShape: string; endShape: string;
  };
};

export function makeDefaultTransformParams(): GlyphTransformParams {
  return {
    rotation: 0, positionX: 0, positionY: 0,
    stroke: { width: 0, wiggle: 0 },
    underline: { enabled: false, offsetY: -50, startX: 0, endX: 0, thickness: 20, wiggle: 0, startShape: 'flat', endShape: 'flat' },
    strikethrough: { enabled: false, offsetY: 300, startX: 0, endX: 0, thickness: 20, wiggle: 0, startShape: 'flat', endShape: 'flat' },
  };
}

// Leaf reference to another glyph variant's geometry (accent, dash, ...). `detached` freezes it to
// `bakedGeom` so it stops tracking the referenced component.
export type GlyphComponentRef = {
  targetVariantId: string;
  detached: boolean;
  bakedGeom?: ShapeRings;
};

export type GlyphVariant = {
  id: string;                       // "{unicode}-{variantId}", renumbered densely on save
  weight: number;                   // default 1 — selection-probability weight (§7)
  module: ChainNodeData;            // this variant's shape composition
  componentRefs?: GlyphComponentRef[];  // composite-glyph shared-component references, if any
  advanceWidth?: number;
  leftSideBearing?: number;
  rightSideBearing?: number;
  overrides: Partial<GlyphTransformParams>;
  // Geometry is stored at absolute canvas position but interpreted relative to the glyph cell bbox;
  // `originOffset` is the cell's world origin at creation (`getCellOrigin`). Not yet consumed.
  originOffset?: { x: number; y: number };
  // Per-edge anchoring to the cell's guide lines: 'stretch' resizes, 'move' only translates.
  // `xFollow` (0-100) is the horizontal blend. Undefined = stretch both edges, 100% xFollow.
  // Not yet consumed or exposed in UI.
  metricAnchors?: {
    top: { line: 'ascender' | 'capHeight' | 'xHeight' | 'baseline'; mode: 'stretch' | 'move' };
    bottom: { line: 'xHeight' | 'baseline' | 'descender'; mode: 'stretch' | 'move' };
    xFollow: number;
  };
  // Overall on/off (default true). In the default (undefined `metricAnchors`) case the baseline stays
  // fixed and the top edge (capHeight, or xHeight for lowercase) stretches with the current metric
  // relative to `designMetrics`. Full `metricAnchors` is not consumed.
  followsMetrics?: boolean;
  // Font metrics when this geometry was drawn; live metric edits become `new / design` stretch
  // ratios. Absent (legacy) = treated as equal to current metrics on first sight (no-op stretch).
  designMetrics?: { capHeight: number; xHeight: number };
  // Style this variant is a dedicated drawing for; undefined = 'regular'. Lets the I/B toggles
  // find a dedicated variant before falling back to a synthetic transform.
  style?: 'regular' | 'italic' | 'bold' | 'boldItalic';
};

export type GlyphData = {
  glyphName: string;
  unicode: number;
  variants: GlyphVariant[];
  overrides: Partial<GlyphTransformParams>;
  // Variant (index into `variants`) being edited/previewed; drives which variant's shapes are shown
  // (`shapeInstance.hide()/.show()`) and which one "assign from selection" updates.
  activeVariantIndex?: number;
  // I/B toggle state, independent of `activeVariantIndex`. Toggling jumps to a variant tagged with
  // the resulting style if one exists, else FontLayerMeta.styleFallback decides.
  activeStyleToggle?: { italic: boolean; bold: boolean };
};

// Fallback when italic/bold is toggled but no variant is tagged: run a ChainModulesPanel
// `OPERATIONS` op against a base variant, or keep the regular rendering.
export type StyleFallbackConfig = {
  mode: 'transform' | 'defaultFont';
  operation?: string;    // one of ChainModulesPanel.OPERATIONS' `value`s, only meaningful when mode==='transform'
  params?: Record<string, unknown>;
};

export type FontStyleFallback = {
  italic: StyleFallbackConfig;
  bold: StyleFallbackConfig;
  // Starting variant for bold+italic before the missing style's transform is applied on top.
  boldItalicBasis: 'regular' | 'bold' | 'italic';
};

export function makeDefaultStyleFallback(): FontStyleFallback {
  return {
    italic: { mode: 'transform', operation: 'skew', params: { xs: 12, ys: 0, origin: 'center', use_radians: false } },
    bold: { mode: 'transform', operation: 'buffer', params: { distance: 20, quad_segs: 16, cap_style: 'round', join_style: 'round', mitre_limit: 5.0, single_sided: false } },
    boldItalicBasis: 'regular',
  };
}

export type PairRuleZOrder = 'normal' | 'front' | 'back';

export type PairRule = {
  dx: number;
  dy: number;
  zOrder: PairRuleZOrder;
  subtractFrom?: string[];
  subtractScale?: number;
  // Range around dx/dy; "off" is min === max === 0.
  dxRandomization?: { min: number; max: number };
  dyRandomization?: { min: number; max: number };
};

export type FontBaseMetrics = {
  sourceFamilyName: string;
  sourceStyleName: string;
  unitsPerEm: number;
  ascender: number;
  descender: number;
  capHeight: number;
  xHeight: number;
};

// ---------------------------------------------------------------------------
// Channels — mirrors api/py_patterns/models/channels.py (see its module docstring). A Channel is a
// shared value SOURCE; a ChannelBinding is a param's own consumption of it.
// ---------------------------------------------------------------------------

export type ChannelId = string;
export type ChannelKind = 'random' | 'reactive' | 'optimizing' | 'manual' | 'calc';

export interface ChannelBase {
  id: ChannelId;
  name: string;
  kind: ChannelKind;
  /** A manual channel that belongs to a saved shape / pattern: set in the shape's own form (one per inserted copy), not listed in the global
   *  Channels panel. */
  local?: boolean;
}

export interface RandomChannel extends ChannelBase {
  kind: 'random';
  distribution: RandomizerValue;
}

export interface ReactiveChannel extends ChannelBase {
  kind: 'reactive';
  source: {
    rel: string; subtype: string; geo_ref: string; layer_id?: string | number | null;
    color?: unknown; progress?: number; geo_mod?: unknown[]; anchor?: [number, number];
    kwargs?: Record<string, unknown>;
  };
}

export type OptimizingObjectiveMode = 'minimize' | 'maximize' | 'min_abs_diff';

export interface OptimizingChannel extends ChannelBase {
  kind: 'optimizing';
  bounds: [number, number];
  max_iter: number;
  mode: OptimizingObjectiveMode;
  objectiveExpr: string;
  target?: number;
  /** Reference shapes the objective measures against; fixed vs same-cell realization is implied
   *  by shape kind (dumb -> fixed, smart/face element -> same-cell). */
  referenceShapeIds: string[];
}

export interface ManualChannel extends ChannelBase {
  kind: 'manual';
  value: number;
  min: number;
  max: number;
  /** Reset baseline; not wired to any reset action yet. */
  default: number;
  /** Only multiples of `step` from `min` are allowed. */
  step?: number;
  /** Only these numbers are allowed (then min/max are their extremes). */
  values?: number[];
  /** Text choice: the channel yields the chosen text; `value` is its index (min 0, max length - 1). */
  choices?: string[];
}

export interface CalcChannel extends ChannelBase {
  kind: 'calc';
  /** CalcPicker's CalculationValue; matches api.py apply_classes' `__calculation__` recognition. */
  calculation: { __calculation__: true; tokens: unknown[]; expr?: string };
}

export type AnyChannel = RandomChannel | ReactiveChannel | OptimizingChannel | ManualChannel | CalcChannel;

/** A param's reference to a shared channel plus its own transform. `default` is Reactive-only;
 *  `res_order` applies to all kinds except Manual. */
export interface ChannelBinding {
  channelId: ChannelId;
  start_val: number;
  factor: number;
  /** 'none' skips only the bounds/remap step; start_val/factor still apply. */
  easing_fun: string;
  easing_kwargs: { lowerbound: number; upperbound: number };
  default?: number;
  res_order: number;
  /** Group-color only; see ChannelBoundValue in parameterHelpers.ts (wire-format twin). */
  gradientFrom?: string;
  gradientTo?: string;
}

export type OriginType = 'action' | 'undo' | 'redo';

/** Undo-stack entry: a self-contained closure pair built where the action happens, so both
 *  directions exist by construction (no central dispatcher to drift out of sync). */
export type UndoableAction = {
  label: string;   // action type name, kept for debugging/dev-tools only
  undo: () => void;
  redo: () => void;
  /** Optional: called when this action is discarded from the redo stack without being redone
   *  (i.e. a new action is pushed while it's still sitting in the redo stack). Only needed by
   *  actions that hold on to resources (e.g. hidden-but-not-deleted shape instances) that would
   *  otherwise leak once nothing can ever reach them again. */
  discard?: () => void;
};
