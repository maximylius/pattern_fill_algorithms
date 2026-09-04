import { useEffect } from 'react';
import type { ShapeLayerOption } from '../LatticePattern/CreatePatternPanel';
import type { UnifiedLayer, ShapesLayerMeta } from './useUnifiedLayers';
import { useLayerNamesRegistry } from '../../../stores/layerNamesRegistry';

/** Publishes {id, name} for every shapes layer into the tiny one-way `layerNamesRegistry` -- lets
 *  the (fully independent) 3D editor page show real layer names in its "import 2D layer" picker
 *  without either page's actual shape/undo state touching the other. See that store's own doc
 *  comment for why this exists instead of lifting layer metadata into useEditorStore. Extracted
 *  verbatim out of P_Shapes.tsx as part of the "pull inline state/handlers out into category
 *  folders" pass. */
export function useLayerNamesRegistryPublish(shapesLayerOptions: ShapeLayerOption[], uniLayers: UnifiedLayer[]) {
    useEffect(() => {
        useLayerNamesRegistry.getState().setLayers(shapesLayerOptions.map(l => {
            const layerMeta = uniLayers.find(u => u.id === l.id && u.kind === 'shapes') as ShapesLayerMeta | undefined;
            return { id: l.id, name: l.name, color: l.color, edgeColor: layerMeta?.edgeColor, backgroundColor: layerMeta?.backgroundColor };
        }));
    }, [shapesLayerOptions, uniLayers]);
}
