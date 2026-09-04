# Font Creator / Font Editor — Implementation Specification
- i just had an idea for the layout: it could be a plain empty svg and it would have grid lines sepearating each glymph from the other. and there would be a 10% padding. and rectangular boxes with the correct lines inplace and a watermark with the default alphabet letter in the background. Then we would have keybinds to move to the next glyph horizontally or vertically. on the left directly next to the glyph we would have svg buttons to 1) use the glyph from the default font, 2) import import shapes from other layers here that would then be inserted centered in the letter field or even another letter from the same field. 3) add variant 4) input field for current variant odds (default is 1). 5) a checkbox default on whether the symbol adjusts to changes in lineheight or spacings. The shapes drawn in the field shall get an id based on {unicode code}-{variantId}-{strokeId} and the id shall be counting up from zero and we want a mechanisms that consolidates them down when saving the font: i.e. if stroke 0 got deleted strokes 1 and 2 will be renamed to stroke 0 and 1. their name shall be {glyph}-{variantId}-{strokeId}. and the combined shape module shall be called {glyph}-{variantId} and have an id of {unicode code}-{variantId}.
- then we need a section to the left side of it that can be a bit smaller s.t. you have to zoom in where you see you the same grid layout as in the larger picture and now in each case you see the current letter in all its variants (or as many variants as you not unselect) and its appended by another glyph for each cell like if our letter is "d" then first cell would be "dA" and have three sliders: one slider to control the horizontal distance between the to letters. If you want you can also set a min-max range here. And on the left and on the right you have vertical sliders telling you which of the letter moves into which vertical direction. The type will have global defaults (and take over the default spacings from its parent font).
- a glyph we be able to include any combination of dumb shapes, smart shapes, brush lines and modules. 
- the layout of the grid shall be the following: first column All capital letters. Second column all lower case letters. Then remaining symbols spread across the next columns in this order: 0123456789!?.,:;"'()[]{}<>_&@#$€%*+-=/|\~^ -- then ÄÖÜäöüß -- then the rest of the extended-Latin diacritics (Adobe Latin-1 coverage target, see "Character set coverage" below), grouped by base letter, uppercase immediately followed by its own lowercase, in alphabetical base-letter order (ÀÁÂÃÅ àáâãå, ÈÉÊË èéêë, ÌÍÎÏ ìíîï, ÒÓÔÕ òóôõ, ÙÚÛ ùúû, Ç ç, Ñ ñ, Ý ý, ...). This ordering is purely a UI display concern -- a static ordered list the grid component consults, not persisted per-font or per-glyph (glyphs are still looked up by `unicode`).
- Go-To field: a text input (near the grid) where typing a character or unicode value jumps/scrolls the grid to that glyph's cell and selects it, using the same static ordering list.
- when using the font we would need an optional version to compress down the svg size as much as possible (By building a pipeline with: Simplify-js / Paper.js -> SVGO -> Gzip/Brotli)

## Goal

Implement a new `FontCreator` page in the React application, backed by Flask where server-side font processing is required.

The page should follow the visual and interaction style of the existing `P_Shapes` "Editor" page, but have a substantially wider right-hand panel because it contains font configuration, glyph editing, variants, randomization, and pair-specific layout rules.

The feature must support two modes:

1. `Create New Font`
2. `Edit Font`

Both modes start from a selected base font.

The selected base font provides the default glyph outlines, glyph metrics, font metrics, and existing kerning data. The application's custom parameters and overrides are layered on top of this base data rather than destructively modifying it.

---

# 1. Important architectural principle

Do NOT treat the generated font as a modified collection of SVG paths.

Instead, use a layered model:

    Base Font
        ↓
    Extracted Font Data
        ↓
    Global Font Parameters
        ↓
    Glyph Overrides
        ↓
    Variant Selection
        ↓
    Glyph Transformations
        ↓
    Pair Rules
        ↓
    Layout
        ↓
    Rendering
        ↓
    Export

The original base glyph must remain available so that transformations can be changed or reset without losing the original geometry.

All custom application behavior should be stored separately from standard OpenType/font data whenever possible.

---

# 2. Naming conventions

Use `camelCase` for JavaScript/TypeScript object properties and React state.

Use established font terminology wherever it already exists.

Prefer:

- `unitsPerEm`
- `lineGap`
- `ascender`
- `descender`
- `capHeight`
- `xHeight`
- `advanceWidth`
- `leftSideBearing`
- `rightSideBearing`
- `xMin`
- `yMin`
- `xMax`
- `yMax`
- `unicode`
- `unicodes`
- `glyphName`
- `pathData`
- `kerningPairs`

These names correspond closely to terminology exposed by OpenType tooling such as opentype.js and fontTools. For example, opentype.js exposes glyph `name`, `unicode`, `unicodes`, `advanceWidth`, `leftSideBearing`, `xMin`, `yMin`, `xMax`, `yMax`, and `path`. fontTools similarly uses `width`, `lsb`, and bounding-box coordinates internally. For the application's normalized JSON representation, use the more explicit `advanceWidth` and `leftSideBearing` names. 

Do NOT use abbreviations such as:

- `upm`
- `aw`
- `lsb`
- `rsb`
- `bbox`

in the application-level JSON unless they are being used internally to directly mirror a library API.

Use:

- `unitsPerEm`
- `advanceWidth`
- `leftSideBearing`
- `rightSideBearing`
- `boundingBox`

instead.

---

# 3. Font-level data model

Use a structure approximately like this:

    {
      "metadata": {
        "familyName": "...",
        "styleName": "...",
        "version": "...",
        "copyright": "...",
        "license": "..."
      },

      "baseFont": {
        "sourceFile": "...",
        "sourceFamilyName": "...",
        "sourceStyleName": "..."
      },

      "metrics": {
        "unitsPerEm": 1000,
        "lineGap": 0,
        "capHeight": 700,
        "xHeight": 500,
        "ascender": 800,
        "descender": -200
      },

      "glyphs": {},

      "kerningPairs": {},

      "pairRules": {},

      "globalParameters": {},

      "randomization": {
        "seed": 12345
      }
    }

The exact schema can be adjusted if the existing application's architecture suggests a better structure.

Do not unnecessarily duplicate data that can be inherited from the base font.

---

# 4. Base font selection

At the top of the page provide:

    Mode:
      [ Create New Font | Edit Font ]

    Base Font:
      [ Select Font ▼ ]

In both modes, the user must select a base font.

The base font should be parsed and converted into the application's internal representation.

Use the existing font-loading architecture if one already exists.

If opentype.js is already used by the project, prefer using it for client-side font parsing rather than introducing another font parser without a concrete reason.

If server-side parsing is necessary, Python/fontTools is an appropriate option.

---

# 5. Base font extraction

Extract at minimum:

## Font-level metrics

- `unitsPerEm`
- `lineGap`
- `capHeight`
- `xHeight`
- `ascender`
- `descender`

Be aware that OpenType contains multiple metric systems/tables. Do not assume that a single "ascender" or "descender" value universally represents every font metric. Preserve the source information internally if necessary for correct export.

The UI can initially expose the application's normalized metrics.

## Glyph-level data

For every glyph extract:

- `glyphName`
- `unicode`
- `unicodes`
- `pathData`
- `advanceWidth`
- `leftSideBearing`
- `rightSideBearing`
- `boundingBox`

where:

    boundingBox = {
      xMin,
      yMin,
      xMax,
      yMax
    }

Do not confuse `advanceWidth` with the visual bounding-box width.

An overhanging glyph can extend beyond its advance width.

---

# 6. Glyph data model

Use a structure approximately like:

    {
      "glyphName": "A",
      "unicode": 65,
      "unicodes": [65],

      "base": {
        "pathData": "...",
        "advanceWidth": 650,
        "leftSideBearing": 20,
        "rightSideBearing": 20,
        "boundingBox": {
          "xMin": 20,
          "yMin": 0,
          "xMax": 630,
          "yMax": 700
        }
      },

      "variants": [],

      "overrides": {}
    }

The `base` data represents the imported glyph and should not be mutated by normal editing operations.

---

# 7. Glyph variants

A glyph can have multiple visual variants.

Example:

    A
      Variant 1
      Variant 2
      Variant 3

Each variant should have:

    {
      "id": "...",
      "pathData": "...",

      "advanceWidth": 650,
      "leftSideBearing": 20,
      "rightSideBearing": 20,

      "weight": 1
    }

The default `weight` is `1`.

Variant probability is proportional to weight.

Example:

    Variant A: weight 2
    Variant B: weight 1

Result:

    A = 66.67%
    B = 33.33%

Do not physically construct a large "bag" array just to implement weighting unless there is a specific reason to do so. Weighted selection should normally be implemented mathematically.

However, support a true shuffled-bag/random-without-immediate-repetition mode if useful later.

---

# 8. Glyph variant controls

The UI must allow the user to:

- add variant
- duplicate variant
- delete variant
- select variant
- edit variant
- change variant weight
- reset variant to base glyph

A variant should be able to inherit metrics from the base glyph unless explicitly overridden.

---

# 9. Global font parameters

Add a global parameters section.

The following parameters should be supported.

## Rotation

Variable name:

    rotation

Default:

    0

Unit:

    degrees

This controls rotation of normal/upright glyphs.

It should support optional randomization.

---

# 10. Italic

Variable name:

    italic

Do not implement italic purely as a mandatory skew transformation.

Support two possibilities:

1. A dedicated italic glyph variant/path exists.
2. If no dedicated italic version exists, apply a transformation to the normal glyph.

The transformation should be configurable.

The system should never destroy the original glyph when generating italic geometry.

Support optional randomization of the italic transformation.

---

# 11. Bold

Variable name:

    bold

The bold parameter controls how much the glyph becomes thicker/wider.

Prefer dedicated bold glyph geometry when available.

If dedicated bold geometry is not available, apply a generated bold transformation.

Do not permanently overwrite the base glyph.

Support optional randomization.

The implementation should keep the bold transformation separate from stroke rendering.

---

# 12. Horizontal and vertical scale

Add:

    scaleX
    scaleY

Defaults:

    scaleX = 1
    scaleY = 1

Allow optional randomization.

Also provide an optional:

    lockScale

setting.

When enabled, changing one scale dimension should preserve the aspect ratio.

---

# 13. Position randomness

Add glyph-level random position:

    positionX
    positionY

These are offsets applied to an individual glyph instance during rendering.

This is different from pair-specific `dx` and `dy`.

For example:

    positionY = random(-5, 5)

can make glyphs appear to sit at slightly different heights.

---

# 14. Underline

Support an optional underline.

Recommended variable names:

    underline.enabled
    underline.offsetY
    underline.startX
    underline.endX
    underline.thickness

For custom fonts also support:

    underline.wiggle
    underline.startShape
    underline.endShape

The underline should be generated as a separate rendering object rather than modifying glyph outlines.

---

# 15. Stroke

Support independent glyph fill and stroke rendering.

Recommended names:

    stroke.width
    stroke.wiggle

The stroke must not be baked into the glyph path.

This allows:

    fill = black
    stroke = white

or:

    fill = transparent
    stroke = black

The stroke is therefore a rendering property, not part of the base glyph geometry.

---

# 16. Randomization system

Do not represent randomization only as:

    random: true

Instead, every randomizable parameter should eventually be capable of storing a randomization configuration.

Recommended structure:

    {
      "enabled": true,
      "min": -5,
      "max": 5,
      "distribution": "uniform"
    }

Recommended variable name:

    randomization

or, for a parameter:

    rotationRandomization

Prefer the latter when clarity is more important than compactness.

Example:

    {
      "rotation": 0,
      "rotationRandomization": {
        "enabled": true,
        "min": -3,
        "max": 3,
        "distribution": "uniform"
      }
    }

Initially implement:

    uniform

but design the structure so that future distributions can include:

- gaussian
- triangular
- fixed

---

# 17. Deterministic randomness

Randomness must be reproducible.

Add:

    randomSeed

Example:

    randomSeed: 183729

The same font configuration + same text + same random seed should produce the same result.

The "Re-roll" button should change the seed.

Do not use uncontrolled calls to `Math.random()` throughout the rendering pipeline.

Use a seeded pseudo-random generator so that rendering is deterministic.

This is important for saving, debugging, undo/redo, and reproducing a generated result.

---

# 18. Glyph randomness versus variant randomness

Keep these concepts separate.

Variant randomness means:

    "Which visual version of A should be selected?"

Parameter randomness means:

    "How should the selected A be transformed?"

For example:

    A
      Variant 1
      Variant 2
      Variant 3

and independently:

    rotationRandomization
    scaleXRandomization
    scaleYRandomization
    positionXRandomization
    positionYRandomization

must be independent systems.

---

# 19. Repeated glyph behavior

Consider adding a setting:

    avoidConsecutiveVariantRepeats

This should prevent:

    AAA

from repeatedly selecting the same visual variant when multiple variants exist.

This should be optional.

Do not implement complicated anti-repetition logic unless it is needed by the existing application, but keep the data model open for it.

---

# 20. Per-glyph overrides

Global parameters provide defaults.

Individual glyphs must be able to override global values.

Example:

    global:
      rotation = 0
      rotationRandomization = [-3, +3]

    glyph A:
      rotation = 0
      rotationRandomization = disabled

This allows individual characters to behave differently.

Use:

    glyph.overrides

for these values.

Do not duplicate every global parameter into every glyph if it has not been overridden.

---

# 21. Kerning

Preserve the base font's existing kerning information.

Use:

    kerningPairs

for imported/default kerning.

Do not confuse kerning with the application's custom pair rules.

Kerning is existing font-layout information.

The custom pair-rule system is an additional application-specific positioning layer.

---

# 22. Custom pair rules

The application needs per-glyph-pair positioning.

This is required because normal side bearings cannot express:

    AV should be closer than AR

or:

    RO should cause O to move left and down.

Do NOT implement anchor chaining.

Do NOT implement entry/exit anchors.

Do NOT add anchor-based joining logic unless a future requirement explicitly proves that it is necessary.

The current system should use direct pair overrides.

Recommended structure:

    pairRules: {
      "A|V": {
        "dx": -80,
        "dy": 0
      },

      "A|R": {
        "dx": -20,
        "dy": 0
      },

      "R|O": {
        "dx": -40,
        "dy": -30
      }
    }

The separator between glyph keys should be unambiguous.

An alternative nested structure is also acceptable:

    pairRules: {
      "A": {
        "V": {
          "dx": -80,
          "dy": 0
        }
      }
    }

Choose the representation that best fits the existing application architecture.

---

# 23. Pair-rule parameters

Each pair rule should support at least:

    dx
    dy

where:

    dx = horizontal offset applied to the right glyph
    dy = vertical offset applied to the right glyph

These are additional adjustments on top of normal advance/kerning behavior.

Example:

    A → V
      dx = -80
      dy = 0

means V is moved 80 units to the left.

Example:

    R → O
      dx = -40
      dy = -30

means O is moved 40 units left and 30 units down relative to its normal position.

---

# 24. Pair-rule overlap behavior

Support:

    zOrder

Possible values:

    "normal"
    "front"
    "back"

The exact names can be changed if the existing rendering system has a better convention.

The purpose is to determine which glyph appears on top when glyphs overlap.

---

# 25. Boolean subtraction

Support optional boolean subtraction for custom overlap effects.

Recommended names:

    subtractFrom
    subtractScale

Example:

    {
      "dx": -40,
      "dy": -30,
      "zOrder": "back",
      "subtractFrom": ["R", "M"],
      "subtractScale": 1.1
    }

Meaning:

The current glyph can be used as a geometric subtraction shape against the specified neighboring glyph(s).

This operation must be non-destructive.

Do not permanently alter the source glyph outline.

---

# 26. Pair-rule resolution order

When laying out text, use this conceptual order:

1. Base glyph advance width
2. Base font kerning
3. Application-specific pair rule
4. Glyph-level positioning/randomization
5. Final rendering transformation

The exact order can be adjusted if required by the rendering implementation, but the behavior must be deterministic and documented.

Do not accidentally apply the same spacing adjustment twice.

---

# 27. Main preview

The main panel must contain a live text preview.

Default text:

    As Beverly Carefully Designed Every Font, George Helped Identify Just Key Letters.
    Many New Options Provided Quite Remarkable Styles To User Views, While Xavier Yearned for Zeal. ÄÖÜäöüß
    0123456789!?.,:;"'()[]{}<>_&@#$€%*+-=/|\~^`

Preserve the line breaks.

The preview must update whenever relevant font parameters change.

---

# 28. Preview controls

Add:

    Show helper lines
    Re-roll randomness

Helper lines should include:

- baseline
- x-height
- cap height
- ascender
- descender
- line gap

The helper lines should be visual-only and must not affect the font data.

---

# 29. Glyph inspection area

Below the main text preview, display the currently selected glyph enlarged.

Show:

- glyph outline
- baseline
- x-height
- cap height
- ascender
- descender
- bounding box
- advance-width boundary
- side bearings

This is important because the visual glyph bounding box and advance width are not the same thing.

---

# 30. Glyph table

Display a table/list containing all available glyphs.

At minimum:

- A-Z
- a-z
- 0-9
- punctuation
- symbols
- any additional glyphs available in the base font

Each glyph row should show at least:

    character
    glyphName
    unicode
    number of variants
    effective variant weight
    whether overrides exist

Hovering over a glyph should:

1. Highlight occurrences in the preview.
2. Show the glyph in the inspection area.
3. Show helper lines.
4. Show its variants.

Clicking should select the glyph for editing.

---

# 31. Glyph editor

When a glyph is selected, show:

    Glyph
    Character
    Unicode
    Glyph name

Then:

    Base glyph
    Variants
    Overrides
    Metrics
    Transformations

The user should be able to edit the glyph-specific values without modifying the original imported base glyph.

---

# 32. Character-set management

Do not hard-code the editor to only A-Z and a-z.

The internal system should support arbitrary Unicode glyphs.

The UI should eventually support filtering by:

- uppercase
- lowercase
- numbers
- punctuation
- symbols
- extended Latin
- other Unicode ranges

A first implementation may expose only the characters present in the selected base font.

---

# 32b. Character set coverage

The initial character list in the idea notes above (§1) is a floor, not a ceiling. Target
**Adobe Latin-1** (~229 glyphs) as the minimum glyph-coverage set to design the default grid
against -- it is a font-industry glyph-coverage standard (distinct from a transmission encoding
like ISO-8859-1/Latin-1, which is smaller and lacks e.g. `€`), and it is a strict superset of the
original character list, so nothing already planned needs to change, only extend.

Glyphs added beyond the original list are still addressed by `unicode` per §32 -- this section
only affects which glyph cells the grid ships with by default and their display order (see §1).

---

# 32c. Composite-glyph component sharing (accents/diacritics)

Accented letters (`Ä`, `À`, `Á`, ...) should default to being *composed* from a base letter glyph
plus a shared diacritic-mark glyph, rather than each being edited as an independent outline --
this reuses the existing shape-module leaf-reference model (`shapeModule.ts`), no new persistence
concept is needed:

- A composite glyph variant is a `ShapeModuleData` whose leaves are (a) a live reference to the
  base letter's own glyph variant, by id, and (b) a live reference to the shared accent-mark
  glyph, combined via a positioning op. Because leaf references are live pointers, editing the
  referenced base glyph or accent mark automatically propagates to every composite glyph still
  referencing it -- this is exactly the same sharing semantics `shape_modules` rows already get
  today when two modules reference the same shape, not new behavior.
- The default composition graph (which base + which mark each accented glyph decomposes into) is
  seeded from **Unicode NFD (Normalization Form D)** decomposition (`"Á".normalize('NFD')` in JS,
  `unicodedata.normalize('NFD', ...)` in Python) -- an official standard already built into both
  runtimes, not a hand-maintained table. If the imported base font ships its own composite-glyph
  component data (common in TrueType fonts, sometimes with font-specific positioning offsets that
  differ from generic NFD), prefer that instead; fall back to NFD when the font has none.
- "Disconnect" a composite glyph from a shared component (toggleable, per-component, per-glyph --
  "disconnect it from all or specific ones") means baking that one leaf reference into a frozen
  geometry snapshot on that glyph only, mirroring the existing live-reference-vs-baked-leaf
  distinction (`{origin: {...}}` vs `{geom: rings}`) already used for shape-module leaves
  elsewhere in this app. Reconnecting is not required to be supported symmetrically in the first
  version.

---

# 33. Composite glyphs and accents

The data model should leave room for composite glyphs.

For example:

    é

may be represented by:

    e
    +
    acute accent

rather than requiring a completely independent manually edited outline.

Do not implement a complex anchor system for this initial version.

If composite glyph support is added later, use the font's existing component information where possible.

---

# 34. Ligatures

Do not implement custom ligature behavior in the first version.

The application does not need ligature replacement for the current use case.

The system should, however, avoid making architectural decisions that make future ligatures impossible.

Keep ligatures conceptually separate from:

- kerning
- pair positioning
- overlap
- boolean subtraction

A ligature is a glyph substitution problem; the current custom system is primarily a positioning/transformation problem.

---

# 35. Font metrics normalization

Investigate whether the application should normalize all imported fonts to a common `unitsPerEm`.

If normalization is implemented:

1. Convert all glyph coordinates and metrics into the application's normalized coordinate system.
2. Store the original source metrics.
3. Keep enough information to export correctly.
4. Do not lose precision through unnecessary repeated conversions.

Do not assume that all fonts use the same `unitsPerEm`.

The application should be able to import fonts with different source units and make their behavior comparable.

---

# 36. Export architecture

The internal model must not be SVG-only.

The eventual goal is to export a real font.

The architecture should therefore preserve:

- glyph outlines
- Unicode mappings
- glyph names
- advance widths
- side bearings
- font metrics
- kerning
- metadata

Application-specific features that cannot be represented directly in the exported OpenType font should remain available as application metadata.

The export pipeline should be designed separately from the preview renderer.

---

# 37. SVG rendering versus font export

SVG path data is the application's editable/renderable representation.

It is NOT necessarily the final font representation.

Use a clear distinction between:

    pathData

and:

    exportedFontData

The rendering pipeline should be able to generate SVG/path geometry without permanently changing the source font.

---

# 38. Undo / redo

Implement undo/redo using the application's existing mechanism if one exists.

At minimum, these operations should be undoable:

- parameter changes
- glyph edits
- adding/removing variants
- changing variant weights
- pair-rule changes
- resetting glyphs
- changing random seed

The base font should always remain recoverable.

---

# 39. Reset functionality

Provide:

    Reset glyph
    Reset glyph overrides
    Reset pair rule
    Reset all custom parameters
    Reset entire font to base font

"Reset" must remove custom overrides rather than attempting to reconstruct the original font from transformed data.

---

# 40. UI organization

Suggested right panel sections:

    Base Font
    Font Metrics
    Global Transformations
    Randomization
    Stroke
    Underline
    Glyph Overrides
    Glyph Variants
    Pair Rules
    Font Metadata
    Export

Sections can be collapsible.

Avoid putting every parameter into one enormous flat panel.

---

# 41. Pair-rule editor UI

A pair-rule matrix would be useful.

Example:

            A    B    C    D    E    ...    V
        A   —    0    0    0    0    ...   -80
        B   0    —    0    0    0    ...     0
        C   0    0    —    0    0    ...     0
        ...

Clicking a pair opens:

    Pair: A → V

    Horizontal offset: -80
    Vertical offset: 0

    Z-order: Normal

    Boolean subtraction: Off

This is likely easier to manage than editing hundreds of pair objects individually.

---

# 42. Performance

The preview must remain responsive while editing.

Do not regenerate the entire font from scratch for every small UI change if it can be avoided.

Use a layered/render-cache approach where appropriate:

- cache imported base glyphs
- cache unchanged variants
- cache transformed glyphs where practical
- only recalculate affected glyphs
- only re-layout affected text when possible

However, correctness is more important than premature optimization.

---

# 43. Data ownership

Clearly distinguish:

    Base font data
    User-edited font data
    Runtime rendering data

Do not store temporary rendering values in the persistent font definition.

For example, a random rotation generated for one rendered glyph instance should not overwrite the saved `rotation` parameter.

The saved font definition should describe the rules.

The renderer should generate the current result from those rules and the seed.

---

# 44. Recommended custom variable names

Use these names unless an existing project convention conflicts:

Font:

    unitsPerEm
    lineGap
    capHeight
    xHeight
    ascender
    descender

Glyph:

    glyphName
    unicode
    unicodes
    pathData
    advanceWidth
    leftSideBearing
    rightSideBearing
    boundingBox

Glyph variants:

    variants
    variantId
    weight

Transformations:

    rotation
    scaleX
    scaleY
    positionX
    positionY

Italic/bold:

    italic
    bold

Stroke:

    stroke.width
    stroke.wiggle

Underline:

    underline.enabled
    underline.offsetY
    underline.startX
    underline.endX
    underline.thickness
    underline.wiggle
    underline.startShape
    underline.endShape

Randomness:

    randomSeed
    rotationRandomization
    scaleXRandomization
    scaleYRandomization
    positionXRandomization
    positionYRandomization

Pair rules:

    pairRules
    dx
    dy
    zOrder
    subtractFrom
    subtractScale

Glyph-specific settings:

    overrides

Font metadata:

    familyName
    styleName
    version
    copyright
    license

---

# 45. Do not use these names

Avoid ambiguous custom names such as:

    weight

for boldness/thickness at the font level, because `weight` is already useful for variant selection.

Instead:

    bold

for the bold transformation.

And:

    weight

for the probability/selection weight of a glyph variant.

Also avoid:

    random

Use:

    randomization

or a specific property such as:

    rotationRandomization

Avoid:

    offset

when the direction matters.

Use:

    dx
    dy

for pair-relative offsets.

Avoid:

    width

when referring to advance width.

Use:

    advanceWidth

Avoid:

    bbox

Use:

    boundingBox

Avoid:

    path

for the application's persistent serialized SVG data if there could be confusion with a library's Path object.

Use:

    pathData

for serialized path data.

---

# 46. Important distinction: variant weight versus font weight

Do not confuse:

    variant.weight

with:

    bold

`variant.weight` means:

    "How likely is this visual variant to be selected?"

`bold` means:

    "How much should this glyph/font be emboldened?"

They are completely different concepts.

---

# 47. Initial implementation scope

Implement in this order.

## Phase 1 — Font loading

- Base-font selection
- Font parsing
- Glyph extraction
- Font metrics extraction
- SVG/path rendering
- Basic preview

## Phase 2 — Glyph editing

- Glyph table
- Glyph inspection
- Glyph variants
- Variant weights
- Glyph overrides

## Phase 3 — Transformations

- rotation
- italic
- bold
- scaleX
- scaleY
- positionX
- positionY
- stroke
- underline

## Phase 4 — Randomization

- seeded random generator
- parameter randomization
- reroll button
- deterministic preview

## Phase 5 — Layout rules

- imported kerning
- custom pair rules
- dx
- dy
- z-order
- overlap
- subtraction

## Phase 6 — Persistence

- save/load custom font definitions
- undo/redo
- reset functionality
- metadata

## Phase 7 — Export

- TTF/OTF export
- preservation of standard font metrics
- preservation of Unicode mappings
- preservation of kerning where supported

---

# 48. Implementation instructions for the coding agent

Before writing substantial code:

1. Inspect the existing React application structure.
2. Find the implementation of the `P_Shapes` Editor page.
3. Reuse its layout, panel, state-management, styling, and component conventions where appropriate.
4. Inspect the existing Flask API structure.
5. Determine whether font parsing is already implemented anywhere.
6. Determine whether opentype.js, fontTools, or another font library is already installed.
7. Do not introduce a second font-processing library without first checking the existing dependencies.
8. Inspect existing naming conventions in the codebase and follow them unless they conflict with the font-specific naming conventions in this specification.
9. Identify where application data/models are persisted.
10. Implement the smallest coherent vertical slice first: load one font → extract glyphs → render preview → select glyph → inspect glyph.

Do not implement the entire feature in one huge change.

After the first working vertical slice, verify the data model before adding variants, randomness, and pair rules.

---

# 49. Important design constraint

Do not implement anchor chaining, entry anchors, exit anchors, or anchor-based pair positioning for this feature.

The required pair behavior is currently:

    glyph A
       +
    glyph B
       ↓
    pair-specific dx/dy/z-order/subtraction

This is intentionally simpler than an anchor system.

If a future requirement needs precise geometric connection points, that should be treated as a separate feature and should not complicate the initial implementation.

---

# 50. Success criteria

The feature is successful when the user can:

1. Select a base font.
2. See the font rendered in the preview.
3. Inspect the extracted font metrics.
4. Inspect individual glyph geometry and metrics.
5. Create multiple visual variants of a glyph.
6. Assign different selection weights to variants.
7. Apply global transformations.
8. Override transformations for individual glyphs.
9. Add controlled randomness.
10. Reproduce the same random result using a seed.
11. Reroll the generated appearance.
12. Define custom spacing for individual glyph pairs.
13. Move the second glyph horizontally and vertically for a specific pair.
14. Control overlap ordering.
15. Apply optional boolean subtraction.
16. Preview all of this live.
17. Save the font definition without destroying the base font.
18. Eventually export the resulting font as a standard font file.

The implementation should remain extensible enough to add additional glyph variants, randomization modes, composite glyphs, and export features later without redesigning the core data model.