# Frontend (react-with-flask/src)

React + TypeScript + Vite, talks to the Flask API in `../../api` (see `api/CLAUDE.md` for endpoint contracts). Routing via react-router; pages mounted simultaneously in `App.tsx` and shown/hidden by CSS (not unmounted) — `/shapes` (`P_Shapes.tsx`), `/stencil` (`P_Stencil.tsx`), `/3d-editor` (`P_3DEditor.tsx`).

## Pages — independent, don't assume shared state
- `P_Shapes.tsx` — the shape editor/canvas. By far the largest and most central page (~4,400
  lines as of the Font Creator extraction below, down from a ~5,185-line peak once that whole
  feature's logic had accumulated inline), with state (shapes, undo/redo, view/zoom, tool
  selection) tightly interlinked throughout, now backed by `stores/editorStore.ts` (Zustand)
  rather than local `useState` for that state — see the store migration note below. An earlier
  attempt to split it per `../../REFACTORING_PLAN.md` (`components/P_Shapes/{hooks,handlers,services}`)
  was abandoned and removed as dead code; a second, current attempt is the category-folder
  restructure below — check which categories exist under `components/P_Shapes/` before assuming a
  piece of logic still lives inline in `P_Shapes.tsx`. Now ~2,200 lines. Floating-panel
  orchestration lives in `components/P_Shapes/FloatingPanels/usePanelToolSelection.ts` (tool-panel
  selection + sibling tool panels auto-minimize to bubbles when another tool panel's tool is
  selected) and `useShapeEditPanelOrchestration.ts`; keyboard shortcuts in
  `hooks/useCanvasKeyboardShortcuts.ts`; per-layer panel memory (remember on layer leave, restore
  on re-enter) uses the shared `hooks/useScopedPanelMemory.ts`. `SmartShapeForm.tsx` helpers/sub-
  editors are split into sibling files in `SmartShape/`. The 3D editor store is composed from
  `scene3DStore.ts` + `meshWrapSlice.ts` + `lightingSlice.ts`.
- `P_Stencil.tsx` — separate page/panel, largely self-contained. Confirmed (by grep, not just historically) that it doesn't import anything from `components/P_Shapes/` — everything under there is P_Shapes-only today, despite this file previously claiming otherwise for a few files. Re-check with a grep before trusting this note if it's been a while.
- `P_3DEditor.tsx` — the 3D object/scene editor (`/3d-editor`, before "Services" in the nav). Basic
  scene editor (insert/arrange primitives + glTF meshes, transform gizmos + numeric inputs, material
  color/roughness/metalness/texture, lighting, camera presets, grouping, undo/redo) is built; see
  `ROADMAP_R3F.md` for full scope and what's still missing (persistence, multi-select, vector-layer
  projection, ...). Fully self-contained under `components/P_3DEditor/` with its own Zustand store
  (`store/scene3DStore.ts`) — deliberately independent of `editorStore.ts`/the 2D shape editor (see
  `ROADMAP_R3F.md`'s "Decisions made so far" for why).
- `P_ImageProcessing.tsx` was removed (ROADMAP item on unifying it with `PixelImage/useImageLayers.ts`) — turned out to be unreachable dead code, not a live page: `App.tsx` only mounts three routes (`/shapes`, `/repetition`, `/stencil`), and nothing anywhere imported it. Deleted rather than spending effort reconciling its duplicated layer/undo model with the real `useImageLayers.ts` hook, per this repo's own dead-code convention.
- Large panels used within `P_Shapes.tsx` (`ChainModulesPanel.tsx`, `SmartShapeForm.tsx`, `CreatePatternPanel.tsx`, ...) now live under `components/P_Shapes/<Category>/` — see the category-folder section below for where each one is.

## State management — Zustand (`stores/editorStore.ts`)
`P_Shapes.tsx`'s view state (`zoom`, `viewBoxCenter`, `isPanning`), tool-selection state
(`shapeType`, `outlineTool`, `brushTool`, `vectorPathTool`), shapes/undo-redo state
(`shapesPerLayer`, `undoStack`, `redoStack`), and transform-handle state (`rotCenterMode`,
`customRotCenter`, `skewPivot` — the "Step 5" `TransformSlice`) all live in `useEditorStore`, not
local `useState` — see `ROADMAP.md` item 11 for the full migration writeup. `undoLast`/`redoLast`
(pop the top undo/redo action, run it, move it to the other stack) are real store actions too, same
as `pushUndoableAction`/`cleanRedoStack` before them — they never touched anything outside
`undoStack`/`redoStack`, so there was no reason for the closures to keep living in `P_Shapes.tsx`. (why Zustand over
Redux/Context, why no immer middleware, the `undoStack`-pushes-at-end-vs-`redoStack`-pushes-at-
front asymmetry). Use selector subscriptions (`useEditorStore(s => s.zoom)`), not whole-store
subscriptions, to avoid unnecessary re-renders. `useEditorStore.getState().field` reads the
current value without subscribing — use this in places that previously needed a `*Ref` mirror to
dodge stale closures (several were deleted during the migration for exactly this reason,
`useTransformHandles.ts`'s `rotCenterModeRef`/`customRotCenterRef`/`skewPivotRef` most recently).
Not every ref in an extracted hook is a Zustand candidate, though: purely transient, single-
consumer bookkeeping (a hook's own rAF id, last raw mouse event during a drag) should stay a
local `useRef` inside that hook — it's read nowhere else, and routing per-frame drag updates
through a store subscription would add re-render/notification overhead for zero benefit. The
test before migrating a ref to the store: does anything OUTSIDE the one hook/component that
declared it actually read it? If not, it's local state that happens to live in a hook, not
under-migrated global state.

## Shared across pages (check callers before editing)
- `types.ts`, `shapeModule.ts` — shape/module data model shared by shape editing and pattern generation.
- `apiCache.ts` — caching layer for API calls to the interface-loading endpoints (smart shapes, lattices, etc.).
- `RandomizerConfigStore.tsx` — global config store (`ConfigStoreProvider` wraps the whole app in `App.tsx`).
- `parameterHelpers.ts`, `reactiveHelpers.ts`, `calcHelpers.ts`, `configStoreHelpers.ts` — value-type helpers for Randomizer/Reactive/Calculation params, used well beyond just the `ParamValueEditors` category (also `P_Shapes.tsx`, `LatticeElementForm.tsx`, `CreatePatternPanel.tsx`, `RandomizerConfigStore.tsx` directly) — stay at this level rather than moving into a category folder for that reason.
- `components/ColorSwatchPicker.tsx` — the swatch-button + popover shell (no palette), factored out of `P_Shapes/InputFields/ColorPicker.tsx` once `P_3DEditor.tsx` needed the same look without that file's `useEditorStore` palette coupling. `ColorPicker.tsx` now composes this internally (palette layered on top via render props) with no API change for its own callers; use `ColorSwatchPicker` directly for any new page-independent color input.

## P_Shapes category-folder restructure (file-relocation phase complete)
`P_Shapes.tsx`'s internals were decomposed by **resource category**, not by screen position or
by layer-type — see `ROADMAP.md` item 11 for the full discussion. Categories live under
`components/P_Shapes/<Category>/`, flat (no shared/private split): a layer type (Shape Layer,
Image Layer, future Font Generator layer, ...) is a *composition* of categories, assembled where
it's used, not a folder of its own. A genuinely generic `InputFields` category (context-free
primitives with no smart-shape-parameter-type coupling) doesn't have any real members —
everything reusable turned out to still be Randomizer/Reactive/Calculation-value-specific once
actually traced, hence `ParamValueEditors` below instead; only create `InputFields` if something
truly context-free gets extracted later.

All 13 category folders are now populated — the two files that were blocked by uncommitted
in-progress feature work (`svg_shape.ts`, `ShapePropsPanel.tsx` — `ShapeStyleOverride`/line-style
editing) landed and got moved once clean. `components/P_Shapes/` currently contains:
- `ParamValueEditors/` — `CalcPicker.tsx`, `ReactivePicker.tsx`, `EasingPicker.tsx`,
  `ParamEditorModal.tsx`, `ListItemEditorModal.tsx`. The cluster of components that edit
  Randomizer/Reactive/Calculation/Seq parameter values, shared between `SmartShapeForm.tsx` and
  `ChainModulesPanel.tsx`. `EasingPicker.tsx` is dead code (not imported anywhere) — flagged, not
  deleted, since it's plausibly meant to be wired into the reactive-input easing work.
  `GroupColorRuleSection.tsx` (`GroupColorRuleSection`/`GroupColorBindingRow`) joined this category
  later — the per-group-key Static/Channel color editor, extracted out of
  `SidePanel/ShapePropsPanel.tsx` once `SmartShape/SmartShapeForm.tsx` needed the identical UI for
  its own pre-insert Color section (operating on local pending state, not a committed
  `ShapeRecord`) — see the Phase 5 follow-up note below for the full writeup.
- `ZoomTools/ZoomInput.tsx` — depends on `stores/editorStore.ts`.
- `LayerList/` — `UnifiedLayersPanel.tsx`, `useUnifiedLayers.ts` (moved from `hooks/`),
  `useLayersSplitPane.ts` (the ShapesList/Layers drag-to-resize splitter — fully self-contained UI
  state, extracted verbatim out of `P_Shapes.tsx`), `useShapesLayerGroups.ts` (owns the
  per-shapes-layer SVG `<g>` group lifecycle — create/remove on layer add/delete, sync
  `--layer-color-*`/`--layer-opacity` CSS vars + the `rect.layer-background-rect` background fill,
  visibility, active-layer marking; extracted verbatim from four adjacent effects in
  `P_Shapes.tsx`). ROADMAP 45: a shapes layer's "Layer Color" modal (right-click the color swatch
  in `UnifiedLayersPanel.tsx`) holds face color, edge color, a drag-to-reorder `colorPriority`
  list (`ColorSource[]`: `'groupRule' | 'individual' | 'layer' | 'type'`, first-with-a-value wins,
  see `useUnifiedLayers.ts`'s `DEFAULT_COLOR_PRIORITY`), and a background-color toggle
  (`ShapesLayerMeta.backgroundColor`). Resolution against actual shapes lives in TWO places that
  must both read the same ordered list: `P_Shapes.tsx`'s per-shape style-override effect and
  `useShapesLayerGroups.ts`'s CSS-var sync (whether `layer.color` is even allowed to win the
  cascade). `edgeColor`/`colorPriority`/`backgroundColor` round-trip through
  `Project/useProjectPersistence.ts`'s save/load payload alongside `color`/`opacity` — check there
  too if adding another per-layer color-related field.
- `PixelImage/` — `SvgImageLayers.tsx` (moved from `components/`), `useImageLayers.ts` (moved
  from `hooks/`), `ImageFiltersPanel.tsx`.
- `CanvasGrid/svg_grid.tsx`.
- `ChainModule/ChainModulesPanel.tsx` — single importer (`P_Shapes.tsx`). Also fixed a
  file/export name mismatch while here: the default export was `ShapeModulePanel` with a
  half-finished "backward-compat" `ChainModulesPanelProps` alias; both are now consistently
  named `ChainModulesPanel`/`ChainModulesPanelProps`.
- `LatticePattern/` — `LatticeElementForm.tsx` (the lattice accordion inside `CreatePatternPanel.tsx`: the pattern owns its lattice as a recipe, only its centre element is ever inserted into the drawing; the old standalone Lattice panel/tool is gone), `CreatePatternPanel.tsx`,
  `latticeCellIndex.ts`, `CurvatureHandleOverlay.tsx`, `useLatticeInsertion.ts`. The last one
  originally held just `handleInsertLatticeAsDumbShapes`/`materializeLatticeCell`/
  `getLatticeCellForShapeId`; `handleLatticeUpdate`/`handleInsertCenterElementCb`/
  `handleInsertLatticeCb` (thin `P_Shapes.tsx` wrappers over the same insertion logic) joined it
  later once re-examined as fitting the existing hook rather than needing their own file.
  `CurvatureHandleOverlay.tsx` corrected an earlier guess from the category discussion (tentatively
  placed under `SmartShape`) — its only real dependency is `LatticeElementForm.tsx`'s
  `CurvatureHandle` type, not anything smart-shape-related.
- `SmartShape/` — `SmartShapeForm.tsx`, `ParameterRenderer.tsx`, `RingHandleOverlay.tsx`,
  `OffsetPointsOverlay.tsx`, `CutOverlay.tsx`, `RingOverlay.tsx`. `RandomizerConfigStore.tsx` was
  considered for this category but confirmed genuinely app-wide (`App.tsx` wraps the whole app in
  its `ConfigStoreProvider`), so it stayed at the shared top level instead.
- `VectorShape/` — `svg_shape.ts` (the category's actual core file — genuinely core vector-shape
  logic, unlike most of what moved earlier, which was thin UI wrappers), `ShapesList.tsx`,
  `CombinationPanel.tsx`, `TextToolPanel.tsx`, `textToRings.ts`, `useShapeBooleanOps.ts` (also now
  holds `handleCombination`/`handleCombinationHoverShape`, the `CombinationPanel`'s dispatcher/hover
  handlers — moved out of `P_Shapes.tsx` alongside the `merge_shapes`/`union_shapes`/
  `substract_shapes` ops they drive).
- `Transform/BoundingBoxOverlay.tsx` — the one file genuinely shared between shape and image
  layers (both have bbox-resize handles).
- `Selection/svg_points.tsx` — per-vertex selection-dot rendering for selected dumb shapes.
  `Selection/useSelectionRendering.ts` — hover/select-flash/visibility/z-order DOM effects.
  `Selection/useShapeHoverAndClick.ts` — the ONE delegated SVG-root listener (mouseover/mouseout/
  click/dblclick) driving hover state, click-to-select, Color Fill's click-to-paint, and
  double-click-to-focus; `selectShapes`/`applyStyleToIds`/`fitToShapes` come in as refs since the
  underlying effect only re-registers on `svgIsReady`.
- `Toolbar/` — `ShapeToolbar.tsx` (left-side drawing tools) + its dependency `ToolBtn.tsx`, and
  `ShapeFooter.tsx` (bottom toolbar strip: undo/redo/grid/zoom). `ShapeFooter.tsx` is a
  composition point (pulls in `ZoomTools`' `ZoomInputUI` alongside its own buttons) that still
  fit `Toolbar` cleanly — composition-heavy chrome files default to `Toolbar` unless they're
  clearly something else. `useColorFillApply.ts` (Color Fill's Simple/Dynamic resolution logic,
  see the Color Fill note below) also lives here — it's Color-Fill-specific, not shared beyond
  `ShapeToolbar.tsx`/`P_Shapes.tsx`/`useShapeHoverAndClick.ts`.
- `SidePanel/ShapePropsPanel.tsx` — the per-shape properties panel (Transform, Style, Line Style
  sections, smart-shape param editing dispatch). Only real importer is `P_Shapes.tsx`
  (`SmartShapeForm.tsx` mentions it only in comments).
- `utils/line-polygon.ts` — pre-existing, from the earlier abandoned split attempt, unrelated to
  this restructure; left where it is.
- `Project/useProjectPersistence.ts` — 14th category, added later (not part of the original
  13-category restructure): the whole File-menu New/Save/Save As/Open pipeline
  (`buildProjectSnapshot`, `saveProjectToBackend`, `resetCanvasForNewOrOpenProject`,
  `restoreShapesIntoLayer`, `openProjectFromBackend`). Not a shape-editing concern like the other
  13 categories — its own self-contained feature, pulled out in one pass like `useFontCreator.ts`
  rather than forced into an existing category it doesn't belong to.

None of these moves have reduced `P_Shapes.tsx` itself since they relocated already-separate
sibling files rather than extracting inline code. **First real instance of the "pull inline state/
handlers out" phase now done, for one feature**: `components/P_FontCreator/useFontCreator.ts`
(896 lines) — all of the Font Creator feature's glyph/variant CRUD, the style-toggle resolution
effect, the italic/bold topology-fallback effect, pair-rule setters, and the text-tool font-layer
layout function, extracted out of `P_Shapes.tsx` in one mechanical pass (no behavior change,
verified via `tsc --noEmit` + a live Playwright pass through every extracted feature) once that
whole feature's logic had accumulated inline across a long build-out and pushed the file to a
~5,185-line peak (down to ~4,400 after). Mirrors the `useImageLayers.ts` precedent exactly — a
category's own hook, not a file split by screen position. `restoreShapesIntoLayer`/
`classifyLayerShapes` (the save/load shape-serialization helpers) deliberately stayed in
`P_Shapes.tsx` at the time since they're shared between font layers and ordinary shapes layers,
not Font-Creator-only — since then they moved too, but into their own `Project` category
(`useProjectPersistence.ts`, see the category-folder list above), not into `P_FontCreator`.
**Still the general pattern to repeat for other areas**: this was one
self-contained feature's logic, not a full pass. Update: image-layer interaction handlers and
lattice/pattern generation wiring (the two areas this note used to flag as untouched) turned out,
on a fresh re-read, to already be fully extracted by later rounds not reflected here at the time
(`useImageLoading.ts`, `useStencilDetection.ts`, `usePatternInsertion.ts`,
`useCreatePatternHandler.ts`, `useLatticeInsertion.ts`) — grepping `ImageLayer`/`Filter`/`Stencil`/
`lattice` in `P_Shapes.tsx` today finds only JSX wiring, no inline handler clusters. The delegated
shape hover/click/dblclick listener was the next genuinely-inline cluster found and moved (see
`Selection/useShapeHoverAndClick.ts` above). The click-to-pick rotate-center/anchor effects moved
next, into `hooks/useCanvasPointPick.ts` (both share the identical "one-shot capture-phase click,
convert via `getScreenCTM().inverse()`" mechanism, just for different consumers — a `hooks/`-level
file since it's genuinely used by more than one category, same precedent as
`hooks/useCloseOnOutsideClick.ts`). The `ChainModulesPanel` `ShapeSelector` click-to-pick effect
moved too, into `ChainModule/useChainShapePicker.ts` (single consumer, so it lives in that category
rather than `hooks/`) — note for next time this pattern comes up: when the extracted hook needs a
function that itself comes from another hook called LATER in `P_Shapes.tsx` than the original
inline effect's position (here, `materializeLatticeCell` from `useLatticeInsertion()`), the new
hook's OWN call site has to move to after that other hook's call, not stay at the old effect's
textual position — passing it as a plain function argument (unlike a closure inside a `useEffect`
body, which only reads it much later at actual click-time) evaluates it immediately. The layer
colorPriority-resolution effect (ROADMAP 45) moved into `LayerList/useLayerColorPriorityResolution.ts`
alongside `useShapesLayerGroups.ts`, and the screenshot-export effect moved into
`hooks/useShapesScreenshotExport.ts` — both were pure effects with no local state, the simplest
kind of extraction (just relocate + pass in the handful of values it reads). A later "implement the
full list" pass (see CHANGELOG) migrated 6 more cross-sibling tool-config values into
`editorStore.ts` (`linePenOptions`/`eraserMode`/`dumbShapeType`/`nSegmentsDump`/`rotationDumb`/
`colorFillConfig`) and extracted 7 more pure effects into their category folders (channel-dependent-
highlight into `Channels/`, mouse-over-drawing-area tracking and the app-data prefetch-on-mount
effect into `hooks/`, grid-background-fill-toggle into `CanvasGrid/`, the `.selected`-class +
pointer-events sync folded into the existing `Selection/useSelectionRendering.ts`, resolved rotate/
skew pivots into `Transform/useResolvedPivots.ts`, layer-names-registry publish into `LayerList/`) —
also deleted the TEMP DEV auto-load-local-image effect (dev-only convenience). File now ~3,161
lines and surely has more self-contained clusters in it, but none have been specifically identified
yet — the next pass should start with a fresh read/grep rather than assuming this list is
exhaustive.

## DOM classname/id convention (ROADMAP: "every interactable item needs a real id" for a future tutorial)
Scheme: kebab-case, `<category>-<specific>` (short but human-readable — e.g. `tool-text`,
`tool-smart-shape`, `text-style-bold` — not literally-everything-spelled-out like
`smart-shape-input-circle-segments-rotation` unless genuinely needed to disambiguate). Custom CSS
classnames follow the same kebab-case convention (already mostly the case app-wide — `bbox-handle`,
`transform-handle`, `selected-shapes-bbox`, ...; no renaming pass needed there).
**Done so far**: `Toolbar/ToolBtn.tsx` (the shared button every simple toolbar tool button goes
through) now sets a real `id={testId}` alongside its existing `data-testid` — since `testId` already
follows this exact scheme, every `ToolBtn` consumer got a real id for free with one change, no
per-site edits needed. `ShapeToolbar.tsx`'s handful of plain (non-`ToolBtn`) `<button>`s that already
had a `data-testid` (`tool-select`, `tool-drawing`, `tool-brush`, `tool-dumb-shape`,
`tool-mode-add`/`tool-mode-substract`, `tool-eraser`, `tool-eraser-radius`, `tool-auto-merge`,
`tool-drag-click-mode`, `tool-lattice`, `tool-color-fill`) got the same `id="<value>"` added
directly. Verified live: 19 real `tool-*` ids present on the page with zero duplicates.
**Genuinely still open, much larger than one pass** — every input field and button across the
other ~14 category folders (`SmartShapeForm.tsx`/`ParameterRenderer.tsx`'s per-param inputs,
`ChainModulesPanel.tsx`'s op params, `LatticeElementForm.tsx`, `ChannelsPanel.tsx`,
`FontGlobalParamsPanel.tsx`, every modal, ...) — filed in `ROADMAP.md`'s "Large, but do anyway"
section as an ongoing sweep to keep applying opportunistically (same convention as the file's own
category-folder extraction pattern) rather than one big-bang pass across dozens of files without
per-area verification.

## Best practice standards (ROADMAP: "continue refactoring per best practice standards")
- **Shared/cross-component state goes in Zustand (`stores/editorStore.ts`), not prop-drilled
  `useState`.** If a new piece of state needs to be read or written from more than ~2 components
  that aren't in a direct parent-child relationship, or needs to survive a component remount, it
  belongs in the store, not local `useState` threaded through props. Local `useState` stays fine
  for state genuinely private to one component (a modal's own open/closed, a form draft before
  commit). When in doubt, check how the equivalent existing state already lives — e.g. `shapeType`/
  `zoom`/`shapesPerLayer` are all store-backed; `ImageLayer`'s `pixels`/`undoStack` intentionally
  is NOT (see `useImageLayers.ts`/`useUnifiedLayers.ts` — a separate, older reducer-based store
  that predates the Zustand migration and hasn't been folded in yet; don't assume everything is
  Zustand-backed without checking which hook actually owns a given piece of state).
- **Reuse existing input components instead of hand-rolling new ones**, especially for parameter/
  input-field groups: `ParameterRenderer.tsx`'s `ParameterRenderer`/`NumericInput`/`TooltipLabel`,
  `ParamValueEditors/`'s Randomizer/Reactive/Calc/Channel pickers, `utils/JoystickSlider.tsx` (now
  with an `inline` layout option), and `ShapeToolbar.tsx`'s new `CompactSliderRow` helper (a
  label+slider+value one-liner) are all meant to be pulled into new panels rather than
  reimplemented per-panel — check these first before writing a new `<input type="range">` block
  from scratch. When an existing component doesn't quite fit, prefer extending it (a new prop) over
  a parallel one-off, unless the use case is genuinely unrelated (e.g. `DetailMapPanel.tsx`'s paint
  canvas has no existing precedent to reuse).
- **Keep components bounded — extract when a file gains multiple unrelated responsibilities or
  crosses roughly 500-800 lines**, following the category-folder convention below rather than
  ad-hoc placement. `P_Shapes.tsx` itself is the standing counter-example (~4,500+ lines) — see
  "P_Shapes category-folder restructure" below for the current state of shrinking it; the
  file-relocation phase is done, the "pull inline state/handlers out into the category folders"
  phase is not — treat any self-contained chunk of `P_Shapes.tsx` (a `useEffect` + its handlers
  that only touch one category's own state) as fair game to extract opportunistically whenever
  you're already touching that area, rather than requiring a dedicated big-bang pass.

## Per-polygon color/optimization architecture — Phase 4 (frontend consumption of structural grouping)
Backend gives a group-capable smart shape's response a `grouping` field (`{groupBy, groupKeys}`)
whenever its generator supports it (circle_sectors/circle_rays -- circle_segments used to be a
third before it was deleted as a redundant special case of circle_sectors(n=1)) -- design
correction (post-Phase-4): this is now ALWAYS present for those shapes, regardless of the
shape's own `meld` setting. It used to be gated behind `meld:false` (the bug this correction
fixed: the common `meld:true` default shape had no per-part grouping at all, so Explode/per-group
color were silently unavailable on it). `meld` now only controls whether touching/overlapping
structural parts get fused server-side before the response is sent (a fused part carries a
compound `groupKeys` entry — see `api/CLAUDE.md`'s structural-grouping section) — it no longer
determines whether `grouping` exists. `types.ts`'s `ShapeGrouping` mirrors the wire shape;
`ShapeRecord.grouping`/`ShapeObjItem.grouping` carry it, index-aligned with the shape's own
`shapeInstance.rings`. `SmartShapeForm.tsx` threads `data.grouping` through its `onInsert`
callback (now taking an optional 8th `grouping` arg) on both insert and update(auto-commit) paths;
`useSmartShapeInsertion.ts` (`insertSmartShape`/`updateSmartShape`) and `useRerollSmartShape.ts`
all store it onto the new `ShapeRecord`.

**Root cause of a related, now-fixed bug:** `useCreateShapes.ts`'s `createShapes` — the one real
choke point every new shape (dumb, smart, chain) passes through on insert — destructured
`shapeObjArr` items into a local `PreparedShape` type on the way to building the final
`ShapeRecord`, and that destructuring/type simply never named `grouping`/`groupColorRule`/
`resolvedColors` even though `ShapeObjItem` (`types.ts`) already declared all three. The value was
silently dropped every time a brand-new smart shape was inserted (fresh via SmartShapeForm's
Insert button, not just Update) — the backend correctly returned `grouping` and
`insertSmartShape` correctly passed it into `createShapes`, but it never survived the trip into
`shapes[id]`, so `canExplode`/`GroupColorRuleSection` never turned on for a freshly-inserted
grouped shape. Fixed by threading `grouping`/`groupColorRule`/`resolvedColors` through every
stage of `createShapes` (the prepare loop, the `PreparedShape` type, the `setShapes` write, and
the undo/redo `finalizedShapeObjArr`) — the same pattern `origin`/`skeleton`/`styleOverride`
already followed there.

`ShapeOriginData` has a `'group-member'` variant (an "Explode" leaf) — `parentId` (a live reference,
repointed whenever the parent shape is replaced-in-place) plus denormalized
`parentShapeName`/`parentArgs` so the leaf still knows how to regenerate even if the parent is later
deleted, and `selection: GroupSemanticSelection` (`{groupBy, keys}`, same wire format the backend's
`resolve_group_selection` consumes — see `api/CLAUDE.md`). New variant rather than folding into
`'module'`: there's no ShapeModuleData/ChainNodeData chain here, the selection is resolved
backend-side only when a real `select_group` chain node needs it.

`components/P_Shapes/SmartShape/useGroupExplode.ts`:
- `explodeShape(id)` — single-axis only (`grouping.groupBy[0]`) for this first slice. Slices the
  parent's own `shapeInstance.rings` directly by matching `groupKeys` position (no backend
  round-trip — `groupKeys` is already index-aligned with the shape's own rings), creates one leaf
  per distinct axis value via the ordinary `createSvgShape` pipeline, and hides (doesn't delete) the
  parent — same "hide, don't delete the shape being replaced" convention `updateSmartShape` already
  uses, so undo is a plain re-show + remove-leaves.
- `recomputeGroupMembers(oldParentId, newParentId, newGrouping, newParentRings, setShapes)` —
  called from both `useRerollSmartShape.ts` and `useSmartShapeInsertion.ts`'s `updateSmartShape`
  right after either replaces a parent shape under a new id. Re-resolves every `group-member` leaf
  whose `origin.parentId` matches, against the parent's fresh grouping/rings: a leaf whose key no
  longer matches anything is DELETED (matches this codebase's "if the ring is gone, delete it, undo
  is the recovery path" convention, not frozen); a leaf that still matches gets its rings replotted
  in place (`shapeInstance.plot(...)`, same id) and its `parentId` repointed at the new id. Not a
  live subscription — re-resolution only happens at those two hooks' own existing explicit commit
  points (a re-roll, or an Update-form auto-commit), same precedent as everything else those hooks
  already do; there is no "recompute on every render" path.

"Explode" button lives in `SidePanel/ShapePropsPanel.tsx`, next to Re-roll — gated on
`canExplode` (single selection, `shapes[id]?.grouping` set — true for a group-capable shape
regardless of its `meld` value now), wired in `P_Shapes.tsx` to `useGroupExplode`'s
`explodeShape`.

**Known gaps, flagged for the next phase (per-group-key color/optimization channels):**
`ShapeGrouping.groupKeys` is a plain `number[][]` (not branded/readonly) — a color-binding map will
likely need to key off a stringified tuple (`JSON.stringify(key)`) rather than the array reference.
Only single-axis Explode exists today; a compound-axis Explode/selector UI is not built. No
Playwright coverage yet for Explode specifically (backend `resolve_group_selection` has unit tests;
the frontend slice was verified via `tsc --noEmit` only in this pass).

## Per-polygon color/optimization architecture — Phase 5 (color as a channel-driven per-group value)
Backend Phase 5 (`api/CLAUDE.md`) resolves a `GroupColorRule` (a default color plus per-group-key
overrides, each a plain hex string or a `ChannelBinding`) against a grouped shape's `group_keys`,
returning a `resolvedColors` snapshot alongside `grouping`. `types.ts` mirrors this:
`ChannelBindingLike = string | ChannelBinding` (a bare hex string IS the Static case — no
`ChannelBinding` wrapper at all, deliberately), `GroupColorRule = { groupBy: string[];
perKeyBindings?: Record<string, ChannelBindingLike>; defaultBinding?: ChannelBindingLike }`, keyed
by `JSON.stringify(projectedKey)`. `ShapeRecord`/`ShapeObjItem` gained `groupColorRule?:
GroupColorRule` and `resolvedColors?: Record<string, string>` as SIBLINGS of `grouping` (not
nested inside it) — `grouping` mirrors the backend's structural response 1:1 with no color
concept, `resolvedColors` is a frontend-owned resolution cache that needs to survive reload.

Rendering (`VectorShape/svg_shape.ts`):
- `groupRingsByColor(rings, groupKeys, groupBy, rule, resolvedColors)` — buckets a shape's rings
  (index-aligned with `groupKeys`) by resolved color, projecting each ring's full group key down to
  `rule.groupBy`'s axes (a rule can color by a SUBSET of the shape's own grouping axes — e.g. by
  `ring` alone on a shape grouped by `[ring, element]`, applying one color to every element in a
  ring). A ring with no resolved-color entry falls back to flat gray, matching the backend's own
  fallback.
- `SvgColorGroupedShape`/`createSvgColorGroupedShape` — one `<path fill-rule="evenodd">` per
  DISTINCT resolved color inside a single `<g>` ("same-colored polygons merge into one path,
  differently-colored ones don't, DOM element count scales with color count not polygon count").
  Structurally identical to the existing `SvgGroupShape` (one shape, multiple `<path>` children) —
  `Selection/useShapeHoverAndClick.ts` needed ZERO changes, since it already resolves a click by
  walking up from the event target to whichever ancestor is registered in `elementToShapeIdRef`,
  regardless of how many `<path>` children sit inside that ancestor `<g>`.

`SmartShape/useGroupColorRule.ts`'s `applyGroupColorRule(id, rule)` — re-POSTs the shape's own
generate request with `group_color_rule` + the shape's current `resolvedColors` (as
`previous_resolved_colors`, so a dangling per-key reference degrades server-side to last-known
color), then swaps the shape's `shapeInstance` for a fresh `SvgColorGroupedShape` and re-registers
it in `elementToShapeIdRef` — the exact "replace shapeInstance in place, same shape id" pattern
`useGroupExplode.ts` already established for Explode.

`Project/useProjectPersistence.ts`'s `buildProjectSnapshot`/`restoreShapesIntoLayer` thread
`groupColorRule`/`resolvedColors` through the smart-shape save/load path (this ALSO required a
backend DB migration — `smart_shapes` had never persisted `grouping`/`styleOverride` either, a
pre-existing gap this pass had to close for `resolvedColors` specifically, not the other two).
Reload reconstructs the color-grouped rendering (not just the geometry) when a saved shape carried
a rule.

**Follow-up pass (Random/Reactive/Optimizing/Calc UI for group color bindings, on top of the above):**
`SidePanel/ShapePropsPanel.tsx`'s `GroupColorRuleSection` now renders one `GroupColorBindingRow` per
binding (the rule's own default plus one per distinct group key) with a Static/Channel toggle:
Static still uses the plain `ColorPicker`; Channel reuses `ParamValueEditors/ChannelParamEditorModal`
AS-IS (the same New/Use/Copy + Random/Reactive/Optimizing/Manual/Calc picker `SmartShapeForm`'s own
dynamic-value params already use) to configure the underlying numeric channel, committing a
`ChannelBoundValue` — plus two more `ColorPicker`s in the row for `gradientFrom`/`gradientTo` hex
endpoints, since the backend now maps a non-Static/non-`manual_color` binding's resolved float onto
a two-color GRADIENT (`api/CLAUDE.md`'s `_resolve_color_binding_spec`) rather than the earlier
hue-wheel placeholder — decided the hue wheel needed replacing rather than building UI on top of a
known-wrong mapping, since a user picking Reactive/Random/Calc/Optimizing for a color had no
control over which colors resulted; a gradient between two explicitly-picked colors is the natural
generalization of the Static case. `preloadedRandomizersData`/`groupColorImageLayers`/
`groupColorShapeLayers` (new props, wired from `P_Shapes.tsx`'s existing `preloadedRandomizersData`/
`imageLayerOptions`/`shapesLayerOptions`) feed the modal's Random/Reactive kind pickers.
`ChannelBoundValue`/`ChannelBinding` (`parameterHelpers.ts`/`types.ts`) both gained optional
`gradientFrom`/`gradientTo` fields for this — absent/undefined on every ordinary numeric use of the
same shape elsewhere in the app.

**Live-testing catch this pass**: `resolve_group_color_rule`'s per-key `jkey` lookup
(`json.dumps(list(sub))`, Python's DEFAULT separators — `"[0, 0]"`, WITH a space) never matched the
keys `GroupColorRuleSection`/`svg_shape.ts`'s `groupRingsByColor` actually build via JS's
`JSON.stringify` (`"[0,0]"`, no space) — every per-key color override made through the real UI
since Phase 5 shipped silently fell back to `defaultBinding`, with no error to surface the mismatch.
Fixed by using `separators=(',', ':')` at every group-color jkey call site (`channels.py`, `api.py`'s
`resolvedColors` response re-keying) to match JS's compact format exactly.

**Known gaps, flagged honestly:** no interactive Playwright click-through of the new modal-based
per-key channel picker UI in a real browser session (only its data-layer contract — the gradient
resolution + the jkey-format fix — verified live via direct HTTP against the real dev servers); a
re-roll/Update-form commit on a grouped shape still does not carry an existing
`groupColorRule`/`resolvedColors` forward onto the replacement shape id (same pre-existing gap
flagged in the earlier Phase 5 note, still not closed).

**Follow-up pass: pre-insert Color section in `SmartShapeForm.tsx`.** Until now `GroupColorRuleSection`
only existed in `ShapePropsPanel.tsx`, editing an ALREADY-COMMITTED `ShapeRecord`'s `groupColorRule`
— there was no way to configure colors before Insert. `GroupColorRuleSection`/`GroupColorBindingRow`
were extracted into `ParamValueEditors/GroupColorRuleSection.tsx` (shared, not duplicated) so
`SmartShapeForm.tsx` could reuse the exact same editor against local pending state (a
`pendingGroupColorRule`/`pendingResolvedColors` pair, not yet written to any `ShapeRecord`). New
Color section (collapsed by default, same chevron pattern as the existing Transform section) sits
directly above Transform, shown only once the live preview's `grouping` is non-empty; `meld` moved
out of the generic param list into its own fixed row directly above it (a real per-shape param,
but conceptually paired with Color since it determines whether parts fuse into compound group keys).

The pending rule now rides along on every debounced preview request as `group_color_rule`/
`previous_resolved_colors` (the same request that already resolves `grouping` — no extra round
trip), and the response's `resolvedColors` drives a new `onPreviewUpdate(polygons, colors?)` second
argument (index-aligned per-part fill) that `VectorShape/useGhostPreviewOverlay.ts` applies directly
to the drag-preview ghost's `<path>` fills — the ghost shows real configured colors before
Insert/Update, not a flat placeholder. `onInsert` grew `groupColorRule?`/`resolvedColors?` trailing
args, threaded through `P_Shapes.tsx` into `useSmartShapeInsertion.ts`'s
`insertSmartShape`/`updateSmartShape`: when both are present alongside `grouping`, the shape is now
built straight away as an `SvgColorGroupedShape` (same rendering `useGroupColorRule.ts` already used
post-insert) instead of a plain flat-fill shape — a color rule configured before Insert renders
immediately, no follow-up edit needed to trigger the first resolve. `useCreateShapes.ts` already
carried `groupColorRule`/`resolvedColors` onto `ShapeRecord` from the earlier fix above, so this
pass only had to feed real values into that existing pipeline. An update-mode auto-commit
(`autoCommitIfUpdate`) carries the pending rule forward too, closing (for THIS specific path only —
not the re-roll/Update-form gap noted above, which remains open) the "editing drops an in-session
color rule" gap. Verified live via a throwaway Playwright probe: confirmed `meld`'s DOM position,
set a color through the real `ColorPicker` UI, confirmed the ghost-overlay `<path>` fills actually
changed to the picked color BEFORE Insert, and confirmed the committed shape + its
`ShapePropsPanel` both show the identical rule after Insert.

**Follow-up pass: Color Fill tool gained Simple/Dynamic modes, third consumer of
`GroupColorRuleSection.tsx` (used by: `ShapePropsPanel.tsx`, `SmartShapeForm.tsx`, and now
`Toolbar/ShapeToolbar.tsx`).** Color Fill's popover renders Fill/Border each as a
`GroupColorBindingRow` plus a separate "None" (transparent) toggle (transparent isn't a real color
a native `<input type="color">` can represent, so it stays outside the row). New
`Toolbar/useColorFillApply.ts` (`applyColorFill(id, config)`) is where Simple vs Dynamic actually
gets applied on click: an UNGROUPED shape's Dynamic Fill/Border resolves its channel ONCE via a new
`/api/resolve-color-binding` POST and bakes the hex into plain `styleOverride.color`/`edgecolor`; a
GROUPED shape's Dynamic FILL instead sets `groupColorRule.defaultBinding` (stays live, existing
`perKeyBindings` untouched) via the existing `applyGroupColorRule`; Border always bakes regardless
of grouping (no "group border rule" concept exists). `useShapeHoverAndClick.ts`'s Color-Fill click
branch and `ShapesList`'s `onSelectShape` color-fill branch both call `applyColorFill` now instead
of `applyStyleToIds` directly — the click handler itself stayed a plain ref-indirection call, only
what it calls changed.
**Live-testing catch**: `hooks/useCloseOnOutsideClick.ts` (used by every toolbar popover, not just
Color Fill's) treated a click landing inside a react-bootstrap `Modal` as "outside" the popover,
because the `Modal` portals its content onto `document.body` — entirely outside the popover's own
DOM subtree the hook checks `.contains()` against. The very first click inside
`ChannelParamEditorModal` (picking a channel kind) closed the whole Color Fill popover and unmounted
the modal mid-interaction, before a Playwright probe could configure anything. Fixed generically by
ignoring a mousedown whose target is inside `.modal`/`.modal-backdrop` — fixes every menu using this
hook, not a Color-Fill-local patch.

## Conventions
- New page-specific logic goes in that page's own file/folder, not shared `components/`/`hooks/`, unless a second page will actually reuse it.
- When extracting from `P_Shapes.tsx`, prefer the category-folder structure above over ad-hoc
  extraction. Move only the files that actually belong to one category; if a helper module is
  used well beyond that category (check callers first, don't trust an existing doc note — grep),
  leave it at the shared top level instead of dragging it into a category folder it doesn't
  really belong to.
- When moving a file into a category folder: check for non-static references too, not just
  `import` statements — inline `import('./path').Type` type-only expressions and path references
  inside comments are easy to miss with an import-statement-only grep.

## Browser/UI verification — Playwright
There is no Playwright *tool* — it's a CLI test runner installed in this project (`@playwright/test` in `package.json`), invoked via Bash, not ToolSearch. Config at `react-with-flask/playwright.config.ts`, specs in `react-with-flask/tests/` (e.g. `shapes.spec.ts`). Run from `react-with-flask/`: `npx playwright test` (or `npm run test:e2e`). It runs on its own dedicated port **5175** (not 5173) and spins up its own `npm run dev -- --port 5175 --strictPort` webServer automatically — it never touches, reuses, or kills whatever's running on the normal dev ports (5173/5000), so it's always safe to run even while the user has their own dev session open. For one-off manual checks (not a committed spec), write a throwaway spec under `tests/_probe_*.spec.ts` and delete it immediately after use — don't leave probe files committed.
- `Library/` — global library (saved shapes + patterns): `libraryHelpers.ts` (channel collection/import), `userShapes.ts` (library shapes as presets, synced from `stores/libraryStore.ts`), `patternMotif.ts` (motif collection / id remap, `LibraryPatternPayload`), `SaveToLibraryModal.tsx`. Backend: `api/db/persistence.py` `*_library_item`, routes in `routes/persistence.py`.
- **Image layers in generate requests**: a generator parameter named `image_layer` (Voronoi Lattice, Vein Network) renders as an image-layer picker (`SmartShapeInputs.renderInput`), and every caller that generates such a shape sends `input_layers: buildInputLayersPayload(imageLayers, [args, ...])` (`LatticePattern/patternImageLayers.ts`; it collects the ids under the keys `layer_id` and `image_layer`). Callers: `LatticeElementForm`, `SmartShapeForm`, `CreatePatternPanel` (preview, commit via `useCreatePatternHandler`, Stamp/Fill), `SavedPatternForm`, `Channels/useChannelLiveUpdate`, and project load (`Project/useProjectPersistence.restoreShapesIntoLayer`, from the saved layers). A new caller of `/smart-shapes/generate` or `/lattice-elements/generate` must do the same, or an image-following shape silently loses its image. The lattice form shows the response's `warnings`.
- **Colour sources and colour fitting**: params named `*_color` (string default) render as `SmartShape/ColorSourceInput.tsx` (our colour picker or a colour image) and `palette` as `PaletteInput` (list of those), via `SmartShapeInputs.renderInput`. A group colour rule's `imageFit` (types.ts) is edited in `GroupColorRuleSection` ("Fit colours to an image", offered on placed shapes only: `allowImageFit`), applied by `useGroupColorRule` through `/api/resolve-group-color-rule` with the shape's current rings (`group_geoms`) and `input_layers`; the rule logic (`flattenHierarchicalRule`, `migrateFlatToHierarchical`, axis helpers) lives only in `groupColorRuleHelpers.ts` (the component file exports components only, for Fast Refresh).
