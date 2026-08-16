# Frontend (react-with-flask/src)

React + TypeScript + Vite, talks to the Flask API in `../../api` (see `api/CLAUDE.md` for endpoint contracts). Routing via react-router; three pages mounted simultaneously in `App.tsx` and shown/hidden by CSS (not unmounted) — `/shapes` (`P_Shapes.tsx`), `/repetition` (`P_Repetition.tsx`), `/stencil` (`P_Stencil.tsx`).

## Pages — independent, don't assume shared state
- `P_Shapes.tsx` — the shape editor/canvas. By far the largest and most central page (~4,500 lines), with state (shapes, undo/redo, view/zoom, tool selection) tightly interlinked throughout. An earlier attempt to split it per `../../REFACTORING_PLAN.md` (`components/P_Shapes/{hooks,handlers,services}`) was abandoned and has been removed as dead code — don't assume that plan reflects the current file, and don't resurrect that structure without checking it against current state shape first. `components/P_Shapes/ImageFiltersPanel.tsx` and `utils/line-polygon.ts` are the only pieces of that split still actually used.
- `P_Repetition.tsx`, `P_Stencil.tsx`, `P_ImageProcessing.tsx` — separate pages/panels, largely self-contained.
- `ChainModulesPanel.tsx`, `SmartShapeForm.tsx`, `CreatePatternPanel.tsx` — large panels used within P_Shapes; treat as their own units.

## Shared across pages (check callers before editing)
- `types.ts`, `shapeModule.ts` — shape/module data model shared by shape editing and pattern generation.
- `apiCache.ts` — caching layer for API calls to the interface-loading endpoints (smart shapes, lattices, etc.).
- `RandomizerConfigStore.tsx` — global config store (`ConfigStoreProvider` wraps the whole app in `App.tsx`).
- `components/` (top-level: `SvgImageLayers.tsx`, `UnifiedLayersPanel.tsx`) and `hooks/` (`useImageLayers.ts`, `useUnifiedLayers.ts`) — reused across multiple pages.
- `parameterHelpers.ts`, `reactiveHelpers.ts`, `calcHelpers.ts`, `configStoreHelpers.ts` — value-type helpers for Randomizer/Reactive/Calculation params, used well beyond just the `ParamValueEditors` UI category below (also `P_Shapes.tsx`, `LatticeElementForm.tsx`, `CreatePatternPanel.tsx`, `RandomizerConfigStore.tsx` directly) — stay at this level rather than moving into a category folder for that reason.
- `ZoomInput.tsx` — reused, but lives with the `view` slice consumers (`ShapeFooter.tsx`), not moved into a category folder yet.

## P_Shapes category-folder restructure (in progress)
`P_Shapes.tsx` is being decomposed by **resource category**, not by screen position or by
layer-type — see `ROADMAP.md` item 11 for the full discussion. Categories live under
`components/P_Shapes/<Category>/`, flat (no shared/private split): a layer type (Shape Layer,
Image Layer, future Font Generator layer, ...) is a *composition* of categories, assembled where
it's used, not a folder of its own. Candidate categories: `VectorShape`, `PixelImage`,
`SmartShape`, `ChainModule`, `LatticePattern`, `ZoomTools`, `Transform`, `Selection`, `LayerList`,
`CanvasGrid`, `Toolbar`, `SidePanel`, `ParamValueEditors`. A genuinely generic `InputFields`
category (context-free primitives with no smart-shape-parameter-type coupling) doesn't have any
real members yet — everything reusable today turned out to still be Randomizer/Reactive/
Calculation-value-specific once actually traced, hence `ParamValueEditors` instead; only create
`InputFields` if something truly context-free gets extracted later.

**Done**: `ParamValueEditors/` (`CalcPicker.tsx`, `ReactivePicker.tsx`, `EasingPicker.tsx`,
`ParamEditorModal.tsx`, `ListItemEditorModal.tsx`) — the cluster of components that edit
Randomizer/Reactive/Calculation/Seq parameter values, shared between `SmartShapeForm.tsx` and
`ChainModulesPanel.tsx`. `EasingPicker.tsx` was already dead code (not imported anywhere) before
this move — flagged, not deleted, since it's plausibly meant to be wired into the reactive-input
easing work rather than actually unused-and-safe-to-remove. The 4 value-type helper modules these
components depend on (`parameterHelpers.ts` etc.) were deliberately **not** moved — see the
"Shared across pages" note above.

**Open questions, not yet resolved** (deliberately left open per-category rather than guessed):
- `ShapeFooter.tsx` / `ShapePropsPanel.tsx` don't fit one category — they're composition points
  pulling from several (`ZoomTools` + `VectorShape` + `CanvasGrid` for the footer; likely
  `VectorShape`/`SmartShape`/`Transform` depending on selection, for the props panel). Might be
  the actual pattern for how a layer type gets assembled, rather than needing their own category.
- `ParameterRenderer.tsx` straddles `SmartShape` (the dispatch logic) and the widgets it renders.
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
  used well beyond that category (check callers first), leave it at the shared top level instead
  of dragging it into a category folder it doesn't really belong to.

## Browser/UI verification — Playwright
There is no Playwright *tool* — it's a CLI test runner installed in this project (`@playwright/test` in `package.json`), invoked via Bash, not ToolSearch. Config at `react-with-flask/playwright.config.ts`, specs in `react-with-flask/tests/` (e.g. `shapes.spec.ts`). Run from `react-with-flask/`: `npx playwright test` (or `npm run test:e2e`). It runs on its own dedicated port **5175** (not 5173) and spins up its own `npm run dev -- --port 5175 --strictPort` webServer automatically — it never touches, reuses, or kills whatever's running on the normal dev ports (5173/5000), so it's always safe to run even while the user has their own dev session open. For one-off manual checks (not a committed spec), write a throwaway spec under `tests/_probe_*.spec.ts` and delete it immediately after use — don't leave probe files committed.
