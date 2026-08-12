# Changelog

Roadmap items (see `README.md`'s numbering) that have been implemented. Numbers match the
Overview table in `README.md` — an item's number never changes, whether it's still pending there
or listed as done here.

0.10. Cmd+A / Ctrl+A now selects all shapes instead of triggering the browser's default select-all.

0.12. Mirror function added (`ext_mirror` in `shape_operations.py`, backend-only so far — not yet exposed as a pickable operation in ChainModulesPanel's UI). Locked-proportions-by-default for scale not addressed yet.

1.2. Toolbar submenus (all 5 split-buttons) now correctly close when a different toolbar button is clicked — two of them (eraser, lattice) were missing the "close on outside click" effect the other three already had.

1.9. "Fit to Size" button added for image layers — sets zoom/viewBoxCenter so the selected image layer fills the canvas.

2.13. "More" renamed to "Show More" / "Show Less" (toggles based on expanded state).

2.16. Mirror polygon along axis or point — same `ext_mirror` function as 0.12.

2.27. *Partially done.* Shape auto-naming consolidated into one isolated function (`utils/shapeLabels.ts`): no more underscores ("Circular Sectors_1" → "Circular Sectors 1"), and the first shape of a kind is now numbered starting at 1 ("Freehand" → "Freehand 1") instead of staying bare. The n-gon "n-sided Polygon X" special-case naming is still outstanding — needs `ngon.py`'s param shape inspected first.

2.30. `bind_skeleton` is now selectable in ChainModulesPanel's operation list (registered in `_COMBINE_OPS` in `api.py`; it already dispatched correctly on the backend via the same method-dispatch `bind_to_cell` uses).

2.35. Reactive Input pill label changed from "Rx" to "React" in both places it appears (ChainModulesPanel.tsx, SmartShapeForm.tsx).

2.36. Rectangle-selection was genuinely broken, not just a stale note as first assumed — it shared the freehand-lasso mouse handler with `freehand-selection` with no rectangle-specific code path, so dragging it actually drew a freeform lasso. Fixed: mousemove now replaces the polygon's points with the 4-corner rectangle from drag-anchor to current point (same math the dumb-shape rectangle tool uses) instead of accumulating freehand points. Verified by inspecting the live polygon mid-drag — exactly 4 points, axis-aligned.

2.40. Selecting a single Module shape now auto-opens the Shapes Properties panel.

2.45. Backend `ext_select_by_index(default_shape, alternative_shapes, index)` added to `shape_operations.py` — picks one of `[default_shape, *alternative_shapes]` by index, wrapping via modulo for safety. Not yet exposed as a pickable operation in ChainModulesPanel's UI. The roadmap's "non-selected shapes don't need to be built" laziness optimization is not implemented — by the time this function runs, `ShapeModule.build()` has already built all args.

2.47. Right-clicking a toolbar split-button now does the same thing as clicking its dropdown arrow (all 5), instead of showing the browser's context menu.

---

## Non-roadmap cleanup

Bugs/tech-debt found along the way rather than requested features: undo not removing
freshly-drawn shapes; ~2700 lines of dead code removed from an abandoned P_Shapes refactor split
(zero references, superseded by ongoing work on the real file); broken `npm run lint` (missing
`typescript-eslint` package); pattern shapes rendering uncolored (CSS depth mismatch — patterns
nest one level deeper than every other shape type); double-numbered smart shape names ("Circle
Rays 1 1"); API errors showing a bare "HTTP 500" instead of the real message (the JSON error was
always there, just never parsed); backend rolling error log (`api/api_errors.log`, last 200
lines); e2e test suite isolated to a dedicated port so it never has to kill a manually-running dev
server; hexagon dev-auto-insert was originally sized wrong (used raw backend defaults instead of
restoring your last-used lattice settings from localStorage like the Lattice tab itself does) and
interfered with e2e tests (now gated off under `navigator.webdriver`, i.e. any automated browser);
background lattice was fully clickable/hoverable directly on the canvas — now `pointer-events: none`
until selected via the Shapes List; lattice shapes showed up blue (inherited `dumb-shape` styling)
in the Shapes List instead of a distinct color — now grey; the shared ghost/preview polygon
(SmartShapeForm, ChainModulesPanel, LatticeElementForm, CreatePatternPanel, TextToolPanel) stayed
visible on the canvas after switching away from the tab that generated it, since none of those
panels cleared it on unmount — now cleared centrally on every `activeTab` change; **undo/redo audit**
found two real bugs, both traced to `SvgShape.plot()` mutating its DOM node in place so a captured
"old" `shapeInstance` reference was actually the same aliased object as the "new" one: (1) dragging
a shape's body didn't actually revert its position on undo — fixed with a proper `MOVE_SHAPES`
action storing independent oldRings/newRings snapshots, same pattern as the existing MOVE_VERTICES,
and it now skips pushing an action at all when nothing actually moved; (2) `updateShapes()`
silently dropped `label`/`origin`/`skeleton` on every reconstruction (including undo/redo), which is
why a shape could lose its name — now merges into the existing record instead of rebuilding from
scratch. Found but not yet fixed: `deleteVertices()` has the identical aliasing bug, and there are
two competing bbox-resize-finalize implementations (an older inline one and the newer, correct
`BoundingBoxOverlay`-based one) racing on the same drag state — the older one should likely be
removed once confirmed dead.

## Testing infrastructure

Roadmap 2.22 is underway — `react-with-flask/tests/` (Playwright, `npm run test:e2e`) covers
canvas load, draw+undo, and multi-shape draw. A foundation, not full coverage yet.

## Temporary, marked for removal before shipping

The app currently auto-inserts a Hexagon center element + background lattice on load
(`P_Shapes.tsx`, search "TEMP DEV CONVENIENCE") to save clicks during manual testing.
