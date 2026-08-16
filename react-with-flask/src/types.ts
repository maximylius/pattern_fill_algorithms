import type { Polygon } from '@svgdotjs/svg.js';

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
 * `cmap` is captured for forward-compatibility (matching the smart-shape/image-filter "cmap"
 * vocabulary) but is NOT currently applied to rendering -- shapes are flat-fill SVG paths with a
 * single solid fill, so there is no gradient/colormap rendering path for a single shape yet. Only
 * UI storage today; wiring an actual visual effect is a followup.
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
  | { type: 'line'; lineParams: Record<string, unknown> };

export type DumbShapeKind = 'rectangle' | 'circle' | 'ellipse' | 'square' | 'triangle-eq' | 'triangle-right';
export type SelectionMode = 'touched' | 'contained' | 'majority';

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
