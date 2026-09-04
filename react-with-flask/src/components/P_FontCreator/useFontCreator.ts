import { useState, useEffect, useMemo, useCallback, type MutableRefObject, type Dispatch, type SetStateAction } from 'react';
import { useEditorStore } from '../../stores/editorStore';
import type { useShapesDerivedData } from '../../hooks/useShapesDerivedData';
import { unicodeToChar, computeDefaultGlyphLabel, computeStrokeLabel, DEFAULT_UNICODE_ORDER } from './glyphCharacterSet';
import { getCellWorldBounds, getCellOrigin, getGlyphBaselineTransform, transformRingsToCell, CELL_PAD, CELL_SIZE } from './glyphGridLayout';
import { makeRng, selectWeightedVariant, resolveRandomized } from './fontRandom';
import { ringsToPathD as fontRingsToPathD } from './ringsToPathD';
import { uid as imgUid } from '../P_Shapes/PixelImage/useImageLayers';
import { createSvgShape, allExteriorPoints, cloneRings } from '../P_Shapes/VectorShape/svg_shape';
import type { CharStyle } from '../P_Shapes/VectorShape/TextToolPanel';
import type { FontLayerMeta, UnifiedLayer } from '../P_Shapes/LayerList/useUnifiedLayers';
import type {
    ShapeId,
    ShapeRecord,
    ShapesDict,
    ShapeRings,
    OriginType,
    SelectedShapeEntry,
    SvgShape,
    FontBaseMetrics,
    GlyphData,
    GlyphTransformParams,
} from '../../types';

type ShapesDataForPattern = ReturnType<typeof useShapesDerivedData>['shapesDataForPattern'];

export interface UseFontCreatorArgs {
    activeFontLayer: FontLayerMeta | null;
    isFontMode: boolean;
    /** Active layer's ShapesDict (shapesPerLayer[uniActiveId] ?? {}). */
    shapes: ShapesDict;
    shapesPerLayer: Record<string, ShapesDict>;
    uniLayers: UnifiedLayer[];
    uniUpdateLayerProps: (id: string, props: Partial<UnifiedLayer>) => void;
    setShapes: (fn: ShapesDict | ((prev: ShapesDict) => ShapesDict), targetLayerId?: string) => void;
    deleteShapesRef: MutableRefObject<(ids: ShapeId[], originType?: OriginType) => void>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    getOrCreateShapeLayerGroup: (layerId: string) => any;
    shapesDataForPattern: ShapesDataForPattern;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    elementToShapeIdRef: MutableRefObject<WeakMap<object, ShapeId>>;
    setZoom: (zoom: number | ((prev: number) => number)) => void;
    setViewBoxCenter: (center: { x: number; y: number } | ((prev: { x: number; y: number }) => { x: number; y: number })) => void;
    selectedShapeIds: SelectedShapeEntry[];
    setPendingBaseFont: Dispatch<SetStateAction<{
        baseFont: FontBaseMetrics;
        glyphs: Record<number, GlyphData>;
        watermarks: Record<number, ShapeRings | null>;
        advanceWidths: Record<number, number>;
    } | null>>;
}

/** Font-Creator-specific state/handlers/effects, extracted verbatim out of P_Shapes.tsx (see
 *  REFACTORING_PLAN.md) -- mirrors the `useImageLayers`/`useUnifiedLayers` precedent of pulling a
 *  self-contained feature area's hooks out of the giant component body. No behavior change from
 *  the original inline code: every closure now reads from these destructured args instead of
 *  component scope, but bodies/deps arrays are otherwise untouched. */
export function useFontCreator(args: UseFontCreatorArgs) {
    const {
        activeFontLayer, isFontMode, shapes, shapesPerLayer, uniLayers, uniUpdateLayerProps,
        setShapes, deleteShapesRef, getOrCreateShapeLayerGroup, shapesDataForPattern,
        elementToShapeIdRef, setZoom, setViewBoxCenter, selectedShapeIds, setPendingBaseFont,
    } = args;

    // ── Font Creator: click-a-cell-to-zoom-and-focus, "use default glyph" ──────────────────
    // "clicking a letter shall zoom onto it. then it will become active. then clicking the
    // glyph's bbox won't do anything anymore" -- FontGrid.tsx itself already no-ops a click on
    // the already-active cell; this handler is only ever invoked for an actual cell CHANGE, so it
    // both sets the new active glyph AND zooms/pans to fit it, same `setZoom`/`setViewBoxCenter`
    // pair `fitToShapes` above uses.
    const selectAndZoomToGlyph = useCallback((unicode: number) => {
        if (!activeFontLayer) return;
        uniUpdateLayerProps(activeFontLayer.id, { selectedUnicode: unicode } as Partial<FontLayerMeta>);
        const bounds = getCellWorldBounds(unicode);
        if (!bounds) return;
        // Zooming to fit just the glyph's own box clips every on-canvas UI element that sits
        // OUTSIDE it (found live: "where is the pairwise UI?" -- it was rendering, just off-screen
        // after the tight zoom-to-fit): the use-default/import buttons + import dropdown to the
        // left (FontGrid.tsx, reaching to roughly x = -560 relative to the box), the variant
        // switcher/odds/follows-spacing row above (~100 above the box), and the pair-candidate
        // picker to the right (~190 past the box's right edge). Padding the fit bounds
        // asymmetrically to match those actual on-canvas extents keeps everything in view after a
        // glyph click, not just the bare glyph cell.
        const padded = {
            minX: bounds.minX - 580, maxX: bounds.maxX + 200,
            minY: bounds.minY - 100, maxY: bounds.maxY + 50,
        };
        const w = padded.maxX - padded.minX, h = padded.maxY - padded.minY;
        setZoom(Math.min(9000 / Math.max(w, h, 1), 10));
        setViewBoxCenter({ x: (padded.minX + padded.maxX) / 2, y: (padded.minY + padded.maxY) / 2 });
    }, [activeFontLayer, uniUpdateLayerProps, setZoom, setViewBoxCenter]);

    // "Use default glyph" (FontGrid's on-canvas button): bakes the base-font's traced watermark
    // outline into a real, editable dumb shape positioned in this glyph's own cell, then
    // immediately assigns it as that glyph's first variant -- same assignment shape
    // GlyphVariantPanel's "Assign selected shapes" button produces, just triggered from the
    // watermark instead of a manual selection. `originOffset` records this glyph's own cell
    // origin at creation time (see types.ts's GlyphVariant comment -- the geometry is meant to be
    // interpreted relative to that origin, not fixed to it).
    const useDefaultGlyphAsVariant = useCallback((unicode: number) => {
        if (!activeFontLayer) return;
        const watermark = activeFontLayer.watermarks[unicode];
        const t = getGlyphBaselineTransform(unicode, activeFontLayer);
        const origin = getCellOrigin(unicode);
        if (!watermark || !t || !origin) return;
        const worldRings = transformRingsToCell(watermark, t);
        const container = getOrCreateShapeLayerGroup(activeFontLayer.id);
        const instance = createSvgShape(container, worldRings);
        (instance.node as SVGElement).classList.add('dumb-shape');
        const shapeId = imgUid();
        elementToShapeIdRef.current.set(instance.node, shapeId);
        const glyphChar = unicodeToChar(unicode);
        const label = computeDefaultGlyphLabel(glyphChar, Object.values(shapes).map(s => s.label).filter((l): l is string => !!l));
        setShapes(prev => ({
            ...prev,
            [shapeId]: { id: shapeId, shapeClass: 'dumb-shape', shapeInstance: instance, label, layerId: activeFontLayer.id },
        }), activeFontLayer.id);

        const existingGlyph = activeFontLayer.glyphs[unicode]
            ?? { glyphName: unicodeToChar(unicode), unicode, variants: [], overrides: {} };
        const variant = {
            id: `${unicode}-${existingGlyph.variants.length}`,
            weight: 1,
            module: { id: imgUid(), shapes: [shapeId], ops: [] },
            overrides: {},
            originOffset: origin,
            designMetrics: activeFontLayer.baseFont
                ? { capHeight: activeFontLayer.baseFont.capHeight, xHeight: activeFontLayer.baseFont.xHeight }
                : undefined,
        };
        const nextGlyph = { ...existingGlyph, variants: [...existingGlyph.variants, variant], activeVariantIndex: existingGlyph.variants.length };
        uniUpdateLayerProps(activeFontLayer.id, {
            glyphs: { ...activeFontLayer.glyphs, [unicode]: nextGlyph },
        } as Partial<FontLayerMeta>);
    }, [activeFontLayer, uniUpdateLayerProps, setShapes, getOrCreateShapeLayerGroup, shapes]);

    // ROADMAP item 4, first real slice: "Ä"/"À"/etc. default to being COMPOSED from the plain
    // base letter's own drawn variant + the accent-mark contours already present in the base
    // font's own traced watermark for that accented glyph -- rather than forcing a full from-
    // scratch redraw, or just silently ignoring any custom edits already made to the plain base
    // letter (which "use default glyph"/the bulk population would do, since those just re-trace
    // the ENTIRE accented glyph from the base font, discarding the user's own base-letter work).
    // Which base letter an accented glyph decomposes into is derived via Unicode NFD
    // (Normalization Form D, `String.prototype.normalize('NFD')`) -- an official standard, not a
    // hand-maintained table, per FONT_CREATOR.md §32c. The accent-mark PORTION is isolated from
    // the traced watermark via a simple geometric heuristic (any contour sitting entirely above
    // the base letter's own cap-height/x-height guide line, with a small margin, is treated as a
    // diacritic mark) -- not a real leaf-reference/component system (FONT_CREATOR.md's "live
    // reference + disconnect toggle" design), which would need a font-layer-aware chain-node leaf
    // type and backend recompute support that doesn't exist yet; this bakes a real, immediately
    // editable shape once, the same way "use default glyph" and the bulk default-variant
    // population already do, just combining two sources instead of one. Deliberately bails
    // (returns without creating anything) rather than guessing wrong when: the base letter has no
    // drawn variant yet (nothing worth preserving over a plain re-trace), or no watermark contour
    // actually looks like a diacritic by the heuristic above.
    const composeAccentedGlyph = useCallback((unicode: number) => {
        if (!activeFontLayer?.baseFont) return;
        const metrics = activeFontLayer.baseFont;
        const ch = unicodeToChar(unicode);
        const decomposed = ch.normalize('NFD');
        if (decomposed.length < 2) return;
        const baseUnicode = decomposed.codePointAt(0);
        if (baseUnicode == null) return;
        const baseGlyph = activeFontLayer.glyphs[baseUnicode];
        const baseVariant = baseGlyph?.variants[baseGlyph.activeVariantIndex ?? 0];
        if (!baseVariant || baseVariant.module.shapes.length === 0) return; // nothing worth preserving

        const watermark = activeFontLayer.watermarks[unicode];
        const t = getGlyphBaselineTransform(unicode, activeFontLayer);
        const targetOrigin = getCellOrigin(unicode);
        const baseOrigin = getCellOrigin(baseUnicode);
        if (!watermark || !t || !targetOrigin || !baseOrigin) return;

        const isLower = ch.length === 1 && ch === ch.toLowerCase() && ch !== ch.toUpperCase();
        const topDesignValue = isLower ? metrics.xHeight : metrics.capHeight;
        // Matches FontGrid.tsx's own `guideY` formula for the cap-height/x-height line, but in
        // WORLD coordinates (+ t.originY) -- `transformRingsToCell` below returns rings already in
        // world space (baked-in cell offset), so the comparison must be in that same space, not
        // the cell-LOCAL frame FontGrid.tsx's own `guideY` helper uses (it draws inside a `<g
        // transform="translate(x,y)">` per cell, so its own local frame never needs the offset).
        const topGuideY = t.originY + t.baselineY - topDesignValue * t.scale;
        // A small POSITIVE allowance (not a stricter cutoff) -- real diacritic marks in traced
        // fonts often sit close to, or very slightly overlapping, the cap-height/x-height line
        // rather than leaving a wide gap above it (confirmed empirically: Roboto's "Ä" dieresis
        // dots' own bottom edge sits only ~30 world-units above the cap-height line, out of an
        // ~800-unit-tall inner cell). Too strict a cutoff here means the heuristic finds nothing
        // and silently bails (deliberately, rather than guessing wrong) even for the common case.
        const allowance = t.innerSize * 0.02;
        const watermarkWorldRings = transformRingsToCell(watermark, t);
        const accentRings = watermarkWorldRings.filter(({ exterior }) => {
            const maxY = Math.max(...exterior.map(([, y]) => y));
            return maxY < topGuideY + allowance;
        });
        if (accentRings.length === 0) return; // nothing looked like a diacritic -- don't guess wrong

        // Reposition the base letter's own real drawn rings from ITS cell origin to THIS glyph's.
        const shiftX = targetOrigin.x - baseOrigin.x;
        const shiftY = targetOrigin.y - baseOrigin.y;
        const baseWorldRings: ShapeRings = [];
        for (const shapeId of baseVariant.module.shapes) {
            const rec = shapes[shapeId];
            if (!rec) continue;
            for (const { exterior, holes } of rec.shapeInstance.rings) {
                baseWorldRings.push({
                    exterior: exterior.map(([x, y]) => [x + shiftX, y + shiftY] as [number, number]),
                    holes: holes.map(h => h.map(([x, y]) => [x + shiftX, y + shiftY] as [number, number])),
                });
            }
        }

        const mergedRings: ShapeRings = [...baseWorldRings, ...accentRings];
        const container = getOrCreateShapeLayerGroup(activeFontLayer.id);
        const instance = createSvgShape(container, mergedRings);
        (instance.node as SVGElement).classList.add('dumb-shape');
        const shapeId = imgUid();
        elementToShapeIdRef.current.set(instance.node, shapeId);
        const label = computeDefaultGlyphLabel(ch, Object.values(shapes).map(s => s.label).filter((l): l is string => !!l));
        setShapes(prev => ({
            ...prev,
            [shapeId]: { id: shapeId, shapeClass: 'dumb-shape', shapeInstance: instance, label, layerId: activeFontLayer.id },
        }), activeFontLayer.id);

        const existingGlyph = activeFontLayer.glyphs[unicode] ?? { glyphName: ch, unicode, variants: [], overrides: {} };
        const variant = {
            id: `${unicode}-0`, weight: 1,
            module: { id: imgUid(), shapes: [shapeId], ops: [] },
            overrides: {}, originOffset: targetOrigin,
            designMetrics: { capHeight: metrics.capHeight, xHeight: metrics.xHeight },
        };
        uniUpdateLayerProps(activeFontLayer.id, {
            glyphs: { ...activeFontLayer.glyphs, [unicode]: { ...existingGlyph, variants: [variant], activeVariantIndex: 0 } },
        } as Partial<FontLayerMeta>);
    }, [activeFontLayer, uniUpdateLayerProps, setShapes, getOrCreateShapeLayerGroup, shapes]);

    // Which currently-empty glyphs are eligible for the "Compose from base + accent" button --
    // memoized (not recomputed per-cell) since FontGrid loops over the whole ~147-glyph charset.
    const composableAccentedUnicodes = useMemo(() => {
        const set = new Set<number>();
        if (!isFontMode || !activeFontLayer?.baseFont) return set;
        for (const unicode of DEFAULT_UNICODE_ORDER) {
            const glyph = activeFontLayer.glyphs[unicode];
            if (glyph && glyph.variants.length > 0) continue;
            const ch = unicodeToChar(unicode);
            const decomposed = ch.normalize('NFD');
            if (decomposed.length < 2) continue;
            const baseUnicode = decomposed.codePointAt(0);
            if (baseUnicode == null) continue;
            const baseGlyph = activeFontLayer.glyphs[baseUnicode];
            const baseVariant = baseGlyph?.variants[baseGlyph.activeVariantIndex ?? 0];
            if (baseVariant && baseVariant.module.shapes.length > 0) set.add(unicode);
        }
        return set;
    }, [isFontMode, activeFontLayer]);

    // Commits a staged base-font pick ("Set as Default"): merges glyphs non-destructively (any
    // glyph with existing user-drawn variants keeps them), names the font "{family} (1)" the
    // FIRST time a base font is ever set on this layer (not on every re-pick), and -- "every empty
    // Variant 1 shall be populated by default with the default font version" -- bakes a real,
    // editable shape from the traced watermark into variant 1 for every glyph that doesn't already
    // have one, same shape-creation steps as `useDefaultGlyphAsVariant` (classList + hover-id
    // registration), just batched across the whole character set in one pass instead of per-click.
    const applyPendingBaseFont = useCallback((pending: {
        baseFont: FontBaseMetrics;
        glyphs: Record<number, GlyphData>;
        watermarks: Record<number, ShapeRings | null>;
        advanceWidths: Record<number, number>;
    }) => {
        if (!activeFontLayer) return;
        const isFirstBaseFont = !activeFontLayer.baseFont;
        const container = getOrCreateShapeLayerGroup(activeFontLayer.id);
        const newShapeEntries: Record<string, { instance: SvgShape; label: string }> = {};
        const mergedGlyphs = { ...pending.glyphs };
        for (const [key, existing] of Object.entries(activeFontLayer.glyphs)) {
            if (existing.variants.length > 0) mergedGlyphs[Number(key)] = existing;
        }
        const usedLabels = Object.values(shapes).map(s => s.label).filter((l): l is string => !!l);
        for (const unicode of DEFAULT_UNICODE_ORDER) {
            const glyph = mergedGlyphs[unicode];
            const watermark = pending.watermarks[unicode];
            if (!glyph || glyph.variants.length > 0 || !watermark) continue;
            const t = getGlyphBaselineTransform(unicode, { ...activeFontLayer, baseFont: pending.baseFont });
            const origin = getCellOrigin(unicode);
            if (!t || !origin) continue;
            const worldRings = transformRingsToCell(watermark, t);
            const instance = createSvgShape(container, worldRings);
            (instance.node as SVGElement).classList.add('dumb-shape');
            const shapeId = imgUid();
            elementToShapeIdRef.current.set(instance.node, shapeId);
            const glyphChar = unicodeToChar(unicode);
            const label = computeDefaultGlyphLabel(glyphChar, usedLabels);
            usedLabels.push(label);
            mergedGlyphs[unicode] = {
                ...glyph,
                activeVariantIndex: 0,
                variants: [{
                    id: `${unicode}-0`, weight: 1,
                    module: { id: imgUid(), shapes: [shapeId], ops: [] },
                    overrides: {}, originOffset: origin,
                    designMetrics: { capHeight: pending.baseFont.capHeight, xHeight: pending.baseFont.xHeight },
                }],
            };
            // Batched into one setShapes call below (not per-glyph) to avoid ~140 separate state
            // updates for the whole character set.
            newShapeEntries[shapeId] = { instance, label };
        }
        if (Object.keys(newShapeEntries).length > 0) {
            setShapes(prev => {
                const next = { ...prev };
                for (const [shapeId, entry] of Object.entries(newShapeEntries)) {
                    next[shapeId] = { id: shapeId, shapeClass: 'dumb-shape', shapeInstance: entry.instance, label: entry.label, layerId: activeFontLayer.id };
                }
                return next;
            }, activeFontLayer.id);
        }
        const nextName = isFirstBaseFont ? `${pending.baseFont.sourceFamilyName} (1)` : activeFontLayer.name;
        uniUpdateLayerProps(activeFontLayer.id, {
            baseFont: pending.baseFont,
            watermarks: pending.watermarks,
            advanceWidths: pending.advanceWidths,
            glyphs: mergedGlyphs,
            name: nextName,
        } as Partial<FontLayerMeta>);
        setPendingBaseFont(null);
    }, [activeFontLayer, uniUpdateLayerProps, setShapes, getOrCreateShapeLayerGroup, shapes, setPendingBaseFont]);

    // Non-active variants' shapes are marked `isBackground` (existing "click/hover pass through"
    // flag, types.ts's ShapeRecord) instead of hidden -- stays visible (dimmed) so switching
    // variants doesn't make the OTHER strokes vanish entirely, just stop being interactive/
    // editable while you're not on them. "We'll find a custom format later" -- this is the interim
    // stand-in, not the final visual treatment. `shapes` is shapesPerLayer[uniActiveId] (== the
    // font layer's shapes while a font layer is active).
    const applyVariantVisibility = useCallback((unicode: number, activeIdx: number) => {
        if (!activeFontLayer) return;
        const glyph = activeFontLayer.glyphs[unicode];
        if (!glyph) return;
        setShapes(prev => {
            const next = { ...prev };
            glyph.variants.forEach((v, i) => {
                for (const shapeId of v.module.shapes) {
                    if (!next[shapeId]) continue;
                    const isActive = i === activeIdx;
                    next[shapeId] = { ...next[shapeId], isBackground: !isActive };
                    (next[shapeId].shapeInstance.node as SVGElement).style.opacity = isActive ? '1' : '0.35';
                }
            });
            return next;
        }, activeFontLayer.id);
    }, [activeFontLayer, setShapes]);

    const selectGlyphVariant = useCallback((unicode: number, index: number) => {
        if (!activeFontLayer) return;
        const glyph = activeFontLayer.glyphs[unicode];
        if (!glyph) return;
        applyVariantVisibility(unicode, index);
        uniUpdateLayerProps(activeFontLayer.id, {
            glyphs: { ...activeFontLayer.glyphs, [unicode]: { ...glyph, activeVariantIndex: index } },
        } as Partial<FontLayerMeta>);
    }, [activeFontLayer, uniUpdateLayerProps, applyVariantVisibility]);

    const addGlyphVariant = useCallback((unicode: number) => {
        if (!activeFontLayer) return;
        const existingGlyph = activeFontLayer.glyphs[unicode]
            ?? { glyphName: unicodeToChar(unicode), unicode, variants: [], overrides: {} };
        if (existingGlyph.variants.length >= 9) return;
        const newIndex = existingGlyph.variants.length;
        const newVariant = {
            id: `${unicode}-${newIndex}`,
            weight: 1,
            module: { id: imgUid(), shapes: [], ops: [] },
            overrides: {},
            originOffset: getCellOrigin(unicode) ?? undefined,
            designMetrics: activeFontLayer.baseFont
                ? { capHeight: activeFontLayer.baseFont.capHeight, xHeight: activeFontLayer.baseFont.xHeight }
                : undefined,
        };
        const nextGlyph = { ...existingGlyph, variants: [...existingGlyph.variants, newVariant], activeVariantIndex: newIndex };
        applyVariantVisibility(unicode, newIndex); // hides every existing variant's shapes; new one is blank
        uniUpdateLayerProps(activeFontLayer.id, {
            glyphs: { ...activeFontLayer.glyphs, [unicode]: nextGlyph },
        } as Partial<FontLayerMeta>);
    }, [activeFontLayer, uniUpdateLayerProps, applyVariantVisibility]);

    // ROADMAP item 9: deleting a variant used to leave its shapes on the canvas, orphaned (still
    // tagged to the deleted variant's old ids, no longer tracked by anything). Routes through the
    // same `deleteShapes` every other delete path uses (via `deleteShapesRef`, since `deleteShapes`
    // itself is defined further down this file -- same indirection `createShapes` already relies on
    // for the same reason) so undo/redo and the "will corrupt N dependent shapes" warning both
    // apply here too, not just to ordinary shape deletes.
    const deleteGlyphVariant = useCallback((unicode: number, index: number) => {
        if (!activeFontLayer) return;
        const glyph = activeFontLayer.glyphs[unicode];
        if (!glyph || !glyph.variants[index]) return;
        const removed = glyph.variants[index];
        if (removed.module.shapes.length > 0) {
            deleteShapesRef.current(removed.module.shapes, 'action');
        }
        const nextVariants = glyph.variants.filter((_, i) => i !== index);
        const prevActive = glyph.activeVariantIndex ?? 0;
        const nextActive = nextVariants.length === 0 ? 0 : Math.min(prevActive >= index ? Math.max(0, prevActive - 1) : prevActive, nextVariants.length - 1);
        uniUpdateLayerProps(activeFontLayer.id, {
            glyphs: { ...activeFontLayer.glyphs, [unicode]: { ...glyph, variants: nextVariants, activeVariantIndex: nextActive } },
        } as Partial<FontLayerMeta>);
        if (nextVariants.length > 0) applyVariantVisibility(unicode, nextActive);
    }, [activeFontLayer, uniUpdateLayerProps, applyVariantVisibility]);

    // "Drawing in the glyph's bbox means the shape is intended for it, at the currently selected
    // variant" -- any shape on the font layer whose centroid falls inside the selected glyph's
    // cell, and isn't already claimed by ANY variant of ANY glyph, gets auto-assigned to the
    // active variant (same stroke-labeling as the manual "assign selected" button). Runs off
    // `shapes` itself rather than hooking into every individual draw tool's own commit path
    // (dumb/smart/module/brush/vector-path all funnel through different code, but all of them
    // land in this same shapesPerLayer state) -- the "already claimed" check makes it naturally
    // idempotent against shapes the manual button or "Use default glyph" already assigned.
    useEffect(() => {
        if (!isFontMode || !activeFontLayer || activeFontLayer.selectedUnicode == null) return;
        const unicode = activeFontLayer.selectedUnicode;
        const bounds = getCellWorldBounds(unicode);
        if (!bounds) return;
        const claimed = new Set<string>();
        for (const g of Object.values(activeFontLayer.glyphs)) {
            for (const v of g.variants) for (const id of v.module.shapes) claimed.add(id);
        }
        const unclaimedInBounds = Object.entries(shapes).filter(([id, rec]) => {
            if (claimed.has(id)) return false;
            const pts = allExteriorPoints(rec.shapeInstance.rings);
            if (pts.length === 0) return false;
            const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
            const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
            return cx >= bounds.minX && cx <= bounds.maxX && cy >= bounds.minY && cy <= bounds.maxY;
        });
        if (unclaimedInBounds.length === 0) return;

        const glyphChar = unicodeToChar(unicode);
        const existingGlyph = activeFontLayer.glyphs[unicode] ?? { glyphName: glyphChar, unicode, variants: [], overrides: {} };
        const isNewVariant = existingGlyph.variants.length === 0;
        const targetIndex = isNewVariant ? 0 : Math.min(existingGlyph.activeVariantIndex ?? 0, existingGlyph.variants.length - 1);
        const targetVariant = isNewVariant
            ? {
                id: `${unicode}-0`, weight: 1, module: { id: imgUid(), shapes: [], ops: [] }, overrides: {},
                originOffset: getCellOrigin(unicode) ?? undefined,
                designMetrics: activeFontLayer.baseFont
                    ? { capHeight: activeFontLayer.baseFont.capHeight, xHeight: activeFontLayer.baseFont.xHeight }
                    : undefined,
            }
            : existingGlyph.variants[targetIndex];
        const strokeStart = targetVariant.module.shapes.length;
        const newIds = unclaimedInBounds.map(([id]) => id);
        setShapes(prev => {
            const next = { ...prev };
            newIds.forEach((id, i) => {
                if (next[id]) next[id] = { ...next[id], label: computeStrokeLabel(glyphChar, targetIndex, strokeStart + i) };
            });
            return next;
        }, activeFontLayer.id);
        const updatedVariant = { ...targetVariant, module: { ...targetVariant.module, shapes: [...targetVariant.module.shapes, ...newIds] } };
        const nextVariants = isNewVariant ? [updatedVariant] : existingGlyph.variants.map((v, i) => i === targetIndex ? updatedVariant : v);
        uniUpdateLayerProps(activeFontLayer.id, {
            glyphs: { ...activeFontLayer.glyphs, [unicode]: { ...existingGlyph, variants: nextVariants, activeVariantIndex: targetIndex } },
        } as Partial<FontLayerMeta>);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately keyed on `shapes` (new
    // draws) + selectedUnicode; activeFontLayer.glyphs is read fresh each run, not a stale closure
    // issue here since this effect re-runs whenever `shapes` changes.
    }, [shapes, isFontMode, activeFontLayer?.selectedUnicode]);

    // Toggles the I/B on-canvas buttons for one glyph -- the actual style RESOLUTION (which
    // variant to show, which fallback transform to synthesize) happens in the effect below,
    // reactively, from this stored toggle state.
    const toggleGlyphStyleAxis = useCallback((unicode: number, axis: 'italic' | 'bold') => {
        if (!activeFontLayer) return;
        const glyph = activeFontLayer.glyphs[unicode];
        if (!glyph) return;
        const current = glyph.activeStyleToggle ?? { italic: false, bold: false };
        const nextToggle = { ...current, [axis]: !current[axis] };
        uniUpdateLayerProps(activeFontLayer.id, {
            glyphs: { ...activeFontLayer.glyphs, [unicode]: { ...glyph, activeStyleToggle: nextToggle } },
        } as Partial<FontLayerMeta>);
    }, [activeFontLayer, uniUpdateLayerProps]);

    // Applies the font's global `rotation` default PLUS the italic/bold I/B-toggle system to every
    // glyph -- answers "how is transform details expected to work?": until now these were purely
    // stored numbers with no rendering effect at all. Real fonts draw bold/italic as separate
    // masters rather than a mechanical transform (per conversation), so the resolution order per
    // glyph is: (1) does a variant exist tagged with the exact desired style (regular/italic/bold/
    // boldItalic)? show that, unmodified apart from the global rotation. (2) if not, pick a BASIS
    // variant (regular, or -- for the bold+italic combo specifically -- whichever of a dedicated
    // bold/italic variant the font's `styleFallback.boldItalicBasis` prefers) and, only when that
    // axis's fallback mode is 'transform' (not 'defaultFont'), layer its configured operation on
    // top as a live SVG transform fragment -- same non-destructive, reversible mechanism as
    // rotation itself, NOT baked into stored rings. Only AFFINE operations (rotate/translate/
    // scale/skew) can be expressed this way; picking a topology-changing op (buffer, simplify,
    // generate_skeleton, ...) is stored but intentionally not executed here -- that needs a real
    // geometry recompute (a `/api/chain/execute`-style backend call), a separate, larger piece of
    // work (see ROADMAP.md), not something to fake with an SVG attribute.
    useEffect(() => {
        if (!isFontMode || !activeFontLayer) return;
        const { rotation } = activeFontLayer.globalParameters;
        const sf = activeFontLayer.styleFallback;
        const metricsForFollow = activeFontLayer.baseFont;
        const nextGlyphs = { ...activeFontLayer.glyphs };
        let glyphsChanged = false;

        const affineFragment = (operation: string | undefined, params: Record<string, unknown> | undefined): string | null => {
            const prm = params ?? {};
            const num = (k: string, d: number) => { const v = Number(prm[k]); return Number.isFinite(v) ? v : d; };
            switch (operation) {
                case 'rotate': return `rotate(${num('angle', 0)})`;
                case 'scale': return `scale(${num('xfact', 1)} ${num('yfact', 1)})`;
                case 'skew': return `skewX(${num('xs', 0)}) skewY(${num('ys', 0)})`;
                case 'translate': return `translate(${num('xoff', 0)} ${num('yoff', 0)})`;
                default: return null; // buffer/simplify/generate_skeleton/etc -- not affine
            }
        };
        const fragmentForAxis = (axis: 'italic' | 'bold'): string | null => {
            const config = sf[axis];
            if (config.mode !== 'transform') return null;
            return affineFragment(config.operation, config.params);
        };

        for (const [unicodeStr, glyph] of Object.entries(activeFontLayer.glyphs)) {
            const unicode = Number(unicodeStr);
            const toggle = glyph.activeStyleToggle ?? { italic: false, bold: false };
            const desiredStyle: 'regular' | 'italic' | 'bold' | 'boldItalic' =
                toggle.italic && toggle.bold ? 'boldItalic' : toggle.italic ? 'italic' : toggle.bold ? 'bold' : 'regular';
            // ROADMAP item 8: previously always picked the FIRST variant tagged with a given style
            // (findIndex), ignoring `weight`/"odds" entirely once more than one variant shared a
            // tag -- most commonly several untagged/'regular' stylistic-alternate variants on one
            // glyph. Now does a real weighted pick (fontRandom.ts's `selectWeightedVariant`,
            // seeded deterministically from the font's own `randomSeed` + this glyph's unicode, so
            // it's stable between renders and only changes on "Re-roll") among every variant that
            // shares the desired style tag, falling back to the single match (or none) unchanged
            // when there's nothing to weigh between.
            const styleIndex = (s: string) => {
                const matches = glyph.variants
                    .map((v, i) => ({ v, i }))
                    .filter(({ v }) => (v.style ?? 'regular') === s);
                if (matches.length <= 1) return matches[0]?.i ?? -1;
                const rng = makeRng((activeFontLayer.randomSeed * 100003 + unicode) >>> 0);
                const picked = selectWeightedVariant(matches.map(m => m.v), rng);
                return matches.find(m => m.v === picked)?.i ?? matches[0].i;
            };

            let basisIdx = styleIndex(desiredStyle);
            let fallbackAxes: Array<'italic' | 'bold'> = [];
            if (basisIdx < 0) {
                if (desiredStyle === 'regular') {
                    basisIdx = styleIndex('regular');
                } else if (desiredStyle === 'boldItalic') {
                    basisIdx = styleIndex(sf.boldItalicBasis);
                    if (basisIdx < 0) basisIdx = styleIndex('regular');
                    fallbackAxes = sf.boldItalicBasis === 'bold' ? ['italic'] : sf.boldItalicBasis === 'italic' ? ['bold'] : ['italic', 'bold'];
                } else {
                    basisIdx = styleIndex('regular');
                    fallbackAxes = [desiredStyle];
                }
            }
            if (basisIdx < 0) basisIdx = glyph.activeVariantIndex ?? 0;

            if (basisIdx !== (glyph.activeVariantIndex ?? 0)) {
                nextGlyphs[unicode] = { ...glyph, activeVariantIndex: basisIdx };
                glyphsChanged = true;
            }

            const variant = glyph.variants[basisIdx];
            if (!variant) continue;
            const origin = getCellOrigin(unicode);
            const t = getGlyphBaselineTransform(unicode, activeFontLayer);
            if (!origin || !t) continue;
            const pivotX = origin.x + CELL_PAD, pivotY = origin.y + t.baselineY;

            const fragments: string[] = [];
            // ROADMAP item 2: "follows spacing" now actually does something for the DEFAULT anchor
            // case (metricAnchors left unset) -- baseline stays the fixed pivot (unchanged from the
            // earlier "blue line never moves" decision), and the top edge (capHeight for an
            // uppercase/other glyph, xHeight for lowercase) stretches by `current / design`, where
            // `design` is the metric value in effect when this variant's geometry was captured
            // (`variant.designMetrics`). A pivot-based `scale(1, ratio)` is unit-independent -- it
            // reproduces the same result regardless of the cell's own world-space scale factor, so
            // no separate per-cell math is needed here. Full per-edge `metricAnchors` (custom
            // line/move-vs-stretch, xFollow) is still not consumed -- deferred, same as before.
            if (variant.followsMetrics !== false && metricsForFollow && variant.designMetrics) {
                const ch = unicodeToChar(unicode);
                const isLower = ch.length === 1 && ch === ch.toLowerCase() && ch !== ch.toUpperCase();
                const designTop = isLower ? variant.designMetrics.xHeight : variant.designMetrics.capHeight;
                const currentTop = isLower ? metricsForFollow.xHeight : metricsForFollow.capHeight;
                if (designTop !== 0) {
                    const scaleY = currentTop / designTop;
                    if (Math.abs(scaleY - 1) > 1e-6) fragments.push(`scale(1,${scaleY})`);
                }
            }
            // ROADMAP item 1's other gap: rotation/position had `*Randomization` bags in the type
            // (`GlyphTransformParams`) and even a shared resolver already built (`fontRandom.ts`'s
            // `resolveRandomized`, previously written but never actually called from anywhere) --
            // now consumed here, per glyph, seeded deterministically off `randomSeed + unicode`
            // (a DIFFERENT mixing constant than the weighted-variant-pick rng above, so the two
            // draws don't correlate) so re-roll changes them together with everything else that's
            // seeded, and a fixed seed always reproduces the same result.
            const rngPos = makeRng((activeFontLayer.randomSeed * 7919 + unicode * 104729 + 1) >>> 0);
            const effRotation = resolveRandomized(rotation, activeFontLayer.globalParameters.rotationRandomization, rngPos);
            const effPosX = resolveRandomized(activeFontLayer.globalParameters.positionX, activeFontLayer.globalParameters.positionXRandomization, rngPos);
            const effPosY = resolveRandomized(activeFontLayer.globalParameters.positionY, activeFontLayer.globalParameters.positionYRandomization, rngPos);
            if (effRotation) fragments.push(`rotate(${effRotation})`);
            for (const axis of fallbackAxes) {
                const f = fragmentForAxis(axis);
                if (f) fragments.push(f);
            }
            const pivoted = fragments.length
                ? `translate(${pivotX} ${pivotY}) ${fragments.join(' ')} translate(${-pivotX} ${-pivotY})`
                : '';
            // Position is a plain outer nudge (shifts the whole glyph, pivot included), not part of
            // the pivot-wrapped fragments above -- rotating/scaling "around a moved pivot" would be
            // a different (and less intuitive) effect than "rotate in place, then shift".
            const transformStr = (effPosX || effPosY)
                ? `translate(${effPosX} ${effPosY}) ${pivoted}`.trim()
                : pivoted;
            // "Independent glyph fill and stroke rendering" (FONT_CREATOR.md §15) -- a live style
            // attribute, same non-destructive principle as the transform above, never baked into
            // the stored path. Only `width` is consumed here; `wiggle` would need real geometry
            // perturbation (a path-resampling pass), not just a style attribute, so it's left for
            // a later pass alongside underline/strikethrough (both genuinely belong to a run of
            // TEXT, not an isolated grid cell -- correctly gated behind the text-tool integration
            // in item 5, not attempted here).
            const strokeWidth = activeFontLayer.globalParameters.stroke?.width ?? 0;
            for (const shapeId of variant.module.shapes) {
                const rec = shapes[shapeId];
                if (!rec) continue;
                const node = rec.shapeInstance.node as SVGElement;
                node.setAttribute('transform', transformStr);
                if (strokeWidth > 0) {
                    node.style.stroke = '#000';
                    node.style.strokeWidth = String(strokeWidth);
                } else {
                    node.style.stroke = '';
                    node.style.strokeWidth = '';
                }
            }
        }
        if (glyphsChanged) {
            uniUpdateLayerProps(activeFontLayer.id, { glyphs: nextGlyphs } as Partial<FontLayerMeta>);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- uniUpdateLayerProps is stable
    // (useCallback in useUnifiedLayers); including it would be a no-op dependency-wise but the
    // `glyphsChanged`-gated call inside must not itself retrigger this same effect in a loop --
    // it doesn't, since the write only happens when basisIdx actually differs from what's stored.
    }, [isFontMode, activeFontLayer, shapes]);

    const setGlyphVariantWeight = useCallback((unicode: number, variantId: string, weight: number) => {
        if (!activeFontLayer) return;
        const glyph = activeFontLayer.glyphs[unicode];
        if (!glyph) return;
        const nextGlyph = { ...glyph, variants: glyph.variants.map(v => v.id === variantId ? { ...v, weight } : v) };
        uniUpdateLayerProps(activeFontLayer.id, {
            glyphs: { ...activeFontLayer.glyphs, [unicode]: nextGlyph },
        } as Partial<FontLayerMeta>);
    }, [activeFontLayer, uniUpdateLayerProps]);

    const setGlyphVariantFollowsMetrics = useCallback((unicode: number, variantId: string, followsMetrics: boolean) => {
        if (!activeFontLayer) return;
        const glyph = activeFontLayer.glyphs[unicode];
        if (!glyph) return;
        const nextGlyph = { ...glyph, variants: glyph.variants.map(v => v.id === variantId ? { ...v, followsMetrics } : v) };
        uniUpdateLayerProps(activeFontLayer.id, {
            glyphs: { ...activeFontLayer.glyphs, [unicode]: nextGlyph },
        } as Partial<FontLayerMeta>);
    }, [activeFontLayer, uniUpdateLayerProps]);

    const setGlyphVariantStyle = useCallback((unicode: number, variantId: string, style: 'regular' | 'italic' | 'bold' | 'boldItalic') => {
        if (!activeFontLayer) return;
        const glyph = activeFontLayer.glyphs[unicode];
        if (!glyph) return;
        // Only one variant per glyph may own a given non-regular style tag (the resolution effect
        // looks up "the" italic/bold/boldItalic variant by style) -- assigning it here strips that
        // tag from whichever OTHER variant held it, so the "this IS the bold one" designation
        // always stays unique per glyph, no separate uniqueness-guard UI needed.
        const nextVariants = glyph.variants.map(v => {
            if (v.id === variantId) return { ...v, style };
            if (style !== 'regular' && (v.style ?? 'regular') === style) return { ...v, style: 'regular' as const };
            return v;
        });
        uniUpdateLayerProps(activeFontLayer.id, {
            glyphs: { ...activeFontLayer.glyphs, [unicode]: { ...glyph, variants: nextVariants } },
        } as Partial<FontLayerMeta>);
    }, [activeFontLayer, uniUpdateLayerProps]);

    const setGlyphPairRule = useCallback((leftGlyphName: string, rightGlyphName: string, dx: number, dy: number) => {
        if (!activeFontLayer) return;
        const key = `${leftGlyphName}|${rightGlyphName}`;
        const existing = activeFontLayer.pairRules[key];
        uniUpdateLayerProps(activeFontLayer.id, {
            pairRules: { ...activeFontLayer.pairRules, [key]: { ...existing, dx, dy, zOrder: existing?.zOrder ?? 'normal' } },
        } as Partial<FontLayerMeta>);
    }, [activeFontLayer, uniUpdateLayerProps]);

    const setGlyphPairRandomization = useCallback((leftGlyphName: string, rightGlyphName: string, axis: 'dx' | 'dy', min: number, max: number) => {
        if (!activeFontLayer) return;
        const key = `${leftGlyphName}|${rightGlyphName}`;
        const existing = activeFontLayer.pairRules[key] ?? { dx: 0, dy: 0, zOrder: 'normal' as const };
        const randKey = axis === 'dx' ? 'dxRandomization' : 'dyRandomization';
        uniUpdateLayerProps(activeFontLayer.id, {
            pairRules: { ...activeFontLayer.pairRules, [key]: { ...existing, [randKey]: { min, max } } },
        } as Partial<FontLayerMeta>);
    }, [activeFontLayer, uniUpdateLayerProps]);

    // ROADMAP item 9's remaining gap: a shape drawn OUTSIDE the selected glyph's cell bounds (so
    // the auto-assign-on-draw effect never claims it) and not on a linked layer (so the "import
    // shape" picker doesn't offer it either) previously had no path into a variant at all. Assigns
    // whatever's currently SELECTED on canvas (this font layer's own shapes only, unclaimed by any
    // existing variant) into the glyph currently focused on the grid -- same stroke-labeling/
    // target-variant-resolution tail as auto-assign-on-draw and "import shape".
    const assignSelectedShapesToActiveVariant = useCallback(() => {
        if (!activeFontLayer || activeFontLayer.selectedUnicode == null) return;
        const unicode = activeFontLayer.selectedUnicode;
        const claimed = new Set<string>();
        for (const g of Object.values(activeFontLayer.glyphs)) {
            for (const v of g.variants) for (const id of v.module.shapes) claimed.add(id);
        }
        const idsToAssign = selectedShapeIds.map(([id]) => id).filter(id => shapes[id] && !claimed.has(id));
        if (idsToAssign.length === 0) return;
        const glyphChar = unicodeToChar(unicode);
        const existingGlyph = activeFontLayer.glyphs[unicode] ?? { glyphName: glyphChar, unicode, variants: [], overrides: {} };
        const isNewVariant = existingGlyph.variants.length === 0;
        const targetIndex = isNewVariant ? 0 : Math.min(existingGlyph.activeVariantIndex ?? 0, existingGlyph.variants.length - 1);
        const targetVariant = isNewVariant
            ? {
                id: `${unicode}-0`, weight: 1, module: { id: imgUid(), shapes: [], ops: [] }, overrides: {},
                originOffset: getCellOrigin(unicode) ?? undefined,
                designMetrics: activeFontLayer.baseFont
                    ? { capHeight: activeFontLayer.baseFont.capHeight, xHeight: activeFontLayer.baseFont.xHeight }
                    : undefined,
            }
            : existingGlyph.variants[targetIndex];
        const strokeStart = targetVariant.module.shapes.length;
        setShapes(prev => {
            const next = { ...prev };
            idsToAssign.forEach((id, i) => {
                if (next[id]) next[id] = { ...next[id], label: computeStrokeLabel(glyphChar, targetIndex, strokeStart + i) };
            });
            return next;
        }, activeFontLayer.id);
        const updatedVariant = { ...targetVariant, module: { ...targetVariant.module, shapes: [...targetVariant.module.shapes, ...idsToAssign] } };
        const nextVariants = isNewVariant ? [updatedVariant] : existingGlyph.variants.map((v, i) => i === targetIndex ? updatedVariant : v);
        uniUpdateLayerProps(activeFontLayer.id, {
            glyphs: { ...activeFontLayer.glyphs, [unicode]: { ...existingGlyph, variants: nextVariants, activeVariantIndex: targetIndex } },
        } as Partial<FontLayerMeta>);
    }, [activeFontLayer, selectedShapeIds, shapes, uniUpdateLayerProps, setShapes]);

    // Candidate shapes for the on-canvas "import shape" picker: every shape on any of this font
    // layer's linked input layers (original idea note: "import shapes from other layers here").
    const importCandidates = useMemo(() => {
        if (!activeFontLayer) return [];
        return activeFontLayer.linkedInputLayerIds.flatMap(layerId =>
            Object.values(shapesPerLayer[layerId] ?? {}).map(rec => ({ id: rec.id, label: rec.label ?? rec.id }))
        );
    }, [activeFontLayer, shapesPerLayer]);

    // Clones a shape from a linked layer, centers it in the target glyph's cell (original idea
    // note: "inserted centered in the letter field"), and assigns it into the active variant --
    // same stroke-labeling/assignment tail as the other insertion paths above.
    const importShapeIntoGlyph = useCallback((unicode: number, sourceShapeId: string) => {
        if (!activeFontLayer) return;
        let sourceRec: ShapeRecord | undefined;
        for (const layerId of activeFontLayer.linkedInputLayerIds) {
            if (shapesPerLayer[layerId]?.[sourceShapeId]) { sourceRec = shapesPerLayer[layerId][sourceShapeId]; break; }
        }
        const bounds = getCellWorldBounds(unicode);
        if (!sourceRec || !bounds) return;
        const srcPts = allExteriorPoints(sourceRec.shapeInstance.rings);
        if (srcPts.length === 0) return;
        const srcMinX = Math.min(...srcPts.map(p => p[0])), srcMaxX = Math.max(...srcPts.map(p => p[0]));
        const srcMinY = Math.min(...srcPts.map(p => p[1])), srcMaxY = Math.max(...srcPts.map(p => p[1]));
        const srcCenterX = (srcMinX + srcMaxX) / 2, srcCenterY = (srcMinY + srcMaxY) / 2;
        const targetCenterX = (bounds.minX + bounds.maxX) / 2, targetCenterY = (bounds.minY + bounds.maxY) / 2;
        const dx = targetCenterX - srcCenterX, dy = targetCenterY - srcCenterY;
        const movedRings = cloneRings(sourceRec.shapeInstance.rings).map(({ exterior, holes }) => ({
            exterior: exterior.map(([x, y]) => [x + dx, y + dy] as [number, number]),
            holes: holes.map(h => h.map(([x, y]) => [x + dx, y + dy] as [number, number])),
        }));
        const container = getOrCreateShapeLayerGroup(activeFontLayer.id);
        const instance = createSvgShape(container, movedRings);
        (instance.node as SVGElement).classList.add('dumb-shape');
        const shapeId = imgUid();
        elementToShapeIdRef.current.set(instance.node, shapeId);
        const glyphChar = unicodeToChar(unicode);
        const existingGlyph = activeFontLayer.glyphs[unicode] ?? { glyphName: glyphChar, unicode, variants: [], overrides: {} };
        const activeIndex = existingGlyph.variants.length > 0 ? (existingGlyph.activeVariantIndex ?? 0) : 0;
        const isNewVariant = existingGlyph.variants.length === 0;
        const targetVariant = isNewVariant
            ? {
                id: `${unicode}-0`, weight: 1, module: { id: imgUid(), shapes: [], ops: [] }, overrides: {},
                originOffset: getCellOrigin(unicode) ?? undefined,
                designMetrics: activeFontLayer.baseFont
                    ? { capHeight: activeFontLayer.baseFont.capHeight, xHeight: activeFontLayer.baseFont.xHeight }
                    : undefined,
            }
            : existingGlyph.variants[activeIndex];
        const label = computeStrokeLabel(glyphChar, activeIndex, targetVariant.module.shapes.length);
        setShapes(prev => ({
            ...prev,
            [shapeId]: { id: shapeId, shapeClass: 'dumb-shape', shapeInstance: instance, label, layerId: activeFontLayer.id },
        }), activeFontLayer.id);
        const updatedVariant = { ...targetVariant, module: { ...targetVariant.module, shapes: [...targetVariant.module.shapes, shapeId] } };
        const nextVariants = isNewVariant ? [updatedVariant] : existingGlyph.variants.map((v, i) => i === activeIndex ? updatedVariant : v);
        uniUpdateLayerProps(activeFontLayer.id, {
            glyphs: { ...activeFontLayer.glyphs, [unicode]: { ...existingGlyph, variants: nextVariants, activeVariantIndex: activeIndex } },
        } as Partial<FontLayerMeta>);
    }, [activeFontLayer, shapesPerLayer, setShapes, getOrCreateShapeLayerGroup, uniUpdateLayerProps]);

    // ROADMAP item 6a: the only remaining gap in the italic/bold fallback system -- a
    // topology-changing fallback op (Buffer, the default for Bold; also Simplify/Skeleton/etc) has
    // no live SVG-transform equivalent, so it was stored in `styleFallback` but never actually
    // executed. Reuses the SAME `/api/chain/execute` round-trip `ChainModulesPanel.tsx` already
    // uses for live chain previews -- builds a one-op synthetic chain (the basis/regular variant's
    // shapes -> the configured operation+params) and renders the returned polygons as an overlay,
    // exactly like a Shape Module's own live preview. Scoped to the CURRENTLY SELECTED glyph only
    // (not all ~147) to avoid firing a network request per glyph on every render; the affine cases
    // (Move/Rotate/Scale/Skew) still resolve synchronously/locally in the transform-resolution
    // effect above and never reach this one. Known limitation: this preview doesn't compose with
    // the glyph's own rotation/metric-stretch transform fragments (a real backend recompute isn't
    // a cheap SVG-attribute layer) -- acceptable for now since Buffer-as-bold is itself already a
    // rough approximation, not a real hand-drawn master.
    const [fontFallbackGeometry, setFontFallbackGeometry] = useState<Record<number, ShapeRings | null>>({});
    useEffect(() => {
        if (!isFontMode || !activeFontLayer || activeFontLayer.selectedUnicode == null) return;
        const unicode = activeFontLayer.selectedUnicode;
        const glyph = activeFontLayer.glyphs[unicode];
        const clear = () => setFontFallbackGeometry(prev => (prev[unicode] !== undefined && prev[unicode] !== null ? { ...prev, [unicode]: null } : prev));
        if (!glyph) { clear(); return; }
        const toggle = glyph.activeStyleToggle ?? { italic: false, bold: false };
        const desiredStyle: 'regular' | 'italic' | 'bold' | 'boldItalic' =
            toggle.italic && toggle.bold ? 'boldItalic' : toggle.italic ? 'italic' : toggle.bold ? 'bold' : 'regular';
        const styleIdx = (s: string) => glyph.variants.findIndex(v => (v.style ?? 'regular') === s);
        if (desiredStyle === 'regular' || styleIdx(desiredStyle) >= 0) { clear(); return; } // dedicated variant covers it
        const sf = activeFontLayer.styleFallback;
        const axes: Array<'italic' | 'bold'> = desiredStyle === 'boldItalic' ? ['italic', 'bold'] : [desiredStyle];
        const AFFINE_OPS = new Set(['rotate', 'scale', 'skew', 'translate']);
        const axisNeedingBackend = axes.find(a => sf[a].mode === 'transform' && sf[a].operation && !AFFINE_OPS.has(sf[a].operation!));
        if (!axisNeedingBackend) { clear(); return; }
        const basisIdx = styleIdx('regular') >= 0 ? styleIdx('regular') : (glyph.activeVariantIndex ?? 0);
        const basisVariant = glyph.variants[basisIdx];
        if (!basisVariant || basisVariant.module.shapes.length === 0) { clear(); return; }
        const config = sf[axisNeedingBackend];
        let cancelled = false;
        (async () => {
            const chain = {
                id: imgUid(), shapes: basisVariant.module.shapes,
                ops: [{ id: imgUid(), operation: config.operation!, params: config.params ?? {}, paramModes: {}, secondaryInput: { id: imgUid(), shapes: [], ops: [] }, collapsed: false }],
            };
            try {
                const res = await fetch('/api/chain/execute', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ chain, shapes: shapesDataForPattern, channels: useEditorStore.getState().channels }),
                });
                const data = await res.json();
                if (cancelled) return;
                if (Array.isArray(data.polygons) && data.polygons.length > 0) {
                    const rings: ShapeRings = data.polygons.map((poly: number[][][]) => ({ exterior: poly[0], holes: poly.slice(1) }));
                    setFontFallbackGeometry(prev => ({ ...prev, [unicode]: rings }));
                } else {
                    clear();
                }
            } catch { /* leave whatever was there -- a transient fetch failure shouldn't blank the preview */ }
        })();
        return () => { cancelled = true; };
    }, [isFontMode, activeFontLayer, shapesDataForPattern]);

    // Hides the basis variant's own (unmodified) shapes while its fallback overlay is showing --
    // otherwise the real geometry and the buffered/simplified/etc. preview would render on top of
    // each other. Restores full opacity once the overlay clears (toggle off, or a dedicated variant
    // for that style gets tagged/added).
    useEffect(() => {
        if (!isFontMode || !activeFontLayer || activeFontLayer.selectedUnicode == null) return;
        const unicode = activeFontLayer.selectedUnicode;
        const glyph = activeFontLayer.glyphs[unicode];
        if (!glyph) return;
        const hasOverlay = !!fontFallbackGeometry[unicode];
        const basisIdx = glyph.variants.findIndex(v => (v.style ?? 'regular') === 'regular');
        const basisVariant = glyph.variants[basisIdx >= 0 ? basisIdx : (glyph.activeVariantIndex ?? 0)];
        if (!basisVariant) return;
        setShapes(prev => {
            let changed = false;
            const next = { ...prev };
            for (const shapeId of basisVariant.module.shapes) {
                if (!next[shapeId]) continue;
                const targetOpacity = hasOverlay ? '0' : '1';
                if ((next[shapeId].shapeInstance.node as SVGElement).style.opacity !== targetOpacity) {
                    next[shapeId] = { ...next[shapeId] };
                    (next[shapeId].shapeInstance.node as SVGElement).style.opacity = targetOpacity;
                    changed = true;
                }
            }
            return changed ? next : prev;
        }, activeFontLayer.id);
    }, [isFontMode, activeFontLayer, fontFallbackGeometry, setShapes]);

    // ROADMAP item 3a: the pair-rule preview (FontGrid.tsx's "Pair with..." picker) previously
    // always rendered the base-font WATERMARK for the candidate glyph, never its actual drawn
    // variant -- so a pair preview never reflected any real editing you'd done. Collects each
    // glyph's currently ACTIVE variant's real shape geometry (already in world/canvas coordinates,
    // same space every other shape lives in) into a map FontGrid can offset by (candidate cell
    // origin -> focused cell origin + dx/dy) instead of re-deriving a design-space watermark
    // transform. Only real cost is a cheap per-glyph rings collection (no geometry ops), gated on
    // `isFontMode` so it's a no-op everywhere else.
    const activeVariantRingsByUnicode = useMemo(() => {
        if (!isFontMode || !activeFontLayer) return {} as Record<number, ShapeRings | null>;
        const map: Record<number, ShapeRings | null> = {};
        for (const [unicodeStr, glyph] of Object.entries(activeFontLayer.glyphs)) {
            const variant = glyph.variants[glyph.activeVariantIndex ?? 0];
            if (!variant || variant.module.shapes.length === 0) continue;
            const rings: ShapeRings = [];
            for (const shapeId of variant.module.shapes) {
                const rec = shapes[shapeId];
                if (rec) rings.push(...rec.shapeInstance.rings);
            }
            if (rings.length > 0) map[Number(unicodeStr)] = rings;
        }
        return map;
    }, [isFontMode, activeFontLayer, shapes]);

    // ROADMAP item 5, first real slice: font layers available for the Text tool to render through
    // (any 'font'-kind layer in the project, not just the currently active one -- the text tool
    // can be used while a Shapes layer is active).
    const fontLayerOptionsForTextTool = useMemo(() =>
        uniLayers.filter((l): l is FontLayerMeta => l.kind === 'font')
            .map(l => ({ id: l.id, name: l.name })),
        [uniLayers]);

    // Resolves a text string through a Font Creator layer's own drawn glyph variants (weighted-
    // pick already baked into `activeVariantIndex` by the style-resolution effect, pair-rule dx/dy
    // between consecutive glyphs) instead of the Text tool's usual opentype.js `fontUrl` path --
    // returns an SVG path 'd' string so it can reuse the EXACT SAME insert flow
    // (`insertTextShape`/`svgPathDToRings`) as browser-font text, no parallel shape-creation path
    // needed. Single-line only (first line of `text`) and doesn't compose the glyph's own live
    // rotation/metric-stretch/stroke transforms (those are SVG attributes on the ORIGINAL shape
    // nodes, not baked into `.rings`) -- known, deliberate simplifications for this first slice;
    // per-run bold/italic/underline/strikethrough/superscript/subscript/forced-variant/re-roll
    // (needing a real rich-text selection model) are a separate, larger follow-up.
    const layoutFontLayerText = useCallback((fontLayerId: string, text: string, fontSize: number, charStyles?: CharStyle[]): string | null => {
        const layer = uniLayers.find(l => l.id === fontLayerId && l.kind === 'font') as FontLayerMeta | undefined;
        if (!layer) return null;
        const layerShapes = shapesPerLayer[fontLayerId] ?? {};
        const line = (text.split('\n')[0] ?? '');
        if (!line) return null;
        let penX = 0;
        let prevGlyphName: string | null = null;
        const mergedRings: ShapeRings = [];
        // ROADMAP: per-run rich text (bold/italic/underline/strikethrough) for font-layer text,
        // mirroring the per-character `charStyles` model already built for ordinary opentype.js
        // browser-font text (`TextToolPanel.tsx`) -- bold is the same "stamp a few offset copies"
        // approximation (no bold master loaded here either), italic a real shear on the glyph's
        // own already-drawn ring points. `underline`/`strikethrough` become per-CONTIGUOUS-RUN
        // bars (one shape per run, not per glyph) when `charStyles` carries per-char flags;
        // falling back to the font-wide `globalParameters` toggle (whole line, one bar) when no
        // `charStyles` is given at all keeps the plain-toggle behavior built last pass working.
        const BOLD_STAMP: [number, number][] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
        // Pre-scale (world-unit) equivalent of textToPathD's `fontSize * 0.012` bold-stamp offset:
        // this function's own geometry is later uniformly scaled by `k = fontSize/worldUnitsPerEm`
        // (see below), so a fontSize-PROPORTIONAL offset in the final output is just the constant
        // `0.012 * worldUnitsPerEm` here, independent of the actual requested fontSize.
        const boldOffset = 0.012 * ((CELL_SIZE - 2 * CELL_PAD) * 0.65);
        let underlineRunStart: number | null = null;
        let strikeRunStart: number | null = null;
        const runBars: ShapeRings = [];
        const closeRun = (startRef: number | null, y: number, thickness: number) => {
            if (startRef === null) return;
            runBars.push({ exterior: [[startRef, y], [penX, y], [penX, y + thickness], [startRef, y + thickness]], holes: [] });
        };
        const uOff = layer.globalParameters.underline, sOff = layer.globalParameters.strikethrough;
        Array.from(line).forEach((ch, charIdx) => {
            const unicode = ch.codePointAt(0);
            if (unicode == null) return;
            const style = charStyles?.[charIdx];
            const glyph = layer.glyphs[unicode];
            const variant = glyph?.variants[glyph.activeVariantIndex ?? 0];
            const origin = getCellOrigin(unicode);
            const t = getGlyphBaselineTransform(unicode, layer);
            const advance = layer.advanceWidths[unicode] ?? CELL_SIZE * 0.5;
            const startX = penX;
            if (!glyph || !variant || !origin || !t || variant.module.shapes.length === 0) {
                penX += advance; // no drawn glyph (e.g. space) -- just advance the pen
                prevGlyphName = glyph?.glyphName ?? null;
                return;
            }
            let dx = 0, dy = 0;
            if (prevGlyphName) {
                const rule = layer.pairRules[`${prevGlyphName}|${glyph.glyphName}`];
                dx = rule?.dx ?? 0; dy = rule?.dy ?? 0;
            }
            const shiftX = penX + dx - origin.x;
            const shiftY = dy - (origin.y + t.baselineY);
            const stamps = style?.bold ? BOLD_STAMP : [[0, 0] as [number, number]];
            for (const shapeId of variant.module.shapes) {
                const rec = layerShapes[shapeId];
                if (!rec) continue;
                for (const { exterior, holes } of rec.shapeInstance.rings) {
                    for (const [bx, by] of stamps) {
                        const place = ([x, y]: [number, number]): [number, number] => {
                            const sx = x + shiftX + bx * boldOffset, sy = y + shiftY + by * boldOffset;
                            // Italic shear around this glyph's own baseline (sy relative to the
                            // shared world baseline y=0, matching textToPathD's shear convention).
                            return style?.italic ? [sx - sy * 0.22, sy] : [sx, sy];
                        };
                        mergedRings.push({ exterior: exterior.map(place), holes: holes.map(h => h.map(place)) });
                    }
                }
            }
            if (charStyles) {
                if (style?.underline) { if (underlineRunStart === null) underlineRunStart = startX; }
                else { closeRun(underlineRunStart, uOff.offsetY, uOff.thickness); underlineRunStart = null; }
                if (style?.strikethrough) { if (strikeRunStart === null) strikeRunStart = startX; }
                else { closeRun(strikeRunStart, sOff.offsetY, sOff.thickness); strikeRunStart = null; }
            }
            penX += advance + dx;
            prevGlyphName = glyph.glyphName;
        });
        if (charStyles) {
            closeRun(underlineRunStart, uOff.offsetY, uOff.thickness);
            closeRun(strikeRunStart, sOff.offsetY, sOff.thickness);
        }
        if (mergedRings.length === 0) return null;
        const addRunBar = (cfg: GlyphTransformParams['underline']) => {
            if (!cfg.enabled) return;
            const y0 = cfg.offsetY, y1 = cfg.offsetY + cfg.thickness;
            const x0 = -cfg.startX, x1 = penX + cfg.endX;
            if (x1 <= x0) return;
            mergedRings.push({ exterior: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], holes: [] });
        };
        if (charStyles) {
            mergedRings.push(...runBars);
        } else {
            // No per-char styling at all -- fall back to the font-wide whole-line toggle built
            // last pass (see FontGlobalParamsPanel.tsx).
            addRunBar(uOff);
            addRunBar(sOff);
        }
        // Uniform scale from the origin -- keeps every glyph's shared baseline (y=0, since each
        // glyph was already shifted by -(origin.y + baselineY) above) fixed while resizing to the
        // requested fontSize. `worldUnitsPerEm` = (CELL_SIZE - 2*CELL_PAD) * 0.65 is a CONSTANT
        // regardless of the font's own unitsPerEm -- getGlyphBaselineTransform's
        // `scale = innerSize*0.65/unitsPerEm` means `scale * unitsPerEm` always cancels out to
        // this same value, so it's the real "world units per em" every glyph already renders at.
        const worldUnitsPerEm = (CELL_SIZE - 2 * CELL_PAD) * 0.65;
        const k = fontSize / worldUnitsPerEm;
        const scaledRings: ShapeRings = mergedRings.map(({ exterior, holes }) => ({
            exterior: exterior.map(([x, y]) => [x * k, y * k] as [number, number]),
            holes: holes.map(h => h.map(([x, y]) => [x * k, y * k] as [number, number])),
        }));
        return fontRingsToPathD(scaledRings);
    }, [uniLayers, shapesPerLayer]);

    return {
        selectAndZoomToGlyph,
        useDefaultGlyphAsVariant,
        composeAccentedGlyph,
        composableAccentedUnicodes,
        applyPendingBaseFont,
        applyVariantVisibility,
        selectGlyphVariant,
        addGlyphVariant,
        deleteGlyphVariant,
        toggleGlyphStyleAxis,
        setGlyphVariantWeight,
        setGlyphVariantFollowsMetrics,
        setGlyphVariantStyle,
        setGlyphPairRule,
        setGlyphPairRandomization,
        assignSelectedShapesToActiveVariant,
        importCandidates,
        importShapeIntoGlyph,
        fontFallbackGeometry,
        activeVariantRingsByUnicode,
        fontLayerOptionsForTextTool,
        layoutFontLayerText,
    };
}
