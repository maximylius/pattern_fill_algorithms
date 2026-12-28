import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import { prepareArgsForApi } from '../../../parameterHelpers';
import { collectChainNodeLeafIds, chainNodeToShapeModule } from '../../../shapeModule';
import { createSvgShape, backendPolygonsToRings, createSvgColorGroupedShape, groupRingsByColor } from '../VectorShape/svg_shape';
import { getShapeBoundingBox } from '../VectorShape/shapeGeometry';
import { FONT_PRESETS } from '../../../fontPresets';
import { useScene3DStore } from '../../P_3DEditor/store/scene3DStore';
import { serializeScenes, parseScenesPayload } from '../../P_3DEditor/persistence';
import { applyShapeStyleOverride } from '../VectorShape/svg_shape';
import { loadBaseFontFromUrl, buildDefaultGlyphSet } from '../../P_FontCreator/loadBaseFont';
import { buildInputLayersPayload } from '../LatticePattern/patternImageLayers';
import { DEFAULT_PROJECT_NAME, reserveUniqueProjectName } from './projectNaming';
import type { FontLayerMeta, HeightMapLayerMeta, UnifiedLayer } from '../LayerList/useUnifiedLayers';
import type {
    ShapeRecord, ShapesDict, ShapeRings, ShapeObjItem, OriginType, ChainNodeData, GroupColorRule, ShapeId,
} from '../../../types';

/** Everything a shape carries besides its recipe/geometry: stored as one JSON bag per shape (db `extras_json`). */
export interface ShapeExtras {
    styleOverride?: ShapeRecord['styleOverride'];
    isBackground?: boolean;
    createdAt?: string;
    updatedAt?: string;
    groupColorRuleLevels?: ShapeRecord['groupColorRuleLevels'];
    skeleton?: ShapeRecord['skeleton'];
    /** Hidden in the Shapes list / its group lock state: view state of the shape, kept with it. */
    hidden?: boolean;
    unlocked?: boolean;
}

export interface UseProjectPersistenceArgs {
    // Mirrors useUnifiedLayers' `layers` so buildProjectSnapshot reads current layers, not a stale closure.
    uniLayersRef: RefObject<UnifiedLayer[]>;
    setShapesPerLayer: (value: Record<string, ShapesDict> | ((prev: Record<string, ShapesDict>) => Record<string, ShapesDict>)) => void;
    setUniLayers: (layers: UnifiedLayer[]) => void;
    uniSetActive: (id: string) => void;
    // explicitId lets a restore reuse the persisted layer_id instead of minting a fresh one.
    uniAddImageLayer: (explicitId?: string) => string;
    uniAddFontLayer: (explicitId?: string) => string;
    uniAddHeightMapLayer: (explicitId?: string) => string;
    uniAddShapesLayer: (explicitId?: string) => string;
    uniRemoveLayer: (id: string) => void;
    uniUpdateLayerProps: (id: string, props: Partial<UnifiedLayer>) => void;
    setSelectedShapeIds: (ids: never[]) => void;
    // Untyped svg.js instance, matching svg_shape.ts.
    getOrCreateShapeLayerGroup: (layerId: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    createShapes: (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType?: OriginType, layerId?: string, allowAutoMerge?: boolean) => void;
    handleInsertLatticeAsDumbShapes: (
        polygons: number[][][][], latticeName: string, centerOnly: boolean,
        cellPositions?: [number, number, number][], targetLayerId?: string,
        args?: Record<string, unknown>, forcedId?: string,
    ) => void;
    /** View state kept per shape (Shapes list hide / group unlock), plus the active layer: saved with the project and restored on open. */
    hiddenShapeIdsRef: RefObject<Set<ShapeId>>;
    unlockedGroupIdsRef: RefObject<Set<ShapeId>>;
    setHiddenShapeIds: (updater: (prev: Set<ShapeId>) => Set<ShapeId>) => void;
    setUnlockedGroupIds: (updater: (prev: Set<ShapeId>) => Set<ShapeId>) => void;
    uniActiveIdRef: RefObject<string>;
    /** Zoom-to-fit after open. Optional; a ref so useCallback closures don't go stale. */
    fitToShapesRef?: RefObject<((explicitIds?: string[]) => void) | undefined>;
}

/** Whole-project save/load; handlers are registered into useEditorStore's fileMenuHandlers so
 *  App.tsx's File menu can trigger them.
 *
 *  Scope cut: text/line-origin shapes are saved as baked-geometry dumb shapes (recipe not
 *  round-tripped). Smart shapes, lattices and module chains round-trip their recipe. */
export function useProjectPersistence(args: UseProjectPersistenceArgs) {
    const {
        uniLayersRef, setShapesPerLayer, setUniLayers, uniSetActive,
        uniAddImageLayer, uniAddFontLayer, uniAddHeightMapLayer, uniAddShapesLayer, uniRemoveLayer, uniUpdateLayerProps,
        setSelectedShapeIds, getOrCreateShapeLayerGroup, createShapes, handleInsertLatticeAsDumbShapes,
        fitToShapesRef, hiddenShapeIdsRef, unlockedGroupIdsRef, setHiddenShapeIds, setUnlockedGroupIds, uniActiveIdRef,
    } = args;

    const buildProjectSnapshot = useCallback((projectId: string, name: string, props?: Record<string, unknown>) => {
        // Read via ref/getState(), not closed-over state: callers like onNew defer past a reset
        // and must see state at call time.
        const currentLayers = uniLayersRef.current;
        const currentShapesPerLayer = useEditorStore.getState().shapesPerLayer;
        // Module leaf references can point at shapes on a different layer.
        const allShapesById: Record<string, ShapeRecord> = {};
        for (const dict of Object.values(currentShapesPerLayer)) Object.assign(allShapesById, dict);

        // Only smart leaves keep a recipe (matches /api/chain/execute's _resolve_leaf); others use baked geometry.
        const resolveLeafShape = (id: string): { geom: unknown } | { origin: unknown } | null => {
            const rec = allShapesById[id];
            if (!rec) return null;
            if (rec.origin?.type === 'smart') {
                // The recipe regenerates origin-centred; `center` (the shape's live bbox centre) lets the chain endpoint put it back where it sits.
                const bb = getShapeBoundingBox(rec.shapeInstance);
                const center = bb && [bb.minX, bb.maxX, bb.minY, bb.maxY].every(Number.isFinite) ? [(bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2] : undefined;
                return { origin: { type: 'smart', shapeName: rec.origin.shapeName, args: prepareArgsForApi(rec.origin.args) }, ...(center ? { center } : {}) } as { origin: unknown };
            }
            return { geom: rec.shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) };
        };

        // Shared by shapes and font layers: font glyph metadata only holds shape ids, so the
        // geometry in the layer's bucket must be serialized too or reload leaves glyphs empty.
        const extrasOf = (id: string, rec: ShapeRecord): ShapeExtras | undefined => {
            const ex: ShapeExtras = {};
            if (rec.styleOverride) ex.styleOverride = rec.styleOverride;
            if (rec.isBackground) ex.isBackground = true;
            if (rec.createdAt) ex.createdAt = rec.createdAt;
            if (rec.updatedAt) ex.updatedAt = rec.updatedAt;
            if (rec.groupColorRuleLevels) ex.groupColorRuleLevels = rec.groupColorRuleLevels;
            if (rec.skeleton) ex.skeleton = rec.skeleton;
            if (hiddenShapeIdsRef.current?.has(id)) ex.hidden = true;
            if (unlockedGroupIdsRef.current?.has(id)) ex.unlocked = true;
            return Object.keys(ex).length ? ex : undefined;
        };
        const classifyLayerShapes = (layerShapes: ShapesDict) => {
            const dumbShapesOut: Array<{ shape_id: string; rings: unknown; label?: string; style_override?: unknown; bbox?: unknown; extras?: ShapeExtras }> = [];
            const smartShapesOut: Array<{
                shape_id: string; func: string; args: unknown; label?: string;
                group_color_rule?: unknown; resolved_colors?: Record<string, string>; bbox?: unknown; extras?: ShapeExtras;
            }> = [];
            const latticesOut: Array<{ lattice_id: string; func: string; args: unknown; label?: string; center_only?: boolean; extras?: ShapeExtras }> = [];
            const shapeModulesOut: Array<{ module_id: string; label?: string; chain_node: unknown; leaf_shapes: Record<string, unknown>; bbox?: unknown; extras?: ShapeExtras }> = [];
            for (const [id, rec] of Object.entries(layerShapes)) {
                // Recomputed at save time via the bbox cache, so it always reflects current rings.
                const bbox = getShapeBoundingBox(rec.shapeInstance);
                if (rec.origin?.type === 'smart') {
                    // Color rule + last-resolved colors persist so a dangling key degrades to the last known color.
                    smartShapesOut.push({
                        shape_id: id, func: rec.origin.shapeName, args: prepareArgsForApi(rec.origin.args), label: rec.label,
                        group_color_rule: rec.groupColorRule, resolved_colors: rec.resolvedColors, bbox, extras: extrasOf(id, rec),
                    });
                } else if (rec.origin?.type === 'lattice') {
                    latticesOut.push({ lattice_id: id, func: rec.origin.latticeElementType, args: prepareArgsForApi(rec.origin.args), label: rec.label, center_only: rec.origin.centerOnly, extras: extrasOf(id, rec) });
                } else if (rec.origin?.type === 'module') {
                    // chainNode is self-contained; only its external leaf ids need resolving.
                    const leafIds = collectChainNodeLeafIds(rec.origin.chainNode);
                    const leafShapes: Record<string, unknown> = {};
                    for (const leafId of leafIds) {
                        const resolved = resolveLeafShape(leafId);
                        if (resolved) leafShapes[leafId] = resolved;
                    }
                    shapeModulesOut.push({ module_id: id, label: rec.label, chain_node: rec.origin.chainNode, leaf_shapes: leafShapes, bbox, extras: extrasOf(id, rec) });
                } else {
                    // Dumb shape, or text/line origin: baked-geometry fallback.
                    dumbShapesOut.push({ shape_id: id, rings: rec.shapeInstance.rings, label: rec.label, style_override: rec.styleOverride, bbox, extras: extrasOf(id, rec) });
                }
            }
            return { dumb_shapes: dumbShapesOut, smart_shapes: smartShapesOut, lattices: latticesOut, shape_modules: shapeModulesOut };
        };

        const layersPayload = currentLayers.map((layer, position) => {
            if (layer.kind === 'image') {
                // Placement, skew, type and the painted detail maps (hand work) all come back on reopen.
                const { svgX, svgY, svgW, svgH, rotation, dataUrl, skewX, skewY, type, detailMapOverall, detailMapBlur, detailMapMinArea, detailMapSimplify, detailMapVisible, detailMapOpacity } = layer;
                return {
                    layer_id: layer.id, kind: 'image' as const, name: layer.name, position,
                    visible: layer.visible, opacity: layer.opacity,
                    props: { svgX, svgY, svgW, svgH, rotation, dataUrl, skewX, skewY, type, detailMapOverall, detailMapBlur, detailMapMinArea, detailMapSimplify, detailMapVisible, detailMapOpacity },
                };
            }
            if (layer.kind === 'height-map') {
                // No shape geometry; previewImage is saved so the canvas shows something before the editor refetches.
                const { layers: heightLayers, bounds, previewImage, blendMode } = layer;
                return {
                    layer_id: layer.id, kind: 'height-map' as const, name: layer.name, position,
                    visible: layer.visible, opacity: 1,
                    props: { layers: heightLayers, bounds, previewImage: previewImage ?? null, blendMode: blendMode ?? 'override' },
                };
            }
            if (layer.kind === 'font') {
                // Linked input layers are serialized as their own entries by this same map, so only their ids are recorded here.
                const { linkedInputLayerIds, baseFont, globalParameters, randomSeed, pairRules, glyphs, styleFallback, selectedUnicode } = layer;
                return {
                    layer_id: layer.id, kind: 'font' as const, name: layer.name, position,
                    visible: layer.visible, opacity: 1,
                    props: { linkedInputLayerIds, baseFont, globalParameters, randomSeed, pairRules, glyphs, styleFallback, selectedUnicode },
                    ...classifyLayerShapes(currentShapesPerLayer[layer.id] ?? {}),
                };
            }
            return {
                layer_id: layer.id, kind: 'shapes' as const, name: layer.name, position,
                visible: layer.visible, opacity: layer.opacity,
                props: {
                    color: layer.color, edgeColor: layer.edgeColor ?? null,
                    fillColorMode: layer.fillColorMode ?? null,
                    edgeColorMode: layer.edgeColorMode ?? null,
                    backgroundColor: layer.backgroundColor ?? null,
                    backgroundColorEnabled: layer.backgroundColorEnabled ?? null,
                    showBorders: layer.showBorders ?? null,
                },
                ...classifyLayerShapes(currentShapesPerLayer[layer.id] ?? {}),
            };
        });
        return {
            project_id: projectId, name,
            // paletteColors must live under `props`: save_project_snapshot persists nothing else.
            // Spread after caller props so it always wins.
            // Project-level state beyond the layers: the palette, where the view was (zoom + centre), the active layer, the Color Fill
            // setup, the 3D scene (passed in by the async save, it needs blob: URLs read first). Spread after caller props so these win.
            props: {
                ...(props ?? {}),
                paletteColors: useEditorStore.getState().paletteColors,
                view: { zoom: useEditorStore.getState().zoom, cx: useEditorStore.getState().viewBoxCenter.x, cy: useEditorStore.getState().viewBoxCenter.y },
                activeLayerId: uniActiveIdRef.current,
                colorFillConfig: useEditorStore.getState().colorFillConfig,
                colorFillStickyMode: useEditorStore.getState().colorFillStickyMode,
                brushTips: useEditorStore.getState().customBrushTips,
            },
            layers: layersPayload,
            channels: useEditorStore.getState().channels,
        };
    }, [uniLayersRef]);

    // What "something changed since the last save" means: the id of the last action (the newest undo entry and the stack's length) plus
    // the project data that isn't undoable (channels, palette, the layers list). A save/autosave/open records the value it started from.
    const currentSig = useCallback(() => {
        const st = useEditorStore.getState();
        const u = st.undoStack;
        return { last: u[u.length - 1], len: u.length, channels: st.channels, palette: st.paletteColors, brushTips: st.customBrushTips, layers: uniLayersRef.current };
    }, [uniLayersRef]);
    type Sig = ReturnType<typeof currentSig>;
    const cleanSigRef = useRef<Sig | null>(null);
    const sameSig = (a: Sig | null, b: Sig | null) => !!a && !!b && a.last === b.last && a.len === b.len && a.channels === b.channels && a.palette === b.palette && a.brushTips === b.brushTips && a.layers === b.layers;

    // The snapshot incl. the 3D scene (its blob: URLs -- uploaded meshes/textures -- become data: URLs first, which is async).
    const buildSnapshotWithScene = useCallback(async (projectId: string, name: string, props?: Record<string, unknown>) => {
        let scenes3d: unknown;
        try {
            const all = useScene3DStore.getState().getAllScenes();
            if (all.scenes.some(s => s.data.objects.length || s.data.projectors.length) || all.scenes.length > 1) scenes3d = await serializeScenes(all.activeId, all.scenes);
        } catch { /* the scenes are best-effort: the 2D project still saves */ }
        return buildProjectSnapshot(projectId, name, { ...(props ?? {}), ...(scenes3d ? { scenes3d } : {}) });
    }, [buildProjectSnapshot]);

    const saveProjectToBackend = useCallback(async (name: string, projectIdOverride?: string, props?: Record<string, unknown>) => {
        const projectId = projectIdOverride ?? useEditorStore.getState().currentProjectId ?? crypto.randomUUID();
        // Excludes this project's own id so a re-save never renames itself.
        const uniqueName = await reserveUniqueProjectName(name, projectId);
        const sigAtStart = currentSig();
        const snapshot = await buildSnapshotWithScene(projectId, uniqueName, props);
        try {
            const res = await fetch('/api/projects/save', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot),
            });
            const data = await res.json();
            if (!res.ok || data.error) { useEditorStore.getState().setApiError(`Save failed: ${data.error ?? res.status}`); return; }
            useEditorStore.getState().setCurrentProject(projectId, uniqueName);
            cleanSigRef.current = sigAtStart; // the backend dropped the project's autosave with this manual save
        } catch (e) {
            useEditorStore.getState().setApiError(`Save failed: ${String(e)}`);
        }
    }, [buildSnapshotWithScene, currentSig]);

    // Hard reset, deliberately NOT undoable: bypasses useUnifiedLayers' undo bookkeeping.
    const resetCanvasForNewOrOpenProject = useCallback(() => {
        Object.values(useEditorStore.getState().shapesPerLayer).forEach(dict => Object.values(dict).forEach(rec => rec.shapeInstance.hide()));
        setShapesPerLayer(() => ({}));
        useEditorStore.getState().setUndoStack([]);
        useEditorStore.getState().setRedoStack([]);
        useEditorStore.getState().setChannels({});
        useEditorStore.getState().setPaletteColors([]);
        useEditorStore.getState().setCustomBrushTips([]);
        setHiddenShapeIds(() => new Set());
        setUnlockedGroupIds(() => new Set());
        setSelectedShapeIds([]);
        const freshShapesLayer = { kind: 'shapes' as const, id: `layer_${Date.now()}`, name: 'Shapes Layer 1', visible: true, collapsed: false, color: null, opacity: 1, edgeColor: '0 0 0', edgeColorMode: 'default' as const };
        setUniLayers([freshShapesLayer]);
        uniSetActive(freshShapesLayer.id);
        return freshShapesLayer.id;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, []);

    // Reuses the ORIGINAL saved ids: module chain_node/leaf_shapes reference leaves by id.
    // Each loop is try/caught so one malformed row can't abort the rest of the load.
    const restoreShapesIntoLayer = useCallback(async (
        layer: { dumb_shapes?: Array<{ shape_id: string; rings: ShapeRings; label?: string; style_override?: unknown; extras?: ShapeExtras | null }>;
            smart_shapes?: Array<{
                shape_id: string; func: string; args: Record<string, unknown>; label?: string;
                group_color_rule?: unknown; resolved_colors?: Record<string, string>;
                bbox?: { minX: number; maxX: number; minY: number; maxY: number } | null; extras?: ShapeExtras | null;
            }>;
            lattices?: Array<{ lattice_id: string; func: string; args: Record<string, unknown>; label?: string; center_only?: boolean; extras?: ShapeExtras | null }>;
            shape_modules?: Array<{ module_id: string; label?: string; chain_node: ChainNodeData; leaf_shapes?: Record<string, unknown>; extras?: ShapeExtras | null }> },
        newLayerId: string,
        container: ReturnType<typeof getOrCreateShapeLayerGroup>,
        channels: Record<string, unknown> = {},
        savedLayers: Array<{ kind: string; layer_id: string; name: string; props?: Record<string, any> }> = [], // eslint-disable-line @typescript-eslint/no-explicit-any
    ) => {
        // The saved image layers a regenerated shape may follow (a Voronoi lattice's `image_layer`): their pixels come from the file itself, since the
        // live image layers are still being decoded at this point. Placement is irrelevant to this use, so each is taken at 1 unit per pixel.
        const imageLayers = savedLayers.filter(l => l.kind === 'image' && l.props?.dataUrl).map(l => ({
            id: l.layer_id, name: l.name, svgX: l.props!.svgX ?? 0, svgY: l.props!.svgY ?? 0, svgW: 1, svgH: 1, imgW: 1, imgH: 1, dataUrl: l.props!.dataUrl as string,
        }));
        for (const ds of layer.dumb_shapes ?? []) {
            try {
                const inst = createSvgShape(container, ds.rings);
                (inst.node as SVGElement).classList.add('dumb-shape');
                createShapes(new MouseEvent('click'), [{
                    shapeInstance: inst, shapeClass: 'dumb-shape', id: ds.shape_id, label: ds.label,
                    styleOverride: ds.style_override ?? undefined,
                }], 'action', newLayerId);
            } catch { /* one bad dumb shape shouldn't abort the rest of the project load */ }
        }

        for (const ss of layer.smart_shapes ?? []) {
            try {
                const res2 = await fetch('/api/load-interface/smart-shapes/generate', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        shape_name: ss.func, args: ss.args, channels, input_layers: buildInputLayersPayload(imageLayers, [ss.args]),
                        group_color_rule: ss.group_color_rule,
                        previous_resolved_colors: ss.resolved_colors ?? {},
                    }),
                });
                const gen = await res2.json();
                if (!res2.ok || gen.error || !gen.polygons?.length) continue;
                const rawRings = backendPolygonsToRings(gen.polygons);
                // Regenerating from args yields anchor-relative geometry; the insert-time (camera) position
                // is only recoverable from the saved bbox, so re-centre onto its centre.
                let positionOffset: { x: number; y: number } | undefined;
                let rings = rawRings;
                const sb = ss.bbox;
                if (sb && [sb.minX, sb.maxX, sb.minY, sb.maxY].every(Number.isFinite)) {
                    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                    for (const r of rawRings) for (const [x, y] of r.exterior) {
                        if (x < minX) minX = x; if (x > maxX) maxX = x;
                        if (y < minY) minY = y; if (y > maxY) maxY = y;
                    }
                    if (Number.isFinite(minX)) {
                        const off = { x: (sb.minX + sb.maxX) / 2 - (minX + maxX) / 2, y: (sb.minY + sb.maxY) / 2 - (minY + maxY) / 2 };
                        if (off.x !== 0 || off.y !== 0) {
                            positionOffset = off;
                            rings = rawRings.map(({ exterior, holes }) => ({
                                exterior: exterior.map(([x, y]) => [x + off.x, y + off.y] as typeof exterior[number]),
                                holes: holes.map(h => h.map(([x, y]) => [x + off.x, y + off.y] as typeof exterior[number])),
                            }));
                        }
                    }
                }
                // Grouped shapes render one <path> per resolved color, same as a live applyGroupColorRule.
                let inst;
                const groupColorRule = ss.group_color_rule as GroupColorRule | undefined;
                if (groupColorRule && gen.grouping) {
                    const colorGroups = groupRingsByColor(
                        rings, gen.grouping.groupKeys, gen.grouping.groupBy,
                        groupColorRule, gen.resolvedColors ?? {},
                    );
                    inst = createSvgColorGroupedShape(container, colorGroups);
                } else {
                    inst = createSvgShape(container, rings);
                }
                (inst.node as SVGElement).classList.add('smart-shape');
                createShapes(new MouseEvent('click'), [{
                    shapeInstance: inst, shapeClass: 'smart-shape', id: ss.shape_id, label: ss.label,
                    origin: { type: 'smart', shapeName: ss.func, args: ss.args },
                    grouping: gen.grouping, groupColorRule,
                    resolvedColors: gen.resolvedColors ?? ss.resolved_colors,
                    ...(positionOffset ? { positionOffset } : {}),
                }], 'action', newLayerId);
            } catch { /* one bad smart shape shouldn't abort the rest of the project load */ }
        }

        for (const lat of layer.lattices ?? []) {
            try {
                const res3 = await fetch('/api/load-interface/lattice-elements/generate', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    // The cell the lattice was centred on when it was inserted (saved in the args by the lattice form).
                    body: JSON.stringify({
                        name: lat.func, args: lat.args,
                        row_index: lat.args['__row_index'], col_index: lat.args['__col_index'], el_index: lat.args['__el_index'],
                        input_layers: buildInputLayersPayload(imageLayers, [lat.args]),
                    }),
                });
                const gen = await res3.json();
                if (!res3.ok || gen.error || !gen.polygons?.length) continue;
                // A centre element is that one cell (not whatever polygon happens to come first); the whole lattice keeps every cell.
                const ci = typeof gen.centered_index === 'number' && gen.polygons[gen.centered_index] ? gen.centered_index : 0;
                const polys = lat.center_only ? [gen.polygons[ci]] : gen.polygons;
                const positions = lat.center_only ? (gen.cell_positions?.[ci] ? [gen.cell_positions[ci]] : undefined) : gen.cell_positions;
                // Same path as the Lattice tab so cell-position/symmetry refs get populated.
                handleInsertLatticeAsDumbShapes(
                    polys, lat.func, !!lat.center_only, positions,
                    newLayerId, lat.args, lat.lattice_id,
                );
            } catch { /* same reasoning as smart shapes above */ }
        }

        for (const sm of layer.shape_modules ?? []) {
            if (!sm.chain_node) continue; // saved without a recipe (older row, or a scope-cut origin) -- nothing to rebuild
            try {
                const res4 = await fetch('/api/chain/execute', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ chain: sm.chain_node, shapes: sm.leaf_shapes ?? {}, channels }),
                });
                const gen = await res4.json();
                if (!res4.ok || gen.error || !gen.polygons?.length) continue;
                const rings = backendPolygonsToRings(gen.polygons);
                const inst = createSvgShape(container, rings);
                (inst.node as SVGElement).classList.add('module-shape');
                createShapes(new MouseEvent('click'), [{
                    shapeInstance: inst, shapeClass: 'module-shape', id: sm.module_id, label: sm.label,
                    origin: { type: 'module', module: chainNodeToShapeModule(sm.chain_node), chainNode: sm.chain_node },
                }], 'action', newLayerId);
            } catch { /* same reasoning as smart shapes/lattices above -- one bad module shouldn't abort the rest of the project load */ }
        }

        // The rest of what a shape carried (style, flags, timestamps, hide/lock): one patch over everything restored into this layer.
        const extrasById: Record<string, ShapeExtras> = {};
        for (const d of layer.dumb_shapes ?? []) if (d.extras) extrasById[d.shape_id] = d.extras;
        for (const d of layer.smart_shapes ?? []) if (d.extras) extrasById[d.shape_id] = d.extras;
        for (const d of layer.lattices ?? []) if (d.extras) extrasById[d.lattice_id] = d.extras;
        for (const d of layer.shape_modules ?? []) if (d.extras) extrasById[d.module_id] = d.extras;
        const ids = Object.keys(extrasById);
        if (ids.length > 0) {
            const hidden = ids.filter(id => extrasById[id].hidden);
            const unlocked = ids.filter(id => extrasById[id].unlocked);
            if (hidden.length) setHiddenShapeIds(prev => new Set([...prev, ...hidden]));
            if (unlocked.length) setUnlockedGroupIds(prev => new Set([...prev, ...unlocked]));
            setShapesPerLayer(prev => {
                const dict = prev[newLayerId];
                if (!dict) return prev;
                const next: ShapesDict = { ...dict };
                for (const id of ids) {
                    const rec = next[id];
                    if (!rec) continue;
                    const ex = extrasById[id];
                    if (ex.styleOverride) {
                        applyShapeStyleOverride(rec.shapeInstance.node as SVGElement, ex.styleOverride, !!rec.groupColorRule, rec.shapeInstance.isLine);
                    }
                    next[id] = {
                        ...rec,
                        ...(ex.styleOverride ? { styleOverride: ex.styleOverride } : {}),
                        ...(ex.isBackground ? { isBackground: true } : {}),
                        ...(ex.createdAt ? { createdAt: ex.createdAt } : {}),
                        ...(ex.updatedAt ? { updatedAt: ex.updatedAt } : {}),
                        ...(ex.groupColorRuleLevels ? { groupColorRuleLevels: ex.groupColorRuleLevels } : {}),
                        ...(ex.skeleton ? { skeleton: ex.skeleton } : {}),
                    };
                }
                return { ...prev, [newLayerId]: next };
            });
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- same stable-closure reasoning as openProjectFromBackend itself
    }, []);

    // One open at a time: a second one started while the first is still adding its layers (the reset + layer loop awaits several times) would reset the canvas
    // in the middle of the first and both would add their layers, which is how a project ended up with dozens of duplicated shape layers once saved again.
    const openingProjectRef = useRef(false);
    const openProjectFromBackend = useCallback(async (projectId: string, options?: { askVersion?: boolean }) => {
        if (openingProjectRef.current) return;
        openingProjectRef.current = true;
        try {
            const res = await fetch(`/api/projects/${projectId}`);
            let data = await res.json();
            if (!res.ok || data.error) { useEditorStore.getState().setApiError(`Open failed: ${data.error ?? res.status}`); return; }
            // An autosave newer than the manual save: ask which to open (both are kept either way; Cancel opens nothing).
            const autosave = data.autosave as { saved_at: string } | null | undefined;
            const manualAt: string = data.project?.updated_at ?? '';
            if (autosave && autosave.saved_at > manualAt && options?.askVersion !== false) {
                const choice = await new Promise<'manual' | 'autosave' | null>(resolve => {
                    useEditorStore.getState().setVersionPrompt({
                        projectName: data.project?.name ?? DEFAULT_PROJECT_NAME, manualAt, autosaveAt: autosave.saved_at,
                        resolve: c => { useEditorStore.getState().setVersionPrompt(null); resolve(c); },
                    });
                });
                if (choice === null) return;
                if (choice === 'autosave') {
                    const res2 = await fetch(`/api/projects/${projectId}/autosave`);
                    const data2 = await res2.json();
                    if (!res2.ok || data2.error) { useEditorStore.getState().setApiError(`Open failed: ${data2.error ?? res2.status}`); return; }
                    data = data2;
                }
            }

            const resetDefaultLayerId = resetCanvasForNewOrOpenProject();
            // Let the reset's setUniLayers commit before adding layers on top of it.
            await new Promise(r => setTimeout(r, 0));
            // Channels must be restored before smart-shape reload (also sent in the request body to avoid a race).
            useEditorStore.getState().setChannels(data.channels ?? {});
            // Older projects predate palettes.
            useEditorStore.getState().setPaletteColors(data.project?.props?.paletteColors ?? []);
            const projectProps = (data.project?.props ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
            if (projectProps.colorFillConfig) useEditorStore.getState().setColorFillConfig(projectProps.colorFillConfig);
            useEditorStore.getState().setCustomBrushTips(Array.isArray(projectProps.brushTips) ? projectProps.brushTips : []);
            if (typeof projectProps.colorFillStickyMode === 'boolean') useEditorStore.getState().setColorFillStickyMode(projectProps.colorFillStickyMode);
            // The 3D scenes saved with the project; a project without any starts with one empty scene.
            const scenes = parseScenesPayload(projectProps.scenes3d);
            if (scenes) useScene3DStore.getState().loadScenes(scenes.scenes, scenes.activeId);
            else useScene3DStore.getState().resetScene();

            let firstRealLayerId: string | null = null;
            const seenLayerIds = new Set<string>();
            for (const layer of data.layers ?? []) {
                if (seenLayerIds.has(layer.id)) continue; // a saved project that already carries the same layer twice loads it once
                seenLayerIds.add(layer.id);
                if (layer.kind === 'height-map') {
                    const newLayerId = uniAddHeightMapLayer(layer.id);
                    if (firstRealLayerId === null) firstRealLayerId = newLayerId;
                    const p = layer.props ?? {};
                    uniUpdateLayerProps(newLayerId, {
                        name: layer.name, visible: layer.visible,
                        layers: p.layers ?? [], bounds: p.bounds ?? { minX: -2000, minY: -2000, maxX: 2000, maxY: 2000 },
                        previewImage: p.previewImage ?? null, blendMode: p.blendMode ?? 'override',
                    } as Partial<HeightMapLayerMeta>);
                    continue;
                }

                if (layer.kind === 'image') {
                    const newLayerId = uniAddImageLayer(layer.id);
                    if (firstRealLayerId === null) firstRealLayerId = newLayerId;
                    const p = layer.props ?? {};
                    uniUpdateLayerProps(newLayerId, {
                        name: layer.name, visible: layer.visible, opacity: layer.opacity,
                        svgX: p.svgX, svgY: p.svgY, svgW: p.svgW, svgH: p.svgH, rotation: p.rotation,
                        dataUrl: p.dataUrl ?? null,
                        ...(p.skewX !== undefined ? { skewX: p.skewX } : {}), ...(p.skewY !== undefined ? { skewY: p.skewY } : {}),
                        ...(p.type ? { type: p.type } : {}),
                        ...(p.detailMapOverall !== undefined ? { detailMapOverall: p.detailMapOverall } : {}),
                        ...(p.detailMapBlur ? { detailMapBlur: p.detailMapBlur } : {}),
                        ...(p.detailMapMinArea ? { detailMapMinArea: p.detailMapMinArea } : {}),
                        ...(p.detailMapSimplify ? { detailMapSimplify: p.detailMapSimplify } : {}),
                        ...(p.detailMapVisible !== undefined ? { detailMapVisible: p.detailMapVisible } : {}),
                        ...(p.detailMapOpacity !== undefined ? { detailMapOpacity: p.detailMapOpacity } : {}),
                    });
                    if (p.dataUrl) {
                        const img = new Image();
                        img.onload = () => {
                            const c = document.createElement('canvas');
                            c.width = img.naturalWidth; c.height = img.naturalHeight;
                            c.getContext('2d')!.drawImage(img, 0, 0);
                            const pixels = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
                            uniUpdateLayerProps(newLayerId, { pixels });
                        };
                        img.src = p.dataUrl;
                    }
                    continue;
                }

                if (layer.kind === 'font') {
                    const newLayerId = uniAddFontLayer(layer.id);
                    if (firstRealLayerId === null) firstRealLayerId = newLayerId;
                    const p = layer.props ?? {};
                    uniUpdateLayerProps(newLayerId, {
                        name: layer.name, visible: layer.visible,
                        linkedInputLayerIds: p.linkedInputLayerIds ?? [],
                        baseFont: p.baseFont ?? null,
                        globalParameters: p.globalParameters,
                        randomSeed: p.randomSeed ?? 1,
                        pairRules: p.pairRules ?? {},
                        glyphs: p.glyphs ?? {},
                        ...(p.styleFallback ? { styleFallback: p.styleFallback } : {}),
                        ...(p.selectedUnicode !== undefined ? { selectedUnicode: p.selectedUnicode } : {}),
                    } as Partial<FontLayerMeta>);
                    const container = getOrCreateShapeLayerGroup(newLayerId);
                    await restoreShapesIntoLayer(layer, newLayerId, container, data.channels ?? {}, data.layers ?? []);
                    // Watermarks/advanceWidths aren't saved; re-fetch for online presets only (uploaded
                    // files can't be recovered). Fire-and-forget so a slow fetch doesn't block the load.
                    const matchingPreset = p.baseFont ? FONT_PRESETS.find(f => f.label === p.baseFont.sourceFamilyName) : undefined;
                    if (matchingPreset) {
                        void (async () => {
                            try {
                                const font = await loadBaseFontFromUrl(matchingPreset.url);
                                const { watermarks, advanceWidths } = buildDefaultGlyphSet(font);
                                uniUpdateLayerProps(newLayerId, { watermarks, advanceWidths } as Partial<FontLayerMeta>);
                            } catch { /* best-effort -- glyphs with a drawn variant are unaffected either way */ }
                        })();
                    }
                    continue;
                }

                const newLayerId = uniAddShapesLayer(layer.id);
                if (firstRealLayerId === null) firstRealLayerId = newLayerId;
                uniUpdateLayerProps(newLayerId, {
                    name: layer.name, visible: layer.visible, opacity: layer.opacity,
                    color: layer.props?.color ?? null,
                    edgeColor: layer.props?.edgeColor ?? null,
                    fillColorMode: layer.props?.fillColorMode ?? undefined,
                    edgeColorMode: layer.props?.edgeColorMode ?? undefined,
                    backgroundColor: layer.props?.backgroundColor ?? null,
                    backgroundColorEnabled: layer.props?.backgroundColorEnabled ?? undefined,
                    showBorders: layer.props?.showBorders ?? undefined,
                });
                const container = getOrCreateShapeLayerGroup(newLayerId);
                await restoreShapesIntoLayer(layer, newLayerId, container, data.channels ?? {}, data.layers ?? []);
            }

            // Remove the reset's placeholder layer, unless the project had none of its own.
            if (firstRealLayerId !== null) uniRemoveLayer(resetDefaultLayerId);

            useEditorStore.getState().setCurrentProject(projectId, data.project?.name ?? DEFAULT_PROJECT_NAME);
            // What was just opened counts as clean (once the restored layers have landed).
            setTimeout(() => { cleanSigRef.current = currentSig(); }, 800);
            // Pick up where it was left: the active layer, and the view (zoom + centre). Only a project saved before the view was
            // stored falls back to fitting the shapes.
            const layerIds = new Set<string>((data.layers ?? []).map((l: { id: string }) => l.id));
            if (typeof projectProps.activeLayerId === 'string' && layerIds.has(projectProps.activeLayerId)) uniSetActive(projectProps.activeLayerId);
            const view = projectProps.view as { zoom?: number; cx?: number; cy?: number } | undefined;
            if (view && [view.zoom, view.cx, view.cy].every(Number.isFinite)) {
                useEditorStore.getState().setZoom(view.zoom as number);
                useEditorStore.getState().setViewBoxCenter({ x: view.cx as number, y: view.cy as number });
            } else {
                // Deferred a tick so restored shapes are flushed before fitToShapes reads them.
                setTimeout(() => fitToShapesRef?.current?.(), 0);
            }
        } catch (e) {
            useEditorStore.getState().setApiError(`Open failed: ${String(e)}`);
        } finally {
            openingProjectRef.current = false;
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [resetCanvasForNewOrOpenProject, currentSig]);

    // Registers New/Open/Save/Save-As into the store's fileMenuHandlers for App.tsx's File menu.
    useEffect(() => {
        useEditorStore.getState().setFileMenuHandlers({
            onNew: (name, props) => {
                resetCanvasForNewOrOpenProject();
                // The 3D scene belongs to the project too: a new one starts empty instead of keeping (and saving) the previous project's objects.
                useScene3DStore.getState().resetScene();
                const newId = crypto.randomUUID();
                useEditorStore.getState().setCurrentProject(newId, name);
                setTimeout(() => { cleanSigRef.current = currentSig(); }, 300);
                // The reset's React state updates aren't visible yet; saving immediately would save
                // the PREVIOUS project's layers under the new id. Defer a tick.
                if (props) void (async () => {
                    await new Promise(r => setTimeout(r, 0));
                    await saveProjectToBackend(name, newId, props);
                })();
            },
            onOpen: (projectId, options) => { void openProjectFromBackend(projectId, options); },
            onSave: () => {
                const { currentProjectId, currentProjectName } = useEditorStore.getState();
                void saveProjectToBackend(currentProjectName, currentProjectId ?? undefined);
            },
            onSaveAs: (name) => { void saveProjectToBackend(name, crypto.randomUUID()); },
        });
        return () => useEditorStore.getState().setFileMenuHandlers(null);
    }, [resetCanvasForNewOrOpenProject, openProjectFromBackend, saveProjectToBackend]);

    // ---- Autosave: once a minute, but only when the user is idle and the last action changed since the last save/autosave/open.
    // It writes the project's autosave (/api/projects/<id>/autosave), never the manual version; a manual save deletes it again.
    const lastInputAtRef = useRef(Date.now());
    const pointerDownRef = useRef(false);
    const autosaveRunningRef = useRef(false);
    const lastAutosaveAtRef = useRef(Date.now());
    useEffect(() => {
        const touch = () => { lastInputAtRef.current = Date.now(); };
        const down = () => { pointerDownRef.current = true; touch(); };
        const up = () => { pointerDownRef.current = false; touch(); };
        window.addEventListener('pointerdown', down, true);
        window.addEventListener('pointerup', up, true);
        window.addEventListener('pointercancel', up, true);
        window.addEventListener('pointermove', touch, true);
        window.addEventListener('keydown', touch, true);
        window.addEventListener('wheel', touch, { capture: true, passive: true });
        cleanSigRef.current = cleanSigRef.current ?? currentSig();
        const AUTOSAVE_EVERY_MS = 60_000, IDLE_MS = 2_000;
        const run = async () => {
            if (autosaveRunningRef.current) return;
            const { currentProjectId, currentProjectName } = useEditorStore.getState();
            if (!currentProjectId) return;
            const sig = currentSig();
            if (sameSig(sig, cleanSigRef.current)) return; // nothing changed since the last save
            autosaveRunningRef.current = true;
            lastAutosaveAtRef.current = Date.now();
            try {
                const snapshot = await buildSnapshotWithScene(currentProjectId, currentProjectName);
                const res = await fetch(`/api/projects/${currentProjectId}/autosave`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot),
                });
                if (res.ok) cleanSigRef.current = sig;
            } catch { /* best effort: the next minute tries again */ } finally {
                autosaveRunningRef.current = false;
            }
        };
        // Checked every second: due (a minute since the last attempt) and idle (no pointer button held, no input for 2 s).
        const poll = window.setInterval(() => {
            if (Date.now() - lastAutosaveAtRef.current < AUTOSAVE_EVERY_MS) return;
            if (pointerDownRef.current || Date.now() - lastInputAtRef.current < IDLE_MS) return;
            if (autosaveRunningRef.current || sameSig(currentSig(), cleanSigRef.current)) return; // nothing to save: look again next second
            if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => { void run(); }, { timeout: 2000 });
            else void run();
        }, 1000);
        return () => {
            window.clearInterval(poll);
            window.removeEventListener('pointerdown', down, true);
            window.removeEventListener('pointerup', up, true);
            window.removeEventListener('pointercancel', up, true);
            window.removeEventListener('pointermove', touch, true);
            window.removeEventListener('keydown', touch, true);
            window.removeEventListener('wheel', touch, true);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the handlers read everything live through refs/getState
    }, [buildSnapshotWithScene, currentSig]);

    return { buildProjectSnapshot, saveProjectToBackend, resetCanvasForNewOrOpenProject, restoreShapesIntoLayer, openProjectFromBackend };
}
