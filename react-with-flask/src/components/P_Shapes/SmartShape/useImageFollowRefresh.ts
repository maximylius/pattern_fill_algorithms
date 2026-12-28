import { useEffect, useRef } from 'react';
import { prepareArgsForApi } from '../../../parameterHelpers';
import { backendPolygonsToRings, allShapePoints } from '../VectorShape/svg_shape';
import { buildInputLayersPayload } from '../LatticePattern/patternImageLayers';
import type { ImageLayerOption } from '../LatticePattern/CreatePatternPanel';
import { useEditorStore } from '../../../stores/editorStore';
import type { ShapeId, ShapeObjItem, ShapesDict, ShapeRecord } from '../../../types';

/** A smart shape that follows an image layer reads it where it lies (its `place_*` args, see SmartShape/useShapePlacement.ts). So when such a shape is MOVED -- or
 *  the image layer under it is moved, resized or replaced -- it has to be read again: this regenerates it with the new position (`place_x / y` follow the move,
 *  `place_cx / cy` become its new centre) and puts the fresh geometry where the shape is now. Debounced: a drag is many moves. A resize of the shape by its
 *  handles is not seen (its `place_scale` keeps the size it was inserted with); use Edit Shape to read it again. */
export function useImageFollowRefresh(args: {
    shapes: ShapesDict;
    shapesRef: { current: ShapesDict };
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    sendSvgToBackend: (items: ShapeObjItem[]) => void | Promise<void>;
    imageLayers: ImageLayerOption[];
}) {
    const { shapes, imageLayers } = args;
    const latest = useRef(args);
    latest.current = args;
    /** What each followed shape was last read at: its centre and the signature of the layer it reads. */
    const seen = useRef<Record<ShapeId, { cx: number; cy: number; sig: string }>>({});
    const timer = useRef<number | null>(null);
    const running = useRef(false);

    const centreOf = (shape: ShapeRecord) => {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const [x, y] of allShapePoints(shape.shapeInstance.rings) as [number, number][]) {
            if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
        return isFinite(minX) ? { x: (minX + maxX) / 2, y: (minY + maxY) / 2 } : null;
    };
    const layerSig = (id: string) => {
        const l = latest.current.imageLayers.find(o => String(o.id) === id);
        return l ? `${l.svgX}|${l.svgY}|${l.svgW}|${l.svgH}|${l.dataUrl?.length ?? 0}` : 'none';
    };

    useEffect(() => {
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(async () => {
            if (running.current) return;
            const { shapesRef, setShapes, sendSvgToBackend } = latest.current;
            const due: { id: ShapeId; shape: ShapeRecord; dx: number; dy: number; c: { x: number; y: number } }[] = [];
            const present = new Set<ShapeId>();
            for (const [id, shape] of Object.entries(shapesRef.current) as [ShapeId, ShapeRecord][]) {
                const o = shape.origin;
                if (o?.type !== 'smart') continue;
                const a = o.args as Record<string, unknown>;
                const layerId = typeof a['image_layer'] === 'string' ? a['image_layer'] as string : '';
                if (!layerId || typeof a['place_x'] !== 'number' || typeof a['place_cx'] !== 'number') continue;
                present.add(id);
                const c = centreOf(shape);
                if (!c) continue;
                const sig = layerSig(layerId);
                const before = seen.current[id];
                if (!before) { seen.current[id] = { cx: c.x, cy: c.y, sig }; continue; }
                const dx = c.x - (a['place_cx'] as number), dy = c.y - (a['place_cy'] as number);
                if (Math.hypot(dx, dy) > 1.5 || before.sig !== sig) due.push({ id, shape, dx, dy, c });
            }
            for (const id of Object.keys(seen.current) as ShapeId[]) if (!present.has(id)) delete seen.current[id];
            if (due.length === 0) return;
            running.current = true;
            try {
                const { channels } = useEditorStore.getState();
                const updates: { id: ShapeId; rings: ReturnType<typeof backendPolygonsToRings>; args: Record<string, unknown>; offset: { x: number; y: number }; sig: string; c: { x: number; y: number } }[] = [];
                for (const d of due) {
                    const o = d.shape.origin as { shapeName: string; args: Record<string, unknown> };
                    const newArgs: Record<string, unknown> = { ...o.args, place_x: (o.args['place_x'] as number) + d.dx, place_y: (o.args['place_y'] as number) + d.dy, place_cx: d.c.x, place_cy: d.c.y };
                    const res = await fetch('/api/load-interface/smart-shapes/generate', {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ shape_name: o.shapeName, args: prepareArgsForApi(newArgs), channels, input_layers: buildInputLayersPayload(latest.current.imageLayers, [newArgs]) }),
                    });
                    if (!res.ok) continue;
                    const data = await res.json();
                    if (data.error || !data.polygons?.length) continue;
                    const fresh = backendPolygonsToRings(data.polygons);
                    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                    for (const r of fresh) for (const [x, y] of r.exterior) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
                    // The raw geometry's centre goes where the shape's centre is now: that translation is the shape's position offset.
                    const ox = d.c.x - (minX + maxX) / 2, oy = d.c.y - (minY + maxY) / 2;
                    updates.push({
                        id: d.id, args: newArgs, offset: { x: ox, y: oy }, c: d.c, sig: layerSig(String(newArgs['image_layer'])),
                        rings: fresh.map(({ exterior, holes }) => ({
                            exterior: exterior.map(([x, y]) => [x + ox, y + oy] as [number, number]),
                            holes: holes.map(h => h.map(([x, y]) => [x + ox, y + oy] as [number, number])),
                        })),
                    });
                }
                if (updates.length > 0) {
                    const touched: ShapeRecord[] = [];
                    setShapes(prev => {
                        const next = { ...prev };
                        for (const u of updates) {
                            const rec = prev[u.id];
                            if (!rec || rec.origin?.type !== 'smart') continue;
                            rec.shapeInstance.plot(u.rings);
                            next[u.id] = { ...rec, origin: { ...rec.origin, args: u.args }, positionOffset: u.offset };
                            seen.current[u.id] = { cx: u.c.x, cy: u.c.y, sig: u.sig };
                            touched.push(next[u.id]);
                        }
                        void sendSvgToBackend(touched as unknown as ShapeObjItem[]);
                        return next;
                    });
                }
            } catch { /* a failed read leaves the shape as it was */ }
            finally { running.current = false; }
        }, 500);
        return () => { if (timer.current !== null) window.clearTimeout(timer.current); };
    }, [shapes, imageLayers]);
}
