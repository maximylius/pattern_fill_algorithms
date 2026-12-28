# Roadmap. This file should not include finished items — those live in CHANGELOG.md. Only open todos below.

`ROADMAP_R3F.md` (3D object/scene editor) and `ROADMAP_DATABASE.md` (persistence/schema deep-dive)
stay separate — both are large, self-contained references, not item lists. `ROADMAP_TUTORIAL.md`
holds the full tutorial-system design. `ROADMAP_HEIGHTMAPS.md` holds the Height Map / Distortion
Layer system design (core model, compositing, Height Brush, 3D import, active-region masking —
frontend/pipeline integration ongoing). `ROADMAP_PATTERN_PROJECTION.md` holds the (not-started,
deliberately postponed) warped seamless pattern projection pipeline design. `ROADMAP_SDF_BLEND.md`
holds the "shapes blend into each other" full-3D-modelling design (SDF/raymarching, blend graphs,
groups, anaglyph reasoning) that a critical review of the height-map approach converged on -- a
2-sphere proof of concept is built and verified; the full authoring UI (blend graph, groups,
camera) is not.

Sections:
- **Active / actionable** — small-to-medium, no blockers, worked through directly.
- **Large, but do anyway** — real, unambiguous asks that are just big. Worked through same as
  Active, just slower, each ideally getting its own focused pass.
- **Too Large** — deferred: a genuinely separate sub-project, a fundamental data-model
  rearchitecture, or blocked on infrastructure that doesn't exist yet.
- **Open Questions** — needs your input before acting on it.
- **Postponed / Shelved** — explicitly parked by you rather than actively worked.

## Active / 
- Transform group: the slider, white-to-transparent background and the XY label are built (see CHANGELOG); the original line was cut off after "also we have" -- what followed is unknown, ask the user.
- we discussed earlier that the buttons dont take their position on the screen into account - we have added that logic for the bubbles now. can we add that logic to the buttons aswell? and i wonder our buttons have a small indend for the finger no? its visible in the refraction. but why dont we apply the shading accordingly here?
- the glass frame is somehow still a bit weird. when switching the dispersion between default 0.7 and 0.0 i notice a bright stripe at the left hand side of the toolbar. my theory: now some rays reach further left and are out of sample and thus appear as white. thus we need more of a margin. i forgot whether its that bleed margin. also the chrome frame is consistently brighter than the glass buttons when infront of a dark background. maybe we apply brightness somewhere and didnt catch it. because normally id rather expect the opposite as we have a tiny bit of frostiness enabled for the buttons theyd rather be a bit brighter.
- the transform inputs for smart shape does not seem to allow random inputs - but they should. for example should one be able to set a random rotation.
- Optimizing channel: optimize a parameter so the shapes' colours match an image / background. NOT about choosing colours: the colours are already assigned (static, per group); the optimizer tunes a geometric parameter (size, rotation, offset, ...) so that the result matches the background best, e.g. the red circle grows where the background around it is redder, shrinks where it is not. Needs a colour-match measure in `_measure_quantities` (`api/py_patterns/models/channels.py`; today only geometry: area, perimeter, bbox, and overlap with a reference shape), based on the Reactive pixel-sampling code: sample the picked image layer under the candidate's footprint, compare it with the shape's assigned colour (a perceptual difference such as delta-E, or per-channel), and expose it by name for the objective expression (minimize the difference, or maximize the coverage of matching pixels). The candidate must know its own assigned colour (group colour rule / style override) and its cell, and the channel editor needs a picker for the image layer (the same one the Reactive channel has). The earlier design note ("`color_diff` via the Reactive pixel infrastructure", Optimizing channel section below) described the measure but it was never built. Decide then: compare the mean colour under the footprint or the whole pixel distribution, and how overlapping shapes share the pixels.
- another thing i dont seem to find anymore is the function of the 3d editor to use a shape layer and wrap the object in it. i forgot how that was called but that was a cornerstone of our 2d to 3d patter pipeline.

- new feature: reflections. i wonder whether we can make another feature which distorts an svg in another way that is reflecting it.  image our svg beeing a vertical wall and infront of it we have some whater and we look at the water and see the reflection of the svg in the water. but again we dont want to work with pixel images but with reflections. and i wonder whether we can use the surface to calculate a continous mapping function to distort our svg s.t. it represents our image through the waves. and i wonder whether for this effect to work whether its important whether our svg comes from a flat surface (as if it was a printed photo in the scenary) or whether its important that it stays in the 3d world - like the pattern warped around our object.
- idea for another pattern: make a pattern that is dependend on 3d surface orientation. for this we need to extract an rgb 3d surface orientation from 3d editor and have channels additional to rgb a channel that read r,g,b seperately this way we can have a pattern that is representing the 3d surface orientation i imagine something like rotating cuboid 
- thats maybe something for later: but maybe there is a way to identify parts of meshes that are almost perfect parts of a sphere - and that we can then offer specialized sphere wrapping.
- Photo mode: the one-time snapshot (current view or a saved camera view, size, angle) is built (see CHANGELOG). Still open: the toggle for a PERMANENT link (the image layer updates when the 2D editor is open and the 3D scene changed) and an in-viewport preview of the photo's frame.
- allow to right click on the items in the shape list. it should pop up all the options available when right clicking the shape on the canvas. 

- saving named brush tips per project (deletable) is done for the shapes brush; still missing the same for the height-map brush (HeightBrushConfigPanel).
- 3D editor chrome (built, see CHANGELOG): still open: restyle the panels' inner controls (Bootstrap) to the floating-panel style, a different 3D tint, and moving save / load / export out of the header.

- Panel-draft persistence across a BACKGROUND TOOL SWITCH (e.g. switching from Smart Shape to
  Module and back within the shared 'shape-edit' panel) still resets the draft -- this is a
  separate, larger, riskier change from the minimize/restore fix already shipped (see CHANGELOG):
  each of the 4 shape-edit sub-views (props/smart/module/text) is only conditionally rendered when
  `activeTab` matches it (`P_Shapes.tsx`), so switching tabs unmounts whichever one isn't active.
  Fixing it means keeping all 4 mounted-but-hidden simultaneously, which risks duplicate background
  work/fetches/effects across them -- deliberately not attempted blind.
- we still have too little bleed on our chrome frame. i still notice a faint glow towards on the north edge of the header and the west edge of the toolbar. and a general slight increase in brightness on the flat top. do you know how to fix that?
- lets discuss and improve the ui of the floating panels: first lets clean up the floating panel css
- What other performance improvements can we implement (beyond the glass-backdrop-sync work
  already done)? Asked generally, not investigated beyond that one mechanism yet.
- Maybe allow the user to toss pop-up windows or objects around (bounce off the walls)? Maybe even
  shapes (requiring a minimum velocity to avoid accidental flings).
- Selection rectangle "touched" mode performance optimization (bbox pre-filter / search tree) — you
  asked to discuss this specifically rather than just build it.
  started.
- Unifying smart/dumb shapes still needs a "Draw Shape" toggle (on by default): off means draw the
  shape into the canvas like dumb shapes used to; on means set attributes/anchor/size like smart
  shapes do today. Still missing.
- Mouse-travel cost from the left toolbar to a right-side tool-config panel is real for tools
  configured constantly mid-workflow (Brush/Vector Path jitter, etc.) — flagged for later: split
  the FREQUENTLY-touched sub-controls of a tool's config back out into a quick left-side arrow
  menu, while the rest stays in the right-side floating panel.
- The preview smart shape shall also receive bbox handles as an alternative input mode.
- Cog wheel / star shapes should probably be based on circle rays rather than ngons. Idea: a list
  input (cycling per ray) specifying how much wider/narrower each ray tip should be as a % of
  width at that radius (0% = pointed star). Could pair with a generic "rounded tip" module
  (flat edge + half-circle cap, radius-adjustable) applicable to circle_rays and similar. Also want
  two cog-wheel variants: simple and more complex.
- Shapes List two-version/extra-columns (dates, area, length, sort) / per-shape-stats brainstorm —
  explicitly deferred ("can wait"), only the existing basic list moved onto the panel primitive so
  far.
- Smart-shape generalization (integrate smart shapes into the simple-shape browse window, express
  many shapes as lower-degree-of-freedom configs of the 4 standard smart shapes via a dependency
  graph — e.g. square ← rectangle/rhombus/square ← 4-sided-poly ← ngon; semi-circle/quad-circle/
  circle-sector ← circle). Phases 1-3 + Phase 5's catalog-unification (preset catalog with
  Generalize-to ancestry chain, `BrowseSimpleShapesModal.tsx`) are built. **Still open**: Phase 4
  (dirty-tracking a preset-based shape modified via Substract/Eraser + a "Restore Smart" action),
  the rest of Phase 5's preset coverage (Vesica Piscis, Reuleaux Triangle, Stadium, Heart — lower
  priority, likely needs new Python generators), and pruning rotation/n_segments out of the
  arrow-menu per converted preset.
- Dissolving smart shapes into dumb shapes means their initial bounding box is drawn (unclear
  scope, flagged as-is).
- "Stadium" shape's `h>w` cap-direction bug (mirrors both caps inward, produces a concave-notch
  shape with no matching geometric name) — undecided: (a) whether to fix the cap-direction bug, and
  (b) whether the resulting shape is worth adding as its own dumb-shape kind.
- When the former dumb-shapes tool is active, the side panel should open the smart-shapes panel to
  adjust smart-shape options; rotation (Transform group) and n_segments (if applicable) would then
  live there instead of the arrow menu.
- Allow manual modification (Substract/Eraser) on smart-derived shapes; track when a shape is no
  longer equivalent to its smart version, offer "Restore Smart" (with a warning) to get back.
- Rings and cut properties should be activatable on any shape, not just the ones that have them
  today.
- Eraser: off-canvas tip preview matching Brush's own (lowest priority).
- Eraser tip-shape/angle/height config (mirroring Brush's) — effect-radius indicator stays a plain
  circle, lowest priority of what was asked.
- Shapes drawn above ~200k zoom start to shake and their fill polygon slightly mismatches their
  boundary — likely an SVG/rasterizer precision limit. Investigated: DOM math (`getScreenCTM`/
  `getBoundingClientRect`) stays stable to ~6-7 sig digits even at zoom=1e9, ruling that out.
  Unconfirmed hypothesis: Chrome's Skia rasterizer does paint math in 32-bit `SkScalar` (~7 sig
  digits) which a tiny viewBox at extreme zoom could exhaust — a headless-Chromium screenshot-diff
  test was inconclusive (headless disables GPU accel, different code path). No `ZOOM_MAX` cap added
  since the mechanism is unconfirmed. Needs a real GPU-accelerated browser session to test.
  Related/possibly the same root cause: snap-to-grid's north-west offset bug still persists, and
  you separately noticed shapes get shaky starting at a much lower zoom (~10x) near a grid edge —
  worth checking whether these two shake reports share one cause.
- Outline/Vector Path stroke rendering: tip-shape/width/taper/pressure/line-style still don't apply
  to those tools (only Jitter Filter/Simplify/Morph Filter are inherited from Brush config today) —
  needs the larger "render as a filled pen stroke" rework, not attempted. Split Path/hole-
  subtraction still operate on the raw pre-smoothing `points` array.
- Font layer native Bold: first draft only supports one font-wide slot via a plain URL field.
  **Not built**: per-glyph/per-variant bold-font selection, a real upload UI.
- Continue refactoring `P_Shapes.tsx` into smaller components — ongoing opportunistic pass.
  Guidance: state read by 2+ sibling components belongs in `editorStore.ts`; state private to one
  child stays local. File now ~2,271 lines (was ~7,000 at peak). Two small single-purpose effects
  (isImageMode-forces-pan, leaving vector-path resets splitPathMode) left in place, low value to
  relocate. Start with a fresh read/grep next time rather than assuming a past pass was exhaustive.
- Ngon cut-line fix not interactively drag-tested against a real irregular ngon live — say the word
  if handle positions still look off once tried.
- Font Creator pair-rule (bilateral spacing) editor — remaining scope: min/max spacing RANGE
  display (no on-screen bounds label for the dx/dy sliders' -500..500 span), a canvas line
  visualizing the actual current spacing value (distinct from the existing dashed advance-width
  guides), "positioned to perfectly align with the spacing lines" (unclear which lines without a
  live screenshot), and undo/redo tracking for font-layer edits (a real architectural gap — font-
  layer changes bypass the undo/redo stack entirely; what counts as one undoable action needs a
  design decision first).
- Browse Simple Shapes modal: the tag taxonomy used (circular/quadrilateral/triangle) is a guess,
  not the original "described in more detail elsewhere" spec (never recovered) — say the word if
  you want it reworked once you've seen it. No "add a new simple shape kind" flow exists either —
  browsing/tagging/favoriting only covers the 7 shapes that already exist.
- Optimizing channel's reference-shape comparison: only `SmartShapeForm.tsx` sends
  `reference_shapes` today (`ChainModulesPanel.tsx`/`LatticeElementForm.tsx` don't yet, degrades
  gracefully). Also a STANDALONE smart shape (outside a lattice/pattern cell) can't resolve an
  Optimizing channel at all — `smart_shape.py`'s resolution path never passes `pattern`/`full_key`.
- Shape Module / smart-shape color+selection redesign, in progress:
  - **Chain-module Select op: semantic (ring/cut/element) selection**, not just flat positions —
    backend `resolve_group_selection` exists (used by Explode); the UI still only accepts flat
    positions. A "Select by: Position / Group" mode toggle is designed but not built.
  - "Other fancy selection functions" you mentioned — waiting on you to recall which ones.
  - **Hierarchical (cascading) color rule** — backend foundation built
    (`resolve_hierarchical_color_rule`, unit-tested) and the frontend editor
    (`GroupColorRuleSection.tsx`'s Level tabs, cascade computed client-side) is live-verified.
    Remaining scope: a third per-slot binding kind (Index channel: ordinary value mod palette
    length → discrete color; Optimize: joins a shared assignment solve); Optimize's cost function
    generalizing from the hardcoded image-distance placeholder to the `PenaltyFun`/Calc mechanism
    (open question: independent-per-slot penalties are easy via Hungarian assignment, but a penalty
    referencing OTHER slots needs the heavier DE/ICM solver already deferred elsewhere — worth an
    explicit scope decision); Geo-ref extending the axis-subset lattice upward (`Shape → Module →
    Cell → Pattern`) — needs those as real addressable levels, which don't exist yet; bulk linking
    ("link every Nth slot") via the existing `select_group` mini-syntax, not started; cross-shape
    linking stays blocked on the same heterogeneous-group/shape-provenance gap as the group-of-
    groups model below.
  - Full nested group-of-groups model is still an open design question, deliberately deferred.
- History/undo-stack memory consolidation for long sessions (repeated actions folded into fewer
  combined entries) — "just an idea," not scoped, no urgency signaled.
- Right-click Copy/Cut/Paste: an image-layer clipboard concept doesn't exist anywhere yet (only
  shapes have one) — extending copy/cut/paste to images is a separate, real feature.
- Text params (Size/Letter-spacing/Row-spacing/etc.) are plain numbers only — no Random/Reactive/
  Manual channel-bound value picker like `SmartShapeForm`'s params have.
- Brush smooth-buffer known limit, not fixable by segmentation or filter choice: two different
  parts of a stroke close in SPACE but far apart in PATH ORDER (a spiral's adjacent loops, a stroke
  wider than a gap it crosses) still merge if already touching in the raw pre-filter geometry —
  inherent to representing a stroke as one filled polygon; would need a structurally different
  "keep overlapping strokes visually distinct" feature, not scoped.
- Optimizing channel editor UI only exposes the old flat `bounds`/`max_iter`/`mode`/`objectiveExpr`
  shape — the backend's newer `OptimizerRange` + shareable, named `PenaltyFun` composition has NO
  frontend UI: no way to pick/reference an existing `PenaltyFun` by id, combine several via Calc,
  set a wall-clock budget, or do a vector-of-bounds joint search. Real, separate UI-design task.
- Discuss integrating skeleton functionality: connect a shape (progress=100%) to its skeleton
  (progress=0%) and interpolate all intermediate values, controllable via a channel.
- Maybe add closing/opening (positive buffer then negative or vice versa) as a shape operation —
  own bbox handle (left, halfway between center and top) and/or folded into the standard Transform
  operation (positive = closing, negative = opening). Maybe also a morphological filter option.
- Font Creator: LIVE component-reference model for composite glyphs (editing a shared base
  letter/accent auto-propagates to every composite glyph referencing it, plus a per-component
  "disconnect" toggle) — not built, today's "compose" bakes a one-time independent copy. Needs a
  font-layer-aware chain-node leaf type plus backend recompute support that doesn't exist yet.
- Font Creator per-run rich text: superscript/subscript/forced-variant/re-roll (a real per-run
  rich-text model beyond simple style flags) and per-glyph rotation/metric-stretch/stroke
  composition (font-layer text still uses raw drawn geometry, not live style transforms) — not
  built.
- Warning widgets: the "modify" dependency check is wired into the bbox resize and the transform-handle commits and asks in the app's own dialog (see
  CHANGELOG). Still flagged: it may prove too naggy in practice (fires on every drag-commit of a heavily-referenced shape, unlike delete's one-shot nature):
  say the word if you want it throttled or turned into a toast. A settings menu to disable specific warning groups isn't built — only makes sense once there's
  a third warning type to actually group.
- `tests/shapes.spec.ts`'s "same-tick fast drag" test currently fails (shapeCount ends at 1, not
  0) -- confirmed unrelated to the panel-coordinate-collision fixed in the other 3 tests in that
  file (this one dispatches events directly at the canvas element, bypassing real hit-testing).
  The 250ms same-tick discard threshold it exercises may have gone marginal as the app's own
  synchronous per-event work has grown -- flagged, not investigated.


## Large, but do anyway

### Lattice & pattern
- `quad_lattice.py`'s `shading_radial` param is a complete no-op — its shading code path has no
  angle/radial option at all. Needs your call on whether to add a real angle/radial code path.
- Lattice preview handles: scale and rotate of the lattice cell are built (`CellBoxOverlay.tsx`, see CHANGELOG), as is a curvature drag-handle
  (`CurvatureHandleOverlay.tsx`). **Still missing**: a skew handle during PREVIEW (before insert). Separately: curvature is currently a plain scalar
  param, not a vanishing-point interpretation — if you want the vanishing-point geometric interpretation instead, that's a different, unscoped math design.
- Pattern Draw (built, see CHANGELOG): still open: using the finished cell as a face element / pattern output, and lattices with more than one cell per
  repeat unit.

### Drawing tools & canvas interaction
- Brush tool needs real improvement: settings UI is still ugly, and it isn't very stable / doesn't
  handle complex tip shapes well. Worth researching best practices (Bezier/Chaikin smoothing, "lazy
  mouse" stabilization, pressure-based tapering + velocity-based stroke-end caps, RDP path
  simplification on mouseup accounting for tracked pen speed, parallel multi-stroke "ribbon"/
  sketchy-pencil effects).
- Right-click ambiguous-click disambiguation menu is scoped to overlapping SHAPES only. **Known
  gap**: vertex/anchor points, bbox transform handles, and offset-triple pick-points aren't covered
  — say the word if you want that extended.

### Smart shapes
- Broader "#name-tag categories" discovery taxonomy — no spec ever recovered for what tags/
  categories to use (guessing risks building the wrong one). Also: promoting star-like shapes
  needing an inner/outer ratio to real smart shapes.

### Canvas handles for the remaining smart shapes (plan, nothing built yet)
Today: anchor / vanishing point / concentric offset / cut axis (`OffsetPointsOverlay`), ring fractions (`RingHandleOverlay`), cut lines (`CutOverlay`),
the lattice curvature handle and the bbox handles. Each is bespoke (own props, own drag math) but they share the same plumbing: HTML handles placed by
`hooks/useLiveScreenHandles`, registered in `Selection/canvasHandleRegistry` (right-click "Select..."), drag writes throttled at 60 ms, the insert ghost
sits in a transformed `<g>` (`transformTarget`). The plan makes that plumbing a framework and describes every further shape as data.
- **Not every parameter gets a handle.** Handle: continuous spatial values (radius, widths/heights, ratios of a visible part, angles, positions along an
  edge or ring, offsets/points, path geometry) and counts that sit on a natural circle (n points, teeth, cusps, petals, rays). Panel only: booleans,
  enums/modes (mode, style, corner_style, width_mode, spiral_type), seeds, resolution (n_segments, n_edge_pts), wiggle dicts, easing, colours, the
  connection picker, equiangular/equilateral/parallel flags, abstract exponents with no visible counterpart (superformula n1..n3), and any parameter that
  is bound to a channel (its handle is shown disabled with "dynamic" in the tooltip; dragging it would silently unbind it).
- **`HandleSpec` (declarative, one list per generator, `SmartShape/handles/shapeHandles.ts`)**: `{ id, label, kind, params, when(args), place(frame, args) ->
  canvas points (one per list element for list params), apply(frame, args, index, canvasPoint) -> arg patch, min/max/snap, default }`. Specs reason in the
  shape's local frame (centre at 0, radius units); the framework maps local <-> canvas.
- **One frame hook** `useShapeFrame(args, polygons)`: the generated shape's centre, rotation and size in canvas units (anchor, the transform chain's
  rotate/scale/mirror steps and, for the insert ghost, the ghost transform / size-follow scale), so no spec repeats that math.
- **Primitive kinds, each implemented once**: `radial` (distance from centre along a direction -> scalar, absolute or ratio of the radius); `angular`
  (angle about a centre -> degrees, snap to 5/15 deg with Shift); `along-edge` (fraction 0..1 between two canvas points -> element i of a list: stripe
  positions on an edge, ring/cut fractions, arrow head/tail ratios); `size-box` (edge-middle handles -> width/height args, like the bbox resize but writing
  generator args); `point` (2-D point -> an x/y pair of args); `count` (drag around the circle, snaps to n = round(2 pi / angle step)); `path-vertex`
  (polyline corner -> segment length and turn angle together).
- **One renderer** `ShapeHandlesOverlay`: takes handle instances from the specs and renders them with the shared handle style, push-out rule, registry entry
  (right-click "Select..."), throttled writes, hover tooltip with name + current value, double-click = reset to default, Shift = snap, Alt = fine,
  arrow keys nudge. Works in Insert (ghost) and Update mode and for a selected inserted smart shape, writing args through the same path as the form
  (so panel and canvas always agree). The existing overlays become spec providers last, with identical behaviour.
- **Per shape**: Heart, Lemniscate: radius (radial). Teardrop: radius + sharpness (radial along the tip axis). Egg: radius + skew (point on the long axis).
  Superellipse: radius + exponent (diagonal handle, squareness). Limacon: radius + loop (inner loop size). Hypocycloid / Epicycloid: radius + cusps (count).
  Rose: radius + petals (count, half steps). Superformula: radius, m (count), a and b (axis lengths); n1..n3 panel only. Spiral: radius, turns (angular, at
  the spiral end), thickness (radial). Star: radius (outer vertex), inner_radius_ratio (inner vertex), n_points (count). Gear: radius, tooth_depth_ratio
  (tooth tip), tooth_width_ratio and bottom_land_ratio (fractions along a tooth), n_teeth (count). Arrow: width/height (size-box), head_length_ratio,
  head_width_ratio, tail_width_ratio (ratio handles on its own corners). Chevron: width/height, thickness_ratio, angle (angular at the apex). Circle
  Cluster: distance and radius_ratio (point/radial on the second circle), n (count). Tunnel: width (edge bar), path-vertex handles for every corner
  (segment_lengths + turn_angles), corner_radius (radial at a corner). Striped Polygon: stripe positions as along-edge handles on every connected edge (and
  on the second edge when "own positions" is on), stripe width as bar ends, custom side_lengths/angles via vertex handles. N-Sided Polygon: custom
  side_lengths/angles via vertex handles. Circle Sectors / Rays: add n (count) and ray width (along-edge). Lattices: curvature exists; add cell size
  (size-box), cell widths/heights (along-edge on the first cell), angle/shift (angular/point), progress (ratio on a cell edge), nrows/ncols (count snapped to
  cell borders), pick the centre cell by clicking; rotate/rescale/skew come from the preview bbox handles already on this list.
- **Build order (each step ships alone)**: (1) extract frame hook + instance type + overlay + registry/throttle with no behaviour change and move
  `OffsetPointsOverlay` onto it; (2) `radial` + `count` + `ratio` primitives with Star, Gear, the radius-only curves and Spiral; (3) `size-box` + ratio
  handles for Arrow and Chevron; (4) `along-edge` for Striped Polygon (incl. the second edge) and migrate rings/cuts; (5) `path-vertex` for Tunnel;
  (6) lattice handles; (7) polish: tooltips with values, readouts, reset, snapping, keyboard.
- **Testing**: each spec gets a round-trip check (`apply(place(x)) == x` within tolerance, plus min/max clamping) as a plain node test, and one Playwright
  drag per primitive on a probe shape (drag, read the arg back from the form).
- **Open**: show handles only while the shape is selected and its panel open (as the bbox), or always for a selected shape; handles for list entries that
  are sequence chips (only static entries qualify, a chip would be exploded as the ring handles already do).

### Style & visuals
- Lattice-element-config "Style" section — separate ask, still untouched.

### Image / Detect Pattern / Extract Stencil Layers
- "Pixel Extension / Edge Padding": a separate manual crop option and "pushed to the back of the
  canvas" z-order placement — distinct asks, not attempted.
- **Detail Map** — known limitation: paint coordinate mapping accounts for position/scale/rotation
  but not skew (a real fix needs inverting the combined skewX+skewY matrix). Persistence to a named
  `{project}{imagelayer}_ds_map.jpg` file is deferred (no per-project file-storage convention
  exists yet). Remaining backend semantics: "more detail"/"more smooth" boundary-adherence knob (c)
  doesn't fully exist as a real control (`PipelineConfig.boundary_error_fraction` is currently
  unused since global Douglas-Peucker simplification was removed for not being size-fair) — needs a
  spatially-varying simplification that only runs on sub-runs falling in a "smoother" painted zone,
  proportional to local paint intensity, without repeating the old global-cap mistake. The corner-
  rounding pass for "smooth" regions also isn't attempted. Also: a second use of the same brush
  infrastructure for layer-assignment nudging (N-way instead of 2-way) — must work at the REGION
  level (once segmentation determines a region, touched pixels nudge that whole region's
  classification), not per-pixel; needs a neutral/"white" brush value to flatten back to default;
  not yet designed how "coherent region" relates to brush strokes (before or after segmentation?).

### Process / testing / infra
- **SVG rendering performance**: combine same-colored shapes on non-active layers into one
  `<path>` — confirmed real gap, not built. Non-overlapping shapes can just concatenate path data;
  overlapping same-color shapes need a real geometric union (Shapely) first, or an evenodd fill
  would wrongly punch a transparent hole where they overlap. Real scope: (1) detect a shapes layer
  going inactive and merge its same-color shape groups, (2) re-split back into individually-
  addressable shapes when the layer becomes active again, (3) decide how per-shape click-to-select/
  hover keeps working against a merged path (today's `elementToShapeIdRef` assumes one shape per
  interactive element). "What other SVG performance speedups" was asked as an open brainstorm
  alongside this — no other concrete candidate identified yet.

### 3D / GIFs / low-priority creative
- Think about how to create animations (GIFs) by animating shapes, e.g. spinning them around.
- Stencil layers spaced depth-wise, each with its own depth.

### Library & saved patterns (built; what is left)
Built: the global library (`library_items`, `/api/library`, `stores/libraryStore.ts`); saving a generator configuration as "My shapes" (the
bookmark button in the Insert Shape panel opens the Save to library dialog: name, family tags, keywords, note) which acts as a preset
(level 1 = its channel-bound parameters, Generalize unlocks the generator); saving/loading patterns in the Create Pattern panel (motif
shapes with geometry and recipe, the channels they use, tiling rules, lattice incl. its pinned placement, how far a loaded copy may be
unlocked); the pattern's inputs are read out of its face elements (manual sliders, image-layer remap for reactive channels, missing
channels listed as broken); unlock levels 1 inputs + rows/columns, 2 tiling rules, 3 lattice, 4 face elements. Still open:
- Save **shape modules (chains)** to the library (only generator configurations are saved today) and Generalize for those.
- Remap actions for broken channels beyond the image layer (replace by a fixed value / manual slider); the exposed list does not yet
  edit non-manual, non-reactive channels (random, calc, optimizing): it names them, edit them in the Channels panel.
- Library management UI: rename, edit tags, export/import file for moving between machines, a "My patterns" browse (loading is a
  dropdown in the pattern panel today).
- Leftovers of the pattern-owns-its-lattice redesign: rebuild the ShapeModule "bind to lattice cell" picker on the pattern's lattice
  (it still expects an inserted lattice shape); a "stale center element" hint when the lattice changes after pinning (or keep it
  linked); remove the dead background-lattice machinery in the main canvas
  (`latticeElementParams`, `useLatticePanelEffects.ts`, `svg_grid` lattice drawing).

### Channels (reactive/randomizer unification)
Rework reactiveInputs/randomizer inputs by introducing a mediator type called **channels** — one
named source (Random/Reactive/Optimizing/Manual), many consumers, each free to apply its own local
transform on top (same shape as CSS custom properties / node-graph shared inputs / spreadsheet
named ranges). Manual-channel sliders, channel-CRUD basics, id scheme, the OptimizingChannel
reference-shape-picker question, the per-shape "channels used by this shape" section
(`ChannelsUsedSection`), and the int-rounding fix are already built. **Genuinely still open**:
- Distribution-visualization histogram: wherever real, bounded iterations exist (lattice cells,
  chain-module repeats), enumerate them and histogram the REAL per-iteration values by running the
  actual production code path per iteration; synthetic sampling only as a fallback for a genuinely
  single, non-repeated draw. Needs `Context.input_ranges` (`context.py:24`, declared but never
  populated) filled in per-subtype and threaded to the frontend. Must reflect the value AFTER the
  full per-param transform, not just the raw channel source. Live-updates as sliders are dragged
  (drag-throttled) — Random re-histograms client-side from already-fetched samples; Reactive's
  pixel/geometry sampling needs a backend round-trip per update.
- `ShapeModule.cell` vs `context.current_cell_index` follow-up — the latter is traced and confirmed
  correct end-to-end through a chain; the former attribute wasn't traced yet.
- Optimizing channel (generalizing the existing hard-wired `OptimizingInput`): objective should be
  a Calc expression (reusing the existing sandboxed `SAFE_FUNCTIONS` allowlist) over measurable
  quantities (area/perimeter/centroid_dist/bbox/aspect ratio, and vs. an explicit reference shape:
  intersection/union/difference/symmetric_difference area, color_diff via the Reactive pixel
  infrastructure) with three modes (minimize/maximize/min_abs_diff). Reference-shape fixed-vs-same-
  cell-realization is implied by the reference's own shape kind (dumb = fixed, smart/face-element =
  compare against its own same-cell realization) — no toggle needed.
- Still undecided: the modal rework itself (Randomizer tab currently would get swallowed by
  Reactive-style UI once unified); channel-CRUD UI (rename/delete/edit a channel's own settings);
  `channel_ids` uniqueness scheme (a per-project counter/slug is enough); whether `OptimizingChannel`'s
  reference-shape picker needs its own multi-select UI or reuses `ChainModulesPanel`'s
  `ShapeSelector` as-is.
- Pixel Image / Shape Layer / self: collapsed-by-default nested-operations section at the end (like
  ShapeModule's), but without Reactive Inputs allowed.

## Too Large

- **Warped Seamless Pattern Projection Pipeline** ("project a flat, pre-tiled SVG vector pattern
  onto a complex 3D shape defined by a multi-layer heightmap... pure vector level... no
  intermediate pixel or canvas rendering") — a real camera-projection matrix, three blended
  cartographic surface projections (conformal/stereographic, equal-area/Lambert azimuthal, gore/
  sinusoidal-interrupted) with a barycentric blend UI, backface culling against a real mesh, SVG
  path linearization/subdivision, and clipPath-based gore-seam masking. A genuinely separate
  sub-project on the scale of the Height Map system itself, and it directly reopens a decision
  `ROADMAP_HEIGHTMAPS.md`'s own "Why not a literal 3D drape" section already made against building
  a mesh/UV/camera pipeline — needs an explicit call on whether that's a deliberate reversal or
  this should stay a separate opt-in mode. Full spec, open questions, and suggested build order:
  `ROADMAP_PATTERN_PROJECTION.md`.

## Open Questions

- Wiggle seed relative to parent seed — an option for wiggle's own seed to derive from the shape's
  "parent" seed instead of being fully independent. Your own proposed answer: look up the shape's
  own seed (roll one if none exists), then derive via something like `Calc: Seq(0,9,10)+shape_seed`,
  flattened to supply the wiggle seed — needs confirming this is enough or if a further design
  decision is still needed (ties into the still-unbuilt "representation seed vs. user-set seed"
  idea in `ROADMAP_DATABASE.md`).

## Postponed / Shelved

These were explicitly parked rather than actively worked — revive by moving back up, or just say so.

- The text input shall receive the transform group at the bottom.
- Critically rethink the UI layout — toolbar is good, but the side panels sometimes feel like a
  dual navigation infrastructure.
- Further improve the bbox handles.
- Re-think the right-hand side panel — default-to-right-click-to-edit a shape (should also work on
  the shapes list).
- Bundle resource groups (Layers, Shapes-with-detail-columns/sort/relations, Images, Channels) into
  the drawing-area frame or footer, opening a side list — maybe even move into the header, freeing
  the header for 3D mode / 2D export / settings / help / login / feedback buttons.
- Shared scale/bounding-box concept across tools that share functionality (e.g. ngon side length
  driving scale so all shapes fit the same bounding box) — Brush should stay independent though.
- Further input-layout improvements — analyze best practices for different screen sizes.
- Ngon scale/length definition works weirdly, needs testing.
- Integrate geometry avoidance to cover negative layers.
- Integrate a stability feature showing where shapes become unstable (and clearly show holes).
- Integrate a ruler tool (measure) + scaling tool (convert to real cutting units). Low priority —
  after the P_Shapes refactor.
- Integrate a magic-wand tool (like Photopea) on the image layer.
- Cairo lattice: track (or offer to track) vertex order for the transformation so the shape follows
  correctly under rotation — needs investigation, not just a lookup.
- Tool to deform the unit cell.
- Make "isometric cube pattern" an out-of-the-box pattern.
- Merging simple shapes that include brush-drawn (`draw-line`) parts loses the ability to modify
  those lines' attributes afterward — even if still in the undo stack.
- "Conformal Mask" coordinate transform (e^z, Escher grid, doubly-periodic/elliptic functions) — map
  a polygon inside a lattice cell to u,v ∈ [0,1]. Low priority.
- New "Create Module" page: build/load/modify a module (a shape exposing slider inputs). Bundled:
  (1) rename "Shape Module"/Chain Module → "Shape Chain" everywhere, (2) a new "Module" concept — a
  shape with named, semantically-typed input channels. ❓ Not sure anymore — ping whenever clearer
  (note: the channels design above already covers most of the "Module" half of this).
- ❓ Let users write custom Randomizer/Reactive functions from browser-typed code, prepopulated
  with `np.random`/`math` helpers. **Security tradeoff**: the server would execute user-supplied
  code — a real tradeoff even single-user-local.
- ❓ Let users upload a custom `.py` script (smart shapes / lattices / chain modules) with a
  function checklist UI, imported server-side. **Security tradeoff**: the server would dynamically
  import/execute uploaded code. Want to go ahead despite that, or scope it down (e.g. a vetted/
  sandboxed subset)?
- Image collage — combine multiple images into one larger image; also allow colored (opacity-
  capable) background shapes on a pixel image.
- Add functionality to show material dimensions (one ratio per project, consistent across layers)
  and material type (dropdown of materials you might use) on the canvas.
- Brainstorm: stencil-specific constraints (enforcing min gaps, min bridges, preventing islands)
  applied to shapes — closely related to the shapes layer; may make sense to fully integrate rather
  than bolt on.
- Feedback workflow: click "give feedback," click the object to comment on, type feedback, then a
  button to copy feedback to clipboard + delete, or submit (or just make the feedback item
  deletable).
- Tutorial system — superseded by `ROADMAP_TUTORIAL.md`'s full design doc (still **Too Large** to
  build in one pass, no longer unscoped). One idea from the old writeup the new doc did NOT carry
  forward, kept for reference: snapshot state before the tutorial starts so it can be restored
  exactly afterward, with each chapter its own project loaded with the right shapes already on
  canvas.
- **Too Large**: 3D application work beyond what the 3D editor page has (settable perspective/angle per layer, layer positioning; several scenes per
  project are built) — see `ROADMAP_R3F.md` for the full plan. Framed as a separate application/page (`/3d-editor`), not a feature of this one.
- **Large, mostly built**: Height Map / Distortion Layer system (a new layer type for warping patterns/shapes via stacked procedural height fields) — the
  layers, presets, Height Brush, depth-peel capture, the warp step, perspective and the 3D import are built (see CHANGELOG); what is still open is listed in
  `ROADMAP_HEIGHTMAPS.md`.
- Idea for the 3D tool: color each lattice cell a different shade so they can be matched back
  precisely to their origin.
- Discuss whether there's any chance to make this app a pure web app (deploy it, users pay their
  own usage overage) — would likely need a much more efficient backend regardless, possibly worth
  doing anyway.
- Import options for external SVGs and probably also shapefiles.
- Idea: plotting functionality combined with the custom wiggly functions — maybe export matplotlib
  plots to SVG. Not due before November.
- Merge layers (naming collisions of shapes need to be kept in mind) -- copying a layer already
  exists (`UnifiedLayersPanel.tsx`'s per-layer "Duplicate" button), only merging two existing
  layers together is still open, and needs a UI decision (drag one layer onto another? a
  multi-select + "Merge" action?) before it's buildable.
- PDF export: when text is eventually exported as PDF, put a transparent layer of real selectable/
  highlightable text over the SVG outline shapes, staying connected to the shape (follows if
  moved). Needs a dedicated text-metadata layer design — not scoped yet, no PDF export pipeline
  exists at all today to hang this off of.
- Settings-menu toggle to turn off the glass distortion map entirely (and with it the need for the
  distortion-image machinery) — opacity sliders for frame and panels separately, sliders control
  blur-per-cm-glass (or, if distortion is off, a standard blur-strength multiplier), plus opacity
  sliders to make them non-see-through if desired, and a way to pick [cut off, unclear what else
  was meant here].
- Style the background covered by a shapes layer differently from background not covered by it;
  offer a zoom-independent checkerboard background style option (the classic "this area is empty"
  UI convention).
- Advanced circle rays / circle sectors: a straightforward way to make radial lines curved instead
  of straight, without them intersecting — support one or more curved lines with degrees in
  between interpolated between the curves.
- Toolbar/header/footer should be responsive: space out on very big screens, squeeze/shrink on
  tighter ones, and once buttons no longer fit, move overflow into a sub-section with arrow-left/
  arrow-right (or up/down) cycling. Non-active buttons/elements should get lower priority in what
  gets shrunk/hidden first; the zoom slider should be the first thing to shrink then disappear in
  the footer (since footer buttons duplicate it).
- Clean up `ShapePropsPanel.tsx` into sub-components, tidy the code, add tooltips, and reuse
  components from other places where possible (styles/color/channels sections in particular
  weren't developed with each other in mind and should be revisited together).
- Keybindings: discuss what to integrate from other software's conventions (Photoshop/Figma/2D CAD)
  — mostly want shortcuts only for buttons already visible in the UI, with a few exceptions. Full
  comparison table (Move/Select, Draw Rectangle/Circle/Line, Pen Tool, Text, Pan, Zoom, Measure,
  Group/Ungroup, Duplicate, Scale, Trim, Erase, Undo) kept for reference when this gets picked up.
- we will probably have to revisit our transform projections for the pattern - i think we currently ignore rotation and we assume a constant transformation across the cell (maybe we have to work with a grid within the cell to correctly capture everything here - the density of that grid would be a parameter that can be set by the user from 0 subcell steps to a higher number (we need to probably give a warning at some point that it will be computationally expensive to exceed some complexity) ).