import { imagePasteJustHandled } from '../components/P_Shapes/PixelImage/imagePasteGuard';
import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import { useEditorStore } from '../stores/editorStore';
import type { SelectedShapeEntry, ShapesDict, SvgPolygon, ShapeId, OriginType } from '../types';

export interface UseCanvasKeyboardShortcutsArgs {
    isPageActiveRef: MutableRefObject<boolean>;
    mouseOverDrawingArea: MutableRefObject<boolean>;
    currentShape: SvgPolygon | null;
    setCurrentShape: (s: SvgPolygon | null) => void;
    drawInstance: MutableRefObject<{ polygon: () => unknown } | null>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    createShapes: (...args: any[]) => any;
    stopDrawing: (s: SvgPolygon | null) => void;
    selectVertices: boolean;
    selectedShapeIds: SelectedShapeEntry[];
    setSelectedShapeIds: (ids: SelectedShapeEntry[]) => void;
    shapes: ShapesDict;
    deleteVertices: (ids: SelectedShapeEntry[], originType?: OriginType) => void;
    deleteShapes: (ids: ShapeId[], originType?: OriginType) => void;
    isImageMode: boolean;
    activeImageLayer: { id: string } | null | undefined;
    uniRemoveLayer: (id: string) => void;
    setShapesPerLayer: (fn: (prev: Record<string, ShapesDict>) => Record<string, ShapesDict>) => void;
    undoLast: (e: KeyboardEvent) => void;
    redoLast: (e: KeyboardEvent) => void;
    copySelectedShapes: () => void;
    cutSelectedShapes: () => void;
    pasteClipboardShapes: () => void;
    /** Ctrl+Shift+V: paste as plain polygons (no link to the parameters). */
    pasteClipboardShapesPlain: () => void;
    applyTransformToSelected: (fn: (pts: [number, number][]) => [number, number][]) => void;
    setViewBoxCenter: (c: { x: number; y: number }) => void;
}

const TEXT_ENTRY_INPUT_TYPES = new Set(['', 'text', 'number', 'search', 'email', 'url', 'tel', 'password']);

/** True while the keys go into something the user is typing in. A slider, checkbox, colour picker or button that merely keeps focus after a click is not: with
 *  the old "any <input>" rule Delete (and the arrows) did nothing until the focus was moved away by hand. */
function isTextEntry(target: EventTarget | null): boolean {
    if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
    if (target instanceof HTMLInputElement) return TEXT_ENTRY_INPUT_TYPES.has(target.type);
    return target instanceof HTMLElement && target.isContentEditable;
}

/** Delete, and Backspace (the Delete key of most laptops and of Mac keyboards). */
function isDeleteKey(e: KeyboardEvent): boolean {
    return e.key === 'Delete' || e.key === 'Backspace';
}

/** Canvas keyboard shortcuts (Enter/Delete/Escape/Ctrl+A,Z,Y,C,X,V/arrows). */
export function useCanvasKeyboardShortcuts({
    isPageActiveRef, mouseOverDrawingArea, currentShape, setCurrentShape, drawInstance, createShapes,
    stopDrawing, selectVertices, selectedShapeIds, setSelectedShapeIds, shapes, deleteVertices,
    deleteShapes, isImageMode, activeImageLayer, uniRemoveLayer, setShapesPerLayer, undoLast,
    redoLast, copySelectedShapes, cutSelectedShapes, pasteClipboardShapes, pasteClipboardShapesPlain,
    applyTransformToSelected, setViewBoxCenter,
}: UseCanvasKeyboardShortcutsArgs) {
    const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});

    // Register keydown listener ONCE — delegates to ref so handler is never stale
    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            if (!isPageActiveRef.current) return;
            keyHandlerRef.current(e);
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, []);

    // Update key handler ref each render — no stale closures, no dependency issues
    // eslint-disable-next-line react-hooks/refs -- moved verbatim from P_Shapes.tsx
    keyHandlerRef.current = (e: KeyboardEvent) => {
        // Ignore events fired while typing into a text field
        if (isTextEntry(e.target)) return;

        if (e.key === 'Enter' && currentShape) {
            createShapes(e, [{ shapeInstance: currentShape, shapeClass: "dumb-shape", id: '', labelBase: 'Click' }], 'action', undefined, true);
            const nextPoly = drawInstance.current!.polygon() as unknown as SvgPolygon;
            nextPoly.node.classList.add('click-poly');
            setCurrentShape(nextPoly);
        } else if (isDeleteKey(e) && e.shiftKey && selectVertices) {
            const hasSelectedVertices = selectedShapeIds.some(([,, indices]) => indices.length > 0);
            if (hasSelectedVertices) {
                deleteVertices(selectedShapeIds, 'action');
            }
        } else if (isDeleteKey(e)) {
            // Image layers have no shape selection, so Delete removes the whole layer -- but never while shapes are selected: those are what Delete is for then.
            if (isImageMode && activeImageLayer && selectedShapeIds.length === 0) {
                uniRemoveLayer(activeImageLayer.id);
                setShapesPerLayer(prev => { const next = { ...prev }; delete next[activeImageLayer.id]; return next; });
                return;
            }
            const hasSelectedVertices = selectVertices && selectedShapeIds.some(([,, indices]) => indices.length > 0);
            if (hasSelectedVertices) {
                deleteVertices(selectedShapeIds, 'action');
            } else {
                deleteShapes(selectedShapeIds.map(([id]) => id), 'action');
            }
        } else if (e.key === 'Escape') {
            stopDrawing(currentShape);
            setSelectedShapeIds([]);
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') {
            e.preventDefault();
            setSelectedShapeIds(Object.entries(shapes)
                .filter(([, rec]) => !(rec.shapeInstance.node as Element).classList.contains('lattice-shape'))
                .map(([id]) => [id, [], []] as SelectedShapeEntry));
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
            e.preventDefault();
            undoLast(e);
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') {
            e.preventDefault();
            redoLast(e);
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC') {
            copySelectedShapes();
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyX') {
            cutSelectedShapes();
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyV') {
            // Ctrl+V pastes as what was copied (smart stays smart); Ctrl+Shift+V pastes plain polygons, like "paste without formatting".
            // Deferred one tick: an image on the system clipboard fires a `paste` event right after this keydown and is inserted as an image instead.
            const plain = e.shiftKey;
            setTimeout(() => { if (imagePasteJustHandled()) return; if (plain) pasteClipboardShapesPlain(); else pasteClipboardShapes(); }, 0);
        } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
            if (selectedShapeIds.length > 0 && mouseOverDrawingArea.current) {
                e.preventDefault();
                // Step size: 1% of the current visible area, scaled by modifiers
                const vbSize = 10000 / useEditorStore.getState().zoom;
                const baseStep = vbSize / 100;
                const step = (e.metaKey || e.ctrlKey) ? baseStep * 10
                           : e.shiftKey              ? baseStep * 0.1
                           : baseStep;
                const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
                const dy = e.key === 'ArrowUp'   ? -step : e.key === 'ArrowDown'  ? step : 0;
                applyTransformToSelected(pts => pts.map(([x, y]) => [x + dx, y + dy]));
            } else if (mouseOverDrawingArea.current) {
                // Pan only when nothing is selected (arrows nudge the selection otherwise). Panning
                // moves the VIEW, so direction is opposite to a nudge.
                e.preventDefault();
                const vbSize = 10000 / useEditorStore.getState().zoom;
                const baseStep = vbSize / 20;
                const step = (e.metaKey || e.ctrlKey) ? baseStep * 10
                           : e.shiftKey              ? baseStep * 0.1
                           : baseStep;
                const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
                const dy = e.key === 'ArrowUp'   ? -step : e.key === 'ArrowDown'  ? step : 0;
                const current = useEditorStore.getState().viewBoxCenter;
                setViewBoxCenter({ x: current.x + dx, y: current.y + dy });
            }
        }
    };
}
