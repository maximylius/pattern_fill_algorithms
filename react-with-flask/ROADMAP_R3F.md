# ROADMAP_R3F — 3D Object & Scene Editor (react-three-fiber)

Roadmap for the `/3d-editor` page (`P_3DEditor.tsx`, nav link before "Services"). Goal: a 3D
object/scene editor where the user can insert, create, and modify 3D objects, arrange them, project
2D vector graphics from the app's existing shape layers onto them, add materials and lighting, and
change perspective/camera. Consolidates the former `ROADMAP_3D.md` (heightmap-brush brainstorm,
kept below as the "Terrain" section) — that file is now folded in here and can be deleted.

Once an item is done, remove its row here; describe finished work in `CHANGELOG.md` instead, same
convention as `ROADMAP.md`.

**Note on "clean up this file"**: a bounded pass below (folding the loose top-of-file notes into
"Decisions made so far" where this file's other notes already live, and marking newly-resolved
items DONE inline like the rest of the file already does) — did NOT do the more disruptive trim
this file's own header convention technically calls for ("once an item is done, remove its row
here, describe finished work in CHANGELOG.md instead"), since several DONE sections carry
non-obvious reasoning (design pivots, bugs found+fixed) worth keeping visible here rather than
buried in CHANGELOG.md history. Say the word if you want that fuller trim done too.


- tidy up this file.
## Decisions made so far
- ~~it would be have multiple light setting between which we can switch...~~ — DONE, see "Light settings and schedules" below.
- ~~we currently have the projection of the shapes only in parallel projection way. but what i also want is a projector mode that just shines the layer onto any selected shape that its rays go towards...~~ — DONE, see "Real perspective projector" below.
- ~~we have this config panel: shadows: off / Low / Medium / high. Questions arent shadows fully defined by the light setting...~~ — ANSWERED + DONE, see "Shadow quality vs. shadow darkness" below.
- ~~when loading in an environment the camera freezes...~~ — FIXED, see "Environment-preset camera freeze" below.
- ~~the config for the light settings should be set individually currently the same input group stays visible and is then overwriting the config for other light settings...~~ — FIXED, see "Light-settings panel: activate/edit confusion + position control" below.
- ~~cameras and projectors should receive something to indicate which direction they are pointing...~~ — DONE, see "Direction indicators" below.
- ~~ripple/wave patterns...~~ — DONE (first pass), see "Water surfaces: Gerstner waves + impact ripples" below.
- ~~2D images placed directly in the 3D scene...~~ — DONE, both modes, see "2D images as direct 3D
  objects" below.
- ~~lay a blanket over a scene to achieve a pattern distortion (speckle-on-sphere reference)~~ —
  MISUNDERSTOOD the first time (built "Surface bump" below, a lighting-only speckle effect) —
  clarified as an actual real cloth-drape simulation, now DONE, see "Blanket: real cloth-drape
  simulation" below. Naming note: "blanket" now specifically means the real cloth object; the
  lighting effect below is called "surface bump" to keep the two apart.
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
**Current engine**: the backend's `/api/mesh-boolean` (`mesh_prep.boolean_op`, trimesh + manifold3d)
is the primary path — `three-bvh-csg` output was confirmed non-watertight for ordinary inputs (e.g.
sphere ∪ rescaled box), which broke LSCM unwrapping. `CsgHandler.tsx` calls
`evaluateCsgOperationViaBackend` first and falls back to client-side `evaluateCsgOperation` (+ the
`/api/mesh-pattern/merge` cleanup, with voxel-repair settings in `BooleanOpsPanel`) only if it
fails. World-space mesh arrays come from `meshWorldSpace.ts`. The notes below describe the
original client-side design, still used as the fallback.

Originally built on `three-bvh-csg` (three.js has no native CSG).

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

## Vector-layer projection (phase 2, after the basic editor works) — SUPERSEDED, see below
This section is the original early planning note, kept only for the historical "texture-bake vs.
geometry-draping" framing — both the bake-target question and the "what's the actual output"
question it raised turned out to have real answers once built: see "Project a live 2D shapes layer"
(texture-bake decal, done) and "3D→2D round-trip" (the real answer to "what's the output" — actual
editable 2D polygons materialized back in the 2D editor, not just a preview render, confirmed
working in real manual use) further below.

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

## Water surfaces: Gerstner waves + impact ripples — DONE (first pass)
Real vertex-displaced geometry, not a flat plane with a fake normal map, per your explicit "I
expected you to need to actually create the 3D water to get the reflections right" — the surface is
grafted onto an ordinary `THREE.MeshStandardMaterial` (via `onBeforeCompile`), so it responds to the
scene's real lights/shadows/`Environment` reflections through three's normal PBR pipeline, not a
bespoke unlit shader.

- **New `water` object kind** (`types.ts`'s `WaterObject`/`WaterWaveConfig`/`WaterRipple`), insertable
  via `InsertMenu.tsx`'s "Water Surface" button (`store.addWater`). Renders through
  `Scene/WaterSurface.tsx`'s `WaterSurfaceMesh`, wired into `ObjectMesh.tsx`'s per-kind dispatch
  alongside primitives/csg/mesh (its own branch, not part of the `SolidObject` union used for
  material-texture/decal logic, since those don't apply to a procedurally-shaded surface).
- **Procedural, not hand-authored, wave components**: `waveCount` Gerstner wave components (up to a
  fixed shader-side cap of 12) are generated INSIDE the shader from `seed` + each component's index
  via a hash function — direction, wavelength, amplitude, and speed all vary per component — rather
  than exposing 12 sets of per-wave sliders, which would be unusable UI for something meant to look
  irregular anyway. `directionSpread` (0 = a normal parallel wave train, 1 = fully irregular/
  non-parallel chop) is the direct answer to your "not necessarily perfectly parallel" requirement;
  `wavelength` defaults to 15m, matching your "10-20 meters wide" description, with per-component
  variation spreading actual patch sizes across roughly that range.
- **Impact-point ripples** (`WaterRipple`): an expanding, decaying Gaussian-ring pulse per ripple
  (not an infinite standing sine) — reads as an actual traveling ripple from a drop, fading via
  `decay` (exponential) as it goes. Several can be active at once (`Panels/WaterPanel.tsx`'s "Drop
  at X,Z" control), capped at 12 active ripples (`store.addRipple` slices the oldest off, though a
  ripple's own decay makes it visually negligible long before that cap would matter).
- **Analytic normals, not a post-hoc normal map**: both the Gerstner sum and the ripple sum compute
  their height-field slope analytically (partial derivatives via the chain rule for the ripples'
  distance-based term) inside the shader, combined into a real geometric normal
  (`normalize(vec3(-slope.x, 1, -slope.y))`) that feeds three's own lighting/reflection code
  unmodified — this is what makes crests/troughs actually catch and scatter light differently across
  the surface, the concrete "reflect light in different directions" ask.
- **Time base correctness (a real bug caught before shipping)**: a ripple's `startTime` and the
  shader's per-frame `uWaterTime` uniform both have to share the SAME clock. The first draft used
  `performance.now()/1000` (time since page load) for a ripple dropped from the side panel — wildly
  different from r3f's own `clock.elapsedTime` (starts at ~0 when the Canvas mounts), which would
  have made every ripple's `elapsed = uWaterTime - startTime` compute deeply negative and never
  render, silently. Fixed with the same "request counter, resolved by an in-Canvas handler that
  actually has clock access" pattern this app already uses for camera bookmarks:
  `store.requestAddRipple` → `Scene/WaterRippleHandler.tsx` (reads `useThree().clock`) →
  `store.addRipple(..., clock.elapsedTime)`.
- Uniform-array sizes (12 waves, 12 ripples) are fixed at shader-compile time, but the actual COUNT
  used each frame is a plain loop-bound uniform — so every wave/ripple slider in `WaterPanel.tsx`
  updates live with no shader recompilation, only geometry `size` changes trigger a new
  `PlaneGeometry`.
- Live-verified via a throwaway Playwright probe (deleted after use): inserted a water surface, let
  it render/animate for a full second (confirms the injected GLSL actually compiled -- a shader
  compile error would have surfaced as a console error here), adjusted wave-count/amplitude sliders,
  dropped a ripple and let it animate for another 1.5s — no console/page errors across the whole
  flow. **Visually confirmed** in a follow-up screenshot (taken while fixing the insert-menu overflow
  bug below): the surface shows a real undulating silhouette, not a flat plane, matching the intended
  displaced-geometry look.
- **Freeze, for reproducibility — DONE**: `WaterObject.frozenAt?: number` — undefined = animating
  live off the running r3f clock (the default), a number holds `uWaterTime` at exactly that value
  instead. Since the whole wave/ripple system is a pure function of `(seed, wave, ripples, t)`, this
  one value is genuinely ALL reproducibility needs (confirmed your "will it only need a freeze at
  t=X, correct?" question — yes, exactly). `Panels/WaterPanel.tsx`'s `FreezeControls`: a switch
  ("Freeze now" — captures whatever moment is currently showing, via the same request/in-Canvas-
  handler round-trip as dropping a ripple, since a side-panel button has no clock access of its own
  — see `Scene/WaterFreezeHandler.tsx`) plus a numeric field to type/reuse an exact value directly
  once frozen (e.g. your own `t=13447232` example). Persists through save/load like any other field.

**Not done / deliberately deferred**: no click-to-place ripple directly on the water surface in the
viewport (numeric X/Z fields only, same "numeric-only interim state before a gizmo" precedent as the
projector decal before ITS gizmo existed); water doesn't cast shadows onto other objects (only
`receiveShadow`, so other objects can cast shadow ONTO the water, not the reverse — a moving wave
surface casting dynamic shadows would need a constantly-updated shadow map, real cost for
questionable payoff at this app's scale); no foam/whitecap effect at wave crests; not integrated with
the vector-layer projection/warp mechanics (a water object isn't a valid CSG/decal/projector target).

## 2D images as direct 3D objects — DONE
Per your "allow both modes" answer — a 2D picture placed directly in the scene as its own object,
distinct from the existing decal/projector "project onto another object's surface" mechanics.

- **New `image2d` object kind** (`types.ts`'s `Image2DObject`), insertable via `InsertMenu.tsx`'s
  "Image (2D)" button (`store.addImage2D`). Renders as a unit `PlaneGeometry` sized via the object's
  own `transform.scale` (same convention every primitive already uses, no separate width/height
  fields), `DoubleSide` material since an uploaded photo has no inherent "back."
- **Mode 1 — direct upload**: `imageUrl`, exactly the same `URL.createObjectURL` + blob-URL-to-
  data-URL-on-save pattern already used for material textures/mesh imports.
- **Mode 2 — live 2D image layer, "stays connected"**: `imageLayerId`, same "stays connected"
  behavior as `DecalConfig.layerId` for shapes layers -- edit that layer's pixels in the 2D editor,
  come back here, it's already updated, no re-import step.
- **The real gap this closed**: unlike shapes layers (already bridged via `layerNamesRegistry.ts`),
  the 2D editor's IMAGE layers (`PixelImage/useImageLayers.ts`) had NO cross-page bridge at all --
  they live in plain `useState` inside `P_Shapes.tsx`, never in a store the (fully independent) 3D
  editor could read. Fixed with a new one-way bridge mirroring the existing one exactly: new
  `stores/imageLayerRegistry.ts` (id/name/`dataUrl` triples) +
  `PixelImage/useImageLayerRegistryPublish.ts`, publishing from `P_Shapes.tsx`'s already-computed
  `imageLayerOptions` (which conveniently already carried `dataUrl` -- no new derivation needed)
  right alongside the existing shapes-layer-names publish call. Same "one-way, read-only elsewhere"
  guarantee as `layerNamesRegistry.ts` -- neither store's actual image/undo state touches the other.
- **`Panels/Image2DPanel.tsx`**: upload-or-pick-a-layer source picker (mirrors `DecalEditor`'s UI
  almost exactly), shown below Material whenever an `image2d` object is selected
  (`P_3DEditor.tsx`'s `Image2DSection`, same pattern as `WaterSection`). No source picked yet shows
  a plain gray placeholder plane rather than nothing, so the object stays visible/selectable before
  you've configured it.
- Live-verified via a throwaway Playwright probe (deleted after use): inserted an image object,
  confirmed the panel appears, actually uploaded a real (tiny) PNG through the file picker and
  confirmed the texture-load path completes (button flips to "Replace image") — no console/page
  errors.

**Not done / deliberately deferred**: no aspect-ratio lock (non-uniform `transform.scale` stretches
the image freely, same as any other primitive today); an `imageLayerId` source shows nothing until
the 2D editor page has been opened at least once this session (same pre-existing limitation
`Layer2DDecal`/the warp-back-to-2D feature already have for shapes layers, not a new gap).

## Surface bump — DONE (procedural version) — a DIFFERENT effect from the real Blanket below
**Naming correction**: this was originally written up as "the 'blanket' pattern distortion," which
turned out to be a misunderstanding of what you actually meant by "blanket" (a real physics-draped
cloth object, see "Blanket: real cloth-drape simulation" below) — this section is a much cheaper,
UNRELATED lighting effect that happened to get the same nickname the first time around. Kept here
under its own name since it's still a real, useful, already-shipped feature in its own right — just
not the blanket.

Your reference image (a seamless circles pattern, distorted as if draped over a speckled/bumpy
sphere) — before the misunderstanding was caught, this got built as a **bump map**: three.js's
native, built-in support for perturbing how light scatters off a surface, no physics or custom
shader needed. Gets a similar-looking "distorted by underlying speckle" result on a patterned/
textured surface, just without any actual geometric draping.

- New `MaterialProps` fields (`types.ts`): `bumpStrength`, `bumpScale`, `bumpSeed`. `bumpNoise.ts`'s
  `createBumpTexture` bakes a grayscale `CanvasTexture` from three octaves of value noise (fine +
  medium + coarse, so it reads as irregular speckle rather than one uniform blob size — same
  "sum several differently-scaled components" idea `WaterSurface.tsx` uses for waves, just baked to
  a static texture once per seed/scale instead of an animated per-vertex shader, since a bump map
  doesn't need to move).
- Wired into `THREE.MeshStandardMaterial.bumpMap` (`Scene/ObjectMesh.tsx`'s new `useBumpTexture`
  hook, shared by both the textured and plain material paths) — layers on top of an existing
  `textureUrl`/projected decal exactly like a real bump map would in any renderer, so a patterned
  sphere gets the "distorted by underlying speckle" look directly. New "Surface bump"/"Bump size"/
  "Randomize pattern" controls in `MaterialPanel.tsx`'s `MaterialFieldsEditor`, right after
  Roughness/Metalness.
- Only wired into primitives/csg (wherever `MaterialFieldsEditor` already applies) — water and
  image2d objects have their own bespoke material handling and don't use this editor, so bump
  doesn't apply there in this pass.
- Live-verified via a throwaway Playwright probe (deleted after use): inserted a sphere, dragged
  both the strength and size sliders, confirmed the shader/texture pipeline runs with no console/
  page errors. **Not visually confirmed** — a small-scale/flat-lit screenshot in the test harness
  wasn't conclusive (couldn't get the in-harness camera to zoom in far enough to judge), and I didn't
  want to keep spending effort fighting test-camera controls for a check you can do in five seconds
  live. Worth an eyeball on a real sphere with the light angled across it before considering this
  fully done — the mechanism is sound and matches a well-established rendering technique, but I
  haven't SEEN the result myself.

**Not done / deliberately deferred**: no paintable version (per your "the sculpting tool probably
already is what I mean" follow-up, which turned out to be about the REAL blanket instead, so this
note is now lower-priority) — this is the procedural-only first pass. A paintable bump/height canvas
is still a plausible next step if wanted, and this app already has the right precedent to build it
from (`PixelImage/DetailMapCanvasOverlay.tsx`'s existing paint-a-grayscale-map UX for the 2D editor's
detail maps) rather than reaching for a real mesh-sculpting library or engine (confirmed, again,
that none of the three inspiration repos have one). Not started.

## Blanket: real cloth-drape simulation — DONE (first pass)
The ACTUAL "blanket" idea, correctly understood on the second pass: a cuboid volume you place/
rotate anywhere, cloth falls from its top face under real gravity and drapes over whatever's inside
the cuboid, landing on the bottom face where nothing's in the way. Per your two explicit answers:
**one-shot** ("Drape" button, not live continuous physics) and **precise per-mesh collision** (the
cloth follows each object's real shape, not a bounding-box stand-in).

- **New `blanket` object kind** (`types.ts`'s `BlanketObject`/`BlanketConfig`), insertable via
  `InsertMenu.tsx`'s "Blanket" button (`store.addBlanket`, defaulting to a tall box so it visually
  reads as "a volume to drape from"). The cuboid IS the object's own `transform`
  (position/rotation/scale, unit box like any primitive) — no separate box-size fields.
- **The simulation** (`blanketSim.ts`): Verlet-integrated mass-spring cloth with Jakobsen-style
  relaxed distance constraints (the standard, simple, numerically stable technique for this — not a
  stiff spring-force ODE needing careful timestep tuning). A particle grid spans the cuboid's TOP
  face (local Y = +0.5); gravity is always real-world -Y (a judgment call: gravity following the
  cuboid's own rotated axis would make a tilted placement box drop the cloth sideways, which seemed
  more likely to surprise than delight — the box's rotation instead shapes the starting patch and
  the clipping volume). The cuboid's BOTTOM face (local Y = -0.5) is treated as an infinite ground
  plane, matching your "opposite side is where it lands if nothing's in the way." Runs synchronously
  for `settleSteps` physics steps when you click Drape — a deliberate blocking "click and wait" per
  the one-shot decision, not spread across frames or a background worker.
- **Precise per-mesh collision**: `three-mesh-bvh` (already a dependency, pulled in transitively by
  the existing CSG feature) builds a BVH per collidable object once, then every cloth particle
  queries `closestPointToPoint` against it each step and gets pushed out along the REAL triangle
  normal at that point (via `getTriangleHitPointInfo`) — a sphere makes a round bump, a box makes
  sharp creases, matching your "wraps around/falls over" description. Only primitives/CSG results
  are collidable in this pass — imported glTF groups are typically multiple meshes and aren't
  supported here yet, same scope limit `CsgHandler`'s boolean ops already have.
- **Two modes** (`BlanketConfig.mode`): **`fitted`** simulates a cloth patch sized exactly to the
  cuboid's own footprint — draping over a bump naturally uses up cloth area on the incline, so
  ground coverage shrinks on its own as a straightforward consequence of real physics, exactly as
  you described, no special-casing needed. **`wideClipped`** simulates a wider patch (by the
  `overhang` fraction) so the ground always stays fully covered regardless of what it drapes over,
  then culls any triangle whose centroid settled outside the cuboid's footprint. That culling is
  per-triangle (a deliberate simplification, not exact polygon clipping against the boundary plane)
  — the cut edge snaps to the simulation's own grid resolution rather than being a perfectly smooth
  cut; higher `resolution` hides this more.
- **Configurable, per your list**: resolution (particle grid density — a real quadratic cost since
  this runs synchronously), stiffness (constraint-relaxation iteration count — the standard
  "stiffness" knob for this cloth model, not a separate spring-force parameter), settle steps (how
  long the simulation runs before baking), thickness (how far particles stay off colliding
  surfaces — the cloth's own effective thickness). All in the new `Panels/BlanketPanel.tsx`, plus
  base color/roughness/metalness via the existing `MaterialFieldsEditor`.
- **Request/handler round-trip**: same "in-Canvas handler resolves a request the store alone
  can't" pattern as `CsgHandler` — `Scene/BlanketHandler.tsx` gathers the live collidable meshes'
  real geometry + `matrixWorld`, runs the simulation, and bakes the settled result into the
  blanket's OWN LOCAL SPACE (`resolveDrapeBlanket`) — moving/rotating the blanket afterward moves
  the baked drape with it, through the same "geometry in local space, transform applied at render
  time" convention every other object here already uses, no automatic re-drape needed (a manual
  "Re-drape" button exists for when you actually want to re-simulate).
- Before the first drape (or if it fails), the object renders as just the cuboid's wireframe outline
  — same "show a placeholder until configured" precedent as an `image2d` object with no source
  picked yet.
- Live-verified via a throwaway Playwright probe (deleted after use): inserted a sphere, inserted a
  blanket above it, reduced resolution/settle-steps for a fast test drape, clicked Drape, confirmed
  the whole BVH-collision-and-bake pipeline completes and "Re-drape" appears — no console/page
  errors across the full flow.

**Follow-up: you reported it "still behaves as if no other objects exist, just falls through them
onto the ground" — three real bugs found and fixed, none of them caught by the Playwright probe
above (which only checked "does it run without error," never "is the geometry actually correct").**
Debugged entirely by running `simulateBlanketDrape` standalone in Node via `npx tsx` against
synthetic colliders (pure three.js/three-mesh-bvh math, no browser/WebGL needed) — much faster and
more precise than re-testing through the UI for a numerical-correctness bug, and avoided touching
the shared dev server:
1. **Units mismatch** (mentioned in the code comments already, but the actual live-behavior
   consequence wasn't yet confirmed at the time): `MeshBVH.closestPointToPoint`'s `distance` is in
   the COLLIDER's own local space, not world space — for a SCALED object that's a different unit
   scale than `thickness`, so the threshold almost never matched. Didn't show up in the original
   probe because that test used a default (unscaled) primitive.
2. **Tunneling**: a free-falling cloth builds real speed over `settleSteps` with nothing capping
   it — by the time it reaches an object it can move much further than `thickness` in a single
   step, landing deep inside instead of just past the surface. The old "push out only if within
   `thickness` of the nearest surface point" check then does nothing forever, since a particle near
   an object's CENTER isn't within `thickness` of any surface point even though it's very much
   penetrating. Confirmed with a standalone script: a cloth dropped over a sphere settled
   completely flat (every particle at the ground height, zero bump) until fixed. Fixed with a
   proper SIGNED inside/outside test (negative = inside, however deep) that always resolves
   penetration, not just a near-miss margin.
3. **Explosion on an off-center collider**: fixing #2 alone caused a NEW failure on a translated/
   non-uniformly-scaled collider — the whole cloth sheet flew far outside the placement cuboid
   entirely (confirmed: resting X positions around -5, when the cuboid's own footprint is only
   ±1.5). Root cause: a large single-step penetration correction has no velocity/friction handling,
   so it re-injects the same outward push every step contact lasts, and with nothing to dissipate
   it, the connected spring network ratchets sideways over many steps. Fixed two ways: (a) capping
   how far any particle can move in one physics step to the grid's own cell size (the standard fix
   for tunneling itself, and this alone shrank the explosion considerably), and (b) killing a
   particle's implicit velocity at the exact moment of a collision correction (set its Verlet `prev`
   position to the corrected position, i.e. a "sticky" contact with no bounce) — this is what
   actually stopped the ratcheting. Re-verified against sphere, axis-aligned box, and the original
   scaled+offset box case: all three now settle within/near the cuboid's own footprint at the
   expected height (object-top + thickness), no explosions.

**Second follow-up, once collision was confirmed working live: three more asks — poke-through
mitigation, texture/projection support, and surface smoothing.**
- **Smoothing + post-drape lift — DONE, both render-time-only, no re-drape needed.** Both are
  deliberately NOT baked into `blanketSim.ts`'s physics output — they're meant to be live-adjustable
  sliders, and re-running the actual (synchronous, main-thread-blocking) simulation on every drag
  would be both slow and pointless (neither needs new physics). New `meshSmoothing.ts`'s
  `smoothPositions` — generic vertex-ring (umbrella) Laplacian smoothing derived from the mesh's own
  index buffer (not the simulation's grid layout specifically, so it's reusable elsewhere later) —
  fixes the "unnaturally wrinkly, low-poly" look a coarse simulation grid produces.
  `BlanketConfig.postDrapeLift` uniformly offsets the settled result along the cuboid's own local
  +Y (the drop axis) afterward — your explicit "if we can't prevent poke-through, lift it instead"
  ask, and also the practical fix for any poke-through smoothing itself reintroduces (averaging a
  vertex toward its neighbors can pull it back toward a collider it was resting against). Both
  applied in `Scene/ObjectMesh.tsx`'s `DrapedGeometry`, recomputed via `useMemo` on every
  slider drag. Verified via a standalone Node script (no browser): smoothing measurably reduced a
  roughness metric (average vertex-to-neighbor-average deviation) at increasing strength, the lift
  moved every vertex by exactly the configured amount, no more/less.
- **True poke-through prevention** (as opposed to the lift workaround) wasn't attempted beyond
  what already existed (`thickness` margin + the tunneling/explosion fixes above) — the remaining
  cases are a fundamentally different problem (the cloth's straight triangle EDGES can still dip
  into a curved collider BETWEEN two correctly-placed vertices, an undersampling artifact that only
  higher `resolution` or per-edge/per-triangle collision sampling would fix, not per-vertex
  collision alone) and you'd already accepted the lift as the fallback, so this wasn't pursued
  further this round.
- **Texture/decal support — DONE.** The draped mesh now reuses the EXACT SAME
  `TexturedMaterial`/`PlainMaterial`/`useBumpTexture`/`ObjectMeshDecal`/`DecalGizmoBox` components
  primitives and CSG results already use (`Scene/ObjectMesh.tsx`) — a blanket is "just another
  single-mesh solid" once draped, not a reason to duplicate that whole rendering path. UV
  coordinates are generated at render time via the existing `applyUvProjection` utility, defaulting
  to `'planar'` rather than primitives' `'native'` default — a draped mesh has no native/baked UV of
  its own, so `'native'` would mean no texture mapping at all here.
  `MaterialPanel.tsx`'s blanket branch gained `supportsTexture` + the same `DecalEditor` primitives
  use, and `TexturedMaterial`/`PlainMaterial` gained an optional `side` prop (blanket passes
  `DoubleSide` — a thin sheet is often seen edge-on/from underneath, primitives keep their default
  single-sided rendering). Verified via the same standalone Node script: `applyUvProjection`
  produces a correctly-sized UV attribute on the smoothed+lifted geometry.
- **Not independently visually confirmed in the real browser/viewport for any of this round's
  changes either** — same reasoning as the collision-fix round above (verified via a standalone
  Node harness instead of the browser, to avoid touching a concurrent Playwright/Vite session on
  the shared dev server). Worth a real look when convenient, especially the texture/UV mapping and
  the smoothing's visual effect, which are inherently more of a "does this look right" judgment
  than the earlier collision-position bugs were.

**Not done / deliberately deferred**: no live/continuous physics (per your explicit choice); no
exact polygon clipping for `wideClipped` (per-triangle cull instead, see above); imported glTF
meshes aren't collidable yet; no UI feedback WHILE draping (`blanketDrapeStatus.loading` is set, but
since the simulation blocks the main thread synchronously, React never gets a chance to paint a
"Draping…" state before the block starts — the button just freezes for real, then updates once
done; fixing this would need chunking the simulation across frames or a Web Worker, real added
complexity not attempted here); a drape doesn't automatically re-run when a collided-with object
moves afterward (matches the one-shot decision, but worth knowing "Re-drape" is manual, not
reactive).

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

## Light settings and schedules — DONE (first pass)
Per the original "Decisions made so far" note: multiple switchable lighting configurations, plus a
repeating/one-shot timeline through them with interpolated transitions.

- **`LightSetting`** (`types.ts`): `{id, name, overrides: Record<lightId, LightSettingOverride>}`.
  `LightSettingOverride` (`{active?, position?, color?, intensity?}`) is per-light and purely a
  RENDER-TIME overlay — activating a setting never mutates the underlying `SceneLight` objects
  (same "global material mode" precedent as `MaterialPanel`'s Individual/Global toggle), so
  switching back to "no setting active" always restores exactly what was there before, and editing
  a light in `LightingPanel` always edits its base values, not whichever setting happens to be
  active. `addLightSetting` (store) snapshots every current light's live values as the new
  setting's baseline overrides (all fields present, `active: true`) rather than starting blank.
- **Every light always has an entry in every setting** (explicit design requirement, confirmed
  directly): `addLight`/`removeLight` (store) keep this in sync — a new light gets an empty `{}`
  override (= "no change from its own base value") added to every existing setting; a removed
  light's entry is dropped from all of them. A schedule step just references a `settingId`, so this
  same invariant covers schedule steps for free — there's no separate per-step light list to keep
  in sync.
- **`LightSchedule`** (`types.ts`): `{id, name, repeat, steps: LightScheduleStep[]}`, each step
  `{settingId, durationSec, transitionSec}` — hold `settingId`'s configuration, transitioning in
  from the previous step over `transitionSec` (position/color/intensity/on-off all interpolate, per
  your explicit answer that on/off should cross-fade through intensity rather than pop), then
  holding for the remainder of `durationSec`. A non-repeating schedule holds its last step's
  settled state forever once finished rather than reverting to "no setting."
- **`lightSettings.ts`**'s `resolveStaticLightProps`/`resolveScheduleLightProps` are the pure
  resolution functions — no per-light/per-attribute transition-rule overrides yet (flagged as an
  open question below, kept simple for this first pass: one `transitionSec` per step, applied
  uniformly to every light/attribute).
- **Runtime**: schedule playback only runs while the 3D editor page is mounted (per your explicit
  answer, no background-ticking store timer) — `Scene/LightScheduleController.tsx` lives inside
  `<Canvas>` (needs `useFrame`) purely to tick `scheduleElapsedSec` forward each frame;
  `SceneCanvas.tsx` is what actually calls `resolveScheduleLightProps`/`resolveStaticLightProps`
  each render and feeds the resolved values into `SceneLights.tsx` as ordinary React props (no
  imperative ref-mutation needed — light count is small enough that a full React re-render per
  frame during playback is not a real perf concern here). `startScheduleRunning`/
  `stopScheduleRunning` always restart from t=0 (a "play" button, not pause/resume — schedules are
  short and repeatable by design).
- **`Panels/LightSettingsPanel.tsx`**: Settings section (create/duplicate/rename/delete, click to
  activate/deactivate, expand to edit each light's on/off + color + intensity override) and
  Schedules section (create/rename/delete/repeat-toggle, expand to edit steps — per-step setting
  dropdown + duration/transition numeric fields + reorder/remove — and Play/Stop). Sits below
  `LightingPanel` in the right-hand panel (`P_3DEditor.tsx`).
- **Persistence**: `lightSettings`/`lightSchedules` thread through `persistence.ts`'s
  localStorage save/load and `store/scene3DStore.ts`'s `loadSceneData`, alongside the existing
  `objects`/`lights`/`cameraBookmarks`.
- **Live-verified** via a throwaway Playwright probe (deleted after use): create a setting from the
  default lights, activate it, expand its per-light override editor, create a schedule, add a step
  referencing that setting, play it for ~1.5s, stop it — no console/page errors.

**Not done / deliberately deferred**: per-light or per-attribute transition-rule overrides within a
single step (your note floated this as a "maybe" if the UI doesn't get too complicated — punted for
now, one `transitionSec` per step applies uniformly); no visual indicator in the viewport of which
light is "off" under the active setting beyond its actual absence of light; angle/direction control
for a directional/spot light isn't a separate override field (only `position`, matching what
`SceneLight` itself already stores — this app has no spotlight-with-target-point concept yet, that
would be new scope beyond the light-settings feature itself).

## Real perspective projector — DONE (first pass)
The "shines onto whatever it hits, like a real projector, opt-in/out per object" mode, distinct
from `DecalConfig`'s existing flat orthographic box (`MaterialPanel.tsx`'s "Projected Image").

- **Built on `THREE.SpotLight.map`** (native three.js feature since r163, confirmed present in the
  installed r0.185) rather than a hand-rolled projective-texture shader: a spotlight with an image
  map projects that image through its cone using real perspective, onto whatever surface (flat or
  curved) is actually in front of it, at whatever distance — this is exactly "shines the layer onto
  any selected shape that its rays go towards" with zero custom shader code. `castShadow={true}` is
  what makes this correctly OCCLUDED (an object in front blocks the projection from reaching
  whatever's behind it) — verified in three's own source (`WebGLLights.js`) that `light.map`
  projection itself works independent of `castShadow`, but real occlusion specifically needs the
  shadow-map depth test, so this always casts.
- **`SceneProjector`** (`types.ts`): its own top-level list in the store (`projectors`), not nested
  under `objects` — a projector is a light, not a mesh. Aimed via `targetPosition` (a world-space
  point, matching how `THREE.SpotLight` itself is aimed via a `target` Object3D) rather than an
  Euler rotation — more natural for "point it at this thing" than dialing in an angle by hand.
  Image source is the same `imageUrl` (uploaded) / `layerId` (live 2D layer, "stays connected" same
  as `DecalConfig`) / `layerResolution` shape as the existing decal.
- **Opt-in/out per object, per your explicit answer**: real-world projectors light up everything in
  their cone by default, so `excludedObjectIds` is an opt-OUT list, not an opt-in one.
  Implementation uses three.js's own light-layer-masking feature (`Object3D.layers` /
  `Light.layers`, the standard "make a light only affect some objects" technique): each projector
  gets its own bit (1-31, layer 0 stays every object's default camera-visibility layer) via its
  index in the `projectors` array; `Scene/ProjectorLight.tsx`'s `ProjectorObjectLayersController`
  runs every frame (cheap bitmask ops, negligible at this app's scene sizes) enabling/disabling
  each object's bit for each projector based on `excludedObjectIds`. Caps this feature at 31
  simultaneous projectors — far beyond realistic use.
- **`Panels/ProjectorPanel.tsx`**: create/rename/delete/enable-toggle list, then per-projector
  position/aim-at/cone-angle/soft-edge/range/intensity/color, the same image-upload-or-live-layer
  source picker as the decal, and the exclusion checklist. Sits below Light Settings in the right
  panel. Selecting a projector reuses the existing light/object translate-gizmo dispatch in
  `SceneCanvas.tsx` (drag to reposition) — same interim state as the box decal before it got its own
  gizmo (`DecalGizmoBox.tsx`); aiming is numeric-only (`targetPosition` fields) for this first pass.
- **Persistence**: `projectors` threads through `persistence.ts` (including blob:->data: URL
  conversion for an uploaded projector image, same as material/decal textures) and
  `store/scene3DStore.ts`'s `loadSceneData`.
- **Live-verified** via a throwaway Playwright probe (deleted after use): insert a box, create a
  projector, adjust its cone angle, uncheck/recheck the box in its exclusion list — no console/page
  errors. Caught and fixed a real bug along the way: the exclusion checklist's zustand selector did
  `s.objects.filter(...)` inline, which allocates a new array every call — `useSyncExternalStore`
  (what zustand's hook is built on) sees that as "the snapshot changed" every render and re-renders
  forever ("Maximum update depth exceeded"). Fixed by selecting the raw `objects` array (stable
  unless the store actually replaces it) and filtering via `useMemo` instead — worth checking any
  future `useScene3DStore` selector for the same `.filter()`/`.map()`-inline mistake.

**Not done / deliberately deferred**: no viewport gizmo for aiming (`targetPosition` numeric fields
only, matching the decal's own pre-gizmo interim state); a projector's cone doesn't get a wireframe
visualization in the viewport the way the decal's box does (`DecalGizmoBox.tsx`) — you can only see
its effect on lit surfaces, not the cone itself; no visual list distinguishing "in cone but
excluded" vs. "in cone and affected" beyond the checklist itself.

## Shadow quality vs. shadow darkness — ANSWERED + DONE
Your question: is Off/Low/Medium/High a standard option, or should it be a float scale instead?
Answer: **both are real, genuinely different axes** — this pass keeps the existing stepper and adds
the second one that was actually missing.
- **Off/Low/Medium/High (kept as-is, this IS the standard convention)**: controls shadow-MAP
  resolution (`ShadowQuality` → 512/1024/2048px, `SceneLights.tsx`'s `SHADOW_MAP_SIZE`) — the same
  "shadow quality" knob almost every game/render engine exposes (identical idea to a texture-quality
  or antialiasing-quality setting: how crisp/blocky the shadow edges are), not a continuous value in
  any of them either. Was not, in fact, "fully defined by the light setting" — `LightSetting`
  overrides color/intensity/position/on-off per light, never shadow resolution.
- **Shadow darkness (genuinely new, this was the missing float scale)**: `THREE.LightShadow.intensity`
  (0 = shadow invisible, 1 = fully dark), a real continuous three.js property independent of map
  resolution. New store field `shadowIntensity` (`scene3DStore.ts`), global (applies to every
  shadow-casting light/projector — no per-light shadow UI exists yet), wired to `shadow-intensity`
  on every directional/point light (`SceneLights.tsx`) and every projector spotlight
  (`Scene/ProjectorLight.tsx`). New "Darkness" slider in `ViewportToolbar.tsx`, shown next to the
  Shadows dropdown whenever shadows aren't Off.
- Live-verified via a throwaway Playwright probe (deleted after use): dragged the darkness slider
  with shadows on, no console/page errors.

**Follow-up, per your observation that Low/Medium/High still looked identical to Off**: correct,
and a real gap, not just a perception issue — there was almost never anything to actually SEE. Two
compounding causes, both fixed:
1. **No shadow-receiving ground existed at all.** `<Grid>` (`SceneCanvas.tsx`) is a decorative
   shader effect from drei, not a real mesh with a material — it never receives shadows. With no
   actual ground plane, the only way to ever see a shadow was stacking one object directly on top of
   another; a single default primitive sitting on the (visual-only) grid cast a shadow onto nothing,
   at any quality setting, including High. Fixed: an invisible `shadowMaterial` plane at y=0
   (`receiveShadow`, `raycast={() => null}` so it doesn't break click-on-empty-space-to-deselect),
   rendered only while shadows aren't Off. `shadowMaterial` renders nothing except the shadow itself
   (transparent everywhere a shadow isn't falling), so it sits invisibly under the grid lines without
   changing the viewport's normal look, and it already factors in the darkness slider above (same
   `getShadowMask()` shader path every other shadow receiver uses) rather than needing its own
   separate darkness control.
2. **The directional light's shadow camera frustum was three.js's tiny ±5-unit default**
   (`DirectionalLightShadow`'s own constructor value) — anything placed outside that box silently
   got no shadow at all, no error, regardless of map resolution. Widened to ±20 (`shadow-camera-left`
   /`-right`/`-top`/`-bottom`, `shadow-camera-far={100}` in `SceneLights.tsx`) to comfortably cover a
   scene several times the size of a default primitive cluster.

## Light-settings panel: activate/edit confusion + position control — FIXED
Your report: editing a setting's sliders seemed to overwrite/fight with other settings, and the
editor form had no position control at all.
- **Root cause of the "overwriting" feeling**: activating a setting (clicking its name) and opening
  its editor (the ▼ button) were two separate, unlinked actions. If you left setting A's editor open
  from before and then activated setting B instead, A's sliders stayed visible and "worked" (their
  values did save) but produced NO visible change in the viewport, since B was the one actually
  live — reads exactly like "this input group is stuck/broken." Fixed: clicking a setting's name to
  activate it now also opens its own editor, so what's expanded is always what's actually live.
  Editor expansion is also no longer exclusive — multiple settings' editors can be open (and edited)
  at once, per your explicit "you can select multiple settings as well," each still writing only to
  its own setting (`LightSettingsPanel.tsx`'s `expandedIds` array, replacing the old single
  `editingId`).
- **"each new setting shall by default have the default light values"**: `addLightSetting` used to
  snapshot each light's CONCRETE current values into the new setting at creation time. Changed to
  empty overrides (`{}` = "no change, track the light's own live base value") instead — matching the
  convention `addLight` already used when adding a light to EXISTING settings. The snapshot approach
  meant a setting silently went stale the moment you changed a light's base color in `LightingPanel`
  afterward (frozen at creation-time values instead of tracking the current default), which was
  itself contributing to the "settings fighting each other" impression.
- **Position control**: `SettingLightRow` (`LightSettingsPanel.tsx`) gained a compact X/Y/Z row per
  light (skipped for ambient lights, which have no position) — `LightSettingOverride.position` was
  already in the data model from the start, it just had no UI before this.
- Live-verified via a throwaway Playwright probe (deleted after use): activating a setting opens its
  editor, expanding a second setting's editor alongside it, editing each one's position field
  independently without the other's displayed value changing — no console/page errors.

## Direction indicators for projectors and cameras
- **Projectors — DONE**: `Scene/ProjectorLight.tsx` now shows a `THREE.SpotLightHelper` (cone +
  line to its aim point) while selected, via the exact same `useHelper`-while-selected convention
  `SceneLights.tsx` already uses for directional/point lights. Live-verified via a throwaway
  Playwright probe (deleted after use): select/deselect/reselect a projector, no console/page errors.
  This also incidentally resolves the separate "no viewport wireframe for a projector's cone" open
  question below — `SpotLightHelper` draws exactly that (a 4-sided pyramid from the light to its
  cone edge at `light.distance`, using the light's real `angle`), so no separate gizmo was needed.
- **Cameras — DONE**: `Scene/CameraBookmarkIndicators.tsx` draws a small static frustum wireframe
  for every saved `CameraBookmark`, per your "frustum/icon per saved bookmark" answer. Built on
  three's own `THREE.CameraHelper` (same "reuse the built-in helper class" convention as
  `SpotLightHelper`/`useHelper`) against a throwaway `PerspectiveCamera` positioned/aimed from the
  bookmark's own `position`/`target` — never rendered through, purely a locator prop. A bookmark
  saves no FOV/near/far (see `CameraBookmark`'s doc comment), so this uses a fixed representative
  FOV/range for the visual; it's a "here's a saved view and roughly which way it looks" icon, not an
  exact preview of that view's frustum. Live-verified via a throwaway Playwright probe (deleted
  after use): saved a bookmark, confirmed the indicator mounts with no console/page errors.

## Environment-preset camera freeze — FIXED
Root cause: `<Environment>` (`SceneCanvas.tsx`) suspends via `useLoader` while fetching the HDRI
from Poly Haven, and was rendered with NO local `<Suspense>` boundary around it. React-three-fiber's
`<Canvas>` wraps its whole tree in one implicit `<Suspense fallback={null}>` — an unwrapped
suspension anywhere inside bubbles all the way up to THAT boundary, which un-mounts everything under
the canvas (`OrbitControls` included) until the fetch resolves. That's what looked like "the camera
freezes": switching to a preset briefly took down the entire scene, not just the background.
Fix: wrapped just the `<Environment>` element in its own local `<Suspense fallback={null}>` (same
pattern this file already uses for `GltfMesh`/texture loads) — scopes the suspension to that one
component instead of the whole canvas, so the camera/controls/rest of the scene stay live and
interactive while the HDRI loads in the background. Live-verified via a throwaway Playwright probe
(deleted after use): switched to the "City" preset, dragged the camera immediately after — no
freeze, no console/page errors.

## Per-light/per-attribute schedule transitions — DONE
Per your explicit pick from the "polish items" list. `LightScheduleStep` gained an optional
`attributeTransitions?: Record<lightId, {position?, color?, intensity?}>` (`types.ts`) — any
unset attribute still falls back to the step's own uniform `transitionSec`, so a schedule with no
overrides configured behaves byte-for-byte the same as before this feature existed.
`lightSettings.ts`'s `resolveScheduleLightProps` now computes a separate transition fraction per
light per attribute (`fracFor`) instead of one shared `transitionT` for the whole step; `active`
(on/off) has no separate override slot -- its cross-fade rides on `intensity`'s own transition
fraction, same as before. New "⚙" button per step (`Panels/LightSettingsPanel.tsx`'s
`StepAttributeTransitions`) expands a per-light Position/Color/Intensity seconds table, blank =
inherit the step default (shown as the field's placeholder so "unset" is legible, not just empty).
Live-verified via a throwaway Playwright probe (deleted after use): set one light's position
override to 3s, played the schedule for 1.5s — no console/page errors.

## Open Questions
- ~~A projector's cone/frustum has no viewport wireframe visualization yet...~~ — RESOLVED as a side
  effect of the projector `SpotLightHelper` above.
- ❓ Per-light shadow customization (darkness/resolution per individual light rather than one global
  setting) — worth it, or is a scene-wide setting good enough for this app's scale?
- ❓ Library choice for the custom-texture brush's noise (roll-your-own Perlin/simplex vs. a small
  dependency).
- ~~Output format for vector-layer projection~~ — RESOLVED, see "3D→2D round-trip" — real editable
  2D polygons, not just a preview render.
- ~~Backend `pattern_3d_projection_pipeline.py` vs. the frontend raycast-projection plan~~ —
  RESOLVED — direct per-vertex raycasting won (see "3D→2D round-trip"'s "Phases B/C" writeup for the
  reasoning); `pattern_3d_projection_pipeline.py` itself stays untouched, confirmed as your own idea
  sketch, not something to wire up.
- ~~No out-of-the-box custom-shape modeling/sculpting tool exists...~~ — LIKELY RESOLVED: per your
  "the sculpting tool probably already is what I mean" follow-up, what you actually wanted here was
  probably the blanket-distortion effect (now done, see "Surface bump" above), not a general
  Blender-style mesh-sculpting tool. Still parked, not started: the paintable follow-up to the
  procedural bump (see that section's "Not done" note) — reusing this app's own existing
  `DetailMapCanvasOverlay.tsx` paint-canvas precedent, not a real sculpting library/engine (none
  exists off-the-shelf per the research already done here). Say so if you actually did mean a
  general shape-sculpting tool beyond the surface-distortion effect — that's still unscoped.
