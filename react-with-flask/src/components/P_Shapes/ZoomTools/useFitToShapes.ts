import { useEditorStore, DEFAULT_ZOOM } from '../../../stores/editorStore';
import { allExteriorPoints } from '../VectorShape/svg_shape';
import { getCellWorldBounds } from '../../P_FontCreator/glyphGridLayout';
import { DEFAULT_UNICODE_ORDER } from '../../P_FontCreator/glyphCharacterSet';
import type { FontLayerMeta, HeightMapLayerMeta, UnifiedLayer } from '../LayerList/useUnifiedLayers';
import type { SelectedShapeEntry, ShapesDict } from '../../../types';

export interface UseFitToShapesArgs {
    isFontMode: boolean;
    activeFontLayer: FontLayerMeta | null;
    /** Direct ask ("the fit to shapes button shall then center the screen on the height layer
     *  area"): takes priority over the ordinary shapes-bbox path below, same as the font-layer
     *  branch above it -- a height-map layer's `bounds` (also what `HeightMapInactiveOverlay.tsx`
     *  shades everything outside of, and what `SvgHeightMapLayers.tsx`'s own resolution math
     *  already treats as this layer's sampled extent) IS its "shapes", there's nothing else to
     *  fit to. */
    isHeightMapMode: boolean;
    activeHeightMapLayer: HeightMapLayerMeta | null;
    shapes: ShapesDict;
    selectedShapeIds: SelectedShapeEntry[];
    uniLayers: UnifiedLayer[];
}

/** Fits the zoom/viewBoxCenter to the current selection (or every visible shape, or a font
 *  layer's whole glyph grid, or resets to the store's own defaults when there's nothing to fit
 *  to) -- ROADMAP: "'fit to shapes' button seems not be working" (a separate bug, already fixed
 *  at its real call site) plus "if no shapes it shall zoom back to the default start position"
 *  and "in font layer... the whole glyph grid shall be in view". Extracted verbatim from
 *  `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item -- pick up opportunistically whenever a
 *  self-contained cluster is found). */
export function useFitToShapes(args: UseFitToShapesArgs) {
    const { isFontMode, activeFontLayer, isHeightMapMode, activeHeightMapLayer, shapes, selectedShapeIds, uniLayers } = args;

    return (explicitIds?: string[]) => {
        const { setZoom, setViewBoxCenter } = useEditorStore.getState();
        if (isHeightMapMode && activeHeightMapLayer) {
            const { minX, minY, maxX, maxY } = activeHeightMapLayer.bounds;
            const maxDim = Math.max(maxX - minX, maxY - minY, 1);
            setZoom(Math.min(9000 / maxDim, 10));
            setViewBoxCenter({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 });
            return;
        }
        // ROADMAP: "in font layer: 'fit to shapes' button shall consider the glyphs also when
        // they are not yet inserted (meaning the whole glyph grid shall be in view)" -- a font
        // layer's own glyphs live in a FIXED grid (glyphGridLayout.ts's CELL_SIZE-spaced cells,
        // one per DEFAULT_UNICODE_ORDER entry), independent of whether any glyph has actually been
        // drawn into a cell yet, so the grid's own bounds are computable analytically without
        // needing any inserted shapes at all -- takes priority over the ordinary shapes-bbox path
        // below (font layers don't otherwise have "shapes" in the `shapes` dict the way glyph
        // paths are drawn, so this branch is the ONLY meaningful fit-to-shapes behavior for one).
        if (isFontMode && activeFontLayer) {
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            for (const unicode of DEFAULT_UNICODE_ORDER) {
                const b = getCellWorldBounds(unicode);
                if (!b) continue;
                minX = Math.min(minX, b.minX); maxX = Math.max(maxX, b.maxX);
                minY = Math.min(minY, b.minY); maxY = Math.max(maxY, b.maxY);
            }
            if (minX === Infinity) { setZoom(DEFAULT_ZOOM); setViewBoxCenter({ x: 0, y: 0 }); return; }
            const maxDim = Math.max(maxX - minX, maxY - minY, 1);
            setZoom(Math.min(9000 / maxDim, 10));
            setViewBoxCenter({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 });
            return;
        }
        // ROADMAP: "if no shapes it shall zoom back to the default start position" -- this used to
        // silently no-op on an empty current layer, leaving whatever zoom/pan the user happened to
        // be at. `zoom`/`viewBoxCenter`'s own store defaults (editorStore.ts) ARE the app's actual
        // start position, so resetting to them here is the real fix, not a magic constant.
        if (Object.keys(shapes).length === 0) {
            setZoom(DEFAULT_ZOOM);
            setViewBoxCenter({ x: 0, y: 0 });
            return;
        }
        const selectedIds = (explicitIds ?? selectedShapeIds.map(([id]) => id)).filter(id => id in shapes);
        // ROADMAP: with nothing selected, fit only to shapes that are actually visible -- their
        // layer is visible AND the shape itself isn't hidden (an undo-pending delete uses the same
        // display:none convention `shapesPage.ts`'s test helper already keys off), not every shape
        // that merely still exists in the project.
        const visibleLayerIds = new Set(uniLayers.filter(l => l.visible).map(l => l.id));
        const targetShapes = selectedIds.length > 0
            ? selectedIds.map(id => shapes[id])
            : Object.values(shapes).filter(s =>
                (!s.layerId || visibleLayerIds.has(s.layerId)) &&
                (s.shapeInstance.node as SVGElement).style.display !== 'none');
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        targetShapes.forEach(shape => {
            allExteriorPoints(shape.shapeInstance.rings).forEach(([x, y]) => {
                minX = Math.min(minX, x);
                maxX = Math.max(maxX, x);
                minY = Math.min(minY, y);
                maxY = Math.max(maxY, y);
            });
        });
        if (minX === Infinity) {
            setZoom(DEFAULT_ZOOM);
            setViewBoxCenter({ x: 0, y: 0 });
            return;
        }
        const shapeW = maxX - minX;
        const shapeH = maxY - minY;
        const maxDim = Math.max(shapeW, shapeH, 1);
        const newZoom = Math.min(9000 / maxDim, 10);
        setZoom(newZoom);
        setViewBoxCenter({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 });
    };
}
