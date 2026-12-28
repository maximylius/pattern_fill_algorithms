import { useEffect, useRef } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import { prepareArgsForApi } from '../../../parameterHelpers';
import { backendPolygonsToRings, allShapePoints } from '../VectorShape/svg_shape';
import { channelDependentShapeIds } from './channelDependents';
import { buildInputLayersPayload } from '../LatticePattern/patternImageLayers';
import type { ImageLayerOption } from '../LatticePattern/CreatePatternPanel';
import type { AnyChannel, ShapeId, ShapeObjItem, ShapesDict, ShapeRecord } from '../../../types';

/** A channel is a live source: when its definition changes (a manual slider moves, a distribution is edited, a reactive channel is pointed at
 *  another layer), the inserted shapes whose recipe is bound to it are regenerated in place, so what is on the canvas always shows the
 *  channel's current value. Smart shapes only: a pattern's output and a shape module are plain results of their own builders (rebuild them
 *  from their panel). A shape keeps the centre it had (as the Update form does), and nothing goes on the undo stack: this is derived from
 *  the channel, not an edit of the shape. Regenerations are coalesced (a slider drag fires many changes). */
export function useChannelLiveUpdate(args: {
    shapesRef: { current: ShapesDict };
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    sendSvgToBackend: (items: ShapeObjItem[]) => void | Promise<void>;
    /** The project's image layers: a regenerated shape that follows one (a Voronoi lattice's `image_layer`) needs its pixels. */
    imageLayers?: ImageLayerOption[];
}) {
    const { shapesRef, setShapes, sendSvgToBackend } = args;
    const imageLayersRef = useRef(args.imageLayers);
    imageLayersRef.current = args.imageLayers;
    const previous = useRef<Record<string, AnyChannel>>(useEditorStore.getState().channels);
    const timer = useRef<number | null>(null);
    const pending = useRef<Set<string>>(new Set());
    const running = useRef(false);

    useEffect(() => {
        const regenerate = async () => {
            if (running.current) { timer.current = window.setTimeout(regenerate, 150); return; }
            const changed = [...pending.current];
            pending.current.clear();
            if (changed.length === 0) return;
            running.current = true;
            try {
                const { shapesPerLayer, channels } = useEditorStore.getState();
                const ids = new Set<ShapeId>();
                for (const cid of changed) channelDependentShapeIds(shapesPerLayer, cid).forEach(id => ids.add(id));
                const updates: { id: ShapeId; rings: ReturnType<typeof backendPolygonsToRings>; grouping?: ShapeRecord['grouping'] }[] = [];
                for (const id of ids) {
                    const shape: ShapeRecord | undefined = shapesRef.current[id];
                    // A shape drawn in several colours (a group colour rule) is several paths: left to its own form.
                    if (!shape || shape.origin?.type !== 'smart' || shape.groupColorRule) continue;
                    const { shapeName, args: shapeArgs } = shape.origin;
                    const res = await fetch('/api/load-interface/smart-shapes/generate', {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ shape_name: shapeName, args: prepareArgsForApi(shapeArgs as Record<string, unknown>), channels,
                            input_layers: buildInputLayersPayload(imageLayersRef.current, [shapeArgs]) }),
                    });
                    if (!res.ok) continue;
                    const data = await res.json();
                    if (data.error || !data.polygons?.length) continue;
                    // Keep the shape's current centre where it is.
                    const fresh = backendPolygonsToRings(data.polygons);
                    const centre = (pts: [number, number][]) => {
                        if (pts.length === 0) return { x: 0, y: 0 };
                        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                        for (const [x, y] of pts) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
                        return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
                    };
                    const oldC = centre(allShapePoints(shape.shapeInstance.rings) as [number, number][]);
                    const newC = centre(fresh.flatMap(r => r.exterior) as [number, number][]);
                    const dx = oldC.x - newC.x, dy = oldC.y - newC.y;
                    updates.push({
                        id,
                        grouping: data.grouping,
                        rings: fresh.map(({ exterior, holes }) => ({
                            exterior: exterior.map(([x, y]) => [x + dx, y + dy] as [number, number]),
                            holes: holes.map(h => h.map(([x, y]) => [x + dx, y + dy] as [number, number])),
                        })),
                    });
                }
                if (updates.length > 0) {
                    const touched: ShapeRecord[] = [];
                    setShapes(prev => {
                        const next = { ...prev };
                        for (const u of updates) {
                            if (!(u.id in prev)) continue;
                            prev[u.id].shapeInstance.plot(u.rings);
                            next[u.id] = { ...prev[u.id], ...(u.grouping ? { grouping: u.grouping } : {}) };
                            touched.push(next[u.id]);
                        }
                        void sendSvgToBackend(touched as unknown as ShapeObjItem[]);
                        return next;
                    });
                }
            } catch { /* a failed regeneration leaves the shape as it was */ }
            finally { running.current = false; }
        };

        return useEditorStore.subscribe((state, prev) => {
            if (state.channels === prev.channels) return;
            for (const [id, ch] of Object.entries(state.channels)) {
                if (previous.current[id] !== ch && JSON.stringify(previous.current[id]) !== JSON.stringify(ch)) pending.current.add(id);
            }
            previous.current = state.channels;
            if (pending.current.size === 0) return;
            if (timer.current !== null) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(regenerate, 250);
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- subscribes once; reads everything else through refs / the store
    }, []);
}
