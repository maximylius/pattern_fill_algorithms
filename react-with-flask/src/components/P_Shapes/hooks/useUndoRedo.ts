import { useState } from 'react';
import type { UndoRedoAction } from '../../../types';

export function useUndoRedo() {
    const [undoStack, setUndoStack] = useState<UndoRedoAction[]>([]);
    const [redoStack, setRedoStack] = useState<UndoRedoAction[]>([]);

    return {
        undoStack,
        setUndoStack,
        redoStack,
        setRedoStack,
    };
}
