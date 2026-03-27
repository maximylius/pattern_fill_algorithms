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


Also both smart shapes and modules should have the following option: "insert dumb": this will insert the shapes as simple multipolygon forgetting all the smart connections. It should insert the current blueprint (the current random realization). If the shape has still the name "Smart ..." it should instead be named "Dumb ...". This shape shall also be posted to the server.

for the create_ngon function add the option parallel:bool=False that make it that opposite edges are forced to be parallel if possible (if n is even) 

Add placeholder page: 3D Projection

circular sectors make regularity param accept a list of values

rework data structure of shapes in js
create class for modules
think through sensible propagation of random seeds
create pattern repetion. alternate checkbox, drodown by rows (default) or columns. 
cmd+a should not use default behaviour but select all shapes    

add line-based drawing and line based split. add this option to eraser tool. Line based should again allow to open a submenu when clicked on small arrow that allow to set scale x and y of pen. Allow to adjust tip shape: from preset: circle, square or select any of currently open dumb shapes. Allow to rotate tip. Allow advanced options that make it that upon start and release the width scales from and to 0%-100% for the first or last x seconds (default=0.5). Rename "Freehand" to "Draw Outline". Rename "Click Polygon" to "Click Outline". Add "Draw Line" under the draw options. Add option and functionality to draw the line based on clicks "Click Line". 

why does outer radius have no effect on circular sectors

for rotate, scale, skew add options to to rotate around points of bounding box. Write a wrapper function for this. 

Input field value: They should allow to type invalid inputs. Validation shall only be applied once the focus leaves the input field. They should get red borders while the input is not valid.

Chain Module shall show a preview when the inputs are changed and valid.

Disallow shape modification of smart shapes outside of the chain module process? There should be a button: convert smart shapes to dumb or copy smart shapes as dumb. When clicked the selected smart shapes shall be replaced or copied as dumb. Potentially add warning message when converting to dumb that allows to click "undo" and "insert copy instead". The old smart shapes shall then removed from selected shapes and the new shapes shall be added to selection.


Add shape smoothing algorithms to ui.

Rename "More" expandable sections to "Show More" and toggle to "Show Less" when opened.


When clicking in an empty space of the canvas - if no drawing is made and no shape is clicked the current selection shall be removed (unless ctrl is hold)

Create expandable "Style" section at the bottom of Lattice element configuration aswell as the shapepropspanel. When multiple selected it should allow to set a cmap. It should have toggle apply only to selected - apply to more. When apply to more it should have checkboxes: "Current" "Future" "Dump" "Smart" "Module" all preselected as true. Style attributes: Color, Edgecolor, Linewidth, Linestyle, Opacity. Color can be either cmap or with color picker.
Write css s.t. it overwrite the default colors if there is a specified one.


Write functions s.t. the allowed value range for arguments can be extracted with a function. maybe val:float={'min':0.0,'max':1.0, 'default':0.1}['default']


Setup testing process that automates clicking all the options and creating shapes etc.



Add axis ticks. Add the coordinate of the current cursor position in svg somewhere. 



