import type { RefObject } from 'react';
import type { CreatePatternParams, ImageLayerOption } from './CreatePatternPanel';
import type { ImageLayerEntry } from '../LayerList/useUnifiedLayers';
import type { ShapeId } from '../../../types';
import { useEditorStore } from '../../../stores/editorStore';
import { useHeightLayerRegistry } from '../../../stores/heightLayerRegistry';
import { buildInputLayersPayload } from './patternImageLayers';

export interface UseCreatePatternHandlerArgs {
    setCreatePatternRunning: (running: boolean) => void;
    setCreatePatternError: (msg: string | null) => void;
    imageLayerOptions: ImageLayerOption[];
    activeImageLayer: ImageLayerEntry | null;
    latticeCellPositionsByShapeIdRef: RefObject<Record<ShapeId, [number, number, number][]>>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- shapesDataForPattern's exact
    // shape mirrors the /api/create-pattern request payload, which itself isn't independently
    // typed anywhere in this codebase (built ad hoc as a JSON body) — matches that existing lack
    // of a dedicated type rather than inventing one just for this hook's signature.
    shapesDataForPattern: any;
    insertSmartShape: (polygons: number[][][][], label: string, dumb?: boolean, shapeName?: string, args?: Record<string, unknown>, targetLayerId?: string, transform?: { scale: number; tx: number; ty: number }, treatLabelAsFinal?: boolean, keepPartsSeparate?: boolean, isBackground?: boolean) => void;
    insertPatternGrouped: (patternId: string, cells: { cell_id: string; polygons: number[][][][]; source_id?: string; seed?: number | null }[], targetLayerId?: string, isBackground?: boolean, name?: string) => void;
    uniUpdateLayerProps: (id: string, patch: Record<string, unknown>) => void;
}

/** Calls the backend to build a pattern (lattice + face elements + assignment rules) and inserts
 *  the result as shapes — one call per output layer, either via the legacy flat polygon format or
 *  the grouped per-cell format (see `insertPatternGrouped`). Skips the API round-trip entirely
 *  when a live preview's polygons are already current (`cachedPolygons`). Extracted verbatim from
 *  `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item — pick up opportunistically whenever a
 *  handler is touched/self-contained). */
export function useCreatePatternHandler(args: UseCreatePatternHandlerArgs) {
    const {
        setCreatePatternRunning, setCreatePatternError, imageLayerOptions, activeImageLayer,
        latticeCellPositionsByShapeIdRef, shapesDataForPattern, insertSmartShape,
        insertPatternGrouped, uniUpdateLayerProps,
    } = args;

    return async (params: CreatePatternParams, cachedPolygons?: number[][][][]) => {
        setCreatePatternRunning(true);
        setCreatePatternError(null);
        try {
            let polygons: number[][][][] | null = null;
            let insertedByLayer = false;
            if (cachedPolygons && cachedPolygons.length > 0) {
                // Preview result is up-to-date — no need to re-fetch
                polygons = cachedPolygons;
            } else {
                // Build image transform: prefer fit_colors image layer, fall back to activeImageLayer
                const fitImgLayer = params.output_layer_assignment.fit_colors?.imageLayerId
                    ? imageLayerOptions.find(l => l.id === params.output_layer_assignment.fit_colors!.imageLayerId) ?? null
                    : null;
                const imgLayerForTransform = fitImgLayer ?? (activeImageLayer && activeImageLayer.pixels ? {
                    svgX: activeImageLayer.svgX, svgY: activeImageLayer.svgY,
                    svgW: activeImageLayer.svgW, svgH: activeImageLayer.svgH,
                    imgW: activeImageLayer.pixels.width, imgH: activeImageLayer.pixels.height,
                    dataUrl: activeImageLayer.dataUrl,
                } : null);
                const imageTransform = imgLayerForTransform ? {
                    anchor: [imgLayerForTransform.svgX, imgLayerForTransform.svgY] as [number, number],
                    resolution: [
                        imgLayerForTransform.svgW / imgLayerForTransform.imgW,
                        imgLayerForTransform.svgH / imgLayerForTransform.imgH,
                    ] as [number, number],
                    dataUrl: imgLayerForTransform.dataUrl ?? null,
                } : null;

                const res = await fetch('/api/create-pattern', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        lattice: params.lattice,
                        face_element_repetition: params.face_element_repetition,
                        proj_meth: params.proj_meth,
                        seed: params.seed ?? null,
                        clip_box: params.clip_box ?? null,
                        face_element_affine: params.face_element_affine ?? null,
                        // The wallpaper group (p3, p6, ...): without it the inserted pattern was always plain p1, translations only.
                        repetition_group: params.repetition_group,
                        custom_transforms: params.custom_transforms ?? {},
                        shapes: shapesDataForPattern,
                        // ROADMAP #41: same channels-registry contract as the other channel-aware
                        // routes -- a face element's own params can be channel-bound.
                        channels: useEditorStore.getState().channels,
                        // A reactive input's own `warp` field (ReactivePicker.tsx's "Sample at
                        // warp" section) resolves against this, same `{id: specs}` wire shape as
                        // ChainModulesPanel.tsx's `height_map_layers` -- read imperatively, same
                        // as `channels` right above, since this is a plain callback, not a
                        // component body.
                        height_map_layers: Object.fromEntries(
                            useHeightLayerRegistry.getState().layers.map(l => [l.id, l.specs])
                        ),
                        image_transform: imageTransform,
                        // The image layers reactive inputs sample (by id): see patternImageLayers.ts.
                        input_layers: buildInputLayersPayload(imageLayerOptions, [shapesDataForPattern, useEditorStore.getState().channels, params.lattice?.args]),
                        output_layer_assignment: {
                            layers: params.output_layer_assignment.layers,
                            split_multipolygons: params.output_layer_assignment.split_multipolygons,
                            rule: params.output_layer_assignment.rule,
                            ...(params.output_layer_assignment.fit_colors ? {
                                fit_colors: {
                                    background_color: params.output_layer_assignment.fit_colors.backgroundColorRgb,
                                    tile_size: params.output_layer_assignment.fit_colors.tileSize,
                                    aggregation: params.output_layer_assignment.fit_colors.aggregation,
                                    penalty_exponent: params.output_layer_assignment.fit_colors.penaltyExponent,
                                }
                            } : {}),
                        },
                    }),
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error ?? 'Unknown error');
                console.log("data create-pattern 0",data)
                // ROADMAP_DATABASE.md "Prioritized next-session list" item 6 ("wire a frontend
                // read of pattern_id") -- smallest possible hook: the backend now persists a
                // pattern_modules row keyed by this id (see /api/create-pattern's own docstring)
                // and exposes GET /api/patterns/<id> to reload the recipe, but nothing in the
                // frontend reads the id back yet. Surface it distinctly (not just buried in the
                // generic debug dump above) and keep the most recent one in localStorage so it's
                // inspectable/usable without a broader frontend state rewrite -- a real "load this
                // pattern back" UI is a separate, bigger follow-up.
                if (typeof data.pattern_id === 'string' && data.pattern_id) {
                    console.log('[create-pattern] persisted as pattern_id:', data.pattern_id);
                    try { localStorage.setItem('lastCreatedPatternId', data.pattern_id); } catch { /* quota exceeded */ }
                }
                if (data.geoms_by_layer) {
                    type FlatLayer = number[][][][];
                    type GroupedLayer = { pattern_id: string; cells: { cell_id: string; polygons: number[][][][]; source_id?: string; seed?: number | null }[] };
                    const byLayer = data.geoms_by_layer as Record<string, FlatLayer | GroupedLayer>;
                    const sharedTransform = { scale: 1, tx: 0, ty: 0 };
                    for (const [layerId, layerData] of Object.entries(byLayer)) {
                        if (Array.isArray(layerData)) {
                            // Legacy flat format
                            if ((layerData as FlatLayer).length > 0) {
                                insertSmartShape(layerData as FlatLayer, params.name?.trim() || 'Pattern', false, undefined, undefined, layerId, sharedTransform, !!params.name?.trim(), undefined, params.insert_as_background);
                            }
                        } else {
                            // Grouped format: {pattern_id, cells: [{cell_id, polygons}]}
                            const grouped = layerData as GroupedLayer;
                            insertPatternGrouped(grouped.pattern_id, grouped.cells, layerId, params.insert_as_background, params.name);
                        }
                    }
                    insertedByLayer = true;
                } else {
                    polygons = Array.isArray(data.polygons) && data.polygons.length ? data.polygons as number[][][][] : null;
                }
            }
            if (!insertedByLayer && polygons) insertSmartShape(polygons, params.name?.trim() || 'Pattern', false, undefined, undefined, undefined, undefined, !!params.name?.trim(), undefined, params.insert_as_background);
            // Persist output layer colors to layer metadata
            for (const entry of params.output_layer_assignment.layers) {
                if (entry.layerId && entry.color !== null) {
                    uniUpdateLayerProps(entry.layerId, { color: entry.color });
                }
            }
        } catch (e: unknown) {
            setCreatePatternError(e instanceof Error ? e.message : String(e));
        } finally {
            setCreatePatternRunning(false);
        }
    };
}
