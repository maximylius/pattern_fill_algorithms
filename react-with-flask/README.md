# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) (or [oxc](https://oxc.rs) when used in [rolldown-vite](https://vite.dev/guide/rolldown)) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/) for Fast Refresh

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.


## Roadmap
Add page: Create Module
Allows you to create or load and modify a module. A module is an arrangement of shapes that creates an interface to accept input values that it uses to modify the shape arrangement. a single module would be, for example a hexagon scaled at 100% and then a hexagone scaled at 1%. The module page should exhibit slider inputs for the module.

Circle: Center, Radius. Maybe Drag to increase radius. 
CircleSegment Drag to change the arc keeping its two vertices fixed.

Function: Replace selected vertices with SmartShape (open editor, auto-infers, selects and adjusts)
When smart shape is selected, then its children shall become visible / clickable: circles, circleSegments, rectangles. When children are modified their editor shall pop open. 




"Conformal Mask" e^z, esher grid, doubly periodic or eliptic functions  
I have a polygon within a lattice cell how do i transform its coordinates to be u,v taking only values from 0.0 to 1.0?


rework data structure of shapes in js
create class for modules
think through sensible propagation of random seeds
create pattern repetion. alternate checkbox, drodown by rows (default) or columns. 
cmd+a should not use default behaviour but select all shapes    


why does outer radius have no effect on circular sectors? Maybe it makes more sense have this parameter fixed to 1 and add the additional scale_x and scale_y. Also think whether it would make sense to pass 

add mirror function, rotated scale, when adjusting scale have by default True locked proportions.

# high priority
When in Shape Module multiple shapes are entered into the same input field: then this is the shorthand to apply shape_operations.py: ext_MultiPolygon on them. Only dump shapes can be put into the same input field. 


When one a submenu of one button is open in the toolbar - when then a different button in the toolbar is clicked, the submenu shall close.



When switchin the input type to random it shall pre-select the Randomizer type that fits the input datatype. Size shall be chosen appropriately. For inputs that only accept a single input of a fixed length parameter size shall be automatically set. If size needs to be set to 1 leaving the input blank is preffered. For inner_cntrd_rel the input size should be fixed to 2. 


in line 514 in api - instead of falling back to the hardcoded param defaults use the defaults of the function itself.

add function to combine layers - allows to order them which overlaps which and set individual opacity. When this layer is then exported or used within pixel_to_np_array: the following should happen: first an envelope around the combined layer shall be drawn. and they shall be combined into one .png or .jpg - with empty space whereever no layer covers the space. 

Also the image layer should expose the function to rotate picture with a slider from -180 to 180.

When in the image processing page at the bottom of the layer list, there shall be an option = default = True whether to display the svg on top of picture or not.

to layer: add color picker and opacity slider
integrate Centroid markers overlay into main svg. Choose x as marker for dumb shapes and import { CgSmartphoneChip } from "react-icons/cg"; as marker for smart shapes


when in an image layer: the button fit to size shall the viewbox in a way that the image fills the svg

Clicking "hide all" and "show all" in the layers panel should be synced to the "hide all" "show all" in the shapes list and should have the same functionality.



Allow functionality at the bottom of the options for smart shapes, lattices, and in chain modules field to add own .py script with file navigator. That file should then be imported by the server: ensure to not overwrite any namespaces. After selecting the file a view shall be presented that is a list of all the functions that exposed by the script. The list is a checkbox list. By defaul everything starting with "_" is not selected, the rest is. Below that list there is a checklist with make available for "Smart Shape", "Lattice", "Chain Module Functions". By default only the one from which the add custom function is selected. Finaly there is the button "Import" or "Discard" that adds or removes those functions for the respective options. 


THINK THROUGH HOW TO HANDLE RANODOMNESS
where to apply scaling?

# low priority
Improve ui for Polygon N side

by default load "C:\Users\econometrics\Documents\Privat\pattern_fill_algorithms\pattern_pngs\Abstraction Moderne 2d" into image layer

be clever with the preview: if the preview has been generated and no parameters has been changed and re-roll random hasnt been clicked, then just use the result from the preview instead of tasking a new calculation.

Would it improve the performance if the non-active layer elemens

in the shape layer: if another tools panel or side panel is opened close the chain module panel if it empty 




Input field value: They should allow to type invalid inputs. Validation shall only be applied once the focus leaves the input field. They should get red borders while the input is not valid.

input list inputs should know to be a list of what. Show list[float] instead of only list. Default Seq should go from 0.25 to 0.75 with 3 steps.

Chain Module shall show a preview when the inputs are changed and valid.

Disallow shape modification of smart shapes outside of the chain module process? There should be a button: convert smart shapes to dumb or copy smart shapes as dumb. When clicked the selected smart shapes shall be replaced or copied as dumb. Potentially add warning message when converting to dumb that allows to click "undo" and "insert copy instead". The old smart shapes shall then removed from selected shapes and the new shapes shall be added to selection.

Add shape smoothing algorithms to ui.

run make_valid on any polygon that is received from ui shall be 
if not polygon.is_valid:
    polygon.

choose a sensible scaling factor between py and svg objects. 


Rename "More" expandable sections to "Show More" and toggle to "Show Less" when opened.


When clicking in an empty space of the canvas - if no drawing is made and no shape is clicked the current selection shall be removed (unless ctrl is hold)

under lattice type there shall be another expandable option called select pre-sets that allows to select from pre-sets dropdown. 
Quadrilateral: Square Lattice, Rhombus Lattice, more complex ones.

add function to mirror polygon along axis or point

Propably the easiest would be a Polygon cutter tool:
Allows to draw or click lines that can snap to vertices (default True for selected Polygons, snap radius defaul = x px, default False: all visible Polygons)

Also there should be a tool to deform the unit cell

Now when creating a multipolygon it splits the individual polygons into paths with multiple M objects between it. Instead why not moving them into one group? How about wrapping each path into a group attribute anyways? Think on having a shapeId consisting of a list of svg Elements and svgElementId.


Create expandable "Style" section at the bottom of Lattice element configuration aswell as the shapepropspanel. When multiple selected it should allow to set a cmap. It should have toggle apply only to selected - apply to more. When apply to more it should have checkboxes: "Current" "Future" "Dump" "Smart" "Module" all preselected as true. Style attributes: Color, Edgecolor, Linewidth, Linestyle, Opacity. Color can be either cmap or with color picker.
Write css s.t. it overwrite the default colors if there is a specified one.


Write functions s.t. the allowed value range for arguments can be extracted with a function. maybe val:float={'min':0.0,'max':1.0, 'default':0.1}['default']


Setup testing process that automates clicking all the options and creating shapes etc.


Allow user to create new functions for inputs: Randomizer, Reactive via add new. Prepopulate code with helpers.
For starters import 
np.random: random, integers, standard_normal, choice, shuffle, permutation, normal, uniform, binomial, poisson
math: ceil, floor, sqrt, pow, fabs, exp, log, log10, sin, cos, tan, degrees, radians, factorial, gcd

Add axis ticks. Add the coordinate of the current cursor position in svg in the footer. 

While drawing a new shape via freehand or click poly, insert dumb shapes or "Substract Polygon" 


Create datastructure: 
- geometry:Union[Polygon, MultiPolygon] this would have the geoemtry for dumb shapes, for smart shapes and shape modules and pattern modules it should have the geometry of the last realization
- shape_type:Literal['dumb','smart','module','pattern', 'text', 'alphabet', 'randomizer','ReactiveInput' 'OptimizingInput', 'Calculation', 'InputLayer']
- project_id:str = project id to which the shape belongs. Additional to project ids there are the meta-projects 'default', 'examples' and some more to be defined.
- func:str = None for 'dumb', shape_name for 'smart', operation for 'module', lattice function for 'pattern', letter for 'alphabet'
- kwarg0, kwarg1, ... kwarg19:any the values for the sorted kwargs as inputs for the func. They could be either shapes from the same table 
for now one holisitic 
dumb shapes shall be saved 
gkpg (default) (Offer alternatives like WKB, GeoJSON, shp)
- shapes: at best there
    import geopandas as gpd
    project_ids = ["id1", "id2", "id3"]
    # Wir erstellen einen String: "project_id IN ('id1', 'id2', 'id3')"
    ids_string = ", ".join([f"'{id}'" for id in project_ids])
    where_clause = f"project_id IN ({ids_string})"
    # Lädt nur die Zeilen der gewählten Projekte in den Speicher
    gdf = gpd.read_file("data.gpkg", where=where_clause)
project data structure:
- array of connected shape
- array of layers
- 
project:
- id
- layer_ids:
- 
Write a function that collects all used shape ids: thats all shapes that are not deleted plus their dependencies. It should have a column soft_delete:bool, dependencies:list[int], 

Rework the name creation of new shapes: Dont use underscores: instead of "Circular Sectors_1" the shape shall be called "Circular Sectors 1". Also the Lattice, Lattice Center and Patterns need the counting to increase. Also start always with "Pattern 1" Instead of "Pattern".

Options to have nested Groups of shapes. 

The input field for bind to cell shall be a dropdown allowing only sinlge selection. (default should stay the last created center element.)

Whwn adding a Random input it shall preselect the appropriate input type and prepoluate it. Also make sure to take into account what type the parameter should be (e.g. list for choices)

bind_skeleton shall appear in the list of operation for ShapeModule just as the other inputs.



when creating lattice elements: 
shapes need to be selected as lattice elements

Write a function that deform lattice iteratively:
pt(x1,y2) -> (0.5*(a*x0+(1-a)*x1+b*x2+(1-b)*x1), 0.5*(c*y0+(1-c)*y1+d*y2+(1-d)*y1)), where a,b,c,d <0.5,>=0, default 0.1. extra params for border that is allowed to be <0
params of the function: n_iter:int, min_share:float=0.0, max_share:float=0.5, 
This is easy with static lattice but become complicated with deformed lattice as the many in between points would need to be adjusted aswell - but only in the last iteration. It should then know what the intial vertex was.


Pixel Image, Shape Layer and self itself shall have a by default collapsed section at the end. That Section allows to add (nested) operations just as in the ShapeModule. But this time Reactive Inputs are not allowed. 

Reactive Inputs shall be abbreviated with "React" not "Rx."

Somewhere i have seem to lost the reactangle-selection draw tool. Please re-add. Also make sure that the .selection class applied to them.

Redesign the left side panel: at the top it should have bookmarks with the open section ShapePropsPanels named "Dumb", "Smart", "Module", "Text" "Lattice", "Pattern". They dont need minmize buttons only x button within the bookmarks. Above the layers there is the shapes section which can be collapsed.



For lines: allow dashed dotted style. 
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

Ensure that the simple shapes and lines can also be used in "substract" mode

When a Module is selected Shapes Properties Panel shall open the shapes panel

There should be an option to deactivate all svg element effects making them non clickable or hoverable

it should not try to create a preview for shape module when shapes input is empty.


the modal to add randomizer, sequence, reactive should have the buttons 
'New', 'Link', 'Copy' not in the top line but in the second row. 'New' shall be selected by default.




Also make sure create an adjusted version to exhibit_inputs and resolveRandomizer accounting for the fact that in the future it should be able to nested - parameters of randomizer might be reactiveInputs and or randomizer. Also reactiveInputs might be more reactiveInputs or randomizer. If their is nested reactiveInput.


Add function that takes 1 shape as default argument. And that take at 1 up to n other shapes as second input. Then it has a third argument that can be single integer or randomizer, reactiveInput or calculation. That integer determines which of the shapes is returned. For safety use n%(1+len(alternative_shapes))
The non selected shapes dont need to be build. Turn Polygons, MultiPolygons, smartshapes into ShapeModule at the beginning of pattern for consistency. 

Allow nested groups for shapes
When returning a pattern there should be one wrapper group with id=pattern_id. Then each shapemodule within should have its own group. When exploding a group it shall only explode the group by one level. If unary_union return multipolygon then these shall be not a single path but still a group of paths.
The shapemodule ids shall be created aswell in the pattern Module.
The face element in the center cell shall use the same seeds as the current version in the svg (if it fulfills those conditions of seed = none and has realization) 


allow right-click on toolbar, have the same effect as clicking on small arrow.

after having drawn a line via draw-line it should keep all the draw info in mind, until a new line is drawn: it should allow to adjust the parameters with which the line is drawn after its finished - the line shall then be updated accordingly.

# add controls


bound box to scale
    - dump
    - smart
    - module
    - lattice

centroid move: 
    lattice: offset_x, offset_y

skew
    - dump
    - smart
    - module
    - lattice

bound box to scale
    - dump
    - smart
    - module
    - lattice

rotate
    - dump
    - smart
    - module
    - lattice

curvature
    - lattice

lattice:
    width click on line: modify the nth%len input
    height click on line: modify the nth%len input
    angles should be at the top most visible element or leftmost

r_levels Smart shapes

