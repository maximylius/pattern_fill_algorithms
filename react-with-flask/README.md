# Roadmap

Items are numbered `section.item` (e.g. "implement 1.2, 1.3 and 2.4") so they're easy to refer to.
Numbering never changes, even when an item moves (e.g. into the Done section at the bottom).

## Overview

| # | Item | Status |
|---|---|---|
| 0.1 | Create Module page | Large |
| 0.2 | Circle drag-resize | Medium |
| 0.3 | CircleSegment drag arc | Medium |
| 0.4 | Replace vertices with SmartShape (clickable children) | Large |
| 0.5 | Conformal mask coordinate transform | Large |
| 0.6 | Rework shape data structure (JS) | Large |
| 0.7 | Create module class | Large |
| 0.8 | Random seed propagation strategy | Large |
| 0.9 | Pattern repetition (alternate/rows/cols) | Medium |
| 0.10 | Cmd+A selects all shapes | Done |
| 0.11 | Circular sectors outer-radius bug | Medium |
| 0.12 | Mirror function / locked-proportion scale default | Done |
| 1.1 | Multi-shape input field = ext_MultiPolygon shorthand | Medium |
| 1.2 | Toolbar submenu closes on other button click | Done |
| 1.3 | Auto-pre-select Randomizer type by param type | Large |
| 1.4 | api.py param defaults fallback | Already fine |
| 1.5 | Combine layers (order/opacity/export) | Large |
| 1.6 | Image layer rotation slider | Easy |
| 1.7 | SVG-on-top-of-picture default toggle | Medium |
| 1.8 | Layer color picker/opacity + centroid markers overlay | Medium |
| 1.9 | Image layer "Fit to Size" button | Done |
| 1.10 | Hide/show-all sync (layers vs shapes list) | Medium |
| 1.11 | Custom .py script upload UI | Large |
| 1.12 | Randomness/scaling design question | Large |
| 2.1 | Improve UI for Polygon N side | Medium |
| 2.2 | Default-load image path | Easy |
| 2.3 | Smart preview caching | Medium |
| 2.4 | Performance question (truncated) | Unclear |
| 2.5 | Auto-close empty chain-module panel | Already fine |
| 2.6 | Invalid-input-until-blur + red border | Medium |
| 2.7 | list[T] type display + default Seq range | Medium |
| 2.8 | Chain Module live preview | Medium |
| 2.9 | Convert smart shape to dumb (undo-aware) | Large |
| 2.10 | Shape smoothing algorithms in UI | Medium |
| 2.11 | make_valid on received polygons (truncated) | Unclear |
| 2.12 | Sensible py/svg scaling factor | Large |
| 2.13 | "Show More"/"Show Less" labels | Done |
| 2.14 | Empty-canvas click deselects (unless Ctrl) | Needs decision |
| 2.15 | Lattice pre-sets dropdown | Easy |
| 2.16 | Mirror polygon along axis/point | Done |
| 2.17 | Polygon cutter tool | Large |
| 2.18 | Unit cell deform tool | Large |
| 2.19 | Multipolygon path grouping | Already fine |
| 2.20 | Style section (cmap/color/opacity) | Large |
| 2.21 | Extractable value-range-per-arg function | Medium |
| 2.22 | Automated UI testing setup | In progress |
| 2.23 | Custom Randomizer/Reactive function editor | Large |
| 2.24 | Axis ticks + cursor coordinate footer | Easy |
| 2.25 | Insert dumb-shape/subtract mid-freehand-draw | Medium |
| 2.26 | Data-model rewrite (German Pydantic/SQLite prompt) | Large |
| 2.27 | Shape naming rework (underscores, n-gon special case) | Done (partial) |
| 2.28 | Bind-to-cell single-select dropdown | Easy |
| 2.29 | Random input pre-select type (dup. of 1.3) | Large |
| 2.30 | bind_skeleton in ShapeModule operation list | Done |
| 2.31 | "Bounding box" (no detail given) | Unclear |
| 2.32 | Shapes selectable as lattice elements | Medium |
| 2.33 | Iterative lattice deformation math | Large |
| 2.34 | Collapsed nested-ops section (Image/Shape Layer/self) | Medium |
| 2.35 | "Rx" → "React" abbreviation | Needs decision |
| 2.36 | Rectangle-selection tool "lost" | Already fine |
| 2.37 | Left side panel redesign (bookmarks) | Large |
| 2.38 | Line dash/dotted custom styles | Large |
| 2.39 | Simple shapes/lines usable in "subtract" mode | Already fine |
| 2.40 | Module selected → open Shapes Properties panel | Done |
| 2.41 | Deactivate all svg element effects | Already fine |
| 2.42 | No shape-module preview when input empty | Already fine |
| 2.43 | Randomizer modal button row reorder | Easy |
| 2.44 | Nested Randomizer/ReactiveInput support | Large |
| 2.45 | Shape-selector-by-index function | Done |
| 2.46 | Nested shape groups + pattern wrapper ids + seed reuse | Large |
| 2.47 | Right-click toolbar = same as arrow click | Done |
| 2.48 | Keep line-draw params live-adjustable after finishing | Medium |
| 3.1 | Bound box to scale (dumb/smart/module/lattice) | Large |
| 3.2 | Centroid move (lattice offset_x/y) | Large |
| 3.3 | Skew (dumb/smart/module/lattice) | Large |
| 3.4 | Bound box to scale (duplicate of 3.1) | Large |
| 3.5 | Rotate (dumb/smart/module/lattice) | Large |
| 3.6 | Curvature (lattice) | Large |
| 3.7 | Lattice line-click-to-modify + angle placement | Large |
| 3.8 | r_levels (Smart shapes) | Large |

## 0. General

0.1. Add page: Create Module. Allows you to create or load and modify a module. A module is an arrangement of shapes that creates an interface to accept input values that it uses to modify the shape arrangement. a single module would be, for example a hexagon scaled at 100% and then a hexagone scaled at 1%. The module page should exhibit slider inputs for the module.

0.2. Circle: Center, Radius. Maybe Drag to increase radius.

0.3. CircleSegment: Drag to change the arc keeping its two vertices fixed.

0.4. Function: Replace selected vertices with SmartShape (open editor, auto-infers, selects and adjusts). When smart shape is selected, then its children shall become visible / clickable: circles, circleSegments, rectangles. When children are modified their editor shall pop open.

0.5. "Conformal Mask" e^z, esher grid, doubly periodic or eliptic functions. I have a polygon within a lattice cell how do i transform its coordinates to be u,v taking only values from 0.0 to 1.0?

0.6. rework data structure of shapes in js

0.7. create class for modules

0.8. think through sensible propagation of random seeds

0.9. create pattern repetion. alternate checkbox, drodown by rows (default) or columns.

0.11. why does outer radius have no effect on circular sectors? Maybe it makes more sense have this parameter fixed to 1 and add the additional scale_x and scale_y. Also think whether it would make sense to pass

## 1. High priority

1.1. When in Shape Module multiple shapes are entered into the same input field: then this is the shorthand to apply shape_operations.py: ext_MultiPolygon on them. Only dump shapes can be put into the same input field.

1.3. When switchin the input type to random it shall pre-select the Randomizer type that fits the input datatype. Size shall be chosen appropriately. For inputs that only accept a single input of a fixed length parameter size shall be automatically set. If size needs to be set to 1 leaving the input blank is preffered. For inner_cntrd_rel the input size should be fixed to 2.

1.4. in line 514 in api - instead of falling back to the hardcoded param defaults use the defaults of the function itself.

1.5. add function to combine layers - allows to order them which overlaps which and set individual opacity. When this layer is then exported or used within pixel_to_np_array: the following should happen: first an envelope around the combined layer shall be drawn. and they shall be combined into one .png or .jpg - with empty space whereever no layer covers the space.

1.6. Also the image layer should expose the function to rotate picture with a slider from -180 to 180.

1.7. When in the image processing page at the bottom of the layer list, there shall be an option = default = True whether to display the svg on top of picture or not.

1.8. to layer: add color picker and opacity slider. integrate Centroid markers overlay into main svg. Choose x as marker for dumb shapes and import { CgSmartphoneChip } from "react-icons/cg"; as marker for smart shapes

1.10. Clicking "hide all" and "show all" in the layers panel should be synced to the "hide all" "show all" in the shapes list and should have the same functionality.

1.11. Allow functionality at the bottom of the options for smart shapes, lattices, and in chain modules field to add own .py script with file navigator. That file should then be imported by the server: ensure to not overwrite any namespaces. After selecting the file a view shall be presented that is a list of all the functions that exposed by the script. The list is a checkbox list. By defaul everything starting with "_" is not selected, the rest is. Below that list there is a checklist with make available for "Smart Shape", "Lattice", "Chain Module Functions". By default only the one from which the add custom function is selected. Finaly there is the button "Import" or "Discard" that adds or removes those functions for the respective options.

1.12. THINK THROUGH HOW TO HANDLE RANODOMNESS. where to apply scaling?

## 2. Low priority

2.1. Improve ui for Polygon N side

2.2. by default load "C:\Users\econometrics\Documents\Privat\pattern_fill_algorithms\pattern_pngs\Abstraction Moderne 2d" into image layer

2.3. be clever with the preview: if the preview has been generated and no parameters has been changed and re-roll random hasnt been clicked, then just use the result from the preview instead of tasking a new calculation.

2.4. Would it improve the performance if the non-active layer elemens

2.5. in the shape layer: if another tools panel or side panel is opened close the chain module panel if it empty

2.6. Input field value: They should allow to type invalid inputs. Validation shall only be applied once the focus leaves the input field. They should get red borders while the input is not valid.

2.7. input list inputs should know to be a list of what. Show list[float] instead of only list. Default Seq should go from 0.25 to 0.75 with 3 steps.

2.8. Chain Module shall show a preview when the inputs are changed and valid.

2.9. Disallow shape modification of smart shapes outside of the chain module process? There should be a button: convert smart shapes to dumb or copy smart shapes as dumb. When clicked the selected smart shapes shall be replaced or copied as dumb. Potentially add warning message when converting to dumb that allows to click "undo" and "insert copy instead". The old smart shapes shall then removed from selected shapes and the new shapes shall be added to selection.

2.10. Add shape smoothing algorithms to ui.

2.11. run make_valid on any polygon that is received from ui shall be
if not polygon.is_valid:
    polygon.

2.12. choose a sensible scaling factor between py and svg objects.

2.14. When clicking in an empty space of the canvas - if no drawing is made and no shape is clicked the current selection shall be removed (unless ctrl is hold)

2.15. under lattice type there shall be another expandable option called select pre-sets that allows to select from pre-sets dropdown. Quadrilateral: Square Lattice, Rhombus Lattice, more complex ones.

2.17. Propably the easiest would be a Polygon cutter tool: Allows to draw or click lines that can snap to vertices (default True for selected Polygons, snap radius defaul = x px, default False: all visible Polygons)

2.18. Also there should be a tool to deform the unit cell

2.19. Now when creating a multipolygon it splits the individual polygons into paths with multiple M objects between it. Instead why not moving them into one group? How about wrapping each path into a group attribute anyways? Think on having a shapeId consisting of a list of svg Elements and svgElementId.

2.20. Create expandable "Style" section at the bottom of Lattice element configuration aswell as the shapepropspanel. When multiple selected it should allow to set a cmap. It should have toggle apply only to selected - apply to more. When apply to more it should have checkboxes: "Current" "Future" "Dump" "Smart" "Module" all preselected as true. Style attributes: Color, Edgecolor, Linewidth, Linestyle, Opacity. Color can be either cmap or with color picker. Write css s.t. it overwrite the default colors if there is a specified one.

2.21. Write functions s.t. the allowed value range for arguments can be extracted with a function. maybe val:float={'min':0.0,'max':1.0, 'default':0.1}['default']

2.22. Setup testing process that automates clicking all the options and creating shapes etc.

2.23. Allow user to create new functions for inputs: Randomizer, Reactive via add new. Prepopulate code with helpers. For starters import
np.random: random, integers, standard_normal, choice, shuffle, permutation, normal, uniform, binomial, poisson
math: ceil, floor, sqrt, pow, fabs, exp, log, log10, sin, cos, tan, degrees, radians, factorial, gcd

2.24. Add axis ticks. Add the coordinate of the current cursor position in svg in the footer.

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

2.28. The input field for bind to cell shall be a dropdown allowing only sinlge selection. (default should stay the last created center element.)

2.29. Whwn adding a Random input it shall preselect the appropriate input type and prepoluate it. Also make sure to take into account what type the parameter should be (e.g. list for choices)

2.31. bounding box

2.32. when creating lattice elements: shapes need to be selected as lattice elements

2.33. Write a function that deform lattice iteratively:
pt(x1,y2) -> (0.5*(a*x0+(1-a)*x1+b*x2+(1-b)*x1), 0.5*(c*y0+(1-c)*y1+d*y2+(1-d)*y1)), where a,b,c,d <0.5,>=0, default 0.1. extra params for border that is allowed to be <0
params of the function: n_iter:int, min_share:float=0.0, max_share:float=0.5,
This is easy with static lattice but become complicated with deformed lattice as the many in between points would need to be adjusted aswell - but only in the last iteration. It should then know what the intial vertex was.

2.34. Pixel Image, Shape Layer and self itself shall have a by default collapsed section at the end. That Section allows to add (nested) operations just as in the ShapeModule. But this time Reactive Inputs are not allowed.

2.35. Reactive Inputs shall be abbreviated with "React" not "Rx."

2.36. Somewhere i have seem to lost the reactangle-selection draw tool. Please re-add. Also make sure that the .selection class applied to them.

2.37. Redesign the left side panel: at the top it should have bookmarks with the open section ShapePropsPanels named "Dumb", "Smart", "Module", "Text" "Lattice", "Pattern". They dont need minmize buttons only x button within the bookmarks. Above the layers there is the shapes section which can be collapsed.

2.38. For lines: allow dashed dotted style.
Allow custom creation of linestyle options:
- default: solid = return line as is. if selected show no further options.
- dashed
- dashed - dotted
- custom: allows an input of at leas one element. Each element has these params:
    + length:float=100
    + round_start:float[0-1]=0
    + round_end:float[0-1]=0
    + space_after:float=50

For all non solid options: add number input Total length:float=10 that defines the total length of the dash pattern until it repeats.
Non solid, non custom options shall have the parameters length, round_start, round_end,space_after
At round=0 its just cut perpendicular to the line. If 1 it should round to half circle. If the the length is too short for the half circles to fit it shall be ensured that full width is reached in the middle.

2.39. Ensure that the simple shapes and lines can also be used in "substract" mode

2.41. There should be an option to deactivate all svg element effects making them non clickable or hoverable

2.42. it should not try to create a preview for shape module when shapes input is empty.

2.43. the modal to add randomizer, sequence, reactive should have the buttons
'New', 'Link', 'Copy' not in the top line but in the second row. 'New' shall be selected by default.

2.44. Also make sure create an adjusted version to exhibit_inputs and resolveRandomizer accounting for the fact that in the future it should be able to nested - parameters of randomizer might be reactiveInputs and or randomizer. Also reactiveInputs might be more reactiveInputs or randomizer. If their is nested reactiveInput.

2.46. Allow nested groups for shapes.
When returning a pattern there should be one wrapper group with id=pattern_id. Then each shapemodule within should have its own group. When exploding a group it shall only explode the group by one level. If unary_union return multipolygon then these shall be not a single path but still a group of paths.
The shapemodule ids shall be created aswell in the pattern Module.
The face element in the center cell shall use the same seeds as the current version in the svg (if it fulfills those conditions of seed = none and has realization)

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

## Done

0.10. Cmd+A / Ctrl+A now selects all shapes instead of triggering the browser's default select-all.

0.12. Mirror function added (`ext_mirror` in `shape_operations.py`, backend-only so far — not yet exposed as a pickable operation in ChainModulesPanel's UI). Locked-proportions-by-default for scale not addressed yet.

1.2. Toolbar submenus (all 5 split-buttons) now correctly close when a different toolbar button is clicked — two of them (eraser, lattice) were missing the "close on outside click" effect the other three already had.

1.9. "Fit to Size" button added for image layers — sets zoom/viewBoxCenter so the selected image layer fills the canvas.

2.13. "More" renamed to "Show More" / "Show Less" (toggles based on expanded state).

2.16. Mirror polygon along axis or point — same `ext_mirror` function as 0.12.

2.27. *Partially done.* Shape auto-naming consolidated into one isolated function (`utils/shapeLabels.ts`): no more underscores ("Circular Sectors_1" → "Circular Sectors 1"), and the first shape of a kind is now numbered starting at 1 ("Freehand" → "Freehand 1") instead of staying bare. The n-gon "n-sided Polygon X" special-case naming is still outstanding — needs `ngon.py`'s param shape inspected first.

2.30. `bind_skeleton` is now selectable in ChainModulesPanel's operation list (registered in `_COMBINE_OPS` in `api.py`; it already dispatched correctly on the backend via the same method-dispatch `bind_to_cell` uses).

2.40. Selecting a single Module shape now auto-opens the Shapes Properties panel.

2.45. Backend `ext_select_by_index(default_shape, alternative_shapes, index)` added to `shape_operations.py` — picks one of `[default_shape, *alternative_shapes]` by index, wrapping via modulo for safety. Not yet exposed as a pickable operation in ChainModulesPanel's UI. The roadmap's "non-selected shapes don't need to be built" laziness optimization is not implemented — by the time this function runs, `ShapeModule.build()` has already built all args.

2.47. Right-clicking a toolbar split-button now does the same thing as clicking its dropdown arrow (all 5), instead of showing the browser's context menu.

---

## Notes

**Already fine, no action needed** (stale notes, or already substantially implemented): 1.4
(underlying code has changed enough that the "line 514" description no longer matches), 2.19
(already implemented — `createSvgShapeGroup`/`createSvgNestedGroupShape` in `svg_shape.ts`), 2.36
(rectangle-selection is present and is in fact the *default* selection tool, `.selection` correctly
applied), 2.39 (`substractMode` already applies to dumb shapes and line drawing, not just freehand —
check it still covers every simple-shape/line path before closing), 2.41 (a global `shapesInteractable`
toggle already exists and drives `pointer-events` on the whole canvas — likely just needs a UI control
exposed, not new logic), 2.42 (already implemented — `chainIsValid()` explicitly guards on
`shapes.length === 0` before fetching a preview), 2.5 (referenced an older always-visible
multi-panel UI, since replaced by the current tab system where only one side panel renders at a
time by construction — nothing left to build)

**Found, deliberately not applied — needs a decision:** 2.35 ("Rx" → "React" risks colliding with
the framework name, and the pill UI may be sized for a 2-char label), 2.14 (only true today for the
`click-only-selection` tool variant; extending to all tools touches drag-select interaction code
that's easy to get wrong unsupervised)

**Medium items with extra context:** 1.7 (turned out to be about image-layer z-order/stacking on
the Image Processing page, not the existing `showImageBackground` toggle which is a different,
single-reference-photo feature on the drawing canvas — needs the layer-stacking model investigated
before implementing), 1.8 (layer color picker/opacity may partially exist per the CSS layer-color
vars already in `index.css`; centroid markers overlay is the more novel part), 1.10 (layers panel
and shapes list have two genuinely different visibility models — per-layer vs per-shape — true sync
means deciding how "hide all" in one should affect the other, not just wiring two existing toggles
together), 2.8 (check `ChainModulesPanel.tsx`'s existing debounced-preview code first, may be
partially there already), 2.10 (backend `smooth_geom` already exists, this is mostly wiring), 2.27's
n-gon special case (needs `ngon.py` param inspection)

**Large items with extra context:** 1.3/2.29 are duplicate asks (auto-pre-select Randomizer type by
param type — needs a general type-inference system). 2.12: `SHAPE_SCALE` is currently hardcoded to 1
with a commented-out 1000. 2.26 is the German Pydantic/SQLite data-model rewrite prompt. Section 3 in
full is really ~15 sub-features across dumb/smart/module/lattice, not one.

**Unclear** (too vague, or literally cut off mid-sentence in the source — flagging rather than
guessing at intent): 2.4 (performance question, truncated), 2.11 (make_valid handling, truncated —
most `api.py` routes already call `.buffer(0)` on invalid polygons, so this may be substantially
handled already), 2.31 ("bounding box" — no further detail given)

**Non-roadmap cleanup done along the way** (bugs/tech-debt found rather than requested features):
undo not removing freshly-drawn shapes; ~2700 lines of dead code removed from an abandoned P_Shapes
refactor split (zero references, superseded by ongoing work on the real file); broken `npm run lint`
(missing `typescript-eslint` package); pattern shapes rendering uncolored (CSS depth mismatch — patterns
nest one level deeper than every other shape type); double-numbered smart shape names ("Circle Rays 1
1"); API errors showing a bare "HTTP 500" instead of the real message (the JSON error was always
there, just never parsed); backend rolling error log (`api/api_errors.log`, last 200 lines); e2e test
suite isolated to a dedicated port so it never has to kill a manually-running dev server; hexagon
dev-auto-insert was originally sized wrong (used raw backend defaults instead of restoring your
last-used lattice settings from localStorage like the Lattice tab itself does) and interfered with
e2e tests (now gated off under `navigator.webdriver`, i.e. any automated browser).

**Testing infrastructure:** 2.22 is underway — `react-with-flask/tests/` (Playwright,
`npm run test:e2e`) covers canvas load, draw+undo, and multi-shape draw. A foundation, not full
coverage yet.

**Temporary, marked for removal before shipping:** the app currently auto-inserts a Hexagon center
element + background lattice on load (`P_Shapes.tsx`, search "TEMP DEV CONVENIENCE") to save clicks
during manual testing.
