import { useEffect } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import { channelDependentShapeIds } from './channelDependents';

/** ROADMAP #41 dependency visualization -- toggles `.channel-dependent-highlight` (a distinct
 *  hatch, see svg_grid.tsx/index.css) on every shape whose args reference whichever channel is
 *  currently hovered in ChannelsPanel. Scoped to only this specific relationship (channel ->
 *  shape) for now, not the broader chain-module leaf-shape dependency graph discussed alongside
 *  it -- that's a separate, larger traversal (following ChainNodeData references by label
 *  rather than a flat channelId scan) not yet built.
 *
 *  Extracted verbatim out of P_Shapes.tsx (fully store-backed, no props needed) as part of the
 *  "pull inline state/handlers out into category folders" pass. */
export function useChannelDependencyHighlight() {
    const hoveredChannelId = useEditorStore(s => s.hoveredChannelId);
    const shapesPerLayer = useEditorStore(s => s.shapesPerLayer);
    useEffect(() => {
        const dependentIds = hoveredChannelId ? new Set(channelDependentShapeIds(shapesPerLayer, hoveredChannelId)) : new Set<string>();
        for (const dict of Object.values(shapesPerLayer)) {
            for (const [id, record] of Object.entries(dict)) {
                const node = record.shapeInstance.node as SVGElement;
                node.classList.toggle('channel-dependent-highlight', dependentIds.has(id));
            }
        }
    }, [hoveredChannelId, shapesPerLayer]);
}
