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

export interface ShapeRecord {
  id: ShapeId;
  shapeClass: string;
  shapeInstance: SvgShape;   // always an SvgPathShape; rings holds all polygon parts + holes
  label?: string;
  layerId?: string;          // which shapes layer this shape belongs to
  origin?: ShapeOriginData;  // generation recipe for smart/chain shapes
  skeleton?: { path: Point[]; timestamps: number[] };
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
  | { type: 'text'; textParams: TextShapeParams };

export type DumbShapeKind = 'rectangle' | 'circle' | 'ellipse' | 'square' | 'triangle-eq' | 'triangle-right';
export type SelectionMode = 'touched' | 'contained' | 'majority';

export type OriginType = 'action' | 'undo' | 'redo';

export type UndoRedoAction =
  | { type: 'CREATE_SHAPES'; data: { shapeObjArr: ShapeObjItem[] } }
  | { type: 'DELETE_SHAPES'; data: { shapeRecords: ShapeRecord[] } }
  | { type: 'UPDATE_SHAPES'; data: { shapeUpdateArr: ShapeObjItem[]; oldShapeArr: ShapeRecord[] } }
  | { type: 'ROTATE_ALL'; data: { angle: number } }
  | { type: 'CLEAR_ALL'; data: { shapes: ShapesDict } }
  | { type: 'MERGE_SHAPES'; data: { merged: ShapeRecord; sources: ShapeRecord[] } }
  | { type: 'UNGROUP_SHAPE'; data: { source: ShapeRecord; created: ShapeRecord[]; originalRings: ShapeRings } }
  | { type: 'UNION_SHAPES'; data: { result: ShapeRecord; sources: ShapeRecord[] } }
  | { type: 'MOVE_VERTICES'; data: { moves: Array<{ shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }> } }
  | { type: 'MOVE_SHAPES'; data: { moves: Array<{ shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }> } }
  | { type: 'BBOX_DRAG_SHAPES'; data: { bboxDragData: Array<{ id: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }>; shapeUpdateArr: ShapeObjItem[] } }
  | { type: 'SPLIT_SHAPES'; data: { splitResults: Array<{ original: ShapeRecord; created: [ShapeRecord, ShapeRecord] }> } }
  | { type: 'CONVERT_TO_DUMB'; data: { conversions: Array<{ oldRecord: ShapeRecord; newRecord: ShapeRecord }> } }
  | { type: 'ERASE_HOLES'; data: { modifications: Array<{ shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }>; deletedRecords: ShapeRecord[] } }
  | { type: 'ERASE_SHAPES'; data: { shapeRecords: ShapeRecord[] } }
  | { type: 'ERASE_VERTICES'; data: { modifications: Array<{ shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }>; deletedRecords: ShapeRecord[] } };
