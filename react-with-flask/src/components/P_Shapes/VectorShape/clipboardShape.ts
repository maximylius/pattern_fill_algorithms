import { cloneRings } from './svg_shape';
import type { ClipboardShape } from '../../../stores/editorStore';
import type { ShapeRecord } from '../../../types';

/** What copy / cut puts on the clipboard for one shape: its geometry AND its recipe, so a pasted copy of a smart shape stays a smart shape: still
 *  linked to its parameters and to the channels they are bound to (change a channel and the copy follows, like the original). A shape without a
 *  recipe (a plain polygon) pastes as one. */
export function clipboardItemFor(shape: ShapeRecord): ClipboardShape {
    const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T);
    return {
        rings: cloneRings(shape.shapeInstance.rings),
        shapeClass: shape.shapeClass,
        label: shape.label,
        origin: clone(shape.origin),
        styleOverride: clone(shape.styleOverride),
        isBackground: shape.isBackground,
        grouping: clone(shape.grouping),
    };
}
