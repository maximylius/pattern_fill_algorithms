import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import type { UnifiedLayer } from './useUnifiedLayers';

/** Owns the per-shapes-layer SVG `<g>` group lifecycle: creates/removes a group as layers are
 *  added/deleted, syncs each group's `--layer-color-*`/`--layer-opacity` CSS variables and
 *  visibility, and marks the active layer's group (blocking pointer events on inactive ones).
 *  Extracted verbatim from P_Shapes.tsx's four adjacent "shapes-layer group" effects.
 *
 *  Takes `shapeLayerGroupsRef` as a param rather than owning it: P_Shapes.tsx's own
 *  getActiveContainer/getLayerContainer-style helpers (and a couple of shape-creation call
 *  sites) read `shapeLayerGroupsRef.current.get(layerId)` directly, and are declared before
 *  `svgIsReady` (this hook's other dependency) exists in P_Shapes.tsx's hook-call order --
 *  passing the ref in avoids having to reorder any of P_Shapes.tsx's existing declarations. */
export function useShapesLayerGroups(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    shapeLayerGroupsRef: RefObject<Map<string, any>>,
    drawInstance: RefObject<Svg | null>,
    svgIsReady: boolean,
    uniLayers: UnifiedLayer[],
    uniActiveId: string,
) {
    // Create/remove per-shapes-layer SVG groups as layers are added or deleted
    useEffect(() => {
        if (!drawInstance.current || !svgIsReady) return;
        const groups = shapeLayerGroupsRef.current;
        // Create groups for shapes layers that don't have one yet
        for (const layer of uniLayers) {
            if (layer.kind === 'shapes' && !groups.has(layer.id)) {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const g = (drawInstance.current as any).group();
                g.attr('id', `shapes-layer-${layer.id}`);
                g.node.classList.add('shapes-layer');
                g.node.style.setProperty('--layer-opacity', '1');
                groups.set(layer.id, g);
            }
        }
        // Remove groups for deleted layers
        const toDelete = [...groups.keys()].filter(id => !uniLayers.some(l => l.id === id));
        for (const id of toDelete) {
            groups.get(id).remove();
            groups.delete(id);
        }
    }, [uniLayers, svgIsReady, drawInstance, shapeLayerGroupsRef]);

    // Sync layer color CSS variables to each shapes-layer SVG group
    useEffect(() => {
        const groups = shapeLayerGroupsRef.current;
        for (const layer of uniLayers) {
            if (layer.kind !== 'shapes') continue;
            const g = groups.get(layer.id);
            if (!g) continue;
            // ROADMAP 45: 'type' priority means the shape-type default (index.css's own
            // --default-*-color) must always win, even though this layer's own color is still
            // stored/remembered for whenever priority switches back -- so the CSS var itself must
            // not be set in that mode, not just left for some other mechanism to override.
            const layerColorPriority = (layer as { colorPriority?: string }).colorPriority ?? 'individual';
            if (layer.color && layerColorPriority !== 'type') {
                g.node.style.setProperty('--layer-color-dumb', layer.color);
                g.node.style.setProperty('--layer-color-smart', layer.color);
                g.node.style.setProperty('--layer-color-chain', layer.color);
            } else {
                g.node.style.removeProperty('--layer-color-dumb');
                g.node.style.removeProperty('--layer-color-smart');
                g.node.style.removeProperty('--layer-color-chain');
            }
            // --layer-opacity was hardcoded to '1' at group-creation time above with nothing
            // ever updating it afterward -- index.css already reads it everywhere
            // (fill-opacity: calc(0.5 * var(--layer-opacity, 1))), it just had no real control.
            g.node.style.setProperty('--layer-opacity', String(layer.opacity ?? 1));
        }
    }, [uniLayers, shapeLayerGroupsRef]);

    // Sync visibility: add/remove 'hidden' class on shapes-layer SVG groups
    useEffect(() => {
        const groups = shapeLayerGroupsRef.current;
        for (const layer of uniLayers) {
            if (layer.kind !== 'shapes') continue;
            const g = groups.get(layer.id);
            if (!g) continue;
            if (layer.visible) g.removeClass('hidden'); else g.addClass('hidden');
        }
    }, [uniLayers, shapeLayerGroupsRef]);

    // Mark the active shapes-layer group; block pointer events on inactive groups
    useEffect(() => {
        const groups = shapeLayerGroupsRef.current;
        groups.forEach((g, id) => {
            const isActive = id === uniActiveId;
            if (isActive) g.addClass('active-layer'); else g.removeClass('active-layer');
            g.node.style.pointerEvents = isActive ? '' : 'none';
        });
    }, [uniActiveId, svgIsReady, shapeLayerGroupsRef]);
}
