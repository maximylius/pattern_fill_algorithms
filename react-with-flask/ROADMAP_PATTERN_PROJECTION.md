# Warped Seamless Pattern Projection Pipeline

Design record for a proposed feature: project a flat, pre-tiled SVG vector pattern onto a complex
3D surface (defined by the Height Map system's own multi-layer heightmap) with realistic
perspective and surface-warp distortion, exported as pure vector SVG -- no intermediate pixel/
canvas rendering at any stage.

**Status: the FULL scope below is still not started/deliberately postponed** (3-way conformal/
equal-area/gore blend, backface culling, gore-seam clipPath masking, general SVG curve
linearization) -- see "Why this is postponed, not built now" below, still accurate for all of
that. **But the core "look up height, apply one perspective projection" slice (steps 2-3 of the
"suggested build order" below) IS now built and verified**, following a separate design
discussion recorded in `ROADMAP_SDF_BLEND.md` (the orthographic-capture/height-field work) that
converged on exactly this simpler scope -- see "Built and verified: the simpler slice" below for
what actually exists now, before reading the rest of this doc's original, larger, still-postponed
spec.

## Built and verified: the simpler slice (NOT the full spec below)

- **`api/py_patterns/models/pattern_projection.py`**: `project_points`/`project_point_sequences` --
  for each point, looks up its height via the EXISTING `sample_height_field_grid` (the same
  function `/api/height-layers/preview` already uses, so any layer kind -- including a captured
  `HeightFieldCapture` grid, see `ROADMAP_SDF_BLEND.md` -- works here with zero extra code), then
  applies a real, positionable/aimable perspective-camera projection (generalized from an initial
  version that only took a bare `focal_distance` scalar -- direct follow-up ask, "Yes we want proper
  perspective just as we discussed", after confirming this camera is a genuinely SEPARATE concept
  from the 3D Editor's own orthographic `HeightFieldCapture.viewpoint`: that one only flattens the
  real 3D scene into height data, this one is a real perspective camera looking at the
  ALREADY-FLAT `(x, y, height)` space that flattening produced, and belongs on the pattern-warp
  side, not the 3D Editor's capture recipe). With the default straight-down camera (position
  `(0, 0, -D)`, direction `(0, 0, 1)`, derived from `focal_distance` itself, not a fixed constant --
  a hardcoded default would silently change behavior for any `focal_distance` other than the one
  baked into it), this reduces exactly to this doc's own step-6 formula
  `screen_x = (x * D) / (height + D)`. A custom `camera_position`/`camera_direction` generalizes to
  a real, obliquely-positioned/aimed camera via standard pinhole-camera math (`_camera_basis`
  resolves an arbitrary look direction into forward/right/up axes, mirroring the exact construction
  `HeightFieldCaptureHandler.tsx` already uses for a conceptually different but mathematically
  identical problem). A point with no height-layer coverage warps as if flat (height 0) rather than
  erroring.
- **New route `/api/pattern-projection/warp`** (`api.py`) -- same request/response conventions as
  `/api/height-layers/preview` (layer specs, mask resolution via `_eval_chain_node`, the same
  try/except-with-traceback error shape), plus `focalDistance`/`cameraPosition`/`cameraDirection`
  body fields (the latter two optional, defaulting to the straight-down camera). Takes
  already-flattened point sequences (`paths`), NOT raw SVG path syntax -- general curve-to-polyline
  linearization (this doc's own step 2, for C/S/Q commands) is explicitly NOT implemented; every
  existing caller in this codebase already hands geometry around as flattened point lists by the
  time it reaches the backend (the same convention a shape's own `exterior`/`holes` rings already
  use), so that preprocessing is assumed to be the caller's job here too, not a second parallel SVG
  parser.
- Verified with 12 backend tests (the original 7: flat/zero height is a true identity transform; a
  uniformly elevated but still-flat layer scales points uniformly without distorting their relative
  shape; a point actually on a dome pulls in measurably more than a point on flat ground far from
  it; a degenerate near-zero denominator stays finite, no `inf`/`nan`; plus 5 new ones specifically
  for the generalized camera: the default position is genuinely DERIVED from whatever
  `focal_distance` is passed, not a fixed constant decoupled from it -- a real bug caught and fixed
  before shipping; an explicit straight-down `camera_position`/`camera_direction` matching the
  default's own derivation produces IDENTICAL results to omitting them; a laterally-offset camera
  shifts the whole projection measurably; an obliquely-AIMED camera produces a genuinely different
  result than the straight-down default for the same input point; a look direction nearly parallel
  to the default world-up reference doesn't degenerate into `nan`/`inf`). Also verified with direct
  live HTTP requests against a freshly-restarted server: the original default-camera case (a point
  near a sphere-preset layer's peak warped from x=10 to x=8.34; a point at x=500, well outside that
  layer's footprint, stayed exactly 500 -- unchanged), AND the generalized oblique-camera case (the
  same dome scene with `cameraDirection: [0.3, 0, 1]` produced a materially different, non-identity
  result -- `-103.36` instead of the straight-down camera's `43.91` for the same input point --
  confirming the new camera parameters are genuinely wired through the live route, not just the
  Python-level function). Full backend suite reconfirmed clean: 184 passed, only the same 2
  pre-existing unrelated failures in `test_detect_pattern_new.py` (untouched this session).
- **Explicitly still NOT built, even for this simpler slice**: no frontend UI hooks this endpoint
  up to an actual pattern/tool yet -- it's a real, working, tested backend capability with no
  caller in the app. Also NOT built: the 3-way conformal/equal-area/gore blend, backface culling,
  gore-seam masking, and general SVG curve linearization -- all of "Core pipeline" below beyond
  steps 2-3, and all of "Open questions" below, remain exactly as unresolved as before this pass.

## Relationship to the existing Height Map system

This is NOT the same thing as `ROADMAP_HEIGHTMAPS.md`, and it directly reopens a decision that doc
already made. `ROADMAP_HEIGHTMAPS.md`'s own "Why not a literal 3D drape" section rejected building
a real mesh/UV/camera-projection pipeline, specifically because "it forces a mesh/UV/camera-
projection pipeline just to get back to a 2D-plane result" -- the height-map system stays a pure
2D displacement (gradient -> offset vector), no true 3D surface or camera involved anywhere.

This request is exactly that rejected pipeline, done properly and in far more depth: a real
camera-projection matrix, three separate cartographic surface projections, backface culling on a
genuine 3D mesh, and non-linear path subdivision to keep vector lines bending correctly through
3D depth. **Before any implementation work starts, this tension needs an explicit decision from
you**: is this a deliberate reversal of that earlier call (accepting the extra pipeline complexity
because the payoff -- true 3D-looking pattern drape with perspective -- is worth it), or should it
stay scoped as an optional, clearly-separate "advanced projection mode" that coexists with the
simpler 2D-displacement system rather than replacing it? The spec below assumes the latter (an
add-on consuming the SAME Height Map data, not a replacement), since nothing in the request
implies removing the existing simpler system.

## Why this is postponed, not built now

- **Genuinely separate sub-project scale**, not a feature-sized task: a real projection-math
  library (3+ distinct surface projections plus their inverses), a barycentric blending UI, a
  perspective camera model, backface-culling raycasting against a real mesh, an SVG path
  linearization/subdivision pre-processor, and clipPath-based gore-seam masking. Each of those is
  independently a multi-day build; together they're a new subsystem on the scale of the Height Map
  system itself (which took this whole session to get to its current state).
- **No existing code to build on for most of it.** The 3D Editor (`P_3DEditor`) has real Three.js
  mesh/camera/raycasting machinery already, but this pipeline explicitly wants a PURE VECTOR
  result with no canvas/pixel step -- meaning the actual projection math (stereographic, Lambert
  azimuthal, sinusoidal-interrupted/gore) needs a from-scratch 2D-editor-side (or Python backend)
  implementation; Three.js's own camera/raycasting can't be reused directly for that math even
  though the CONCEPTS (backface culling, perspective divide) are the same ones it already handles
  for real 3D viewing.
- **Several open design questions genuinely need your input first** (see below) -- starting to
  build before these are answered risks real rework.

## Open questions to resolve before implementation starts

1. **Reversal-vs-addon** (above): does this replace or sit alongside the existing 2D-displacement
   Height Map warping?
2. **Where does this live?** A new panel in the 2D Shapes editor (consuming a Height Map layer's
   composited surface), a new mode of the Height Map Lab panel itself, or something reached from
   the 3D Editor (which already has real mesh/camera concepts, even if the OUTPUT here must stay
   pure SVG)?
3. **"Multi-layer heightmap... front/top and back/bottom layer"**: the existing Height Map system
   composites a SINGLE z-value per (x,y) (masked stacking, see `ROADMAP_HEIGHTMAPS.md`'s own
   donut/sphere discussion) -- a genuine front+back double-sided surface (for a full sphere) is a
   different, TWO-VALUED-per-(x,y) data model the current system doesn't have. Does this feature
   require extending the core Height Layer model itself (a real breaking change to that system), or
   does it only need the depth-peel/3D-modeled-then-baked authoring path already sketched in
   `ROADMAP_HEIGHTMAPS.md`'s "Authoring paths" section (which already produces exactly a stack of
   front/back layers via raycasting)?
4. **Performance target**: "dense chain of very short line segments" subdivision on a "massively
   pre-tiled" pattern sheet, times 3 simultaneous projection evaluations per point (for live
   blend-weight preview) is a LOT of per-point math. Does the blend UI need to be live/interactive
   (drag the barycentric triangle, see the pattern re-warp in real time), or is a "adjust weights,
   click Apply, wait" workflow acceptable? This materially changes whether the projection math
   needs to run client-side (fast, approximate) or can stay a backend round-trip (exact, slower).
5. **Gore count/placement**: how many gores, and are their seam positions user-configurable or
   auto-derived from the pattern/shape?

## Core pipeline (as specified, for whenever this is built)

1. **Input**: one already-tiled, flat SVG vector sheet (tiling itself is a separate, already-solved
   problem -- not part of this pipeline). Global anchor-point translate/scale/rotate applied to the
   whole sheet before draping.
2. **Path linearization**: parse every SVG path command (M/L/C/S/Q) and subdivide into a dense
   chain of short line segments BEFORE any projection runs -- necessary because both the surface
   warp and the camera projection are non-linear, so a long straight input segment would cut
   straight through 3D depth instead of following the surface.
3. **Surface-coordinate resolution**: each subdivided point's (x, y) maps onto the 3D mesh derived
   from the (possibly front+back, see open question 3) heightmap, giving it a real (X, Y, Z).
4. **Three-way projection blend**: for every point, compute THREE candidate 2D positions --
   - **Conformal (stereographic)**: preserves angles; tiles inflate in scale near steep edges.
   - **Equal-area (Lambert azimuthal)**: preserves tile area; tiles shear into elongated
     diamonds/rectangles on steep slopes.
   - **Gore segmentation (sinusoidal interrupted)**: splits the surface into spindle-shaped
     vertical strips, each internally area- and shape-stable, with real seams/gaps between strips.
   Blend via `w_conformal * P_conformal + w_equal_area * P_equal_area + w_gore * P_gore`, weights
   from a barycentric UI (a triangle, or three linked sliders) constrained to sum to 1.0.
5. **Backface culling**: per polygon patch, dot product of surface normal vs. camera view vector
   -- negative = front-facing (keep, goes to the "front" SVG layer group), positive = back-facing
   (cull entirely, or route to a separate "back" SVG layer group, per open question 3's data model).
6. **Perspective camera projection**: `screen_x = (X * D) / (Z + D)`, `screen_y = (Y * D) / (Z + D)`
   -- D = focal distance, adjustable alongside FOV to range from fisheye to near-orthographic.
7. **Gore seam masking**: rather than destructively splitting the pattern's own paths at gore
   boundaries, render each gore's own (possibly non-rectangular, curved) region as a native SVG
   `clipPath`, applied as a structural mask over the continuously-transformed whole pattern sheet --
   cuts the visible lines at seams without needing per-path geometric splitting.
8. **Export**: pure SVG, vector paths only, infinitely scalable -- no rasterization at any step.

## Suggested build order, once unblocked

Roughly increasing dependency order -- each is independently useful/testable before the next:
1. Path linearization/subdivision pre-processor (pure geometry, no projection math yet -- testable
   against the existing pattern-tiling output directly).
2. ONE projection (recommend equal-area/Lambert first -- most useful alone, least likely to need
   the full blend UI to look reasonable) against a simple sphere heightmap, no camera/backface yet.
3. Perspective camera projection (`screen_x`/`screen_y` formulas) as an independent, composable
   step after step 2's surface mapping.
4. Backface culling + the front/back layer data model question (3 above) -- likely the single
   biggest unknown, resolve this before investing in the remaining two projections.
5. The other two projections (conformal, gore) + the 3-way barycentric blend UI.
6. Gore `clipPath` seam masking.
