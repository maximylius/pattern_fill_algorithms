# Roadmap

Items are numbered `section.item` (e.g. "implement 1.2, 1.3 and 2.4") so they're easy to refer to.
Numbering never changes, even when an item is finished and moves to `CHANGELOG.md`.

## new untracked to dos:

Most of the previous batch is done — see `CHANGELOG.md` for detail (Y-scale-as-%-of-width, dumb-shape
rotation parameter, shape-naming double-increment, selection-tool-does-subtract + rectangle-selection
coverage bugs, split-by-line eraser removal, `c_rel_x` comma-decimal handling, Rndm pill ×-button race
+ randomizer/Seq defaults, calc-field UX). Remaining, grouped by topic:

**Smart shapes**
- Improve the smart shapes center mode: each smart shape already exposes anchor x/y in the UI with a
  "pick on canvas" button (done). Still missing: all 3 offset concepts — anchor xy (now called
  "shift"), `apex_shift`, and `distort` — as 3x2 separately-editable input fields (currently only
  shift is exposed), with clearer names suggested for `apex_shift`/`distort`, and the same
  smaller-paired-inputs layout already used for "scale".

**Drawing tools**
- Add on-canvas control UI handles, starting with the bounding box — designed to be flexible/shared
  across shape types (a common subset of handles, each shape type hooking in its own handler
  functions). Ask before guessing at the interaction design here.
- Ungroup the "Draw Outline" and "Draw Line" tools (currently one split-button), and add a
  drag-drawing vs click-drawing toggle at the bottom.

**Process / infra**
- The app sometimes gets slow/unresponsive — investigate lightweight performance tracking to find
  where the bottlenecks are (some re-render optimization already done).
- Discuss true one-way lines (as opposed to closed polygons) for laser-cutting use cases — every path
  including draw-line currently produces a polygon. Needs a design discussion: how to represent/store
  a true line, and a distinct visual style in the UI (e.g. dashed, red).

## Overnight autonomous pass — morning report


**Bugs you reported live, fixed and verified:**
- "Pick shape from canvas" (module picker) silently failed for any multi-ring shape (circle_segments,
  circle_sectors, ngon-with-cuts, ...) — fixed the click-target lookup to walk up the DOM instead of
  an exact-node match.
- The "Move" (translate) operation in chain modules was a silent no-op — `SHAPE_OPERATIONS` was
  missing a `translate` entry even though the underlying function existed. Also hardened the same
  dispatch path to drop stale kwargs instead of crashing (this is what caused the `zfact` error you
  hit after editing Scale's params).
- Roadmap 2.39 ("subtract mode for simple shapes/lines") turned out to be genuinely broken for the
  simple-shape and click-poly tools, not "already fine" as an earlier note claimed — fixed, and while
  verifying it I found and fixed a real root-cause bug where click-poly could only ever place its
  first point (a `pointer-events` effect was missing `svgIsReady` from its dependency array and so
  never actually ran). Full detail in `CHANGELOG.md`.
- N-Sided Polygon shapes kept getting named "N-Sided Polygon 1" verbatim instead of reflecting the
  actual side count (roadmap 2.27's n-gon special case, previously believed still-outstanding but
  actually a separate, silent bug: the naming code matched on the Python function name, but the
  shape picker's state holds the backend's display name instead, so the check never matched at all).
  Fixed and confirmed live — the suggested name now updates as you change `n` before inserting.

**Roadmap items done this pass** (each individually verified — typecheck, and e2e or a direct
Python check where relevant — and committed separately; full detail in `CHANGELOG.md`):
2.6 / the README's former "input fields" to-do (numeric inputs + list dropdown positioning),
2.43 (New/Link/Copy modal row), 1.6 (image rotation slider), 2.2 (finished + hardened a
startup image auto-load that was already in-progress, uncommitted, before I started), 2.28
(bind-to-cell single-select), 2.15 (lattice pre-sets), 2.7 (list[T] badges + Seq defaults).

**Verified already implemented, no changes needed:** 2.24 (axis ticks + cursor coordinate footer),
2.8 (chain-module live preview), 2.10 (shape smoothing in UI), 0.11 (circular sectors outer-radius
— re-tested directly, scales correctly now).

**Investigated, deliberately not applied — genuinely needs your decision, not a guess:** 1.10
(hide/show-all sync between the layers panel and shapes list). See the "Notes" section near the
bottom for why — it's the same category as 2.14, which was already flagged the same way before this
session.

**Not attempted:** everything tagged `Large` or `Unclear` in the Overview table below, and anything
requiring a product/UX decision I couldn't make on your behalf. I stayed within Easy/Medium items
that had a concrete, checkable "done" state.

**Worth knowing about, found along the way (not fixed, no action taken):** `useImageLayers.ts` and
`P_ImageProcessing.tsx` appear to be dead code — neither is imported/mounted anywhere in the running
app (the live image-layer feature is `useUnifiedLayers`, used by `P_Shapes.tsx`). Also, `npx tsc
--noEmit` has had the same 26-line baseline of pre-existing type errors (ChainModulesPanel.tsx,
SmartShapeForm.tsx, ReactivePicker.tsx, P_Shapes.tsx, line-polygon.ts) throughout this whole
session, unrelated to anything I touched — left alone since fixing them wasn't part of what was
asked, but flagging in case you want a dedicated pass on it.

Ports 5173/5000 were never touched (nothing was listening on them for this whole session — your dev
server wasn't running). All e2e tests pass; the ad-hoc probe specs used to verify things along the
way were deleted before finishing.

*Follow-up, same session:* you then asked me to move Done items out of this file and start on the
`Large` items I'm most confident about — see the next section for the ranking and progress on that.

## Large items — confidence ranking

Per your request: audited every `Large` item first. Five turned out to already exist (moved to
"Already fine" in the Overview table and explained in Notes below: 0.7, 1.3, 2.29, 3.2, 3.6). Of
what's left, ranked by how sure I am of the concrete steps — highest confidence first, since that's
where I'm starting:

1. ~~**2.38** (line dash/dotted custom styles)~~ — **Done.** Turned out to already be fully built
   (dash-segmenting math, style dropdown, custom-element editor); fixed the one real gap (Y height as
   % of width). See CHANGELOG.md.
2. ~~**2.9** (convert smart shape → dumb, undo-aware)~~ — **Done** (the actionable half). Added
   Convert to Dumb / Copy as Dumb buttons to ShapePropsPanel, undo-aware, verified end-to-end. The
   "disallow modification?" half is an open question, tracked separately in Notes below. See
   CHANGELOG.md.
3. **2.33** (iterative lattice deformation) — an exact formula is given, which is unusual for this
   list, but the formula itself has a likely typo (`pt(x1,y2)` mixes an x-subscript with a
   y-subscript) and the "know what the initial vertex was" / last-iteration-only adjustment for
   already-deformed lattices is a real modeling question I'd be guessing at, not just implementing.
4. ~~**2.17** (polygon cutter tool)~~ — **Done.** The actual cutting mechanism turned out to already
   exist and ship (the eraser's "Split by Line" mode) — added the two things actually missing: scope
   (selected vs all-visible polygons) and vertex-snapping. See CHANGELOG.md.
5. ~~**1.5** (combine layers: order/opacity/export)~~ — **Done.** Order + opacity already existed;
   added the combined envelope export (PNG/JPG). The `pixel_to_np_array` hookup wasn't specified
   enough to implement — see Notes below. See CHANGELOG.md.
6. **3.1 / 3.3 / 3.5** (bbox-scale / skew / rotate, direct on-canvas, for dumb/smart/module/lattice) —
   the underlying operations (`ext_scale`/`ext_skew`/`ext_rotate`) exist and a bbox-resize gizmo
   already exists (`BoundingBoxOverlay`) to extend for scale, but skew/rotate need new on-canvas
   drag-handle UI built from scratch, and doing it consistently across all four shape kinds is a
   real amount of new interaction code.
7. **2.20** (Style section: cmap/color/opacity, apply-to-selected/future/kind checkboxes, CSS
   override) — spec is detailed but the "apply to future shapes of a kind" + CSS-cascade-override
   parts touch several systems (creation defaults, per-shape styling, the CSS variable scheme) I'd
   want to map out fully before writing code.

**Not attempting, with reasons** (unranked — these aren't "lower confidence on steps", they're
either genuinely someone-else's-call or open questions, not implementation tasks):
- **1.11** (custom .py script upload) and **2.23** (custom Randomizer/Reactive function editor from
  browser-typed code) — both mean the server dynamically imports/executes code a user supplies
  through the UI. Even for a local single-user tool that's a real code-execution surface; not
  something to build without you explicitly asking for it with that tradeoff in mind.
- **2.26** — the full Pydantic/SQLite data-model rewrite prompt; already flagged as out of scope,
  it would replace the current data model wholesale.
- **0.1, 0.4, 0.6, 2.37, 2.44, 2.46** — each needs a real design decision or architecture choice
  before there's a "the steps" to be sure about (new page's data model; nested-shape click behavior;
  what "rework" means concretely; a full side-panel IA redesign; recursive Randomizer/Reactive
  resolution semantics; cross-cutting SVG-grouping + pattern-id + seed-reuse rules).
- **0.5, 0.8, 1.12** — phrased as open questions/research prompts in the source text, not feature
  asks ("how do I...", "think through...").
- **2.12** — changing `SHAPE_SCALE` from its current hardcoded 1 is a global, hard-to-preview change;
  "sensible" is a judgment call I don't have enough context to make unsupervised.
- **2.18, 3.7, 3.8** — too little detail in the source to know what's actually being asked beyond
  what already exists (unit-cell "deform" mechanism unspecified; lattice line-click interaction needs
  a real UX spec; r_levels already exists and works on every circle-family shape + ngon, unclear what
  more is wanted).
- **3.4** — literal duplicate of 3.1, no separate work needed once 3.1 exists.

#1, #2, and #4 done (see above). #3 (2.33) intentionally skipped for now — flagged above as a formula
I'd be guessing at, not implementing, which doesn't fit "start with those where you know what to do."
#5 (1.5) done too. Remaining, #6 and #7, are genuinely the two I'm least sure about even among
what I'm willing to attempt — both need real design mapping (new on-canvas drag-handle interactions
for #6; several touched systems for #7's CSS-cascade/apply-to-future-shapes semantics) before there's
a concrete "the steps" the way #1-5 had. Pausing the Large-item sweep here rather than starting one
of those without that groundwork.

## Overview

| # | Item | Status |
|---|---|---|
| 0.1 | Create Module page | Large |
| 0.2 | Circle drag-resize | Medium |
| 0.3 | CircleSegment drag arc | Medium |
| 0.4 | Replace vertices with SmartShape (clickable children) | Large |
| 0.5 | Conformal mask coordinate transform | Large |
| 0.6 | Rework shape data structure (JS) | Large |
| 0.7 | Create module class | Already fine |
| 0.8 | Random seed propagation strategy | Large |
| 0.9 | Pattern repetition (alternate/rows/cols) | Medium |
| 0.10 | Cmd+A selects all shapes | Done |
| 0.11 | Circular sectors outer-radius bug | Already fine |
| 0.12 | Mirror function / locked-proportion scale default | Done |
| 1.1 | Multi-shape input field = ext_MultiPolygon shorthand | Medium |
| 1.2 | Toolbar submenu closes on other button click | Done |
| 1.3 | Auto-pre-select Randomizer type by param type | Already fine |
| 1.4 | api.py param defaults fallback | Already fine |
| 1.5 | Combine layers (order/opacity/export) | Done |
| 1.6 | Image layer rotation slider | Done |
| 1.7 | SVG-on-top-of-picture default toggle | Medium |
| 1.8 | Layer color picker/opacity + centroid markers overlay | Medium |
| 1.9 | Image layer "Fit to Size" button | Done |
| 1.10 | Hide/show-all sync (layers vs shapes list) | Needs decision |
| 1.11 | Custom .py script upload UI | Large |
| 1.12 | Randomness/scaling design question | Large |
| 2.1 | Improve UI for Polygon N side | Medium |
| 2.2 | Default-load image path | Done |
| 2.3 | Smart preview caching | Medium |
| 2.4 | Performance question (truncated) | Unclear |
| 2.5 | Auto-close empty chain-module panel | Already fine |
| 2.6 | Invalid-input-until-blur + red border | Done |
| 2.7 | list[T] type display + default Seq range | Done |
| 2.8 | Chain Module live preview | Already fine |
| 2.9 | Convert smart shape to dumb (undo-aware) | Done |
| 2.10 | Shape smoothing algorithms in UI | Already fine |
| 2.11 | make_valid on received polygons (truncated) | Unclear |
| 2.12 | Sensible py/svg scaling factor | Large |
| 2.13 | "Show More"/"Show Less" labels | Done |
| 2.14 | Empty-canvas click deselects (unless Ctrl) | Needs decision |
| 2.15 | Lattice pre-sets dropdown | Done |
| 2.16 | Mirror polygon along axis/point | Done |
| 2.17 | Polygon cutter tool | Done |
| 2.18 | Unit cell deform tool | Large |
| 2.19 | Multipolygon path grouping | Already fine |
| 2.20 | Style section (cmap/color/opacity) | Large |
| 2.21 | Extractable value-range-per-arg function | Medium |
| 2.22 | Automated UI testing setup | In progress |
| 2.23 | Custom Randomizer/Reactive function editor | Large |
| 2.24 | Axis ticks + cursor coordinate footer | Done |
| 2.25 | Insert dumb-shape/subtract mid-freehand-draw | Medium |
| 2.26 | Data-model rewrite (German Pydantic/SQLite prompt) | Large |
| 2.27 | Shape naming rework (underscores, n-gon special case) | Done |
| 2.28 | Bind-to-cell single-select dropdown | Done |
| 2.29 | Random input pre-select type (dup. of 1.3) | Already fine |
| 2.30 | bind_skeleton in ShapeModule operation list | Done |
| 2.31 | "Bounding box" (no detail given) | Unclear |
| 2.32 | Shapes selectable as lattice elements | Medium |
| 2.33 | Iterative lattice deformation math | Large |
| 2.34 | Collapsed nested-ops section (Image/Shape Layer/self) | Medium |
| 2.35 | "Rx" → "React" abbreviation | Done |
| 2.36 | Rectangle-selection tool "lost" | Done |
| 2.37 | Left side panel redesign (bookmarks) | Large |
| 2.38 | Line dash/dotted custom styles | Done |
| 2.39 | Simple shapes/lines usable in "subtract" mode | Done |
| 2.40 | Module selected → open Shapes Properties panel | Done |
| 2.41 | Deactivate all svg element effects | Already fine |
| 2.42 | No shape-module preview when input empty | Already fine |
| 2.43 | Randomizer modal button row reorder | Done |
| 2.44 | Nested Randomizer/ReactiveInput support | Large |
| 2.45 | Shape-selector-by-index function | Done |
| 2.46 | Nested shape groups + pattern wrapper ids + seed reuse | Large |
| 2.47 | Right-click toolbar = same as arrow click | Done |
| 2.48 | Keep line-draw params live-adjustable after finishing | Medium |
| 3.1 | Bound box to scale (dumb/smart/module/lattice) | Large |
| 3.2 | Centroid move (lattice offset_x/y) | Already fine |
| 3.3 | Skew (dumb/smart/module/lattice) | Large |
| 3.4 | Bound box to scale (duplicate of 3.1) | Large |
| 3.5 | Rotate (dumb/smart/module/lattice) | Large |
| 3.6 | Curvature (lattice) | Already fine |
| 3.7 | Lattice line-click-to-modify + angle placement | Large |
| 3.8 | r_levels (Smart shapes) | Large |

## 0. General

0.1. Add page: Create Module. Allows you to create or load and modify a module. A module is an arrangement of shapes that creates an interface to accept input values that it uses to modify the shape arrangement. a single module would be, for example a hexagon scaled at 100% and then a hexagone scaled at 1%. The module page should exhibit slider inputs for the module. Comment: i am not quite sure what i meant here

0.3. CircleSegment: Drag to change the arc keeping its two vertices fixed.

0.4. Function: Replace selected vertices with SmartShape (open editor, auto-infers, selects and adjusts). When smart shape is selected, then its children shall become visible / clickable: circles, circleSegments, rectangles. When children are modified their editor shall pop open. Comment not quite sure what i meant here.

0.5. "Conformal Mask" e^z, esher grid, doubly periodic or eliptic functions. I have a polygon within a lattice cell how do i transform its coordinates to be u,v taking only values from 0.0 to 1.0? Comment: low priority move to back.

0.6. rework data structure of shapes in js. Comment: shall be tackled together with the backend data structure overhaul.

0.7. create class for modules. Comment: dont we have that already?

0.8. think through sensible propagation of random seeds. Comment this means: we can set random seeds at multiple levels: at pattern level, at module level and within module inputs, at smart shape level and within its inputs. It should propagate from top down: say pattern level has a random seed, than with this random seed each face element shall receive a random seed that it uses if the face element has no random seet defined, then each element shall pass its main random seed if it has one to its random inputs if they dont have a predifined random seed. One thing is a dilemma here: maybe we want each wiggle of a smart shape to have the same random seed across this instance of the smart shape but the faceelement in another lattice cell shall have a different unique seed for all its wiggles. How can we propagate that? We somehow would need to be able to define variables at each hierarchy level no?

0.9. create pattern repetion. alternate checkbox, drodown by rows (default) or columns. Comment: is there anything unclear here?

## 1. High priority

1.1. When in Shape Module multiple shapes are entered into the same input field: then this is the shorthand to apply shape_operations.py: ext_MultiPolygon on them. Only dump shapes can be put into the same input field.

1.3. When switchin the input type to random it shall pre-select the Randomizer type that fits the input datatype. Size shall be chosen appropriately. For inputs that only accept a single input of a fixed length parameter size shall be automatically set. If size needs to be set to 1 leaving the input blank is preffered. For inner_cntrd_rel the input size should be fixed to 2.

1.4. in line 514 in api - instead of falling back to the hardcoded param defaults use the defaults of the function itself.

1.7. When in the image processing page at the bottom of the layer list, there shall be an option = default = True whether to display the svg on top of picture or not.

1.8. to layer: add color picker and opacity slider. integrate Centroid markers overlay into main svg. Choose x as marker for dumb shapes and import { CgSmartphoneChip } from "react-icons/cg"; as marker for smart shapes

1.10. Clicking "hide all" and "show all" in the layers panel should be synced to the "hide all" "show all" in the shapes list and should have the same functionality.

1.11. Allow functionality at the bottom of the options for smart shapes, lattices, and in chain modules field to add own .py script with file navigator. That file should then be imported by the server: ensure to not overwrite any namespaces. After selecting the file a view shall be presented that is a list of all the functions that exposed by the script. The list is a checkbox list. By defaul everything starting with "_" is not selected, the rest is. Below that list there is a checklist with make available for "Smart Shape", "Lattice", "Chain Module Functions". By default only the one from which the add custom function is selected. Finaly there is the button "Import" or "Discard" that adds or removes those functions for the respective options.

1.12. THINK THROUGH HOW TO HANDLE RANODOMNESS. where to apply scaling?

## 2. Low priority

2.1. Improve ui for Polygon N side

2.3. be clever with the preview: if the preview has been generated and no parameters has been changed and re-roll random hasnt been clicked, then just use the result from the preview instead of tasking a new calculation.

2.4. Would it improve the performance if the non-active layer elemens

2.5. in the shape layer: if another tools panel or side panel is opened close the chain module panel if it empty

2.8. Chain Module shall show a preview when the inputs are changed and valid.

2.10. Add shape smoothing algorithms to ui.

2.11. run make_valid on any polygon that is received from ui shall be
if not polygon.is_valid:
    polygon.

2.12. choose a sensible scaling factor between py and svg objects.

2.14. When clicking in an empty space of the canvas - if no drawing is made and no shape is clicked the current selection shall be removed (unless ctrl is hold)

2.18. Also there should be a tool to deform the unit cell

2.19. Now when creating a multipolygon it splits the individual polygons into paths with multiple M objects between it. Instead why not moving them into one group? How about wrapping each path into a group attribute anyways? Think on having a shapeId consisting of a list of svg Elements and svgElementId.

2.20. Create expandable "Style" section at the bottom of Lattice element configuration aswell as the shapepropspanel. When multiple selected it should allow to set a cmap. It should have toggle apply only to selected - apply to more. When apply to more it should have checkboxes: "Current" "Future" "Dump" "Smart" "Module" all preselected as true. Style attributes: Color, Edgecolor, Linewidth, Linestyle, Opacity. Color can be either cmap or with color picker. Write css s.t. it overwrite the default colors if there is a specified one.

2.21. Write functions s.t. the allowed value range for arguments can be extracted with a function. maybe val:float={'min':0.0,'max':1.0, 'default':0.1}['default']

2.22. Setup testing process that automates clicking all the options and creating shapes etc.

2.23. Allow user to create new functions for inputs: Randomizer, Reactive via add new. Prepopulate code with helpers. For starters import
np.random: random, integers, standard_normal, choice, shuffle, permutation, normal, uniform, binomial, poisson
math: ceil, floor, sqrt, pow, fabs, exp, log, log10, sin, cos, tan, degrees, radians, factorial, gcd

2.25. While drawing a new shape via freehand or click poly, insert dumb shapes or "Substract Polygon"

2.26. Prompt für den AI-Assistenten: Projekt "Smart-Geometry-Engine"
Kontext
Ich entwickle eine Python-Anwendung zur Verwaltung und Generierung von Geometrien (Shapes). Das System ist hybrid: Es gibt einfache Geometrien ("dumb"), logikbasierte Shapes ("smart") und komplexe Verschachtelungen ("modules", "patterns"). Eine Besonderheit ist, dass Shapes als Input für andere modules und patterns dienen können (N:M-Beziehung).
Ziel
Erstelle ein modulares Datenmodell und eine Speicherstrategie basierend auf Python (OOP), Pydantic und SQLite.
Spezifikationen der Datenstruktur
Jedes Objekt (Shape) hat folgende Kern-Attribute:id (str, UUID oder sprechend)shape_type (Literal: 'dumb', 'smart', 'module', 'pattern', 'text', 'alphabet', 'randomizer', 'ReactiveInput', 'OptimizingInput', 'Calculation', 'InputLayer')project_ids (Liste von Strings, da ein Shape zu mehreren Projekten gehören kann, inkl. Meta-Projekten wie 'default')geometry (Das Ergebnis der letzten Berechnung/Realisierung als Shapely Polygon/MultiPolygon)func (str, Name der Logik-Funktion oder Operation)last_modified (Timestamp mit Sekundenpräzision)soft_delete (bool)separate_instance (bool: Entscheidet, ob das Objekt im UI als eigenständiges Element gelistet wird)
Logik & Abhängigkeiten
Inputs/Kwargs: Shapes können bis zu 20 (oder variabel viele) Inputs haben. Diese Inputs können statische Werte oder Referenzen auf andere ids im System sein.Dependency-Graph: Da ein Shape von mehreren anderen Modulen als Input genutzt werden kann, ist eine saubere Auflösung der Abhängigkeiten beim Laden wichtig (Hydrierung der Objekte).
Technische Anforderungen an den Code
Klassenmodell: Nutze Pydantic (V2) für die Datenklassen. Implementiere eine Basisklasse BaseShape und spezialisierte Klassen für die verschiedenen shape_types.Speicherschicht (SQLite):Nutze sqlite3 zur permanenten Speicherung.Tabelle shapes: Flache Spalten für id, type, project_id, separate_instance. Ein Feld data_json speichert alle variablen Daten (Logik, Kwargs, Geometrie-WKT) als JSON-String.Tabelle dependencies: Eine Link-Tabelle (parent_id, child_id, input_name), um die N:M-Beziehungen zwischen den Shapes abzubilden.Projekt-Management: Das System soll Projekte in Ordnern verwalten (Name = Projekt-ID). Implementiere eine Logik, die beim Umbenennen prüft, ob Dateien gesperrt sind, und ggf. eine Warnung ausgibt.UI-Vorstellung: Die Datenstruktur muss effizient genug sein, um im UI eine Liste von "Individual Shapes" (wo separate_instance=True) anzuzeigen, während im Hintergrund der gesamte logische Graph erhalten bleibt.
Aufgabe für dich
Erstelle das Pydantic-Modell für die Shapes.Schreibe eine Manager-Klasse, die das Speichern und Laden der Shapes in die/aus der SQLite-Datenbank übernimmt.Implementiere eine Methode zur Abhängigkeitsauflösung, die beim Laden aus der ID-Referenz im JSON wieder eine echte Objekt-Referenz im Python-Code macht.
Tipp für dich: Wenn du diesen Prompt nutzt, kannst du den Assistenten bitten, zuerst mit dem Pydantic-Modell anzufangen, damit ihr Schritt für Schritt vorgeht. Möchtest du, dass ich direkt hier mit dem ersten Teil (den Klassen) starte?

2.29. Whwn adding a Random input it shall preselect the appropriate input type and prepoluate it. Also make sure to take into account what type the parameter should be (e.g. list for choices)

2.31. bounding box

2.32. when creating lattice elements: shapes need to be selected as lattice elements

2.33. Write a function that deform lattice iteratively:
pt(x1,y2) -> (0.5*(a*x0+(1-a)*x1+b*x2+(1-b)*x1), 0.5*(c*y0+(1-c)*y1+d*y2+(1-d)*y1)), where a,b,c,d <0.5,>=0, default 0.1. extra params for border that is allowed to be <0
params of the function: n_iter:int, min_share:float=0.0, max_share:float=0.5,
This is easy with static lattice but become complicated with deformed lattice as the many in between points would need to be adjusted aswell - but only in the last iteration. It should then know what the intial vertex was.

2.34. Pixel Image, Shape Layer and self itself shall have a by default collapsed section at the end. That Section allows to add (nested) operations just as in the ShapeModule. But this time Reactive Inputs are not allowed.

2.37. Redesign the left side panel: at the top it should have bookmarks with the open section ShapePropsPanels named "Dumb", "Smart", "Module", "Text" "Lattice", "Pattern". They dont need minmize buttons only x button within the bookmarks. Above the layers there is the shapes section which can be collapsed. Comment not really sure what i meant here: i think i rather meant the right side panel but still not sure.

2.41. There should be an option to deactivate all svg element effects making them non clickable or hoverable

2.42. it should not try to create a preview for shape module when shapes input is empty.

2.44. Also make sure create an adjusted version to exhibit_inputs and resolveRandomizer accounting for the fact that in the future it should be able to nested - parameters of randomizer might be reactiveInputs and or randomizer. Also reactiveInputs might be more reactiveInputs or randomizer. If their is nested reactiveInput. Comment: what info are you missing from me here?

2.46. Allow nested groups for shapes.
When returning a pattern there should be one wrapper group with id=pattern_id. Then each shapemodule within should have its own group. When exploding a group it shall only explode the group by one level. If unary_union return multipolygon then these shall be not a single path but still a group of paths.
The shapemodule ids shall be created aswell in the pattern Module.
The face element in the center cell shall use the same seeds as the current version in the svg (if it fulfills those conditions of seed = none and has realization)
Comment: what do you need from me here?

2.48. after having drawn a line via draw-line it should keep all the draw info in mind, until a new line is drawn: it should allow to adjust the parameters with which the line is drawn after its finished - the line shall then be updated accordingly.

## 3. Add controls

3.1. bound box to scale
    - dump
    - smart
    - module
    - lattice

3.2. centroid move:
    lattice: offset_x, offset_y

3.3. skew
    - dump
    - smart
    - module
    - lattice

3.4. bound box to scale
    - dump
    - smart
    - module
    - lattice

3.5. rotate
    - dump
    - smart
    - module
    - lattice

3.6. curvature
    - lattice

3.7. lattice:
    width click on line: modify the nth%len input
    height click on line: modify the nth%len input
    angles should be at the top most visible element or leftmost

3.8. r_levels Smart shapes

---

Finished items (marked "Done" in the Overview table above) have moved to `CHANGELOG.md`, along
with non-roadmap cleanup notes and other status detail — keeping this file focused on what's still
pending.

## Notes

**Already fine, no action needed** (stale notes, or already substantially implemented): 1.4
(underlying code has changed enough that the "line 514" description no longer matches), 2.19
(already implemented — `createSvgShapeGroup`/`createSvgNestedGroupShape` in `svg_shape.ts`),
2.41 (a global `shapesInteractable`
toggle already exists and drives `pointer-events` on the whole canvas — likely just needs a UI control
exposed, not new logic), 2.42 (verified — `chainIsValid()` explicitly guards on
`shapes.length === 0`, recursively through combine-op secondary inputs, before fetching a preview;
the other two `/api/chain/execute` call sites are explicit user-triggered Insert/Update actions, not
implicit previews, so out of scope), 2.5 (referenced an older always-visible
multi-panel UI, since replaced by the current tab system where only one side panel renders at a
time by construction — nothing left to build), 0.7 (the Python `ShapeModule` class in
`shape_module.py` plus its documented TS mirror, `shapeModule.ts` — "the frontend mirror of
Python's ShapeModule class" per its own header comment — is the whole Chain Module feature this
session's bug fixes have been working in), 1.3 / 2.29 (`pickBestRandomizer()` in
`ParameterRenderer.tsx` already matches param type → Randomizer class, and `computeDefaultSize()`
in `SmartShapeForm.tsx` already implements every size rule asked for, including the `inner_cntrd_rel`
special case by name — both are wired into `ParamEditorModal`'s fresh-open flow), 3.2 (`offset_x`/
`offset_y` already exist on `create_quad_lattice` and were re-verified directly to move the lattice's
centroid by exactly the given amount — only covers the Quadrilateral lattice type, not the other five,
which is a real gap if that was the intent but the item as written just says "lattice", not "every
lattice type" the way 3.1/3.3/3.5 explicitly enumerate all four shape kinds), 3.6 (`curvature`/
`auto_curvature` exist on every lattice type and were re-verified to produce a real geometric change —
exposed automatically via the generic param-rendering system since `LatticeElementForm` renders every
backend param)

*Correction:* 2.36 was first marked "already fine" here on the assumption that rectangle-selection
existing as the default `selectionTool` (with `.selection` applied) meant the ask was satisfied.
It wasn't — the drag interaction itself fell through to the same generic freehand-lasso handler as
`freehand-selection`, with no code path constraining it to a rectangle, so it visibly drew a
freeform lasso. Fixed; see `CHANGELOG.md`. Lesson: verify the actual interaction, not just that a
state value/CSS class exists.

*Correction:* 2.39 was likewise first marked "already fine" on the assumption that `substractMode`
being referenced in every drawing-tool effect's dependency array meant it was wired everywhere. It
wasn't — the simple-shape tool (rectangle/circle/ellipse/square/triangle) only applied the
`substract-shape` CSS class and faded the shape out, without ever calling the actual
`performHoleSubtraction` backend call, and the click-poly tool had zero subtract handling at all
(right-click-to-finish always created a normal shape). Fixed; see `CHANGELOG.md`. Same lesson as
2.36: a referenced state value is not proof of a wired code path.

**Found, deliberately not applied — needs a decision:** 2.14 (only true today for the
`click-only-selection` tool variant; extending to all tools touches drag-select interaction code
that's easy to get wrong unsupervised), 1.10 (layers panel and shapes list have two genuinely
different visibility models — layer visibility hides every shape in a whole layer at once via a
per-layer `<g class="hidden">`, while the Shapes List's own "hide all" only affects individual
shapes within the *active* layer via a `hiddenShapeIds` set; "syncing" them requires deciding what
that should mean across layers, not just wiring two existing toggle functions together — investigated,
intentionally not guessed at), 2.9's first half ("Disallow shape modification of smart shapes outside
of the chain module process?" — phrased as a question in the source, not a spec; the actionable half,
the Convert/Copy as Dumb buttons, is done — see CHANGELOG.md), 1.5's `pixel_to_np_array` mention
(the export-combined-layers half is done; how the result should feed into that backend, file-path-based
utility isn't specified beyond noting it exists, so not guessed at)

**Already fine, no action needed (continued):** 0.11 — re-tested directly: `create_circle_sectors(r_outer=650)`
vs `r_outer=1300` produces bounds and area that scale exactly proportionally (4x area for 2x radius),
so the reported "no effect" bug no longer reproduces, likely fixed as a side effect of this session's
circle_sectors `center_mode` work. The item's second half (a design suggestion to fix `r_outer` at 1
and add `scale_x`/`scale_y` instead) is a preference, not a bug, and the sentence is cut off
mid-thought in the source — not acted on.

**Medium items with extra context:** 1.7 (turned out to be about image-layer z-order/stacking on
the Image Processing page, not the existing `showImageBackground` toggle which is a different,
single-reference-photo feature on the drawing canvas — needs the layer-stacking model investigated
before implementing), 1.8 (layer color picker/opacity may partially exist per the CSS layer-color
vars already in `index.css`; centroid markers overlay is the more novel part)

**Large items with extra context:** 1.3/2.29 are duplicate asks (auto-pre-select Randomizer type by
param type — needs a general type-inference system). 2.12: `SHAPE_SCALE` is currently hardcoded to 1
with a commented-out 1000. 2.26 is the German Pydantic/SQLite data-model rewrite prompt. Section 3 in
full is really ~15 sub-features across dumb/smart/module/lattice, not one.

**Unclear** (too vague, or literally cut off mid-sentence in the source — flagging rather than
guessing at intent): 2.4 (performance question, truncated), 2.11 (make_valid handling, truncated —
most `api.py` routes already call `.buffer(0)` on invalid polygons, so this may be substantially
handled already), 2.31 ("bounding box" — no further detail given)

See `CHANGELOG.md` for finished items, non-roadmap cleanup done along the way, testing
infrastructure status, and the temporary dev-only hexagon auto-insert.

## Data structures

The current (not-yet-rewritten — see 0.6/2.26) shape data model, split across frontend and backend.
Frontend types live in `src/types.ts`; backend in `api/py_patterns/models/`.

**Frontend — one shape as drawn on the canvas:**
- `ShapeRecord` (`types.ts`) — `{ id, shapeClass, shapeInstance, label?, layerId?, origin?, skeleton? }`.
  `shapeInstance` is always an `SvgPathShape` (`svg_shape.ts`) wrapping a single
  `<path fill-rule="evenodd">` — `rings: ShapeRings` holds the actual geometry.
- `ShapeRings = PolygonRings[]`, `PolygonRings = { exterior: Point[]; holes: Point[][] }` —
  multi-element for multipolygon shapes, single-element for simple ones. `Point = [number, number]`.
- `origin?: ShapeOriginData` — the generation recipe, letting a shape be re-edited later:
  `{ type: 'smart', shapeName, args }` | `{ type: 'module', module: ShapeModuleData, chainNode }` |
  `{ type: 'text', textParams }`. Dumb/freehand shapes have no `origin` — geometry is the only source
  of truth for those.
- `ShapesDict = Record<ShapeId, ShapeRecord>` — one dict per shapes layer (`shapesPerLayer` in
  `P_Shapes.tsx`); the `shapes` a component sees is always just the active layer's dict.

**Frontend — undo/redo:** `UndoableAction = { label, undo(), redo(), discard?() }` — a self-contained
closure pair built at the point each action happens (see "Undo/redo" note in this file's git history
around the closure-based refactor), not a `{type, data}` record replayed by a central dispatcher.

**Frontend — chain modules / smart-shape recipes:** `ShapeModuleData` mirrors the backend
`ShapeModule` class 1:1 — `{ shape: ShapeModuleData | string, operation: string | null, args, kwargs,
skeleton, shapeClass: 'ShapeModule' | 'dumb-shape' | 'smart-shape', shapeInstance? }`. `shape` nests
recursively (a chain of operations), `args`/`kwargs` can themselves contain nested `ShapeModuleData`
for binary ops (e.g. `union(a, b)`), and `shapeInstance` (the built geometry) is only populated at the
outermost level after a successful build.

**Backend — `ShapeModule` (`api/py_patterns/models/shape_module.py`):** the Python counterpart to
`ShapeModuleData`. Key attributes: `shape` (nested `ShapeModule` or a base-shape reference),
`operation`/`args`/`kwargs` (what to do to it), `skeleton`, `id`/`label`/`path` (position in the
overall recursive tree), `cell` (lattice cell this instance belongs to, if any), `seed`
(auto-generated unless explicitly set — `_seed_user_set` tracks which), and `inputs` (any
`ReactiveInput`s found in args/kwargs, driving `inputs_resolved`/`is_dependent`/`is_random`). Building
resolves the tree bottom-up into a Shapely `Polygon`/`MultiPolygon`, cached per-instance in
`_build_cache`.

**Backend — smart shapes:** plain Python functions in `api/py_patterns/smart_shapes/*.py`, one file
per shape kind (e.g. `ngon.py`, `circle_sectors.py`), each returning ring/point data. Their type
signatures (including `Annotated[...]` constraint metadata) are introspected via
`get_detailed_params` to auto-generate the frontend's parameter forms — there's no separate schema to
keep in sync.

**Backend — shape operations:** `api/py_patterns/shape_operations.py` holds `ext_*` functions
(`ext_scale`, `ext_rotate`, `ext_translate`, `ext_mirror`, ...) registered in `SHAPE_OPERATIONS`, the
dispatch table chain modules pick from.

**Randomizer / Reactive / Calculation values** — not shapes, but travel through the same `args`/
`kwargs` slots wherever a param accepts one: `RandomizerValue = { __type__, ...paramsForThatType }`
(backend classes in `api/py_patterns/models/randomizer.py`, e.g. `RandomizerUniform(low, high, seed,
size)`); `ReactiveValue`/`CalculationValue` (frontend-only so far, `ReactivePicker.tsx`/
`CalcPicker.tsx`) resolve against other shapes' outputs or a small expression tree respectively.
