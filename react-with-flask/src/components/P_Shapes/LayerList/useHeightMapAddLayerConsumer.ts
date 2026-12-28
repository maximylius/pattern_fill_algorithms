import { useEffect, useRef } from 'react';
import { useHeightMapAddLayerRequests } from '../../../stores/heightMapAddLayerRequests';
import { defaultPresetLayer, defaultCustomLayer } from '../FloatingPanels/HeightMapLabPanel';
import type { UnifiedLayer, HeightMapLayerMeta } from './useUnifiedLayers';

/** BUG FIX (live catch: "i can click insert heightmap in the 3d editor and it seems like its
 *  inserted but its somehow invisible" -- root cause traced to a placed shape never actually
 *  reaching the layer at all, not a scale/resolution problem): `HeightMapLabPanel.tsx`'s own
 *  "consume a pending add-layer request" effect only runs while that composite's SETTINGS
 *  FloatingPanel happens to be open (`P_Shapes.tsx` only mounts a `HeightMapLabPanel` instance for
 *  `height-map-layer-editor:<id>` panels) -- since `AddHeightLayerPanel`/click-to-place work with
 *  ONLY the Add Shape panel open, arming and clicking the canvas silently no-oped whenever the
 *  user hadn't ALSO opened Settings: the request landed in the store (`requestsByCompositeId`)
 *  but nothing was mounted to consume it into the real `layers` array. This hook is the fix --
 *  mounted unconditionally in `P_Shapes.tsx` (not gated on any panel being open), it applies every
 *  composite's pending request directly against the real `uniLayers` store entry via
 *  `updateLayerProps`, the same "prepend a fresh default draft, centered on the clicked point"
 *  logic `HeightMapLabPanel.tsx`'s own `addLayer` uses -- so placement works regardless of which
 *  panels happen to be open. `HeightMapLabPanel.tsx`'s own equivalent effect was REMOVED as part
 *  of this fix (it would otherwise double-insert whenever the Settings panel was ALSO open) --
 *  this hook is now the one and only place a pending request gets applied; that component's own
 *  `layers` state instead re-syncs FROM the store when it changes externally (see its own doc
 *  comment on the `initialLayers` resync effect).
 *
 *  Direct follow-up ask ("the add heightmap shape: it should also allow to configure the shape
 *  before insterting it... and to resize the dimensions of it"): a preset request can carry
 *  `sizeOverrides`/`transform`, configured in the Add Shape panel BEFORE the canvas click
 *  (`AddShapeConfigEditor`) -- applied on top of `defaultPresetLayer`'s own factory defaults here,
 *  the same "defaults, then overrides, then the click's own position" order `defaultPresetLayer`'s
 *  own doc comment already establishes for centerX/centerY. */
export function useHeightMapAddLayerConsumer(
    uniLayers: UnifiedLayer[],
    updateLayerProps: (id: string, patch: Record<string, unknown>) => void,
) {
    const requestsByCompositeId = useHeightMapAddLayerRequests(s => s.requestsByCompositeId);
    const prebuiltRequestsByCompositeId = useHeightMapAddLayerRequests(s => s.prebuiltRequestsByCompositeId);
    const lastAppliedReqIdRef = useRef<Record<string, number>>({});
    const lastAppliedPrebuiltReqIdRef = useRef<Record<string, number>>({});
    const uniLayersRef = useRef(uniLayers);
    uniLayersRef.current = uniLayers;

    useEffect(() => {
        for (const [compositeId, request] of Object.entries(requestsByCompositeId)) {
            if (!request || request.reqId === lastAppliedReqIdRef.current[compositeId]) continue;
            lastAppliedReqIdRef.current[compositeId] = request.reqId;
            const composite = uniLayersRef.current.find(l => l.id === compositeId) as HeightMapLayerMeta | undefined;
            if (!composite) continue;
            const { kind, preset, position, sizeOverrides, transform } = request;
            if (kind === 'preset') {
                const layer = { ...defaultPresetLayer(preset ?? 'sphere'), ...sizeOverrides };
                if (transform) layer.transform = transform;
                if (position) { layer.centerX = position.x; layer.centerY = position.y; }
                updateLayerProps(compositeId, { layers: [layer, ...composite.layers] });
            } else {
                const layer = defaultCustomLayer();
                if (position) {
                    const halfW = (layer.maxX - layer.minX) / 2, halfH = (layer.maxY - layer.minY) / 2;
                    layer.minX = position.x - halfW; layer.maxX = position.x + halfW;
                    layer.minY = position.y - halfH; layer.maxY = position.y + halfH;
                }
                updateLayerProps(compositeId, { layers: [layer, ...composite.layers] });
            }
        }
    }, [requestsByCompositeId]);

    // "Import from 3D Editor" (`AddHeightLayerPanel`'s new control) and any other future
    // already-fully-formed-draft source -- a separate, simpler path from the preset/custom
    // click-to-place flow above, see `PrebuiltLayerRequest`'s own doc comment for why.
    useEffect(() => {
        for (const [compositeId, request] of Object.entries(prebuiltRequestsByCompositeId)) {
            if (!request || request.reqId === lastAppliedPrebuiltReqIdRef.current[compositeId]) continue;
            lastAppliedPrebuiltReqIdRef.current[compositeId] = request.reqId;
            const composite = uniLayersRef.current.find(l => l.id === compositeId) as HeightMapLayerMeta | undefined;
            if (!composite) continue;
            updateLayerProps(compositeId, { layers: [request.draft, ...composite.layers] });
        }
    }, [prebuiltRequestsByCompositeId]);
}
