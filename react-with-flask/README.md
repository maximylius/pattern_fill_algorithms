# Roadmap

Items are numbered `section.item` from the original list (e.g. "implement 1.2, 1.3 and 2.4") so
they're easy to refer to in conversation — numbering never changes, even as items move around this
table or off to `CHANGELOG.md`. One table, sorted thematically; open/actionable items first within
each theme, low-priority and Done items pushed toward the bottom.

## new untracked to-dos (dont delete this heading)
- ~~fix Problems in P_Shapes.tsx~~ — **Done**, see CHANGELOG. Went from 89 problems (41 eslint errors + 2 real `tsc` type errors + 46 warnings) to 0 errors, 43 warnings. All 41 eslint errors were either genuinely dead code (unused functions/vars/params — removed) or a config gap (the `no-unused-vars` ignore pattern didn't cover the codebase's own `_`-prefixed "intentionally unused" convention for args/catch bindings — fixed the config once instead of touching every call site). Found 2 real, previously-unknown bugs along the way (both now flagged separately below, not silently fixed, since fixing either is a bigger call than a lint pass): the "Difference" shape-combination op is a complete no-op (stub with no backend endpoint), and clipboard Paste had a fully-built, entirely dead duplicate implementation sitting next to the one actually wired to Ctrl+V (removed the dead one, the real one is unaffected). Left the 43 remaining warnings alone — `no-explicit-any` (would need real types picked per-case) and `react-hooks/exhaustive-deps` (adding missing deps to a mousedown/drag effect in this specific file has already caused real infinite-render bugs this session — not worth the risk in an unprompted cleanup pass). Verified with a throwaway Playwright smoke test (draw/select/copy/paste/undo/resize) — all still behave identically.
- found while cleaning up P_Shapes.tsx lint errors, not yet acted on: (1) the "Difference" combination op (`substract_shapes`, called for `difference-left`/`difference-right`) is a stub that only `console.log`s — there's no `/api/shapes/difference` backend route at all (unlike `union_shapes`, which has `/api/shapes/union`). Want this implemented, and if so what should `keep_pos`/`keep_substract_ids` (the stub's own unused params) actually mean? (2) unrelated small thing: a fully-working `handlePaste` implementation existed as dead code — the real Ctrl+V handler is a separate, working, inline duplicate of the same logic (kept the live one, deleted the dead one) — just flagging in case that duplication was hiding something else you'd meant to change in one but not the other.
- ~~the preview if often not representing the fill value correctly the space between rings is often not empty but still filled with the preview color.~~ — **Done**, see CHANGELOG. The ghost-preview renderer only ever drew `poly[0]` (the exterior ring) as a plain `<polygon>`, silently dropping every hole ring — real shapes were already built correctly via `ringsToPathD`'s evenodd `<path>`, the preview just used a different, hole-blind construction. Fixed to use the same construction; verified the ghost path for a ring shape now has 2+ subpaths with `fill-rule="evenodd"` instead of 1.
- ~~somehow the pattern is not generating, whats the problem~~ — **Done**, see CHANGELOG. Root cause: two separate error-swallowing bugs, not a backend failure — verified with valid lattice + face-element selections that `/api/create-pattern` returns 200 with real geometry every time. If it still doesn't work for you, the error should now be visible in the panel; tell me what it says.
- lets think about a way of referencing the background lattice elements. I think it would be nice to not have to have manually click insert center element. But rather have a way to in module select bind to cell but then select the lattice and then have a double dropdown with one for the row and another one for the column. And when hovering over the option it should highlight the selected row or column. So this would probably mean that we either need to setup a datastructure that track the individual components of the lattice (do we have anything in place here? maybe we do, which is the explode function?) Or to somehow store the indices for row and column on the DOM svg objects for each lattice cell and then copy the highlighting logic we follow for our general shapes when they are hovered over (it selects the correct lattice in case there a multiple and highlight the row and columns and especially highlights the cell). and to make it easier for the user is shall automatically preselect the cell in which the module centroid lies.
  - **Answer to the embedded question:** no "explode" function exists anywhere in this codebase (checked — the only `explode` hits are inside third-party library internals like pandas/geopandas, unrelated). The closest existing thing is `pattern_module.py`'s `_cell_positions`/`_cell_position_for_index(idx) -> (row, col, ...)`, which the backend already computes per lattice cell — and `/api/load-interface/lattice-elements/generate` already returns a `centered_index` for "which cell is closest to the middle." Nothing on the frontend/DOM side tracks row/col per rendered lattice-cell SVG element today, though — that part (and the row/col dropdown + hover-highlight UI itself) would be new work either way. This doesn't reduce the scope much, but at least the "do we have anything in place" question has a real answer now, rather than needing me to go re-derive it once you're ready to scope this properly.
- we want to hook up our UI handles to the smart shapes and modules if not already happened. For modules its easy it can just keep on chaining the transformation at the end of it (i.e. rotate around the point x degrees.) That should be easy right? A bit more tricky is how to do it with smart shapes themselves. As they would be transformed into a module but the original smart shape would be left behind as an unwanted artificat. Thats a more general question what we do with those intermediate inputs used in the model. Maybe its okay as we have the option to just hide them? i think thats ok for now. 
- ~~what other handles are not yet implemented?~~ / item 12's "hook up handles to smart shapes and modules" ask — **turns out this was already done, it just had a bug in the way.** Tested all 6 combinations directly (resize/rotate/skew × smart-shape/module-shape) with a shape actually selected via Ctrl+A: every one works cleanly, 0 console errors. Nothing in the bbox-handle code was ever gated to dumb-shapes-only — that was just the working assumption, apparently because of the infinite-loop bug below, which made smart-shape resize visibly break. Now that it's fixed (see next bullet), there's nothing left to build here. Offset-triple markers (anchor/vanishing_point/concentric_offset) still exist for smart shapes only, not modules — that's the one genuinely-not-yet-done piece, but it's a smaller, separate ask than "hook up the handles." Curvature handle exists for lattices (3.6, this session).
- ~~found investigating the above: a real "Maximum update depth exceeded" React loop on smart-shape resize~~ — **Done, root-caused and fixed**, see CHANGELOG. Root cause: `SmartShapeForm.tsx` had a chain of unmemoized derived values (`OFFSET_TRIPLES` array literal declared inside the component body, `visibleParams`/`presentOffsetTriples` computed via unmemoized `.filter()`) feeding into the `offsetMarkers` `useMemo`'s dependency array — since all of those got fresh references every render, `offsetMarkers` recomputed every render, which called `onOffsetMarkersChange` every render, which set state in the parent (`P_Shapes.tsx`) every render, which re-rendered the child, which recomputed again: a real, self-sustaining loop, confirmed 4/4 reproducible before the fix and 5/5 clean after (captured the actual JS stack via a patched `console.error` to confirm the exact call site, since React doesn't show a component stack for this warning in this build). Along the way also removed `updateOffsetFactor` from the same dependency array (a plain, non-`useCallback` function that was *also* unstable, though fixing only that alone didn't resolve the loop — the array/filter chain was the real cause) and fixed the same class of bug in `P_Shapes.tsx` itself (`shapes`'s `?? {}` fallback, see CHANGELOG, committed separately). Verified end-to-end: insert smart shape → select → resize → rotate, zero console errors across 5 clean runs (previously reproduced every time on resize alone).
- ~~double check that reactive values are implemented correctly~~ — audited the whole Reactive Input pipeline (`ReactivePicker.tsx` ↔ `inputs.py`/`pattern_module.py`). Found and fixed 3 real bugs (see CHANGELOG): (1) the easing-function extra params (steps/exponent/bias/intensity/spread) were read from the wrong location in the reactive-value object, so editing them visibly did nothing (the input reverted on every keystroke) and the value silently never reached the backend; (2) switching easing type could leave a stale extra key behind that crashes the *next* easing type's function call with "unexpected keyword argument" the moment that reactive value actually gets evaluated; (3) `start_val`/`factor` were applied twice (once building the raw zonal stat, again in `ReactiveInput.realize()`), which for the common case of a non-default start_val/factor produced numerically wrong output even with plain linear easing — e.g. `start_val=10, factor=2, row=5` produced 50 instead of the correct 20. Also found the "anchor row/col/x/y" fields had zero backend effect at all (nested under `easing_kwargs`, which no easing function accepts, *and* the backend never read `anchor` for index/coords reactive values) — relocated it to the correct top-level field and wired up the (I believe obviously-intended, but see the questions below) row/col/x/y-minus-anchor offset. One more thing found but **not** fixed, flagged as a question below: `row_col_index`/`xy` subtypes pass a *tuple* as `zonal_stat` into `easing_fun()`, which will crash for any easing function other than the identity case — pre-existing, unrelated to the above.
- questions about the reactive-value/randomness datastructure, now that I've been through `ReactiveInput`/`Randomizer`/`Calculation` in `inputs.py` closely — folding into the 0.8/1.12 seed-hierarchy discussion since they're the same area: (1) for `rel="index"`/`"coords"` with subtype `row_col_index`/`xy`, should the two components (row+col, or x+y) really share one `easing_fun`/`easing_kwargs`/`start_val`/`factor`, or does each axis need its own? Right now a tuple gets fed into a scalar-expecting easing function, which works by accident only for linear/identity-shaped configs. (2) Is `anchor`'s "row/col/x/y minus anchor, then start_val + factor * (that)" the behavior you actually want, or did you have something else in mind (e.g. anchor as the value at progress=0, with normalization against lattice extent so easing's [0,1] range means something)? (3) On 1.12's "each hierarchy level needs a place to store a seed(s)" idea — should that live on `ReactiveInput`/`Randomizer` themselves (a new field), or on the pattern/module/shape objects that *own* the inputs? The former is simpler; the latter is what'd let a cell's face element "reuse the current seed" (2.46) without the input itself needing to know about hierarchy. (4) `Calculation.resolve_randomizer`/`resolve_reactive` in `inputs.py` are still literal placeholders (`return 1`, `return context.get(str(rv), 0)`) — is wiring those up to the real `Randomizer`/`ReactiveInput` resolution logic in scope for the seed-hierarchy work, or a separate follow-up?

Where I need a decision from you before I can act, the **What I need from you** column has a
question — reply inline after "Answer:" (or just tell me in chat) and I'll pick it back up.

| # | Item | What I need from you |
|---|---|---|
| **Smart shapes** | | |
| new | ~~Give each smart shape's 3 center-offset concepts (anchor / vanishing_point / concentric_offset) their own independently-set x/y coordinate pair~~ — **Done**, see CHANGELOG. All 4 circle-family shapes now expose whichever of the 3 they meaningfully support. | — |
| new | Is circle_segments still worth keeping now that circle_sectors has cuts too? | My read: not fully redundant — circle_segments computes true continuous concentric rings with no angular discretization at all, while circle_sectors always partitions into `n_sectors` wedges even at `every_nth=[1]` (no gaps), so for smooth ring-only shapes circle_segments will look rounder at a given `n_segments` and has no analog to circle_sectors' per-sector gap pattern. circle_segments also still only has the one concentric-offset-style param (no anchor/vanishing_point). If you don't use the "smooth rings, no sector partitioning" look, it may be redundant — didn't want to delete a shape kind without confirming, since existing saved shapes could reference it. |
| 0.3 | CircleSegment: drag to change the arc, keeping its two vertices fixed. | when you are out of tasks you can work on this. what i want it that the Cut lines are visble when smart shape is selected and that you can adjust their endpoints altering the angle and cut positon or drag the full cut line along the cut axis. |
| 0.4 | Replace selected vertices with a SmartShape (auto-infers, selects, adjusts); its children (circles, circle segments, rectangles) become clickable/editable in place. | Answer: what should "children become clickable" mean concretely — click opens that child's own editor panel, like a nested SmartShapeForm? move to postpone section. |
| 2.1 | Improve UI for Polygon N-side input. | Answer: what's currently wrong with it — a specific pain point, or just "make it nicer"? move to postpone section. |
| 1.3 / 2.29 | ~~Auto-pre-select Randomizer type + size by param type~~ — **Done**, see CHANGELOG. Follow-up also done: default randomizer/Seq range is now 50%-100% of the field's own default value (was 25%-100%), rounded for int fields. | — |
| **Chain modules & shape operations** | | |
| 1.1 | ~~Multiple shapes entered in the same Shape Module input field = shorthand for `ext_MultiPolygon` on them (dumb shapes only)~~ — **Already effectively done.** `ShapeSelector` already accepts multiple shape chips per field, and `shapeModule.ts` already combines them via a pairwise `group` reduce — verified directly in Python that `group(group(a,b),c)` produces an identical MultiPolygon to a direct `ext_MultiPolygon([a,b,c])` call, since `ext_MultiPolygon` flattens nested MultiPolygons either way. Not implemented: the "dumb shapes only" restriction — nothing currently stops you from putting a smart/module shape in a multi-select field too. | Answer: do you actually want that restricted, or was "dumb shapes only" just describing the expected use case rather than something to enforce? Geometrically it works regardless of shape kind. |
| 2.34 | Pixel Image / Shape Layer / self: collapsed-by-default nested-operations section at the end (like ShapeModule's), but without Reactive Inputs allowed. | — |
| 2.46 | Nested shape groups: pattern gets one wrapper group (`id=pattern_id`), each shape-module its own group, exploding only goes one level, multipolygon `unary_union` results stay grouped not flattened, shapemodule ids created in the pattern module too, center-cell face element reuses the current seed when eligible. | Answer received: do both, seed-reuse first, and fold it into the 0.8 (hierarchical randomness) discussion rather than treating it as separate. Investigated the seed-reuse part: `PatternModule.build()` (`pattern_module.py:444-455`) claims cell 0 "uses the element's natural seed" but neither half holds — `/api/create-pattern` rebuilds every face element fresh with no per-element seed sent from the frontend (so each rebuild draws a brand-new random seed, uncorrelated with the live SVG preview), and cell index 0 isn't even the lattice's geometric center (`create_pattern()` just takes Shapely's own iteration order — the real "center cell" concept, `centered_index` in `/api/load-interface/lattice-elements/generate`, is never consulted). A real fix needs (a) the frontend sending the live-preview element's actual seed through, and (b) `PatternModule` using the same `centered_index` logic. Still not started — is this still worth doing now, given it ties into the still-undiscussed 0.8 design question? |
| 2.44 | Nested Randomizer/Reactive support — a Randomizer's own params (or a Reactive's) might themselves be Reactive or Randomizer values. | Answer: what's missing from `resolveRandomizer`/`exhibit_inputs` today that you've actually hit — a concrete failing case would help scope this. |
| **Randomizer / Reactive / Calc inputs** | | |
| 0.8 | Random-seed propagation strategy across pattern → module → smart-shape → input levels, with a per-instance-vs-per-cell distinction for wiggle seeds. | Answer: this is a real architecture question (variables at each hierarchy level) — worth a dedicated design conversation rather than a quick answer here. well ask questions specifically then.|
| 1.12 | Think through where randomness scaling should apply. | Answer: same as 0.8 — needs a scoped discussion, not implementable as written. Answer: Maybe its not so complicated: maybe its just that each hierarchy level needs a place to store a single or an array of seeds?|
| 2.23 | Let users write custom Randomizer/Reactive functions from browser-typed code, prepopulated with `np.random`/`math` helpers. | Answer: this means the server executes user-supplied code — even single-user-local, that's a real tradeoff. Confirm you want that before I build it. Move to postpone section.|
| **Drawing tools & canvas interaction** | | |
| new | ~~Add on-canvas control UI handles, starting with the bounding box~~ — **Done**, see CHANGELOG. Verified working for dumb, smart, and module shapes (not lattices — no on-canvas handles of any kind there yet, only the separate curvature handle from 3.6). | — |
| new | ~~Ungroup "Draw Outline" and "Draw Line" into separate tools, add a drag/click toggle~~ — **Done**, see CHANGELOG (this session). | — |
| 2.48 | ~~After finishing a drawn line, keep its draw params live-adjustable — changing them updates the already-drawn line.~~ — **Done.** Drawn lines now store their pen params + raw skeleton in `origin` (new `{type:'line', lineParams}` variant); selecting one shows an "Edit Line" section in PROPS (Width/Y-Scale/Tip Shape/Rotation, Apply button) that regenerates the same shape's rings from its stored skeleton via `drawStyledLine`, undo/redo-tracked, matching the "Edit Smart Shape" pattern. | — |
| new | Discuss true one-way lines (not closed polygons) for laser-cutting — every path incl. draw-line currently makes a polygon; needs a distinct visual style (e.g. dashed, red). | Answer received: represent as a true Python line (e.g. Shapely `LineString`), not a polygon. Not yet implemented — this is a real data-model addition (new shape kind alongside dumb/smart/module, new SVG rendering, new backend serialization) — flagging before starting since it touches a lot of surface area. |
| — | Idea: track dumb shapes back to the smart-shape params that generated them. | **Postponed** per your note. |
| 3.7 | Lattice: click a width/height line to modify the `nth % len` input; angle placement at the topmost-visible or leftmost element. | Answer: needs a concrete UX spec for the click-to-modify interaction — which input, what does the click do exactly? |
| 2.36 | ~~Rectangle-selection tool "lost"~~ — **Done**, see CHANGELOG. | — |
| 2.39 | ~~Simple shapes/lines usable in "subtract" mode~~ — **Done**, see CHANGELOG. | — |
| 2.47 | ~~Right-click toolbar = same as arrow click~~ — **Done**, see CHANGELOG. | — |
| **Selection & editing** | | |
| 1.10 | Sync "hide all"/"show all" between the layers panel and the shapes list. | Answer: these are two genuinely different visibility models today (per-layer `<g class="hidden">` vs. per-shape `hiddenShapeIds` within the active layer) — what should "synced" mean across layers, not just within one? |
| 2.14 | Clicking empty canvas (no drag, no shape hit) clears the current selection, unless Ctrl is held. | Answer: today this only exists for the `click-only-selection` tool variant — extend to all tools, or is that intentional? |
| **Layers & image processing** | | |
| 1.7 | Image Processing page: per-layer default toggle for "display SVG on top of picture". | — |
| 1.8 | Layer color picker + opacity slider; centroid markers overlay (× for dumb shapes, `CgSmartphoneChip` icon for smart shapes). | — |
| 1.5 | ~~Combine layers (order/opacity/export)~~ — **Done**, see CHANGELOG. `pixel_to_np_array` hookup still unspecified. | Answer: how should the exported combined-layers image feed into `pixel_to_np_array`? |
| 1.6 / 1.9 | ~~Image rotation slider / "Fit to Size"~~ — **Done**, see CHANGELOG. | — |
| 2.2 | ~~Default-load image path~~ — **Done**, startup auto-load into the first image layer. | — |
| **Lattice & pattern** | | |
| 0.9 | Pattern repetition: alternate checkbox, rows (default) / columns dropdown. | — |
| 2.32 | Shapes need to be selectable as lattice elements when creating them. | — |
| 2.33 | Iterative lattice deformation function (formula given, with an inner-radius interpolation and a border-allowed-to-be-negative param). | Answer: the given formula mixes an x-subscript with a y-subscript (`pt(x1,y2)` uses `y0/y1/y2` in the x half) — please confirm/correct it. Also: for an already-deformed lattice, how do already-adjusted in-between points get updated on later iterations, and how is "the initial vertex" tracked? |
| 3.1 / 3.4 | ~~Bounding-box scale, on-canvas~~ — **Done**, see CHANGELOG. Verified working for dumb, smart, and module shapes (not lattices — those don't have on-canvas handles of any kind yet). | — |
| 3.3 | ~~Skew, on-canvas~~ — **Done**, see CHANGELOG — includes a bottom-edge handle + draggable pivot marker (own independent pivot, shears the whole selection as one rigid group). Verified working for dumb, smart, and module shapes. | — |
| 3.5 | ~~Rotate, on-canvas~~ — **Done**, see CHANGELOG — respects `rotCenterMode` (group/origin/custom/corners), same pivot logic the PROPS Rotate button uses, plus a draggable pivot marker reusing `customRotCenter`. Verified working for dumb, smart, and module shapes. | — |
| 3.2 | ~~Centroid move (lattice offset_x/y)~~ — **Done**, see CHANGELOG. Renamed to anchor_x/anchor_y, added to all 6 lattice types, and given the same paired x/y + reset widget style as the smart-shape offset triples. | — |
| 3.6 | ~~Curvature (lattice), visual draggable handle~~ — **Done**, see CHANGELOG. Also wired up the lattice panel's live ghost preview on canvas (it never had one before), which the handle needed to have anything visible to sit next to. | — |
| **Style & visuals** | | |
| 2.20 | Expandable "Style" section (lattice element config + ShapePropsPanel): cmap/color/edgecolor/linewidth/linestyle/opacity, apply-to-selected vs. apply-to-more (current/future/dumb/smart/module checkboxes), CSS override so specified colors win over defaults. | Answer: this touches creation defaults, per-shape styling, and the CSS variable scheme — worth mapping out together before I start, rather than guessing the cascade rules. |
| **Data model & architecture (large, deferred)** | | |
| 0.6 | Rework the JS shape data structure. | Answer: paired with 2.26 below — do you want to tackle the backend rewrite first, or the frontend types independently? |
| 2.26 | Full Pydantic/SQLite data-model rewrite (detailed German spec: `BaseShape`, dependency graph, SQLite `shapes`/`dependencies` tables, project management). | Answer: this replaces the current data model wholesale — confirm you want to start this (and whether now, or after other work lands), since it's a multi-session undertaking. |
| 2.12 | Choose a sensible py/svg scaling factor (`SHAPE_SCALE` is currently hardcoded to 1, with a commented-out 1000). | Answer: what should it be, and is this a per-project setting or a fixed constant? |
| 0.1 | New "Create Module" page: build/load/modify a module (an arrangement of shapes exposing slider inputs). | Answer: your own comment says "not quite sure what i meant here" — what's the actual use case this page should serve? |
| 0.5 | "Conformal Mask" coordinate transform (e^z, Escher grid, doubly-periodic/elliptic functions) — map a polygon inside a lattice cell to u,v ∈ [0,1]. | Answer: flagged as low-priority in your own comment — still want this discussed, or shelve it? shelve it. |
| 1.11 | Let users upload a custom `.py` script (smart shapes / lattices / chain modules) with a function checklist UI, imported server-side. | Answer: this means the server dynamically imports/executes uploaded code — even local-single-user, confirm you want that tradeoff before I build it. Move to postpone section.|
| **Process / testing / infra** | | |
| new | App sometimes gets slow/unresponsive — investigate lightweight performance tracking to find bottlenecks. | Answer: any specific action that reliably triggers the slowdown, to help narrow down where to instrument first? |
| 2.3 | Preview caching: reuse the last preview instead of recomputing when nothing actually changed. | — |
| 2.21 | Extract allowed value-range per function arg via a helper (e.g. `val: float = {'min':0.0,'max':1.0,'default':0.1}['default']`). | — |
| 2.22 | Automated UI testing that exercises every option / shape-creation path. | *(In progress — `react-with-flask/tests/`, Playwright, `npm run test:e2e`; foundation exists, not full coverage.)* |
| 2.11 | Run `make_valid`/`.buffer(0)` on any polygon received from the UI if invalid. | Answer: most `api.py` routes already call `.buffer(0)` on invalid polygons — is there a specific route/case where this is still missing? |
| **Low priority / misc** | | |
| 2.18 | Tool to deform the unit cell. | Answer: "deform" isn't specified — what should the interaction/parameters be? |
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

**Not attempting without your explicit go-ahead** (real tradeoffs, not just missing detail): 1.11 and
2.23 (both mean the server executes user-supplied code); 2.26 (full data-model rewrite, multi-session
undertaking).

**Genuinely large / multi-system** (design mapping needed before there's a concrete "the steps", not
just missing a decision): 2.20 (Style section touches creation defaults, per-shape styling, and the
CSS variable scheme); Section 3's on-canvas skew/rotate (3.3/3.5) need new drag-handle interaction
code built from scratch, consistently across 4 shape kinds.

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
