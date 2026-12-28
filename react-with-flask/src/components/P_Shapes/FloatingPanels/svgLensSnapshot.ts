/** ROADMAP ("the top part of [the pop-up window] should be like a lense distorting whatever is
 *  below it... GLASS_MOCKUP.html for inspiration") + the corrected design from discussion (a flat
 *  cached whole-canvas raster breaks down across zoom levels on this app's genuinely infinite-zoom
 *  SVG viewBox -- no single resolution is ever "correct"): rather than caching one big bitmap of
 *  the whole canvas and repositioning/re-cropping it, this rasterizes ONLY the small screen-space
 *  region actually sitting behind a given glass strip (a panel's title bar), fresh, at that
 *  region's own native 1:1 pixel size, every time it's asked to. That keeps it always sharp
 *  regardless of zoom, and keeps the actual rasterization work bounded by the strip's own small
 *  size rather than the whole document.
 *
 *  Mechanism: `getScreenCTM()` maps the live SVG's user-space coordinates to screen pixels --
 *  inverting it maps the strip's own `getBoundingClientRect()` back into SVG user space, giving
 *  exactly the sub-region of the drawing to crop. A cloned copy of the SVG node gets its
 *  `viewBox` rewritten to that sub-region and its pixel `width`/`height` set to the strip's own
 *  screen size, so serializing it and loading it into an `Image` renders EXACTLY that crop at
 *  native resolution -- no separate scaling/cropping step needed after the fact. */

export interface WorldRect { x: number; y: number; w: number; h: number; }

export interface RasterResult { url: string; worldRect: WorldRect; }

/** Maps a screen-space rect into the SVG's own user-space (`WorldRect`) via the inverse of its
 *  current `getScreenCTM()` -- shared by `rasterizeSvgRegion` (what to actually crop) and
 *  `GlassBackdropSync.tsx`'s drift check (has the live viewport wandered too far from a
 *  margin-buffered snapshot's own captured rect to keep reusing it). Maps all 4 corners, not just
 *  opposite ones, since a rotated/skewed CTM (shouldn't happen here, but cheap to be correct)
 *  could make an axis-aligned screen rect map to a non-axis-aligned user-space quad -- taking the
 *  bounding box of all 4 handles that safely. Returns null if there's no valid current CTM. */
export function screenRectToWorldRect(svgEl: SVGSVGElement, screenRect: DOMRect): WorldRect | null {
    const ctm = svgEl.getScreenCTM();
    if (!ctm) return null;
    const inverse = ctm.inverse();
    const corners = [
        [screenRect.left, screenRect.top],
        [screenRect.right, screenRect.top],
        [screenRect.left, screenRect.bottom],
        [screenRect.right, screenRect.bottom],
    ].map(([x, y]) => {
        const pt = svgEl.createSVGPoint();
        pt.x = x; pt.y = y;
        const p = pt.matrixTransform(inverse);
        return [p.x, p.y];
    });
    const xs = corners.map(c => c[0]);
    const ys = corners.map(c => c[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const w = maxX - minX, h = maxY - minY;
    if (!(w > 0) || !(h > 0)) return null;
    return { x: minX, y: minY, w, h };
}

/** Resolves to a snapshot of the SVG content currently behind `screenRect` (rendered at
 *  `destW`x`destH` pixels) PLUS the SVG-user-space (`worldRect`) it actually captured -- callers
 *  doing margin-buffered tracking (see `GlassBackdropSync.tsx`) need that rect to keep mapping the
 *  same pixels onto new screen positions as pan/zoom changes, without re-rasterizing every frame.
 *  Returns null if the SVG has no valid screen CTM yet (e.g. not attached/visible). */
export async function rasterizeSvgRegion(
    svgEl: SVGSVGElement,
    screenRect: DOMRect,
    destW: number,
    destH: number,
): Promise<RasterResult | null> {
    if (destW <= 0 || destH <= 0) return null;
    const worldRect = screenRectToWorldRect(svgEl, screenRect);
    if (!worldRect) return null;
    const { x: minX, y: minY, w, h } = worldRect;

    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('viewBox', `${minX} ${minY} ${w} ${h}`);
    clone.setAttribute('width', String(destW));
    clone.setAttribute('height', String(destH));
    clone.setAttribute('preserveAspectRatio', 'none');

    // BUG FIX (found live -- reported directly: "it is not picking up which elements are selected
    // ... and it seems to generally not pick up the opacity of a layer"): `cloneNode` copies
    // MARKUP only -- attributes and inline styles, never the actual CSS cascade. This app's
    // selection highlighting (`.selected`/`.hovered`, `index.css`) and per-layer opacity/color
    // (`--layer-opacity`/`--layer-color-*` custom properties, set on each layer's own `<g>`) are
    // BOTH driven entirely by class-based stylesheet rules, not inline attributes -- so a clone
    // serialized to a STANDALONE svg document (no access to the live page's stylesheet or custom
    // property values) rendered with none of that, just flat default colors. Fixed the standard
    // way: walk every CLASSED element (the only ones any of these rules could apply to -- a
    // classless element has no cascade-driven override to lose) in the LIVE tree, read its actual
    // resolved `getComputedStyle()`, and stamp the handful of presentation properties that matter
    // onto the CORRESPONDING clone element as a plain inline `style` -- `fill`/`stroke`/
    // `fill-opacity`/`stroke-opacity`/`stroke-width` are all CSS-inherited SVG properties, so
    // stamping them on each classed ancestor `<g>` (not every individual leaf `<path>`) already
    // covers descendants that have no override of their own, without walking the whole document.
    // `cloneNode(true)` preserves DOM order exactly, so the same `querySelectorAll` on both trees
    // (BEFORE the below chrome-stripping, which only touches the clone) lines up index-for-index.
    // BUG FIX (reported live: "shapes inserted via create pattern appear in the svg but are not
    // included in the version you see through the glass frames... unlike shapes you draw via the
    // brush tool or insert via smart shapes... if i then explode the pattern it displays correctly
    // through the glass aswell"): this used to query only `[class]` elements -- correct for an
    // ordinary single-ring shape (the class sits right on its own `<path>`), but WRONG for a group
    // shape (`SvgGroupShape`/`SvgNestedGroupShape`, exactly what Create Pattern produces while
    // "locked"/unexploded): `applyShapeStyleOverride`'s own doc comment (`svg_shape.ts`) explains
    // these are styled via a CSS rule shaped like `"& > g.dumb-shape > path { fill: ... }"` -- the
    // CLASS sits on the outer `<g>`, but the rule actually targets the descendant `<path>`, which
    // itself carries NO class at all. That path was never being queried here, so none of its real
    // (class-rule-derived) fill/stroke/opacity ever got captured -- it fell back to the clone's own
    // un-stamped default in the standalone document (no access to the live stylesheet), reading as
    // "missing" through the glass. Exploding a pattern converts it to the per-cell structure other
    // shapes use, which happens to not hit this gap -- exactly what was observed. Fixed by ALSO
    // querying every `<path>`, not just classed elements -- each one gets ITS OWN correctly-
    // resolved `getComputedStyle` (which already accounts for an ancestor class's descendant-
    // combinator rule, same as the live render does) stamped directly onto it, regardless of
    // whether it personally carries a class. A comma-separated selector list is naturally
    // deduplicated by `querySelectorAll` (an element matching more than one part still appears
    // exactly once, in document order), so `cloneNode(true)`'s index-for-index correspondence
    // between the live and clone trees (relied on below) still holds. */
    const liveClassedEls = svgEl.querySelectorAll('[class], path');
    const cloneClassedEls = clone.querySelectorAll('[class], path');
    // BUG FIX (reported live: "the edgecolors are still ignored" + the sharp follow-up catch: "the
    // edges are non scaling stroke - so maybe that source of them being missing"): `vector-effect:
    // non-scaling-stroke` redefines `stroke-width`'s raw number to mean LIVE SCREEN pixels,
    // bypassing the viewBox transform entirely -- so the value `getComputedStyle` returns for it is
    // NOT a world-space measurement at all, unlike every other property here. My clone renders
    // through a completely different internal transform (cropped to `worldRect` THEN downscaled to
    // `destW`/`destH`), so copying that raw number verbatim onto a clone element that ALSO still
    // carries `vector-effect="non-scaling-stroke"` (copied by `cloneNode`) makes the stroke's
    // on-screen size depend on the CLONE's OWN (unrelated) internal scale -- typically shrinking it
    // to a fraction of a pixel, invisible. Fixed by converting it to a genuine WORLD-space width
    // using the LIVE ctm's scale (screen-pixels per world-unit) and explicitly overriding
    // `vector-effect: none` so the clone's normal (viewBox-relative) scaling applies to that
    // corrected value -- since this raster always gets CSS-stretched back to occupy exactly the
    // world rect's own live screen projection, a genuine world-space width round-trips back to the
    // same apparent screen size regardless of any of this function's own crop/downsample factors.
    const liveCtmForStroke = svgEl.getScreenCTM();
    const ctmScale = liveCtmForStroke ? Math.hypot(liveCtmForStroke.a, liveCtmForStroke.b) : 1;
    for (let i = 0; i < liveClassedEls.length; i++) {
        const liveEl = liveClassedEls[i];
        const cloneEl = cloneClassedEls[i] as SVGElement | undefined;
        if (!cloneEl) continue;
        const cs = getComputedStyle(liveEl);
        let strokeWidth = cs.getPropertyValue('stroke-width');
        if (cs.getPropertyValue('vector-effect').includes('non-scaling-stroke') && ctmScale > 0) {
            const rawScreenPx = parseFloat(strokeWidth);
            // Direct feedback: 10% thinner than a literal 1:1 conversion -- purely a glass-backdrop
            // aesthetic tweak, the real canvas's own stroke widths are untouched.
            if (!Number.isNaN(rawScreenPx)) strokeWidth = `${(rawScreenPx / ctmScale) * 0.7}`;
        }
        const inline = [
            `fill:${cs.getPropertyValue('fill')}`,
            `stroke:${cs.getPropertyValue('stroke')}`,
            `fill-opacity:${cs.getPropertyValue('fill-opacity')}`,
            `stroke-opacity:${cs.getPropertyValue('stroke-opacity')}`,
            `stroke-width:${strokeWidth}`,
            `opacity:${cs.getPropertyValue('opacity')}`,
            `visibility:${cs.getPropertyValue('visibility')}`,
            `display:${cs.getPropertyValue('display')}`,
            'vector-effect:none',
        ].join(';');
        cloneEl.setAttribute('style', inline);
    }

    // Overlay UI chrome (selection handles, ghost previews, ...) some of this app's own SVG
    // content mounts as siblings/descendants with these classes -- strip them from the CLONE
    // (never the live SVG) so the lens shows the drawing itself, not selection decoration.
    clone.querySelectorAll('.bbox-handle, .transform-handle, .selected-shapes-bbox').forEach(el => el.remove());

    const xml = new XMLSerializer().serializeToString(clone);
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;

    const img = new Image();
    img.width = destW;
    img.height = destH;
    const loaded = await new Promise<boolean>((resolve) => {
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        img.src = svgDataUrl;
    });
    // TEMPORARY diagnostic (direct report: "that same bug happened often before... its just
    // falling back to show the distortion filter itself" -- i.e. no real backdrop, recurring):
    // this silently returned `null` on a failed image load with NO error surfaced anywhere --
    // the caller's own `.catch()` never even sees this path, since nothing throws. Logging until
    // root-caused; revert to silent once confirmed fixed.
    if (!loaded) { console.error('[glass backdrop] SVG-as-image failed to load', { destW, destH }); return null; }

    const canvas = document.createElement('canvas');
    canvas.width = destW;
    canvas.height = destH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    // BUG FIX (reported live: "when no background color is set the canvas assumes it black - but
    // its white instead"): a fresh canvas is TRANSPARENT, not any particular color -- drawing the
    // SVG (which itself has no opaque background) on top leaves every empty area still transparent.
    // That was invisible back when this encoded to PNG (transparent stayed transparent, so
    // `background-color` on the glass surface showed through correctly), but JPEG has no alpha
    // channel at all -- encoding silently flattens every transparent pixel to BLACK, not this app's
    // actual white canvas background. Fixed by filling the canvas with that background color FIRST,
    // so the JPEG encode bakes in the right base color instead of the format's own default.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, destW, destH);
    ctx.drawImage(img, 0, 0, destW, destH);
    // PERF (reported live: "there is a lag of say half a second until the glass updates"): JPEG
    // encodes markedly faster than PNG for this kind of content. Quality bumped 0.72 -> 0.92 (direct
    // feedback: "the glass effect just looks dirty, pixely... lets try quality everywhere" -- the
    // low quality + half-resolution combination was producing visible block/ringing artifacts,
    // exactly what JPEG is worst at for sharp vector edges/thin lines). Write-gating in
    // `GlassBackdropSync.tsx` already eliminated the ambient per-frame encode cost at rest, so
    // there's headroom for this; revisit downward if frequent zoom/pan reintroduces lag.
    return { url: canvas.toDataURL('image/jpeg', 0.92), worldRect: { x: minX, y: minY, w, h } };
}

/** Cheap, SYNCHRONOUS forward-mapping counterpart to the CTM math above: given a `worldRect` a
 *  snapshot was captured at (possibly slightly stale -- the whole point of the margin-buffered
 *  design, see `GlassBackdropSync.tsx`) and the SVG's CURRENT `getScreenCTM()`, returns where that
 *  same content should be drawn on screen RIGHT NOW to stay visually aligned with the live canvas
 *  as it pans/zooms -- no rasterization involved, just 2 matrix-transformed points, safe to call
 *  every animation frame. Returns null if the SVG has no valid current CTM. */
export function projectWorldRectToScreen(svgEl: SVGSVGElement, worldRect: WorldRect): DOMRect | null {
    const ctm = svgEl.getScreenCTM();
    if (!ctm) return null;
    const p1 = svgEl.createSVGPoint();
    p1.x = worldRect.x; p1.y = worldRect.y;
    const p2 = svgEl.createSVGPoint();
    p2.x = worldRect.x + worldRect.w; p2.y = worldRect.y + worldRect.h;
    const s1 = p1.matrixTransform(ctm);
    const s2 = p2.matrixTransform(ctm);
    const left = Math.min(s1.x, s2.x), top = Math.min(s1.y, s2.y);
    return new DOMRect(left, top, Math.abs(s2.x - s1.x), Math.abs(s2.y - s1.y));
}

/** Finds the live drawing-canvas `<svg>` (P_Shapes.tsx's `#drawing-area` container), or null on
 *  pages/panels where there isn't one (P_Stencil/P_3DEditor don't use this panel primitive today,
 *  but stay defensive rather than assume). */
export function getLiveDrawingSvg(): SVGSVGElement | null {
    return document.querySelector('#drawing-area svg');
}
