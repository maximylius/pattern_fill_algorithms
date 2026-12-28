import React, { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MdVisibility, MdVisibilityOff, MdLock, MdLockOpen, MdCallSplit, MdDeleteForever, MdEdit, MdCenterFocusStrong } from 'react-icons/md';
import { FaPaintBrush } from 'react-icons/fa';
import { GlassButton } from '../GlassForm/GlassButton';
import { SvgNestedGroupShape } from './svg_shape';
import { getShapePreset } from '../SmartShape/shapePresets';
import { SMART_SHAPE_PRESET_ICONS } from '../Toolbar/smartShapeIcons';
import { GeneratorIcon } from '../Toolbar/GeneratorIcon';
import { MdTextFields, MdAccountTree, MdGridOn, MdWorkspaces } from 'react-icons/md';
import type { Point, ShapeId, ShapeRecord, ShapesDict, ShapeStyleOverride } from '../../../types';
import { shapeTypeIcon } from './shapeTypeIcon';
import '../../../styles/shapes-table.css';

/** The Shapes list, maximized: one row per shape with a preview and every property the shape stores, the actions at the right.
 *  A double click on a row zooms to the shape. */
interface ShapesTableProps {
    shapes: ShapesDict;
    selectedIds: string[];
    hoveredShapeId: ShapeId | number;
    setHoveredShapeId: (id: ShapeId | number) => void;
    layerNames: Record<string, string>;
    hiddenShapeIds: Set<ShapeId>;
    unlockedGroupIds: Set<ShapeId>;
    editingLabelId: string | null;
    editingLabelVal: string;
    setEditingLabel: (id: string | null, value?: string) => void;
    onSelectShape: (id: string, e: React.MouseEvent) => void;
    onContextMenuShape: (id: string, e: React.MouseEvent) => void;
    onRename: (id: string, label: string) => void;
    onZoomTo: (id: string) => void;
    onToggleVisibility: (id: ShapeId) => void;
    onToggleGroupUnlock: (id: ShapeId) => void;
    onUngroup: (id: string) => void;
    onEditShape: (id: string) => void;
    onDelete: (id: string) => void;
    /** The layers' own colours ("r g b") and modes, for the fill/border a shape inherits. */
    layerColors: Record<string, LayerColors>;
    /** Shapes of other layers than the active one (shown dimmed; their edits start with switching to their layer). */
    foreignIds?: Set<string>;
    /** Sets the shape's own fill/border (styleOverride). */
    onStyle: (id: string, patch: Partial<ShapeStyleOverride>) => void;
}

export interface LayerColors { fill?: string | null; edge?: string | null; fillMode?: string; edgeMode?: string }

/** Where a shape's fill or border comes from. Not read from the canvas node: that one follows hover and selection. */
type ColorSource =
    | { kind: 'own'; css: string }
    | { kind: 'layer'; css: string; enforced: boolean; layerName: string }
    | { kind: 'rule'; reactive: boolean; colors: string[]; levels: string }
    | { kind: 'default' };

const rgbCss = (c?: string | null) => (c ? `rgb(${c.trim().split(/\s+/).join(',')})` : undefined);

function colorSource(shape: ShapeRecord, which: 'fill' | 'edge', layers: Record<string, LayerColors>, layerNames: Record<string, string>): ColorSource {
    const lc = shape.layerId ? layers[shape.layerId] : undefined;
    const layerName = shape.layerId ? (layerNames[shape.layerId] ?? '') : '';
    const lcol = rgbCss(which === 'fill' ? lc?.fill : lc?.edge);
    const mode = (which === 'fill' ? lc?.fillMode : lc?.edgeMode) ?? (lcol ? 'default' : 'off');
    if (mode === 'enforced' && lcol) return { kind: 'layer', css: lcol, enforced: true, layerName };
    if (which === 'fill') {
        const rule = shape.groupColorRule;
        if (rule && ((shape.resolvedColors && Object.keys(shape.resolvedColors).length > 0) || rule.defaultBinding || Object.keys(rule.perKeyBindings ?? {}).length)) {
            const bindings = [rule.defaultBinding, ...Object.values(rule.perKeyBindings ?? {})];
            return { kind: 'rule', reactive: bindings.some(b => b !== undefined && typeof b !== 'string'),
                colors: [...new Set(Object.values(shape.resolvedColors ?? {}))].slice(0, 5), levels: rule.groupBy.join(' > ') };
        }
    }
    const own = which === 'fill' ? (shape.styleOverride?.cmap ? undefined : shape.styleOverride?.color) : shape.styleOverride?.edgecolor;
    if (own) return { kind: 'own', css: own };
    if (mode === 'default' && lcol) return { kind: 'layer', css: lcol, enforced: false, layerName };
    return { kind: 'default' };
}

let hexProbe: HTMLElement | null = null;
/** Any CSS colour as #rrggbb, for <input type=color>. */
function toHex(css: string): string {
    if (/^#[0-9a-f]{6}$/i.test(css)) return css;
    if (!hexProbe) hexProbe = document.createElement('span');
    hexProbe.style.color = '';
    hexProbe.style.color = css;
    document.body.appendChild(hexProbe);
    const m = getComputedStyle(hexProbe).color.match(/\d+(\.\d+)?/g);
    document.body.removeChild(hexProbe);
    return m ? '#' + m.slice(0, 3).map(n => Math.round(Number(n)).toString(16).padStart(2, '0')).join('') : '#000000';
}

/** A shape's proper fill or border colour: a swatch that opens the colour picker (an inherited colour becomes the shape's own once
 *  changed), or, for a colour rule, its colours with a badge: "rule" (per part) or "reactive" (driven by channels). */
function ColorCell({ shape, which, layers, layerNames, onStyle, onOpenRule }: {
    shape: ShapeRecord; which: 'fill' | 'edge'; layers: Record<string, LayerColors>; layerNames: Record<string, string>;
    onStyle: (patch: Partial<ShapeStyleOverride>) => void; onOpenRule: () => void;
}) {
    const src = colorSource(shape, which, layers, layerNames);
    const key = which === 'fill' ? 'color' : 'edgecolor';
    if (src.kind === 'rule') {
        return (
            <button type="button" className="shapes-table-rule" onClick={onOpenRule}
                title={`${src.reactive ? 'Colours follow channels (reactive)' : 'Colour rule per part'}${src.levels ? `, by ${src.levels}` : ''}. Click to edit the rule.`}>
                <span className="shapes-table-rule-swatches">
                    {src.colors.length ? src.colors.map(c => <span key={c} className="shapes-table-swatch" style={{ background: c }} />) : <span className="shapes-table-swatch none" />}
                </span>
                <span className="shapes-table-badge">{src.reactive ? 'reactive' : 'rule'}</span>
            </button>
        );
    }
    if (src.kind === 'default') {
        return (
            <label className="shapes-table-colorcell" title="Default colour. Click to set one for this shape.">
                <span className="shapes-table-swatch none" />
                <input type="color" value="#808080" onChange={e => onStyle({ [key]: e.target.value })} />
                <span className="shapes-table-badge dim">default</span>
            </label>
        );
    }
    const enforced = src.kind === 'layer' && src.enforced;
    return (
        <label className={`shapes-table-colorcell${enforced ? ' locked' : ''}`}
            title={enforced ? `Enforced by layer "${src.layerName}"` : src.kind === 'layer' ? `From layer "${src.layerName}". Click to set one for this shape.` : `${src.css}. Click to change.`}>
            <span className="shapes-table-swatch" style={{ background: src.css }} />
            {!enforced && <input type="color" value={toHex(src.css)} onChange={e => onStyle({ [key]: e.target.value })} />}
            {src.kind === 'layer' && <span className="shapes-table-badge dim">{enforced ? 'layer (enforced)' : 'layer'}</span>}
            {src.kind === 'own' && (
                <button type="button" className="shapes-table-reset" title="Remove the shape's own colour" onClick={e => { e.preventDefault(); onStyle({ [key]: undefined }); }}>×</button>
            )}
        </label>
    );
}

interface Row {
    id: string;
    label: string;
    kind: string;
    detail: string;
    layer: string;
    parts: number;
    vertices: number;
    width: number;
    height: number;
    area: number;
    fill: string;
    edge: string;
    levels: string;
    background: boolean;
    skeleton: boolean;
    created: string;
    updated: string;
    bbox: { minX: number; minY: number; maxX: number; maxY: number } | null;
}

const ringArea = (pts: Point[]) => {
    let a = 0;
    for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; a += x1 * y2 - x2 * y1; }
    return Math.abs(a) / 2;
};

function describe(shape: ShapeRecord): { kind: string; detail: string } {
    const o = shape.origin;
    if (shape.shapeInstance.isLine) return { kind: 'Brush stroke', detail: '' };
    if (!o) return { kind: shape.shapeClass === 'smart-shape' ? 'Smart shape' : 'Vector path', detail: '' };
    switch (o.type) {
        case 'smart': {
            const preset = o.presetId ? getShapePreset(o.presetId) : undefined;
            return { kind: o.modifiedSinceGenerate ? 'Smart shape (edited)' : 'Smart shape', detail: preset ? `${preset.label} (${o.shapeName})` : o.shapeName };
        }
        case 'module': return { kind: 'Module', detail: '' };
        case 'text': return { kind: 'Text', detail: String((o.textParams as { text?: string })?.text ?? '').slice(0, 40) };
        case 'line': return { kind: 'Brush stroke', detail: '' };
        case 'lattice': return { kind: 'Lattice', detail: o.latticeElementType };
        case 'group-member': return { kind: 'Group member', detail: '' };
        default: return { kind: shape.shapeClass, detail: '' };
    }
}

function buildRow(id: string, shape: ShapeRecord, layerNames: Record<string, string>): Row {
    const inst = shape.shapeInstance;
    const rings = inst.rings;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, vertices = 0, area = 0;
    for (const r of rings) {
        for (const [x, y] of r.exterior) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
        vertices += r.exterior.length + r.holes.reduce((n, h) => n + h.length, 0);
        if (!inst.isLine) area += ringArea(r.exterior) - r.holes.reduce((n, h) => n + ringArea(h), 0);
    }
    const bbox = minX === Infinity ? null : { minX, minY, maxX, maxY };
    const { kind, detail } = describe(shape);
    // The colours as the canvas shows them (a style override or the layer's own), read from the real node.
    const cs = typeof getComputedStyle === 'function' && inst.node ? getComputedStyle(inst.node as Element) : null;
    const isNested = inst instanceof SvgNestedGroupShape;
    return {
        id, label: shape.label ?? id, kind, detail,
        layer: shape.layerId ? (layerNames[shape.layerId] ?? shape.layerId) : '',
        parts: isNested ? (inst as SvgNestedGroupShape).cells.length : rings.length,
        vertices, width: bbox ? bbox.maxX - bbox.minX : 0, height: bbox ? bbox.maxY - bbox.minY : 0, area,
        fill: cs?.fill ?? 'none', edge: cs?.stroke ?? 'none',
        levels: shape.grouping ? shape.grouping.groupBy.join(' > ') : '',
        background: !!shape.isBackground, skeleton: !!shape.skeleton,
        created: shape.createdAt ?? '', updated: shape.updatedAt ?? '', bbox,
    };
}

/** The shape drawn small, in exactly the canvas's own style: a copy of its real node with the computed style (fill, border, per-part
 *  colours, dashes, opacity) copied onto it, since the canvas's CSS rules only match inside the canvas. The bounding box is fitted
 *  into the cell. */
const PREVIEW_STATE_CLASSES = ['selected', 'hovered', 'selection', 'channel-dependent-highlight', 'ambiguous-click-preview', 'fade-out'];
const PREVIEW_STYLE_PROPS = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linejoin', 'stroke-linecap', 'opacity', 'vector-effect', 'display'];
function ShapePreview({ shape, bbox, fill, edge }: { shape: ShapeRecord; bbox: Row['bbox']; fill: string; edge: string }) {
    const svgRef = useRef<SVGSVGElement>(null);
    useLayoutEffect(() => {
        const svg = svgRef.current;
        const node = shape.shapeInstance.node as Element | undefined;
        if (!svg || !node) return;
        svg.querySelector('[data-preview-clone]')?.remove();
        const clone = node.cloneNode(true) as Element;
        const copyStyle = (src: Element, dst: Element) => {
            const cs = getComputedStyle(src);
            const st = (dst as SVGElement).style;
            for (const prop of PREVIEW_STYLE_PROPS) st.setProperty(prop, cs.getPropertyValue(prop));
            dst.removeAttribute('id');
            dst.removeAttribute('class');
            Array.from(src.children).forEach((child, i) => { if (dst.children[i]) copyStyle(child, dst.children[i]); });
        };
        // As if not selected: the state classes come off the real node while its style is read (synchronously, nothing repaints).
        const removed = PREVIEW_STATE_CLASSES.filter(c => node.classList.contains(c));
        removed.forEach(c => node.classList.remove(c));
        try { copyStyle(node, clone); } finally { removed.forEach(c => node.classList.add(c)); }
        clone.setAttribute('data-preview-clone', '');
        svg.appendChild(clone);
        // fill/edge are the style as read when the row was built: a change of the layer's colours refreshes the copy too.
    }, [shape, shape.shapeInstance.rings, shape.styleOverride, shape.groupColorRule, shape.resolvedColors, fill, edge]);
    if (!bbox) return <span className="shapes-table-preview" />;
    const w = Math.max(bbox.maxX - bbox.minX, 1e-6), h = Math.max(bbox.maxY - bbox.minY, 1e-6);
    const pad = Math.max(w, h) * 0.08;
    return (
        <svg ref={svgRef} className="shapes-table-preview" viewBox={`${bbox.minX - pad} ${bbox.minY - pad} ${w + 2 * pad} ${h + 2 * pad}`}
            preserveAspectRatio="xMidYMid meet" aria-hidden="true" />
    );
}

const fmt = (n: number) => (Math.abs(n) >= 100 ? Math.round(n).toLocaleString() : n.toFixed(1));
const fmtDate = (iso: string) => { if (!iso) return ''; const d = new Date(iso); return isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }); };

type SortKey = 'label' | 'kind' | 'layer' | 'parts' | 'vertices' | 'width' | 'height' | 'area' | 'created' | 'updated';

function ShapesTable(props: ShapesTableProps) {
    const { shapes, selectedIds, hoveredShapeId, setHoveredShapeId, layerNames, hiddenShapeIds, unlockedGroupIds, editingLabelId, editingLabelVal, setEditingLabel } = props;
    const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
    const rows = useMemo(() => Object.entries(shapes).map(([id, s]) => buildRow(id, s, layerNames)), [shapes, layerNames]);
    const sorted = useMemo(() => {
        if (!sort) return rows;
        const { key, dir } = sort;
        return [...rows].sort((a, b) => {
            const x = a[key], y = b[key];
            return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * dir;
        });
    }, [rows, sort]);

    const head = (key: SortKey, text: string, numeric = false) => (
        <th className={numeric ? 'num' : undefined} onClick={() => setSort(s => (s?.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 }))}
            aria-sort={sort?.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
            {text}{sort?.key === key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
        </th>
    );

    return (
        <div className="shapes-table-wrap" data-testid="shapes-table">
            <table className="shapes-table">
                <thead>
                    <tr>
                        <th className="preview-col" />
                        {head('label', 'Name')}
                        {head('kind', 'Type')}
                        {head('layer', 'Layer')}
                        {head('parts', 'Parts', true)}
                        {head('vertices', 'Vertices', true)}
                        {head('width', 'Width', true)}
                        {head('height', 'Height', true)}
                        {head('area', 'Area', true)}
                        <th>Fill</th>
                        <th>Border</th>
                        <th>Groups</th>
                        <th>Flags</th>
                        {head('created', 'Created')}
                        {head('updated', 'Modified')}
                        <th className="actions-col">Actions</th>
                    </tr>
                </thead>
                <tbody>
                    {sorted.map(r => {
                        const shape = shapes[r.id];
                        const isMulti = shape.shapeInstance.rings.length > 1;
                        const isNested = shape.shapeInstance instanceof SvgNestedGroupShape;
                        const canUngroup = (isNested || isMulti) && (isNested || shape.shapeClass !== 'smart-shape');
                        const hidden = hiddenShapeIds.has(r.id);
                        return (
                            <tr key={r.id} data-testid={`shapes-table-row-${r.id}`}
                                className={`${selectedIds.includes(r.id) ? 'selected' : ''} ${hoveredShapeId === r.id ? 'hovered' : ''} ${hidden ? 'is-hidden' : ''} ${props.foreignIds?.has(r.id) ? 'foreign' : ''}`}
                                onClick={e => props.onSelectShape(r.id, e)}
                                onDoubleClick={() => props.onZoomTo(r.id)}
                                onContextMenu={e => props.onContextMenuShape(r.id, e)}
                                onMouseEnter={() => setHoveredShapeId(r.id)} onMouseLeave={() => setHoveredShapeId(-1)}>
                                <td className="preview-col"><ShapePreview shape={shape} bbox={r.bbox} fill={r.fill} edge={r.edge} /></td>
                                <td className="name-col">
                                    {editingLabelId === r.id ? (
                                        <input autoFocus value={editingLabelVal} className="form-control form-control-sm"
                                            style={{ fontSize: '0.75rem', padding: '0 4px', height: '1.4rem' }}
                                            onChange={e => setEditingLabel(r.id, e.target.value)}
                                            onBlur={() => { props.onRename(r.id, editingLabelVal); setEditingLabel(null); }}
                                            onKeyDown={e => {
                                                if (e.key === 'Enter') { props.onRename(r.id, editingLabelVal); setEditingLabel(null); }
                                                if (e.key === 'Escape') setEditingLabel(null);
                                                e.stopPropagation();
                                            }}
                                            onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} />
                                    ) : (
                                        <span className="shapes-table-name" title="Click to rename"
                                            onClick={e => { e.stopPropagation(); setEditingLabel(r.id, r.label); }}>{r.label}</span>
                                    )}
                                </td>
                                <td title={r.detail ? `${r.kind}: ${r.detail}` : r.kind}>
                                    <div className="shapes-table-type">
                                        <span className="shapes-table-typeicon">{shapeTypeIcon({ shapeClass: shape.shapeClass, origin: shape.origin, isLine: shape.shapeInstance.isLine })}</span>
                                        <span>
                                            <div>{r.kind}</div>
                                            {r.detail && <div className="shapes-table-sub">{r.detail}</div>}
                                        </span>
                                    </div>
                                </td>
                                <td>{r.layer}</td>
                                <td className="num">{r.parts}</td>
                                <td className="num">{r.vertices.toLocaleString()}</td>
                                <td className="num">{fmt(r.width)}</td>
                                <td className="num">{fmt(r.height)}</td>
                                <td className="num">{fmt(r.area)}</td>
                                <td onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
                                    <ColorCell shape={shape} which="fill" layers={props.layerColors} layerNames={layerNames}
                                        onStyle={patch => props.onStyle(r.id, patch)} onOpenRule={() => props.onEditShape(r.id)} /></td>
                                <td onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
                                    <ColorCell shape={shape} which="edge" layers={props.layerColors} layerNames={layerNames}
                                        onStyle={patch => props.onStyle(r.id, patch)} onOpenRule={() => props.onEditShape(r.id)} /></td>
                                <td>{r.levels}</td>
                                <td className="flags">{[r.background && 'background', r.skeleton && 'skeleton', hidden && 'hidden'].filter(Boolean).join(', ')}</td>
                                <td>{fmtDate(r.created)}</td>
                                <td>{fmtDate(r.updated)}</td>
                                <td className="actions-col" onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
                                    <div className="shapes-table-actions">
                                        <GlassButton size="sm" variant="outline-secondary" title="Zoom to shape" hint="Fits the view to the shape. A double click on the row does the same."
                                            onClick={() => props.onZoomTo(r.id)}><MdCenterFocusStrong /></GlassButton>
                                        <GlassButton size="sm" variant="outline-secondary" title={hidden ? 'Show' : 'Hide'} onClick={() => props.onToggleVisibility(r.id)}>
                                            {hidden ? <MdVisibilityOff /> : <MdVisibility />}
                                        </GlassButton>
                                        <GlassButton size="sm" variant="outline-secondary" title="Edit" hint="Opens the shape's edit panel." onClick={() => props.onEditShape(r.id)}><MdEdit /></GlassButton>
                                        {isMulti && shape.shapeClass !== 'smart-shape' && (
                                            <GlassButton size="sm" variant={unlockedGroupIds.has(r.id) ? 'outline-secondary' : 'outline-warning'}
                                                title={unlockedGroupIds.has(r.id) ? 'Move all parts together' : 'Move parts independently'}
                                                onClick={() => props.onToggleGroupUnlock(r.id)}>
                                                {unlockedGroupIds.has(r.id) ? <MdLockOpen /> : <MdLock />}
                                            </GlassButton>
                                        )}
                                        {canUngroup && (
                                            <GlassButton size="sm" variant="outline-primary" title={`Ungroup (${r.parts} ${isNested ? 'cells' : 'parts'})`} onClick={() => props.onUngroup(r.id)}><MdCallSplit /></GlassButton>
                                        )}
                                        <GlassButton size="sm" variant="danger" title="Delete shape" onClick={() => props.onDelete(r.id)}><MdDeleteForever /></GlassButton>
                                    </div>
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

export default memo(ShapesTable);
