# Tutorial / Help System — Design Doc

- idea:  as we want to have our text dual purpose as tutorial message and as wiki we need to seperately classify explanatory text: this tool does this and that. vs tutorial command "Click here to do xxx..."

This is a design/spec document, not an implementation. It scopes and answers ROADMAP.md's Active-
section item ("look at the tutorial item in postponed section...") and supersedes the postponed
item 70 write-up ("Tutorial system: track tutorial completion..."), which was correctly flagged
"too large" for a single pass — this doc is the scoping pass that makes it buildable in slices. See
the Phasing section for exactly which slice(s) item 70 maps onto.

Everything below assumes the reader has read `react-with-flask/src/CLAUDE.md`, specifically the
"P_Shapes category-folder restructure" list (the app's tool/category inventory) and the "DOM
classname/id convention" section (kebab-case ids like `tool-brush`, already applied to most
toolbar buttons) — this design targets elements by that existing id scheme rather than inventing a
new one.

---

## 1. Content model

**Structure: Chapters → Subchapters → Steps.** A Chapter is a topic ("Drawing Tools", "Smart
Shapes", "Layers"). A Subchapter is one coherent lesson inside it ("The Brush Tool", "Freehand vs
Click-Polygon"). A Step is one screen/beat inside a subchapter — one highlight target, one prompt,
one optional required action. This three-level nesting matches the granularity the user asked for
("chapters and subchapters") while giving the run-time engine something finer than a whole
subchapter to advance through.

**Authoring format: plain TypeScript data, not MDX.** Concretely, one object per subchapter:

```ts
// components/Tutorial/content/brushTool.ts
export const brushToolSubchapter: TutorialSubchapter = {
  id: 'brush-tool',
  chapterId: 'drawing-tools',
  title: 'The Brush Tool',
  keywords: ['brush', 'freehand', 'draw', 'line', 'pen'],
  summary: 'Draw freehand lines and strokes directly on the canvas.',
  steps: [
    {
      id: 'brush-tool-select',
      highlightTargetId: 'tool-brush',
      allowedToolIds: ['tool-brush'],
      prompt: 'Click the Brush tool to select it.',
      completion: { type: 'toolSelected', toolId: 'brush' },
    },
    {
      id: 'brush-tool-draw',
      highlightTargetId: 'canvas-svg-root',
      allowedToolIds: ['tool-brush'],
      prompt: 'Draw a line by clicking and dragging on the canvas.',
      completion: { type: 'event', event: 'shape-drawn' },
      learnMore: 'brush-tool-detail', // -> a deeper wiki-only subchapter, no run-time steps
    },
  ],
};
```

Why TS objects over MDX/JSON:
- The codebase has zero MDX/markdown-rendering infrastructure today (no `next-mdx-remote`, no
  markdown-it) — introducing one just for tutorial prose is a new dependency for a feature this
  doc is trying to keep small per-slice. Plain objects need nothing new.
- Content needs to reference **live app concepts** (`highlightTargetId`, `allowedToolIds`,
  `completion` predicates) that are themselves TypeScript types — authoring content *as* TS gets
  type-checking on those references for free (`tsc --noEmit` catches a typo'd tool id or a dangling
  `learnMore` reference at build time, the same safety net this repo already leans on everywhere
  else per `src/CLAUDE.md`'s conventions).
- Prose bodies (the actual "learn more" paragraph) can still be long-form strings with embedded
  `\n\n` paragraphs or a small array of `{heading, body}` blocks — no need for real markdown/JSX
  rendering, a simple whitespace-preserving `<p>` mapper is enough. If richer inline formatting
  (bold, links to other subchapters) is ever needed, JSX-returning content is trivially compatible
  with this shape (content can carry `bodyRenderer?: () => ReactNode` instead of `body: string`)
  without a format migration.

**File layout**, mirroring the existing category-folder convention: `components/Tutorial/content/
<category>.ts`, one file per app category (`drawingTools.ts`, `smartShapes.ts`, `latticePattern.ts`,
`layers.ts`, `colorFill.ts`, `vectorPath.ts`, `general.ts`, ...) — same mapping as the `P_Shapes/
<Category>/` folders already established, so "where does the Lattice tutorial content live" has an
obvious answer by analogy. A single `content/index.ts` aggregates them into one `ALL_CHAPTERS:
TutorialChapter[]` array, which is the one thing the rest of the system imports.

**Keyword search.** Every subchapter (and, optionally, every step) carries a `keywords: string[]`
plus `title`/`summary`. Search is a plain client-side filter over `ALL_CHAPTERS` —
title/summary/keywords substring-matched (lowercased), no search backend or index needed given the
corpus is at most a few hundred short records living in memory already. A simple scoring bump
(exact title match > keyword match > summary match) is enough; this does not need Fuse.js or any
fuzzy-search library for a corpus this size, though nothing here blocks adding one later if the
corpus grows and substring matching stops feeling good enough.

**Dual-purpose as wiki/help, not just a guided run.** This is the key design constraint and it
falls out almost for free from the content model above: a subchapter's `steps` are ONLY consumed
by the *guided-run* renderer (the spotlight/highlight overlay, described in §3). The *wiki* view
(a standalone Help page/panel) instead renders each subchapter as a static article —
`title` + `summary` + the `learnMore` deep-content + a "Run this as a guided walkthrough" button
that hands the same subchapter off to the guided-run engine. In other words: **one content
tree, two renderers** — a passive "read the article" renderer and an active "highlight things
on the real canvas and wait for you to act" renderer. Neither renderer needs its own copy of the
prose. This directly satisfies the "dual purpose function as a wiki or help section" ask without
maintaining two content sets (see §7 for how tutorial *depth* also reuses this same single tree).

---

## 2. Interaction model / automation level

Standard practice for in-app product tours (the driver.js/intro.js/shepherd.js family, and the
native tours in tools like Figma/Notion/Linear) converges on **spotlight-and-wait**, not passive
video: highlight the real UI element, show a prompt, and advance either when the user performs
the real action or when they click Next to skip performing it. Fully passive video/GIF walkthroughs
are used for *marketing* material (a landing page, a changelog announcement) precisely because they
can't be interacted with — inside the product itself, the dominant pattern is having the user
touch the actual tool being taught, because it's the only way "muscle memory" from the tutorial
transfers to unguided use. This app's toolset is manipulation-heavy (drag to draw, drag to insert
a lattice cell, drag transform handles) — a video would only show *that* it works, not build the
motor pattern of *how*.

**Recommendation: per-step semi-automation, matching the user's own "or maybe the action is
performed when clicking next if the user hasn't done it yet" instinct exactly.** Concretely, each
step declares a `completion` predicate (see the `brushToolSubchapter` example in §1) of one of a
few kinds:

- `toolSelected` — advances automatically the instant `editorStore`'s active tool matches. No
  Next-button fallback needed since this is a single click with no ambiguity — but Next still
  exists as an escape hatch for a user who already knows the tool and wants to skim.
- `event` — advances on a named app event (`shape-drawn`, `layer-added`, `lattice-inserted`, ...)
  broadcast from wherever that action already completes in the real code (see §3 for exactly where
  to hook this in). This is the "part is required as user input like drawing something" case —
  genuinely wait for it, because the point of the step IS the motor action.
- `auto` (no predicate) — a pure explanation step with nothing to click or do (e.g. "Here's what
  the parameters panel controls" pointing at a static panel) — advances only via Next, since
  there's no action to detect.
- Every non-`auto` step ALSO exposes Next as an unconditional advance, per the user's own "or maybe
  the action is performed when clicking next if the user hasn't done it yet" idea: clicking Next on
  an unmet `event`/`toolSelected` step **performs the action programmatically** where that's
  feasible (selecting the tool via `useEditorStore.getState().setShapeType(...)` costs nothing to
  simulate) and **just skips ahead without faking it** where it isn't (you cannot synthesize "the
  user dragged a brush stroke" — Next on a drawing step simply moves on without a stroke existing,
  same as skipping). This gives low-effort users a true "just let me click through" path without
  the system lying about what happened.

This answers the "should tool selection be automated but drawing be user input" question directly:
**yes** — cheap, unambiguous, non-creative actions (select this tool, open this panel, toggle this
checkbox) are auto-completable and Next-simulatable; actions that only mean something if a human
actually performed them (draw a shape, drag a handle to a specific place, pick a color) are
wait-for-real-completion, with Next as an explicit "skip, don't fake" escape hatch. This is also
exactly the driver.js/shepherd.js norm — those libraries don't have opinions about "did the user
really do it," they just advance on a DOM/state event you supply, which is what `completion.event`
models.

---

## 3. Tool-locking + visual highlighting mechanism

**New Zustand slice: `TutorialRunSlice` in `stores/editorStore.ts`** (or a sibling store,
`stores/tutorialStore.ts` — see the phasing note in §9 for why a separate store is probably
right), following the exact slice pattern already documented at the top of `editorStore.ts` (a
plain object of state + setter actions, no immer, `getState()` reads for non-reactive call sites):

```ts
interface TutorialRunSlice {
  isRunning: boolean;
  activeChapterId: string | null;
  activeSubchapterId: string | null;
  activeStepId: string | null;
  allowedToolIds: string[] | null;   // null = no restriction
  highlightTargetId: string | null;  // a real DOM id, per the existing kebab-case convention
  startRun: (subchapterId: string, depth: TutorialDepth) => void;
  advanceStep: () => void;
  goToStep: (stepId: string) => void;
  endRun: () => void;
}
```

**Highlighting: a single overlay component, `Tutorial/TutorialSpotlight.tsx`**, mounted once near
the root of `P_Shapes.tsx` (same level as `CanvasContextMenu`). On every `highlightTargetId`
change, it does `document.getElementById(highlightTargetId)`, reads `getBoundingClientRect()`, and
renders a fixed-position ring/pulse (a CSS box-shadow "cutout" is the simplest approach — a
full-viewport semi-transparent scrim with a `border-radius` hole punched via a large
`box-shadow: 0 0 0 9999px rgba(0,0,0,.5)` on a small absolutely-positioned div matching the
target's rect) plus an optional arrow/callout pointing at it. Because this keys off a real DOM
`id`, and the existing convention (`src/CLAUDE.md`'s "DOM classname/id convention" section) has
already put ids on most `tool-*` buttons, most drawing-tool tutorial steps need zero new
instrumentation to highlight — they just reference the id that's already there. Non-toolbar
targets (a specific panel section, the canvas itself, a specific shape in the shapes list) are the
main place new ids are still needed — tracked as ordinary "give this element a real id" work
alongside the pre-existing sweep noted in `src/CLAUDE.md` (the "Genuinely still open" paragraph
under the id-convention section), not a new parallel effort.

A target that's currently off-screen or inside a collapsed/closed panel needs a "reveal" step
before highlighting — model this as the step's `highlightTargetId` plus an optional
`revealAction: () => void` the engine calls first (e.g. "open the Layer panel" is scripted the same
way tool-selection is auto-performed on Next in §2).

**Tool-locking.** `allowedToolIds` is enforced at the single choke point every tool switch already
goes through — `editorStore`'s tool-selection setters (`setShapeType`, `setOutlineTool`,
`setBrushTool`, `setVectorPathTool`, per the "tool-selection state" list in `src/CLAUDE.md`'s
Zustand section) and `ShapeToolbar.tsx`'s button `onClick`s that call them. The cleanest
implementation given how those setters already work: a thin guard inside the store's own actions —
`if (get().allowedToolIds && !get().allowedToolIds.includes(nextToolId)) return;` — rather than
disabling every `ToolBtn` individually from outside. This means locking is enforced centrally
(one check, in the store) even though the buttons that trigger it live in half a dozen different
category folders — no per-button awareness of "is a tutorial running" needed. Locked-but-visible
buttons should still render (with a `disabled`/dimmed look driven by `allowedToolIds` via a
selector, e.g. `ToolBtn.tsx` reading `useEditorStore(s => s.allowedToolIds === null ||
s.allowedToolIds.includes(id))` for its own `disabled` prop) rather than being hidden — hiding
tools mid-tutorial would be disorienting since the whole app chrome would visibly shrink and
reflow.

**Event bus for `completion: { type: 'event' }`.** Rather than threading tutorial-awareness into
every drawing hook, add one tiny pub/sub (`components/Tutorial/tutorialEvents.ts`, a plain
`Map<string, Set<() => void>>` or a `mitt`-style 20-line emitter — no new dependency needed) and
have the handful of already-existing completion points fire a named event: `useCreateShapes.ts`'s
`createShapes` (fires `shape-drawn`/`shape-inserted`), `useLatticeInsertion.ts`'s insertion
functions (fires `lattice-inserted`), `useUnifiedLayers.ts`'s add-layer action (fires
`layer-added`), etc. These are exactly the same choke points already identified and named in
`src/CLAUDE.md`'s category list — the tutorial system rides on hooks that already exist and
already centralize the relevant action, it does not need new interception logic scattered through
`P_Shapes.tsx`. `TutorialRunSlice`'s `advanceStep` subscribes to the current step's named event
while active and unsubscribes on step change.

---

## 4. Navigation

Every subchapter/step in the guided-run UI renders three affordances, matching the ask exactly:

- **Skip** — ends the current subchapter's guided run immediately (marks it skipped, not
  completed, in the progress store — see §6) and returns to wherever the tutorial was launched
  from (the Help panel, or the first-run prompt).
- **Next** — advances one step (auto-performing/skip-completing per §2's rules). At the last step
  of a subchapter, Next moves to the next subchapter in chapter order (or ends the run at the end
  of the last chapter).
- **Learn more** — present per-step wherever a step has a `learnMore` reference (see the
  `brushToolSubchapter` example). Clicking it does NOT end the guided run; it opens the same wiki
  article renderer from §1 in a side panel/modal *over* the still-highlighted canvas, so the user
  can read deeper detail without losing their place. Closing it returns to the exact step they
  left.

**Branching ("learn about A vs B vs C").** Modeled as a step whose `completion` is a
`{ type: 'choice', options: [{label, nextStepId}, ...] }` rather than a tool/event predicate — the
step renders its options as buttons instead of waiting for canvas interaction, and `advanceStep`
takes an explicit `stepId` argument (`goToStep`) rather than always going to the literal next array
index. This is why `steps` should be addressed by `id` and traversed via an explicit `nextStepId`
resolution (default: next array entry; a choice step overrides it) rather than a bare array index —
branching requires steps to not be strictly linear.

---

## 5. The chronological playbook (initial content outline)

This doubles as the actual tutorial content (per §1 — the playbook below is written at
chapter/subchapter granularity, matching what a content author would create as one file per
chapter under `components/Tutorial/content/`). Ordered roughly by "what a brand-new user needs
before the next thing makes sense," drawn from the real tool/category inventory in
`src/CLAUDE.md`.

1. **Chapter: Orientation** (no tool locking, pure explanation)
   - Canvas basics: pan, zoom, the toolbar layout, undo/redo.
   - Layers concept: what a "shapes layer" vs "image layer" is, the `UnifiedLayersPanel.tsx` list.
2. **Chapter: Drawing Tools**
   - Freehand / Click-Polygon (`outlineTool`).
   - Brush (`tool-brush`, draw-brush vs click-brush).
   - Eraser.
   - Dumb shapes (rectangle/circle/polygon primitives, drag vs click insertion mode).
3. **Chapter: Vector Path**
   - Drawing a vector path.
   - Editing points, Split Path (+ its snap-to-vertices toggle).
   - *(forward-looking note, not a tutorial promise: if/when a Join Path tool from ROADMAP.md's
     open item ever ships, it belongs here too.)*
4. **Chapter: Smart Shapes**
   - What a smart shape is vs a dumb shape (parametric vs fixed geometry).
   - Browsing/searching the smart shape picker, Favorites (`smartShapeFavorites.ts` — cite as the
     precedent for "starring" UI if the tutorial ever needs to explain that pattern back to users).
   - Editing parameters (`ParameterRenderer.tsx`, Randomizer/Reactive/Calc value types) — this is
     also a natural **branch point** (§4): "Learn about Randomizer" vs "Learn about Reactive" vs
     "Learn about Calc" as sibling choice options, since a beginner doesn't need all three at once.
5. **Chapter: Lattice / Pattern Insertion**
   - Inserting a lattice, editing a cell, `CreatePatternPanel.tsx`.
6. **Chapter: Color**
   - Basic fill/edge color (`ColorPicker.tsx`).
   - Color Fill tool (Simple vs Dynamic modes).
   - Group Color Rules / Explode (only reachable once a grouped smart shape exists — this
     subchapter's steps should gate on that precondition rather than assume it, since "explode"
     has no meaning on a plain rectangle).
7. **Chapter: Layers & Organization**
   - Adding/reordering/coloring layers, `ShapesList.tsx`, selection.
8. **Chapter: Transform**
   - Move/rotate/skew/resize, rotation-center modes.
9. **Chapter: Saving & Projects**
   - New/Save/Save As/Open (`useProjectPersistence.ts`).

Each chapter above is a **content file**, not a commitment to build all nine in one pass — see §9
for suggested build order (which is deliberately NOT the same as this pedagogical order: build
order optimizes for de-risking the engine first, this list optimizes for what a learner needs
first).

---

## 6. Progress tracking + reset

**Persistence: localStorage, following the exact `smartShapeFavorites.ts` /
`Toolbar/simpleShapeFavorites.ts` convention** (get/set functions wrapping `JSON.parse`/
`JSON.stringify` in `try/catch`, degrading silently to "nothing persisted" on a blocked/full
store — no exception should ever propagate out of a tutorial-progress read/write and break the
app). New file: `components/Tutorial/tutorialProgress.ts`.

```ts
const PROGRESS_KEY = 'tutorialProgress';

type SubchapterStatus = 'unseen' | 'skipped' | 'completed';
type TutorialProgress = Record<string /* subchapterId */, SubchapterStatus>;

export function getTutorialProgress(): TutorialProgress { /* try/catch JSON.parse, {} fallback */ }
export function setSubchapterStatus(id: string, status: SubchapterStatus): TutorialProgress { /* ... */ }
export function resetTutorialProgress(): void {
  try { localStorage.removeItem(PROGRESS_KEY); } catch { /* best-effort */ }
}
```

Keyed by `subchapterId` (not chapter or step) — that's the natural "done or not" unit a user
thinks in, and matches the granularity Skip/Complete already operate at (§4). A chapter's
completion state is always derivable (`every subchapter completed`) rather than stored redundantly.

**Where "Reset tutorial progress" lives:** a button in the Help page (see §8 for the Help page
itself) footer/settings area, calling `resetTutorialProgress()` then re-rendering — matching the
user's explicit ask ("a reset tutorial progress button in the help page"). A confirm step (a plain
`window.confirm`, matching this app's existing low-ceremony confirm usage elsewhere, or a small
react-bootstrap `Modal` if a nicer one is wanted per the Modal precedent in §8) guards against
accidental resets.

**First-run prompt.** On app mount, if `Object.keys(getTutorialProgress()).length === 0` (never
interacted with the tutorial at all) — not merely "not 100% done," since a user who's explicitly
skipped things has expressed an opinion and shouldn't be re-nagged — show a small one-time toast/
banner: "New here? Take a quick tour" → opens the Help page pre-focused on the Orientation
chapter. This directly replaces item 70's "on the first N app starts, if incomplete, prompt" idea
with a lower-friction version: N=1, not N repeated nags, is deliberately preferred here since
being asked more than once per user-declined action is bad practice.

---

## 7. Tutorial depth levels

**One content tree, two depth-driven filters — not two parallel content sets**, per the user's own
"maybe... super quick... or a longer one" framing plus the explicit ask to avoid content
duplication. Concretely, each **step** (not subchapter) gets an optional `depth?: 'quick' |
'full'` tag, defaulting to `'full'` when absent. A step with no explicit tag is assumed core
content included in both. A `'quick'`-only tag doesn't really occur (quick is always a subset);
what actually gets tagged is the *inverse* — steps that are elaboration/nice-to-know get
`onlyInDepth: 'full'`. Example: the "Brush" subchapter's two steps in §1 (select tool, draw a
line) are core and run in Quick mode; a hypothetical third step "now try adjusting brush pressure
sensitivity" would carry `onlyInDepth: 'full'` and only appear in the Full run.

The **run engine** (§3's `startRun(subchapterId, depth)`) simply filters `steps.filter(s =>
!s.onlyInDepth || s.onlyInDepth === depth)` before starting — no separate authoring effort, and a
content author writing one subchapter naturally produces both depths by tagging the steps that are
"good to know but not essential" as they write, rather than writing a whole second script. Chapter
selection screen (§8) offers "Quick tour (~3 min)" vs "Full walkthrough" as the two depth choices
in the same picker that lets a user jump straight into one chapter — depth and chapter/subchapter
choice are orthogonal, not two separate global mode toggles buried differently in the UI.

---

## 8. Contextual help entry point

**Extend `CanvasContextMenu.tsx` with a "Help" entry.** Today that menu is a flat list of Copy/
Cut/Paste + Fullscreen, positioned via a fixed-position `<div>` at `contextMenu.{x,y}`, opened by
`useCanvasContextMenu.ts` on right-click, closed via `useCloseOnOutsideClick.ts`. The natural
extension point is a new item in the same `({label, onClick})` array pattern already used there:

```tsx
{ label: 'Help', onClick: () => openHelpFor(resolveHelpTargetId(contextMenu, hoveredShapeId)) },
```

**Resolving "what was right-clicked" to a tutorial section id** needs a mapping table, since the
context menu today is opened generically over the canvas rather than being told what's under the
cursor. Two cases:

- **A specific tool/button was right-clicked** — every `tool-*`/category-prefixed id already
  follows the kebab-case convention in `src/CLAUDE.md`. A single lookup table,
  `components/Tutorial/helpTargetMap.ts`, maps `domId -> subchapterId` (e.g. `'tool-brush' ->
  'brush-tool'`, `'tool-lattice' -> 'lattice-insertion'`). This is a flat, hand-maintained map (a
  few dozen entries, one per taught tool) rather than an inferred/fuzzy match — explicit and
  easy to audit, and it's a natural companion file to add an entry to whenever a new tutorial
  subchapter is authored (a one-line addition, same spirit as registering a new category folder).
  Resolving "what tool/element was right-clicked" reuses whatever `elementToShapeIdRef`/DOM
  `closest()` walk `useShapeHoverAndClick.ts` already does for click-to-select, generalized to walk
  up from `event.target` to the nearest ancestor carrying a real `id` present in the map — not a
  new hit-testing mechanism.
- **A shape/object on the canvas was right-clicked** (not a toolbar button) — map by the object's
  *kind* rather than its instance: a smart shape's `shapeInstance`/`ShapeRecord.origin` already
  distinguishes dumb/smart/module/group-member (per the "Per-polygon color/optimization
  architecture" notes in `src/CLAUDE.md`) — right-clicking a smart-shape instance resolves to that
  shape family's own "Smart Shapes" subchapter, a dumb shape resolves to "Drawing Tools," etc. This
  needs no per-instance metadata, just a switch on the existing origin/type discriminant already on
  every `ShapeRecord`.

Clicking Help opens the same Help page/panel as §6 and §7, pre-navigated (scrolled + expanded) to
the resolved subchapter's wiki article — reusing the passive wiki renderer from §1, not launching
a guided run outright (a right-click mid-work is someone wanting a quick answer, not signing up
for a multi-step spotlight tour that would lock their tools per §3 while they're in the middle of
something). A "Run guided walkthrough instead" button stays available inside that article for
anyone who does want the full spotlight version.

**The Help page/panel shell** itself: a react-bootstrap `Modal` (matching the convention already
used throughout `components/P_Shapes/` — `ChannelParamEditorModal.tsx`, `ParamEditorModal.tsx`,
`UnifiedLayersPanel.tsx`'s modal, etc.) or a persistent side panel — a `Modal` is the better fit
here since Help is an occasional, full-attention detour rather than something used alongside
canvas work like the always-visible side panels. Its own internal structure: a left-hand
chapter/subchapter tree (collapsible, mirroring `UnifiedLayersPanel.tsx`'s existing tree-list
visual style) + a search box (§1) at the top + the selected subchapter's article on the right,
with "Run guided walkthrough" / progress-status badges per §6 alongside each subchapter's entry in
the tree, and the Reset button (§6) pinned at the panel's bottom.

---

## 9. Phasing

Following this repo's own "small, independently-verified slices" convention (see any of the
category-folder extraction passes documented in `src/CLAUDE.md` for the tone: each slice lands,
gets verified — `tsc --noEmit` plus a live Playwright/manual pass — before the next starts).

**Phase 0 — Content model + static wiki, no run engine, no locking, no highlighting.**
Build `TutorialChapter`/`TutorialSubchapter`/`TutorialStep` types, 2-3 real subchapters worth of
content (enough to prove the shape works, e.g. Orientation + Brush Tool), the keyword-search
filter, and the Help `Modal` shell rendering them as plain static articles (no spotlight, no
"guided run" button yet — Learn More/search/browse only). Fully de-risked, zero interaction with
`editorStore.ts` or any drawing hook — pure content + a new self-contained modal. This alone
already satisfies "dual purpose as a wiki/help section" from the user's ask, independent of
everything else.

**Phase 1 — Progress tracking + reset.**
`tutorialProgress.ts` (the favorites-pattern localStorage module from §6), status badges in the
Help tree, the Reset button, and the one-time first-run banner. Still zero canvas interaction —
purely bookkeeping layered onto Phase 0's UI.

**Phase 2 — Guided-run engine: highlighting + navigation, no tool-locking, no action-detection.**
`TutorialRunSlice`, `TutorialSpotlight.tsx` overlay, Skip/Next/Learn-more navigation, and the
choice/branching step type — but every step behaves like the `auto` kind from §2 (Next always
advances, nothing is actually detected or enforced yet). This proves the highlighting/navigation
UX end-to-end using only ids that already exist today (`tool-*` per `src/CLAUDE.md`), without yet
touching the drawing hooks.

**Phase 3 — Tool-locking + real completion detection.**
The `allowedToolIds` guard in `editorStore.ts`'s tool-selection actions, `ToolBtn.tsx`'s
disabled-while-locked rendering, and the `tutorialEvents.ts` pub/sub wired into the actual
completion choke points (`useCreateShapes.ts`, `useLatticeInsertion.ts`, `useUnifiedLayers.ts`,
...) so `completion: { type: 'event' | 'toolSelected' }` steps genuinely wait for and detect the
real action, with Next's "simulate or skip" fallback from §2. This is the highest-risk phase (the
only one that touches shared app state/hooks outside the tutorial's own files) and should land
last, after Phases 0-2 have already validated the content/UX shape works.

**Phase 4 — Depth levels + contextual right-click Help entry.**
`onlyInDepth` step tagging + the Quick/Full picker (§7), and the `CanvasContextMenu.tsx` Help item
+ `helpTargetMap.ts` (§8). Both are additive on top of a working Phase 0-3 system and don't block
each other, so they can land in either order or in parallel.

**Phase 5 — Content completeness.**
Author out the remaining chapters from §5's playbook (Vector Path, Smart Shapes, Lattice, Color,
Layers, Transform, Saving) now that the engine and shell are proven — this is pure content
authoring against a stable API, the same "opportunistic, one category at a time" cadence the
category-folder restructure itself used.

**Mapping to the old item 70 write-up:** item 70's "snapshot state before the tutorial starts so
it can be restored exactly afterward" and "each chapter is its own project loaded in with the
right shapes already on canvas" ideas are deliberately NOT carried forward as a requirement — they
describe a heavier design (synthetic canvas state per chapter, full snapshot/restore) than what's
proposed here, which instead runs the tutorial live on the user's actual current project/canvas.
This is intentional: state-snapshotting was the single biggest reason item 70 was flagged "too
large," and the spotlight-on-real-canvas approach here sidesteps it entirely (no restore step
needed because nothing was swapped out). If a future need genuinely requires isolated
per-chapter canvas state (e.g. a chapter that wants a messy pre-built example project to clean up),
that remains a possible **later, separate enhancement** layered on top of Phase 3+, not a
prerequisite for shipping the rest of this system. Item 70's core "track completion" and "prompt
on first run" ideas are fully covered by Phases 1 and 2 above.

---

## 10. Disposition of the ROADMAP.md item

**Recommendation: yes, mark the "look at the tutorial item in postponed section..." item in
`ROADMAP.md`'s Active/actionable section as done and move it to CHANGELOG.md once this document
exists.** That item's literal ask was "come up with an elegant way on how to implement," explicitly
*not* "build the tutorial" ("what i want you to do is not to create the proper tutorial but come
up with an elegant way on how to implement"). This document is that design: it answers every
sub-question raised (content model, automation level, locking/highlighting mechanism, navigation,
the chronological playbook, progress tracking + reset, depth levels, and the contextual right-click
entry point) with a concrete recommendation grounded in this codebase's existing patterns
(`smartShapeFavorites.ts` for persistence, `editorStore.ts`'s slice convention for run-state,
`CanvasContextMenu.tsx` for the right-click entry, the kebab-case id convention for targeting), and
it explicitly supersedes/subsumes the old postponed item 70 rather than leaving it dangling (§9's
mapping). Actually building any of Phases 0-5 is new, separate, ROADMAP-tracked work — this
document itself should not be treated as "in progress" once written; the follow-up work belongs
back in `ROADMAP.md` as new phase-numbered items referencing this file, at whatever point building
the tutorial system actually becomes a priority.
