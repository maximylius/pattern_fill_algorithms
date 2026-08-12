/**
 * Create keyboard event handler for shape navigation and manipulation
 */
export function createKeyboardHandler(
    mouseOverDrawingArea: any,
    selectVertices: boolean,
    setSelectVertices: (v: boolean) => void,
    undoStack: any[],
    redoStack: any[],
    performUndo: () => void,
    performRedo: () => void,
    deleteSelectedShapes: () => void,
    selectedShapeIds: any[],
    setSelectedShapeIds: (ids: any[]) => void,
    shapeIds: string[],
    setHoveredShapeId: (id: any) => void,
    shapesRef: any
) {
    return (e: KeyboardEvent) => {
        // Arrow key navigation only when mouse is over drawing area
        if (mouseOverDrawingArea.current) {
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                e.preventDefault();
                const currentIndex = selectedShapeIds.length > 0 ? shapeIds.indexOf(selectedShapeIds[0][0]) : -1;
                const step = e.key === 'ArrowRight' ? 1 : -1;
                const nextIndex = (currentIndex + step + shapeIds.length) % shapeIds.length;
                if (shapeIds.length > 0) {
                    const nextId = shapeIds[nextIndex];
                    setSelectedShapeIds([[nextId, [], []]]);
                    setHoveredShapeId(nextId);
                }
            }
        }

        // Global shortcuts
        if (e.ctrlKey || e.metaKey) {
            if (e.key === 'z') {
                e.preventDefault();
                if (e.shiftKey) {
                    performRedo();
                } else {
                    performUndo();
                }
            } else if (e.key === 'y') {
                e.preventDefault();
                performRedo();
            }
        }

        if (e.key === 'Delete' || e.key === 'Backspace') {
            if (selectedShapeIds.length > 0) {
                deleteSelectedShapes();
            }
        }

        if (e.key === 'v') {
            setSelectVertices(!selectVertices);
        }
    };
}
