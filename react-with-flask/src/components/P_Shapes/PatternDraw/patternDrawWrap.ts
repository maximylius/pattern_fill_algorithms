import { useEditorStore } from '../../../stores/editorStore';
import { backendPolygonsToRings } from '../VectorShape/svg_shape';
import type { Point, ShapeRings, ShapesDict, SvgShape } from '../../../types';

let suspended = 0;
/** Runs `fn` with the Pattern Draw wrap switched off (inserting the cell shape itself must not wrap it). */
export function withoutPatternWrap<T>(fn: () => T): T {
    suspended++;
    try { return fn(); } finally { suspended--; }
}

export interface WrapItem { id: string; instance: SvgShape; isLine: boolean; shapeClass: string; label: string }

/** Pattern Draw: after shapes are created while the mode is on (outline, brush, vector path, inserted shapes, ...), fold them into the cell
 *  on the backend (`/api/pattern-draw/wrap`, see `geom_helpers/pattern_wrap.py`) so that what leaves the cell on one side re-enters on the
 *  other and the pattern tiles seamlessly. The shapes are changed in place; their recipe (smart shape args, ...) no longer describes the
 *  folded geometry, so it is dropped. A line is cut into several lines where it crosses the cell border: the extra pieces become new
 *  line shapes (`createExtraLine`). */
export function schedulePatternWrap(
    items: WrapItem[],
    deps: {
        setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
        createExtraLine: (rings: ShapeRings, shapeClass: string, label: string) => void;
    },
): void {
    const pd = useEditorStore.getState().patternDraw;
    if (suspended > 0 || !pd.active || !pd.cell || items.length === 0) return;
    const { cell } = pd;
    void (async () => {
        try {
            const res = await fetch('/api/pattern-draw/wrap', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    cell: cell.polygon, t1: cell.t1, t2: cell.t2,
                    shapes: items.map(i => ({ id: i.id, line: i.isLine, rings: i.instance.rings.map(({ exterior, holes }) => ({ exterior, holes })) })),
                }),
            });
            const data = await res.json();
            if (!res.ok || data.error) { useEditorStore.getState().setApiError(`Pattern wrap failed: ${data.error ?? res.status}`); return; }
            const wrappedIds: string[] = [];
            for (const out of data.shapes as { id: string; polygons?: number[][][][]; lines?: Point[][] }[]) {
                const item = items.find(i => i.id === out.id);
                if (!item) continue;
                if (out.polygons) {
                    const rings = backendPolygonsToRings(out.polygons);
                    if (rings.length === 0) continue;
                    item.instance.plot(rings);
                    wrappedIds.push(item.id);
                } else if (out.lines && out.lines.length > 0) {
                    item.instance.plot([{ exterior: out.lines[0], holes: [] }]);
                    wrappedIds.push(item.id);
                    for (const piece of out.lines.slice(1)) deps.createExtraLine([{ exterior: piece, holes: [] }], item.shapeClass, item.label);
                }
            }
            if (wrappedIds.length > 0) {
                deps.setShapes(prev => {
                    const next = { ...prev };
                    for (const id of wrappedIds) if (next[id]) next[id] = { ...next[id], origin: undefined };
                    return next;
                });
            }
        } catch (e) {
            useEditorStore.getState().setApiError(`Pattern wrap failed: ${String(e)}`);
        }
    })();
}
