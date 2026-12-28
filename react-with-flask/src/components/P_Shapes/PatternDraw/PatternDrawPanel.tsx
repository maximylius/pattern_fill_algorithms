import { useState } from 'react';
import { GlassButton } from '../GlassForm/GlassButton';
import { Tip, TipText } from '../../ui/Tooltip';
import { useEditorStore } from '../../../stores/editorStore';
import { detectPatternCell, fitViewToCell, makeCellPolygon, PATTERN_CELL_KINDS, type PatternCell, type PatternCellKind } from './patternCell';
import type { Point, SelectedShapeEntry, ShapeRings, ShapesDict } from '../../../types';

interface Props {
    selectedShapeIds: SelectedShapeEntry[];
    shapes: ShapesDict;
    /** Puts a plain shape with these rings on the canvas (without folding it into the cell). */
    onInsertCellShape: (rings: ShapeRings) => void;
}

/** Pattern Draw (toggled in the header): choose the cell, then draw. The cell is a selected shape that tiles the plane (square, rectangle,
 *  rhombus, hexagon), or one of those inserted here. It is fitted to the view and the rest of the canvas is greyed out; what you draw is
 *  folded back into the cell whenever it leaves it, so the pattern tiles seamlessly. */
export default function PatternDrawPanel({ selectedShapeIds, shapes, onInsertCellShape }: Props) {
    const cell = useEditorStore(s => s.patternDraw.cell);
    const setPatternDraw = useEditorStore(s => s.setPatternDraw);
    const [error, setError] = useState<string | null>(null);

    const chooseCell = (c: PatternCell) => { setPatternDraw({ cell: c }); fitViewToCell(c); setError(null); };
    const useSelected = () => {
        const id = selectedShapeIds.length === 1 ? selectedShapeIds[0][0] : null;
        const shape = id ? shapes[id] : undefined;
        if (!shape) { setError('Select exactly one shape first.'); return; }
        const res = detectPatternCell(shape.shapeInstance.rings);
        if ('error' in res) { setError(res.error); return; }
        chooseCell(res.cell);
    };
    const insert = (kind: PatternCellKind) => {
        const { zoom, viewBoxCenter } = useEditorStore.getState();
        const polygon: Point[] = makeCellPolygon(kind, viewBoxCenter.x, viewBoxCenter.y, 0.35 * 10000 / zoom);
        const rings: ShapeRings = [{ exterior: polygon, holes: [] }];
        onInsertCellShape(rings);
        const res = detectPatternCell(rings);
        if ('cell' in res) chooseCell(res.cell);
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.8rem' }} data-testid="pattern-draw-panel">
            <div style={{ fontSize: '0.74rem', opacity: 0.75 }}>
                {cell ? `Cell: ${cell.kind}. Draw inside it: what leaves one side comes back in on the opposite side.` : 'Choose the cell the pattern repeats in.'}
            </div>
            <Tip content={<TipText title="Use selected shape as cell">The selected shape must be a square, rectangle, rhombus or hexagon.</TipText>}>
                <GlassButton size="sm" variant="outline-primary" data-testid="pattern-draw-use-selected" disabled={selectedShapeIds.length !== 1} onClick={useSelected}>
                    Use selected shape as cell
                </GlassButton>
            </Tip>
            <div>
                <div style={{ fontSize: '0.72rem', opacity: 0.7, marginBottom: 3 }}>or insert one</div>
                <div className="d-flex gap-1 flex-wrap">
                    {PATTERN_CELL_KINDS.map(({ kind, label }) => (
                        <GlassButton key={kind} size="sm" variant="outline-secondary" data-testid={`pattern-draw-insert-${kind}`} onClick={() => insert(kind)}>{label}</GlassButton>
                    ))}
                </div>
            </div>
            {error && <div className="text-danger" style={{ fontSize: '0.74rem' }}>{error}</div>}
            {cell && (
                <div className="d-flex gap-1">
                    <GlassButton size="sm" variant="outline-secondary" data-testid="pattern-draw-fit" onClick={() => fitViewToCell(cell)}>Fit view</GlassButton>
                    <GlassButton size="sm" variant="outline-secondary" data-testid="pattern-draw-clear" onClick={() => setPatternDraw({ cell: null })}>Clear cell</GlassButton>
                </div>
            )}
        </div>
    );
}
