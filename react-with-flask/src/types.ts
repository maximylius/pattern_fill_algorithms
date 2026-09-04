import type { Polygon } from '@svgdotjs/svg.js';
import type { RandomizerValue } from './parameterHelpers';

export type Point = [number, number];
export type ShapeId = string;

/** Tuple: [shapeId, selected points coords, selected point indices into rings[0].exterior] */
export type SelectedShapeEntry = [ShapeId, Point[], number[]];

/** One polygon part: an exterior ring plus zero or more hole rings. */
export type PolygonRings = { exterior: Point[]; holes: Point[][] };

/**
 * All polygon parts for a shape.
 * [{ exterior, holes }, ...]
 * — single-element for simple/dumb shapes, multi-element for multi-polygon shapes.
 */
export type ShapeRings = PolygonRings[];

/**
 * The stored shape interface: wraps an SVG <path fill-rule="evenodd"> element.
 * Implemented by SvgPathShape in svg_shape.ts.
 */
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

/**
 * Transient drawing-phase polygon (svg.draw.js, <polygon>).
 * Only used during interactive drawing; converted to SvgShape in createShapes().
 */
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
 * Per-shape style override (ROADMAP 2.20). Every field is optional -- an unset/undefined field
 * falls through to the existing CSS-variable-driven layer default (see index.css
 * `--layer-color-*`/`--default-*` cascade); an explicitly-set field wins via inline style, which
 * always beats a class-based CSS rule regardless of selector specificity, so this rides the
 * existing cascade instead of fighting it.
 *
 * `cmap` (ROADMAP 45) is a colormap name from `utils/colormaps.ts`'s `COLORMAPS` list -- when set,
 * it wins over `color` and renders as `fill: url(#cmap-<name>)`, referencing one of the shared
 * `<linearGradient>` defs `svg_grid.tsx` renders (gradientUnits="objectBoundingBox", so each
 * shape's own bounding box becomes the gradient's 0..1 frame with no per-shape gradient needed).
 */
export interface ShapeStyleOverride {
  cmap?: string;
  color?: string;       // fill
  edgecolor?: string;   // stroke
  linewidth?: number;   // stroke-width (px)
  linestyle?: 'solid' | 'dashed' | 'dotted';
  opacity?: number;     // 0-1, applied as CSS `opacity` (whole-element, on top of any fill-opacity)
}

// Phase 4 (per-polygon color/optimization architecture) — structural grouping metadata for an
// unmelded (meld=false) smart shape, mirroring the backend's `GroupedGeom`/`grouping` response
// field (see api/py_patterns/smart_shapes/smart_shape_helpers.py::GroupedGeom, api.py's
// `/api/load-interface/smart-shapes/generate`). `groupKeys` is index-aligned with the shape's own
// flattened polygon parts (`shapeInstance.rings`, same ordering the backend's `geom.geoms` used) —
// one tuple (as a plain number[], JSON-serializable) per axis combination named by `groupBy` (e.g.
// `['ring', 'element']`). A cut splitting one structural part duplicates that part's key across
// the resulting pieces, same as on the backend.
export type ShapeGrouping = {
  groupBy: string[];
  groupKeys: number[][];
};

// Fix: an ungrouped shape (no real `ShapeGrouping` -- most dumb shapes, and any smart shape whose
// generator either doesn't support structural grouping at all or melded down to one part) used to
// have NO way to carry a live, channel-driven color -- `resolve_group_color_rule` (backend) is
// keyed off `group_keys`, and an ungrouped shape simply had none to key off, so a previous pass
// baked a Dynamic Color Fill's resolved hex once at click time instead (see useColorFillApply.ts's
// former design-decision comment, now updated). The fix: give an ungrouped shape this IMPLICIT
// single-group representation -- one slot covering the whole shape -- so it flows through the
// EXACT SAME GroupColorRuleSection/resolve_group_color_rule/exact_assignment machinery a real
// multi-part grouped shape already gets, with zero special-casing in that machinery itself.
export const IMPLICIT_SINGLE_GROUP: ShapeGrouping = { groupBy: ['shape'], groupKeys: [[0]] };

/** A shape's `grouping` for color-rule purposes -- its REAL grouping when it has one, or the
 *  implicit single-group fallback above when it doesn't. Every call site that reads `grouping`
 *  purely to drive `GroupColorRuleSection`/`applyGroupColorRule` (not Explode, which stays gated on
 *  REAL grouping only -- there's nothing to explode out of one implicit slot) should go through
 *  this rather than reading `.grouping` directly, so ungrouped shapes get the same color UI. */
export function getEffectiveGrouping(grouping: ShapeGrouping | undefined): ShapeGrouping {
  return grouping ?? IMPLICIT_SINGLE_GROUP;
}

// Phase 5 (per-polygon color/optimization architecture) — color as a channel-driven per-group
// value. `ChannelBindingLike` is either a plain hex string (Static: a literal value with no
// channel at all, per the phase spec -- deliberately NOT wrapped in a ChannelBinding) or a real
// `ChannelBinding` (any of the 5 existing kinds, `manual_color`'s own new kind included, resolved
// backend-side the same way any other ChannelBinding is). `GroupColorRule` is a small wrapper
// around that, keyed per distinct group key rather than storing one scalar per param the way an
// ordinary ChannelBinding does — see ROADMAP.md's Phase 5 entry for the full design writeup.
export type ChannelBindingLike = string | ChannelBinding;

export type GroupColorRule = {
  // Subset/order of the shape's own `grouping.groupBy` this rule colors by -- e.g. a shape grouped
  // by ['ring','element'] can still carry a rule keyed by ['ring'] alone (every element in a ring
  // shares that ring's color). Omitting/matching the full groupBy colors every distinct compound
  // key independently.
  groupBy: string[];
  // Keyed by `JSON.stringify(subKey)` (the projected key, per `groupBy` above) -- plain-object
  // keys rather than a Map so this rides through JSON.stringify/persistence with no extra
  // ser/deserialize step, per the flagged convention for these plain (non-branded) tuples.
  perKeyBindings?: Record<string, ChannelBindingLike>;
  // Falls back for any group key with no entry of its own in `perKeyBindings` -- this is what
  // makes "Static" trivial: set only `defaultBinding` to a plain hex string, no per-key entries.
  defaultBinding?: ChannelBindingLike;
};

// Hierarchical (cascading) color rule -- frontend-only redesign on top of the plain `GroupColorRule`
// above (backend counterpart: `channels.py::resolve_hierarchical_color_rule`, not yet wired to any
// route). Lets a rule be authored at SEVERAL axis-subset levels at once ("Whole shape" / "Ring" /
// "Element" / "Polygon" for a 2-axis shape) instead of forcing one fixed granularity for the whole
// rule -- each level is independently sparse; a polygon's color is whichever level has the MOST
// SPECIFIC non-empty entry for it (CSS-cascade "nearest non-empty ancestor wins"). `Ring`/`Element`
// are siblings (neither's a subset of the other) -- when both have an entry for the same polygon,
// `groupBy`'s own axis order is the deterministic tiebreak (earlier axis wins), matching the backend
// function's `_axis_subsets_by_specificity` exactly.
export type GroupColorRuleLevel = {
  perKeyBindings?: Record<string, ChannelBindingLike>;
  defaultBinding?: ChannelBindingLike;
};

export type HierarchicalGroupColorRule = {
  // Keyed by a comma-joined, `groupBy`-ordered axis-name subset ("" = Whole shape, "ring",
  // "element", "ring,element" = Polygon for a ['ring','element'] shape) -- NOT a JSON array, since
  // this is a dict key, not a wire value passed through JSON.stringify elsewhere. A level absent
  // from this map is fully empty (cascade continues past it, same as an explicitly empty one).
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
  // Phase 4 (design correction, post-Phase-4): populated whenever the backend returned
  // `grouping` -- only circle_sectors/circle_rays/circle_segments support this today, but for
  // those three it's ALWAYS present regardless of `meld`. `meld` only controls whether
  // touching/overlapping structural parts are fused (under a compound key) before being sent;
  // it no longer gates whether grouping exists at all. Absent for every other shape.
  grouping?: ShapeGrouping;
  // Phase 5: this shape's color rule (only meaningful alongside `grouping`) plus the last-resolved
  // snapshot of actual hex colors, one per distinct (projected) group key -- keyed by
  // `JSON.stringify(subKey)`, same keying `groupColorRule.perKeyBindings` uses. Persisted
  // alongside the rule itself (not just kept in frontend memory / re-derived on load) specifically
  // so a dangling reference (a deleted channel, a group key that no longer exists after a
  // regenerate) degrades to "last known color" instead of blank/error -- see
  // `resolve_group_color_rule`'s docstring (api/py_patterns/models/channels.py) for the backend
  // half of this contract. Lives alongside `groupColorRule` rather than nested inside `grouping`
  // because `grouping` mirrors the backend's structural response 1:1 (no color concept there);
  // this is purely a frontend/color-rule-owned cache of an act of resolution.
  groupColorRule?: GroupColorRule;
  // The hierarchical rule authored in the UI, kept alongside the flattened `groupColorRule` above
  // (which is what actually gets sent/resolved/rendered -- see `flattenHierarchicalRule` in
  // `GroupColorRuleSection.tsx`). ROADMAP gap: NOT yet threaded through
  // `Project/useProjectPersistence.ts` save/load, so reopening a saved shape's color rule for
  // editing currently reconstructs from the flattened form only (one level, not the original
  // per-level authoring intent) rather than round-tripping the real level structure.
  groupColorRuleLevels?: HierarchicalGroupColorRule;
  resolvedColors?: Record<string, string>;
  // ROADMAP: "Background Element" -- non-interactable (click/hover pass through it, same
  // convention as the existing `lattice-shape` classList skip in P_Shapes.tsx's canvas
  // listeners). Toggleable per-shape in ShapePropsPanel; lattice-pattern insertion defaults
  // new shapes to this via CreatePatternPanel's "Insert as Background" toggle.
  isBackground?: boolean;
  /** ROADMAP: "each shape shall keep track of its creation date and last modified date." Both
   *  ISO 8601. `createdAt` is set once, at creation (`useCreateShapes.ts`'s single choke point),
   *  and carried forward whenever a shape is replaced-in-place under a new id (e.g. smart-shape
   *  edits, `useSmartShapeInsertion.ts`'s `updateSmartShape` -- see its own comment). `updatedAt`
   *  is currently only touched at that same smart-shape-edit commit point -- NOT a complete
   *  "every edit" tracker yet: many mutations (line/style/transform commits, drag handles) still
   *  mutate `shapeInstance`/geometry in place via refs rather than through one common React-state
   *  commit function, so covering every one of those is its own dedicated follow-up pass, not
   *  something this single pass could safely claim to have finished. */
  createdAt?: string;
  updatedAt?: string;
  /** World-space translation applied on top of a smart shape's raw backend-generated geometry
   *  (which always sits at its own anchor-relative coordinates, roughly centered on world
   *  origin) -- set once at insert time (centering the shape at the current viewport, ROADMAP:
   *  "the smart shape anchor shall be the middle of current view... only for newly created
   *  shapes"), then carried forward and REAPPLIED (not recomputed) on every later regenerate
   *  (`updateSmartShape`, re-roll) so the shape's on-canvas position survives editing instead of
   *  snapping back to world origin. Absent for shapes that don't need it (dumb shapes' own
   *  drawn coordinates already reflect wherever the user actually drew them; text uses its own
   *  one-time viewBoxCenter placement in `useTextShapeInsertion.ts`, not this field). Only
   *  translation is persisted this way -- NOT a full transform matrix, so rotate/scale/skew
   *  applied via the bbox handles are still discarded on a later regenerate (a separate,
   *  larger gap, not attempted here). */
  positionOffset?: { x: number; y: number };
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
}

// ---------------------------------------------------------------------------
// ShapeModuleData — mirrors Python's ShapeModule class in shape_operations.py
// ---------------------------------------------------------------------------

/**
 * A recursive shape operation node. Maps 1:1 to Python's ShapeModule class.
 *
 * shape    — primary input: another ShapeModuleData (nested) or a shape label string
 * operation — key from SHAPE_OPERATIONS (null means identity / leaf node)
 * args     — positional args; elements may be nested ShapeModuleData for binary ops
 * kwargs   — keyword args passed to the operation function
 * skeleton — optional skeleton input for interpolation operations
 * shapeClass — 'ShapeModule' | 'dumb-shape' | 'smart-shape'
 *
 * shapeInstance is ONLY present at the outermost level after a successful build.
 */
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
  // Root-only: an explicit seed to reseed numpy with before rebuilding this chain (mirrors
  // ShapeModule's own `seed` constructor param on the backend -- see `_chain_node_to_module_data`/
  // `_shape_module_data_to_py` in api.py). Set by `ungroupShape`'s per-cell seed-reuse (ROADMAP
  // 2.46) so an ungrouped module-chain shape reproduces its exact generated geometry when rebuilt
  // via /api/chain/execute, unlike a fresh random seed. Not set/consumed anywhere else today.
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
  // ROADMAP item 5 (text-tool integration), first real slice: when set, text resolves through
  // THIS Font Creator layer's own drawn glyph variants (weighted-pick + pair-rule dx/dy between
  // consecutive glyphs) instead of the opentype.js `fontUrl` path above. Single-line only for now
  // (no per-line-break layout yet), and doesn't compose the glyph's own rotation/metric-stretch/
  // stroke transforms (those are live SVG attributes on the ORIGINAL shape nodes, not baked into
  // stored rings) -- known simplification, not yet per-run bold/italic/underline/strikethrough/
  // superscript/subscript/forced-variant/re-roll (those need a real rich-text selection model,
  // a separate, larger piece of this same item).
  fontLayerId?: string;
  /** Per-CHARACTER style overrides (ROADMAP: "styles should be applied by letter, not the full
   *  text"), index-aligned with `text` (one entry per character, including newlines -- a newline
   *  index is simply never rendered, so any style set on it is inert). `bold` is a geometric
   *  approximation (stamping a single glyph's outline a few times at a small offset, since there's
   *  no bold font variant loaded and no outline-buffer/offset op wired in here) rather than a true
   *  bold weight; `italic` is a real geometric shear on that glyph's own baked outline points.
   *  `underline`/`strikethrough` bars are computed per contiguous RUN of same-styled characters
   *  within one line (one shape per run, not per glyph, per FONT_CREATOR.md's "single shape"
   *  convention) rather than per individual character.
   *  Index-tracking simplification (flagged, not a full rich-text position model): kept in sync
   *  with `text` edits only for the common append/trim-at-the-end cases (`TextToolPanel.tsx`'s
   *  `resyncCharStyles`) -- an edit in the middle of already-styled text resets styling for the
   *  whole (new-length) array rather than attempting to preserve/shift indices around the edit. */
  charStyles?: Array<{ bold?: boolean; italic?: boolean; underline?: boolean; strikethrough?: boolean; fontSize?: number }>;
  /** Line-height multiplier of fontSize between wrapped/newline rows. Default 1.2 (was hardcoded). */
  lineHeightMult?: number;
  /** Paragraph alignment (ROADMAP: "linksbündig/centered/rechtsbündig/Blocksatz" -- left/center/
   *  right/justify). Relative to the WIDEST line's own natural width, since there's no fixed text-
   *  box width in this tool (lines only break on an explicit typed newline, never auto-wrap) --
   *  the same reference every option (including 'justify', which stretches inter-word gaps to
   *  reach that width) measures against. Default 'left' (today's only, unstyled behavior).
   *  'justify' deliberately leaves the LAST line of the text un-stretched (standard typographic
   *  convention -- a single short trailing line stretched to full width reads as a mistake, not a
   *  paragraph), and a line with no space to stretch (a single "word") falls back to left-aligned
   *  since there's nothing to distribute extra width into. */
  textAlign?: 'left' | 'center' | 'right' | 'justify';
  /** Non-text geometry operations (Buffer/Rotate/Scale/Skew from the Transform panel) applied to
   *  this shape AFTER it was inserted, replayed in order (`useTextShapeInsertion.ts`) against
   *  freshly-regenerated glyph geometry whenever the text is edited again -- otherwise the
   *  Update path (which fully rebuilds rings from `text`/`fontUrl`/`charStyles`/etc., knowing
   *  nothing about anything applied afterward) would silently discard them the moment a typo got
   *  fixed. Only ANCHOR-FREE or OWN-CENTER-relative variants are recorded: buffer has no anchor at
   *  all, and rotate/scale/skew are only pushed here when applied around the shape's own center
   *  (`useShapeOperationHandlers.ts`'s default rotate mode / scale-skew's default 'center' origin)
   *  -- each op recomputes its own anchor fresh against whatever geometry precedes it at replay
   *  time, so the chain composes correctly regardless of the shape's position/size at replay.
   *  A transform anchored to something else (a custom pivot, the canvas origin, a multi-shape
   *  group center) can't be replayed meaningfully once the base geometry regenerates at a new
   *  position, so those are deliberately NOT recorded -- a known, documented gap rather than a
   *  silently-wrong replay. */
  postOps?: Array<
    | { op: 'buffer'; kwargs: { distance: number } }
    | { op: 'rotate'; kwargs: { angleDeg: number } }
    | { op: 'scale'; kwargs: { xfact: number; yfact: number } }
    | { op: 'skew'; kwargs: { xs: number; ys: number } }
  >;
};

// Origin recipe for smart/chain shapes — lets them be re-edited later
export type ShapeOriginData =
  | { type: 'smart'; shapeName: string; args: Record<string, unknown> }
  | { type: 'module'; module: ShapeModuleData; chainNode: ChainNodeData }
  | { type: 'text'; textParams: TextShapeParams }
  // lineParams is really LinePenOptions (components/P_Shapes/utils/line-polygon.ts) — kept as
  // Record<string, unknown> here to avoid a circular import (that module imports Point/ShapeRings
  // from this file); cast at the point of use instead.
  | { type: 'line'; lineParams: Record<string, unknown> }
  // A Lattice-tab insertion (LatticeElementForm.tsx / useLatticeInsertion.ts) — distinct from
  // 'smart' even though some lattice generators are ALSO directly selectable as a smart shape
  // (e.g. "Cairo-Pentagon Lattice" appears in both panels): the smart-shape path produces a
  // single shape instance, this one produces the tiled background-reference grid the Lattice tab
  // is for, a different display mode that needs to be told apart on reload (ROADMAP_DATABASE.md
  // "a layer should know whether a lattice was inserted via Lattice or via Smart Shapes"). Which
  // ShapeOriginData variant a shape has already draws exactly that line, no extra flag needed.
  // latticeElementType is the display name (e.g. "Hexagon Lattice") -- registered in the
  // backend's get_lattice_function_map() by both that name and its Python function name, so it
  // doubles as the lookup key, same convention 'smart'.shapeName already uses.
  | { type: 'lattice'; latticeElementType: string; args: Record<string, unknown>; centerOnly?: boolean }
  // Phase 4 (per-polygon color/optimization architecture) — an "Explode" leaf: one structural
  // group-key selection out of a parent smart shape's `grouping` (see ShapeGrouping above). A new
  // variant rather than folding into 'module' because there's no ShapeModuleData/ChainNodeData
  // chain to speak of here on the frontend side (the selection is resolved backend-side, inside
  // `_shape_module_data_to_py`'s `select_group`/`groupSelection` handling in api.py) -- this just
  // needs enough to (a) re-run the parent generator with `parentArgs`/`parentScale` and
  // `return_groups: true`, and (b) re-resolve `selection` against the fresh `grouping` response to
  // find this leaf's flat position(s) again. `parentId` is a live reference to the parent
  // ShapeRecord (when it still exists in the same layer) purely so an edit-triggered recompute
  // (see useGroupExplode.ts) knows which shape to watch/re-pull current args from; the parent's
  // generator/args are ALSO denormalized onto this leaf (`parentShapeName`/`parentArgs`/
  // `parentScale`) so the leaf still knows how to regenerate itself even if the parent shape is
  // later deleted (undo is the recovery path if that turns out to be unwanted, matching this
  // codebase's existing "if the ring is gone, delete it" convention for exploded leaves whose
  // selection no longer matches anything after a parent regenerate).
  | {
      type: 'group-member';
      parentId: ShapeId;
      parentShapeName: string;
      parentArgs: Record<string, unknown>;
      parentScale?: [number, number];
      selection: GroupSemanticSelection;
    };

// Wire format shared with the backend's `resolve_group_selection` (api/py_patterns/models/
// shape_operations.py) — see that function's docstring for the full semantics. `groupBy` is a
// (possibly partial, order-matters) subset of the parent shape's `grouping.groupBy` axis names;
// `keys` is a list of tuples (partial-length matching `groupBy`) to match against each group_keys
// entry's corresponding axis values, OR'd together.
export type GroupSemanticSelection = { groupBy: string[]; keys: number[][] };

export type DumbShapeKind = 'rectangle' | 'circle' | 'ellipse' | 'square' | 'triangle-eq' | 'triangle-right' | 'lozenge';
export type SelectionMode = 'touched' | 'contained' | 'majority';

// ---------------------------------------------------------------------------
// Font Creator data model — FONT_CREATOR.md. A font layer's glyphs are NOT plain shapes; each
// glyph holds one or more *variants*, each variant a `ChainNodeData` composition (dumb/smart
// shapes, other modules, and cross-glyph "component" references for shared accents/dashes — see
// FONT_CREATOR.md §32c). Persisted in the font layer's own metadata (FontLayerMeta in
// useUnifiedLayers.ts), riding on the existing layers.props_json JSON-bag convention — no
// dedicated DB tables for this.
// ---------------------------------------------------------------------------

export type RandomDistribution = 'uniform';

export type ParamRandomization = {
  enabled: boolean;
  min: number;
  max: number;
  distribution: RandomDistribution;
};

// Font- or glyph-level transform defaults (FONT_CREATOR.md §9-15). A glyph's `overrides` and a
// variant's own `overrides` are Partial<GlyphTransformParams> layered on top of the font's
// `globalParameters` — undefined fields inherit from the level above (§20: "do not duplicate
// every global parameter into every glyph if it has not been overridden").
export type GlyphTransformParams = {
  rotation: number;
  rotationRandomization?: ParamRandomization;
  // italic/bold are NOT flat numbers here -- real fonts draw them as separate masters, not a
  // mechanical transform of the regular glyph (see conversation), so they're a per-glyph
  // dedicated-variant lookup + a font-wide fallback config instead (GlyphVariant.style,
  // GlyphData.activeStyleToggle, FontLayerMeta.styleFallback below), not a scalar here.
  positionX: number;
  positionY: number;
  positionXRandomization?: ParamRandomization;
  positionYRandomization?: ParamRandomization;
  stroke: { width: number; wiggle: number };
  underline: {
    enabled: boolean; offsetY: number; startX: number; endX: number; thickness: number;
    wiggle: number; startShape: string; endShape: string;
  };
  // Not in the original spec's list, added per this app's own text-tool integration (run-level
  // formatting toggle, §"text-tool integration") — modeled as a second line primitive alongside
  // `underline`, same shape, offsetY on the opposite side of the baseline.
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

// A leaf reference used by a composite glyph's variant chain to point at another glyph variant's
// geometry (base letter, shared accent mark, shared dash, ...) instead of an ordinary shape id.
// `detached` freezes it to `bakedGeom` at the moment of disconnect (FONT_CREATOR.md §32c) so the
// composite glyph stops tracking further edits to the referenced component; reconnecting is not
// required to be symmetric in this version.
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
  // A glyph's shape geometry is stored at its drawn (absolute canvas) position, but is meant to be
  // INTERPRETED relative to the glyph's own cell bbox -- `originOffset` is that cell's world-space
  // origin at the moment this variant was created (glyphGridLayout.ts's `getCellOrigin`).
  // `worldPos - originOffset` gives the bbox-relative position; this is what makes a component
  // (e.g. a shared accent mark) portable to a DIFFERENT glyph's bbox later (composite-glyph
  // linking, FONT_CREATOR.md §32c) by re-adding the target glyph's own origin instead. Not yet
  // consumed by any render/reposition logic -- recorded now so the data model doesn't need a
  // later rearchitecture once that logic is built.
  originOffset?: { x: number; y: number };
  // Metric-line anchoring ("does this glyph stretch or just move when a helper line changes, and
  // by how much"): each edge anchors to one of the cell's own guide lines (the glyph's vertical
  // frame, per FontGrid.tsx's guide lines) with 'stretch' (resize to match a moved line) or 'move'
  // (translate only, geometry unchanged -- e.g. the dots of "ö" tracking the ascender without
  // being squashed). `xFollow` (0-100) is the equivalent horizontal-axis blend, independent of the
  // vertical anchors. Defaults (undefined) = 'stretch' both edges to capHeight/baseline (or
  // xHeight/baseline for lowercase), 100% xFollow -- i.e. today's plain behavior. Not yet consumed
  // by any resize logic or exposed in any UI -- recorded now, per-variant, so a later per-shape-
  // component override (mentioned as a possible future refinement, scope intentionally deferred)
  // doesn't require a data-model change, only a more specific place to look one up from first.
  metricAnchors?: {
    top: { line: 'ascender' | 'capHeight' | 'xHeight' | 'baseline'; mode: 'stretch' | 'move' };
    bottom: { line: 'xHeight' | 'baseline' | 'descender'; mode: 'stretch' | 'move' };
    xFollow: number;
  };
  // Simple top-level toggle from the original idea note ("a checkbox default on whether the
  // symbol adjusts to changes in lineheight or spacings") -- default true (on) when undefined.
  // Coarser than `metricAnchors` (which line, stretch vs move, per edge); this is just the
  // overall on/off switch. Now consumed by the default (undefined `metricAnchors`) case: baseline
  // stays the fixed anchor (per the earlier "blue line never moves" decision) and the top edge
  // (capHeight for an uppercase/digit/punctuation glyph, xHeight for lowercase) stretches to track
  // whatever the CURRENT metric value is, relative to `designMetrics` below. Full per-edge
  // `metricAnchors` (custom line/move-vs-stretch per edge, xFollow) is still not consumed --
  // exactly the "later per-shape-component override" scope this field's own comment already
  // flagged as deferred.
  followsMetrics?: boolean;
  // Snapshot of the font's metrics at the moment this variant's geometry was captured/drawn --
  // the reference `designMetrics.capHeight`/`xHeight` is what the shape was actually drawn to
  // match, so a later edit to the LIVE `FontBaseMetrics.capHeight`/`xHeight` (in
  // `FontGlobalParamsPanel.tsx`) can be expressed as `newValue / designValue`, a real per-glyph
  // vertical stretch ratio -- without this, there'd be no "before" value to diff a metric edit
  // against. Absent (older/legacy variants) = treated as equal to the CURRENT metrics the first
  // time the resize effect sees it (so it starts as a no-op stretch, then tracks from there).
  designMetrics?: { capHeight: number; xHeight: number };
  // Which style this variant IS a dedicated drawing for -- 'regular' (default, undefined) unless
  // explicitly tagged otherwise via the on-canvas I/B toggle buttons. Real fonts almost always
  // draw bold/italic as separate hand-drawn masters rather than deriving them mechanically (see
  // conversation) -- this tag is what lets the I/B toggles find "the dedicated bold variant" for
  // a glyph instead of only ever falling back to a synthetic transform.
  style?: 'regular' | 'italic' | 'bold' | 'boldItalic';
};

export type GlyphData = {
  glyphName: string;
  unicode: number;
  variants: GlyphVariant[];
  overrides: Partial<GlyphTransformParams>;
  // Which variant (index into `variants`) is currently being edited/previewed in the canvas --
  // drives which variant's shapes are shown vs. hidden (`shapeInstance.hide()/.show()`, same
  // convention as the existing shape-merge undo/redo) and which one the "assign from selection"
  // action updates. Remembered per-glyph so switching between glyphs doesn't lose your place.
  activeVariantIndex?: number;
  // I/B toggle state (on-canvas buttons, left of the box) -- which STYLE is currently being
  // viewed/edited for this glyph, independent of `activeVariantIndex` (which just tracks position
  // within `variants`). Combined with `variants[].style`, this drives "shift to show italic/
  // bold/both/none variants": toggling looks for a variant tagged with the resulting style
  // (none+none='regular', italic only='italic', bold only='bold', both='boldItalic') and jumps
  // `activeVariantIndex` to it if one exists, else the font's `styleFallback` config decides what
  // to show instead (FontLayerMeta.styleFallback).
  activeStyleToggle?: { italic: boolean; bold: boolean };
};

// What to do for a glyph when italic/bold is toggled on but no dedicated variant is tagged for
// that style: either run one of the same shape-operations shapes elsewhere in this app already
// support (rotate/skew/scale/buffer/etc. -- ChainModulesPanel.tsx's own `OPERATIONS`, reused
// verbatim here rather than a second invented list) against a base variant, or just keep showing
// the plain default/regular rendering unchanged.
export type StyleFallbackConfig = {
  mode: 'transform' | 'defaultFont';
  operation?: string;    // one of ChainModulesPanel.OPERATIONS' `value`s, only meaningful when mode==='transform'
  params?: Record<string, unknown>;
};

export type FontStyleFallback = {
  italic: StyleFallbackConfig;
  bold: StyleFallbackConfig;
  // For the bold+italic combination specifically: which variant to use as the starting point
  // before applying the (possibly still-missing) second style's transform on top -- "for bold
  // italic you can choose the start type (normal, bold or italic to use as transform basis)".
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
  // Randomization range around dx/dy (min/max, not enabled/uniform-config like
  // GlyphTransformParams' bags -- the radial min/max widget always shows a range; "off" is
  // simply min === max === 0).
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
// Channels — ROADMAP.md item 41. Mirrors api/py_patterns/models/channels.py; see that file's
// module docstring and ROADMAP.md's item #41 entry for the full design rationale (why a Channel
// is a separate, shareable value SOURCE from a ChannelBinding's per-param consumption, the
// Bool/Choice numeric encode-decode, the identity-reproducing default binding, etc).
// ---------------------------------------------------------------------------

export type ChannelId = string;
export type ChannelKind = 'random' | 'reactive' | 'optimizing' | 'manual' | 'calc';

export interface ChannelBase {
  id: ChannelId;
  name: string;
  kind: ChannelKind;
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
  /** Explicit reference shapes the objective expression can measure against (ROADMAP #41:
   *  "you should be able to define the shapes you want to compare against"). Whether a given
   *  reference resolves as fixed-exact or same-cell-realization is implied by ITS OWN shape kind
   *  (dumb shape -> fixed, smart shape/face element -> same-cell realization) -- no separate
   *  toggle needed/stored here. */
  referenceShapeIds: string[];
}

export interface ManualChannel extends ChannelBase {
  kind: 'manual';
  value: number;
  min: number;
  max: number;
  /** Tracked separately from `value` (live slider position) as a future reset baseline -- not
   *  wired to any reset action yet, just kept in sync with `value` at creation time for now. */
  default: number;
}

export interface CalcChannel extends ChannelBase {
  kind: 'calc';
  /** CalcPicker.tsx's CalculationValue ({__calculation__:true, tokens, expr?}) -- matches
   *  api.py's apply_classes' existing __calculation__ recognition, so a CalcChannel's tokens
   *  deserialize exactly like a standalone Calc value's always have. */
  calculation: { __calculation__: true; tokens: unknown[]; expr?: string };
}

export type AnyChannel = RandomChannel | ReactiveChannel | OptimizingChannel | ManualChannel | CalcChannel;

/** What a single param actually stores -- a reference to a shared channel plus this param's OWN
 *  per-consumption transform. Not every field applies to every channel kind (`default` is
 *  Reactive-only; `res_order` applies to Random/Reactive/Optimizing but not Manual) -- see
 *  ROADMAP #41 for the reasoning per field. */
export interface ChannelBinding {
  channelId: ChannelId;
  start_val: number;
  factor: number;
  /** 'none' is a real first-class option, not a fallback -- skips only the bounds/remap step,
   *  start_val/factor still apply as a plain affine transform. */
  easing_fun: string;
  easing_kwargs: { lowerbound: number; upperbound: number };
  default?: number;
  res_order: number;
  /** Group-color phase only -- see ChannelBoundValue's own doc in parameterHelpers.ts (this
   *  interface's wire-format twin). */
  gradientFrom?: string;
  gradientTo?: string;
}

export type OriginType = 'action' | 'undo' | 'redo';

/**
 * A single undo-stack entry: a self-contained pair of closures built at the point the action
 * happened, instead of a `{type, data}` record replayed later by a central dispatcher. This
 * makes "every action has both directions" true by construction — there's no separate
 * undoLast/redoLast switch statement that can drift out of sync with what gets pushed (that
 * drift is exactly how ERASE_HOLES/ERASE_SHAPES/ERASE_VERTICES silently no-op'd on undo before
 * this refactor).
 */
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
