# Frontend (react-with-flask/src)

React + TypeScript + Vite, talks to the Flask API in `../../api` (see `api/CLAUDE.md` for endpoint contracts). Routing via react-router; three pages mounted simultaneously in `App.tsx` and shown/hidden by CSS (not unmounted) — `/shapes` (`P_Shapes.tsx`), `/repetition` (`P_Repetition.tsx`), `/stencil` (`P_Stencil.tsx`).

## Pages — independent, don't assume shared state
- `P_Shapes.tsx` — the shape editor/canvas. By far the largest and most central page (~4,500 lines), with state (shapes, undo/redo, view/zoom, tool selection) tightly interlinked throughout, now backed by `stores/editorStore.ts` (Zustand) rather than local `useState` for that state — see the store migration note below. An earlier attempt to split it per `../../REFACTORING_PLAN.md` (`components/P_Shapes/{hooks,handlers,services}`) was abandoned and removed as dead code; a second, current attempt is the category-folder restructure below — check which categories exist under `components/P_Shapes/` before assuming a piece of logic still lives inline in `P_Shapes.tsx`.
- `P_Repetition.tsx`, `P_Stencil.tsx`, `P_ImageProcessing.tsx` — separate pages/panels, largely self-contained. Confirmed (by grep, not just historically) that none of them import anything from `components/P_Shapes/` — everything under there is P_Shapes-only today, despite this file previously claiming otherwise for a few files. Re-check with a grep before trusting this note if it's been a while.
- `ChainModulesPanel.tsx`, `SmartShapeForm.tsx`, `CreatePatternPanel.tsx` — large panels used within P_Shapes; treat as their own units.

## State management — Zustand (`stores/editorStore.ts`)
`P_Shapes.tsx`'s view state (`zoom`, `viewBoxCenter`, `isPanning`), tool-selection state
(`shapeType`, `outlineTool`, `brushTool`, `vectorPathTool`), and shapes/undo-redo state
(`shapesPerLayer`, `undoStack`, `redoStack`) all live in `useEditorStore`, not local `useState` —
see `ROADMAP.md` item 11 for the full migration writeup (why Zustand over Redux/Context, why no
immer middleware, the `undoStack`-pushes-at-end-vs-`redoStack`-pushes-at-front asymmetry). Use
selector subscriptions (`useEditorStore(s => s.zoom)`), not whole-store subscriptions, to avoid
unnecessary re-renders. `useEditorStore.getState().field` reads the current value without
subscribing — use this in places that previously needed a `*Ref` mirror to dodge stale closures
(several were deleted during the migration for exactly this reason).

## Shared across pages (check callers before editing)
- `types.ts`, `shapeModule.ts` — shape/module data model shared by shape editing and pattern generation.
- `apiCache.ts` — caching layer for API calls to the interface-loading endpoints (smart shapes, lattices, etc.).
- `RandomizerConfigStore.tsx` — global config store (`ConfigStoreProvider` wraps the whole app in `App.tsx`).
- `parameterHelpers.ts`, `reactiveHelpers.ts`, `calcHelpers.ts`, `configStoreHelpers.ts` — value-type helpers for Randomizer/Reactive/Calculation params, used well beyond just the `ParamValueEditors` category (also `P_Shapes.tsx`, `LatticeElementForm.tsx`, `CreatePatternPanel.tsx`, `RandomizerConfigStore.tsx` directly) — stay at this level rather than moving into a category folder for that reason.

## P_Shapes category-folder restructure (in progress)
`P_Shapes.tsx`'s internals are being decomposed by **resource category**, not by screen position
or by layer-type — see `ROADMAP.md` item 11 for the full discussion. Categories live under
`components/P_Shapes/<Category>/`, flat (no shared/private split): a layer type (Shape Layer,
Image Layer, future Font Generator layer, ...) is a *composition* of categories, assembled where
it's used, not a folder of its own. Candidate categories not yet built:
`VectorShape`, `Transform`, `Selection`, `Toolbar`, `SidePanel`. `VectorShape`'s main file
(`svg_shape.ts`) has had uncommitted changes from other in-progress work sitting on it for a
while — check `git status` before moving it, to avoid tangling someone else's edit into a
structural move. A genuinely generic `InputFields` category (context-free primitives with
no smart-shape-parameter-type coupling) doesn't have any real members yet — everything reusable
today turned out to still be Randomizer/Reactive/Calculation-value-specific once actually traced,
hence `ParamValueEditors` below instead; only create `InputFields` if something truly
context-free gets extracted later.

**Done** — `components/P_Shapes/` currently contains:
- `ParamValueEditors/` — `CalcPicker.tsx`, `ReactivePicker.tsx`, `EasingPicker.tsx`,
  `ParamEditorModal.tsx`, `ListItemEditorModal.tsx`. The cluster of components that edit
  Randomizer/Reactive/Calculation/Seq parameter values, shared between `SmartShapeForm.tsx` and
  `ChainModulesPanel.tsx`. `EasingPicker.tsx` is dead code (not imported anywhere) — flagged, not
  deleted, since it's plausibly meant to be wired into the reactive-input easing work.
- `ZoomTools/ZoomInput.tsx` — depends on `stores/editorStore.ts`, left in place (not moved into
  this category) since it's genuinely shared beyond `ZoomTools`.
- `LayerList/` — `UnifiedLayersPanel.tsx`, `useUnifiedLayers.ts` (moved from `hooks/`).
- `PixelImage/` — `SvgImageLayers.tsx` (moved from `components/`), `useImageLayers.ts` (moved
  from `hooks/`), `ImageFiltersPanel.tsx`.
- `CanvasGrid/svg_grid.tsx`.
- `ChainModule/ChainModulesPanel.tsx` — single importer (`P_Shapes.tsx`). Also fixed a
  file/export name mismatch while here: the default export was `ShapeModulePanel` with a
  half-finished "backward-compat" `ChainModulesPanelProps` alias; both are now consistently
  named `ChainModulesPanel`/`ChainModulesPanelProps`.
- `LatticePattern/` — `LatticeElementPanel.tsx`, `LatticeElementForm.tsx`, `CreatePatternPanel.tsx`,
  `latticeCellIndex.ts`, `CurvatureHandleOverlay.tsx`. The last one corrects an earlier guess from
  the category discussion (tentatively placed under `SmartShape`) — its only real dependency is
  `LatticeElementForm.tsx`'s `CurvatureHandle` type, not anything smart-shape-related.
- `SmartShape/` — `SmartShapeForm.tsx`, `ParameterRenderer.tsx`, `RingHandleOverlay.tsx`,
  `OffsetPointsOverlay.tsx`, `CutOverlay.tsx`, `RingOverlay.tsx`. `RandomizerConfigStore.tsx` was
  considered for this category but turned out to be genuinely app-wide (`App.tsx` wraps the whole
  app in its `ConfigStoreProvider`), so it stayed at the shared top level instead — same reasoning
  as the `parameterHelpers.ts` cluster above. **Known gap in this commit**: `ShapePropsPanel.tsx`'s
  one-line import-path fix for `SmartShapeForm.tsx`'s new location landed on the same lines as
  unrelated in-progress work already sitting uncommitted in that file, so it couldn't be isolated
  via `git apply --cached` — it's applied in the working tree (required for the build to compile)
  but deliberately left uncommitted rather than bundling someone else's unverified changes into
  this move's commit. Whoever picks up `ShapePropsPanel.tsx` next should keep that import line
  when finishing/committing their own change.
- `utils/line-polygon.ts` — pre-existing, from the earlier abandoned split attempt, unrelated to
  this restructure; left where it is.

**Open questions, not yet resolved** (deliberately left open per-category rather than guessed):
- `ShapeFooter.tsx` / `ShapePropsPanel.tsx` don't fit one category — they're composition points
  pulling from several (`ZoomTools` + `VectorShape` + `CanvasGrid` for the footer; likely
  `VectorShape`/`SmartShape`/`Transform` depending on selection, for the props panel). Might be
  the actual pattern for how a layer type gets assembled, rather than needing their own category.
- `TextToolPanel.tsx`/`textToRings.ts` — `VectorShape` or closer kin to the future font-generator
  layer type; not decided since font-generator design hasn't started.
- `svg_points.tsx` — not yet categorized, needs a read before placing.
- `Toolbar`/`SidePanel` are meant to be presentation *shells* (consistent style/structure, fed a
  per-category config) rather than each category reimplementing its own toolbar/panel chrome —
  not yet built, no files moved into them.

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
