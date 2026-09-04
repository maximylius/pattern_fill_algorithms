# Roadmap. This file should not include the finished items - those should be moved to CHANGELOG.md!

Single list of everything open, consolidated from the former `ROADMAP.md` + `ROADMAP_POSTPONED.md` +
`ROADMAP_SEPTEMBER.md` + `ROADMAP_OCTOBER.md` into one file, grouped thematically, freshly numbered
(old per-file numbers are not preserved — refer to items by their new number below). `ROADMAP_R3F.md`
(the 3D object/scene editor — absorbed the former `ROADMAP_3D.md` heightmap-brush brainstorm) and
`ROADMAP_DATABASE.md` (the persistence/schema deep-dive) stay separate — both are large,
self-contained references, not item lists.

Sections, in the order they're worked:
- **Active / actionable** — small-to-medium, no blockers, worked through directly.
- **Large, but do anyway** — real, unambiguous asks that are just big. Size alone isn't a reason
  to defer these (explicit instruction) — worked through same as Active, just slower and each
  ideally getting its own focused pass with real verification rather than a shallow pass.
- **Too Large** — deferred for now: either a genuinely separate sub-project (the 3D app), a
  fundamental data-model rearchitecture better done as its own dedicated effort, or blocked on
  infrastructure (`ROADMAP_DATABASE.md`) that doesn't exist yet.
- **Open Questions** — needs your input before I act: either marked `❓` inline, or a real
  design/security tradeoff (e.g. executing user-supplied code server-side) I don't think I should
  just decide unilaterally. `❓` marks an open question inline wherever it appears elsewhere too.
- **Answered** — was an open question; resolved (with reasoning), even where the underlying
  work described is still open or was intentionally not done.
- **Postponed / Shelved** — explicitly parked by you rather than actively worked.

Once an item is done, its row is removed here entirely; `CHANGELOG.md` is the single place
finished work is described.

- Join Path tool -- **first draft built, see CHANGELOG** (`useJoinPathTool.ts` + toolbar button).
  Click two open-path endpoints: different shapes bridge the gap between them into one continuous
  line; the same shape's own two ends fall back to the pre-existing "Combine Path" self-closing
  toggle. **Known gap, flagged honestly**: live E2E verification is incomplete -- a probe confirmed
  the core detection/branch-selection logic once, but a fully deterministic automated click-through
  wasn't achieved this pass (test-timing flakiness, not a confirmed app bug) -- worth trying live
  yourself before relying on it heavily, and say the word if it turns out not to work as intended.
- when i zoom in more than 1M+ the shapes i draw start to shake. This is probably where we reach the precision limit of the svg. can we derive that precision limit analyticaly s.t. we re-introduce a max zoom there. it suspect it has to do something with the svg precision units. (not only do the shapes start so shake but their fill polygon does not match their boundary, they are slightly offset and slightly differently shaped). the shake start to become noticable from a zoom of 200k+.
  **Investigated, partial finding, not resolved**: measured a drawn rectangle's `getBoundingClientRect()`
  round-tripped back through `getScreenCTM().inverse()` at zoom = 1k/10k/100k/200k/500k/1M/5M/1e9 --
  the reported user-space bounding box stayed stable to ~6-7 significant digits at EVERY level
  tested, including 1e9 (only the previously-known catastrophic cliff, ~1e10-1e11, is a hard
  browser floor -- see the "Answered" section entry on `ZOOM_MAX`). This rules out the DOM's own
  `getScreenCTM()`/`getBoundingClientRect()` math as the source of visible shake -- those APIs
  report full double-precision values regardless of what happens at the actual paint step.
  **Real, still-unconfirmed hypothesis**: browsers' actual GPU rasterizers (Chrome's Skia, in
  particular) do real painting math in `SkScalar` = 32-bit float internally, not the DOM's
  double-precision coordinates -- a 32-bit float has roughly 7 significant decimal digits, and at
  a zoom this high the transformed device-pixel coordinates for a shape sitting at a normal-
  magnitude world position (hundreds to low-thousands of units) plus a viewBox this small
  (`10000/zoom`, sub-0.01 units at zoom=1M+) could plausibly exhaust that precision during the
  actual GPU paint, which the CTM-math measurement above can't observe since it never touches the
  rasterizer. **The screenshot-drift test this note itself proposed was run this pass -- result is
  genuinely inconclusive, not a clean confirm/deny**: drew a static rectangle, set zoom to 500,000,
  took 4 consecutive screenshots ~150ms apart with nothing else on the page changing, and diffed
  their raw pixel buffers -- byte-identical every time (same at a control zoom of 100). This does
  NOT rule out the SkScalar-precision hypothesis: Playwright's Chromium runs headless, which by
  default disables GPU hardware acceleration and falls back to a SOFTWARE rasterizer (SwiftShader)
  -- a materially different code path than the GPU-accelerated Skia tiling the hypothesis is
  actually about, quite possibly with different (or no) precision limits at this scale. A real
  test needs either a real GPU-accelerated browser session (not this harness) or launching
  Playwright with `--use-gl=desktop`/hardware acceleration explicitly enabled, neither attempted
  yet. Given the result here is inconclusive rather than a real negative, still no new `ZOOM_MAX`
  cap was added -- capping based on an unconfirmed mechanism risks clamping well below where the
  real problem starts, or not at all.
- Snap to grid: the north-west offset bug, the missing edge grid-lines, the nudge-button stepping,
  and the anchor/origin picker are all done, see CHANGELOG. ❓ Still open: should the decorative
  zoom grid automatically match the snap-grid's own origin once one is set (a real, undecided
  design question from the original ask, not a bug)? Yes. Unless you advise otherwise. but once its gone we should revert back to the original no?
- Outline/Vector Path inherit applicable Brush config -- **done, see CHANGELOG**, scoped per direct
  follow-up to exactly: Jitter Filter (both tools, drag sub-modes only) + Simplify (both, via two
  different mechanisms depending on whether the path is open) + Morph Filter (Outline's freehand
  mode only). Tip-shape/width/taper/pressure/line-style still don't apply -- those need the much
  larger "render as a filled pen stroke" rework this item's earlier investigation flagged, not
  attempted. Split Path/hole-subtraction are untouched -- they still operate on the raw
  pre-smoothing `points` array, exactly as before.
- font layer: the italic version is implemented good. but the bold version somehow does not seem to use the native font version.
  **Investigated, root cause confirmed, real feature gap not a quick bug**: the plain browser-font
  Text tool (`TextToolPanel.tsx`'s `textToPathD`) only ever loads ONE font file per text shape
  (`loadBaseFont.ts` has no multi-weight concept at all -- confirmed by reading it, a single
  `opentype.js` `Font` object, nothing else). Italic looks "implemented good" because oblique-style
  italic genuinely IS just a geometric shear applied to the regular glyph outlines
  (`shearPathCommands`, `ITALIC_SHEAR`) -- correct, standard practice even for a real font family
  with no dedicated italic master. Bold has no equivalent honest trick: today's "bold" is
  `BOLD_STAMP_OFFSETS`, a faux-bold hack that stamps the SAME regular glyph outline multiple times
  at tiny pixel offsets to fake a thicker stroke -- structurally different from a real bold font's
  own differently-drawn letterforms, which is exactly why it doesn't read as "the native font
  version." A real fix needs a genuinely new feature: a second, dedicated Bold font-file upload
  slot (mirroring how a real font family bundles separate Regular/Bold/Italic/BoldItalic files),
  UI to upload/select it, and resolution logic in `textToPathD` to pick the bold file's own `Font`
  object instead of stamping when one's been provided -- falling back to the current stamp hack
  only when no dedicated bold file exists. Not attempted this pass since it's a real data-model +
  UI feature, not a one-line fix -- flagging the confirmed root cause rather than guessing at a
  smaller patch that wouldn't actually deliver "native" bold.
- lets remove the color logic for different shape types. instead: when one or multiple shapes are selected the bbox shall show on the lower side centered between middle and right and at the height of the skew handles: it shall have an icon for each shape type (reuse those toolbar icons if applicable) and then a small number on the top right of that icon to show how many of those type are in the selection (of course it shall only list the types that exist here). if there is to little space in the bbox because it too small then it shall either show the most common and then "..."^5 or so. or just "..."^8.
  **Investigated, scoped, not attempted this pass -- a real architecture change, not an additive
  UI tweak.** The "color logic for different shape types" being asked to remove is
  `index.css`'s `.dumb-shape`/`.smart-shape`/`.module-shape` rules (`fill: rgb(var(--layer-color-dumb,
  var(--default-dumb-color)))` etc.) -- these aren't a standalone decoration, they're one rung of
  the deliberate `colorPriority` resolution chain documented in `src/CLAUDE.md`'s LayerList section
  (`ColorSource[]`: `'groupRule' | 'individual' | 'layer' | 'type'`, first-with-a-value wins,
  resolved in TWO places that must stay in sync -- `P_Shapes.tsx`'s per-shape style-override effect
  and `useShapesLayerGroups.ts`'s CSS-var sync). Removing "type" as a color source is a real,
  deliberate change to that existing system (what does a freshly-drawn shape with no individual/
  layer color look like now -- a single flat default for everything?), not a quick CSS deletion,
  and needs to stay consistent across both resolution sites. **Badge-cluster half: first draft
  built, see CHANGELOG** (`Transform/SelectionTypeBadges.tsx`) -- groups by `shapeClass` +
  `origin.shapeName` where available, generic "Shape" bucket/icon for every dumb shape (its
  specific drawn kind isn't tracked after creation, a known gap). The color-removal half (deciding
  the fallback default once "type" stops being a color source) is still untouched, needs the
  explicit decision noted above before it's safe to build.

- Continue refactoring `P_Shapes.tsx` into smaller components -- ongoing opportunistic pass per
  the existing convention (`src/CLAUDE.md`'s restructure section). **Guidance for picking the next
  slice**: which parts actually cause the component to re-render -- a piece holding its own
  `useState` that's read by 2+ sibling components (not a parent-child pair) belongs in
  `editorStore.ts` per `src/CLAUDE.md`'s own "Best practice standards"; a piece that's genuinely
  private to ONE child (only ever threaded through P_Shapes as a pass-through) belongs local to
  that child instead. File now 2,271 lines (was ~7,000 at the old pre-restructure peak) -- see
  CHANGELOG for the full extraction history, most recently `SidePanel/useSidePanelTabEffects.ts`,
  `LatticePattern/useLatticePanelEffects.ts`, `hooks/useShapeBackendSync.ts`,
  `VectorShape/useShapeHoverFadeGuards.ts`, and `Selection/useSelectionDependentResets.ts` -- the
  full candidate list from the last fresh research pass is now closed out. **Still open**: 2 more
  small one-off single-purpose effects (isImageMode-forces-pan, leaving vector-path resets
  splitPathMode) left in place since they're genuinely single-purpose and already well-commented
  at their current position -- low value to relocate. Next time this item is picked up, start with
  a fresh read/grep rather than assuming this pass was exhaustive.
- Ngon cut-line UI mismatch -- **first draft built, see CHANGELOG.** Path (a) from this item's own
  earlier writeup: the backend now returns the pre-cut ring-only polygon's real (possibly
  asymmetric) bbox + cut pivot alongside the existing preview response
  (`ngon.py`/`smart_shape.py`/`api.py`), and `SmartShapeForm.tsx`'s `cutMarkers` replicates
  `ngon.py`'s exact `h = miny + v * (maxy - miny)` formula instead of assuming a symmetric circle.
  Verified via a direct Python build (confirmed asymmetric bbox), a live HTTP round-trip against a
  restarted Flask backend, `tsc --noEmit`, the full backend pytest suite, and the committed +
  a throwaway Playwright probe. **Known gap**: not interactively drag-tested against a real
  irregular ngon in a live browser session yet -- say the word if the handle positions still look
  off once tried live. **Also not addressed**: the earlier note about per-cut bbox needing its own
  rotated frame turned out to be moot -- re-reading `ngon.py` showed the bbox is taken ONCE (before
  any cut's rotation) and only the cut half-planes get rotated afterward, so one shared bbox is
  correct for every cut regardless of each cut's own `cut_angles` entry.
- Font Creator, pair-rule (bilateral spacing) editor -- several pieces fixed, see CHANGELOG
  (picker-grid scroll removed, a real click-misattribution bug root-caused and fixed, the dx/dy
  range circles and left-side action buttons given real affordances/captions, the Style-tag
  dropdown replaced with buttons). **Not done, real remaining scope**: min/max spacing RANGE
  display (still no on-screen bounds label for the dx/dy sliders' -500..500 span), a canvas
  line visualizing the actual current spacing value (distinct from the existing dashed
  advance-width guides), "positioned to perfectly align with the spacing lines" (unclear which
  lines without a live screenshot to compare against), and undo/redo tracking for font-layer edits
  (a real architectural gap -- font-layer changes bypass the undo/redo stack entirely today; what
  counts as one undoable action for a font layer needs a real design decision first).
- Browse option in simple shapes -- **first draft built, see CHANGELOG** (`BrowseSimpleShapesModal.tsx`,
  search by name/tag, star favorites determining the quick-access dropdown, localStorage-persisted).
  Rotation/n Segments input-field piece also done, see CHANGELOG. **Still open**: the tag taxonomy
  used (circular/quadrilateral/triangle) is a guess, not the original "described in more detail
  elsewhere" spec (never recovered) -- say the word if you want it reworked once you've seen the
  first draft. No "add a new simple shape kind" flow exists either -- browsing/tagging/favoriting
  only covers the 7 shapes that already exist.
- **Checked, gap confirmed real, not fixed this pass**: `SmartShapeForm.tsx`'s own `cutMarkers`/
  `ringMarkers` (feeding `CutOverlay.tsx`/`RingHandleOverlay.tsx`, the DRAGGABLE handles used while
  actively editing a shape) place every handle at `anchor + distance-along-a-pure-angle`, where
  `distance` is `rTrue` (or a fraction of it) -- `rTrue` itself is the TRUE measured max
  distance-from-anchor across the shape's own real rendered vertices (`currentPolygons`), which is
  more robust than `RingOverlay.tsx`'s old bbox-half-diagonal approximation (it was fixed for
  exactly that weakness, see CHANGELOG), but doesn't fully close this gap: `rTrue` is still ONE
  scalar number, and for a shape distorted into an ellipse by `scale_x != scale_y`, the true max
  distance from center equals the semi-MAJOR axis -- placing a handle at `fraction * rTrue` along
  an arbitrary angle still doesn't land it exactly on the real (elliptical) boundary at every
  angle, the same fundamental "one radius can't represent a non-circular boundary" issue
  `RingOverlay.tsx` was fixed for, just one level less wrong (right at the endpoints along the
  major axis, off everywhere else). **Why not fixed this pass**: `RingOverlay.tsx`'s actual fix
  (an SVG `transform` string built from `args.rotation`/`scale_x`/`scale_y`/`skew_x`/`skew_y`,
  drawing in the shape's own local/undistorted space and letting the transform map it to world
  space) is straightforward for a READ-ONLY reference circle, but `cutMarkers`/`ringMarkers` are
  live DRAG handles whose `onDrag*` callbacks compute new param values directly from the dragged
  WORLD-space cursor position -- reusing the same transform approach means every drag handler also
  needs to map the cursor back through the transform's INVERSE before doing its distance/angle
  math, a real, correctness-sensitive change to committed-value math, not just a rendering tweak.
  Flagging the confirmed root cause and the shape of the real fix rather than rushing a change to
  live drag-commit logic without room to verify it carefully.
- **Optimizing channel's reference-shape comparison is fully stubbed, not just missing UI** -- found
  while adding a tooltip to the Objective-expression field (see CHANGELOG): `referenceShapeIds`
  has no picker UI AND no backend caller of `resolve_optimizing_channel` ever passes
  `reference_geoms` either, so `_measure_quantities`'s whole `{label}_centroid_dist`/
  `{label}_intersection_area`/etc. branch is unreachable dead code today. Real fix needs a
  reference-shape picker UI plus threading actual resolved geometries through the optimizer's
  build-candidate call chain -- a separate, larger piece than the tooltip that was added.
- Shape Module / smart-shape color+selection redesign, in progress -- see CHANGELOG for what's
  landed. Full nested group-of-groups model still an open design question, deliberately deferred
  (flat compound-key grouping is what exists today; whether it needs a recursive tree is a real,
  separate question from the two pieces below, not blocking them).
  - **Chain-module Select op: semantic (ring/cut/element) selection**, not just flat positions --
    the backend already has `resolve_group_selection` for this (used by Explode); the "Select
    Polygon(s)" op's `indices` field now has a tooltip explaining its mini-syntax (see CHANGELOG),
    but the op still only accepts flat positions in the UI -- a "Select by: Position / Group" mode
    toggle (Group mode = axis picker + the same mini-syntax, now matched against semantic values
    instead of flat position) is designed (see the long design discussion, not yet distilled to a
    doc) but not built.
  - Still open: "every nth/mth" turned out to ALREADY work (both backend `ext_select_group` and
    the chain-module mini-syntax already support multiple stride-range specs) -- confirmed, not a
    gap. "Other fancy selection functions" -- waiting on you to recall which ones you meant.
  - **Hierarchical (cascading) color rule** -- a large follow-on design, agreed but only the
    foundation is built. Replaces "pick one axis level for the whole rule" with several
    independently-sparse levels (Whole shape / Ring / Element / Polygon, ordered by axis-subset
    inclusion) where a polygon's color is whichever level's entry is the MOST SPECIFIC non-empty
    one for it -- CSS-cascade style. `Ring` and `Element` are siblings (neither's a subset of the
    other); when both have an entry for the same polygon, `group_by`'s own axis order is the
    tiebreak (first axis wins). **Done**: `channels.py::resolve_hierarchical_color_rule` +
    `_axis_subsets_by_specificity` (pure, unit-tested --
    `tests/test_group_color_rule.py::TestHierarchicalColorRule`, 7 cases). **Not done, real
    remaining scope**:
    - **Frontend editor built and live-verified** -- see CHANGELOG. `GroupColorRuleSection.tsx`
      now has "Level:" tabs (Whole shape/Ring/Element/Polygon) with checkbox-gated sparse
      default/per-key rows at each level ("empty by default, only filled entries override the
      parent"). No backend route sends/consumes a `rule_levels` wire dict at all -- the cascade is
      computed ENTIRELY client-side (`flattenHierarchicalRule`, mirrors
      `resolve_hierarchical_color_rule`'s own lookup) and collapsed to the existing flat
      `GroupColorRule` before it ever reaches the server, so today's plain Static/gradient-channel
      bindings already work end-to-end through this UI with zero backend changes.
    - Per-slot binding KIND needs to grow a third option: today's Static/Channel(gradient) toggle
      needs an added **Index channel** kind (an ordinary Manual/Random/Reactive/Calc value, taken
      mod palette length to pick a DISCRETE palette color -- different from the existing gradient
      mapping) and an **Optimize** kind (joins a shared assignment solve, replacing today's
      separate `exact_assignment` rule-mode with a per-entry flag instead of a whole-rule mode).
    - Optimize's cost function should generalize from the current hardcoded/placeholder image
      distance (`_exact_assignment_cost`) to the existing `PenaltyFun`/Calc mechanism
      (`api/CLAUDE.md`'s optimizer-engine section) -- "distance to a reference image" becomes one
      predefined expression choice, not a separate code path. Flagged limitation, not yet decided:
      an independent-per-slot penalty stays solvable via the existing Hungarian assignment
      instantly; a penalty that references OTHER slots (e.g. "don't repeat a neighbor's color")
      breaks that clean structure and needs the heavier DE/ICM-style solver already deferred to
      its own later phase in `dazzling-snacking-seahorse.md`'s plan (Phase 8) -- worth an explicit
      decision on whether coupled penalties are in scope now or still deferred.
    - Geo-ref (which level a rule entry OR its Optimize penalty measures against) is designed to
      extend the SAME axis-subset lattice upward past the shape itself: `Shape → Module → Cell →
      Pattern`, a plain chain, glued to the within-shape lattice at `Shape = Whole shape (∅)`. A
      rule entry's valid geo-refs are itself plus everything "upstream" (coarser-or-equal
      subsets within the shape, then the whole chain above it) -- computable mechanically from
      `group_by` + the fixed chain, no per-shape special-casing. Not started -- needs `Module`/
      `Cell`/`Pattern` as real addressable levels somewhere in the data model, which don't exist
      as such today.
    - Bulk linking ("link every Nth slot," not just click-each-slot) -- reuse the exact
      `select_group`/`indices` mini-syntax scoped to the current axis's slot list. Not started.
      Cross-shape linking ("link element 2 across every shape in this group") is the same
      heterogeneous-group/shape-provenance-tagging gap noted in the group-of-groups paragraph
      above -- stays blocked on that, not a separate gap.
    - A clickable, non-wired UI mockup of the pre-hierarchy version of this (axis picker + manual
      slot-linking + Manual/Match-image mode) exists as a throwaway design artifact from this
      discussion -- superseded by the hierarchical model above, not meant to be built as designed.
- history/undo-stack memory consolidation for long sessions (repeated actions folded into fewer
  combined entries) -- "just an idea," not scoped, no urgency signaled.
- right-click Copy/Cut/Paste/Fullscreen menu: **shape selection built**, see CHANGELOG. **Not
  done**: an image-layer clipboard concept doesn't exist anywhere in the app yet (only shapes have
  one) -- extending copy/cut/paste to images is a separate, real feature, not just wiring the same
  menu items to something that already exists.
- Text panel layout/joystick sliders and the dedicated editable-after-insert text shape class are
  both done, see CHANGELOG. **Still open**: allowing Random/Reactive/Manual channel-bound values
  for the text params themselves (Size/Letter-spacing/Row-spacing/etc. are plain numbers only
  today, no dynamic-value picker like `SmartShapeForm`'s params have).
- Brush smooth buffer per-line-segment fix: done, see CHANGELOG. **Known remaining limit, not
  fixable by segmentation or filter choice**: two DIFFERENT parts of a stroke that are close
  together in SPACE but far apart in PATH ORDER (a spiral's adjacent loops, or a stroke wider than
  a gap it's drawn across) still merge if already touching in the raw, pre-filter geometry --
  inherent to representing a stroke as one filled polygon; would need a structurally different
  "keep overlapping strokes visually distinct" feature, not scoped.
- the Optimizing channel editor's fields are now labeled (see CHANGELOG), but it still only exposes
  the old flat `bounds`/`max_iter`/`mode`/`objectiveExpr` shape -- the backend's newer
  `OptimizerRange` + shareable, named `PenaltyFun` composition (built in the optimizer-engine-
  upgrade phase, `channels.py`) has NO frontend UI at all yet: no way to pick/reference an existing
  named `PenaltyFun` by id, no way to combine several via Calc, no wall-clock budget field, no
  vector-of-bounds for joint multi-parameter search. This is a real, separate UI-design task (how
  does a user create/name/reuse a `PenaltyFun`, where does that list live) not a quick follow-up.
- lets discuss on how to best integrate the skeleton functionality: which basically connects a shape with progress value of 100% to its skeleton with 0% and allows the interpolation between all intermediate progress values. Progress could then be controlled via a channel.
- maybe we also want to apply closing or openening on a shape (pos buffer then neg buffer or vice versa). this could have its own handle on the bbox (left, halway between center and top). Maybe we also want to add this operation to our standard transform operation (as a single operation, positive value apply closing, negative values apply opening). maybe we then also want the option of a morphological filter?. 
- Font Creator: the LIVE component-reference model for composite glyphs (editing a shared
  base letter or accent mark propagating automatically to every composite glyph still
  referencing it, plus a per-component "disconnect" toggle) is still not built -- today's
  "compose" button bakes a one-time, independent copy instead. Needs a font-layer-aware
  chain-node leaf type plus backend recompute support that doesn't exist yet.
- Font Creator: per-run bold/italic/underline/strikethrough for text laid out THROUGH a Font
  Creator layer -- **bold/italic/underline/strikethrough done** (see CHANGELOG), same
  `charStyles` per-character model as the browser-font text path. **Still not built**:
  superscript/subscript/forced-variant/re-roll (a real per-run rich-text model beyond simple
  style flags, a separate larger piece), and per-glyph rotation/metric-stretch/stroke composition
  (font-layer text still uses each glyph's raw drawn geometry, not its live style transforms).
- Warning widgets: the delete-time "will corrupt N dependent shapes" warning is built, and now the
  "modify" half too -- **first draft built, see CHANGELOG** (`updateShapes` warns on any
  geometry-changing commit to a shape a module/chain shape depends on). **Known gap**: not yet
  live-verified end to end with a real chain module built through the UI (the underlying
  dependency check is shared with the already-proven delete-path warning, but the modify call site
  itself wasn't exercised live) -- worth a follow-up check. **Also flagged**: may prove too naggy
  in practice since it can fire on every drag-commit of a heavily-referenced shape, unlike delete's
  one-shot nature -- say the word if you want it throttled or turned into a toast instead of a
  blocking `window.confirm`. The general settings menu to disable specific warning groups still
  isn't built -- only makes sense once there's a third warning type to actually group.

## Large, but do anyway

### Lattice & pattern
- the shading is really weird. I would expect the min max shading to be relative width shading width (relative to the full width of the cell) - but something weird is happening and i cant tell what exactly. 
- Lattice bbox handles (rotate/rescale/skew/anchor, same as smart shapes) + a curvature drag-handle. **Investigated, more already exists than the ask assumed, but real gap remains**: a curvature handle already exists (`CurvatureHandleOverlay.tsx`, wired up in `P_Shapes.tsx` -- a draggable circle at the lattice bbox's right-center edge, horizontal drag maps to curvature delta) -- simpler than the described dotted-straight/curved-solid dual-line visualization, but functionally the same interaction (grab and bend). Anchor is also already click-to-set on canvas (`onStartAnchorPick`, same mechanism smart shapes' offset triples use). **What's still actually missing**: real drag-based rotate/rescale/skew handles for the lattice, matching `BoundingBoxOverlay.tsx`'s UX -- today rotation/scale are only editable via the param panel's numeric sliders, not by dragging on canvas. Two sub-cases: (a) *after insert*, if a lattice is inserted "locked" (as one combined multi-part shape, via the existing lock/unlock toggle), it's a normal shape and already gets the full `BoundingBoxOverlay` (rotate/rescale/skew/anchor) for free -- confirmed, no work needed there; (b) *during preview* (before insert), there's no bbox overlay at all yet, only param sliders -- this is the real remaining gap, and it's more than a small tweak (needs the preview's live bounds computed from `polygons`, then drag deltas translated back into the generator's own rotation/scale/anchor args, mirroring what `BoundingBoxOverlay` does for real shapes but against a different data path). On curvature vs. vanishing point: current implementation treats it as a plain scalar curvature param (see `auto_curvature`/lattice generator math), not a vanishing point -- if you want the vanishing-point geometric interpretation instead, that's a different, not-yet-scoped math design, not just a UI change. Filed here rather than Active since the remaining preview-bbox-handle piece is a real, multi-file feature, not bounded — let me know if you want that scoped further or if the curvature-as-scalar approach is fine as is.

- 31. A canvas-interaction mode where everything drawn reappears according to the pattern in every
  other lattice element, wrapping back in from the opposite side when a stroke extends outward
  past the center cell (e.g. leaving to the left in a quad lattice reappears on the right).
  Related: deform the lattice cell so removing material from the bottom adds it to the top.
  **Why here, not Active**: a new drawing-tool mode (cursor teleport-on-exit, live per-lattice-type
  wraparound geometry, propagating the stroke to every other cell) spanning all 5 lattice types. its a question on where in the UI you would activate and deactivate it and where to choose the cell you want to draw in.

### Drawing tools & canvas interaction
19. Brush tool needs real improvement: settings UI is still ugly, and it isn't very stable / doesn't handle complex tip shapes well. Worth researching best practices (Bezier/Chaikin smoothing, "lazy mouse" stabilization, pressure-based tapering + velocity-based stroke-end caps, RDP path simplification on mouseup — accounting for tracked pen speed so same-speed points on the same line get merged, not others — parallel multi-stroke "ribbon"/sketchy-pencil effects). See CHANGELOG for what's already implemented (tip shapes, pressure sensitivity, dashed/dotted styles, brush tip preview).
- Right-click ambiguous-click disambiguation menu -- **first draft built, see CHANGELOG**
  (`Selection/useAmbiguousRightClick.ts` + `AmbiguousClickMenu.tsx`), scoped to overlapping SHAPES
  only (uses `document.elementsFromPoint`, not manual SVG-space polygon-distance hit-testing).
  **Known gap, not covered by this draft**: vertex/anchor points, bbox transform handles, and
  offset-triple pick-points -- these only exist while something is already selected/being edited,
  a smaller, differently-shaped problem than "which overlapping shape did you mean," and weren't
  attempted. Say the word if you want that extended to cover those too.

### Smart shapes
35. Lozenge added, see CHANGELOG. **Favorites built this pass, see CHANGELOG** (a star toggle per
    shape row, pinned "Favorites" section, localStorage-persisted). **Still not done**: the
    broader "#name-tag categories" discovery taxonomy (no spec ever recovered for what
    tags/categories to use -- guessing risks building the wrong one) and promoting star-like
    shapes needing an inner/outer ratio to real smart shapes -- both separate, larger asks from
    just adding Lozenge or the favorites list.

### Style & visuals
45. "Apply to future dumb/smart/module shapes" re-tested, bug could not be reproduced -- see
    CHANGELOG. **Persisting the future-default across app restarts: done, see CHANGELOG**
    (localStorage-backed now). Still open/not attempted: the lattice-element-config "Style"
    section (separate ask, still untouched).

### Image / Detect Pattern / Extract Stencil Layers
50. "Pixel Extension / Edge Padding" done, see CHANGELOG. **Not done**: a separate manual crop
    option and "pushed to the back of the canvas" z-order placement -- distinct asks from edge
    padding, not attempted.
- **Detail Map** (renamed from "detail/smoothness map" -- smooth is the low end of detail, not a
  separate axis) -- built and painted directly on the main canvas over the real image, see
  CHANGELOG for what shipped. **Known limitation**: the paint coordinate mapping accounts for
  position/scale/rotation but not skew -- painting on a skewed image is slightly offset near the
  edges (a real fix needs inverting the combined skewX+skewY matrix, not just rotation). Still
  deferred: persistence to a named `{project}{imagelayer}_ds_map.jpg` file (no per-project
  file-storage convention exists yet). Full original spec kept below for reference on what's still
  open beyond the working version:
  - **Backend semantics for painted intensity** (`api/py_patterns/infer_stencil_layers_new.py`): "more detail" = **(a) done** locally less pre-blur + **(b) done** locally smaller min-area threshold + (c) not done, locally tighter boundary adherence. "more smooth" = **(a) done** locally more pre-blur + (b) not done, a post-hoc corner-rounding pass + (c) not done, locally looser boundary adherence.
    - **The "how tightly does the boundary follow the pixel signal" knob (c) doesn't fully exist yet as a real, working control** -- `PipelineConfig.boundary_error_fraction` is the field that WAS originally meant to be this (a max-geometric-deviation tolerance for the since-removed global Douglas-Peucker simplification stage), but `adaptive_simplify_contour()` now unconditionally returns the raw contour and ignores it entirely (see CHANGELOG for why global/uniform simplification was removed -- it structurally can't be size-fair). Reactivating this as a real, per-region-controllable knob (not a single global value, and NOT a repeat of the old global-cap mistake) is the missing piece before "detail"/"smooth" can also modulate boundary adherence, on top of the blur/min-area modulation that's already working: likely a spatially-varying simplification that only runs Douglas-Peucker on the sub-runs of a contour whose points fall in a "smoother" painted zone (with epsilon proportional to local paint intensity), leaving points in neutral/"detail" zones fully raw -- must not become a repeat of the per-polygon vertex-count-cap mistake.
    - The corner-rounding pass for "smooth" regions (b) also not attempted -- currently smoothing only happens via the pre-segmentation blur blend, not a post-hoc boundary treatment.
  - Spatial sampling: mean value under each region's own pixel mask (a simpler choice than "nearest-pixel lookup vs. area-averaged before the min-area/blur decisions" originally raised, works fine for the MVP, not compared against alternatives). UI home: `DetailMapPanel.tsx`, its own section within the Image tab of the Image Layer panel (not a separate tab, not folded into Filters).
  - **Same brush component, reused for layer-assignment nudging** (your own follow-up): a second use of this same brush infrastructure, painting which color/layer a region should be nudged toward instead of detail/smoothness -- N-way (one color per layer) instead of the detail map's 2-way (detail/smooth) direction. Challenge you flagged: this can't be pixel-perfect additive painting (that would fight against segmentation instead of describing intent) -- it has to work at the REGION level, i.e. once a coherent region is determined by segmentation, the pixels the brush touched within it nudge that whole region's classification toward the painted color, not per-pixel. You also noted the detail map itself needs a neutral/"white" brush value to flatten a region back toward center/default easily (the working version's "Reset" button does this globally, not per-stroke). Not yet designed how "coherent region" is determined relative to brush strokes (before or after segmentation runs?). Not started.


### Process / testing / infra
- **SVG rendering performance -- "combine same-colored shapes on non-active layers into one
  `<path>`" investigated, confirmed as a real gap, not yet built.** Read `svg_shape.ts`: every
  shape (`createSvgShape`, or `createSvgShapeGroup` for a multi-part one) gets its own dedicated
  DOM element(s) today -- nothing merges separate shapes sharing a color into one path, on any
  layer, active or not. **Fill-rule risk confirmed real, not just a technicality**: combining two
  same-colored shapes into one `<path fill-rule="evenodd">` is safe when they DON'T overlap (each
  becomes an independent subpath), but if they DO overlap, the overlap region's parity flips under
  evenodd -- two overlapping filled shapes would render with a transparent hole where they overlap,
  a real visual regression. Merging overlapping same-color shapes correctly needs a real geometric
  union (Shapely) before combining into one path, not just DOM/path-data concatenation. Real scope
  for building this: (1) detect a shapes layer going inactive (not currently being edited) and
  merge its same-color shape groups into fewer `<path>`s (non-overlapping: plain concatenation;
  overlapping: backend union first), (2) re-split back into individually-addressable shapes the
  moment the layer becomes active again for editing/selection, (3) decide how per-shape click-to-
  select/hover keeps working against a merged path (today's `elementToShapeIdRef`-based hit
  resolution assumes one shape per interactive element). A genuinely bigger feature than "just
  concatenate path data," not attempted this pass. "What other SVG performance speedups" was
  asked as an open brainstorm alongside this -- no other concrete candidate identified yet.
- DOM classname/id convention -- naming scheme decided and documented (`src/CLAUDE.md`), applied to
  `Toolbar/ToolBtn.tsx` + `ShapeToolbar.tsx`'s plain buttons, and now **`ParameterRenderer.tsx`'s
  main per-param dispatch too, see CHANGELOG** (`param-<name>`/`param-<name>-mode`, known
  cross-instance-collision limitation flagged there). **Still open**: `SimpleInput` (the separate
  randomizer-sub-form renderer in the same file), `ChainModulesPanel.tsx`'s own op-param forms,
  `LatticeElementForm.tsx`, `ChannelsPanel.tsx`, every modal, ... -- real, ongoing, opportunistic
  work (apply whenever already touching a given panel) rather than a single big-bang pass across
  dozens of files with no per-area verification.

### 3D / GIFs / low-priority creative
71. Think about how to create animations (GIFs) by animating shapes, e.g. spinning them around.
72. Add different lighting presets (red light, green light, etc.) to preview how a stencil/motif looks under different shading — a few switchable presets for quick comparison.
74. Stencil layers spaced depth-wise, each with its own depth.

- 41. Rework reactiveInputs/randomizer inputs by introducing a new mediator type called
  **channels**. **Re-audited against the actual code rather than trusting this entry's own stale
  "still open" list -- almost everything on it turns out already built**: Manual-channel sliders
  (`ChannelsPanel.tsx`, live), channel rename/delete-with-dependent-warning ("channel-CRUD UI",
  same file), a stable `ch_${Date.now()}_${random}` id scheme (functionally resolves the
  "uniqueness scheme" question -- collision-proof, just not literally a counter/slug), and the
  OptimizingChannel reference-shape-picker question is already answered in the code's own comment
  ("shipping without that picker is a real, usable slice, not a broken stub" -- the objective
  expression already covers area/perimeter/bbox_w/bbox_h with no reference shape needed). The
  per-shape **"channels used by this shape" section was genuinely missing** -- built this pass:
  `channelDependents.ts` gained `channelIdsUsedByShape` (the reverse of the existing
  `channelDependentShapeIds`), rendered as a new collapsed section in `ShapePropsPanel.tsx`
  (`ChannelsUsedSection`) for the selected shape's smart-shape origin, reusing the exact same
  `hoveredChannelId` highlight mechanism `ChannelsPanel`'s own rows already drive on hover.
  Verified live via Playwright: bound a param to a Manual channel, inserted the shape, selected it,
  confirmed the new section lists it. `tsc --noEmit` unchanged at the 4 pre-existing baseline
  errors, committed suite (3/3) unaffected. **Genuinely still open** (moved here from "Too Large"
  since the remaining piece, while real work, doesn't need the whole rest of this entry blocking
  it): the distribution-visualization histogram (enumerate real per-iteration values for
  lattice/chain-repeat cases, synthetic sampling only as a single-draw fallback -- see the full
  design further down, unchanged) and the `ShapeModule.cell` vs `context.current_cell_index`
  follow-up noted in that same design text (not re-traced this pass). Design state as of the
  original design checkpoint, kept for reference on the histogram specifically:

  **Why channels, precedent**: same shape as CSS custom properties / design tokens, node-graph "shared input" nodes (Unreal/Houdini/Blender), and spreadsheet named ranges — one named source, many consumers, each consumer free to apply its own local transform on top. Precedent across all three also teaches: keep a frictionless default path for the common one-off case (creating a Randomizer stays exactly as easy as today — same modal, same one click — it's just implicitly creating a private single-use channel under the hood unless the user explicitly promotes it to a named, reusable one).

  **Schema**:
  ```typescript
  type ChannelKind = 'random' | 'reactive' | 'optimizing' | 'manual';
  interface ChannelBase { id: string; name: string; kind: ChannelKind; }
  interface RandomChannel extends ChannelBase { kind: 'random'; distribution: RandomizerValue; }
  interface ReactiveChannel extends ChannelBase { kind: 'reactive'; source: { rel; subtype; geo_ref; layer_id; color; progress; geo_mod; anchor; kwargs; }; }
  interface OptimizingChannel extends ChannelBase { kind: 'optimizing'; bounds: [number, number]; max_iter: number; mode: 'minimize'|'maximize'|'min_abs_diff'; target?: number; objective: CalcExpression; }
  interface ManualChannel extends ChannelBase { kind: 'manual'; value: number; min: number; max: number; }

  // project-level registry, shared across shapes (channels ARE shareable across shapes)
  project.channels: Record<string, RandomChannel | ReactiveChannel | OptimizingChannel | ManualChannel>;
  shape.channel_ids: string[];   // channels this shape created/"owns", shown first in its picker;
                                 // any shape's params can still bind to any project channel.

  // what a param actually stores -- reference + its own per-consumption transform
  interface ChannelBinding {
    channelId: string;
    start_val: number; factor: number;
    easing_fun: string;              // includes 'none' -- skips remap/bounds, NOT start_val/factor:
                                      // 'none' means output = start_val + factor*raw, still a real
                                      // affine transform, just no lowerbound/upperbound remapping.
    easing_kwargs: { lowerbound: number; upperbound: number };
    default?: number;                // Reactive-only (Random never "misses" a lookup, Optimizing/
                                      // Manual don't either)
    res_order: number;                // Random, Reactive, AND Optimizing (kept in per your call --
                                      // "maybe we want to apply something random after some reactive
                                      // values have resolved")
  }
  ```

  **No permanent cross-project provenance field**: considered a `sourceProjectId` field on `Channel` for resolving name/id collisions when importing a shape (with its channel refs) from another project's save file, decided against it for now -- an unused provenance field tends to rot into misleading metadata (nobody enforces what it should mean on duplicate/diverge until there's a real sync feature built), whereas skipping it costs nothing recoverable later (pure additive migration: backfill `sourceProjectId: currentProjectId` whenever a real use case shows up). Import-time collisions are instead just a one-time remap (rename/re-id the incoming channel on collision, like a file manager's `file.txt` → `file (1).txt`), not a stored field.

  **Default-prefill so "randomize this param" stays exactly as easy as today**: creating a Random channel still pops the same modal, same one click. The prefill makes the default binding reproduce the raw draw exactly: `start_val=0`, `factor=1`, `easing_fun='linear'`, `easing_kwargs.lowerbound/upperbound` = the channel's own natural `[low, high]` (Uniform/Randint/IntStep have one natively; Bool encodes to `[0,1]`; Choice encodes to `[0, n_choices-1]`; Normal has no natural bound, so it defaults to `easing_fun='none'` instead, i.e. plain passthrough with no remap). This reuses the *existing* Reactive machinery (`normalize_progress` + `easing_kwargs` bounds + `ReactiveInput.realize()`'s `start_val + factor*easing_fun(...)` formula, `inputs.py:117-120`) rather than inventing a new formula -- Random values just start going through the same pipeline Reactive values always have.

  **Bool/Choice as numeric participants**: encode Bool as `{0,1}` and Choice as an index `∈[0,n_choices-1]`, run through the same numeric pipeline as any other channel, then **clamp to the valid encoded range first** (`[0,1]` or `[0,n-1]`), THEN round, THEN decode (cast bool / index into the choice list). Clamp-before-round matters specifically here (unlike a plain int param, where any integer is valid) because an aggressive `factor` could otherwise produce an out-of-range index -- decided no UI warning for this footgun, consistent with how every other numeric field in the app (skew sensitivity, buffer distance, ...) already lets you dial in a setting that wastes the visual effect with no guardrail.

  **Int-rounding fix (done, see CHANGELOG)**: `apply_param_type` (`func_interface.py`) was doing a bare `int(value)` (truncates toward zero) instead of `int(round(value))` -- fixed, verified `2.9→3`/`2.4→2`/`-2.6→-3`. This was already a live bug for every existing Reactive-driven int param, not just new channel work; fixing it here also gates every Bool/Choice decode's final int-index cast.

  **Distribution visualization (histogram, not just min/max text)** -- core principle: **wherever real, bounded iterations exist (lattice cells, chain-module repeats), enumerate them and histogram the REAL per-iteration values by running the actual production code path per iteration; synthetic sampling is only the fallback for a genuinely single, non-repeated draw.**
  - Random channels: if `size` is set (an existing `Randomizer` field, e.g. `RandomizerUniform(low, high, seed, size)`), that IS the real deterministic output under a fixed seed -- histogram that real array directly, don't synthesize a separate large-N sample on top of it. Only a scalar single draw (`size=None`) has no real population to enumerate, so THAT specific case synthesizes a large reference sample (~500) purely as a design-time aid for judging `start_val`/`factor` sanity, not as a stand-in for real usage.
  - Reactive `row_index`/`col_index`/`cell_index`: exact histogram (not an estimate) -- enumerate every real lattice cell.
  - Reactive `x`/`y`/`xy`: do NOT synthetically bbox-sample (rejected during design -- "sounds weird", correctly) -- enumerate real iterations (lattice cells / chain repeats) and run the actual centroid-per-realization production code path per iteration, same principle as the index subtypes.
  - Reactive `pixel`/`rgb` subtypes: histogram the actual pixel values read from the currently-loaded image in the relevant region -- real data, not synthetic.
  - `unit`, `rgb`-via-pixel-layer, and `self` area-fraction subtypes are already normalized `[0,1]` by construction (per the existing but-unpopulated `Context.input_ranges`/`normalize_progress` comment in `context.py:20-23`) -- no live computation needed, just a static label.
  - `Context.input_ranges` (`context.py:24`) is a real, already-declared-and-copied (`context.py:71`) but **never populated** hook exactly for this range-tracking need -- populating it per-subtype (index/coords ranges from live lattice size / geometry bbox) is the concrete backend piece; it then needs to travel to the frontend for the histogram/range UI to consume.
  - Histogram must reflect the value AFTER the full per-param transform (`start_val`/`factor`/easing/Bool-Choice clamp-round-decode), not just the raw channel source -- otherwise it wouldn't show e.g. a `factor` aggressive enough to clamp a Choice channel to always pick one option.
  - Live-updates as `start_val`/`factor`/easing sliders are dragged (drag-throttled, same pattern as other live-drag overlays in the app -- `DRAG_THROTTLE_MS` in `CurvatureHandleOverlay.tsx` is the existing precedent). Random-channel re-histogramming can happen client-side once raw samples/array are fetched once (transform math is cheap to redo in JS per slider tick); Reactive's real pixel/geometry sampling still needs a backend round-trip per update.
  - "Seed vs. no seed" is NOT the right axis for the reference/population histogram -- a seed only fixes where a PRNG sequence starts, not its shape; large-N seeded vs. unseeded converge to the same picture statistically. The real axis is "real repeated usage" (covered by the enumeration principle above) vs. "single draw" (synthetic reference sample).

  **Optimizing channel (3rd kind, generalizing the existing `OptimizingInput`, `inputs.py:137`)**: today `OptimizingInput.optimize()` is hard-wired to ONE objective (`pattern._evaluate_color_score`) and only runs inside `PatternModule`'s lattice-cell context (`full_key`/`pattern` args required) -- can't optimize a param on a standalone shape at all today. Generalized design:
  - **Objective is a Calc expression**, not arbitrary code -- reuses the existing sandboxed `SAFE_FUNCTIONS` allowlist (`inputs.py:182`, sin/cos/tan/log/exp/round only) and `SeqCalc`'s elementwise-list handling, deliberately sidestepping the arbitrary-server-side-code-execution security tradeoff already flagged for items #43/#60.
  - **Measurable quantities** the objective expression can reference, all cheap standard Shapely ops via existing `shape_operations.py` wrappers: `area` (`geom.area`), `perimeter` (`geom.length`), `centroid_dist` (`geom.centroid.distance(Point(ref))`), `bbox_w`/`bbox_h`/aspect ratio (`geom.bounds`), and against an explicit user-picked reference shape (reusing the existing `ShapeSelector` component from `ChainModulesPanel`): `intersection_area`, `union_area`, `difference_area` (A−B), `right_difference_area` (B−A), `symmetric_difference_area`. `color_diff` also available outside a pattern/lattice context by reusing the existing Reactive `pixel`-subtype sampling infrastructure instead of `pattern._evaluate_color_score` directly.
  - **Three objective modes**: `minimize` (keep lowest), `maximize` (keep highest -- trivial sign-flip on today's `score < best_score` loop), `min_abs_diff` (needs an extra user-provided `target` number; score = `abs(value - target)`, minimize that).
  - **Reference-shape fixed-vs-same-cell-realization is implied by the reference's own shape kind, no toggle needed**: pick a dumb shape as reference → it's structurally fixed (no channels/recipe left to re-resolve, nothing else it could be). Pick a smart shape/face element → compare against that shape's own same-cell realization (its transformed instance in the SAME cell currently being optimized, following that cell's rotation/reflection/translation from the repetition group) -- comparing against an untransformed "fixed" version of a per-cell-transformed neighbor would compare against the wrong position entirely. If a smart shape/face element's OWN internal randomness makes even its same-cell realization non-reproducible run-to-run, that's expected/fine, not a bug. UI guidance for "I want a truly fixed reference" is a tooltip ("convert to a dumb shape first"), not new guard logic.
  - **Cell-index binding for `geo_ref='cell'` traced and confirmed already correct**: `pattern_module.py:721` sets `self.context.current_cell_index = n` once, right before `face_element.build(self.context, ...)` for that cell; since the same `context` object threads through every recursive `ShapeModule.build()` call in the chain (`shape_module.py:369` reads `getattr(context, 'current_cell_index', None)`), every node throughout that cell's whole chain sees the correct cell index, not just the last node. (A separate `ShapeModule.cell` attribute, distinct from `context.current_cell_index`, was NOT traced yet -- if that turns out to be the thing behind the "only bound at the end of the chain" concern, revisit.)

  **Manual channel (4th kind)**: no distribution/source at all -- just a literal user-set scalar with a defined `[min, max]`, adjustable via a slider once the owning shape/module is placed. **This resolves item #44** ("New 'Module' concept... a shape with named, semantically-typed input channels, e.g. a 0-100% progress channel controlling thickness", previously "not sure anymore, ping when clearer") -- it's not a separate concept, it falls out of the channels architecture for free as `kind:'manual'`. This also gives real shape to the standalone **"Module"** data type (distinct from today's "Chain Module"): a library-saved, reusable shape (built from the existing Chain Module machinery) that, when added from the library, exposes ONLY its manual channels (as sliders) plus the standard transform group (rotate/scale/skew/anchor) in the UI -- hiding all the underlying smart-shape/chain construction complexity that went into building it.

  **Still open / not yet decided**: the modal rework itself (Randomizer tab currently would get swallowed by Reactive-style UI once unified -- no concrete layout decided yet); channel-CRUD UI (rename/delete/edit a channel's own settings, separate from any one param's binding); `channel_ids` uniqueness/generation scheme (a per-project counter/slug is enough, not a UUID, since sharing is intra-project only); whether `OptimizingChannel`'s "reference shape" picker needs its own multi-select UI or reuses `ChainModulesPanel`'s `ShapeSelector` as-is; the `ShapeModule.cell` vs `context.current_cell_index` follow-up noted above.

- 39. Pixel Image / Shape Layer / self: collapsed-by-default nested-operations section at the end (like ShapeModule's), but without Reactive Inputs allowed.
- 40. Nested Randomizer/Reactive support — a Randomizer's own params (or a Reactive's) might themselves be Reactive or Randomizer values.


## Open Questions

- 25. ❓ Lattice reprojection mismatch fix options: (a) use bilinear for both encode and decode, (b) use homography for both — or should this wait on the `mvc`/`radial` backward-step question since it's the same class of problem? (`transform_to_cell` in `lattice_projections.py` — full diagnosis still in the item text below, unchanged.) `transform_to_cell` is imported by all 5 active generators (`quad_lattice.py`, `hex_lattice.py`, `trgl_lattice.py`, `cairo_lattice.py`, `octa_sq_lattice.py`) but only actually *called* by `quad_lattice.py` — the other four each have their own inline `transform_to_*_cell_vec`/`transform_to_pentagon_cell` reimplementation instead (dead import in those 4). For `quad_lattice.py` itself: `transform_to_cell`'s World→UV encode uses a **projective** homography (`get_uv_homography`, SVD-solved), but its UV→World decode for quads uses **bilinear** interpolation (`p_bot`/`p_top` lerp) — not the inverse of the homography. Projective and bilinear parameterizations of a quad only agree at the four corners and edges, diverging in the interior for any non-parallelogram cell.

- 64. Wiggle seed relative to parent seed — an option for wiggle's own seed to derive from the shape's "parent" seed instead of being fully independent. Needs a design decision on what "relative" resolves to numerically; ties into the still-unbuilt "representation seed vs. user-set seed" idea in `ROADMAP_DATABASE.md`. Does it need a design decision? Cant it just look what is my shape seed? if none i will just roll one. and then derive it from there. then the wiggle seed can be for example: Calc: Seq(0,9,10)+shape_seed. And this list of values will then get flattened to be supplied as wiggle seed.

## Answered

- "I encountered some bug: when I zoom in too far, I suddenly can't draw anymore (using the
  outline tool), even after zooming back out. I now realize the shapes ARE created successfully
  but aren't visible -- sometimes they become visible again when zooming out. What's happening?"
  -- **Answer: a real browser SVG rendering limit, confirmed and fixed.** This surfaced right
  after removing `ZOOM_MAX` as an upper clamp per "let it continue infinitely" -- live-tested with
  a Playwright probe comparing `getScreenCTM()`'s reported scale against the mathematically
  expected one across zoom=1e3..1e12: they track exactly all the way to zoom=1e10, then the CTM
  scale collapses to exactly `1` (off by ~10 orders of magnitude) at zoom=1e11 and stays broken
  beyond it. New points drawn while the transform is in this broken state get computed through
  garbage math and land far outside the (now astronomically tiny) viewBox's actual extent --
  invisible until zooming back out happens to bring that region back into view, or possibly stuck
  forever if it never does. This is a browser-level floating-point limit on how small an SVG
  `viewBox` can get, not something app code can paper over. **Fix**: `ZOOM_MAX` is a real clamp
  again (`zoomBounds.ts`) -- but raised 10,000x, from the old 100,000 to 1e9, comfortably below the
  confirmed ~1e10 cliff (a full order of magnitude of margin) while still being, for any real
  workflow, indistinguishable from "no limit." Verified live: requesting zoom=1e15 now clamps to
  exactly 1e9, and the CTM at that ceiling still reports the correct scale (not the collapsed
  value).

- "Should a proper click (no movement) with the Brush tool active select the shape under the
  cursor, now that Select/click-to-select are separate tool modes anyway?" -- **Answer: no, keep
  always-stamping.** A zero-movement press+release always stamps the tip's own shape as a dot
  (see CHANGELOG), never selects; selection stays exclusively the Select tool's job.

- "The font layer is missing a definition of how underlining/strikethrough should look -- where do
  we best define that? For custom fonts we'd like underlining defined by brush stroke (variants),
  and the whole underline (until formatting stops) generated as one single shape, not per-glyph
  segments." -- **Answer: it's defined font-wide, in `FontGlobalParamsPanel.tsx`** (same place as
  the metric lines/stroke-width defaults), consuming a data model (`GlyphTransformParams.underline`/
  `strikethrough` -- `enabled`/`offsetY`/`thickness`/`startX`/`endX`/`wiggle`/`startShape`/
  `endShape`) that had existed in `types.ts` since earlier Font Creator work but was never actually
  read anywhere. Built this session: the panel gained editable `enabled`/`offsetY`/`thickness`/
  `startX`/`endX` controls for both, and `useFontCreator.ts`'s `layoutFontLayerText` (the function
  that lays out a whole line of font-layer text for the Text tool) now appends ONE bar per config
  spanning the full line's pen-width -- exactly the "single shape, not per-glyph segments"
  convention asked for, since this is the one place a whole line's geometry is assembled at once.
  Verified live: toggling "underline" in the panel round-trips through the real UI with the
  documented default values (`offsetY: -50`, `thickness: 20`). **Not built, flagged rather than
  silently dropped**: `wiggle`/`startShape`/`endShape` (a genuinely brush-stroke-textured line, per
  the original ask, instead of a flat rectangle) -- that needs the same line-polygon/pen machinery
  the Brush drawing tool already uses (`utils/line-polygon.ts`), a separate, larger piece; per-glyph/
  per-variant override (only the font-wide default is consumed, matching the same scope cut already
  established for stroke/rotation/position elsewhere in this file).
- "All the text styles should be applied by letter, not the full text; also we need bbox handles
  (scale/rotate/skew) and a way to reposition the anchor of the text." -- **Per-letter styling:
  built.** `TextShapeParams.charStyles` (index-aligned with `text`) replaces the old whole-block
  `bold`/`italic`/`underline`/`strikethrough` booleans; `TextToolPanel.tsx`'s style buttons now
  apply to the textarea's current selection only (word-processor toggle convention), and
  `textToPathD` renders character-by-character so each letter can carry its own style (kerning
  between glyphs is lost as a result -- opentype.js only kerns within one multi-char `getPath`
  call -- an accepted trade-off, flagged in the code). Index-tracking on edit is a documented
  simplification (`resyncCharStyles`): append/trim-at-the-end keeps styling correctly aligned, an
  edit in the MIDDLE of already-styled text safely resets per-char styling for the new length
  rather than misapplying stale styles to the wrong letters -- a full rich-text position model
  (shifting styled ranges around a mid-text insertion) is out of scope. Verified live: styling
  "Hello" bold then separately italicizing "World" (in "HelloWorld") produced a real, different
  ghost-preview path each time, confirming the style stayed scoped to its own selection.
  **Bbox handles: already fully working, nothing to build.** Investigated live (not just read the
  code): inserting a text shape auto-selects it, and the same generic `BoundingBoxOverlay` every
  other shape gets (8 resize handles + rotate/skew/buffer transform handles) appeared immediately
  -- confirmed via a throwaway Playwright probe. **Anchor repositioning: also already generic** --
  rotate/skew's draggable pivot marker (`BoundingBoxOverlay.tsx`'s `pivot`/`onPivotDragStart`,
  built earlier this session) is exactly this, not text-specific.
  **Real bug found while investigating, flagged rather than silently patched**: re-opening "Edit
  Text" on an already-rotated/scaled/skewed text shape and clicking Update DISCARDS that transform
  -- confirmed live (`path` data completely different before/after a re-edit that only touched
  text content). Root cause: `useTextShapeInsertion.ts`'s edit path always rebuilds fresh,
  viewBox-centered rings from the new glyph layout and `.plot()`s them straight over the old
  (transformed) ones, with no record of what transform to reapply. This is NOT text-specific --
  every shape type's re-roll/regenerate path has the same property (a fresh build always replaces
  baked-in transform, since no shape stores a separate transform matrix apart from its final
  polygon coordinates) -- fixing it well would mean adding a real, persisted transform-matrix
  concept to the whole shape model, a genuinely large, cross-cutting architecture change, not a
  text-only patch. Filed here rather than fixed narrowly for text alone, which would create
  inconsistent behavior between text and every other re-generatable shape kind.
- "The image-tab skewness handle only controls skew X -- do I need a second handle for skew Y, or
  does it work with a single handle? Is skew-X-only specific to images or the shapes bbox too?" --
  Confirmed by reading the code (`useTransformHandles.ts`'s skew branch): today there is exactly
  ONE skew handle, and it is genuinely skew-X-only -- `skewPts` shears every point's x by
  `tanX * (y - cy)` with y left untouched, `tanX` coming from a single drag angle. This is shared
  machinery (`BoundingBoxOverlay.tsx`), not image-specific -- an ordinary shape's bbox gets the
  identical single skew-X handle, same behavior. A single 2D drag handle *could* drive skew X and Y
  simultaneously (map the drag's x-offset to skewX, y-offset to skewY) without needing a second
  handle, the same way a corner resize handle already changes width+height from one drag -- that's
  a real, small follow-up if you want it (would need to stop clamping the drag to "distance from
  pivot along one axis" and read both offset components instead), just not built today. Left as an
  open follow-up rather than assumed -- say the word if you want skew Y added this way.
- "Is the width of the svg unlimited?" -- No, not the rendered grid/background: `svg_grid.tsx`'s
  `svg_units = 150000` caps the grid/axis/background decoration to a 150,000x150,000-unit square.
  Shape geometry itself has no hard ceiling (SVG coordinates are plain numbers), so a shape placed
  further out than that would still render correctly -- it just wouldn't have grid/background
  behind it. Confirmed by reading the actual constant and its own comment ("comfortably covers the
  real usable range").
- Codebase improvements / best practices / Zustand cleanup -- `shapeTypeRef` cleanup done (see
  CHANGELOG). The P_Shapes-extraction follow-up moved to Active (top of that section) now that a
  go-ahead was given.

## Postponed / Shelved

These were explicitly parked rather than actively worked — revive by moving back up, or just say so.


- i want to critically rethink my UI layout. It think the toolbar is quite good. But the side panels are not yet optimal - because sometimes they do feel like a dual navigation infrastructure.
- we can further improve the bbox handles. 
- we have to re-think the right hand side panel. we can have the default way to edit a shape to make the user have to right-click edit to edit that shape (should work also on the shapes list)
- maybe we can use the frame of the drawing area (where "Drawing Area" and the zoom class is displayed. alternatively the footer could be used). to have the resource groups bundled there? like Layers, Shapes (the shapes list will need an extra checkbox shapes from all layers. and maybe we want to have a mode where we can see more detail columns like dates, area, length, type which we can sort them by, and their relation and links), Images, Channels - that open up lists of the given resource on the side. hm maybe they can even move into the header? because what will we need the header for? well add the 3D mode. and the export mode for 2D layers. the settings button. the help button. the login button. the feedback button. 
- maybe some tools share functionality and can thus have a common unnested place in the UI like the shape scale (maybe the should be scaled s.t. the ngon side length make sense) and that they all fit the same bounding box. and that bounding box determines the scale and this will be changed. but brush still should be independent. 
- the layout of the inputs can receive some further improvements - best do an anaylsis for best practices to work for different screen sizes.

- the ngon: the scale and length definition work weirdly they need some testing

- it would be nice if the frontend would know according to the inputs how many vertices a shape will have to prevent the user from creating shapes with millions of vertices (it would be nice if the number of vertices then get more red to warn the user). Especially when making things wiggly the number of vertices can skyrocket (also to a degree where the backenend cant handle it). Thus it would be usefull to have a cap somewhere in the frontend that keep it below - say 1Million or 100k vertices per smart shape.

13. Integrate geometry avoidance to cover negative layers.
14. Integrate a stability feature showing where shapes become unstable (and clearly show holes).
15. Integrate a ruler tool (measure) + scaling tool (convert to real cutting units). Low priority — after the P_Shapes refactor.
16. Integrate a magic-wand tool (like Photopea) on the image layer.

27. Cairo lattice: do we track (or have the option to track) vertex order for the transformation, so the shape follows correctly under rotation? Needs investigation, not just a lookup.
29. Tool to deform the unit cell
30. Make "isometric cube pattern" an out-of-the-box pattern.
### Chain modules & shape operations
37. Merging simple shapes that include brush-drawn (`draw-line`) parts loses the ability to modify those lines' attributes afterward — even if the line is recent enough to still be in the undo stack.
38. "Conformal Mask" coordinate transform (e^z, Escher grid, doubly-periodic/elliptic functions) — map a polygon inside a lattice cell to u,v ∈ [0,1]. Low priority.
- 44. New "Create Module" page: build/load/modify a module (a shape exposing slider inputs). Two bundled proposals: (1) rename "Shape Module"/Chain Module → "Shape Chain" everywhere; (2) a new "Module" concept — a shape with named, semantically-typed input channels (e.g. a 0–100% progress channel controlling thickness). ❓ Not sure anymore — ping whenever it's clearer.
- 43. Let users write custom Randomizer/Reactive functions from browser-typed code, prepopulated with `np.random`/`math` helpers. **Security tradeoff**: means the server executes user-supplied code — a real tradeoff even single-user-local. Same question as #60.
- 60. Let users upload a custom `.py` script (smart shapes / lattices / chain modules) with a function checklist UI, imported server-side. **Security tradeoff**: means the server dynamically imports/executes uploaded code. Want me to go ahead despite that, or scope it down (e.g. a vetted/sandboxed subset)? 
51. Image collage — combine multiple images into one larger image; also allow colored (opacity-capable) background shapes on a pixel image.
57. Add functionality to show material dimensions (one ratio per project, consistent across layers) and material type (dropdown of materials you might use) on the canvas.

58. Brainstorm: stencil-specific constraints (enforcing min gaps, min bridges, preventing islands) applied to shapes — closely related to the shapes layer; may make sense to fully integrate rather than bolt on.
69. Feedback workflow: click "give feedback," click the object to comment on, type feedback, then a button to copy feedback to clipboard + delete, or submit (or just make the feedback item deletable).
- 70. Tutorial system -- **superseded by `ROADMAP_TUTORIAL.md`**, a full design doc (content model,
  automation level, tool-locking/highlighting mechanism, navigation, a concrete 9-chapter outline,
  progress tracking, depth levels, the right-click contextual-help entry point, and a 6-phase build
  plan mapping this old item onto phases 1-2, deliberately dropping the state-snapshot/restore
  requirement below as unnecessary). Still **Too Large** to build in one pass, but no longer
  unscoped -- see that file when picking phases up. The old writeup below is kept only for
  the specific "snapshot/restore + fully scripted chapter" idea it raised, which the new design
  doc considered and did NOT carry forward: track tutorial completion; on the first N app starts,
  if incomplete, prompt "click here for tutorial" with a full-tutorial or chapter-select option.
  Snapshot state before the tutorial starts so it can be restored exactly afterward. Each chapter
  is its own project loaded in with the right shapes already on canvas — e.g. select the Brush
  tool (highlight it), prompt "now draw a line," listen for mouse-down→mouse-up, then branch to
  "Learn more about lines" (e.g. post-process into a dotted line) or "Go to next chapter (Vector
  Path)" / "End tutorial."

- 73. Work on the 3D application: multiple scenes (instead of layers), with settable perspective/angle per layer and layer positioning. See `ROADMAP_R3F.md` for the full 3D object/scene editor plan this now belongs to. **Why too large**: framed as a separate application/page (`/3d-editor`), not a feature of this one.
- idea for the 3D tool: each cell of a lattice could be colored in a different shade - this way you could match them back precisley to their origin.
- discuss whether there is any chance to make this app a pure web app. maybe i can deploy it, but the users have to pay their own service if they exceed usage. Maybe then we need to make the backend way more efficient - maybe anyways a good idea.


- i would want import options for external svgs and probably also shapefiles.
- idea: what about at some point creating plotting functionality and combine them with all the custom wiggly functions. maybe there is a way to export matplotlib plots to svg. this feature is not due before november though.
- feature to copy layer or merge layers (naming collisions of shapes need to be kept in mind).
- PDF export idea (separate from the naming ask above, which is done): when the text is eventually exported as PDF, put a transparent layer of real selectable/highlightable text over the SVG outline shapes, staying connected to the shape (follows if moved). Needs a dedicated text-metadata layer design -- not scoped yet, no PDF export pipeline exists at all today to hang this off of.