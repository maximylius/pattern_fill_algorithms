import React from 'react';
import { FaPaintBrush } from 'react-icons/fa';
import { MdTextFields, MdAccountTree, MdGridOn, MdWorkspaces } from 'react-icons/md';
import { SMART_SHAPE_PRESET_ICONS } from '../Toolbar/smartShapeIcons';
import { GeneratorIcon } from '../Toolbar/GeneratorIcon';
import type { ShapeOriginData } from '../../../types';

/** What kind of shape it is, as an icon: the preset or generator of a smart shape, a symbol for text, modules, lines (brush
 *  strokes), lattices and group members. A shape that is just a vector path (it has no recipe) gets the word "None", unlike any
 *  real icon. Used by the Shapes table and the shape pickers. */
export function shapeTypeIcon(shape: { shapeClass: string; origin?: ShapeOriginData; isLine?: boolean }): React.ReactNode {
    const o = shape.origin;
    if (shape.isLine || shape.shapeClass === 'line-shape') return <FaPaintBrush />;
    if (!o) return shape.shapeClass === 'smart-shape' ? <GeneratorIcon name="" /> : <span className="shapes-table-none">None</span>;
    switch (o.type) {
        case 'smart': return (o.presetId && SMART_SHAPE_PRESET_ICONS[o.presetId]) || <GeneratorIcon name={o.shapeName} />;
        case 'text': return <MdTextFields />;
        case 'module': return <MdAccountTree />;
        case 'line': return <FaPaintBrush />;
        case 'lattice': return <MdGridOn />;
        case 'group-member': return <MdWorkspaces />;
        default: return <span className="shapes-table-none">None</span>;
    }
}
