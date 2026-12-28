import type { RefObject } from 'react';
import { createSvgShape, createSvgShapeGroup } from '../VectorShape/svg_shape';
import { nextShapeLabel } from '../../../utils/shapeLabels';
import type { Point, ShapesDict, ShapeObjItem, OriginType } from '../../../types';
import type { ImageLayerEntry } from '../LayerList/useUnifiedLayers';
import type { DetectCandidate } from './ImageServicesPanel';

export type StencilPipelineJson = {
    metadata: { canvas_width: number; canvas_height: number };
    layers: Array<{ stack_order: number; hex_color: string; polygons: Array<{ polygon_id: string; is_hole: boolean; parent_id: string | null; points: [number, number][] }> }>;
};

/** Shared math between the real insert (`insertStencilLayers` below) and the pre-insert preview
 *  overlay (`StencilPreviewOverlay.tsx`) -- converts the raw stencil-pipeline JSON into per-layer
 *  ring lists in canvas SVG coordinates, so both paths draw exactly the same geometry with no
 *  chance of the preview drifting from what actually gets inserted.
 *  Holes: the pipeline emits `parent_id` on every `is_hole` polygon (the polygon_id of its
 *  direct-parent contour, from OpenCV's RETR_TREE hierarchy) -- exteriors are turned into rings
 *  first, then each hole polygon is nested under the ring whose polygon_id it references. A hole
 *  whose parent_id doesn't match any exterior in this layer (e.g. the parent contour got filtered
 *  out by the pipeline's min-area safeguard) is dropped rather than guessed at. */
export function stencilDataToLayerRings(
    imgLayer: { svgX: number; svgY: number; svgW: number; svgH: number },
    stencilData: StencilPipelineJson,
): Array<{ hex_color: string; rings: { exterior: Point[]; holes: Point[][] }[] }> {
    const { canvas_width, canvas_height } = stencilData.metadata;
    if (!canvas_width || !canvas_height) return [];
    const scaleX = imgLayer.svgW / canvas_width;
    const scaleY = imgLayer.svgH / canvas_height;
    const sortedLayers = [...stencilData.layers].sort((a, b) => a.stack_order - b.stack_order);

    return sortedLayers.map(sl => {
        const toCanvasPoints = (points: [number, number][]) =>
            points.map(([x, y]) => [imgLayer.svgX + x * scaleX, imgLayer.svgY + y * scaleY] as Point);

        const exteriors = sl.polygons.filter(p => !p.is_hole && p.points.length >= 3);
        const rings = exteriors.map(p => ({
            id: p.polygon_id,
            exterior: toCanvasPoints(p.points),
            holes: [] as Point[][],
        }));
        const ringById = new Map(rings.map(r => [r.id, r]));

        for (const hole of sl.polygons) {
            if (!hole.is_hole || hole.points.length < 3) continue;
            const parent = hole.parent_id ? ringById.get(hole.parent_id) : undefined;
            if (!parent) continue; // parent contour was filtered out upstream -- drop rather than guess
            parent.holes.push(toCanvasPoints(hole.points));
        }
        return { hex_color: sl.hex_color, rings: rings.map(({ exterior, holes }) => ({ exterior, holes })) };
    });
}

export interface UseStencilDetectionArgs {
    // drawInstance/getActiveContainer/getOrCreateShapeLayerGroup hold untyped svg.js instances,
    // matching svg_shape.ts's own established convention.
    drawInstance: RefObject<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    getOrCreateShapeLayerGroup: (layerId: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    shapesRef: RefObject<ShapesDict>;
    uniActiveIdRef: RefObject<string>;
    createShapes: (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType?: OriginType, layerId?: string, allowAutoMerge?: boolean) => void;
    candidateInsertTargetLayerIdRef: RefObject<string | undefined>;
    setPendingLatticeSelection: (sel: { name: string; args?: Record<string, unknown> } | null) => void;
    /** Opens the Create Pattern panel (its lattice accordion takes the pre-filled lattice). */
    openPatternPanel: () => void;
    /** Switches the active unified layer (image or shapes). Called after a successful stencil
     *  extraction to jump the user to the target shapes layer -- see insertStencilLayers' own
     *  comment for why this is needed (without it, the result renders correctly on canvas but
     *  stays invisible/unselectable while you're still looking at the source image layer). */
    uniSetActive: (id: string) => void;
}

/** Detect-Pattern / Extract-Stencil-Layers family: turning stencil-extraction JSON into real
 *  shapes, and mapping a ranked lattice candidate onto a lattice-insert-panel pre-fill. Extracted
 *  verbatim from `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item — pick up opportunistically
 *  whenever a handler is touched/self-contained). */
export function useStencilDetection(args: UseStencilDetectionArgs) {
    const {
        drawInstance, getActiveContainer, getOrCreateShapeLayerGroup, shapesRef, uniActiveIdRef,
        createShapes, candidateInsertTargetLayerIdRef, setPendingLatticeSelection, openPatternPanel,
        uniSetActive,
    } = args;

    /** Turns the JSON from /api/image/infer-stencil-layers into real shapes: one merged shape
     *  per color layer, filled with that layer's hex_color, positioned/scaled to match the source
     *  image layer's current svgX/svgY/svgW/svgH placement on the canvas (via
     *  `stencilDataToLayerRings` above).
     *
     *  Switches the active layer to `targetLayerId` once the shapes are created (see the
     *  `uniSetActive` call at the end): extraction is triggered from the Services tab while an
     *  IMAGE layer is active, but the result lands in a (usually different) SHAPES layer --
     *  without switching, the app stays in image-editing mode where the Shapes List panel isn't
     *  even rendered and canvas clicks resolve to image tools, not shape selection, so the new
     *  shapes are real and correctly wired but LOOK completely inert: visible in the SVG, absent
     *  from any list, unclickable. Matches the same "jump to what you just created" pattern
     *  `addAnalysisImageLayer` already uses for Color Score/Cropped Tile results.
     *
     *  ROADMAP: preview-before-insert -- this now only runs when the user explicitly clicks
     *  "Insert into Layer" (`ImageServicesPanel.tsx`), not immediately on generation; the
     *  intervening preview is `StencilPreviewOverlay.tsx`, built from the exact same
     *  `stencilDataToLayerRings` this function uses, so what you see previewed is exactly what
     *  gets inserted. */
    const insertStencilLayers = (imgLayer: ImageLayerEntry, stencilData: StencilPipelineJson, targetLayerIdOverride?: string) => {
        if (!drawInstance.current) return;
        const targetLayerId = targetLayerIdOverride ?? uniActiveIdRef.current;
        const container = targetLayerIdOverride ? getOrCreateShapeLayerGroup(targetLayerId) : getActiveContainer();

        const layerRings = stencilDataToLayerRings(imgLayer, stencilData);
        // Build every color layer's shape first, then insert them all via ONE createShapes call
        // below -- createShapes pushes a single CREATE_SHAPES undo entry per call covering every
        // item in its shapeObjArr, so batching here (instead of a per-color createShapes call in
        // this loop) is what makes the whole stencil-extraction result undo/redo as one Ctrl+Z
        // step rather than one step per color layer.
        const shapeObjArr: ShapeObjItem[] = [];
        const usedLabels = Object.values(shapesRef.current).map(s => s.label ?? '');
        for (const sl of layerRings) {
            const { rings } = sl;
            if (rings.length === 0) continue;

            const inst = rings.length > 1 ? createSvgShapeGroup(container, rings) : createSvgShape(container, rings);
            (inst.node as SVGElement).classList.add('dumb-shape');
            (inst.node as SVGElement).setAttribute('fill-rule', 'nonzero');
            // "{img_name} {hexcolor}" (roadmap ask, space-separated) -- bare, no number, UNLESS
            // that exact base is already taken, in which case it falls back to nextShapeLabel's
            // usual "{base} {n}" numbering (same "bare first, numbered only on collision" idiom
            // nextSplitLabel above already uses for the same reason).
            const nameBase = `${imgLayer.name.slice(0, 10)} ${sl.hex_color}`;
            const uniqueLabel = usedLabels.includes(nameBase) ? nextShapeLabel(nameBase, usedLabels) : nameBase;
            usedLabels.push(uniqueLabel);
            // Fill set via styleOverride (createShapes applies it through applyShapeStyleOverride
            // and records it on the ShapeRecord) rather than a raw `fill` attribute -- ROADMAP_
            // POSTPONED ask "extract stencil layers are by default colored in their layer color":
            // going through the same styleOverride system the Style panel/Color Fill tool use
            // means this default color is visible/editable there too, not a one-off attribute
            // invisible to the rest of the styling system.
            shapeObjArr.push({
                shapeInstance: inst, shapeClass: 'dumb-shape', id: '', label: uniqueLabel,
                styleOverride: { color: sl.hex_color },
            });
        }
        if (shapeObjArr.length > 0) {
            createShapes(new MouseEvent('click'), shapeObjArr, 'action', targetLayerId, true);
            uniSetActive(targetLayerId);
        }
    };

    /** Detect Pattern's "Use this candidate" action: maps a ranked lattice candidate (v1/v2
     *  vectors, side lengths, interior angle, classified `lattice_type` string -- see
     *  `detect_pattern.py`'s `candidates_to_json`) onto a lattice-insert-panel pre-fill and opens
     *  the Lattice tab. `detect_pattern.py` only gives a generalized parallelogram (two edge
     *  vectors), which every non-hexagonal lattice_type classification ("Square"/"Rectangular"/
     *  "Rhombic (Diamond)"/"Oblique (Skewed Parallelogram) Lattice") is actually a special case
     *  of, so those all map onto 'Quadrilateral Lattice' with computed widths/heights/angles/
     *  scale/rotation args -- a real, usable pre-fill, not just the type. "Hexagonal (Honeycomb)
     *  Lattice" maps onto 'Hexagon Lattice' by name only: that generator's params (rings/radius
     *  based, not edge-vector based) don't correspond to v1/v2 in any direct way, so only the
     *  TYPE is pre-selected there and cell size is left for the user to dial in manually.
     *
     *  Same "stuck in image mode" issue as insertStencilLayers above: this is triggered from the
     *  Services tab while an image layer is active, and `setActiveTab('lattice')` alone has NO
     *  visible effect while still in image mode (the Lattice/Smart/Vector tabs only render when
     *  `!isImageMode`) -- switches to `targetLayerId` (when a real one, not the
     *  create-new-layer sentinel already resolved by the caller) so the Lattice panel this just
     *  configured is actually visible immediately instead of silently doing nothing until the
     *  user happens to click a shapes layer themselves. */
    const handleUseDetectedCandidate = (candidate: DetectCandidate, imgLayer: ImageLayerEntry, targetLayerId?: string) => {
        candidateInsertTargetLayerIdRef.current = targetLayerId;
        if (targetLayerId) uniSetActive(targetLayerId);
        const rotation = Math.atan2(candidate.v1[1], candidate.v1[0]) * 180 / Math.PI;
        const isHex = candidate.lattice_type.startsWith('Hexagonal');
        // candidate.length_v1/v2 are in SOURCE-IMAGE PIXEL units (detect_pattern_new.py operates
        // on the decoded raster, has no idea about this layer's own SVG placement) -- the lattice
        // generator's `scale` arg lives in SVG world units instead, a completely independent
        // coordinate system related only by this image layer's own svgW/svgH vs its pixel
        // canvas_width/canvas_height (same conversion insertStencilLayers above already applies
        // to its polygon points). Previously `scale` was set to the raw pixel length directly --
        // fine by coincidence only when an image happened to be displayed near 1:1, and way too
        // small for any image scaled down to fit the canvas (the common case), which is exactly
        // the "lattice is inserted way too small" bug this fixes.
        const pixelWidth = imgLayer.pixels?.width;
        const pixelHeight = imgLayer.pixels?.height;
        const scaleX = pixelWidth ? imgLayer.svgW / pixelWidth : 1;
        const scaleY = pixelHeight ? imgLayer.svgH / pixelHeight : 1;
        // Uniform scale for the lattice's own single `scale` arg (it doesn't take separate x/y
        // factors) -- average the two axis scales rather than picking one arbitrarily, exact only
        // when the image isn't stretched non-uniformly (svgW/svgH keeping the pixel aspect ratio,
        // the common case; a stretched image would need per-axis lattice scaling this generator
        // doesn't support).
        const uniformScale = (scaleX + scaleY) / 2;
        setPendingLatticeSelection(isHex
            ? { name: 'Hexagon Lattice' }
            : {
                name: 'Quadrilateral Lattice',
                args: {
                    widths: [1.0],
                    heights: [candidate.length_v2 / Math.max(candidate.length_v1, 1e-6)],
                    angles: [90 - candidate.angle], // shear from orthogonal, degrees
                    angle_row: true,
                    shifts: [0.0],
                    scale: candidate.length_v1 * uniformScale,
                    rotation,
                },
            });
        openPatternPanel();
    };

    return { insertStencilLayers, handleUseDetectedCandidate };
}
