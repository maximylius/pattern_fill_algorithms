import { useEditorStore } from '../stores/editorStore';
import { extractApiErrorMessage } from '../utils/apiError';
import type { ShapeId, ShapeObjItem, SvgShape } from '../types';

/** Three small backend-sync functions, extracted verbatim out of `P_Shapes.tsx` -- already
 *  treated as injectable dependencies by every consumer (`useTransformHandles`, `useCreateShapes`,
 *  the copy/paste and undo/redo closures, ...), so this is a pure relocation, no behavior change.
 *  `setApiError` is read directly off the store (non-reactive call-time read, same convention as
 *  `useEditorStore.getState()` elsewhere) rather than threaded in as an arg, since every caller
 *  already gets it from the same store. */
export function useShapeBackendSync() {
    const sendSvgToBackend = async (shapeObjArr: ShapeObjItem[]) => {
        const shapesToSend = shapeObjArr.map(({ shapeInstance, shapeClass, id }) => ({
            type: shapeClass,
            id,
            rings: (shapeInstance as SvgShape).rings
                ? (shapeInstance as SvgShape).rings.map(({ exterior, holes }) => [exterior, ...holes])
                : [],
        }));
        try {
            const response = await fetch('/api/process-shapes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'CREATE_SHAPES', shapes: shapesToSend }),
            });
            if (!response.ok) {
                useEditorStore.getState().setApiError(`Shape sync failed: ${await extractApiErrorMessage(response)}`);
            }
        } catch (error) {
            console.error('Fehler beim Senden:', error);
            useEditorStore.getState().setApiError(`Shape sync failed: ${error}`);
        }
    };

    const deleteSvgsFromBackend = async (shapeIds: ShapeId[]) => {
        try {
            const response = await fetch('/api/delete-shapes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ids: shapeIds,
                    operation: 'DELETE_SHAPES',
                }),
            });
            if (!response.ok) {
                useEditorStore.getState().setApiError(`Shape delete sync failed: ${await extractApiErrorMessage(response)}`);
                return;
            }
            const data = await response.json();
            console.log('Del response:', data);
        } catch (error) {
            console.error('Fehler beim Senden:', error);
            useEditorStore.getState().setApiError(`Shape delete sync failed: ${error}`);
        }
    };

    /** Discard-cleanup shared by every CREATE_SHAPES-style closure (createShapes itself, and the
     *  one-off copyAsDumb push): removes the just-created (but since-undone) SVG instances from
     *  the DOM/backend so they don't leak once the redo stack that was holding onto them is wiped. */
    const discardCreatedShapes = (createdShapeObjArr: Array<{ shapeInstance: { remove(): void }; id: ShapeId }>) => {
        const idsToDelete: ShapeId[] = [];
        for (const { shapeInstance, id } of createdShapeObjArr) {
            shapeInstance.remove();
            idsToDelete.push(id);
        }
        deleteSvgsFromBackend(idsToDelete);
    };

    return { sendSvgToBackend, deleteSvgsFromBackend, discardCreatedShapes };
}
