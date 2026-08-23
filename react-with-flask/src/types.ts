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

export interface ShapeRecord {
  id: ShapeId;
  shapeClass: string;
  shapeInstance: SvgShape;   // always an SvgPathShape; rings holds all polygon parts + holes
  label?: string;
  layerId?: string;          // which shapes layer this shape belongs to
  origin?: ShapeOriginData;  // generation recipe for smart/chain shapes
  skeleton?: { path: Point[]; timestamps: number[] };
  styleOverride?: ShapeStyleOverride;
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
  | { type: 'lattice'; latticeElementType: string; args: Record<string, unknown>; centerOnly?: boolean };

export type DumbShapeKind = 'rectangle' | 'circle' | 'ellipse' | 'square' | 'triangle-eq' | 'triangle-right' | 'lozenge';
export type SelectionMode = 'touched' | 'contained' | 'majority';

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
