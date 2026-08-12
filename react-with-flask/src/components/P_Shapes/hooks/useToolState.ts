import { useState, useRef } from 'react';
import type { DumbShapeKind, SelectionMode } from '../../../types';
import type { LinePenOptions } from '../utils/line-polygon';
import { DEFAULT_PEN_OPTIONS } from '../utils/line-polygon';

export function useToolState() {
    const [shapeType, setShapeType] = useState<string>('freehand');
    const [drawingTool, setDrawingTool] = useState<'freehand' | 'click-poly' | 'draw-line' | 'click-line'>('freehand');
    const [drawingMenuOpen, setDrawingMenuOpen] = useState(false);
    const [dumbShapeType, setDumbShapeType] = useState<DumbShapeKind>('circle');
    const [dumbShapeMenuOpen, setDumbShapeMenuOpen] = useState(false);
    const [selectionTool, setSelectionTool] = useState<'freehand-selection' | 'rectangle-selection' | 'click-only-selection'>('rectangle-selection');
    const [selectionMode, setSelectionMode] = useState<SelectionMode>('touched');
    const [selectionMenuOpen, setSelectionMenuOpen] = useState(false);
    const [eraserMode, setEraserMode] = useState<'shapes' | 'vertices' | 'line-split'>('shapes');
    const [linePenOptions, setLinePenOptions] = useState<LinePenOptions>({ ...DEFAULT_PEN_OPTIONS });
    const [eraserMenuOpen, setEraserMenuOpen] = useState(false);
    const [vertexRemovalRadius, setVertexRemovalRadius] = useState(20);
    const [substractMode, setSubstractMode] = useState(false);
    const [latticeMenuOpen, setLatticeMenuOpen] = useState(false);

    // Refs
    const drawingMenuRef = useRef<HTMLDivElement>(null);
    const dumbShapeMenuRef = useRef<HTMLDivElement>(null);
    const selectionMenuRef = useRef<HTMLDivElement>(null);
    const selectionModeRef = useRef<SelectionMode>('touched');
    const eraserMenuRef = useRef<HTMLDivElement>(null);
    const eraserActionsRef = useRef<Array<{ type: string; data: any }>>([]);
    const isErasingRef = useRef(false);
    const latticeMenuRef = useRef<HTMLDivElement>(null);

    return {
        shapeType,
        setShapeType,
        drawingTool,
        setDrawingTool,
        drawingMenuOpen,
        setDrawingMenuOpen,
        dumbShapeType,
        setDumbShapeType,
        dumbShapeMenuOpen,
        setDumbShapeMenuOpen,
        selectionTool,
        setSelectionTool,
        selectionMode,
        setSelectionMode,
        selectionMenuOpen,
        setSelectionMenuOpen,
        eraserMode,
        setEraserMode,
        linePenOptions,
        setLinePenOptions,
        eraserMenuOpen,
        setEraserMenuOpen,
        vertexRemovalRadius,
        setVertexRemovalRadius,
        substractMode,
        setSubstractMode,
        latticeMenuOpen,
        setLatticeMenuOpen,
        drawingMenuRef,
        dumbShapeMenuRef,
        selectionMenuRef,
        selectionModeRef,
        eraserMenuRef,
        eraserActionsRef,
        isErasingRef,
        latticeMenuRef,
    };
}
