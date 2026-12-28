# Height Map / Distortion Layer System

Design doc for a new layer type: a stack of procedural (or brush-painted, or 3D-modeled-then-
baked) height fields, used mainly to warp/distort a pattern draped over them, but usable as an
input to distort anything placed on top. Backend model lives at
`api/py_patterns/models/height_layer.py` (with tests in
`api/py_patterns/tests/test_height_layer.py`) -- this doc is the design record; keep the two in
sync the way `channels.py` and its own ROADMAP entry stay in sync.

## Why not a literal 3D "drape"

The original idea was to build these as real 3D surfaces and drape a pattern over them via the
existing 3D Editor. Rejected: it forces a mesh/UV/camera-projection pipeline just to get back to a
2D-plane result. A height field's gradient is naturally a 2D displacement vector -- the same
"bulge lens" and "wavy grid" reference images (`pattern_pngs/3D distortion/`) are both actually
just a height field's gradient turned into a displacement, no real 3D surface involved. Staying in
2D keeps everything in the existing SVG-coordinate pipeline.

## Why not full 3D tilt (yet)

Direct ask ("the add heightmap shape: it should also allow to configure the shape before
insterting it... and if possible it would be nice to see the shape in its 3d version in this panel.
and to be able to rotate the shape in any direction (x,y,z) (using the 3d rotate handles)"). Same
reasoning as "Why not a literal 3D drape" above, applied one level down: a `HeightLayer`'s footprint
+ height function IS a flat `h(x, y)` -- the generic per-layer `transform` (offsetX/offsetY/
rotationDeg/scaleX/scaleY, `LayerTransform`) is a plain 2D affine, which can move/rotate-in-plane/
stretch that flat function, but genuinely tilting a shape around the X or Y axis changes which part
of its own 3D volume faces up (a sphere tilted "sideways" is still a sphere -- a box tilted 30°
around X very much isn't a flat-topped box anymore). Expressing that needs the SAME real 3D
ray-casting/projection machinery the literal-drape idea was rejected for building, just scoped to
one shape instead of a whole pattern -- a mini 3D scene embedded in the panel, real rotate-around-
any-axis gizmos, and a backend that re-derives a height field by sampling a rotated 3D primitive
top-down, not evaluating a closed-form 2D function. Deliberately NOT built as part of this pass.

**What IS built** (the "configure before inserting" / "resize the dimensions" half of the ask,
genuinely deliverable without that rework): the Add Shape panel's preset buttons now expose an
inline "Configure before placing" editor -- the same per-preset size fields (`PresetSizeFields`,
shared with the post-placement Settings editor) plus Z-axis Rotation and X/Y Scale
(`RotateScaleFields`, `TransformEditor` minus Offset X/Y since position isn't decided until the
canvas click) -- both live-armed into the pending placement (`heightMapAddLayerRequests.ts`'s
`ArmedPlacement.sizeOverrides`/`transform`) and applied on top of `defaultPresetLayer`'s own
defaults the moment the user clicks the canvas.

## Core model: masked, stacked Height Layers

A **Height Layer** = `{ footprint: <existing shape/smart-shape geometry>, heightFn: <procedural
generator> }`. Multiple Height Layers stack top-to-bottom (like Shape/Image layers already do).
Sampling a point walks the stack top-down and returns the first layer whose footprint actually
contains that point.

This one rule handles the hard case for free: a **donut** is a ring-shaped footprint (an annulus,
i.e. a polygon with a hole) as one layer, sitting above a ground layer. A point inside the ring's
hole simply isn't contained by the ring's footprint, so it falls through to the ground layer
underneath. No layer ever needs more than one z-value per (x,y) -- the masking is what does the
work a true multi-valued height field would otherwise need for.

**Sphere vs. donut -- these are NOT the same kind of problem.** A donut's hole reveals a
*different* surface (the ground) at *different* (x,y) points -- genuinely visible, handled by the
masked-stack rule above. A sphere's bottom hemisphere is the *same* (x,y) footprint as the top,
just self-occluded from directly above -- there is nothing to reveal there for a top-down (or
near-top-down) view. **A sphere needs exactly one dome/hemisphere layer.** The bottom half only
becomes relevant once real perspective projection exists and a grazing/off-axis viewpoint can
expose a sliver of the far hemisphere near the silhouette edge -- explicitly deferred (see below).

Implemented in `height_layer.py`:
- `HeightLayer(id, footprint, height_fn, label)`
- `sample_height_field(layers, x, y, blend_mode='override') -> float | None` -- single point,
  `None` = uncovered by any layer.
- `sample_height_field_grid(layers, xs, ys, blend_mode='override') -> np.ndarray` -- vectorized
  (via `shapely.contains_xy`), `nan` = uncovered.

**Overlap blend mode** (direct ask, following a design discussion on crossing strokes: "we also
want the alternative modes to top wins: like additive or min, max"): `blend_mode` controls how
OVERLAPPING layers combine, per `HeightMapLayerMeta` (one dropdown per composite, "Overlap mode"
in `HeightMapLabPanel.tsx`) --
- `'override'` (default, the original rule above): topmost covering layer wins outright, order-
  dependent.
- `'max'` / `'min'`: the tallest / shortest height among every layer covering the point --
  order-independent.
- `'add'`: every covering layer's height sums -- two crossing ridges genuinely pile up.

## Height functions (procedural)

Decided: procedural generators, not a raster grid -- matches how every other shape/pattern
generator in this app already works (infinite resolution, cheap to combine, no rasterization
step). Implemented:
- `ConstantHeight` -- flat plateau (the usual ground-layer choice).
- `DomeHeight` -- radial bump; `profile='hemisphere'` (`peak * sqrt(1 - d^2)`, an actual sphere
  cross-section) or `profile='power'` (`peak * (1-d)^exponent`, exponent=1 is a plain cone).
- `RampHeight` -- flat inclined plane (`slope_x*x + slope_y*y + offset`).
- `NoiseHeight` -- seeded 2D Perlin/gradient noise, from-scratch implementation (no noise library
  existed in this repo), multi-octave fBm.
- `CalcHeight` -- a user expression over `x`/`y`, evaluated through the exact same
  `SAFE_FUNCTIONS`-namespaced `eval` mechanism `Calculation`/`_eval_objective` already use
  elsewhere (one eval mechanism reused everywhere, not a third bespoke expression engine -- same
  reasoning as the Optimizing-channel objective field, see CHANGELOG.md).

## Out-of-the-box 3D primitive presets

Direct ask: "out of the box layers that are just simple 3d shapes like sphere, box, cylinder,
cone, torus." Implemented as factory functions returning ready-to-stack `HeightLayer`(s):
`preset_sphere`, `preset_box`, `preset_cylinder`, `preset_cone`, `preset_torus`. All but the torus
are a single dome-or-flat layer; the torus is the one preset that genuinely needs the
annulus/hole treatment (ring footprint, height itself domed across the tube's own cross-section,
peaking at the tube centerline) -- it returns a list and does NOT create its own ground layer, so
whatever's supposed to show through the hole is the caller's own layer underneath it.

## Authoring paths

Two ways to produce Height Layers, converging on the same data structure:

1. **Direct 2D authoring** -- pick a footprint (existing shape) + a height function (one of the
   above, or a preset), for anything simple. This is the everyday path.
2. **Brush-painted height** -- a stroke becomes a swept vector footprint (reusing the existing
   Brush tool's stroke-to-polygon geometry), with a height PROFILE across that footprint chosen
   from flat/sphere/custom, reusing the existing Brush tip-shape convention (circle/square/star/
   custom-via-existing-shape, see `ShapeToolbar.tsx`'s `tipShape`). Confirmed direct ask, but
   flagged as needing real bespoke logic -- not a trivial reuse, don't underestimate this.
3. **3D-modeled-then-baked** -- for genuinely complex multi-surface shapes (an hourglass, anything
   you'd rather sculpt than hand-align multiple footprints for): build the shape once in the
   existing 3D Editor, then convert the mesh into a Height Layer stack via **depth peeling**: cast
   a ray per `(x,y)` sample point along the chosen view axis, collect every intersection with the
   mesh sorted by depth (Three.js's `Raycaster.intersectObject()` already returns all
   intersections along a ray, not just the nearest -- no custom shader needed for a first pass), and
   each successive intersection becomes one layer in the stack. Layer N's mask is simply "where
   does at least N intersections exist," so holes (a torus, say) fall out automatically with no
   special-casing. A spatial index (`three-mesh-bvh`) or a GPU depth-peel pass would be the
   practical answer if per-sample-point CPU raycasting turns out too slow for a dense grid --
   not needed to validate the approach. After baking, the 3D editor is out of the picture entirely;
   downstream code only ever sees plain Height Layers, regardless of which path produced them --
   this is why baking does NOT reintroduce the "why not 3D drape" problem: the 3D-ness is resolved
   once, offline, before the runtime distortion pipeline ever touches it.

## Active-region masking

Direct ask ("the user shall be able to draw which parts of the height maps shall be active. ie
drawing a shape and the height map is intersected with this shape(s)"). Design discussion settled:
- **Granularity: per LAYER**, not per whole composite -- matches this app's current "each stroke
  is its own layer" reality, so it generalizes cleanly once multi-stroke grouping lands (the mask
  travels with whatever the atomic layer unit becomes).
- **Mechanism: reuse the Shape Module / chain system wholesale**, not a parallel masking
  implementation -- a `ChainNodeData` tree (the exact wire format/resolution pipeline
  `/api/chain/execute` already uses) referencing real 2D shapes by id, resolved server-side and
  intersected with that layer's own footprint via plain `shapely.intersection` (the same op
  `ext_intersection` already wraps elsewhere).
- **Combining multiple mask shapes: UNION** ("active wherever ANY selected mask shape covers").
- **Live behavior**: a mask reference stays live (like `DecalConfig.layerId` elsewhere in this
  app) -- moving/resizing/deleting the referenced shape re-clips (or, if deleted, hides) the
  height layer on the next fetch, not a frozen snapshot.
- **Picking UX**: both a "+ Pick on canvas" click-to-pick AND a "+ Add by name" dropdown.
- **Exposure**: the mask expression should be a real, inspectable `ChainNodeData` (not hidden
  magic) -- **[x] implemented as a compact `MaskEditor`** (plain list of referenced shapes with
  +/- controls) rather than the FULL `ChainModulesPanel` graph editor (arbitrary buffer/
  select_group/etc. nodes) -- a deliberate scope-down for this pass, not a silent under-delivery:
  the mask it produces is still a genuine, wire-compatible `ChainNodeData` the fuller editor could
  edit later, just not exposed as an arbitrary-op graph yet.

Implemented in `height_layer.py`/`api.py`: `height_layers_from_spec`/`height_layer_stack_from_specs`
gained `mask_geom`/`masks` params; `/api/height-layers/preview` gained `shapes` (shape geometry,
same shape `/api/chain/execute` uses) and a per-layer-spec `mask` field, resolved via
`_eval_chain_node` (reused verbatim). 8 new tests (39 total). Frontend: `LayerDraft.maskShapeIds`
+ `buildMaskChainNode` (`HeightMapLabPanel.tsx`), `MaskEditor` embedded in all three layer editors,
real shape geometry threaded through every Height Map preview fetch site (lab panel, canvas grid,
3D Editor import via `heightLayerRegistry.ts`'s new `shapesFullData`). Verified live: a
non-overlapping mask shape hides a sphere layer completely; API-level check confirmed exact
intersection math (a stroke's covered x-range shrank from `[-46, 249]` to `[-46, 97]` against a
mask box ending at x=100, not an approximation).

## Custom curve profile

Direct ask ("for the custom height Profil: the best is to be able to let the user define a custom
curve. From 100% to 0%. The user should be able adjust that line or curve freely -- this is for
sure a feature that is used in many Apps where the user can control points and curvature"). **[x]
Implemented**: a new `'curve'` `StrokeHeight` profile, edited via `CurveEditor.tsx`'s draggable
control points, evaluated by a uniform Catmull-Rom spline (`_eval_curve`, height_layer.py) that
passes exactly through every point. Matching JS/Python math so the editor's own live preview never
disagrees with the real height map.

**Open follow-up, not yet answered**: "Actually we dont only need a 2d intersection but maybe the
full 360 around it?" -- read as: should the profile curve be allowed to vary by ANGLE around the
centerline too (an angular/polar profile), not just by distance `t`? Currently every profile
(hemisphere/custom/curve) is radially/perpendicular-symmetric -- the SAME falloff shape all the
way around a dome, or all the way across a stroke's width, regardless of direction. A genuine
360-degree profile would need a 2D function of `(t, angle)` instead of a 1D function of `t` alone
-- a real UI question too (a curve editor generalizes to a full 2D "profile map" awkwardly; more
likely a second, separate "angular multiplier" curve combined with the existing radial one). Not
started -- needs a concrete decision on whether this is worth the added authoring complexity
before building it.

## Layer transform (rotate/skew/resize) + outline/click-select

Direct ask ("the Strokes and inserted element shall get an outline and shall be clickable and
editable like our shapes (rotation, skew, resize) and the profile should be editable"). **[x]
Implemented, partially**:
- A single generic `transform` (offsetX/offsetY/rotationDeg/scaleX/scaleY) on `HeightLayer` itself,
  applied via inverse-transforming query points into the layer's own local space before they reach
  the footprint/height function -- works uniformly for every layer kind (preset/custom/stroke), no
  per-kind rotate/scale logic needed. Pivoted at the layer's own footprint centroid. Editable today
  via plain numeric Offset X/Y/Rotation/Scale X/Y fields in every layer editor.
- Real outline `<path>` per sub-layer on the main canvas (`layerFootprints` in the preview
  response), clickable to open/focus that layer's editor panel.
- The profile (radius/peak/profile-shape/curve) was already editable before this pass -- "the
  profile should be editable" is satisfied by the existing per-layer editor + the new curve editor
  above.

**Explicitly NOT done yet** (scoped down for this pass, not silently dropped):
- **Drag-based on-canvas transform handles.** Today's rotate/skew/resize is plain number fields,
  not the drag rotate/skew/resize handles a regular 2D shape's `BoundingBoxOverlay` has. Wiring the
  SAME overlay component (or a close cousin of it) up to a Height Layer's `transform` field is the
  natural next step -- the data model (a single settable `transform`) is already exactly what that
  overlay would need to drive.
- **Scroll-to/highlight the exact clicked sub-layer** inside its editor panel -- clicking an
  outline today opens the whole composite's editor, not scrolled/highlighted to the specific row
  clicked. `onSelectSubLayer`'s second argument (the sub-layer id) already carries what's needed;
  wiring it into `HeightMapLabPanel.tsx` (a `focusSubLayerId` prop + a ref-based scroll-into-view +
  a highlight style on the matching row) is a contained follow-up.

## Height Modules (composite primitives)

For a shape like an **hourglass** that's genuinely multiple Height Layers with real relative
alignment (that a user shouldn't have to hand-align every time), the same architecture "Shape
Modules" already use for regular shapes applies: a named, saved bundle of several pre-aligned
Height Layers in a shared local coordinate space, inserted and manipulated as one atomic unit.
**Deferred**: how much of a module's internal structure stays adjustable after insertion (exposed
params like a Smart Shape has, vs. a fully locked/opaque unit) -- real per-primitive authoring
cost either way, not a free abstraction, decide when this is actually being built.

## 3D inspection (viewing, not authoring)

Once Height Layers exist, generate a real displaced mesh (grid of vertices, z = composited height,
triangulated) and hand it to the existing 3D Editor as an importable object -- the 3D Editor just
consumes it like any other 3D object, no bespoke viewer needed on the height-map side.

**[x] Implemented** (direct ask: "the 3d scene has a button to say import height map"): an
"Import Height Map" button in the 3D Editor's `InsertMenu.tsx` lists every 2D-editor Height Map
layer (via `stores/heightLayerRegistry.ts`, same one-way registry convention
`imageLayerRegistry.ts` already uses), fetches a fresh grid from `/api/height-layers/preview` at
import time, and bakes it into the exact same `CsgGeometryData` shape CSG boolean-op results
already use (`heightMapImport.ts`'s `buildHeightMapGeometryData`) -- no new SceneObject kind or
renderer needed, a `csg`-kind object with a grid-generated vertex/index buffer instead of a
boolean-op result. A one-shot bake (not "stays connected" like `DecalConfig.layerId`), matching
this section's own "generate... and hand it to the existing 3D Editor" framing exactly. Uncovered
cells (outside a footprint, or inside a hole) correctly produce a real hole in the mesh. All three
axes (X/Z from `bounds`, height already in the same real-world-unit system) share ONE scale
factor down to a `targetSize`-wide footprint, proportion-preserving -- an earlier version scaled
X/Z by a grid-cell-index factor while scaling height by the raw world-unit value directly, which
made a real sphere import as a ~40x-too-tall spike instead of a hemisphere (caught via live
Playwright screenshot, not the type-checker, since both sides were individually well-typed).

**[x] Implemented, stroke layers only** (direct catch, with a screenshot showing a sawtoothed edge
along an imported ridge: "basically take the cross section: we have a height value... and each of
those height points perfectly follow the path that is drawn... this way we maybe get around the
sampling all together"): grid sampling only emits a mesh quad when all 4 corners are covered, so a
diagonal/curved footprint edge zig-zags along whichever cells are fully inside -- more resolution
shrinks the teeth but can't remove them (an algorithmic gap, not a resolution one). For a composite
made ENTIRELY of Height Brush strokes, `stroke_to_sweep_mesh` (height_layer.py) bypasses grid
sampling altogether: one cross-section ring per centerline point, each vertex's height pulled
directly from `StrokeHeight.evaluate()` (the exact field function, not an approximation) -- no
sampling, no boundary aliasing possible. New `POST /api/height-layers/sweep-mesh` route;
`InsertMenu.tsx` routes there instead of `/preview` whenever every sub-layer is a stroke. A MIXED
composite (a stroke plus a preset, say) still uses the grid path -- combining a sweep mesh with
sampled-grid geometry into one compositing model isn't built. **Known limitation**: a sharp turn in
the stroke's path can make adjacent cross-section rings overlap/self-intersect -- the same problem
`tunnel.py`'s fillet math solved for a flat 2D buffer, not yet ported to this 3D ring-sweep case;
straight/gently-curved strokes are unaffected (verified live with a curved S-shaped stroke). Preset/
custom layers (still grid-sampled) keep the sawtooth-at-fine-resolution limitation for now -- fixing
that would mean either marching-squares edge-crossing insertion (cheaper, still an approximation) or
stitching the exact `layerFootprints` vector boundary onto the interior grid (the real fix, real
mesh-stitching algorithm, not yet built) -- discussed, not started.

## Explicitly deferred

- **Perspective/viewpoint projection.** The height field itself is built without perspective (an
  orthographic "perfect" top-down field); a separate, later stage optionally re-projects it from a
  chosen (switchable) viewpoint -- looking slightly left vs. slightly right genuinely changes how
  slopes read, which is real parallax/oblique-projection behavior, not something baked into the
  height field itself. Includes the grazing-angle far-hemisphere-visibility edge case above.
- **Spherical UV-wrapping** for a pattern that needs to cover a FULL sphere as viewed/orbited in
  the 3D Editor (equirectangular projection, pole seam) -- a distinct problem from the height-field
  warp, only relevant on the 3D-viewing side, doesn't affect this system's design.
- **Pipeline integration** -- how a lattice/pattern/shape actually CONSUMES a Height Field to warp
  itself (reference-by-id vs. stacking-order, local vs. canvas sample space, live-preview
  performance for large lattices) was explicitly parked until the height-map system itself has a
  working foundation. Revisit once the above is further along.

## Implementation status

- [x] Core model + compositing (`HeightLayer`, `sample_height_field`, `sample_height_field_grid`).
- [x] `HeightLayer.base_height` -- a plain constant on the layer itself (not per-height-function),
      added on top of whatever `height_fn` produces (direct ask: "each height layer could use
      some base height parameter that sets their default height").
- [x] Height functions: constant, dome (hemisphere/power), ramp, noise (seeded Perlin), calc-expr.
- [x] 3D primitive presets: sphere, box, cylinder, cone, torus.
- [x] Backend unit tests (27 passing, `test_height_layer.py`).
- [x] `POST /api/height-layers/preview` -- renders a layer stack (JSON spec) as a colormapped PNG.
- [x] Frontend authoring/preview UI (`HeightMapLabPanel.tsx`): add preset or custom (rectangle
      footprint) layers, edit params, reorder/remove, live debounced preview against the API route.
      Two entry points: a standalone nav-bar "Height Map Lab" floating panel (local-only scratch
      state, no persistence), and a real `HeightMapLayerMeta` layer kind selectable from the
      Layers panel's "+ Add" menu (`useUnifiedLayers.ts`), persisted as part of the project
      (`useProjectPersistence.ts` save/load branches). A layer's own editor opens as its OWN
      dedicated floating panel (`height-map-layer-editor:<id>` kind, one per layer, keyed off the
      row's "Edit height layers" button) -- NOT embedded inline in the Layers panel row (an earlier
      version did that; direct catch: "it seems that the height layer gets rendered into the
      layers panel... all the controls are also in the layers panel" -- the embedded editor's own
      redundant preview thumbnail was fighting for attention with the real one now on the canvas,
      and cluttering what should be a plain layer list). Same "own floating panel, opened from a
      button" pattern the Color Fill tool's config already uses.
- [x] Renders on the main canvas (`SvgHeightMapLayers.tsx`, direct ask: "it should of course also
      go to the main svg") -- as a real GRID of native SVG `<rect>` cells colored by height, not a
      raster image (follow-up correction: "in the svg i want to see a fine grid that shows the
      heightmap. that height map shall also be colored according to height" / "i thought that you
      are not implementing pixels data but contionous functions" -- the underlying
      `HeightLayer`/`HeightFunction` model stays a real continuous function; `heights` is a finite
      SAMPLING of it taken purely for this vector rendering, same relationship a smooth curve has
      to the polyline of points an SVG `<path>` draws from it). `POST /api/height-layers/preview`
      gained `heights`/`gridWidth`/`gridHeight` in its response (row-major sampled grid, `null` for
      uncovered cells) alongside the existing raster `image` (that field now exists only for
      `HeightMapLabPanel`'s own quick-preview thumbnail, which can afford much higher resolution
      since it's just display pixels there). `SvgHeightMapLayers.tsx` fetches its own grid per
      layer at a coarser, canvas-appropriate resolution (`CANVAS_GRID_RESOLUTION = 40`) and renders
      one `<rect>` per covered cell, colored via a small from-scratch terrain colormap
      (`heightMapColormap.ts`). No drag/resize/rotate/skew handles yet (natural follow-up, not
      implied by the ask itself).
      Still NOT built: actual pipeline consumption -- a height-map layer shows its OWN grid on the
      canvas now, but doesn't yet warp any OTHER shape/pattern/lattice.
- [x] Grid resolution tracks zoom level (direct catch: "i thought you have mathematical functions
      that define the full space? why do you use pixels that are not responsive to zoom level?").
      The first grid version fetched ONE fixed resolution and never re-sampled -- functionally the
      same "baked-in resolution" defect a raster image has, just relabeled as `<rect>`s.
      `SvgHeightMapLayers.tsx` now reads `zoom` from `editorStore` and re-fetches at
      `resolutionForZoom(zoom)` (base 40 cells at zoom=1, scaled by `sqrt(zoom)`, clamped to
      [10, 200]) whenever the target resolution actually changes, debounced 250ms so a smooth zoom
      drag doesn't fire a request per frame. A signature (layer spec + bounds + resolution) guards
      against redundant re-fetches when zoom wiggles without crossing a rounding boundary. Verified
      live: 76 `<rect>` cells at zoom 1, 524 after zooming in ~7x -- real re-sampling, not a static
      asset being visually scaled. Follow-up ask ("increase the resolution by a factor of 2"):
      doubled base/min/max together (80/20/400) -- verified 308 cells at zoom 1 (~4x the original
      76, matching 2x resolution on both axes).
- [x] Grid lines are the dominant visual element, color is secondary (follow-up: "i also am less
      interested in the color than in the grid lines (a bit like in the example pictures)" --
      referring to the wavy-checkerboard/wireframe-sphere reference images that originally
      motivated this whole feature). Cell fill dropped to 25% opacity; stroke width raised to 6%
      of cell size (from 2%) and given a real height-derived color (`heightToLineColor`, a
      darkened variant of the same colormap) instead of a flat near-invisible black hairline.
- [x] Switched the default colormap from `terrain` to `plasma` (direct ask: "use plasma rather
      than terrain as cmap") -- both `heightMapColormap.ts` (canvas grid + line color) and
      `HeightMapLabPanel`'s own raster-preview `cmap` dropdown default.
- [x] Brush-painted height authoring (direct ask: "we need the height brush tool"). Backend:
      `StrokeHeight` (`height_layer.py`) -- height is a function of distance to a polyline
      CENTERLINE (`_dist_to_polyline`, vectorized point-to-segment-clamped distance, min across
      segments), not distance to a point the way `DomeHeight` works -- the natural "dome at a
      point" -> "ridge along a path" generalization. `profile` mirrors the Brush tool's own
      tip-shape convention exactly as asked (flat/hemisphere/custom, all three shipped in the
      first pass per direct confirmation, not staged): 'flat' = constant height across the whole
      width, 'hemisphere' = `peak*sqrt(1-t^2)`, 'custom' = a user expression over `t` (0=center,
      1=edge) through the same `SAFE_FUNCTIONS` mechanism `CalcHeight` uses. A new top-level
      'stroke' layer-spec kind derives the footprint from the SAME points+radius via `shapely`'s
      own `LineString(...).buffer(radius)` (a standard rounded-cap thick-stroke polygon) -- no
      separate footprint specification needed, unlike 'custom'. 6 new backend tests (27 total).
      Frontend: `useHeightBrushDrawing.ts` -- a NEW, minimal, purpose-built point-capture hook,
      deliberately NOT built on the existing `useLineBrushDrawing.ts` (that one's pressure/
      tapering/jitter-filter/backend-smoothing machinery is for realistic ink strokes; none of it
      applies to a height centerline). `StrokeLayerDraft` + `makeStrokeLayerDraft` +
      `StrokeLayerEditor` added to `HeightMapLabPanel.tsx`; radius/peak/profile config lives in
      `editorStore.ts` (`heightBrushRadius`/`Peak`/`Profile`/`Expr`) since the toolbar (renders the
      fields) and the drawing hook (reads them at commit time, from `P_Shapes.tsx`) aren't in a
      direct parent-child relationship. New "Height Brush" tool button in `HeightMapToolbar.tsx`
      with an inline config popover (later replaced by a real `FloatingPanel` -- see follow-up
      item below). BUG FIX found and fixed while wiring this up: `onCommitStroke`
      was a fresh inline closure on every one of `P_Shapes.tsx`'s (large, frequently re-rendering)
      renders, sitting in the capture hook's own dependency array -- any re-render mid-drag tore
      down and reinstalled the mousedown/mousemove/mouseup listeners, discarding the drag's
      in-progress `points`/`isDrawing` state (confirmed live: a real drag committed 0 points).
      Fixed with the same ref-mirror convention `radiusRef` (and `linePenOptionsRef` elsewhere in
      this codebase) already use for exactly this class of bug. Verified live end-to-end (temporary
      debug logging, removed after): drew an 11-point stroke, confirmed it committed as a real
      "Brush Stroke" layer entry with correct radius/peak/profile controls, a live raster preview,
      AND 355 real `<rect>` grid cells tracing the stroke's path on the main canvas.
- [x] Two direct-catch fixes to the Height Brush tool above ("no panel opens- shouldnt a panel
      with the configs open? also it draws like the outline tool not like the brush tool", then
      clarified: "its important that our brush stroke is tracked (we need the actual line (with
      same smoothing configuration)). the heigh profile is then applied perpendicular to the draw
      line" -- confirming the perpendicular-distance math itself was never wrong). (1) The inline
      `<div>` config popover replaced with a real `FloatingPanel`: `HeightMapToolbar.tsx` calls
      `openOrFocusPanel('height-brush-config', ...)` from a `useEffect` on tool activation (same
      convention `ShapeToolbar.tsx`'s tools use), fields moved into an exported
      `HeightBrushConfigPanel()` wired into `P_Shapes.tsx`'s panel content/icon switches. (2)
      `useHeightBrushDrawing.ts`'s centerline capture reworked to reuse the real Brush tool's own
      smoothing, not a raw min-distance-throttled capture: `applyJitterFilter` live per mousemove
      and `simplifyStrokeForFidelity` on release (both from `line-polygon.ts`), read against the
      Brush tool's OWN current `linePenOptions` -- literally the same smoothing configuration, not
      a parallel one. Only `simplifyStrokeForFidelity`'s `points` are used; its `finalScales`
      (ink-width fidelity) has no height-centerline equivalent. Verified live via Playwright: the
      config panel opens with working fields, and a deliberately wobbly 40-sample drag committed a
      visibly smooth sine-wave ridge (screenshotted) instead of a jagged raw polyline, zero console
      errors, `npx tsc --noEmit` unchanged from baseline.
- [x] Fixed Height Brush silently also drawing a real outline shape underneath every stroke
      (direct catch: "when using the height brush i still automatically draw using the outline
      draw mode... i still se a little bit of the height brush underneath it"). Same bug class
      already fixed twice this session for Color Fill and the 5 panel-only tools:
      `useOutlineVectorPathDrawing.ts`'s one shared drag-drawing effect has a catch-all `else`
      branch for anything not on its explicit exclusion list, and `'height-brush'` was missing
      from that list -- so both it AND `useHeightBrushDrawing.ts` fired on the same drag, one
      drawing the ridge, the other silently committing an ordinary outline polygon underneath it.
      One-line fix: added `'height-brush'` to the exclusion array. Verified live via Playwright
      (wobbly drag now shows only the height-map grid, no stray polygon; layer count unchanged).
- [x] Height Brush: jitter filter config, elliptical/rotatable tip (size + height% + angle), a
      real tip-shape cursor, and a live outline preview (direct ask: "the height brush still is
      missing the config option to configure jitter filter - and to change the tip size and
      height and angle. also we want the tip size to be shown. and it would be nice if the
      outline would be shown", with a mid-task steer to reuse existing machinery rather than build
      new). Backend: `StrokeHeight`'s tip generalized from an isotropic circle to a real ellipse
      via `_ellipse_tip_matrices` (world coords -> a "tip-normalized" space where the ellipse is a
      unit circle, so plain Euclidean distance there already is `t`) plus new
      `tip_height_percent`/`tip_angle` params, backward-compatible (100/0 = old circular behavior,
      all 27 prior tests pass unmodified). Footprint generalized the same way via
      `_elliptical_stroke_footprint`, built by REUSING `shapely.affinity.rotate`/`scale` (same
      primitives `shape_operations.py`'s `ext_mirror` already uses) instead of hand-rolled
      coordinate transforms -- exact via the Minkowski-sum/linear-map identity, not an
      approximation. 3 new tests (30 total). Frontend: `useHeightBrushDrawing.ts` reuses the real
      ink Brush tool's own `line-polygon.ts` utilities verbatim instead of new tip-shape/sweep
      math -- `getScaledAndRotatedTip` for an idle tip cursor (ellipse outline following the raw
      mouse, same as `useLineBrushDrawing.ts`'s `tipPreviewCursor`), `computeLinePolygon` (the
      SAME function a real ink stroke's polygon is built from) for the live drag outline, with
      pressure/taper forced to 0 to match the backend's constant-cross-section footprint. Config:
      `heightBrushRadius` replaced by `heightBrushLinePenOptions: LinePenOptions`, the same
      per-tool-slot convention `outlineLinePenOptions`/`vectorPathLinePenOptions` already use
      (`penScaleX`=tip size, `penScaleYPercent`=tip height%, `tipAngle`, `jitterFilterMs`). Verified
      live via Playwright: all 4 new config fields present; a squashed+rotated+enlarged tip
      renders as a visibly rotated ellipse in both the idle cursor and the drag outline
      (screenshotted); the committed stroke's on-canvas grid is visibly narrower/anisotropic,
      confirming the params reach the backend; zero console errors, baseline type-check unchanged.
- [x] Overlap blend mode toggle (override/max/min/add) for compositing crossing/overlapping
      layers within one Height Map composite (direct ask: "we also want the alternative modes to
      top wins: like additive or min, max"). `sample_height_field`/`sample_height_field_grid`
      (height_layer.py) gained a `blend_mode` param, default `'override'` (the pre-existing
      behavior, unaffected -- all 30 prior tests pass unmodified); 6 new tests (36 total). Wired
      through `POST /api/height-layers/preview`'s `blendMode` field, `HeightMapLayerMeta.
      blendMode` (persisted), and a new "Overlap mode" dropdown in `HeightMapLabPanel.tsx`, also
      read by `SvgHeightMapLayers.tsx`'s own canvas fetch. Verified live: two overlapping default
      spheres (peak 500 each) -> max height ~499.6 in 'override', ~999.3 in 'add' (correct ~2x
      sum), canvas grid updates to match.
- [ ] Height Modules (composite presets like hourglass).
- [x] Mesh export + 3D Editor viewing -- "Import Height Map" button in the 3D Editor
      (`InsertMenu.tsx`), see "3D inspection" section above for the full writeup.
- [ ] Depth-peel mesh-to-height-layers bake path.
- [ ] Perspective/viewpoint projection stage. Follow-up ask: preset view-angle buttons (Top/Front/
      3-4 isometric/Left/Right, mirroring the 3D Editor's own convention). Recommendation (not yet
      built, discuss before committing): a cheap 2D affine skew/foreshortening transform on the
      existing grid render, NOT real camera projection -- stays entirely in 2D SVG transforms,
      avoiding the 3D-pipeline complexity this whole system exists to avoid. Tradeoff: can't do
      real occlusion (front cells hiding back cells) the way a true camera would; only reach for
      real projection if the affine approximation looks wrong in practice.
- [ ] Actual pipeline integration (how a pattern/lattice consumes a Height Field).
- [x] Dedicated toolbar mode when a Height Map layer is active (direct ask: "just do it like the
      image tab - replace our tools with the one that are actually available in height layer").
      `useUnifiedLayers.ts` gained `isHeightMapMode`/`activeHeightMapLayer`, same "activate a mode
      by making a layer of that kind active" convention `isImageMode`/`isFontMode` already use.
      `P_Shapes.tsx` swaps the left toolbar to a new `HeightMapToolbar.tsx` (mirrors
      `ImageToolbar.tsx` exactly) instead of the normal `ShapeToolbar` while active -- today just
      one real button (open the active layer's own `height-map-layer-editor:<id>` panel), since
      that's the only tool that actually exists yet; more buttons land here as real on-canvas
      interactions (footprint drag/resize, brush-painted height, ...) get built. Also reused
      `isImageMode`'s existing "hide shape-drawing header controls" gate on `CanvasHeaderTools`
      (`isImageMode={isImageMode || isHeightMapMode}`) rather than adding a second identical prop
      -- height-map layers have none of Add/Substract/Snap-to-Grid/Color-Fill either. The
      undo/redo-STACK branches stay keyed on the real `isImageMode` only (height-map layers use
      the ordinary shapes undo stack, not the image-specific one).
