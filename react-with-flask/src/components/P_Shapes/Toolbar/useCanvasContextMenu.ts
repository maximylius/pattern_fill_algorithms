import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import type { OriginType, Point, ShapeId, ShapeObjItem, ShapeRings, ShapesDict, SelectedShapeEntry } from '../../../types';
import { useEditorStore } from '../../../stores/editorStore';
import { createSvgShape } from '../VectorShape/svg_shape';
import { clipboardItemFor } from '../VectorShape/clipboardShape';
import { toDefaultLabel } from '../../../utils/shapeLabels';

export interface UseCanvasContextMenuArgs {
    selectedShapeIds: SelectedShapeEntry[];
    shapes: ShapesDict;
    setSelectedShapeIds: (ids: SelectedShapeEntry[]) => void;
    deleteShapes: (ids: ShapeId[], originType?: OriginType) => void;
    createShapes: (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType?: OriginType, layerId?: string, allowAutoMerge?: boolean) => void;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches svg_shape.ts's own
    // established convention for untyped svg.js instances/containers.
    getActiveContainer: () => any;
    drawInstance: RefObject<Svg | null>;
}

/** Right-click context menu (ROADMAP: "right clicking into the svg should allow options: copy
 *  selected, cut selected, paste") + the Copy/Cut/Paste implementation it shares with the
 *  Ctrl+C/X/V keyboard shortcuts -- both entry points stay behind this one implementation.
 *  Image-layer copy/cut/paste is NOT covered here -- only shape selection has a clipboard concept
 *  today; a real, flagged gap, not silently faked. Extracted verbatim from `P_Shapes.tsx` (ROADMAP's
 *  P_Shapes extraction item -- pick up opportunistically whenever a self-contained cluster is
 *  found). */
export function useCanvasContextMenu(args: UseCanvasContextMenuArgs) {
    const { selectedShapeIds, shapes, setSelectedShapeIds, deleteShapes, createShapes, getActiveContainer, drawInstance } = args;

    // Position in screen px, closed on any outside click.
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
    const contextMenuRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        if (!contextMenu) return;
        const close = (e: Event) => {
            // A blur of some element (focus moving to the menu button on mousedown) must not close the menu before its click lands:
            // only the window itself losing focus counts.
            if (e.type === 'blur' && e.target !== window) return;
            if (contextMenuRef.current && contextMenuRef.current.contains(e.target as Node)) return;
            setContextMenu(null);
        };
        // Capture phase: panels, toolbars and the canvas stop their own mouse events from bubbling, which kept the menu open when you
        // clicked them (or zoomed, or pressed Escape while a field had focus). Anything outside the menu, Escape, scrolling or leaving the
        // window closes it.
        const types = ['mousedown', 'pointerdown', 'keydown', 'wheel', 'blur'] as const;
        types.forEach(t => window.addEventListener(t, close, true));
        return () => types.forEach(t => window.removeEventListener(t, close, true));
    }, [contextMenu]);

    // An image left on the system clipboard would be pasted instead of the shapes: copying shapes overwrites it with a short text.
    const claimSystemClipboard = (count: number) => { try { void navigator.clipboard?.writeText(`${count} shape${count === 1 ? '' : 's'} (Pattern Creator)`).catch(() => undefined); } catch { /* no clipboard access */ } };
    const copySelectedShapes = () => {
        const items = selectedShapeIds.filter(([id]) => id in shapes).map(([id]) => clipboardItemFor(shapes[id]));
        if (items.length > 0) { useEditorStore.getState().setClipboard(items); claimSystemClipboard(items.length); }
    };
    const cutSelectedShapes = () => {
        const items = selectedShapeIds.filter(([id]) => id in shapes).map(([id]) => clipboardItemFor(shapes[id]));
        if (items.length > 0) {
            useEditorStore.getState().setClipboard(items);
            claimSystemClipboard(items.length);
            deleteShapes(selectedShapeIds.map(([id]) => id));
            setSelectedShapeIds([]);
        }
    };
    /** `plain`: paste as plain polygons, without the recipe a copied smart shape carries (no link to its parameters / channels). By default a
     *  copy comes back as what it was: smart stays smart, plain stays plain. */
    const pasteShapes = (plain: boolean) => {
        const cb = useEditorStore.getState().clipboard;
        if (!cb?.length || !drawInstance.current) return;
        // ROADMAP: "when using right-click Paste to insert shape(s): a single shape's anchor
        // should land where the mouse right-clicked; multiple shapes should insert so their JOINT
        // centroid lands there" -- this used to always target `viewBoxCenter` (canvas center),
        // ignoring the right-click position entirely. When invoked from the context menu,
        // `contextMenu` still holds that click's SCREEN coords (the outside-click-close effect
        // above deliberately leaves it set for a click landing inside the menu itself); convert
        // via the SVG root's own `getScreenCTM().inverse()` (same pattern `useCanvasPointPick.ts`
        // already uses) to get the real paste target in world space. Falls back to `viewBoxCenter`
        // for the Ctrl+V keyboard shortcut, which has no click position to anchor to.
        const svgRoot = drawInstance.current.node as unknown as SVGSVGElement;
        let target = useEditorStore.getState().viewBoxCenter;
        if (contextMenu) {
            const pt = svgRoot.createSVGPoint();
            pt.x = contextMenu.x; pt.y = contextMenu.y;
            const ctm = svgRoot.getScreenCTM();
            if (ctm) {
                const svgPt = pt.matrixTransform(ctm.inverse());
                target = { x: svgPt.x, y: svgPt.y };
            }
        }
        // "a single shape's anchor" / "their JOINT centroid" -- both are just the average of every
        // exterior point across the clipboard's shape(s): for one shape that average IS its own
        // (approximate) anchor, and for several it's their combined centroid, preserving each
        // shape's relative layout since every point gets the SAME translation.
        const allPts = cb.flatMap(c => c.rings.flatMap(r => r.exterior));
        const cx = allPts.reduce((s, [x]) => s + x, 0) / allPts.length;
        const cy = allPts.reduce((s, [, y]) => s + y, 0) / allPts.length;
        const [dx, dy] = [target.x - cx, target.y - cy];
        const shapeObjArr = cb.map(c => {
            const movedRings: ShapeRings = c.rings.map(({ exterior, holes }) => ({
                exterior: exterior.map(([x, y]) => [x + dx, y + dy] as Point),
                holes: holes.map(hole => hole.map(([x, y]) => [x + dx, y + dy] as Point)),
            }));
            const inst = createSvgShape(getActiveContainer(), movedRings);
            const linked = !plain && !!c.origin;
            const shapeClass = plain && c.origin ? 'dumb-shape' : c.shapeClass;
            (inst.node as SVGElement).classList.add(shapeClass);
            // The recipe travels with the copy (origin / style / grouping), so a pasted smart shape is still a smart shape.
            return { shapeInstance: inst, shapeClass, id: '', labelBase: (c.label ?? toDefaultLabel(shapeClass)).replace(/ \d+$/, ''), ...(linked ? { origin: c.origin, grouping: c.grouping } : {}), styleOverride: c.styleOverride, isBackground: c.isBackground };
        });
        const idsBefore = new Set(Object.values(useEditorStore.getState().shapesPerLayer).flatMap(d => Object.keys(d)));
        createShapes(new MouseEvent('click'), shapeObjArr);
        // The pasted shapes become the selection (not the ones that were copied): they get their ids inside createShapes, so
        // pick them up as the ids that weren't there before, once the creation has landed in the store.
        setTimeout(() => {
            const fresh = Object.values(useEditorStore.getState().shapesPerLayer).flatMap(d => Object.keys(d)).filter(id => !idsBefore.has(id));
            if (fresh.length > 0) useEditorStore.getState().setSelectedShapeIds(fresh.map(id => [id, [], []] as SelectedShapeEntry));
        }, 0);
    };

    const pasteClipboardShapes = () => pasteShapes(false);
    const pasteClipboardShapesPlain = () => pasteShapes(true);

    return { contextMenu, setContextMenu, contextMenuRef, copySelectedShapes, cutSelectedShapes, pasteClipboardShapes, pasteClipboardShapesPlain };
}
