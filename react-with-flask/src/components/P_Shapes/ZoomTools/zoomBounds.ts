// Single source of truth for zoom bounds, app-wide -- every consumer below must derive from this
// file, never redeclare a separate copy.
//
// ZOOM_MIN is a real, enforced lower clamp (ZoomInput.tsx's text field/buttons/joystick,
// usePanZoom.ts's scroll-wheel handler all clamp to it -- zooming out has a genuine floor).
//
// BUG FIX/REVERT ("is there still a reason to have a maximum zoom at all? ... no maximum, let it
// continue infinitely" -> live repro found a real reason): first tried removing ZOOM_MAX as an
// upper clamp entirely. Live-tested with a Playwright probe comparing the SVG's actual
// `getScreenCTM()` scale against the mathematically expected one across zoom=1e3..1e12: they
// track exactly (constant ratio, just the aspect-fit factor) all the way to zoom=1e10, then the
// reported CTM scale collapses to exactly 1 (off by ~10 orders of magnitude) at zoom=1e11 and
// stays broken beyond it -- a real browser-level floating-point limit on how small an SVG
// `viewBox` (`vbSize = 10000 / zoom`) can get before screen<->SVG coordinate transforms stop
// working, confirmed as the root cause of a live bug report ("shapes are created successfully at
// high zoom but aren't visible until zooming back out" -- new points get computed through the
// now-garbage transform and land far outside the tiny viewBox's actual extent). Not something our
// own code can paper over -- it's the browser's own SVG implementation. ZOOM_MAX is a real upper
// clamp again everywhere (ZoomInput.tsx/usePanZoom.ts), raised 10,000x from the old 100,000 to
// 1e9 -- comfortably below the confirmed ~1e10 cliff (a full order of magnitude of margin) while
// still being, for any real workflow, indistinguishable from "no limit" (100,000x more headroom
// than before). It's also still the log-scale reference ceiling `CanvasGridOverlay.tsx`'s
// `globalRamp` measures against for the grid's plus-arm growth curve.
export const ZOOM_MIN = 0.001;
// Per direct request ("make max zoom 100k"): brought back down from 1e9 -- separately, the
// still-unresolved "shapes start to shake" report (ROADMAP) puts the onset of a DIFFERENT,
// unconfirmed-mechanism visual artifact around zoom 200k+, so this also keeps every reachable
// zoom comfortably below that suspected soft threshold, not just the confirmed ~1e10 hard cliff.
export const ZOOM_MAX = 100_000;

/** Rounds to 9 significant figures -- eliminates accumulated floating-point drift from many
 *  successive multiplicative zoom changes (wheel ticks, joystick rate loop, +/- buttons) without
 *  the "fixed decimal places" mistake of an earlier attempt (fine near 100000, but far too coarse
 *  near 0.001 -- confirmed live that zooming out got permanently stuck since 0.005*0.9=0.0045
 *  rounds right back to 0.005). Call this ONLY at the specific multiplicative call sites, not
 *  inside the shared editorStore `setZoom` action -- an earlier attempt rounding there broke shape
 *  drawing elsewhere in the app (some unrelated code path calls `setZoom` expecting an exact
 *  passthrough of whatever it set). */
export function roundZoomSigFigs(zoom: number): number {
    return zoom === 0 ? 0 : Number(zoom.toPrecision(9));
}
