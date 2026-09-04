import { useCallback } from 'react';
import type { RefObject } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import { prepareArgsForApi } from '../../../parameterHelpers';
import { collectChainNodeLeafIds, chainNodeToShapeModule } from '../../../shapeModule';
import { createSvgShape, backendPolygonsToRings, createSvgColorGroupedShape, groupRingsByColor } from '../VectorShape/svg_shape';
import { FONT_PRESETS } from '../../../fontPresets';
import { loadBaseFontFromUrl, buildDefaultGlyphSet } from '../../P_FontCreator/loadBaseFont';
import type { FontLayerMeta, UnifiedLayer } from '../LayerList/useUnifiedLayers';
import type {
    ShapeRecord, ShapesDict, ShapeRings, ShapeObjItem, OriginType, ChainNodeData, GroupColorRule,
} from '../../../types';

export interface UseProjectPersistenceArgs {
    // uniLayersRef mirrors useUnifiedLayers' own `layers` state so buildProjectSnapshot always
    // reads the CURRENT layers at call time (see the ref's own comment in P_Shapes.tsx for the
    // live-reproduced stale-closure bug this fixes), not whatever was current when this
    // useCallback closure was created.
    uniLayersRef: RefObject<UnifiedLayer[]>;
    setShapesPerLayer: (value: Record<string, ShapesDict> | ((prev: Record<string, ShapesDict>) => Record<string, ShapesDict>)) => void;
    setUniLayers: (layers: UnifiedLayer[]) => void;
    uniSetActive: (id: string) => void;
    uniAddImageLayer: () => string;
    uniAddFontLayer: () => string;
    uniAddShapesLayer: () => string;
    uniRemoveLayer: (id: string) => void;
    uniUpdateLayerProps: (id: string, props: Partial<UnifiedLayer>) => void;
    setSelectedShapeIds: (ids: never[]) => void;
    // getActiveContainer/drawInstance-derived — untyped svg.js instance, matching svg_shape.ts's
    // own established convention.
    getOrCreateShapeLayerGroup: (layerId: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    createShapes: (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType?: OriginType, layerId?: string, allowAutoMerge?: boolean) => void;
    handleInsertLatticeAsDumbShapes: (
        polygons: number[][][][], latticeName: string, centerOnly: boolean,
        cellPositions?: [number, number, number][], targetLayerId?: string,
        args?: Record<string, unknown>, forcedId?: string,
    ) => void;
    /** ROADMAP: "when opening a project it should auto zoom to fit all shapes" -- optional so
     *  callers that don't care about this (e.g. a future headless/test use of this hook) aren't
     *  forced to supply it. Read via a ref (same reasoning as every other *Ref arg in this file --
     *  P_Shapes.tsx re-assigns `.current` every render) so this hook's own `useCallback` closures
     *  don't go stale. */
    fitToShapesRef?: RefObject<((explicitIds?: string[]) => void) | undefined>;
}

/** Whole-project save/load (ROADMAP_DATABASE.md's File-menu ask: "everything on canvas" --
 *  layers, dumb shapes, smart shapes, lattices, image layers). Registered into
 *  useEditorStore's fileMenuHandlers slot by P_Shapes.tsx so the top-nav File menu (App.tsx,
 *  which has no access to this component's local state) can trigger these without prop-drilling
 *  through the 3 simultaneously-mounted pages.
 *
 *  Scope cut, honestly flagged rather than silently guessed at: shape_modules (operation-chain
 *  shapes) and text/line-origin shapes are saved/reloaded as baked-geometry dumb shapes only --
 *  their own recipe (origin.type 'module'/'text'/'line') is NOT round-tripped, only their
 *  current rings. Reconstructing a ShapeModuleData tree or a font/text recipe through this same
 *  path is real additional work (the backend's shape_modules table exists per §1.3, but mapping
 *  ShapeModuleData's recursive shape/args/kwargs into shape_ref_json/skeleton_ref_json/
 *  dependencies edges correctly needs its own pass, not something to get wrong here). Smart
 *  shapes and Lattice-tab insertions DO round-trip their full recipe (regenerated via the same
 *  /api/load-interface/*\/generate calls Re-roll and the Lattice tab already use), since those
 *  origin types are simple func+args with no nested structure.
 *
 *  Extracted verbatim from P_Shapes.tsx (ROADMAP's "continue the P_Shapes refactor" ask) as its
 *  own `Project` category -- unlike most existing categories this isn't a shape-editing concern
 *  at all, but its own self-contained feature (mirrors `useFontCreator.ts`'s precedent of a
 *  whole feature's logic pulled out in one pass). */
export function useProjectPersistence(args: UseProjectPersistenceArgs) {
    const {
        uniLayersRef, setShapesPerLayer, setUniLayers, uniSetActive,
        uniAddImageLayer, uniAddFontLayer, uniAddShapesLayer, uniRemoveLayer, uniUpdateLayerProps,
        setSelectedShapeIds, getOrCreateShapeLayerGroup, createShapes, handleInsertLatticeAsDumbShapes,
        fitToShapesRef,
    } = args;

    const buildProjectSnapshot = useCallback((projectId: string, name: string, props?: Record<string, unknown>) => {
        // Read via refs/getState(), NOT the closed-over uniLayers/shapesPerLayer params -- this
        // function is wrapped in useCallback, so its closure freezes at creation time; a caller
        // that waits before invoking it (e.g. onNew, deliberately deferring past a canvas reset)
        // still needs to see whatever the CURRENT state is at call time, not what it was when
        // this particular closure instance was created. See uniLayersRef's own comment for the
        // live-reproduced bug this fixes.
        const currentLayers = uniLayersRef.current;
        const currentShapesPerLayer = useEditorStore.getState().shapesPerLayer;
        // Flat id -> record map across ALL layers, for resolving a module chain's leaf
        // references (which can point at a shape on a DIFFERENT layer than the module itself).
        const allShapesById: Record<string, ShapeRecord> = {};
        for (const dict of Object.values(currentShapesPerLayer)) Object.assign(allShapesById, dict);

        // A leaf reference resolves to a real regeneratable recipe only for a smart-shape leaf
        // (matching /api/chain/execute's own _resolve_leaf, which only special-cases
        // origin.type==='smart' -- a module/lattice/dumb/text/line leaf falls back to its current
        // baked geometry, same documented scope cut as everything else here).
        const resolveLeafShape = (id: string): { geom: unknown } | { origin: unknown } | null => {
            const rec = allShapesById[id];
            if (!rec) return null;
            if (rec.origin?.type === 'smart') {
                return { origin: { type: 'smart', shapeName: rec.origin.shapeName, args: prepareArgsForApi(rec.origin.args) } };
            }
            return { geom: rec.shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) };
        };

        // Extracted from the 'shapes' branch below so a font layer's OWN drawn glyph geometry
        // (it has its own shapesPerLayer bucket, exactly like a shapes layer -- every "use default
        // glyph"/drawn-stroke/imported shape lands there) can be serialized the SAME way, instead
        // of being silently dropped. ROADMAP item 7 bug found while investigating "reload
        // fidelity": buildProjectSnapshot's `kind === 'font'` branch returned only glyph/grid
        // METADATA (glyphs[].variants[].module.shapes is just a list of ids) and never actually
        // serialized the geometry those ids point to -- a reload would restore the data model with
        // ids referencing nothing, leaving every glyph empty.
        const classifyLayerShapes = (layerShapes: ShapesDict) => {
            const dumbShapesOut: Array<{ shape_id: string; rings: unknown; label?: string; style_override?: unknown }> = [];
            const smartShapesOut: Array<{
                shape_id: string; func: string; args: unknown; label?: string;
                group_color_rule?: unknown; resolved_colors?: Record<string, string>;
            }> = [];
            const latticesOut: Array<{ lattice_id: string; func: string; args: unknown; label?: string; center_only?: boolean }> = [];
            const shapeModulesOut: Array<{ module_id: string; label?: string; chain_node: unknown; leaf_shapes: Record<string, unknown> }> = [];
            for (const [id, rec] of Object.entries(layerShapes)) {
                if (rec.origin?.type === 'smart') {
                    // Phase 5: a grouped smart shape's color rule + last-resolved snapshot ride
                    // through this SAME save path -- persisted alongside the shape's own args
                    // rather than kept in frontend memory only, so a dangling per-key reference
                    // degrades to "last known color" on reload instead of blank/error.
                    smartShapesOut.push({
                        shape_id: id, func: rec.origin.shapeName, args: prepareArgsForApi(rec.origin.args), label: rec.label,
                        group_color_rule: rec.groupColorRule, resolved_colors: rec.resolvedColors,
                    });
                } else if (rec.origin?.type === 'lattice') {
                    latticesOut.push({ lattice_id: id, func: rec.origin.latticeElementType, args: prepareArgsForApi(rec.origin.args), label: rec.label, center_only: rec.origin.centerOnly });
                } else if (rec.origin?.type === 'module') {
                    // Full recipe (ROADMAP_DATABASE.md ask: module chains can depend on other
                    // smart/dumb/module shapes, referenced from multiple input fields). chainNode
                    // is already fully self-contained recursively (see collectChainNodeLeafIds'
                    // own comment) -- only its externally-referenced leaf ids need resolving here.
                    const leafIds = collectChainNodeLeafIds(rec.origin.chainNode);
                    const leafShapes: Record<string, unknown> = {};
                    for (const leafId of leafIds) {
                        const resolved = resolveLeafShape(leafId);
                        if (resolved) leafShapes[leafId] = resolved;
                    }
                    shapeModulesOut.push({ module_id: id, label: rec.label, chain_node: rec.origin.chainNode, leaf_shapes: leafShapes });
                } else {
                    // Dumb shape, or a text/line origin -- baked-geometry fallback per the scope
                    // cut noted above (module origins are handled above, not here, as of this fix).
                    dumbShapesOut.push({ shape_id: id, rings: rec.shapeInstance.rings, label: rec.label, style_override: rec.styleOverride });
                }
            }
            return { dumb_shapes: dumbShapesOut, smart_shapes: smartShapesOut, lattices: latticesOut, shape_modules: shapeModulesOut };
        };

        const layersPayload = currentLayers.map((layer, position) => {
            if (layer.kind === 'image') {
                const { svgX, svgY, svgW, svgH, rotation, dataUrl } = layer;
                return {
                    layer_id: layer.id, kind: 'image' as const, name: layer.name, position,
                    visible: layer.visible, opacity: layer.opacity,
                    props: { svgX, svgY, svgW, svgH, rotation, dataUrl },
                };
            }
            if (layer.kind === 'font') {
                // Font save scope = the font layer's own glyph/grid data AND its own drawn shape
                // geometry (classifyLayerShapes, same as an ordinary shapes layer) PLUS every
                // shape on every currently-linked input layer, whole-layer (not just referenced
                // leaves) -- "what's linked is what's saved" (FONT_CREATOR.md discussion). Linked
                // layers still ALSO get serialized as their own ordinary 'shapes' entries by this
                // same .map() (they're regular layers in `currentLayers`), so this doesn't
                // duplicate shape geometry -- it only records which layer ids belong to this font.
                const { linkedInputLayerIds, baseFont, globalParameters, randomSeed, pairRules, glyphs } = layer;
                return {
                    layer_id: layer.id, kind: 'font' as const, name: layer.name, position,
                    visible: layer.visible, opacity: 1,
                    props: { linkedInputLayerIds, baseFont, globalParameters, randomSeed, pairRules, glyphs },
                    ...classifyLayerShapes(currentShapesPerLayer[layer.id] ?? {}),
                };
            }
            return {
                layer_id: layer.id, kind: 'shapes' as const, name: layer.name, position,
                visible: layer.visible, opacity: layer.opacity,
                // ROADMAP 45: edgeColor/colorPriority/backgroundColor round-trip alongside `color`
                // now (previously only `color` was persisted -- a pre-existing gap this pass closes).
                props: {
                    color: layer.color, edgeColor: layer.edgeColor ?? null,
                    colorPriority: layer.colorPriority ?? null,
                    backgroundColor: layer.backgroundColor ?? null,
                },
                ...classifyLayerShapes(currentShapesPerLayer[layer.id] ?? {}),
            };
        });
        return {
            project_id: projectId, name,
            // paletteColors rides in the project's own generic `props` JSON bag (persistence.py's
            // `projects.props_json`, same "no new DB table needed" bag Font Creator's per-layer
            // FontLayerMeta uses at the layer level) rather than as a sibling top-level key --
            // save_project_snapshot only persists whatever's under `props`, so a stray sibling key
            // here would silently never reach the DB. Spread AFTER the caller-supplied `props` so
            // this always wins/round-trips regardless of what (if anything) the caller passed.
            props: { ...(props ?? {}), paletteColors: useEditorStore.getState().paletteColors },
            layers: layersPayload,
            channels: useEditorStore.getState().channels,
        };
    }, [uniLayersRef]);

    const saveProjectToBackend = useCallback(async (name: string, projectIdOverride?: string, props?: Record<string, unknown>) => {
        const projectId = projectIdOverride ?? useEditorStore.getState().currentProjectId ?? crypto.randomUUID();
        const snapshot = buildProjectSnapshot(projectId, name, props);
        try {
            const res = await fetch('/api/projects/save', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot),
            });
            const data = await res.json();
            if (!res.ok || data.error) { useEditorStore.getState().setApiError(`Save failed: ${data.error ?? res.status}`); return; }
            useEditorStore.getState().setCurrentProject(projectId, name);
        } catch (e) {
            useEditorStore.getState().setApiError(`Save failed: ${String(e)}`);
        }
    }, [buildProjectSnapshot]);

    // Hard reset for New Project / before loading an Open'd project -- NOT undoable (unlike
    // clearAll, which only clears the active layer's shapes and stays on the undo stack). Resets
    // straight through useUnifiedLayers' own setLayers/setActiveId (bypassing its ADD/REMOVE
    // undo-action bookkeeping entirely) since "start fresh" shouldn't be Ctrl+Z-able back into
    // the previous project's state.
    const resetCanvasForNewOrOpenProject = useCallback(() => {
        Object.values(useEditorStore.getState().shapesPerLayer).forEach(dict => Object.values(dict).forEach(rec => rec.shapeInstance.hide()));
        setShapesPerLayer(() => ({}));
        useEditorStore.getState().setUndoStack([]);
        useEditorStore.getState().setRedoStack([]);
        useEditorStore.getState().setChannels({});
        useEditorStore.getState().setPaletteColors([]);
        setSelectedShapeIds([]);
        const freshShapesLayer = { kind: 'shapes' as const, id: `layer_${Date.now()}`, name: 'Shapes Layer 1', visible: true, collapsed: false, color: null, opacity: 1 };
        setUniLayers([freshShapesLayer]);
        uniSetActive(freshShapesLayer.id);
        return freshShapesLayer.id;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, []);

    // Extracted from openProjectFromBackend so a font layer's own shape bucket (ROADMAP item 7
    // fix) can be restored through the EXACT same dumb/smart/lattice/module logic as an ordinary
    // shapes layer, instead of a second, drift-prone copy. Every insertion reuses the ORIGINAL id
    // it was saved under (shape_id/lattice_id/module_id) -- a shape_module's saved chain_node/
    // leaf_shapes reference these leaves BY ID, and generating new ids on reload would silently
    // dangle any such reference. Each of the four loops is independently try/caught -- one
    // malformed row must not abort the rest of this layer's shapes (confirmed live, previously an
    // uncaught throw silently skipped every layer and shape after the bad one).
    const restoreShapesIntoLayer = useCallback(async (
        layer: { dumb_shapes?: Array<{ shape_id: string; rings: ShapeRings; label?: string; style_override?: unknown }>;
            smart_shapes?: Array<{
                shape_id: string; func: string; args: Record<string, unknown>; label?: string;
                group_color_rule?: unknown; resolved_colors?: Record<string, string>;
            }>;
            lattices?: Array<{ lattice_id: string; func: string; args: Record<string, unknown>; label?: string; center_only?: boolean }>;
            shape_modules?: Array<{ module_id: string; label?: string; chain_node: ChainNodeData; leaf_shapes?: Record<string, unknown> }> },
        newLayerId: string,
        container: ReturnType<typeof getOrCreateShapeLayerGroup>,
        channels: Record<string, unknown> = {},
    ) => {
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
                        shape_name: ss.func, args: ss.args, channels,
                        group_color_rule: ss.group_color_rule,
                        previous_resolved_colors: ss.resolved_colors ?? {},
                    }),
                });
                const gen = await res2.json();
                if (!res2.ok || gen.error || !gen.polygons?.length) continue;
                const rings = backendPolygonsToRings(gen.polygons);
                // Phase 5: a shape saved with a group color rule renders through the same
                // color-grouped path (one <path> per distinct resolved color) it would after a
                // live `applyGroupColorRule` call -- reload must reproduce the same rendering, not
                // just the same geometry.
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
                }], 'action', newLayerId);
            } catch { /* one bad smart shape shouldn't abort the rest of the project load */ }
        }

        for (const lat of layer.lattices ?? []) {
            try {
                const res3 = await fetch('/api/load-interface/lattice-elements/generate', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: lat.func, args: lat.args }),
                });
                const gen = await res3.json();
                if (!res3.ok || gen.error || !gen.polygons?.length) continue;
                // Reuses the exact same insertion path the Lattice tab's own "Insert
                // Lattice"/"Insert Center Element" buttons go through (not a hand-rolled
                // duplicate) -- this is what gets the "Background Lattice" treatment right:
                // latticeCellPositionsByShapeIdRef/latticeSymmetryByShapeIdRef populated for
                // cell-picking/bind-to-cell, matching how a fresh Lattice-tab insertion behaves,
                // not just a generic dumb shape that happens to look like one.
                handleInsertLatticeAsDumbShapes(
                    gen.polygons, lat.func, !!lat.center_only, gen.cell_positions,
                    newLayerId, lat.args, lat.lattice_id,
                );
            } catch { /* same reasoning as smart shapes above */ }
        }

        for (const sm of layer.shape_modules ?? []) {
            if (!sm.chain_node) continue; // saved without a recipe (older row, or a scope-cut origin) -- nothing to rebuild
            try {
                const res4 = await fetch('/api/chain/execute', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ chain: sm.chain_node, shapes: sm.leaf_shapes ?? {} }),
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- same stable-closure reasoning as openProjectFromBackend itself
    }, []);

    const openProjectFromBackend = useCallback(async (projectId: string) => {
        try {
            const res = await fetch(`/api/projects/${projectId}`);
            const data = await res.json();
            if (!res.ok || data.error) { useEditorStore.getState().setApiError(`Open failed: ${data.error ?? res.status}`); return; }

            const resetDefaultLayerId = resetCanvasForNewOrOpenProject();
            // Wait a tick so the fresh single default layer from the reset above is actually
            // committed before we start adding the loaded project's own layers on top of it --
            // otherwise addShapesLayer/addImageLayer below could race the reset's setUniLayers.
            await new Promise(r => setTimeout(r, 0));
            // Restore channels BEFORE any smart-shape reload below -- a channel-bound shape's
            // reload request needs the registry already populated (also sent explicitly in that
            // request's own body, since this store write and the fetch below could otherwise race).
            useEditorStore.getState().setChannels(data.channels ?? {});
            // Default to [] for older saved projects that predate the palette feature -- no
            // migration needed, only test projects exist right now (confirmed). Lives in the
            // project's own props bag (see buildProjectSnapshot's matching comment).
            useEditorStore.getState().setPaletteColors(data.project?.props?.paletteColors ?? []);

            let firstRealLayerId: string | null = null;
            for (const layer of data.layers ?? []) {
                if (layer.kind === 'image') {
                    const newLayerId = uniAddImageLayer();
                    if (firstRealLayerId === null) firstRealLayerId = newLayerId;
                    const p = layer.props ?? {};
                    uniUpdateLayerProps(newLayerId, {
                        name: layer.name, visible: layer.visible, opacity: layer.opacity,
                        svgX: p.svgX, svgY: p.svgY, svgW: p.svgW, svgH: p.svgH, rotation: p.rotation,
                        dataUrl: p.dataUrl ?? null,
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
                    // ROADMAP item 7 fix: a font layer's OWN drawn glyph geometry lives in its own
                    // shapesPerLayer bucket exactly like a shapes layer (every "use default
                    // glyph"/drawn-stroke/imported shape lands there) -- previously this branch
                    // didn't exist at all, so a saved font layer silently fell through to the
                    // generic 'shapes' handling below (losing its FontLayerMeta entirely: glyphs,
                    // pairRules, baseFont, styleFallback, ...) AND its dumb/smart/module shapes
                    // were never even serialized in the first place (see buildProjectSnapshot's
                    // matching fix). Restores both halves: the ordinary shape geometry (via the
                    // same restoreShapesIntoLayer helper the 'shapes' branch uses below) and the
                    // font-specific metadata.
                    const newLayerId = uniAddFontLayer();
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
                    } as Partial<FontLayerMeta>);
                    const container = getOrCreateShapeLayerGroup(newLayerId);
                    await restoreShapesIntoLayer(layer, newLayerId, container, data.channels ?? {});
                    // Watermarks/advanceWidths (the base font's own traced outlines, used for the
                    // per-cell reference watermark + guide lines -- a reference underlay for EMPTY
                    // cells only, never a glyph's own real geometry) aren't part of the save
                    // payload -- they'd need re-fetching+re-tracing the same font file, not just
                    // replaying saved data. For an ONLINE preset this is recoverable: match
                    // `baseFont.sourceFamilyName` against `FONT_PRESETS` (same list the base-font
                    // picker itself offers) and silently re-fetch+re-trace in the background, same
                    // exact steps the picker's own "Load an open-source font" path already runs.
                    // A locally-uploaded font file still can't be recovered automatically -- there's
                    // no URL to refetch from, only the user re-selecting the same file. Fire-and-
                    // forget (not awaited in this loop) so a slow font fetch doesn't hold up
                    // restoring the rest of the project's layers.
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

                const newLayerId = uniAddShapesLayer();
                if (firstRealLayerId === null) firstRealLayerId = newLayerId;
                uniUpdateLayerProps(newLayerId, {
                    name: layer.name, visible: layer.visible, opacity: layer.opacity,
                    color: layer.props?.color ?? null,
                    edgeColor: layer.props?.edgeColor ?? null,
                    colorPriority: layer.props?.colorPriority ?? undefined,
                    backgroundColor: layer.props?.backgroundColor ?? null,
                });
                const container = getOrCreateShapeLayerGroup(newLayerId);
                await restoreShapesIntoLayer(layer, newLayerId, container);
            }

            // The reset above always leaves one placeholder "Shapes Layer 1" behind so the canvas
            // isn't ever briefly layer-less -- once the project's own real layers have been added
            // on top of it, that placeholder is a genuine orphan (an extra empty layer the user
            // never saved) and must be removed, not just outnumbered. Only if the project actually
            // had at least one layer of its own -- an empty project should keep the placeholder so
            // the canvas still has somewhere to draw.
            if (firstRealLayerId !== null) uniRemoveLayer(resetDefaultLayerId);

            useEditorStore.getState().setCurrentProject(projectId, data.project?.name ?? 'Untitled');
            // ROADMAP: "when opening a project it should auto zoom to fit all shapes". Deferred one
            // tick so React has actually flushed the shape-restoring state updates from the loop
            // above before `fitToShapes` reads `shapes` -- calling it synchronously here would see
            // whatever was current at the START of this function, not what was just restored.
            setTimeout(() => fitToShapesRef?.current?.(), 0);
        } catch (e) {
            useEditorStore.getState().setApiError(`Open failed: ${String(e)}`);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [resetCanvasForNewOrOpenProject]);

    return { buildProjectSnapshot, saveProjectToBackend, resetCanvasForNewOrOpenProject, restoreShapesIntoLayer, openProjectFromBackend };
}
