# ROADMAP_R3F — 3D Object & Scene Editor (react-three-fiber)

Roadmap for the `/3d-editor` page (`P_3DEditor.tsx`, nav link before "Services"). Goal: a 3D
object/scene editor where the user can insert, create, and modify 3D objects, arrange them, project
2D vector graphics from the app's existing shape layers onto them, add materials and lighting, and
change perspective/camera. Consolidates the former `ROADMAP_3D.md` (heightmap-brush brainstorm,
kept below as the "Terrain" section) — that file is now folded in here and can be deleted.

Once an item is done, remove its row here; describe finished work in `CHANGELOG.md` instead, same
convention as `ROADMAP.md`.

## Decisions made so far
- The 3D editor's state is a **separate store**, independent of `editorStore.ts` — 3D transform
  undo/redo (continuous drag vs. discrete insert) is different enough from the 2D shape editor's
  undo model that sharing a stack would be awkward. Not ruled out that the two pages exchange data
  later (e.g. "send this 2D pattern layer to the 3D editor to project"), but the underlying stores
  stay independent.
- Build on `three` + `@react-three/fiber` + `@react-three/drei` rather than embedding a standalone
  editor (three.js editor, Spline, etc.) — those aren't meant to embed into an existing React app's
  state model. See "Out-of-the-box audit" below for exactly what drei covers vs. what's custom.
- Surface projection must work on curved surfaces (spheres), not just flat/terrain-like ones — so
  the general projection mechanism is **raycast-based**: cast each vector point from a projection
  origin/direction onto the target mesh, take the hit point + surface normal, then either bake into
  a UV-mapped texture or place displaced geometry there. This generalizes to sphere/box/cylinder/
  arbitrary mesh. The heightmap-brush ("Terrain") idea below still exists, but only as one specific
  object type that happens to also use this projection mechanism — it is not itself the general
  mechanism.
- Sequencing: basic scene editor (insert/arrange/materials/lighting/camera) first; vector-layer
  projection is a later phase once the mechanic is validated on the basic scene.

## Out-of-the-box audit
**Covered by three.js/drei, minimal custom code:**
- Primitives — built into three.js: box/sphere/cylinder/cone/torus/plane, plus (added later)
  torus knot/capsule/ring/circle/tetrahedron/octahedron/dodecahedron/icosahedron.
- Transform gizmos (`TransformControls`), orbit/fixed cameras (`OrbitControls`), light helpers
  (`useHelper`), environment/HDRI lighting (`Environment`) — all `@react-three/drei`.
- Mesh import — `useGLTF`/`useLoader` (drei) loads glTF/GLB/OBJ from a URL or uploaded blob.
- Free/CC0 asset sources to point the loader at: Poly Haven (models/HDRIs/textures, CC0), Kenney
  assets (CC0), glTF Sample Models repo. Sketchfab has more but mixed licensing — check per model.
- Basic material property panel — ended up hand-rolled with plain `react-bootstrap` controls
  (`Form.Control type="color"`, `Form.Range`) instead of `leva`, to match this page's own UI
  conventions rather than mixing in a floating leva-styled panel; `leva` was installed then
  uninstalled once unused.

**Not off-the-shelf, needs real building:**
- Scene-graph/hierarchy panel (tree list, select/rename/reparent) — the standalone three.js editor
  has one but it's vanilla JS/DOM, not extractable into an R3F app.
- Object CRUD UI (insert menu, duplicate, delete, arrange) — glue code specific to this app's data
  model.
- The vector-projection/draping mechanic — no library does this.

## Basic scene editor — DONE (first pass)
Built under `react-with-flask/src/components/P_3DEditor/`, composed in `P_3DEditor.tsx`. Own
Zustand store (`store/scene3DStore.ts`) per the "separate store" decision above, with
snapshot-based undo/redo (`past`/`future` arrays of full object+light state — simple and correct at
this scene size; revisit only if scenes get large enough for it to matter).

- [x] Object insert (primitives: box/sphere/cylinder/cone/torus/plane; imported glTF/GLB meshes via
  file picker, loaded through drei's `useGLTF`), select, duplicate, delete.
- [x] Transform gizmos (move/rotate/scale) via `TransformControls`, plus a numeric X/Y/Z panel
  (`Panels/TransformNumericPanel.tsx`) for precise entry — pulled forward from the "missing
  features" list as a cheap, high-value addition.
- [x] Scene-graph/hierarchy panel (`Panels/HierarchyPanel.tsx`) — select/rename (double-click)/
  delete/duplicate/toggle-visibility, plus **object grouping/parenting** (`Panels/HierarchyPanel.tsx`'s
  per-row group dropdown + `Scene/SceneObjectTree.tsx`'s recursive renderer, real nested `<group>`s
  so child transforms are relative to their parent, not just a flat UI grouping) — pulled forward
  from the "missing features" list per explicit request.
- [x] Materials: `MeshStandardMaterial` with color/roughness/metalness, plus **texture upload**
  (`Panels/MaterialPanel.tsx` — an uploaded image becomes the color map, replacing flat color) —
  also pulled forward per explicit request. Imported meshes keep their own file materials for now
  (editing those isn't wired up yet).
- [x] Lighting: ambient + directional by default, add point/directional/ambient lights, edit
  color/intensity, light helpers shown while selected (`Scene/SceneLights.tsx`).
- [x] Camera/perspective: orbit mode plus Front/Top/Side presets, "Focus Selected"/"Reset View"
  panning (`Scene/CameraRig.tsx`, `Scene/FocusHandler.tsx`) — the fit-to-view item pulled forward
  from the "missing features" list.
- [x] Delete/duplicate + keyboard shortcuts (Del/Backspace, Ctrl/Cmd+D, Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z
  or Ctrl/Cmd+Y) — `useSceneKeyboardShortcuts.ts`, skipped while a form field has focus.
- [x] Live-verified via a throwaway Playwright probe (deleted after use, per this repo's convention):
  insert a box, add a group, reselect/edit material+transform, switch camera presets, undo — no
  console/page errors. One real bug caught and fixed this way: `ListGroup.Item action` renders as a
  `<button>` by default, and nesting `<Button>`/`<Form.Select>` inside it (hierarchy row actions) is
  invalid HTML nesting — fixed with `as="div"` on both `ListGroup.Item` usages in
  `HierarchyPanel.tsx`.

**Shared input styling with the rest of the app**: `components/ColorSwatchPicker.tsx` is a new
top-level shared component (the swatch-button + popover shell) factored out of
`P_Shapes/InputFields/ColorPicker.tsx` — that file now renders `ColorSwatchPicker` internally and
adds the project color palette on top via `topRowExtra`/`children` render props, with zero API
change for its 7 existing callers. The 3D editor's `MaterialPanel.tsx`/`LightingPanel.tsx` use
`ColorSwatchPicker` directly (no palette — kept independent of `useEditorStore` per the "separate
store" decision above; a read-only palette reuse might be worth revisiting later, but wasn't done
here). Live-verified both sides still work via a throwaway Playwright probe. **Not done**:
`SmartShape/ParameterRenderer.tsx`'s `NumericInput`/`TooltipLabel` (also flagged in this app as
reusable) were left where they are — extracting them out of that large, load-bearing file risked
subtly breaking `SmartShapeForm.tsx`/`LatticeElementForm.tsx` for a smaller payoff than the color
picker had; `TransformNumericPanel.tsx` still uses plain `Form.Control type="number"`. Worth
revisiting if it's still bothering you stylistically.

**Explicitly deferred, not yet built** (see "Still missing" below for the numbered list this was
scoped against): copy/paste (duplicate exists, clipboard doesn't), snap-to-grid, environment/HDRI
background, glTF/screenshot export, wireframe toggle, shadow quality controls, editing materials on
imported meshes.

**Checked and ruled out**: none of the three inspiration repos (Triplex, react-three-editor,
ShadowEditor — see the earlier discussion) have a "browse free 3D models from a website" feature to
copy; all three are local-file-upload only. If a Poly Haven/Sketchfab-style asset browser is still
wanted, it would be new custom work (an API-browsing panel), not something borrowed from prior art.

## Still missing (from the basic editor's own scoping pass, numbered for reference)
1. ~~Numeric transform inputs~~ — done.
2. ~~Save/load persistence~~ — done, localStorage-only (see "Persistence" below, not a full backend/DB flow).
3. ~~Texture mapping on materials~~ — done, primitives only (not imported meshes).
4. ~~Multi-object selection~~ — done (see "Multi-select" below).
5. ~~Object grouping/parenting~~ — done.
6. ~~Copy/paste~~ — done (Ctrl+C/Ctrl+V + hierarchy panel buttons; see "Copy/paste" below).
7. ~~Snap-to-grid~~ — done (see "Viewport toolbar" below).
8. ~~Fit-to-view / focus-on-selection~~ — done ("Focus Selected"/"Reset View").
9. ~~Background/environment~~ — done, drei `<Environment preset>` (see "Viewport toolbar" below).
10. ~~Export~~ — done, glTF (.glb) + screenshot (.png) (see "Export" below).
11. ~~Wireframe/solid toggle~~ — done (see "Viewport toolbar" below).
12. ~~Hierarchy drag-to-reorder/drag-to-reparent~~ — done, see CHANGELOG.
13. ~~Shadow quality/toggle controls~~ — done, Off/Low/Medium/High (see "Viewport toolbar" below).
14. ~~Selection highlight~~ — done (see "Selection highlight" below).

## Copy/paste
`copySelection`/`pasteClipboard` (store) hold a deep-cloned snapshot in a `clipboard: SceneObject[]`
field (module state, not `localStorage` -- doesn't survive a reload, matching how OS clipboards for
app-internal data usually work). Paste always drops the copied object's `parentId` (the source
group may no longer exist, or may not be where the user wants the paste to land) and appends
"copy" to the name, same convention as `duplicateObjects`. Wired to Ctrl/Cmd+C/V
(`useSceneKeyboardShortcuts.ts`) and to Copy/Paste buttons in `HierarchyPanel.tsx`'s bulk-action
bar. **Live-testing catch**: the first pass of `pasteClipboard` forgot the `${name} copy` suffix
`duplicateObjects` already has, so a pasted object was indistinguishable from the original in the
hierarchy list — caught by a throwaway Playwright probe asserting the renamed text, fixed to match.

## Viewport toolbar
New `Panels/ViewportToolbar.tsx`, a second toolbar row under the camera/undo row in `P_3DEditor.tsx`:
- **Snap** toggle + grid-size dropdown (0.1/0.25/0.5/1.0) — passed as `translationSnap` (and, for
  single-object drags, `rotationSnap`/`scaleSnap` at fixed 15°/0.1 steps) to `TransformControls` via
  `TransformGizmo.tsx`/`MultiTransformGizmo.tsx`.
- **Wireframe** toggle — plain `wireframe` prop on every primitive's `MeshStandardMaterial`
  (`ObjectMesh.tsx`); not applied to imported glTF meshes (their own materials aren't touched, same
  scope limit as the existing "materials on imported meshes" gap).
- **Shadows** dropdown (Off/Low/Medium/High) — drives `Canvas`'s `shadows` prop and each
  directional/point light's `shadow-mapSize` (512/1024/2048) in `SceneLights.tsx`.
- **Environment** dropdown — drei's `<Environment preset background />` (`SceneCanvas.tsx`), one of
  its bundled HDRI presets (city/sunset/dawn/night/warehouse/forest/apartment/studio/park/lobby) or
  "None" for the plain scene background. **Caveat**: drei fetches these presets from Poly Haven at
  runtime — needs network access; this app already assumed that for the CC0-asset-library note
  elsewhere in this doc, so not a new constraint, but worth knowing if ever run fully offline.

## Export
`Scene/ExportHandler.tsx` lives inside the `<Canvas>` (needs `useThree` for the live `scene`/`gl`)
and reacts to two request-id counters the toolbar's Export dropdown bumps (`requestExportGltf`/
`requestExportScreenshot` in the store) — same "counter as a fire-once trigger" pattern already
used for `FocusHandler`/`CameraRig`. glTF export uses three's own `GLTFExporter`
(`three/examples/jsm/exporters/GLTFExporter.js`, bundled with the installed `three` package) in
binary mode, producing a downloadable `.glb`. Screenshot export reads `gl.domElement.toBlob(...)`
into a downloadable `.png`. Both trigger a real browser download (temporary `<a download>` + object
URL, revoked after) — this is the live app, not a sandboxed Artifact, so that download mechanism
works normally here.

## Persistence (localStorage, not backend/DB)
`persistence.ts`'s `saveSceneToLocalStorage`/`loadSceneFromLocalStorage`, wired to Save/Load buttons
in `P_3DEditor.tsx`'s toolbar. Deliberately NOT the full `useProjectPersistence.ts`-style backend/DB
flow the 2D editor has — kept to `localStorage` since that was cheap and the 3D editor's own store
independence didn't call for a backend round-trip yet. One real wrinkle handled: uploaded
mesh/texture files become `blob:` object URLs (`URL.createObjectURL`), which only live for the
current page session — saving converts any `blob:` URL to a `data:` URL (base64, via
`FileReader`) so an imported glTF/texture actually survives a reload, not just the primitive-only
case. Caveat: `data:` URLs bloat `localStorage` fast for large assets; fine at this app's current
scale, revisit (e.g. actual file storage) if that becomes a real constraint. `loadSceneData` (store
action) resets undo/redo history on load, matching how opening a project resets state elsewhere in
this app.

## Multi-select
Ctrl/Cmd/Shift-click (viewport or hierarchy panel) toggles an object into/out of
`selectedObjectIds` (the store's source of truth; `selectedObjectId` stays in sync as "last
clicked" for single-object panels). Dragging with 2+ objects selected uses
`Scene/MultiTransformGizmo.tsx`: an invisible proxy group at the selection's centroid carries the
gizmo (translate-only — rotate/scale have no single obvious pivot for a multi-selection, so those
modes are simply not offered while multi-selected), and moving it applies the same position delta
to every selected object. **Known limitation, intentionally scoped out**: the delta is applied in
each object's own local space, not true world space — correct for the common case of selecting
top-level (non-parented) objects together, only an approximation if a selected object sits under a
rotated/scaled group ancestor. Bulk delete/duplicate (hierarchy panel's toolbar + Del/Ctrl+D) and a
bulk "set color for all" (Material panel) also work across the full selection.

## Selection highlight
`Scene/ObjectMesh.tsx` renders drei's `<Outlines>` on a selected primitive/CSG-result mesh (orange,
constant on-screen width). **Not done for imported glTF meshes** — `Outlines` clones a single
mesh's own geometry, and a glTF import is typically a multi-mesh group; skipped for this pass
rather than building the per-child-mesh traversal needed to outline a whole imported model. The
`TransformControls` gizmo is still visible feedback for a selected mesh object in the meantime.

**Live-testing catch (reported by you, not caught by the earlier Playwright probe — it never
asserted visual size)**: drei's `screenspace` prop on `Outlines` is misleadingly named.
`screenspace={true}` offsets each vertex by `thickness` in LOCAL geometry units along its normal —
at `thickness={3}` on a ~0.6-unit-radius primitive, that's roughly a 5x-radius outward push per
side, rendering as a giant halo instead of a thin outline (exactly "10x bigger than the shape").
`screenspace={false}` is actually the mode that normalizes by clip-space/canvas size for a constant
pixel width regardless of object scale or camera distance — the one that actually behaves like a
normal selection outline. Fixed: `screenspace={false}`, `thickness={2}`.

## History cap
`store/scene3DStore.ts`'s `pushHistoryCapped`: after every `commitHistory`, drops the oldest `past`
entries while the stack's total `JSON.stringify` byte estimate exceeds `MAX_HISTORY_BYTES` (8MB),
but never below `MIN_HISTORY_ENTRIES` (2) even if a single snapshot alone blows the budget. Applied
to `past` only (the future/redo stack is naturally bounded by what's actually been undone). Byte
estimate is `string.length` on the JSON, which under-counts true UTF-16 memory by roughly half for
this data (mostly ASCII field names/hex colors/numbers) — a soft, cheap budget, not a precise one;
fine for its purpose here.

## Boolean/CSG mesh operations — DONE (primitives + prior CSG results only)
The 3D equivalent of the 2D app's shape merge/union (`useShapeBooleanOps.ts`'s
`merge_shapes`/`union_shapes`/`substract_shapes`): union, subtract, intersect between meshes.
Built on `three-bvh-csg` (the current best-maintained CSG library for three.js — three.js has no
native support; the older `three-csg-ts` also exists but isn't as active).

- `csgOps.ts`'s `evaluateCsgOperation(meshA, meshB, operation)` wraps two live meshes' geometry +
  `matrixWorld` into `three-bvh-csg` `Brush`es and runs `Evaluator.evaluate(...)`, returning a
  plain-array `CsgGeometryData` snapshot (`types.ts`) rather than a live `THREE.BufferGeometry` —
  keeps a boolean-op result JSON-serializable (survives `localStorage` persistence directly, no
  `blob:`-URL conversion needed the way imported meshes/textures do) and store-friendly (no
  Object3D leaking into Zustand state).
- New `csg` object kind (`types.ts`/`store/scene3DStore.ts`): `resolveCsgOperation` removes the two
  source objects and adds the result as a new top-level object with an identity transform, since
  the result's vertex positions are already baked in world space at evaluation time.
- `Scene/CsgHandler.tsx` lives inside `<Canvas>` (needs the live `objectRefs` map, which only
  `SceneCanvas.tsx` has) and does the actual `evaluateCsgOperation` call, triggered by
  `requestCsgOperation` — same "request object consumed by an in-Canvas handler" pattern as
  `ExportHandler`/`FocusHandler`.
- `Panels/BooleanOpsPanel.tsx` shows Union/Subtract/Intersect buttons whenever exactly two eligible
  objects are selected.
- `Scene/ObjectMesh.tsx`'s `CsgGeometry` rebuilds a real `THREE.BufferGeometry` from the stored
  plain arrays at render time (`useMemo`, keyed on object id since a CSG result's geometry is
  static once created — never mutated in place).

**Scope limit, deliberate**: only ordinary single-mesh solids (primitives and earlier CSG results)
are eligible sources — `CsgHandler` requires both refs to be an actual `THREE.Mesh` instance, so
imported glTF groups (usually multiple meshes) and empty `group` containers are rejected with a
console error rather than silently doing the wrong thing. Extending to glTF imports would need
merging each child mesh's geometry (with its own local transform baked in) into one before handing
it to the evaluator — real follow-up work, not done here.

**Live-testing catches** (two real bugs, both fixed before landing):
1. The first version of the "trigger" counter (`pendingCsgRequest: {requestId, operation, ids} | null`)
   computed `requestId` relative to the *current* pending request, which gets reset to `null` once
   resolved — so a second real operation's `requestId` came out identical to the first one
   `CsgHandler` had already handled, and got silently skipped (no error, just nothing happened).
   Fixed by splitting into a monotonic `csgRequestId` counter that's never reset, plus a separate
   `csgRequestPayload` that can be freely replaced/stale between requests — same shape as
   `exportGltfRequestId`, which never had this problem because it was already a plain incrementing
   number rather than bundled inside a nullable object.
2. `resolveCsgOperation`'s result naming counted *all current* `csg`-kind objects to number the
   result ("Boolean Result N") before removing the two sources — when one source was itself a
   prior CSG result (chaining a second boolean op onto an earlier one), the count included the
   object about to be deleted, so the new result was silently given the exact same name as the one
   it replaced. Fixed by excluding `sourceIds` from the count. (Numbering is still "count of
   current survivors," same convention as primitive naming elsewhere in this app — not a globally
   unique ever-incrementing serial, so a name CAN be reused later once nothing holds it; that's
   consistent with the rest of the app, not a new gap.)

Both were caught by a throwaway Playwright probe chaining Union → Subtract → Intersect (deleted
after use, per this repo's convention) — neither surfaced as a console error or crash, just "the
button did nothing" / "the wrong object disappeared," which is exactly the kind of silent failure
this app's "live-test everything" convention exists to catch.

## Bounding-box corner/edge scale handles (mentioned, optional alternative to the gizmo)
`TransformControls`' scale mode (already built) matches the Blender/Maya/Unity/Unreal convention —
axis handles + a center handle for uniform scale. Dragging a bounding-box corner/edge directly to
resize is a different, more approachable convention from simplified/creative tools (Figma 3D,
Spline, Canva). Not a gap in the gizmo-based approach already built, just a possible additional/
friendlier alternative on top — flagged, not scheduled.

## Vector-layer projection (phase 2, after the basic editor works)
- Raycast-based projection (see "Decisions made so far"): project each point of a selected vector
  layer onto a target mesh's surface along a chosen direction, using the hit point + normal.
- Decide bake target: UV-mapped texture (`Decal` from drei, cheap, works well on flat-ish faces) vs.
  actual displaced/draped geometry (more faithful "wrap a pattern around a shape," more custom math)
  — per the earlier discussion, texture-bake is the simpler starting point; geometry draping is the
  more ambitious version. Revisit once the basic editor is up.
- ❓ open question: what's the actual output of this feature — a static 3D preview render, a
  modified pattern export that accounts for the projection, or both? Not decided yet.

## Terrain (optional object type — the original heightmap-brush idea)
2D heightmap sculpting for a "terrain" object specifically (not the general projection mechanism —
see "Decisions made so far"). Only relevant for flat-ish/terrain-like surfaces, not spheres/generic
meshes.
- Heightmap data structure: 2D float array + a `PlaneGeometry` (or custom `BufferGeometry`) whose
  vertex Z is driven by it.
- 5 brush alphas: Soft (gaussian falloff), Spherical (`z = sqrt(R^2 - x^2 - y^2)`), Flat/Box
  (hard-edged plateau), Linear Cone, Custom Texture (user-loaded grayscale image / Perlin noise).
- 3 brush modes: Add/Subtract (accumulate), Max/Min (plateau — clamps rather than adds, so a Flat
  brush can carve a level plateau regardless of underlying terrain), Smooth/Blend (local average —
  the "fix mistakes" brush).
- Stamp-along-drag painting: sample pointer position each frame/move event, stamp the current
  brush matrix into the heightmap at that point, re-blend per the active mode, mark the geometry's
  position attribute dirty + recompute normals.
- Original brainstorm concluded: prefer a real 3D library over a lightweight 2D depth-map hack,
  since this app runs locally and isn't weight-constrained. Superseded in spirit by the broader
  raycast-projection decision above, but the brush UX design itself is still the plan for whatever
  "sculpt a terrain" ends up looking like.

## Camera bookmarks, pan mode, texture tiling, global material mode — DONE
- **Camera bookmarks**: `CameraPanel.tsx`'s "Camera Views" dropdown — name + save the current
  camera position/orbit target, click a saved one to jump back to it exactly (not just re-center
  like "Focus Selected"). `Scene/CameraBookmarkHandler.tsx` is the in-Canvas handler (needs the
  live camera + `OrbitControls` target, which the store can't hold) — same request-counter pattern
  as export/CSG. Persists through save/load (`persistence.ts`/`loadSceneData` now thread
  `cameraBookmarks` alongside objects/lights).
- **Pan mode**: a toggle in `ViewportToolbar.tsx` that remaps `OrbitControls`' `mouseButtons` so
  left-drag pans instead of orbits (right-drag still pans either way — `OrbitControls` already
  supported this, just wasn't discoverable). Addresses the "camera feels locked to 0,0,0" report —
  it wasn't actually locked, just not obviously pannable without knowing to right-drag.
  Not fixed here (`docs`-only awareness): the same non-discoverability could still bite users who
  don't find the toggle either; a permanent on-screen "right-drag to pan" hint was considered but
  skipped as clutter for a first pass.
- **Texture tiling**: `MaterialProps.textureScale` (`{x, y}` repeat count), editable in
  `MaterialPanel.tsx` whenever a texture is set. `Scene/ObjectMesh.tsx`'s `TexturedMaterial` clones
  the (drei-cached, URL-keyed) texture before setting `wrapS`/`wrapT`/`repeat` — mutating the
  shared cached instance directly would leak one object's tiling setting onto any other object
  using the same uploaded image.
- **Global vs. individual material mode**: `MaterialPanel.tsx` gained an Individual/Global toggle
  (store: `materialMode`, `globalMaterial`). Global is a RENDER-time override only — switching
  back to Individual restores every object's own stored material untouched, nothing is
  overwritten. `Scene/ObjectMesh.tsx` picks `materialMode === 'global' ? globalMaterial :
  solid.material` right before rendering.

**Real bug found and fixed while testing bookmarks (app-wide, not 3D-editor-specific)**:
`App.tsx`/`P_Shapes.tsx` both side-effect-imported `bootstrap/dist/js/bootstrap.bundle.min.js`
(vanilla Bootstrap JS) alongside `react-bootstrap` components, even though nothing in the app uses
raw `data-bs-*` markup (confirmed via grep — everything goes through react-bootstrap). Vanilla
Bootstrap's own global Escape-key dropdown handler still fires on the DOM markup react-bootstrap's
own `Dropdown` renders and manages independently; in the specific sequence of pressing Escape while
a react-bootstrap `Dropdown` (the new "Camera Views" one) was open, it grabbed a
stale/already-detached element and threw `Cannot read properties of undefined (reading
'parentNode')`, crashing the page. Removed both unnecessary imports — protects every dropdown in
the whole app, not just this one, since the vanilla bundle was pure dead weight to begin with.

## Metalness looks dark instead of shiny — not a bug, PBR behavior explained
Reported while testing materials: cranking `metalness` toward 1 with `Environment` still on "None"
makes a surface look darker/duller, not shinier. This is correct `MeshStandardMaterial`/PBR
behavior, not a rendering bug: metalness removes the diffuse reflection term and relies on
environment/specular reflections instead — with no HDRI environment set, there's nothing for a
metal surface to reflect. Setting `Environment` to a real preset (e.g. Studio/City) makes metalness
behave as expected. No code change; documented here since it's a real point of confusion the
Environment dropdown (already built) already solves.

## Backend `pattern_3d_projection_pipeline.py` — sketch only, not integrated
`api/py_patterns/pattern_3d_projection_pipeline.py` (pre-existing, per `api/CLAUDE.md`'s "standalone,
mostly independent pipelines" note) is a rough draft of a DIFFERENT approach to vector-layer
projection than the raycast-in-three.js plan above: UV-map a pattern onto a mesh, render it with
ID-color encoding via `pyrender`/`trimesh`, then vectorize the render back to Shapely polygons
(`opencv`/`cv2.findContours`). Confirmed with you: it's just an idea sketch, doesn't know about
this app's actual SVG/Shapely shape-layer format, and hasn't been critically reviewed yet — NOT
something to wire up or treat as "Phase 2 already built." Also has a literal syntax error
(`api/py_patterns/pattern_3d_projection_pipeline.py:64`, a stray `th` on its own line inside
`make_extrinsic`) currently sitting in the uncommitted working tree — left alone per your "just a
sketch" framing rather than fixed unprompted. Whether/how this backend approach relates to (or
should replace) the frontend raycast-projection plan above is an open discussion, not decided.

## UV wrap modes, texture offset, and projector decal — DONE
Grew out of clarifying that "projection" meant three genuinely different things:

- **Texture offset**: `MaterialProps.textureOffset` (`{x,y}`), alongside the existing
  `textureScale`. Same shared-texture-mutation guard as scale (cloned per-object in
  `ObjectMesh.tsx`'s `TexturedMaterial`).
- **UV wrap mode** (`MaterialProps.uvProjection`: native/planar/cylindrical/spherical) —
  `uvProjection.ts`'s `applyUvProjection(geometry, mode)` recomputes a geometry's UV attribute from
  its own vertex positions, so e.g. a box can get a spherical (lat-long) wrap instead of its native
  per-face unwrap. Works identically on any primitive or CSG result. Required refactoring
  `ObjectMesh.tsx`'s primitive geometries from JSX intrinsics (`<boxGeometry>`) to imperative
  `THREE.BoxGeometry` etc. construction (`createPrimitiveGeometry`) so the UV override could be
  applied post-construction, memoized on `[primitiveType, uvProjection]`. CSG results now default
  to `uvProjection: 'spherical'` at creation time (`resolveCsgOperation`), since the CSG evaluator
  doesn't reliably produce usable native UVs — this is also why texturing is now offered for CSG
  results too, not just primitives (the original texture-support scope note is now outdated).
- **Projector decal** (the actual "movie theater" mode you originally meant, genuinely different
  from wrapping): `DecalConfig` (image + local position/rotation/scale) on any primitive/CSG
  object, rendered via drei's `<Decal>` (`Scene/ObjectMesh.tsx`'s `ObjectDecal`) — projects an
  image onto whichever part of the surface it actually hits; the far side or anything outside its
  frustum simply doesn't get it, which is the point, not a limitation to work around. Editable in
  `MaterialPanel.tsx`'s new "Projected Image" section (upload + numeric position/rotation/size
  rows). This is the first slice of the "vector-layer projection" Phase 2 idea, done as a
  general-purpose image decal rather than specifically vector-shape-aware yet — projecting an
  actual SVG/vector layer through this same mechanism is the next step, not started.
- Not done: no visual gizmo for placing/aiming the decal (numeric fields only, same as the rest of
  this app's transform panels before a gizmo existed) — dragging a projector interactively would be
  a nice follow-up.

## Project a live 2D shapes layer (not just an uploaded image) — DONE, first slice
The real "project my actual pattern, not a photo" feature, per your clarification. Decided against
DOM-based capture (the app keeps every page mounted but CSS-hidden when inactive, and a hidden
SVG's `getBBox()` returns empty in most browsers — would silently measure nothing whenever the 2D
editor isn't the visible page) in favor of reading the 2D editor's own numeric shape data directly.

- `import2DLayer.ts`'s `renderLayerToCanvas(shapesDict)` rasterizes a layer's shapes to a canvas,
  cropped to the shapes' own bounding box (computed from `shapeInstance.rings`' actual points, not
  the editor's full/infinite canvas plane — per your note). Known limitation: only reads
  `styleOverride.color`/`edgecolor`/`opacity` per shape, not the full color-resolution pipeline
  (group color rules, channel bindings, layer color priority) — a shape whose real color comes from
  one of those falls back to flat gray here.
- **"Stays connected"**: `Scene/ObjectMesh.tsx`'s `Layer2DDecal` subscribes directly to
  `useEditorStore`'s `shapesPerLayer[layerId]` and rebuilds the canvas/texture whenever it changes.
  Draw a new shape on that layer, switch back to the 3D editor, it's just there — no explicit
  re-import/refresh step, since it's a live selector read, not a one-time snapshot.
- **Cross-page layer names without merging the two stores**: layer NAMES live only in
  `useUnifiedLayers.ts`'s local React state inside `P_Shapes.tsx`, not in `useEditorStore` at all.
  Rather than lifting layer metadata into the shared store (raised as an option, you weren't keen
  on mixing the two big states further), added a tiny new one-directional
  `stores/layerNamesRegistry.ts`: `P_Shapes.tsx` publishes `{id, name}` pairs whenever its layer
  list changes; the 3D editor's `MaterialPanel.tsx` "Projected Image" section only ever reads it,
  for the layer picker dropdown. No shared undo/mutation logic between the two stores — this store
  holds names and nothing else.
- `DecalConfig` gained `layerId` (mutually exclusive with the existing `imageUrl` upload path) —
  same position/rotation/scale placement fields as before, just a different image source.

**Not done / explicitly deferred**: this bakes the 2D layer down to a flat raster texture —
genuinely different from a true per-polygon raycast projection (casting each vector point onto the
surface individually, the more ambitious option from the original Phase 2 scoping), which would
stay resolution-independent and could in principle support extracting the projected shapes back out
as 2D polygons afterward. Discussed and deliberately NOT built: since WebGL has no vector-rendering
path onto a 3D surface anyway (drei's `Decal` already does real per-surface projection-frustum
math, not a naive flat paste — the vector-vs-raster distinction only matters for the RESULT
texture's sharpness, not the projection math itself), the raycast approach's real payoff is
specifically the 3D→2D coordinate extraction round-trip, not visual quality. Not worth the
complexity unless that round-trip is an actual goal — revisit if/when it is.

- **`layerResolution`**: `DecalConfig.layerResolution` (default 512), editable via a slider in
  `MaterialPanel.tsx` right under the "Projecting the live..." note, threaded through to
  `renderLayerToCanvas`'s existing `maxDimension` param (already resolution-parameterized, just
  wasn't exposed in the UI before this). Gets you sharper projections on demand without the
  raycast rework above.

## 3D→2D round-trip — CONFIRMED as a real goal, quality over speed
Clarified: the round-trip (project a 2D layer onto a 3D shape, then get the WARPED geometry back as
real 2D polygons) is an actual goal, not just "look good in the 3D preview" — so the raycast/
multi-pass approach below is worth the complexity after all. Also clarified: overlapping/close
polygons in the 3D scene could occlude or edge-blend each other under naive single-pass ID-color
rendering — fixed by a conflict graph + multi-pass rendering (graph-color shapes into passes where
no two conflicting shapes share a pass, same technique VFX pipelines use for object-ID buffers).
Decided: backend replicates the EXISTING orthographic Decal box projection (not a true perspective
point-projector) — matches what the live 3D preview already shows, no surprise mismatch between
preview and round-trip result.

**All four phases DONE** — but B/C ended up collapsed into ONE simpler, better mechanism than
originally scoped (kept here for the reasoning, since it's a real design pivot worth understanding
if this code is touched again):

- **Phase A — mesh + camera bridge.** `api/py_patterns/vector_3d_projection.py` (new, from-scratch
  module — NOT built on `pattern_3d_projection_pipeline.py`, which stays untouched as your own idea
  sketch). `OrthoDecalCamera` replicates drei's `<Decal>` box exactly (position/rotation/scale in
  the target mesh's local space, THREE.Euler 'XYZ'-order rotation, projection along local Z).
  Verified via a real end-to-end run: a live Three.js box mesh exported from the browser, POSTed to
  the actual running Flask backend, correctly reported 72/102 vertices inside a decal box
  positioned to cover exactly the near half of the box. New backend deps installed AND added to
  `setup-py` in `package.json` (not just this session's live venv): `trimesh`, `pyrender`,
  `opencv-python-headless`, `rtree` (trimesh's ray-mesh intersector needs it for its spatial index).
  The throwaway `/api/project-2d-layer/prepare` verification route and its "Test Backend Bridge"
  button were removed once the real pipeline (below) landed.
- **Phases B/C — pivoted from image-based ID-color-rendering + multi-pass occlusion handling to
  DIRECT PER-VERTEX RAYCASTING instead**, once the goal was confirmed as a real coordinate
  round-trip (not just "looks good in the 3D preview"). Reasoning: WebGL has no vector-rendering
  path onto a surface regardless of approach — drei's `Decal` already does real per-surface
  projection-frustum math, not a naive flat paste — so the raster-vs-vector distinction only
  affected the RESULT's sharpness, not the projection math itself. Direct raycasting is strictly
  better for this use case: **occlusion is free** (a ray only ever returns its nearest hit, so two
  overlapping shapes can never contaminate each other's boundary the way adjacent regions in a
  rasterized ID-color image can — this is what actually solves the "overlapping polygons" concern,
  via a completely different mechanism than the conflict-graph/multi-pass idea originally proposed
  for it), **precision is exact** (no rasterize-then-trace-contours resolution tradeoff), and it
  **reuses each object's own UV coordinates** (native, or `uvProjection`-generated) as the natural
  2D output space. `vector_3d_projection.py`'s `raycast_uv_point` (one ray per point, barycentric
  mesh-UV interpolation at the hit), `_subdivide_ring` (fine edge subdivision so a straight 2D edge
  can bend across curved 3D surface), and `warp_pattern_shapes` (orchestrates both across a whole
  shape set). Verified analytically exact on a flat UV-mapped plane test case (hand-calculated
  0.25/0.75 corners matched the raycast output to the decimal) via both a direct Python call and a
  real HTTP round-trip through the running Flask server with a real exported `.glb`.
- **Phase D — frontend wiring.** New route `/api/project-2d-layer/warp` (`api.py`). Frontend:
  `Scene/WarpHandler.tsx` (exports the live target mesh, sends it + the projected layer's shapes +
  pattern bbox, same in-Canvas-handler pattern as `CsgHandler`/`ExportHandler`), `import2DLayer.ts`'s
  `computeLayerBounds`/`shapesDictToWirePayload` (shared with the existing texture-preview path so
  both stay geometrically consistent), and `materializeWarpedShapes.ts` — the interesting part:
  writing a `ShapeRecord` straight into `useEditorStore`'s `shapesPerLayer` would NOT actually make
  anything appear, since shapes in this app are created by appending a real path into the target
  layer's live SVG `<g>` DOM container (`useCreateShapes.ts`'s `createSvgShape(getActiveContainer(),
  ...)`) — there's no reactive effect that creates DOM nodes from state changes alone, so a
  `ShapeRecord` with a detached `shapeInstance` would exist in data but never render (a "phantom
  shape" bug, caught before shipping). Instead `materializeWarpedShapes` queries the live layer
  group by its existing stable DOM id (`shapes-layer-${layerId}`, already given by
  `useShapesLayerGroups.ts`) — reachable even while the 2D editor page is the CSS-hidden one, since
  the app keeps every page mounted — wraps it as a real svg.js container, and goes through the
  exact same `createSvgShape` path a hand-drawn shape uses, so the result is indistinguishable from
  one drawn by hand. **Confirmed working end-to-end in real manual use.**

**Two refinements added after initial confirmation:**
- **Layer style, not just per-shape override**: a shape with no `styleOverride` of its own now
  falls back to its LAYER's own face/edge color (`ShapesLayerMeta.color`/`edgeColor`) instead of
  flat gray — `layerNamesRegistry.ts`'s `LayerNameEntry` grew `color`/`edgeColor` fields, published
  from `P_Shapes.tsx` alongside the name it already sent. Still not the FULL color-resolution
  pipeline (group color rules, channel bindings) — just the two most common sources.
- **Hidden shapes excluded**: visibility in this app is purely DOM-level (svg.js's `.hide()/.show()`
  toggle `style.display` on the shape's own node — there's no boolean field for it in the data
  model at all) rather than a serializable field, so `import2DLayer.ts`'s `isShapeVisible` reads
  `shapeInstance.node.style.display` directly (the `node` property is already public on `SvgShape`,
  no changes needed to `svg_shape.ts`) and every consumer (`computeLayerBounds`,
  `shapesDictToWirePayload`, `renderLayerToCanvas`) now filters to visible shapes only — a shape
  toggled off in the 2D editor no longer affects the projection's crop box, texture, or warp output.

**Live-testing note for whoever touches this next**: automating a realistic Playwright test for the
FULL round-trip (draw a real shape via the UI, not inject one) turned out to be its own rabbit hole,
unrelated to this feature's correctness — worth knowing before re-attempting: (1) `page.locator('svg').first()`
grabs a random small icon elsewhere on the page, not the drawing canvas — use `#drawing-area svg`.
(2) The outline/pen tool defaults to Drag/freehand mode; discrete clicks only place polygon points
after also clicking the global `#tool-drag-click-mode` toggle to switch to Click mode, and finishing
a click-drawn polygon means clicking the SAME tool button again ("End Polygon"), not a canvas
double-click. (3) This app's own default/demo project state does a lot of background async work on
a fresh page load (lattice/chain re-evaluation) that appears to reset local component state
(layer ids included) somewhat non-deterministically across navigations in a fresh test browser
profile — a real shape seeded via `materializeWarpedShapes` itself (the same code the real feature
uses) works fine; a bare incomplete fake `{rings:[...]}` object crashes `ShapesList.tsx` (it expects
a real DOM-backed `shapeInstance`), which appears to be what was destabilizing everything else in
earlier attempts. None of this reflects on the feature itself, which you directly confirmed working
in real manual use — it's purely a test-harness note.

## Projector positioned like a camera, auto-saved as a camera bookmark — DONE
The raw numeric Position/Rotation fields stayed (precision editing), but adjusting the projector is
now primarily a real interactive gizmo, not typing numbers:
- **`Scene/DecalGizmoBox.tsx`**: a draggable move/rotate gizmo (drei's `TransformControls`, same
  as the ordinary per-object gizmo) plus a visible orange wireframe box showing the projector's
  actual extent. Rendered as a JSX CHILD of the target's own `<mesh>` (`ObjectMesh.tsx`) rather than
  a separate top-level scene component — since it's a real child in the three.js scene graph, its
  position/rotation are automatically in the target's LOCAL space already, exactly matching
  `DecalConfig`'s own convention, with zero manual world<->local matrix conversion needed.
- **`MaterialPanel.tsx`'s `ProjectorGizmoToggle`**: "Adjust in viewport" toggle (store:
  `decalGizmoTargetId`, one at a time like the object gizmo) + Move/Rotate mode buttons, auto-clears
  when this object stops being edited (selection change or panel unmount) so a stale gizmo can't
  linger on an object no longer selected.
- **Auto-saved as a camera bookmark**: every drag-end calls `upsertProjectorBookmark` (store), which
  creates ONE bookmark named `Projector: <object name>` the first time, then updates that SAME
  bookmark's position/target on every subsequent adjustment (`DecalConfig.bookmarkId` tracks which
  one) — never a growing pile of stale bookmarks from repeated tweaks. The bookmark's view is the
  gizmo's own world position (i.e. "standing at the projector") looking at the target object's
  world center — click it later in the "Camera Views" dropdown to see exactly what the projector
  sees. Not the full frustum/FOV a real camera bookmark would need (bookmarks only store
  position+target, no FOV/near/far) — good enough to frame the shot, not a rendered preview through
  the actual projection box.
- **Verified with a real canvas drag**, not just code review: a genuine mouse-down/move/up on the
  gizmo in a live Playwright run produced a real "Projector: Box 1" bookmark, confirming the whole
  gizmo-drag -> `setDecal` -> `upsertProjectorBookmark` chain works, not just the individual pieces.

## Open Questions
- ❓ Library choice for the custom-texture brush's noise (roll-your-own Perlin/simplex vs. a small
  dependency).
- ❓ Output format for vector-layer projection (see above).
- ❓ Backend `pattern_3d_projection_pipeline.py` vs. the frontend raycast-projection plan — which
  approach (or combination) is actually right for vector-layer projection; pending discussion.
- ❓ No out-of-the-box custom-shape modeling/sculpting tool exists in any of the three inspiration
  repos (re-checked specifically for this) — closest is ShadowEditor's point/line/polygon/spray
  drawing tools, not real sculpting. If still wanted, this is new work, not something to adopt from
  prior art — comparable in scope to the original heightmap-brush idea in the "Terrain" section
  above.
