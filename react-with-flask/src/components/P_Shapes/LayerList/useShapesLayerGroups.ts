import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import type { UnifiedLayer } from './useUnifiedLayers';
import { markBackdropAppearanceDirty } from '../FloatingPanels/drawFineTrigger';

// ROADMAP 45: how big to make a shapes-layer's background rect -- matches CanvasGrid/svg_grid.tsx's
// own `svg_units` constant (the largest zoomed-out grid-background rect), so the layer background
// comfortably covers the full pannable/zoomable canvas without needing to track viewBox changes.
export const LAYER_BG_SIZE = 150000;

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
        const svgRoot = drawInstance.current.node;
        // BUG FIX (ROADMAP: "the shapes layer background color is rendered over the brush
        // preview. the background color should be in the very background of that layer"): a
        // background rect used to be the first child of its OWN layer group -- correct RELATIVE
        // to that one layer's own shapes, but each layer's group is created via SVG.js's
        // `.group()`, which appends at the END of the whole SVG by default. Any transient overlay
        // (the brush cursor preview, created earlier and appended the same way) that already
        // existed before a layer group got created/re-created ends up BEHIND that new group in
        // the DOM -- painting the background rect on top of it, a real, if timing-dependent, bug.
        // Fixed structurally: every layer's background rect now lives in ONE shared group that's
        // always kept as the SVG's true first child (`insertBefore(..., svgRoot.firstChild)`
        // below, re-asserted every time this effect runs) -- guaranteed behind every layer group
        // AND every overlay, regardless of creation order or timing.
        let bgGroup = svgRoot.querySelector(':scope > g.layer-backgrounds-group') as SVGGElement | null;
        if (!bgGroup) {
            bgGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            bgGroup.classList.add('layer-backgrounds-group');
            bgGroup.style.pointerEvents = 'none';
            svgRoot.insertBefore(bgGroup, svgRoot.firstChild);
        } else if (svgRoot.firstChild !== bgGroup) {
            svgRoot.insertBefore(bgGroup, svgRoot.firstChild);
        }
        // Create groups for shapes layers that don't have one yet
        for (const layer of uniLayers) {
            if (layer.kind === 'shapes' && !groups.has(layer.id)) {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const g = (drawInstance.current as any).group();
                g.attr('id', `shapes-layer-${layer.id}`);
                g.node.classList.add('shapes-layer');
                g.node.style.setProperty('--layer-opacity', '1');
                // Created hidden (fill 'none'); the color-sync effect below turns it on/off.
                // Lives in the shared `bgGroup` (see above), not this layer's own group.
                const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
                bgRect.setAttribute('x', String(-LAYER_BG_SIZE / 2));
                bgRect.setAttribute('y', String(-LAYER_BG_SIZE / 2));
                bgRect.setAttribute('width', String(LAYER_BG_SIZE));
                bgRect.setAttribute('height', String(LAYER_BG_SIZE));
                bgRect.setAttribute('fill', 'none');
                bgRect.classList.add('layer-background-rect');
                bgRect.dataset.layerId = layer.id;
                bgRect.style.pointerEvents = 'none';
                bgGroup.appendChild(bgRect);
                groups.set(layer.id, g);
            }
        }
        // Remove groups for deleted layers (+ their now-orphaned shared background rect)
        const toDelete = [...groups.keys()].filter(id => !uniLayers.some(l => l.id === id));
        for (const id of toDelete) {
            groups.get(id).remove();
            groups.delete(id);
            bgGroup.querySelector(`:scope > rect.layer-background-rect[data-layer-id="${id}"]`)?.remove();
        }
    }, [uniLayers, svgIsReady, drawInstance, shapeLayerGroupsRef]);

    // Sync layer color CSS variables to each shapes-layer SVG group
    useEffect(() => {
        // ROADMAP (direct ask: "the layer opacity change and any layer color change needs to
        // trigger the background image update"): this effect is the one place every layer-level
        // appearance change (opacity/fill/edge/background color/border-visibility) actually lands
        // -- `GlassBackdropSync.tsx`'s existing `shapesDirty` trigger only watches the Zustand
        // store's `shapesPerLayer` (per-shape geometry commits), which this never touches, so
        // without this call a layer-wide appearance change was invisible to the backdrop entirely.
        // Called once per effect run (not per-field-diffed) -- this only re-runs when `uniLayers`
        // itself changes (not a hot/per-frame path), so an occasional extra rasterize from an
        // unrelated layer-prop change (e.g. a rename) is an acceptable trade for staying correct.
        markBackdropAppearanceDirty();
        const groups = shapeLayerGroupsRef.current;
        for (const layer of uniLayers) {
            if (layer.kind !== 'shapes') continue;
            const g = groups.get(layer.id);
            if (!g) continue;
            // ROADMAP (direct ask: "the border toggle: lets implement that in the layers list" --
            // the laser-cutting discussion: a shape's own default black border can misrepresent
            // precision for laser-cutting workflows, but removing it globally would hurt general
            // graphic-design use -- settled on a per-layer toggle rather than a fixed default
            // either way). `.hide-borders` class on the layer's own group; `index.css` hides every
            // descendant shape's default stroke while it's present. Unset means borders visible
            // (today's existing behavior for any layer saved before this feature existed).
            g.node.classList.toggle('hide-borders', layer.showBorders === false);
            // ROADMAP (direct ask, fill/edge color redesign): the old `--layer-color-*` CSS-var
            // cascade used to be how a layer's color could win over the shape-type default -- now
            // REDUNDANT and removed: `useLayerColorPriorityResolution.ts` applies an explicit
            // INLINE style directly on every affected shape (which always wins over any CSS class
            // rule regardless of these vars), covering every case the old var-based approach did
            // and more (independent fill/edge modes, not just one shared priority order).
            // --layer-opacity was hardcoded to '1' at group-creation time above with nothing
            // ever updating it afterward -- index.css already reads it everywhere
            // (fill-opacity: calc(0.5 * var(--layer-opacity, 1))), it just had no real control.
            g.node.style.setProperty('--layer-opacity', String(layer.opacity ?? 1));

            // ROADMAP 45: layer background rect fill -- lives in the shared backgrounds group
            // now (see the group-lifecycle effect above), looked up by its `data-layer-id`.
            // ROADMAP (direct follow-up: "for background color that means whether its active at
            // all"): `backgroundColorEnabled` is a SEPARATE boolean from the stored color itself
            // -- toggling it off hides the rect but keeps `backgroundColor` remembered for next
            // time, rather than discarding it (unset defaults to `backgroundColor != null`,
            // replicating the pre-this-ask behavior where null was the only "off" signal).
            const bgRect = drawInstance.current?.node.querySelector(
                `:scope > g.layer-backgrounds-group > rect.layer-background-rect[data-layer-id="${layer.id}"]`
            ) as SVGRectElement | null;
            if (bgRect) {
                const bgEnabled = layer.backgroundColorEnabled ?? (layer.backgroundColor != null);
                if (layer.backgroundColor && bgEnabled) {
                    bgRect.setAttribute('fill', `rgb(${layer.backgroundColor.trim().split(/\s+/).join(',')})`);
                } else {
                    bgRect.setAttribute('fill', 'none');
                }
            }
        }
    // `svgIsReady`: the groups this syncs are created by the effect above once the SVG exists, so it
    // must run again then, or every layer keeps its creation defaults (opacity 1) until a prop changes.
    }, [uniLayers, svgIsReady, shapeLayerGroupsRef, drawInstance]);

    // Sync visibility: add/remove 'hidden' class on shapes-layer SVG groups.
    // BUG FIX (ROADMAP: "the font layer can currently not be hidden"): this used to skip
    // everything but `kind === 'shapes'`, but a font layer's glyphs live in the exact same kind
    // of SVG group (created lazily via `getOrCreateShapeLayerGroup` in `P_Shapes.tsx`, which
    // doesn't gate on layer kind) -- toggling a font layer's eye icon flipped `layer.visible` in
    // the data model just fine, but nothing ever synced that onto its group's `hidden` class, so
    // the toggle had zero visual effect. Image layers stay excluded here -- they're a different
    // DOM shape entirely (a raster `<image>`, not a shapes-layer `<g>`) and already gate their own
    // visibility in `SvgImageLayers.tsx`'s own render.
    useEffect(() => {
        const groups = shapeLayerGroupsRef.current;
        for (const layer of uniLayers) {
            if (layer.kind !== 'shapes' && layer.kind !== 'font') continue;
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
