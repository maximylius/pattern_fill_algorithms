# Roadmap

Items are numbered `section.item` from the original list (e.g. "implement 1.2, 1.3 and 2.4") so
they're easy to refer to in conversation — numbering never changes, even as items move around this
table or off to `CHANGELOG.md`. One table, sorted thematically; open/actionable items first within
each theme, low-priority and Done items pushed toward the bottom.

## new untracked to-dos (dont delete this heading)
- the preview if often not representing the fill value correctly the space between rings is often not empty but still filled with the preview color. There must be some difference in construction vs the real shape that causes this.
- there shall be a way in the UI to directly drag the anchor, vanish point or concentric offset point. the problem is that they initially often lie at the exact same location. so on mousedown if they are sufficiently close a pop up menu shall open which can be controlled with the scroll wheel or the arrow keys (it gets focus) to select which of the points the user wants to drag. if the user just drags it then it shall just take the top entry point  of the list (which will be the anchor) and this one will be dragged while the rest stays in place. clear? 
- i also noticed one problem: when picking the concentric offset (and vanish point) it works fine if our shape is anchored at 0,0 but if its not then its not working correctly: then picking our vanish point or concentric offset shall interpreted relative to the anchor position and the outer radius. 
- what do you think about renaming r_outer to radius and r_levels to rings? If you agree implement that. (at best consistently everywhere also in backend)
- in circle sector argument center_segment shall be called center_sector. (at best consistently everywhere also in backend)
- the erase full shape should also work on smart shapes and modules. 
- try to find out why the calc function does not work. in this example i entered 2*2. Error: unsupported operand type(s) for //: 'dict' and 'int' Traceback (most recent call last): File "C:\Users\econometrics\Documents\Privat\pattern_fill_algorithms\api\api.py", line 395, in generate_smart_shape result = sm.build() File "C:\Users\econometrics\Documents\Privat\pattern_fill_algorithms\api\py_patterns\models\smart_shape.py", line 202, in build result = func(**resolved) File "C:\Users\econometrics\Documents\Privat\pattern_fill_algorithms\api\py_patterns\param_preparation.py", line 78, in wrapper return func(*new_args, **new_kwargs) File "C:\Users\econometrics\Documents\Privat\pattern_fill_algorithms\api\py_patterns\smart_shapes\smart_shape_helpers.py", line 45, in wrapper geom = func(*args, **kwargs) File "C:\Users\econometrics\Documents\Privat\pattern_fill_algorithms\api\py_patterns\smart_shapes\smart_shape_helpers.py", line 89, in wrapper geom = func(*args, **kwargs) File "C:\Users\econometrics\Documents\Privat\pattern_fill_algorithms\api\py_patterns\smart_shapes\circle_rays.py", line 45, in create_circle_rays step_sizes = cycle_list(regularity, n=n_rays, t=np.array) File "C:\Users\econometrics\Documents\Privat\pattern_fill_algorithms\api\py_patterns\param_preparation.py", line 13, in cycle_list return t((l * (n // len(l) + 1))[:n]) ~~^^~~~~~~~ TypeError: unsupported operand type(s) for //: 'dict' and 'int'.
- clean up the README again.
- somehow the pattern is not generating, whats the problem
- lets think about a way of referencing the 

**Investigated 2.46's seed-reuse part — found it's not just missing, the existing code's own claim
about it is false.** `PatternModule.build()` (`pattern_module.py:444-455`) already has code + a
comment claiming cell 0 "uses the element's natural seed (matches SVG preview)" when no seed is
set. Traced it end to end and neither half holds:
1. `/api/create-pattern` rebuilds every face element fresh from serialized JSON on each request
   (`api.py` ~1292/1305, via `_shape_module_data_to_py`/`SmartShape(...)`) — no per-element seed is
   sent from the frontend, so each rebuilt `ShapeModule`/`SmartShape` draws a brand-new random seed
   at construction (`shape_module.py:59-62`, `smart_shape.py:126-129`). The seed used for "cell 0"
   is uncorrelated with whatever the live SVG preview last showed.
2. Cell index 0 isn't even the lattice's geometric center — `create_pattern()` just takes
   `list(lattice_geom.geoms)` in whatever order Shapely returns (`api.py:1267`), no center
   selection. The actual "center cell" concept the rest of the app uses (e.g. "Insert Center
   Element") comes from a *different* route (`/api/load-interface/lattice-elements/generate`),
   which explicitly computes a `centered_index` via row/col/el matching (`api.py:560-601) — that
   index is generally not 0, and `PatternModule` never uses it.

A real fix needs: (a) the frontend to send the live-preview face element's actual current seed
through to `/api/create-pattern`, and (b) `PatternModule` to identify the true center cell using
the same logic `centered_index` already uses, not `n==0`. Given this touches the request/response
contract between frontend and backend plus ties into the still-undiscussed 0.8 (hierarchical
randomness) design question, I stopped here to report rather than build a fix blind — is this
still worth doing now, and does the fix direction above look right?

**Done — offset system rename + extension:** `shift`→`anchor` renamed everywhere (circle_sectors,
circle_rays). Extended to circle_segments (renamed its existing `c_rel_x/y`→`concentric_offset_x/y`,
same behavior; added a new `anchor_x/y` rigid shift) and ngon (renamed `c_rel_x/y`→
`concentric_offset_x/y` likewise; didn't add a separate anchor since ngon's existing `center`
tuple param already does that job). Neither got a `vanishing_point` — that's specifically about a
wedge/ray-origin point that doesn't exist for continuous rings (circle_segments) or a single
polygon (ngon); a fake mapping would've been guessing. Along the way, found and removed a genuine
naming collision this created: an old, dead "anchor" widget in the frontend (matched only
`pixel_transformer.py`, never an actual reachable smart shape) — folded into the same unified
offset-triple UI instead. All 4 shapes verified building correctly in Python; frontend typechecks
clean. **Still needs a Flask restart to see live** — the dev server's reloader hasn't picked up any
`py_patterns` changes from this whole session.

**Done — bounding-box handles (3.1/3.4, 3.3, 3.5, 2.31, and the buffer-handle addition):**
`BoundingBoxOverlay` now shows for single-shape selections too (corner handles resize, same math
already used for multi-select — found and fixed a real bug this surfaced along the way: the
per-vertex edit-point handles could sit exactly on top of a bbox corner handle and silently
swallow its clicks, since SVG has no z-index; fixed by forcing the bbox overlay to always paint
last). Added 3 new drag handles along the top edge, each a stick + symbol: buffer (◎) at 25%,
rotate (↻) at 50°, PowerPoint-style — drag to rotate around the shape's own centroid — skew (◫) at
75% — horizontal drag = shear angle. Rotate/skew live-preview as you drag and are undo-tracked;
buffer has no live preview (it's a real Shapely backend call) and applies once on release via the
existing buffer handler. Verified via Playwright: all three handles render, rotate and skew each
visibly change the shape and undo reverts exactly.

**Done, both from your own diagnosis:** selection tool no longer selects lattice background/center
shapes (click, drag-select, and Ctrl+A all now exclude anything with the `lattice-shape` CSS
class); the "subtract leaves an outline" bug was exactly what you guessed — subtract mode had no
lattice exclusion at all, so a subtract drag near the lattice cut a real hole into it (huge
relative to normal shapes, so the hole boundary read as a persisting outline). Both subtract and
the eraser (Remove Shapes/Remove Vertices) now exempt lattice shapes *unless* already selected via
the Shapes List first, matching what you asked for.

**Answered:** cuts implementation — built as a generic decorator (`apply_linear_cuts` in
`smart_shape_helpers.py`) rather than copy-pasted per shape, reusing circle_segments' exact
half-plane rotate+intersect math. Not hacky, but it infers the cut radius from the shape's own
bounding box rather than reading an explicit `r_outer` kwarg, since the decorator has to stay
generic across shapes that don't all name their radius param the same way.

**Removed per your note** ("I don't understand that item, let's remove it"): 2.25 (insert
dumb-shape/subtract mid-freehand-draw).

**Postponed per your note:** the dumb-shape-tracks-its-smart-shape-origin idea.

Done: ported `cuts`/`cut_angles` to circle_sectors and circle_rays via a shared
`apply_linear_cuts` decorator (skipped ngon — it already has its own, more capable native cuts
with wedge support); `slice_angle` wasn't ported separately since `apply_geom_transforms`'s
existing `rotation` param already does the same job for every smart shape. Outline/Line tools
were already ungrouped with a Drag/Click toggle in an earlier commit this session — done.

- Answer this for me: is circle_segments still worth keeping now that circle_sectors has cuts too?
  My read: not fully redundant — circle_segments computes true continuous concentric rings with no
  angular discretization at all, while circle_sectors always partitions into `n_sectors` wedges even
  at `every_nth=[1]` (no gaps), so for smooth ring-only shapes circle_segments will look rounder
  at a given `n_segments` and has no analog to circle_sectors' per-sector gap pattern getting in the
  way. circle_segments also still only has the one concentric-offset-style param (no shift/
  vanishing_point). If you don't actually use the "smooth rings, no sector partitioning" look,
  it may be redundant for your purposes — but I didn't want to delete a shape kind without you
  confirming, since existing saved shapes could reference it.

Where I need a decision from you before I can act, the **What I need from you** column has a
question — reply inline after "Answer:" (or just tell me in chat) and I'll pick it back up.

| # | Item | What I need from you |
|---|---|---|
| **Smart shapes** | | |
| new | ~~Give each smart shape's 3 center-offset concepts (anchor / vanishing_point / concentric_offset) their own independently-set x/y coordinate pair~~ — **Done**, see notes above. All 4 circle-family shapes now expose whichever of the 3 they meaningfully support. | — |
| 0.3 | CircleSegment: drag to change the arc, keeping its two vertices fixed. | — |
| 0.4 | Replace selected vertices with a SmartShape (auto-infers, selects, adjusts); its children (circles, circle segments, rectangles) become clickable/editable in place. | Answer: what should "children become clickable" mean concretely — click opens that child's own editor panel, like a nested SmartShapeForm? |
| 2.1 | Improve UI for Polygon N-side input. | Answer: what's currently wrong with it — a specific pain point, or just "make it nicer"? |
| 1.3 / 2.29 | ~~Auto-pre-select Randomizer type + size by param type~~ — **Now actually done.** You were right, it wasn't: `ParamEditorModal` (scalar float/int params) used `pickBestRandomizer()` correctly, but `ListItemEditorModal` (list params' "+ Add Randomizer", e.g. `r_levels`) always defaulted to `randTypes[0]` — whatever happened to be first in the randomizer registry — ignoring the element type entirely. Fixed: now threads the list's element type through and uses `pickBestRandomizer()` there too. Verified: `r_levels` -> Add Randomizer now opens Uniform, not Bool. | Yes almost but the default randomizer low value shall be 50% of the default value and the high value shall be 100% of the default value (rounded if type is int) |
| **Chain modules & shape operations** | | |
| 1.1 | ~~Multiple shapes entered in the same Shape Module input field = shorthand for `ext_MultiPolygon` on them (dumb shapes only)~~ — **Already effectively done.** `ShapeSelector` already accepts multiple shape chips per field, and `shapeModule.ts` already combines them via a pairwise `group` reduce — verified directly in Python that `group(group(a,b),c)` produces an identical MultiPolygon to a direct `ext_MultiPolygon([a,b,c])` call, since `ext_MultiPolygon` flattens nested MultiPolygons either way. Not implemented: the "dumb shapes only" restriction — nothing currently stops you from putting a smart/module shape in a multi-select field too. | Answer: do you actually want that restricted, or was "dumb shapes only" just describing the expected use case rather than something to enforce? Geometrically it works regardless of shape kind. |
| 2.34 | Pixel Image / Shape Layer / self: collapsed-by-default nested-operations section at the end (like ShapeModule's), but without Reactive Inputs allowed. | — |
| 2.46 | Nested shape groups: pattern gets one wrapper group (`id=pattern_id`), each shape-module its own group, exploding only goes one level, multipolygon `unary_union` results stay grouped not flattened, shapemodule ids created in the pattern module too, center-cell face element reuses the current seed when eligible. | Answer received: do both, seed-reuse first, and fold it into the 0.8 (hierarchical randomness) discussion rather than treating it as separate — *(seed-reuse part not yet started)*. |
| 2.44 | Nested Randomizer/Reactive support — a Randomizer's own params (or a Reactive's) might themselves be Reactive or Randomizer values. | Answer: what's missing from `resolveRandomizer`/`exhibit_inputs` today that you've actually hit — a concrete failing case would help scope this. |
| **Randomizer / Reactive / Calc inputs** | | |
| 0.8 | Random-seed propagation strategy across pattern → module → smart-shape → input levels, with a per-instance-vs-per-cell distinction for wiggle seeds. | Answer: this is a real architecture question (variables at each hierarchy level) — worth a dedicated design conversation rather than a quick answer here. |
| 1.12 | Think through where randomness scaling should apply. | Answer: same as 0.8 — needs a scoped discussion, not implementable as written. |
| 2.23 | Let users write custom Randomizer/Reactive functions from browser-typed code, prepopulated with `np.random`/`math` helpers. | Answer: this means the server executes user-supplied code — even single-user-local, that's a real tradeoff. Confirm you want that before I build it. |
| **Drawing tools & canvas interaction** | | |
| new | ~~Add on-canvas control UI handles, starting with the bounding box~~ — **Done**, see notes above. Scope so far: dumb shapes only (module/lattice not yet wired to the same handles). | — |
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
| 3.1 / 3.4 | ~~Bounding-box scale, on-canvas~~ — **Done for dumb shapes**, see notes above. Not yet extended to smart/module/lattice shapes. | — |
| 3.3 | ~~Skew, on-canvas~~ — **Done for dumb shapes**, see notes above. Not yet extended to smart/module/lattice shapes. | — |
| 3.5 | ~~Rotate, on-canvas~~ — **Done for dumb shapes**, PowerPoint-style handle exactly as specified. Not yet extended to smart/module/lattice shapes. Rotation-around-other-points noted for later, not done. | — |
| 3.2 | ~~Centroid move (lattice offset_x/y)~~ — **Already fine**, exists on Quadrilateral lattice; not yet on the other 5 lattice types. | Answer: is offset_x/y needed on every lattice type, or was Quadrilateral always the only one meant? No we need that for all all. And it shall be called anchor the same input style as in smart shapes.|
| 3.6 | ~~Curvature (lattice)~~ — **Already fine**, exists on every lattice type. | yes but i want to have a visual draggable handle for that. |
| **Style & visuals** | | |
| 2.20 | Expandable "Style" section (lattice element config + ShapePropsPanel): cmap/color/edgecolor/linewidth/linestyle/opacity, apply-to-selected vs. apply-to-more (current/future/dumb/smart/module checkboxes), CSS override so specified colors win over defaults. | Answer: this touches creation defaults, per-shape styling, and the CSS variable scheme — worth mapping out together before I start, rather than guessing the cascade rules. |
| **Data model & architecture (large, deferred)** | | |
| 0.6 | Rework the JS shape data structure. | Answer: paired with 2.26 below — do you want to tackle the backend rewrite first, or the frontend types independently? |
| 2.26 | Full Pydantic/SQLite data-model rewrite (detailed German spec: `BaseShape`, dependency graph, SQLite `shapes`/`dependencies` tables, project management). | Answer: this replaces the current data model wholesale — confirm you want to start this (and whether now, or after other work lands), since it's a multi-session undertaking. |
| 2.12 | Choose a sensible py/svg scaling factor (`SHAPE_SCALE` is currently hardcoded to 1, with a commented-out 1000). | Answer: what should it be, and is this a per-project setting or a fixed constant? |
| 0.1 | New "Create Module" page: build/load/modify a module (an arrangement of shapes exposing slider inputs). | Answer: your own comment says "not quite sure what i meant here" — what's the actual use case this page should serve? |
| 0.5 | "Conformal Mask" coordinate transform (e^z, Escher grid, doubly-periodic/elliptic functions) — map a polygon inside a lattice cell to u,v ∈ [0,1]. | Answer: flagged as low-priority in your own comment — still want this discussed, or shelve it? |
| 1.11 | Let users upload a custom `.py` script (smart shapes / lattices / chain modules) with a function checklist UI, imported server-side. | Answer: this means the server dynamically imports/executes uploaded code — even local-single-user, confirm you want that tradeoff before I build it. |
| 2.37 | Redesign the left/right side panel: bookmark tabs (Dumb/Smart/Module/Text/Lattice/Pattern) with × only (no minimize), collapsible shapes section above layers. | Answer: your own comment says you're not sure if you meant the left or right panel — which one, and is this still wanted? |
| **Process / testing / infra** | | |
| new | App sometimes gets slow/unresponsive — investigate lightweight performance tracking to find bottlenecks. | Answer: any specific action that reliably triggers the slowdown, to help narrow down where to instrument first? |
| 2.3 | Preview caching: reuse the last preview instead of recomputing when nothing actually changed. | — |
| 2.21 | Extract allowed value-range per function arg via a helper (e.g. `val: float = {'min':0.0,'max':1.0,'default':0.1}['default']`). | — |
| 2.22 | Automated UI testing that exercises every option / shape-creation path. | *(In progress — `react-with-flask/tests/`, Playwright, `npm run test:e2e`; foundation exists, not full coverage.)* |
| 2.11 | Run `make_valid`/`.buffer(0)` on any polygon received from the UI if invalid. | Answer: most `api.py` routes already call `.buffer(0)` on invalid polygons — is there a specific route/case where this is still missing? |
| **Low priority / misc** | | |
| 2.18 | Tool to deform the unit cell. | Answer: "deform" isn't specified — what should the interaction/parameters be? |
| 2.31 | ~~"Bounding box"~~ — confirmed same ask as the handles item above — **Done**, see notes above. | — |
| **Done — see `CHANGELOG.md` for full detail** | | |
| 0.7 | Create module class — already fine, the `ShapeModule` class (`shape_module.py` + `shapeModule.ts` mirror) is the whole Chain Module feature. | |
| 0.10 | Cmd+A selects all shapes. | |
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
