import type { ShapeId, ShapesDict, SelectedShapeEntry, SvgPolygon, Point, ShapeRings, UndoRedoAction } from '../../../types';
import { cloneRings } from '../../../svg_shape';

export interface ClipboardShape {
    rings: ShapeRings;
    shapeClass: string;
    label?: string;
}

/**
 * Service for clipboard operations (copy, paste, cut)
 */
export class ClipboardService {
    /**
     * Copy selected shapes to clipboard
     */
    static copyShapes(
        selectedShapeIds: SelectedShapeEntry[],
        shapes: ShapesDict
    ): ClipboardShape[] {
        return selectedShapeIds
            .filter(([id]) => id in shapes)
            .map(([id]) => ({
                rings: cloneRings(shapes[id].shapeInstance.rings),
                shapeClass: shapes[id].shapeClass,
                label: shapes[id].label,
            }));
    }

    /**
     * Cut selected shapes to clipboard (copy + delete)
     */
    static cutShapes(
        selectedShapeIds: SelectedShapeEntry[],
        shapes: ShapesDict,
        onDelete: (ids: ShapeId[]) => void
    ): ClipboardShape[] {
        const clipboard = this.copyShapes(selectedShapeIds, shapes);
        const idsToDelete = selectedShapeIds.map(([id]) => id);
        if (idsToDelete.length > 0) {
            onDelete(idsToDelete);
        }
        return clipboard;
    }

    /**
     * Paste shapes from clipboard
     */
    static pasteShapes(
        clipboard: ClipboardShape[] | null,
        drawInstance: any,
        viewBoxCenter: { x: number; y: number },
        onCreate: (shapes: Array<{ shapeInstance: SvgPolygon; shapeClass: string; id: string; labelBase: string }>) => void
    ): void {
        if (!clipboard?.length || !drawInstance) return;

        // Calculate centroid of clipboard shapes
        const allPts = clipboard.flatMap(c => c.rings.flatMap(r => r.exterior));
        const cx = allPts.reduce((s, [x]) => s + x, 0) / allPts.length;
        const cy = allPts.reduce((s, [, y]) => s + y, 0) / allPts.length;

        // Calculate offset to center of viewport
        const offsetX = viewBoxCenter.x - cx;
        const offsetY = viewBoxCenter.y - cy;

        // Create new shapes with offset
        const newShapes = clipboard.map(item => {
            const offsetRings: ShapeRings = item.rings.map(ring => ({
                exterior: ring.exterior.map(([x, y]) => [x + offsetX, y + offsetY] as Point),
                holes: ring.holes.map(h => h.map(([x, y]) => [x + offsetX, y + offsetY] as Point)),
            }));

            const poly = drawInstance.polygon(offsetRings[0].exterior) as unknown as SvgPolygon;
            poly.node.classList.add(item.shapeClass);
            for (const hole of offsetRings[0].holes) {
                poly.plot([...offsetRings[0].exterior, ...hole]);
            }

            return {
                shapeInstance: poly,
                shapeClass: item.shapeClass,
                id: '',
                labelBase: item.label || item.shapeClass,
            };
        });

        onCreate(newShapes);
    }
}
