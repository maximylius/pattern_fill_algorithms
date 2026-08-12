# P_Shapes.tsx Refactoring Plan

> **2026-08-12:** A prior attempt at the split below (`components/P_Shapes/{hooks,handlers,services}`,
> `P_ShapesCanvas.tsx`, `P_ShapesPanels.tsx`) was written but never wired into `P_Shapes.tsx` and has
> since been deleted as dead code. `P_Shapes.tsx` kept receiving active feature work in the meantime,
> so that extraction is likely stale against current state shape. An e2e test suite now exists
> (`react-with-flask/tests/`, `npm run test:e2e`) to make future extraction attempts safer to verify.
> Investigation found the state (shapes, undo/redo, view/zoom, tool selection) more tightly
> interlinked than this plan assumes — future attempts should favor small, genuinely isolated
> extractions over the broad layered split below.

## Current Status
- **File Size:** ~4,500 lines (single monolithic component)
- **Main Component:** P_Shapes with 80+ state variables and 50+ event handlers
- **Cognitive Complexity:** Very High - Difficult to understand, test, and maintain

## Recommended Architecture

### Layer 1: Custom Hooks (~400 lines total)
Extract state management into isolated, reusable hooks:

| Hook | Purpose | Content |
|------|---------|---------|
| `useShapeState.ts` | Shape data | selectedShapeIds, hoveredShapeId, shapes, clipboard |
| `useToolState.ts` | Tool selection | shapeType, drawingTool, eraserMode, substractMode |
| `useViewState.ts` | Viewport | zoom, viewBoxCenter, isPanning, showGrid |
| `useLatticeState.ts` | Lattice config | latticeElementType, params, preGenerated |
| `useUndoRedo.ts` | History | undoStack, redoStack, action handlers |
| `useRotationCenter.ts` | Rotation | rotCenterMode, customRotCenter, picking |
| `useUIState.ts` | UI state | editingLabel, menuOpen flags, panels |

**Benefits:**
- Each hook is independently testable
- State logic can be reused in other components
- Easier to understand what each hook does
- No circular dependencies

### Layer 2: Components (~1,200 lines total)
Break P_Shapes into focused, single-responsibility components:

**P_ShapesCanvas.tsx** (~400 lines)
- SVG canvas rendering
- Grid and background
- Shape rendering (exterior, holes, selection)
- Ghost polygon preview
- Bounding box display

**P_ShapesPanels.tsx** (~300 lines)
- SmartShapeForm panel
- ChainModulesPanel
- ShapePropsPanel
- CombinationPanel
- LatticeElementPanel

**P_ShapesToolbar.tsx** (already exists, ~250 lines)
- Tool selection buttons
- Tool-specific menus

**P_ShapesList.tsx** (already exists)
- Shape list and visibility

### Layer 3: Services (~330 lines)
Business logic and API integration:

| Service | Purpose |
|---------|---------|
| `shape-service.ts` | Create, delete, rename, transform shapes |
| `lattice-service.ts` | Generate and insert lattice elements |
| `clipboard-service.ts` | Copy, paste, cut operations |
| `svg-manager.ts` | SVG initialization and lifecycle |

### Layer 4: Event Handlers (~1,200 lines)
Pure event handling functions:

| Handler | Purpose | Lines |
|---------|---------|-------|
| `drawing-handlers.ts` | Freehand drawing, click-polygon, substract | ~400 |
| `selection-handlers.ts` | Selection tools, hit testing, bbox | ~300 |
| `eraser-handlers.ts` | Shape/vertex removal, polygon subtraction | ~250 |
| `shape-manipulation.ts` | Rotation, scaling, skewing, dragging | ~200 |
| `keyboard-handlers.ts` | Keyboard shortcuts and navigation | ~100 |
| `pan-zoom-handlers.ts` | Pan and zoom interactions | ~100 |
| `vertex-handlers.ts` | Vertex manipulation | ~100 |

### Layer 5: Utilities (~80 lines)
Pure math and helper functions:

| Utility | Purpose |
|---------|---------|
| `geometry-helpers.ts` | Distance, rotation, polygon clipping, hit-testing |
| `constants.ts` | LATTICE_TYPE_TO_API_NAME, defaults, enums |

## Folder Structure

```
src/components/P_Shapes/
├── P_Shapes.tsx                 (Main orchestrator ~500 lines)
├── P_ShapesCanvas.tsx           (SVG canvas ~400 lines)
├── P_ShapesPanels.tsx           (UI panels ~300 lines)
├── P_ShapesToolbar.tsx          (Toolbar ~250 lines)
├── P_ShapesList.tsx             (List view ~200 lines)
│
├── hooks/                       (~400 lines total)
│   ├── useShapeState.ts
│   ├── useToolState.ts
│   ├── useViewState.ts
│   ├── useLatticeState.ts
│   ├── useUndoRedo.ts
│   ├── useRotationCenter.ts
│   └── useUIState.ts
│
├── handlers/                    (~1,200 lines total)
│   ├── drawing-handlers.ts
│   ├── selection-handlers.ts
│   ├── eraser-handlers.ts
│   ├── shape-manipulation.ts
│   ├── keyboard-handlers.ts
│   ├── pan-zoom-handlers.ts
│   └── vertex-handlers.ts
│
├── services/                    (~330 lines total)
│   ├── shape-service.ts
│   ├── lattice-service.ts
│   ├── clipboard-service.ts
│   └── svg-manager.ts
│
└── utils/                       (~80 lines total)
    ├── geometry-helpers.ts
    ├── constants.ts
    └── types.ts
```

## Implementation Plan (5 Phases)

### Phase 1: Extract Pure Utilities (No Breaking Changes)
**Time:** 2-4 hours
- Extract `geometry-helpers.ts`
- Extract constants
- Update imports

**Deliverable:** No functional changes, just reorganized code

### Phase 2: Extract Custom Hooks
**Time:** 4-6 hours
- Start with `useUndoRedo.ts` (most isolated)
- Extract `useShapeState.ts` (most complex)
- Extract remaining hooks gradually
- Update P_Shapes.tsx imports

**Deliverable:** All state management in hooks, P_Shapes uses hooks

### Phase 3: Extract Event Handlers
**Time:** 6-8 hours
- Start with `keyboard-handlers.ts` (isolated)
- Extract `eraser-handlers.ts`
- Extract `drawing-handlers.ts` (largest, most complex)
- Extract remaining handlers

**Deliverable:** All event logic in separate modules

### Phase 4: Extract Services
**Time:** 3-4 hours
- Extract `shape-service.ts`
- Extract `lattice-service.ts`
- Extract `clipboard-service.ts`
- Extract `svg-manager.ts`

**Deliverable:** All business logic in services

### Phase 5: Extract Components
**Time:** 4-6 hours
- Create `P_ShapesCanvas.tsx`
- Create `P_ShapesPanels.tsx`
- Update main `P_Shapes.tsx` to orchestrate

**Deliverable:** Clear component hierarchy, main component ~500 lines

## Benefits

✅ **Maintainability**
- Each file has single responsibility
- Easier to locate and fix bugs
- Clear dependencies

✅ **Testability**
- Pure functions can be unit tested
- Hooks can be tested with renderHook
- Services can be mocked

✅ **Reusability**
- Geometry helpers can be used elsewhere
- Custom hooks can be reused
- Services are framework-agnostic

✅ **Performance**
- Easier to identify bottlenecks
- Can implement React.memo on components
- Hooks can use proper dependencies

✅ **Collaboration**
- Team can work on different modules in parallel
- Clear separation prevents merge conflicts
- Independent review and testing

✅ **Readability**
- Main component becomes clear orchestrator
- Each module is comprehensible in isolation
- Clear data flow

## Estimated Metrics

| Metric | Before | After |
|--------|--------|-------|
| Main component lines | 3,314 | ~500 |
| Largest file | 3,314 | ~400 |
| Number of files | 15 | 40+ |
| Avg lines per file | 220 | 80 |
| Cognitive complexity | Very High | Low |
| Test coverage potential | ~10% | ~80% |

**Total Effort:** 3-4 days of development + testing

## Risk Mitigation

- **Incremental approach:** Each phase can be independently completed
- **No breaking changes:** Refactor internal structure while keeping same API
- **Git commits:** Create commit for each module extracted
- **Testing:** Add unit tests as modules are extracted
- **Documentation:** Update comments as code moves

## Future Opportunities

After refactoring:
- Add unit tests for geometry helpers
- Add integration tests for workflows
- Implement undo/redo stack visualization
- Create plugin system for custom tools
- Extract canvas rendering to standalone library
- Add keyboard shortcut customization UI
