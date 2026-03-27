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
  origin?: ShapeOriginData;  // generation recipe for smart/chain shapes
}

export type ShapesDict = Record<ShapeId, ShapeRecord>;

export interface ShapeObjItem {
  shapeInstance: SvgPolygon | SvgShape;  // SvgPolygon during drawing; SvgShape after createShapes()
  shapeClass: string;
  id: ShapeId;
  label?: string;      // exact final label (used as-is)
  labelBase?: string;  // base for auto-numbering: createShapes appends " N"
  origin?: ShapeOriginData;
}

// JSON-serializable chain module configuration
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

// Origin recipe for smart/chain shapes — lets them be re-edited later
export type ShapeOriginData =
  | { type: 'smart'; shapeName: string; args: Record<string, unknown> }
  | { type: 'chain'; chain: ChainNodeData };

export type DumbShapeKind = 'rectangle' | 'circle' | 'ellipse' | 'square';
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
  | { type: 'BBOX_DRAG_SHAPES'; data: { bboxDragData: Array<{ id: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }>; shapeUpdateArr: ShapeObjItem[] } };
