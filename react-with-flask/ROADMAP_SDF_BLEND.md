# SDF Blend / Full-3D-Modelling Design

## PIVOT (current direction) -- read this section first

Everything below the "Historical" divider describes an earlier direction (live-3D SDF raymarch
blending) that was **built, then abandoned**, after live verification surfaced real quality
problems (see "Why the live-3D SDF approach was abandoned" below) and a design realization: since
the actual end goal is always ONE flattened 2.5D height map (never a live-interactive blended 3D
object -- confirmed directly: "loosing the blend is not too dramatic - especially because its not
really possible anyway"), blending should happen directly on independently-captured PER-OBJECT
height fields, not on a shared live 3D SDF. The old `SdfBlendObject`/`SdfBlendMesh`/
`SdfMeshImportHandler`/`sdfBlendClusters`/`meshToSdfBake` code has been DELETED -- the "Built and
verified live" sections below describe code that no longer exists, kept only as a record of what
was tried and why it didn't work out.

### Why the live-3D SDF approach was abandoned

- **Voxel-grid SDF fidelity for arbitrary meshes is inherently approximate** -- trilinear
  interpolation between voxel samples is not a true nearest-surface distance, and finite-difference
  normals compound that error. This isn't a bug to fix, it's what voxel SDFs fundamentally are.
- **Smooth-min's flat-face "lip" artifact**: caught live importing a cylinder-like shape next to a
  sphere -- the flat end-cap's distance field has flat (parallel-plane) level sets, so the
  `smin(a,b,k)` blend region (where the two distance VALUES happen to be close) sweeps across the
  ENTIRE flat face rather than a small tangent patch, smearing the flat face across the neighboring
  shape. This is a structural property of naive pairwise `smin` meeting flat/planar geometry, not a
  resolution or precision problem -- more voxels, better interpolation, cleaner gradients, none of
  it touches this.
- **A real "bars shooting out" rendering bug** (clamp-to-edge texture sampling extending an edge
  voxel's value in a straight line once a raymarch point drifts outside the baked grid's real
  extent) -- found, root-caused, and fixed, but its existence at all was a sign of how much fragile
  machinery (GLSL sampler-array workarounds, WebGL2 portability issues, a genuine sandboxed-browser
  render-compositor stall chased at length -- see the "Verification note" below) a live-3D
  raymarched arbitrary-mesh blend needed just to reach "proof of concept," let alone production
  quality.
- **The locality/criterion check failed**: direct ask -- "I want the 3D objects to only change
  wherever they meet... only the parts that are close... shall change." Value-based `smin` locality
  (wherever the two distance VALUES coincide) is NOT the same as spatial locality, and can produce
  both the flat-face lip (above) and, for a genuinely complex/non-convex mesh, phantom blends on the
  far side of an object where its distance value coincidentally matches another shape's -- with zero
  relation to actual visual proximity.

### The new direction: `HeightFieldCapture`

A camera-independent **capture recipe** (`types.ts`'s `HeightFieldCapture`) -- NOT a `SceneObject`,
not rendered in the viewport at all, same category as `CameraBookmark`/`SceneProjector`/
`LightSetting`. Direct ask: "bundle the height field logic... create new height field as an
action. that would consist of a viewpoint and would have all objects automatically added to it. and
it would have for each shape (or group) the option to say that with which shapes they shall blend."

- **Membership is implicit** -- every visible scene object participates automatically, no manual
  add/remove list. This is also what makes locality work correctly for free: at any given pixel,
  only objects whose footprint actually covers that pixel exist to blend against at all, so an
  object on the far side of the scene simply has no data to spuriously blend with, regardless of
  what its raw distance value might coincidentally be.
- **Blend graph unchanged in spirit from the old SDF-blend design**, just relocated: per-object (or
  per-group) directed `blendsWith`-style edges (`HeightFieldBlendEdge`: `targetId`, `width`,
  `symmetric`), `propagation: 'transitive' | 'direct'` -- same semantics as the old
  `computeSdfBlendClusters` graph walk (a member's own edges always apply; a `'direct'` member is a
  one-way relay barrier). Kept on the `HeightFieldCapture`, NOT on the scene object itself, since the
  same object could need different blend behavior in a second capture from a different viewpoint.
- **`symmetric` (default true)**: direct ask -- "an option that is by default on for each shape that
  say blend symmetrically... A should blend with B then B should blend with A [by default]... the
  user should also be able to uncheck that... blend A with B but not B with A." When false: blend
  THIS shape into the target, but leave the target's own silhouette untouched -- a one-sided
  fillet/chamfer, NOT a naive switch between `smin` and the raw target value (that leaves a visible
  crease exactly at the switchover, since standard `smin`'s value at the crossover point is never
  exactly equal to either raw input). A true asymmetric blend needs the rounding correction itself to
  fade smoothly to zero on the preserved side -- **NOT YET IMPLEMENTED** in the (also not yet
  implemented) capture algorithm; the data model carries the flag, the math to honor it doesn't
  exist yet.
- **Shortcuts** (direct ask: "a shortcut dont blend and blend with all... for each shape... and for
  all shapes"): per-object "Blend with all" / "Don't blend" buttons, plus scene-wide "Blend all" /
  "Don't blend (all)" buttons that apply to every object in the capture at once.
- **Viewpoint is ORTHOGRAPHIC, not perspective** -- direct question caught live: a perspective
  camera's ray to a flat plane's edge is genuinely longer than its ray to the center point directly
  below it, so naively using raw ray-distance as "height" bakes in a false dome/bulge from pure
  camera geometry, nothing to do with the actual scene. Orthographic rays are parallel, so ray-length
  already equals true elevation with no correction needed. Orthographic also preserves lateral
  scale consistently regardless of depth (a grid cell always represents the same real-world
  distance), which perspective would not -- both problems, same fix. **Important, separate note for
  future camera/anaglyph work**: orthographic is the WRONG choice for stereo/anaglyph rendering,
  for the opposite reason -- stereo depth perception depends entirely on parallax (near objects
  shifting more than far ones when the eye moves sideways), which requires CONVERGING (perspective)
  rays; orthographic's parallel rays produce zero differential shift with viewpoint translation, so
  an orthographic "stereo pair" would show no depth cue at all. These are two different camera setups
  for two different purposes, not one shared piece of infrastructure.
- **Backside/occluded geometry is never captured** -- confirmed as acceptable, explicit scope
  ("no we dont care about the backside of the object"): a height field can only ever describe what's
  visible from its one viewpoint, matching how a real photograph from one viewpoint would look too.

### Built and verified live: the actual capture algorithm

- **Per-object depth-peel raycasting** (`Scene/HeightFieldCaptureHandler.tsx`): for each visible
  primitive/mesh/csg object, casts one ORTHOGONAL ray per grid cell (parallel rays sharing the
  viewpoint's `direction`) and records the nearest hit's distance as that object's own independent
  height at that cell -- `NaN` where the object has no surface there, not 0, so "no data" stays
  distinguishable from "a real zero-height hit" all the way through compositing.
- **Blend-graph compositing** (`heightFieldClusters.ts` -- the same graph-walk algorithm the old
  `computeSdfBlendClusters` used, generalized to plain object-id strings; `heightFieldCompositor.ts`):
  per cell, only objects with a REAL (non-NaN) height there enter the fold at all -- this is the
  concrete mechanism that makes locality fall out for free, exactly as designed above. Same-cluster
  objects combine via a smooth-max (height's own "closer to camera = bigger value" convention,
  the mirror of an SDF's smooth-MIN); different clusters (or no edge at all) combine via a hard
  `Math.max` -- a real sharp seam. An empty cell (no object present at all) is height 0.
  Verified both algorithmically (a standalone script covering non-overlapping objects, hard-max at
  an undeclared overlap, a real smooth bulge exceeding both raw heights at a declared-blend overlap,
  and the empty-cell-is-zero default) and live.
- **A real, working backend extension, not a dead end**: direct ask ("does the backend/model
  support a raw grid... go with option 1") -- `GridHeight` (`height_layer.py`), a new
  bilinearly-interpolated `HeightFunction` alongside `ConstantHeight`/`DomeHeight`/etc., registered
  in `height_fn_from_dict` under `kind: 'grid'`. A captured grid flows through as an ordinary
  `kind: 'custom'` `HeightLayer` -- footprint containment, `base_height`, masking, transforms, the
  full existing compositing pipeline all apply to it unchanged, because from the model's own
  perspective it's just another height function, not a parallel system. Verified with dedicated
  backend tests (exact-grid-point lookup, bilinear interpolation, origin/cellSize offset, outside-
  bounds-is-zero, vectorized evaluation, and a full custom-spec round-trip) and a direct live
  request against a running server.
- **A real, working 3D-to-2D bridge, found broken and then fixed BEFORE shipping**: the first
  version pushed a captured grid directly into `heightLayerRegistry` -- caught live as a real bug
  before calling it done: that registry is a one-way, WHOLESALE-overwritten mirror of the 2D
  editor's own layer list (published by `useHeightLayerRegistryPublish.ts` every time the 2D
  editor's real layers change), so anything pushed into it from the 3D editor would simply vanish
  the instant the 2D editor's own publish effect next ran -- it was never part of the 2D editor's
  actual, persisted layer state. Fixed with a new, separate, correctly-directioned one-way registry
  (`capturedHeightFieldRegistry.ts`, 3D -> 2D, entries APPENDED not wholesale-replaced) plus an
  explicit-pull import action on the 2D side (`AddHeightLayerPanel`'s "Import from 3D Editor"
  dropdown, `makeGridLayerDraft` + a new dedicated `requestAddPrebuiltLayer` request path,
  deliberately separate from the existing preset/custom click-to-place flow rather than
  overloading it) -- the same one-way, explicit-PULL convention (not an auto-sync) the existing
  reverse "Import Height Map" (3D reading a 2D layer) flow already established. Once imported, the
  layer is fully real, persisted, editable 2D-editor state -- re-capturing and re-importing creates
  a new layer, it doesn't try to keep anything in sync.
- **Verified live end to end** (Playwright, zero console errors both times): insert a primitive,
  create a Height Field, Capture, confirm the capture appears; separately, capture then a real
  client-side navigation (a Link click, matching how a real user's SPA session behaves -- an
  in-memory zustand registry does NOT survive a `page.goto()`/full page reload, only a client-side
  route transition) to the 2D editor, create a Height Map layer, open its Add Shape panel, Import
  the capture, confirm it lands as a real layer in the Layers panel. Also caught and fixed two pure
  environment/tooling problems along the way, not app bugs: two stale/duplicate Flask processes
  left over from earlier in the session were both bound in a way that made curl/Playwright hit an
  OLD pre-fix build of the backend even after editing it (Flask has no autoreload here -- restarting
  it after a backend edit is required, and this session needed BOTH killing every stray process AND
  a `__pycache__` clear to get a truly clean instance); and an initial direct `python api.py`
  invocation failed outright with `ModuleNotFoundError` because the app's absolute imports
  (`from api.py_patterns...`) require launching via the documented `flask --app api run` command
  from the `api/` directory, not running the script file directly.

### Not yet built

- **`symmetric: false` (one-sided blend)** -- covered above, data model only.
- **Group-as-one-blend-unit in the actual capture** -- a `HeightFieldObjectBlendConfig` entry keyed
  by a `GroupObject` id is accepted by the data model/panel, but `HeightFieldCaptureHandler` doesn't
  yet raycast a group as one combined unit; a group's children just participate individually today.
- **N-ary smooth-max order-independence** -- same accepted simplification the old SDF-blend design
  had for 3+ mutually-blending members, carried over unchanged (see `heightFieldCompositor.ts`'s own
  doc comment).
- Everything already listed under "Known, real limitation" below (conformal/equal-area/gore
  control, the swirl/twirl effect) and the deferred camera/anaglyph work.

### Known, real limitation: this can't do adjustable conformal / equal-area / gore-segmented projection

Long discussion, concrete conclusion: the height-field warp (`(x,y) -> (x, y, height(x,y))`, a
"Monge patch") has exactly ONE fixed distortion character, entirely determined by surface slope --
there's no dial to turn it toward preserving angles (conformal) or area (equal-area), and gore
segmentation (cutting a surface into multiple flat "orange peel" pieces with seams) is structurally
incompatible with a height field at all (one elevation value per (x,y), no concept of multiple
charts/seams). For a sphere specifically, the current approach is mathematically identical to the
classic cartographic **orthographic azimuthal projection** -- neither conformal (that's
stereographic) nor equal-area (that's Lambert azimuthal equal-area), and in fact one of the WORST
of the three for area fidelity (distortion reaches a literal singularity at the silhouette edge).
Swapping the height-to-radius formula to the stereographic or Lambert-equal-area one is a tractable
fix FOR RADIALLY-SYMMETRIC SHAPES specifically, not a general-arbitrary-mesh solution. **Explicitly
parked, not decided**: "Ok then I dont care for now about equal area."

### Known, real limitation: the height-based warp cannot reproduce a "swirl" pattern illusion

Also discussed at length against a reference image (repeating lens/bulge illusions in a grid
pattern): the general curving/bowing of pattern lines over a 3D bump IS a free, automatic
consequence of perspective-projecting a real 3D bump from an oblique (non-nadir) viewpoint -- no
special filter needed, standard 3D-graphics behavior (any wireframe terrain plot viewed at an angle
shows this). But a true ROTATIONAL swirl (the compression direction itself appearing to spin around
the bump, not just bow toward/away from it) does NOT fall out of plain perspective projection of an
untwisted, plain round bump -- it requires either an actually-twisted 3D surface, or a deliberately
added, separate 2D "twirl" transform layered on top. Not scoped/built; noted here so a future
"why doesn't this look as swirly as the reference" question isn't mistaken for a bug.

---

## Historical: the abandoned live-3D SDF raymarch approach

Design record for a from-scratch discussion (session log, not reproduced here) that started from
"is our height-map system the right foundation for warping patterns via a 3D scene, anaglyphs, and
freely-modelled 3D shapes?" and converged on a different, larger direction than the height-map
system alone. This doc captures where that discussion landed. `ROADMAP_HEIGHTMAPS.md` and
`ROADMAP_PATTERN_PROJECTION.md` stay as their own separate references -- this doc is specifically
about the new "shapes blend into each other" 3D-modelling piece and how it fits with those.

## The actual end goal, restated

Warp a 2D pattern based on a 3D scene -- but the 3D scene itself needs to support:
- Freely modelling shapes (already served by primitives/CSG in the existing 3D Editor).
- Choosing, per shape, whether it keeps a **sharp boundary** against another shape or **blends**
  smoothly into it (a soft, continuous transition -- "the user would be able to define where the
  transition zone should start and end").
- **Groups** of shapes, each group getting its own independently-warped 2D pattern.
- Eventually, a camera/viewpoint step, importantly including generating **anaglyphs** (stereo
  red/cyan pairs) -- which needs the SCENE to be real and renderable from two camera positions
  (see "Why not just shift a 2D depth map" below), not just a captured height field.

The height-map system (`ROADMAP_HEIGHTMAPS.md`) stays as-is and keeps its own job: it's the format
the finished 3D scene gets CAPTURED INTO (one ray per grid point from a chosen viewpoint) once
you're ready to hand a flattened 2.5D result off to the pattern-warp pipeline. It is not the
authoring environment for the "freely model + blend + group" scene itself.

## Why not just shift a 2D depth map for anaglyphs (disocclusion)

A depth-image-based-rendering (DIBR) approach -- shift each pixel horizontally by an amount
proportional to its own height, once per eye -- is a real, simpler technique, and works for
subtle/small-baseline parallax. But it has a fundamental limitation: **disocclusion**. Shifting
pixels by depth reveals regions that would become newly visible from the shifted viewpoint -- areas
"behind" a bulge that the single flat source image/height-map never captured any information about.
A DIBR shift just leaves a gap (or crude stretched/inpainted guess) there. A REAL 3D scene rendered
from two actual camera positions doesn't have this problem -- the second camera can correctly render
whatever geometry is actually there, since the scene has real volume/backside/behind-object
information, not just one flattened view. Conclusion: anaglyphs with real depth need to render an
actual 3D scene from two viewpoints, not synthesize a stereo pair from one flattened height field.
(The camera/viewpoint step itself is still explicitly deferred -- see the end of this doc.)

## Why the existing mesh + CSG pipeline can't do "blend"

`csgOps.ts`'s boolean union (`three-bvh-csg`) always produces a hard seam -- two mesh triangles
either belong to the result or don't; there's no concept of a soft transition in a triangle-boolean
operation. To get an actual smooth blend between two shapes' surfaces, the shapes need to be
represented differently.

## The technique: signed distance fields (SDF) + raymarching

An SDF represents a shape as a function `f(point) -> distance to the nearest surface` (e.g. a
sphere's SDF is just `length(point - center) - radius`). Two SDFs combine via a **smooth minimum**
(`smin`, Inigo Quilez's polynomial formula -- see `SdfBlendMesh.tsx`) instead of a hard `min` for a
boolean union -- `smin`'s own blend-radius parameter IS "where the transition zone starts and ends"
directly, not something to invent.

Rendering an SDF is done by **raymarching**: for each screen pixel, step along that pixel's view ray
by the CURRENT distance-to-surface (given by the combined SDF) until the distance is ~0 (a hit) or a
max distance is exceeded (a miss). This runs as a per-pixel fragment shader, not a triangle
rasterization -- there is no explicit mesh/vertex list for a blended SDF shape while it's "live".

**This is additive, not a replacement**: only shapes that opt into blending become SDFs; every
existing primitive/CSG/mesh object keeps working exactly as today, unaffected, in the same scene.

**Getting real (x, y, z) back out, not just pixels**: an SDF is the literal, exact mathematical
definition of the surface -- you can find the true surface position at any point by raymarching from
any origin/direction and finding where the distance crosses zero, with no polygon-approximation
error at all (arguably MORE precise than a mesh, which is always some finite triangulation).
Consequences:
- The eventual "capture 3D scene -> height map" step (`ROADMAP_HEIGHTMAPS.md`'s depth-peel design)
  can raymarch straight through SDF-blended regions using the exact same technique already used to
  RENDER them -- no separate extraction step needed just for a height capture.
- If an explicit **mesh** is ever needed (GLB export, or feeding the existing `three-bvh-csg`
  boolean library, which operates on triangles) that DOES need an extra step: marching cubes (a
  standard, solved technique for SDF -> mesh conversion), not attempted yet.

## Built and verified live

- **2-sphere proof of concept**: `SdfBlendMesh.tsx` raymarching a bounding box's BACK faces (the
  standard "raymarch inside a bounding volume" trick). Verified: a genuinely smooth, seamless organic
  blob, correctly lit via a raymarch-estimated normal, zero console errors.
- **Generalized to N members with a real blend graph**: `SdfBlendMember` (types.ts) -- each member
  (sphere/box/mesh) has its own directed `blendsWith` edge list (per-pair width) and a
  `'transitive'`/`'direct'` propagation flag ("for each shape you can list other shapes with which
  to transition" / "in the end we want to be able to choose between the options for each shape").
  `computeSdfBlendClusters` (sdfBlendClusters.ts) walks this graph into blend clusters -- a member's
  own edges always apply regardless of either endpoint's flag, but the walk only relays past a
  member (chasing ITS further edges) if the member being expanded FROM is transitive; a direct
  member is a one-way barrier. A real order-dependency bug here (a naive walk could silently drop an
  edge depending on array processing order) was caught and fixed with an explicit cluster-merge
  step -- verified both algorithmically (a standalone script against the exact bug scenario + a
  4-member transitive/direct barrier case) and live via Playwright.
- **Arbitrary existing scene objects as members** (direct ask: "it has to work with arbitrary 3d
  objects", not just hand-typed sphere/box fields): `meshToSdfBake.ts`'s `bakeMeshToSdfGrid` voxelizes
  any mesh (primitive/CSG result/imported glTF -- anything with real `THREE.BufferGeometry`, using
  `three-mesh-bvh`'s `closestPointToPoint` for the unsigned distance and ray-parity counting for
  inside/outside sign) into a baked signed-distance grid, sampled in the raymarch shader as a
  `sampler3D` (GLSL3) alongside the sphere/box closed-form formulas. `SdfMeshImportHandler.tsx`
  (mirrors `CsgHandler`'s "in-Canvas handler reads the live mesh, store only holds plain data"
  pattern) transforms the source object's geometry into the blend object's own local space before
  baking, so the imported member's position/rotation/scale are captured correctly and baked directly
  into the grid (no separate transform fields needed on a mesh member). `SdfBlendPanel.tsx` gained an
  "Import existing object as a member" picker + button.
  - **Precision is scale-invariant and adjustable** (direct ask, after an early wrong attempt at a
    fixed world-space voxel length -- correctly rejected as the OPPOSITE of scale invariant, since a
    tiny object would then get almost no voxels while a huge one just hits the resolution cap):
    precision is a voxel COUNT along the mesh's own longest bounding-box axis; the actual
    world-space `cellSize` is derived PER OBJECT as `size / targetResolution`, so the same setting
    gives comparable relative detail regardless of the object's absolute size. Persisted per-browser
    like the height-map import resolution setting.
  - Found and fixed a real GLSL portability bug during live verification: WebGL2/GLSL ES 3.00
    disallows even dynamically-uniform sampler-array indexing (stricter than desktop GL) -- a loop
    variable indexing `uMeshTex[i]` failed to compile with "array index for samplers must be
    constant integral expressions." Fixed with an unrolled constant-index dispatch function.
  - Verified live: importing an existing Sphere primitive into a blend group produces a third,
    correctly-positioned blob (visibly coarser/faceted at a deliberately low test resolution, as
    expected for that resolution), zero console errors.

## Bug found and fixed: non-uniformly-scaled imports ("bars") were broken

Direct catch: "i tried to import two shapes into an empty blend - it doesnt work correctly it
should out two bars one horizontally and one vertically." Root cause: the live-editable transform
version described below (now reverted) captured a source object's scale by DECOMPOSING its matrix
and AVERAGING the three axes into one uniform scalar for the shader to use -- for a "bar" (a box
primitive scaled highly non-uniformly, e.g. `[4, 0.3, 0.3]`), averaging destroyed the actual shape
entirely. Fixed by reverting to baking the source's FULL transform (position + rotation + true
per-axis scale) directly into the geometry's own vertex positions via `applyMatrix4` before baking
the SDF grid (`SdfMeshImportHandler.tsx`) -- this is not just simpler, it's more CORRECT for a
non-uniform scale: `applyMatrix4` on real vertices handles anisotropic scale exactly, where the
shader-side reconstruction could only ever approximate it. Also added a defensive NaN/Infinity
clamp in `bakeMeshToSdfGrid` (a degenerate/near-zero-volume source could in principle produce one,
and a stray NaN/Infinity baked into a texture the shader samples every frame is a silent risk).
Live verification of this specific fix was hampered by a genuine Playwright/sandbox tooling
limitation (see "Verification note" below) rather than an app bug -- confirmed via `error-context.md`'s
DOM snapshot that the import completes correctly (new "Imported object..." member appears, `Box 1`
consumed) with zero console errors on every single run, and via a direct WebGL context check
(healthy, correctly sized, NOT lost) that the render pipeline itself is fine.

**Verification note** (read before assuming a future screenshot failure means a real regression):
in this sandboxed session, `page.screenshot()` reliably failed to complete after any SDF Blend
mesh import, even though JS stayed fully responsive, zero console errors were raised, and a direct
`canvas.getContext('webgl2').isContextLost()` check confirmed the WebGL context was healthy and
correctly sized. Bypassing Playwright's screenshot API via `canvas.toDataURL()` (reads the GL
backbuffer directly, no compositor frame needed) returned a valid image, but blank/white --
consistent with three.js's default `preserveDrawingBuffer: false` (the buffer is cleared right
after compositing, before an async JS callback can read it), not a broken render loop. Taken
together, this points to a `page.screenshot()`/compositor capture limitation specific to this
sandbox, not an application defect.

## Built since the above, status mixed -- read carefully (an earlier, now-REVERTED attempt)

- **Multi-mesh (multi-sub-mesh) sources as one member**: `SdfMeshImportHandler` now merges every
  real sub-mesh under the source object (via `three-mesh-bvh`'s `StaticGeometryGenerator`, each
  sub-mesh's own world transform baked in) into ONE geometry before baking -- covers an imported
  glTF/GLB group with several sub-meshes, or a scene `Group` containing several primitives (the
  panel's import picker used to wrongly exclude `Group` objects; fixed). **Verified algorithmically**
  (not live, see below): a standalone script merging two spheres in a `Group`, confirming the merged
  bounding box spans both, and both sphere centers read correctly as "inside" while the gap between
  them reads "outside" -- proves the merge is real, not just one sub-mesh baked twice. A merged
  multi-mesh member is NOT live-editable (`meshEditable: false`) -- see below for why.
- **Live position/rotation/uniform-scale editing for a SINGLE-mesh imported member, without
  re-baking**: `SdfBlendMember` gained `meshRotation`/`meshScale`; the grid is now baked in the
  source mesh's own untransformed space, with position/rotation/scale applied AT SAMPLE TIME in the
  shader (`uMeshInvRotation`/`uMeshScale` uniforms) instead of being baked directly into the grid --
  so dragging these fields in the panel should update the render instantly, no re-bake. Non-uniform
  scale isn't supported (a single scalar, not a per-axis vector -- non-uniform scaling distorts an
  SDF's actual distance values, which breaks both the raymarch step size and the smooth-min blend
  math; a documented simplification). **NOT fully verified live**: the initial import (baking +
  first render) IS verified live (Playwright, zero console errors, correct positioning). Editing a
  transform field AFTERWARD, in this session's sandboxed/software-rendered Playwright browser,
  reliably stalled the render compositor after 1-2 edits (`page.screenshot()` and eventually even
  plain `locator.evaluate()` calls stopped completing) while JS itself stayed fully responsive and
  raised zero console errors or exceptions the whole time -- consistent with a driver/compositor-
  level issue specific to that sandboxed software-GPU browser (re-binding a `sampler3D` array on an
  already-compiled WebGL2 program), not an infinite loop or logic bug in this code. Two targeted
  fixes were tried (a shared dummy texture instead of reallocating one per edit; forcing a full
  `<shaderMaterial>` remount via a `key` on any mesh member's transform fields) -- neither changed
  the failure's timing or shape at all, which itself is a signal this is likely NOT something this
  code controls. **Recommendation: verify this specific interaction (editing an already-imported
  mesh member's position/rotation/scale) manually in a real GPU-accelerated browser before relying
  on it** -- the code is otherwise complete and typechecks cleanly.

## What's NOT built yet

- **N-ary smooth-min order-independence**: more than 2 members blending together in one connected
  component still folds pairwise `smin` in array order -- documented, accepted simplification, not
  perfectly order-independent for 3+ inputs (see `SdfBlendMesh.tsx`'s and `sdfBlendClusters.ts`'s own
  doc comments). Worth a real look at IQ's N-ary formulations if this becomes visibly wrong.
- **Groups for independent per-group pattern warping**: confirmed to be a SEPARATE mechanism from
  blend-partners -- "the purpose is to have separate patterns on the groups," membership is just
  "defined by the shapes belonging to it" (plain explicit set, not spatial/rule-based, not tied to
  blend-graph connectivity). Not started.
- **Camera/viewpoint + anaglyph**: explicitly deferred by direct request ("you can ignore that for
  now, just keep it in the back of your head. In any case we have to define a point of view") --
  not scoped further yet, but the disocclusion reasoning above already establishes it needs a real
  rendered scene, not a depth-shifted flat image.
- **3D scene -> Height Map capture bridge**: the eventual "capture 3D scene (including SDF-blended
  regions) as a Height Map Layer" step from `ROADMAP_HEIGHTMAPS.md`'s depth-peel design -- not
  started; the SDF work above makes it straightforward once tackled (raymarch the same combined SDF
  used for rendering, from the capture viewpoint, instead of a separate extraction step).
- **Re-bake-at-a-different-resolution for an already-imported member**: no button for this yet --
  delete and re-import at the new precision instead.
- **Live editing for a MULTI-mesh imported member specifically**: covered above (built, but
  intentionally non-editable -- `meshEditable: false` -- since a merged multi-sub-mesh grid has no
  single clean local space left to apply one position/rotation/scale on top of). Live editing for a
  single-mesh member is built but not fully live-verified -- also covered above.
