import { useState, useRef } from 'react';
import type { ShapeId, SelectedShapeEntry, SvgPolygon, ShapesDict, ShapeRings, ClipboardShape } from '../../../types';

export function useShapeState() {
    const [selectedShapeIds, setSelectedShapeIds] = useState<SelectedShapeEntry[]>([]);
    const [hoveredShapeId, setHoveredShapeId] = useState<ShapeId | number>(-1);
    const [shapes, setShapes] = useState<ShapesDict>({});
    const [currentShape, setCurrentShape] = useState<SvgPolygon | null>(null);
    const [clipboard, setClipboard] = useState<ClipboardShape[] | null>(null);
    const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
    const [editingLabelVal, setEditingLabelVal] = useState('');
    const [hiddenShapeIds, setHiddenShapeIds] = useState<Set<ShapeId>>(new Set());
    const [unlockedGroupIds, setUnlockedGroupIds] = useState<Set<ShapeId>>(new Set());
    const [bboxDragPreview, setBboxDragPreview] = useState<{ minX: number; maxX: number; minY: number; maxY: number } | null>(null);

    // Refs
    const selectedVerticesRef = useRef<SVGGElement | null>(null);
    const elementToShapeIdRef = useRef<WeakMap<object, ShapeId>>(new WeakMap());
    const shapesRef = useRef<ShapesDict>({});
    const selectedShapeIdsRef = useRef<SelectedShapeEntry[]>([]);
    const unlockedGroupIdsRef = useRef<Set<ShapeId>>(new Set());
    const clipboardRef = useRef<ClipboardShape[] | null>(null);
    const shapeInstanceRef = useRef<SvgPolygon | null>(null);
    const draggingBodyRef = useRef(false);
    const lastBodyCoordsRef = useRef<[number, number] | null>(null);
    const preVertexDragSnapshotRef = useRef<Record<ShapeId, ShapeRings>>({});
    const bboxDragRef = useRef<{
        corner: 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';
        startX: number;
        startY: number;
        startBbox: { minX: number; maxX: number; minY: number; maxY: number };
    } | null>(null);
    const bboxOriginalRingsRef = useRef<Record<ShapeId, ShapeRings>>({});

    return {
        selectedShapeIds,
        setSelectedShapeIds,
        hoveredShapeId,
        setHoveredShapeId,
        shapes,
        setShapes,
        currentShape,
        setCurrentShape,
        clipboard,
        setClipboard,
        editingLabelId,
        setEditingLabelId,
        editingLabelVal,
        setEditingLabelVal,
        hiddenShapeIds,
        setHiddenShapeIds,
        unlockedGroupIds,
        setUnlockedGroupIds,
        bboxDragPreview,
        setBboxDragPreview,
        selectedVerticesRef,
        elementToShapeIdRef,
        shapesRef,
        selectedShapeIdsRef,
        unlockedGroupIdsRef,
        clipboardRef,
        shapeInstanceRef,
        draggingBodyRef,
        lastBodyCoordsRef,
        preVertexDragSnapshotRef,
        bboxDragRef,
        bboxOriginalRingsRef,
    };
}
