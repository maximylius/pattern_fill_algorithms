import { useMemo } from 'react';
import type { ShapesDict } from '../types';
import type { UnifiedLayer, ImageLayerEntry } from '../components/P_Shapes/LayerList/useUnifiedLayers';
import type { ShapeLayerOption, ImageLayerOption, PatternShapeEntry } from '../components/P_Shapes/LatticePattern/CreatePatternPanel';

/** Pure derived-data selectors for CreatePatternPanel/ChainModulesPanel/LatticeElementForm/
 *  UnifiedLayersPanel, all built from the same two inputs (`shapesPerLayer`, `uniLayers`).
 *  Extracted verbatim from `P_Shapes.tsx` (ROADMAP's ongoing P_Shapes-shrinking item) -- these
 *  seven `useMemo`s were sitting inline with no other coupling to `P_Shapes.tsx`'s own state
 *  besides the two inputs, and are consumed by three DIFFERENT category folders (LatticePattern,
 *  ChainModule, LayerList), so per this repo's own category-folder convention ("used well beyond
 *  one category, stays at shared top level") this lives in the shared `hooks/` folder, not
 *  inside any one of those three. */
export function useShapesDerivedData(shapesPerLayer: Record<string, ShapesDict>, uniLayers: UnifiedLayer[]) {
    /** All shapes across every shapes-layer, not just the currently-active one. CreatePatternPanel
     *  (lattice/face-element pickers) and ChainModulesPanel reference shapes by id regardless of
     *  which layer happens to be active for drawing — scoping shapeEntries/shapesDataForPattern to
     *  just the active layer meant switching to ANY other layer (a fresh empty shapes layer, an
     *  image layer, ...) made those panels silently look like the project had zero shapes. */
    const allShapesAcrossLayers = useMemo(
        () => Object.values(shapesPerLayer).flatMap(d => Object.values(d)),
        [shapesPerLayer]
    );

    /** How many shapes each shapes layer holds -- shown in UnifiedLayersPanel next to inactive
     *  shapes layers (roadmap ask: "when not active the shapes layer shall inform how many
     *  shapes it has"). `shapesPerLayer` only has entries for layers with >=1 shape ever added,
     *  so this is just its own per-layer object sizes, not derived from `uniLayers`. */
    const shapeCountByLayerId = useMemo(
        () => Object.fromEntries(Object.entries(shapesPerLayer).map(([id, dict]) => [id, Object.keys(dict).length])),
        [shapesPerLayer]
    );

    /** {id, label} pairs for CreatePatternPanel dropdowns */
    const shapeEntries = useMemo(
        () => allShapesAcrossLayers.map(s => ({ id: s.id, label: s.label ?? s.id })),
        [allShapesAcrossLayers]
    );

    /** Shapes layers for CreatePatternPanel output_layers dropdown */
    const shapesLayerOptions = useMemo<ShapeLayerOption[]>(
        () => uniLayers
            .filter(l => l.kind === 'shapes')
            .map(l => ({ id: l.id, name: l.name, color: (l as import('../components/P_Shapes/LayerList/useUnifiedLayers').ShapesLayerMeta).color })),
        [uniLayers]
    );

    /** Image layers (with pixel data) for CreatePatternPanel fit_colors selector */
    const imageLayerOptions = useMemo<ImageLayerOption[]>(
        () => uniLayers
            .filter((l): l is ImageLayerEntry => l.kind === 'image' && l.pixels != null)
            .map(l => ({
                id: l.id,
                name: l.name,
                svgX: l.svgX,
                svgY: l.svgY,
                svgW: l.svgW,
                svgH: l.svgH,
                imgW: l.pixels!.width,
                imgH: l.pixels!.height,
                dataUrl: l.dataUrl,
            })),
        [uniLayers]
    );

    /** Reduced shape data keyed by ID: origin params for smart/module, geom rings for simple */
    const shapesDataForPattern = useMemo(
        () => allShapesAcrossLayers.reduce((acc, s) => {
            if (s.origin?.type === 'smart' || s.origin?.type === 'module') {
                // A smart shape is regenerated from its recipe on the backend, at raw (origin-centred) coordinates: `center` (its live
                // bounding box centre) lets the backend put the result where the real shape is.
                let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                for (const { exterior } of s.shapeInstance.rings) for (const [x, y] of exterior) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
                acc[s.id] = { id: s.id, label: s.label ?? s.id, shapeClass: s.shapeClass, origin: s.origin, ...(isFinite(minX) ? { center: [(minX + maxX) / 2, (minY + maxY) / 2] as [number, number] } : {}) };
            } else {
                const geom = s.shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) as unknown as number[][][];
                acc[s.id] = { id: s.id, label: s.label ?? s.id, shapeClass: s.shapeClass, geom };
            }
            return acc;
        }, {} as Record<string, PatternShapeEntry>),
        [allShapesAcrossLayers]
    );

    const loadedShapeEntries = useMemo(
        () => allShapesAcrossLayers.map(s => ({ id: s.id, label: s.label ?? s.id, shapeClass: s.shapeClass })),
        [allShapesAcrossLayers]
    );

    return {
        allShapesAcrossLayers, shapeCountByLayerId, shapeEntries, shapesLayerOptions,
        imageLayerOptions, shapesDataForPattern, loadedShapeEntries,
    };
}
