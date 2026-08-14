# Roadmap

Items are numbered `section.item` from the original list (e.g. "implement 1.2, 1.3 and 2.4") so
they're easy to refer to in conversation — numbering never changes, even as items move around this
table or off to `CHANGELOG.md`. One table, sorted thematically; open/actionable items first within
each theme, low-priority and Done items pushed toward the bottom.

## ❓ Needs your input — read this first

Every open question in this doc, in one place, short form. Reply inline (after the item number is
fine) or just tell me in chat and I'll pick it back up. Rows marked ❓ in the main table below are
these same items — this section exists so you don't have to scan the whole table to find them.
Everything *not* listed here either has no open question or already has your answer.

| # | Question |
|---|---|
| **Quick / small decisions** | |
| 1.10 | "Sync hide-all/show-all between layers panel and shapes list" — what should "synced" mean *across* layers (today's per-layer vs. per-shape visibility models genuinely differ)? |
| 3.7 | Lattice click-to-modify width/height line — needs a concrete UX spec: which input does the click target, and what does the click do exactly? |
| 2.12 | `SHAPE_SCALE` is hardcoded to 1 — what should it actually be, and is it per-project or fixed? |
| 0.1 | "Create Module" page — your own note says you're not sure what you meant; what's the actual use case? |
| new | App sometimes gets slow/unresponsive — any specific action that reliably triggers it, to help pick where to instrument first? |
| **Needs a real design conversation, not a quick answer** | |
| 0.8 / 1.12 | Seed-propagation across pattern→module→shape→input, now with 4 concrete sub-questions from the reactive-value audit — see "Reactive-value / seed-hierarchy questions" below. |
| 2.46 | Face-element seed-reuse for the center cell — investigated (see CHANGELOG), not started. Still worth doing now, given it ties into the still-open 0.8 discussion? |
| 2.20 | "Style" section (colors/cmap/apply-to-selected-vs-more) — touches creation defaults, per-shape styling, and the CSS variable scheme. Worth mapping out together before I start? |
| 0.6 | Rework the JS shape data structure — tackle the backend rewrite (2.26) first, or the frontend types independently? |
| **Big / multi-session — confirm before I start** | |
| 2.26 | Full Pydantic/SQLite data-model rewrite — confirm you want this, and whether now or after other work lands. |
| **New from this session — see full context below** | |
| untracked | Lattice cell row/col binding UI — real feature, needs a scoping conversation (see the untracked to-dos section for what's already been checked). |

### Reactive-value / seed-hierarchy questions (0.8 / 1.12)
From auditing `ReactiveInput`/`Randomizer`/`Calculation` in `inputs.py` (see CHANGELOG for the bugs
found and fixed along the way):
1. For `rel="index"`/`"coords"` with subtype `row_col_index`/`xy`, should the two components (row+col,
   or x+y) really share one `easing_fun`/`easing_kwargs`/`start_val`/`factor`, or does each axis need
   its own? Right now a tuple gets fed into a scalar-expecting easing function, which only works by
   accident for linear/identity-shaped configs.
2. Is `anchor`'s current behavior ("row/col/x/y minus anchor, then `start_val + factor * (that)`")
   what you actually want, or did you have something else in mind (e.g. anchor as the value at
   progress=0, normalized against lattice extent so easing's [0,1] range means something)?
3. On 1.12's "each hierarchy level needs a place to store a seed" idea — should that live on
   `ReactiveInput`/`Randomizer` themselves (a new field), or on the pattern/module/shape objects that
   *own* the inputs? The former is simpler; the latter is what'd let a cell's face element "reuse the
   current seed" (2.46) without the input itself needing to know about hierarchy.
4. `Calculation.resolve_randomizer`/`resolve_reactive` in `inputs.py` are still literal placeholders
   (`return 1`, `return context.get(str(rv), 0)`) — is wiring those up in scope for the seed-hierarchy
   work, or a separate follow-up?

## new untracked to-dos (dont delete this heading)

Raw inbox for things you type here directly — I triage these into the table above/below once
there's a clear question or the work is done. Empty right now except:

- clean up this README file. And rename it to ROADMAP. and move all the postponed items to an new files ROADMAP_POSTPONED. 
- make a more extensive audit whether frontend follows best practice coding guidelines and sketch out what can be improved here
- ~~the error with the substract tool has reappeaered where it interacts with the background lattice and background lattice center. it should ignore those background lattice elements. Also it should only interact with currently visible elements - not with hidden ones.~~ — **Done**, see CHANGELOG. The lattice-background exemption itself was already in place and working (`isLatticeShapeExemptFromSubtractErase`, checked at all 5 subtract/eraser call sites) — what was actually missing, and is presumably what "reappeared" means, is the *hidden-shapes* half: none of those 5 call sites skipped shapes toggled off via the Shapes List's own eye icon (`hiddenShapeIds`), so subtract/erase could still cut/delete geometry you can't even see on screen. Added that check (a new `hiddenShapeIdsRef`, same ref-mirroring pattern the existing selection check already used) and renamed the function to `isShapeExemptFromSubtractErase` since it now covers both cases. Verified via Playwright: drew two non-overlapping rectangles, hid the second one, erase-clicked exactly on its former location, then un-hid it again — it survived untouched (both shapes present), where before this fix it would have been silently deleted.
- ~~the skewness handle shall follow the mouse currently the signal is reversed it goes in the other direction.~~ — **Done**, see CHANGELOG. Real regression from the turn-knob feature I'd just added: the skew handle sits *below* its pivot, and SVG's `rotate()` is clockwise-positive, which swings a below-pivot point *left* for a positive angle — the opposite of the shape's own shear (where points below the pivot move *right* for `skewDeg > 0`). Negated the handle's rotation angle so it tracks the same direction as the part of the shape nearest to it. The actual shape skew itself was already correct — only the visual handle-tilt feedback had the sign flipped. Verified via Playwright: dragging the handle 80px right now moves its rendered position right (was left before the fix).
- take a look into the functions of circle_sectors vs circle_segments. I want to understand why circle_segments allows the concentric offset circle to extend beyond the border of the circle of radius around the anchor point and circle_sectors (and circle_rays doesnt). I would like to have "clip" as bool argument that controls whether the shape shall be clipped to the original exterior or not. At best this clip function would be available for all smart shapes.
- make the buffer handle on the bbox draggable and make the bounding box shrink and grow accordingly (i think a preview is not possible as we compute the buffer only in python. but maybe you can add this to the postpone feature that we want to receive a preview at some time intervals to see how it would look before releasing the buffer handle. If its easy you can also include that now already.)
- ~~still cant create a pattern - Create Pattern button stays disabled, no preview generates~~ — **Done, real root cause found and fixed.** Reproduced by simulating a real (non-Playwright) first load — the dev auto-insert gave real shapes and Create Pattern worked fine in that state, so I tested the next most likely thing given how much layer/image work happened this session: added a new empty shapes layer (making it active) and the Lattice dropdown instantly collapsed to just "Background Lattice", button permanently disabled, zero indication why. Root cause: `shapeEntries`/`shapesDataForPattern` (what CreatePatternPanel's Lattice/Face-Element dropdowns and the actual `/api/create-pattern` request body are built from) were scoped to only the currently-*active* layer's shapes (`shapes = shapesPerLayer[uniActiveId]`), not the whole project — so switching to any other layer (a fresh empty one, an image layer, ...) made the panel silently think you had zero shapes anywhere. Fixed by aggregating across every shapes-layer instead (`Object.values(shapesPerLayer).flatMap(...)`, an existing pattern already used elsewhere in this file) — same fix applied to `loadedShapeEntries` (MODULE tab), which had the identical bug. Verified via Playwright: added an empty layer, lattice dropdown still showed the real shapes from the other layer, button stayed enabled, and `/api/create-pattern` still fired and returned 200. The shapes *list* in the side panel is intentionally unaffected (still correctly shows only the active layer's shapes) — this only touches the cross-layer references Pattern/Module actually need.
- ~~the handles for skweness and rotation are too short (they should be 3x longer.). and also i am missing my requested features that they extend inwards towards their rotation or skewennes point and they can be dragged to adjust that point. and they should follow the dragging motion when the handle is used.~~ — **Done**, see CHANGELOG. Sticks tripled in length. Clarified in chat: you want the stick and the pivot-line/marker to stay *separate* (they can have different pivot points) — so no structural merge there, just the length change. "Follow the dragging motion" = the handle itself now spins/tilts around its pivot in step with the drag, live, like a turn-knob (on top of the shape itself already rotating/skewing live). Also answered your question: yes, the default pivot is the center — specifically each shape's own centroid when one shape is selected, or the combined centroid of the whole selection when `rotCenterMode` is "group"; with the default `rotCenterMode` ("shape") and *multiple* shapes selected, there's no single shared pivot at all (each spins around its own center), so the handle just spins in place in that case rather than orbiting a distant point.
- add a new feature: auto merge simple shapes: it should automatically merge any intersecting simple shapes. it should be a toggle at the bottom of the toolbar and it should of course only work with the add shapes tool.
- ~~ah misunderstand with the skewness and rotation handle. the line should go from the handle towards the rotation point. Currently there is one line going towards the bounding box and one going towards the pivot point. I only want a line towards the pivot point and it should as thick as the current line towards the bound box. and that line shall be draggable. (dragging the line shall not cause any transformation i.e. the angle should stay the same of the line )~~ — **Done**, see CHANGELOG. Removed the straight stick (bbox-edge → handle) entirely; the only remaining line is the dashed one to the pivot, now the same thickness the stick used to be (6px). Made the *whole line* draggable, not just the small marker circle at its end — added a wide invisible hit-line underneath, same `onPivotDragStart` handler the marker already used. Confirmed dragging the line (anywhere along it, not just the endpoint) only relocates the pivot — verified directly that the shape's own geometry is byte-for-byte unchanged by a pivot-line drag, since it goes through a completely separate ref/drag-state (`pivotDragRef`) from the one that actually applies rotation/skew to the shape (`transformDragRef`) — this was already true before, just confirming the new wider hit-line didn't accidentally cross those wires.
- ~~whats the status of the smart shape type for a line? where i can adjust the line params after drawing it?~~ — **Already done** (roadmap 2.48, see row below / CHANGELOG). Drawn lines store their pen params + raw skeleton in the shape's `origin` (`{type:'line', lineParams}`); select one and PROPS shows an "Edit Line" section (Width/Y-Scale/Tip Shape/Rotation + Apply), which regenerates the shape from its stored skeleton, undo/redo-tracked. It's not a distinct "smart shape type" the way circles/ngons are (no entry in the SMART tab) — it's the draw-a-line tool's own shapes gaining the same "recipe survives, re-editable later" property smart shapes have. ANSWER: ok great. Now add all the functionality to the edit line options, not just a few. And remove the apply button, changes shall be applied imedietely here even on draf of the sliders. (not sure if this overwelming the undo redo stack maybe you can apply a smart condensing here). And i noticed maybe we need to have the cleanup steps we do for the drawn line here aswell (applying a buffer of 0 at the end)
- **Background Lattice** (from chat, not a README edit) — you asked what it refers to; I found it's a non-functional placeholder/default value in the Lattice dropdown (both frontend and backend explicitly reject it — backend literally returns `"Background Lattice is not yet supported"`), not connected to whatever you've built in the LATTICE tab despite the similar name. **Postponed** per your note — not implementing either option (reword vs. actually make it reference the live LATTICE-tab config) for now.

- ~~"Difference" combination op~~ — **Done**, see CHANGELOG. Was `substract_shapes` (called for the
  `difference-left`/`difference-right` combination-panel ops), a `console.log`-only stub with no
  backend route at all, unlike `union_shapes`/`/api/shapes/union` which it sat right next to. Added
  a new `/api/shapes/difference` route (`pos - union(subtract)`, reusing `ext_difference` — it
  already existed in `shape_operations.py`, already correctly wired into the backend's own
  `difference_left`/`difference_right` chain-module ops, just never given a matching direct API
  route) and a real frontend implementation: the base (`pos`) shape keeps its id/label with updated
  geometry, the subtracted shapes get removed from the canvas, both undo/redo-tracked. Verified the
  backend logic directly via Python (difference of two overlapping squares, and a two-shape-union
  subtract, both came back with the expected area and `is_valid`); the live end-to-end Playwright
  check hit a 404 because the dev Flask server hasn't picked up the new route yet — **needs a Flask
  restart** to actually work in the running app. Small unrelated note, no action needed: a
  fully-working `handlePaste` implementation existed as dead code next to a separate, working,
  inline duplicate that's what Ctrl+V actually calls — kept the live one, deleted the dead one.
- **Lattice cell row/col binding UI** — I want to not have to manually click insert-center-element,
  and instead be able to bind-to-cell, pick a lattice, then pick row/column from a pair of dropdowns
  that highlight the corresponding row/column/cell on hover, auto-preselecting the cell the module
  centroid falls in. Checked whether a datastructure for this already exists ("the explode
  function?") — no: the only "explode" hits anywhere are inside third-party libraries (pandas/
  geopandas), unrelated. Closest existing thing is `pattern_module.py`'s `_cell_positions`/
  `_cell_position_for_index(idx) -> (row, col, ...)` (backend already has per-cell row/col) and
  `/api/load-interface/lattice-elements/generate`'s `centered_index`. Nothing on the frontend/DOM
  side tracks row/col per rendered lattice-cell SVG element today — that part, plus the dropdown +
  hover-highlight UI itself, is all new work either way.

Where I need a decision from you before I can act, the **What I need from you** column has a
question — reply inline after "Answer:" (or just tell me in chat) and I'll pick it back up.

| # | Item | What I need from you |
|---|---|---|
| **Smart shapes** | | |
| new | ~~Give each smart shape's 3 center-offset concepts (anchor / vanishing_point / concentric_offset) their own independently-set x/y coordinate pair~~ — **Done**, see CHANGELOG. All 4 circle-family shapes now expose whichever of the 3 they meaningfully support. | — |
| new | ~~Is circle_segments still worth keeping now that circle_sectors has cuts too?~~ — **Answered, postponed.** Keep it for now — still nice for the frontend since it gives users access to a "single sector circle" circle_sectors can't cleanly express. Backend goal: eventually remove circle_segments to keep the codebase smaller, but only after circle_segments can do a full 360° segment (it currently collapses to 0° instead) — that's the actual blocker, not a decision. | — |
| 0.3 | CircleSegment: drag to change the arc, keeping its two vertices fixed. | Answered — when out of tasks: Cut lines visible when smart shape is selected, endpoints adjustable (angle + cut position), full cut line draggable along the cut axis. Queued. |
| 0.4 | Replace selected vertices with a SmartShape (auto-infers, selects, adjusts); its children (circles, circle segments, rectangles) become clickable/editable in place. | **Postponed** per your note. |
| 2.1 | Improve UI for Polygon N-side input. | **Postponed** per your note. |
| 1.3 / 2.29 | ~~Auto-pre-select Randomizer type + size by param type~~ — **Done**, see CHANGELOG. Follow-up also done: default randomizer/Seq range is now 50%-100% of the field's own default value (was 25%-100%), rounded for int fields. | — |
| **Chain modules & shape operations** | | |
| 1.1 | ~~Multiple shapes entered in the same Shape Module input field = shorthand for `ext_MultiPolygon` on them (dumb shapes only)~~ — **Done, confirmed working as-is.** `ShapeSelector` already accepts multiple shape chips per field, and `shapeModule.ts` combines them via a pairwise `group` reduce — verified directly in Python that `group(group(a,b),c)` produces an identical MultiPolygon to a direct `ext_MultiPolygon([a,b,c])` call. Confirmed: yes, this already works correctly with smart shapes and modules too, not just dumb — nothing restricts it, and you confirmed that's fine as-is, no restriction wanted. | — |
| 2.34 | Pixel Image / Shape Layer / self: collapsed-by-default nested-operations section at the end (like ShapeModule's), but without Reactive Inputs allowed. | — |
| ❓ 2.46 | Nested shape groups: pattern gets one wrapper group (`id=pattern_id`), each shape-module its own group, exploding only goes one level, multipolygon `unary_union` results stay grouped not flattened, shapemodule ids created in the pattern module too, center-cell face element reuses the current seed when eligible. | Answer received: do both, seed-reuse first, and fold it into the 0.8 (hierarchical randomness) discussion rather than treating it as separate. Investigated the seed-reuse part: `PatternModule.build()` (`pattern_module.py:444-455`) claims cell 0 "uses the element's natural seed" but neither half holds — `/api/create-pattern` rebuilds every face element fresh with no per-element seed sent from the frontend (so each rebuild draws a brand-new random seed, uncorrelated with the live SVG preview), and cell index 0 isn't even the lattice's geometric center (`create_pattern()` just takes Shapely's own iteration order — the real "center cell" concept, `centered_index` in `/api/load-interface/lattice-elements/generate`, is never consulted). A real fix needs (a) the frontend sending the live-preview element's actual seed through, and (b) `PatternModule` using the same `centered_index` logic. Still not started — is this still worth doing now, given it ties into the still-undiscussed 0.8 design question? |
| 2.44 | Nested Randomizer/Reactive support — a Randomizer's own params (or a Reactive's) might themselves be Reactive or Randomizer values. | **Postponed** per your note. |
| **Randomizer / Reactive / Calc inputs** | | |
| ❓ 0.8 | Random-seed propagation strategy across pattern → module → smart-shape → input levels, with a per-instance-vs-per-cell distinction for wiggle seeds. | Answer: this is a real architecture question — see "Reactive-value / seed-hierarchy questions" above for the 4 specific sub-questions you asked for. |
| ❓ 1.12 | Think through where randomness scaling should apply. | Same discussion as 0.8 above. Your idea ("maybe it's just that each hierarchy level needs a place to store a single or an array of seeds") is folded into sub-question 3 there. |
| 2.23 | Let users write custom Randomizer/Reactive functions from browser-typed code, prepopulated with `np.random`/`math` helpers. | **Postponed** per your note (means the server executes user-supplied code). |
| **Drawing tools & canvas interaction** | | |
| new | ~~Add on-canvas control UI handles, starting with the bounding box~~ — **Done**, see CHANGELOG. Verified working for dumb, smart, and module shapes (not lattices — no on-canvas handles of any kind there yet, only the separate curvature handle from 3.6). | — |
| new | ~~Ungroup "Draw Outline" and "Draw Line" into separate tools, add a drag/click toggle~~ — **Done**, see CHANGELOG (this session). | — |
| 2.48 | ~~After finishing a drawn line, keep its draw params live-adjustable — changing them updates the already-drawn line.~~ — **Done.** Drawn lines now store their pen params + raw skeleton in `origin` (new `{type:'line', lineParams}` variant); selecting one shows an "Edit Line" section in PROPS (Width/Y-Scale/Tip Shape/Rotation, Apply button) that regenerates the same shape's rings from its stored skeleton via `drawStyledLine`, undo/redo-tracked, matching the "Edit Smart Shape" pattern. | — |
| new | Discuss true one-way lines (not closed polygons) for laser-cutting — every path incl. draw-line currently makes a polygon; needs a distinct visual style (e.g. dashed, red). | Answer received: represent as a true Python line (e.g. Shapely `LineString`), not a polygon. Not yet implemented — this is a real data-model addition (new shape kind alongside dumb/smart/module, new SVG rendering, new backend serialization) — flagging before starting since it touches a lot of surface area. |
| — | Idea: track dumb shapes back to the smart-shape params that generated them. | **Postponed** per your note. |
| ❓ 3.7 | Lattice: click a width/height line to modify the `nth % len` input; angle placement at the topmost-visible or leftmost element. | Answer: needs a concrete UX spec for the click-to-modify interaction — which input, what does the click do exactly? |
| 2.36 | ~~Rectangle-selection tool "lost"~~ — **Done**, see CHANGELOG. | — |
| 2.39 | ~~Simple shapes/lines usable in "subtract" mode~~ — **Done**, see CHANGELOG. | — |
| 2.47 | ~~Right-click toolbar = same as arrow click~~ — **Done**, see CHANGELOG. | — |
| **Selection & editing** | | |
| ❓ 1.10 | Sync "hide all"/"show all" between the layers panel and the shapes list. | Answer: these are two genuinely different visibility models today (per-layer `<g class="hidden">` vs. per-shape `hiddenShapeIds` within the active layer) — what should "synced" mean across layers, not just within one? |
| 2.14 | Clicking empty canvas (no drag, no shape hit) clears the current selection, unless Ctrl is held. | You asked me to pick — my recommendation: extend to the other two *selection* tools (`freehand-selection`, `rectangle-selection`), since they're semantically about selecting too; leave drawing/eraser/pan tools alone, since a click there means "start an action," not "select nothing." Going with this unless you say otherwise. |
| **Layers & image processing** | | |
| 1.7 | Image Processing page: per-layer default toggle for "display SVG on top of picture". | — |
| 1.8 | Layer color picker + opacity slider; centroid markers overlay (× for dumb shapes, `CgSmartphoneChip` icon for smart shapes). | — |
| 1.5 | ~~Combine layers (order/opacity/export)~~ — **Done**, see CHANGELOG. `pixel_to_np_array` hookup **postponed** per your note. | — |
| 1.6 / 1.9 | ~~Image rotation slider / "Fit to Size"~~ — **Done**, see CHANGELOG. | — |
| 2.2 | ~~Default-load image path~~ — **Done**, startup auto-load into the first image layer. | — |
| **Lattice & pattern** | | |
| 0.9 | Pattern repetition: alternate checkbox, rows (default) / columns dropdown. | — |
| 2.32 | Shapes need to be selectable as lattice elements when creating them. | — |
| 2.33 | Iterative lattice deformation function (formula given, with an inner-radius interpolation and a border-allowed-to-be-negative param). | **Postponed** per your note. |
| 3.1 / 3.4 | ~~Bounding-box scale, on-canvas~~ — **Done**, see CHANGELOG. Verified working for dumb, smart, and module shapes (not lattices — those don't have on-canvas handles of any kind yet). | — |
| 3.3 | ~~Skew, on-canvas~~ — **Done**, see CHANGELOG — includes a bottom-edge handle + draggable pivot marker (own independent pivot, shears the whole selection as one rigid group). Verified working for dumb, smart, and module shapes. | — |
| 3.5 | ~~Rotate, on-canvas~~ — **Done**, see CHANGELOG — respects `rotCenterMode` (group/origin/custom/corners), same pivot logic the PROPS Rotate button uses, plus a draggable pivot marker reusing `customRotCenter`. Verified working for dumb, smart, and module shapes. | — |
| 3.2 | ~~Centroid move (lattice offset_x/y)~~ — **Done**, see CHANGELOG. Renamed to anchor_x/anchor_y, added to all 6 lattice types, and given the same paired x/y + reset widget style as the smart-shape offset triples. | — |
| 3.6 | ~~Curvature (lattice), visual draggable handle~~ — **Done**, see CHANGELOG. (Correction: I initially also added a second ghost-preview overlay, believing there wasn't one — there already was one, the grey-dashed `svg_grid.tsx` preview you preferred, just now buried under a solid blue fill. Reverted that part, see CHANGELOG; the handle itself was never dependent on it.) | — |
| **Style & visuals** | | |
| ❓ 2.20 | Expandable "Style" section (lattice element config + ShapePropsPanel): cmap/color/edgecolor/linewidth/linestyle/opacity, apply-to-selected vs. apply-to-more (current/future/dumb/smart/module checkboxes), CSS override so specified colors win over defaults. | Answer: this touches creation defaults, per-shape styling, and the CSS variable scheme — worth mapping out together before I start, rather than guessing the cascade rules. |
| **Data model & architecture (large, deferred)** | | |
| ❓ 0.6 | Rework the JS shape data structure. | Answer: paired with 2.26 below — do you want to tackle the backend rewrite first, or the frontend types independently? |
| ❓ 2.26 | Full Pydantic/SQLite data-model rewrite (detailed German spec: `BaseShape`, dependency graph, SQLite `shapes`/`dependencies` tables, project management). | Answer: this replaces the current data model wholesale — confirm you want to start this (and whether now, or after other work lands), since it's a multi-session undertaking. |
| ❓ 2.12 | Choose a sensible py/svg scaling factor (`SHAPE_SCALE` is currently hardcoded to 1, with a commented-out 1000). | Answer: what should it be, and is this a per-project setting or a fixed constant? |
| ❓ 0.1 | New "Create Module" page: build/load/modify a module (an arrangement of shapes exposing slider inputs). | Answer: your own comment says "not quite sure what i meant here" — what's the actual use case this page should serve? |
| 0.5 | "Conformal Mask" coordinate transform (e^z, Escher grid, doubly-periodic/elliptic functions) — map a polygon inside a lattice cell to u,v ∈ [0,1]. | **Shelved** per your note. |
| 1.11 | Let users upload a custom `.py` script (smart shapes / lattices / chain modules) with a function checklist UI, imported server-side. | **Postponed** per your note (means the server dynamically imports/executes uploaded code). |
| **Process / testing / infra** | | |
| ❓ new | App sometimes gets slow/unresponsive — investigate lightweight performance tracking to find bottlenecks. | Answer: any specific action that reliably triggers the slowdown, to help narrow down where to instrument first? |
| 2.3 | Preview caching: reuse the last preview instead of recomputing when nothing actually changed. | — |
| 2.21 | Extract allowed value-range per function arg via a helper (e.g. `val: float = {'min':0.0,'max':1.0,'default':0.1}['default']`). | — |
| 2.22 | Automated UI testing that exercises every option / shape-creation path. | *(In progress — `react-with-flask/tests/`, Playwright, `npm run test:e2e`; foundation exists, not full coverage.)* |
| 2.11 | ~~Run `make_valid`/`.buffer(0)` on any polygon received from the UI if invalid.~~ — **Done, checked myself as asked.** The simpler single-shot routes (`/api/shapes/union`, `/api/shapes/skeleton`, `/api/subtract-hole`, `/api/shapes/transform`, `/api/line/post-process`) all already had it, but `ShapeModule.build()`/`SmartShape.build()` — the shared build path chain modules *and* pattern generation both go through — had none anywhere, confirmed by grepping `api/py_patterns/models/` and `shape_operations.py` for `buffer(0)`/`make_valid` (zero hits). A self-intersecting shape (e.g. from a freehand draw) could silently propagate invalid geometry through an entire operation chain. Added the same auto-`buffer(0)`-if-invalid fallback at both build points. Verified directly: fed a classic self-intersecting bowtie polygon through `ShapeModule.build()` and confirmed the output comes back valid. | — |
| **Low priority / misc** | | |
| 2.18 | Tool to deform the unit cell. | **Postponed** per your note. |
| 2.31 | ~~"Bounding box"~~ — confirmed same ask as the handles item above — **Done**, see CHANGELOG. | — |
| **Done — see `CHANGELOG.md` for full detail** | | |
| 0.7 | Create module class — already fine, the `ShapeModule` class (`shape_module.py` + `shapeModule.ts` mirror) is the whole Chain Module feature. | |
| 0.11 | Circular sectors outer-radius bug — already fine, re-verified directly. | |
| 0.12 | Mirror function added (`ext_mirror`); locked-proportion scale default not addressed. | |
| 1.2 | Toolbar submenu closes on other button click. | |
| 1.4 | api.py param defaults fallback — already fine, description no longer matches current code. | |
| 2.5 | Auto-close empty chain-module panel — already fine, superseded by the current tab system. | |
| 2.6 | Invalid-input-until-blur + red border. | |
| 2.7 | list[T] type display + default Seq range. | |
| 2.8 | Chain Module live preview — already fine, verified working. | |
| 2.9 | Convert smart shape to dumb (undo-aware) — actionable half done; "disallow modification?" half is an open question in the source, not a spec. | |
| 2.10 | Shape smoothing algorithms in UI — already fine, verified working. | |
| 2.13 | "Show More"/"Show Less" labels. | |
| 2.15 | Lattice pre-sets dropdown. | |
| 2.16 | Mirror polygon along axis/point. | |
| 2.17 | Polygon cutter tool — the mechanism (`splitShapeByLine`) already existed as the eraser's "Split by Line" mode; **this mode has since been removed** (see the newer "buggy, use Substract + Explode" decision, logged in CHANGELOG). | |
| 2.19 | Multipolygon path grouping — already fine, `createSvgShapeGroup`/`createSvgNestedGroupShape` already do this. | |
| 2.24 | Axis ticks + cursor coordinate footer — already fine, verified working. | |
| 2.27 | Shape naming rework (underscores, n-gon special case). | |
| 2.28 | Bind-to-cell single-select dropdown. | |
| 2.30 | `bind_skeleton` in ShapeModule operation list. | |
| 2.35 | "Rx" → "React" abbreviation. | |
| 2.38 | Line dash/dotted custom styles — already fully built; fixed the one real gap (Y height as % of width). | |
| 2.40 | Module selected → open Shapes Properties panel. | |
| 2.41 | Deactivate all svg element effects — already fine, `shapesInteractable` toggle already exists. | |
| 2.42 | No shape-module preview when input empty — already fine, `chainIsValid()` already guards this. | |
| 2.43 | Randomizer modal button row reorder (New/Link/Copy). | |
| 2.45 | Shape-selector-by-index function (`ext_select_by_index`) — added, not yet exposed in ChainModulesPanel's operation list. | |
| — | Y-scale-as-%-of-width, dumb-shape rotation parameter, shape-naming double-increment, selection-tool-does-subtract + rectangle-selection coverage bugs, split-by-line eraser removal, `c_rel_x` comma-decimal handling, Rndm pill ×-button race + randomizer/Seq defaults, calc-field UX (S/R/Rx tooltips, "N" token tooltip, Add Reactive/Calc modal mixup). | |

## Notes on scope decisions

**Not attempting without your explicit go-ahead** (real tradeoffs, not just missing detail): 2.26
(full data-model rewrite, multi-session undertaking). (1.11 and 2.23 — both server-executes-
uploaded-code proposals — are now postponed per your note, not just flagged.)

**Genuinely large / multi-system** (design mapping needed before there's a concrete "the steps", not
just missing a decision): 2.20 (Style section touches creation defaults, per-shape styling, and the
CSS variable scheme); the lattice cell-binding UI (see untracked to-dos above).

See `CHANGELOG.md` for finished items, non-roadmap cleanup done along the way, testing
infrastructure status, and the temporary dev-only hexagon auto-insert.

## Data structures

The current (not-yet-rewritten — see 0.6/2.26) shape data model, split across frontend and backend.
Frontend types live in `src/types.ts`; backend in `api/py_patterns/models/`.

**Frontend — one shape as drawn on the canvas:**
- `ShapeRecord` (`types.ts`) — `{ id, shapeClass, shapeInstance, label?, layerId?, origin?, skeleton? }`.
  `shapeInstance` is always an `SvgPathShape` (`svg_shape.ts`) wrapping a single
  `<path fill-rule="evenodd">` — `rings: ShapeRings` holds the actual geometry.
- `ShapeRings = PolygonRings[]`, `PolygonRings = { exterior: Point[]; holes: Point[][] }` —
  multi-element for multipolygon shapes, single-element for simple ones. `Point = [number, number]`.
- `origin?: ShapeOriginData` — the generation recipe, letting a shape be re-edited later:
  `{ type: 'smart', shapeName, args }` | `{ type: 'module', module: ShapeModuleData, chainNode }` |
  `{ type: 'text', textParams }`. Dumb/freehand shapes have no `origin` — geometry is the only source
  of truth for those.
- `ShapesDict = Record<ShapeId, ShapeRecord>` — one dict per shapes layer (`shapesPerLayer` in
  `P_Shapes.tsx`); the `shapes` a component sees is always just the active layer's dict.

**Frontend — undo/redo:** `UndoableAction = { label, undo(), redo(), discard?() }` — a self-contained
closure pair built at the point each action happens, not a `{type, data}` record replayed by a
central dispatcher.

**Frontend — chain modules / smart-shape recipes:** `ShapeModuleData` mirrors the backend
`ShapeModule` class 1:1 — `{ shape: ShapeModuleData | string, operation: string | null, args, kwargs,
skeleton, shapeClass: 'ShapeModule' | 'dumb-shape' | 'smart-shape', shapeInstance? }`. `shape` nests
recursively (a chain of operations), `args`/`kwargs` can themselves contain nested `ShapeModuleData`
for binary ops (e.g. `union(a, b)`), and `shapeInstance` (the built geometry) is only populated at the
outermost level after a successful build.

**Backend — `ShapeModule` (`api/py_patterns/models/shape_module.py`):** the Python counterpart to
`ShapeModuleData`. Key attributes: `shape` (nested `ShapeModule` or a base-shape reference),
`operation`/`args`/`kwargs` (what to do to it), `skeleton`, `id`/`label`/`path` (position in the
overall recursive tree), `cell` (lattice cell this instance belongs to, if any), `seed`
(auto-generated unless explicitly set — `_seed_user_set` tracks which), and `inputs` (any
`ReactiveInput`s found in args/kwargs, driving `inputs_resolved`/`is_dependent`/`is_random`). Building
resolves the tree bottom-up into a Shapely `Polygon`/`MultiPolygon`, cached per-instance in
`_build_cache`.

**Backend — smart shapes:** plain Python functions in `api/py_patterns/smart_shapes/*.py`, one file
per shape kind (`ngon.py`, `circle_sectors.py`, `circle_rays.py`, `circle_segments.py`), each
returning ring/point data. Their type signatures (including `Annotated[...]` constraint metadata) are
introspected via `get_detailed_params` to auto-generate the frontend's parameter forms — there's no
separate schema to keep in sync.

**Backend — shape operations:** `api/py_patterns/shape_operations.py` holds `ext_*` functions
(`ext_scale`, `ext_rotate`, `ext_translate`, `ext_mirror`, ...) registered in `SHAPE_OPERATIONS`, the
dispatch table chain modules pick from.

**Randomizer / Reactive / Calculation values** — not shapes, but travel through the same `args`/
`kwargs` slots wherever a param accepts one: `RandomizerValue = { __type__, ...paramsForThatType }`
(backend classes in `api/py_patterns/models/randomizer.py`, e.g. `RandomizerUniform(low, high, seed,
size)`); `ReactiveValue`/`CalculationValue` (frontend-only so far, `ReactivePicker.tsx`/
`CalcPicker.tsx`) resolve against other shapes' outputs or a small expression tree respectively.
