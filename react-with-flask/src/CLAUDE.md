# Frontend (react-with-flask/src)

React + TypeScript + Vite, talks to the Flask API in `../../api` (see `api/CLAUDE.md` for endpoint contracts). Routing via react-router; three pages mounted simultaneously in `App.tsx` and shown/hidden by CSS (not unmounted) — `/shapes` (`P_Shapes.tsx`), `/repetition` (`P_Repetition.tsx`), `/stencil` (`P_Stencil.tsx`).

## Pages — independent, don't assume shared state
- `P_Shapes.tsx` — the shape editor/canvas. By far the largest and most central page (~4,500 lines), with state (shapes, undo/redo, view/zoom, tool selection) tightly interlinked throughout, now backed by `stores/editorStore.ts` (Zustand) rather than local `useState` for that state — see the store migration note below. An earlier attempt to split it per `../../REFACTORING_PLAN.md` (`components/P_Shapes/{hooks,handlers,services}`) was abandoned and removed as dead code; a second, current attempt is the category-folder restructure below — check which categories exist under `components/P_Shapes/` before assuming a piece of logic still lives inline in `P_Shapes.tsx`.
- `P_Repetition.tsx`, `P_Stencil.tsx` — separate pages/panels, largely self-contained. Confirmed (by grep, not just historically) that neither imports anything from `components/P_Shapes/` — everything under there is P_Shapes-only today, despite this file previously claiming otherwise for a few files. Re-check with a grep before trusting this note if it's been a while.
- `P_ImageProcessing.tsx` was removed (ROADMAP item on unifying it with `PixelImage/useImageLayers.ts`) — turned out to be unreachable dead code, not a live page: `App.tsx` only mounts three routes (`/shapes`, `/repetition`, `/stencil`), and nothing anywhere imported it. Deleted rather than spending effort reconciling its duplicated layer/undo model with the real `useImageLayers.ts` hook, per this repo's own dead-code convention.
- Large panels used within `P_Shapes.tsx` (`ChainModulesPanel.tsx`, `SmartShapeForm.tsx`, `CreatePatternPanel.tsx`, ...) now live under `components/P_Shapes/<Category>/` — see the category-folder section below for where each one is.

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
- `ZoomTools/ZoomInput.tsx` — depends on `stores/editorStore.ts`.
- `LayerList/` — `UnifiedLayersPanel.tsx`, `useUnifiedLayers.ts` (moved from `hooks/`).
- `PixelImage/` — `SvgImageLayers.tsx` (moved from `components/`), `useImageLayers.ts` (moved
  from `hooks/`), `ImageFiltersPanel.tsx`.
- `CanvasGrid/svg_grid.tsx`.
- `ChainModule/ChainModulesPanel.tsx` — single importer (`P_Shapes.tsx`). Also fixed a
  file/export name mismatch while here: the default export was `ShapeModulePanel` with a
  half-finished "backward-compat" `ChainModulesPanelProps` alias; both are now consistently
  named `ChainModulesPanel`/`ChainModulesPanelProps`.
- `LatticePattern/` — `LatticeElementPanel.tsx`, `LatticeElementForm.tsx`, `CreatePatternPanel.tsx`,
  `latticeCellIndex.ts`, `CurvatureHandleOverlay.tsx`. The last one corrected an earlier guess
  from the category discussion (tentatively placed under `SmartShape`) — its only real dependency
  is `LatticeElementForm.tsx`'s `CurvatureHandle` type, not anything smart-shape-related.
- `SmartShape/` — `SmartShapeForm.tsx`, `ParameterRenderer.tsx`, `RingHandleOverlay.tsx`,
  `OffsetPointsOverlay.tsx`, `CutOverlay.tsx`, `RingOverlay.tsx`. `RandomizerConfigStore.tsx` was
  considered for this category but confirmed genuinely app-wide (`App.tsx` wraps the whole app in
  its `ConfigStoreProvider`), so it stayed at the shared top level instead.
- `VectorShape/` — `svg_shape.ts` (the category's actual core file — genuinely core vector-shape
  logic, unlike most of what moved earlier, which was thin UI wrappers), `ShapesList.tsx`,
  `CombinationPanel.tsx`, `TextToolPanel.tsx`, `textToRings.ts`.
- `Transform/BoundingBoxOverlay.tsx` — the one file genuinely shared between shape and image
  layers (both have bbox-resize handles).
- `Selection/svg_points.tsx` — per-vertex selection-dot rendering for selected dumb shapes.
- `Toolbar/` — `ShapeToolbar.tsx` (left-side drawing tools) + its dependency `ToolBtn.tsx`, and
  `ShapeFooter.tsx` (bottom toolbar strip: undo/redo/grid/zoom). `ShapeFooter.tsx` is a
  composition point (pulls in `ZoomTools`' `ZoomInputUI` alongside its own buttons) that still
  fit `Toolbar` cleanly — composition-heavy chrome files default to `Toolbar` unless they're
  clearly something else.
- `SidePanel/ShapePropsPanel.tsx` — the per-shape properties panel (Transform, Style, Line Style
  sections, smart-shape param editing dispatch). Only real importer is `P_Shapes.tsx`
  (`SmartShapeForm.tsx` mentions it only in comments).
- `utils/line-polygon.ts` — pre-existing, from the earlier abandoned split attempt, unrelated to
  this restructure; left where it is.

None of these moves have reduced `P_Shapes.tsx` itself (still ~7,000 lines) since they relocated
already-separate sibling files rather than extracting inline code. **This is the next phase, not
started**: pulling state/handlers/JSX out of `P_Shapes.tsx` proper into the category folders
above (or new ones) is what will actually shrink it — the file-relocation work above just gave
that phase a place to land things.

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
