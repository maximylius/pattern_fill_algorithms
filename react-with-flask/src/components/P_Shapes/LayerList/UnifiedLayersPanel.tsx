import { useState } from 'react';
import type { ReactNode } from 'react';
import { Form } from 'react-bootstrap';
import { GlassButton } from '../GlassForm/GlassButton';
import { PanelButton } from '../GlassForm/PanelButton';
import { FaEye, FaEyeSlash, FaTrash, FaCopy, FaArrowUp, FaArrowDown } from 'react-icons/fa';
import { TbPhoto, TbVectorTriangle, TbTypography, TbBorderNone, TbCircleOff, TbCircleDashed, TbLock, TbSquareOff, TbSquareFilled } from 'react-icons/tb';
import { Tip, TipText } from '../../ui/Tooltip';
import { FitText } from '../utils/FitText';
import type { UnifiedLayer, ImageLayerEntry, ShapesLayerMeta, ColorMode } from './useUnifiedLayers';
import { TbMountain } from 'react-icons/tb';
import ColorPicker from '../InputFields/ColorPicker';
import { DropdownMenu, DropdownMenuItem } from '../../ui/DropdownMenu';
import { PanelChoice } from '../GlassForm/PanelChoice';
import { MdTableRows, MdViewList } from 'react-icons/md';
import { FaEdit } from 'react-icons/fa';
import '../../../styles/shapes-table.css';

// ROADMAP (direct ask: "lets remove the color modal and try to fully integrate it into the shapes
// list. currently we have one button for color. but we want three now: edge color, fill color,
// background color. each option should allow to pick a color and to toggle between whether that
// rule is enforced over shape specific color rules"): the old right-click "Layer Color" modal
// (face/edge color + a 4-way drag-reorder priority list) is gone entirely -- three small swatch
// buttons live directly in the layer row now, one per category, each combining a color picker with
// its own 3-state cycle (fill/edge) or 2-state cycle (background).
//
// Interaction convention, settled via direct discussion:
//   - LEFT-click cycles the mode (see FILL_EDGE_CYCLE/BACKGROUND_CYCLE below).
//   - RIGHT-click opens the actual color picker (via ColorPicker's `openOnContextMenu`) --
//     chosen over hover (accidental-trigger risk scanning the list) and double-click (would
//     conflict with the single left-click cycle action, since browsers fire a plain `click`
//     before ever detecting a `dblclick`'s second click).
// Fill/edge cycle: off -> default -> enforced -> off. 'off' = this layer contributes no color for
// that channel at all; 'default' = the color is set but a shape's own groupRule/individual color
// still overrides it (the pre-this-ask behavior); 'enforced' = the layer's color always wins.
const FILL_EDGE_CYCLE: Record<ColorMode, ColorMode> = { off: 'default', default: 'enforced', enforced: 'off' };

function modeTooltip(category: string, mode: ColorMode): string {
  const stateDesc = mode === 'off'
    ? `off -- no ${category} color from this layer; each shape's own color (or the default) applies`
    : mode === 'default'
      ? `default -- this layer's ${category} color applies only where a shape has no color of its own`
      : `enforced -- this layer's ${category} color always wins, overriding any shape's own color`;
  return `${category[0].toUpperCase()}${category.slice(1)} color: ${stateDesc}.\nClick to cycle (off → default → enforced). Right-click to pick a color.`;
}

// ROADMAP (direct follow-up ask: "shape borders visible cant we integrate that into our border
// circle as the third option?" -- folding the separate border-visibility toggle button INTO the
// edge-color swatch itself as a 4th cycle position, instead of a standalone control): 'hidden' is
// meaningfully DIFFERENT from edge 'off' -- 'off' still shows SOMETHING (a shape's own edge color,
// or the plain default black border), while 'hidden' shows NO border at all, unconditionally,
// regardless of any shape's own edge color. Two underlying fields (`edgeColorMode`/`showBorders`)
// presented as one unified 4-position cycle.
type EdgeDisplayState = ColorMode | 'hidden';
const EDGE_CYCLE_ORDER: EdgeDisplayState[] = ['off', 'default', 'enforced', 'hidden'];

function edgeDisplayState(edgeMode: ColorMode, showBorders: boolean): EdgeDisplayState {
  return showBorders ? edgeMode : 'hidden';
}

function nextEdgeDisplayState(current: EdgeDisplayState): EdgeDisplayState {
  const idx = EDGE_CYCLE_ORDER.indexOf(current);
  return EDGE_CYCLE_ORDER[(idx + 1) % EDGE_CYCLE_ORDER.length];
}

/** Converts a target `EdgeDisplayState` back into the two real underlying fields it represents. */
function edgeDisplayStateToProps(state: EdgeDisplayState): Partial<ShapesLayerMeta> {
  if (state === 'hidden') return { showBorders: false };
  return { showBorders: true, edgeColorMode: state };
}

function edgeTooltip(state: EdgeDisplayState): string {
  if (state === 'hidden') {
    return "Edge color: hidden -- no border shown at all on this layer, regardless of any shape's own edge color (e.g. for laser-cutting precision review, where a visible border can misrepresent the true cut path).\nClick to cycle back to showing borders (off). Right-click to pick a color.";
  }
  const stateDesc = state === 'off'
    ? "off -- no edge color from this layer; each shape's own border shows, otherwise none"
    : state === 'default'
      ? "default -- this layer's edge color applies only where a shape has no edge color of its own"
      : 'enforced -- this layer\'s edge color always wins, overriding any shape\'s own edge color';
  return `Edge color: ${stateDesc}.\nClick to cycle (off → default → enforced → hidden). Right-click to pick a color.`;
}

function hexToRgbString(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `${r} ${g} ${b}`;
}

function rgbStringToHex(rgb: string): string {
  const [r, g, b] = rgb.split(' ').map(Number);
  return `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${b.toString(16).padStart(2,'0')}`;
}

type SegOption<T extends string> = { value: T; icon: ReactNode; title: string; text: string };

/** A group of small icon buttons, one per available option, the current one pressed; every button has a tooltip saying what it does. */
function SegGroup<T extends string>({ options, value, onPick, testId }: { options: SegOption<T>[]; value: T; onPick: (v: T) => void; testId: string }) {
  return (
    <span className="d-inline-flex" data-testid={testId} style={{ border: '1px solid #cfd4da', borderRadius: 4, overflow: 'hidden', flexShrink: 0 }}>
      {options.map((o, i) => {
        const pressed = o.value === value;
        return (
          <Tip key={o.value} side="top" content={<TipText title={o.title}>{o.text}</TipText>}>
            <button type="button" aria-label={o.title} aria-pressed={pressed} data-testid={`${testId}-${o.value}`}
              onClick={e => { e.stopPropagation(); onPick(o.value); }}
              style={{
                width: 20, height: 18, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', border: 'none',
                borderLeft: i > 0 ? '1px solid #cfd4da' : 'none', fontSize: 12,
                background: pressed ? 'rgba(var(--glass-accent-rgb), 0.18)' : 'transparent', color: pressed ? 'rgb(var(--glass-accent-rgb))' : '#6c757d',
              }}>
              {o.icon}
            </button>
          </Tip>
        );
      })}
    </span>
  );
}

const fillEdgeOptions = (category: 'fill' | 'edge'): SegOption<ColorMode>[] => [
  { value: 'off', icon: <TbCircleOff />, title: `${category === 'fill' ? 'Fill' : 'Edge'} colour: off`,
    text: `The layer adds no ${category} colour; each shape's own ${category === 'edge' ? 'border shows, otherwise none' : "colour (or the default) applies"}.` },
  { value: 'default', icon: <TbCircleDashed />, title: `${category === 'fill' ? 'Fill' : 'Edge'} colour: default`,
    text: `The layer's ${category} colour applies only where a shape has no ${category} colour of its own.` },
  { value: 'enforced', icon: <TbLock />, title: `${category === 'fill' ? 'Fill' : 'Edge'} colour: enforced`,
    text: `The layer's ${category} colour always wins, overriding any shape's own ${category} colour.` },
];

const EDGE_OPTIONS: SegOption<EdgeDisplayState>[] = [
  ...fillEdgeOptions('edge'),
  { value: 'hidden', icon: <TbBorderNone />, title: 'Edge colour: hidden',
    text: "No border at all on this layer, regardless of any shape's own edge colour (e.g. to review the true cut path of a laser file)." },
];

const BACKGROUND_OPTIONS: SegOption<'off' | 'on'>[] = [
  { value: 'off', icon: <TbSquareOff />, title: 'Background: off', text: 'No background: the layer is transparent behind its shapes.' },
  { value: 'on', icon: <TbSquareFilled />, title: 'Background: on', text: "A colour fills the layer's full extent behind its shapes." },
];

/** The layer's fill / edge / background colour: for each a swatch (click it to pick the colour) and a button group with every mode it can have. */
function LayerColorControls({ sl, onUpdateLayerProps, inline = false }: { sl: ShapesLayerMeta; onUpdateLayerProps: (id: string, props: Partial<UnifiedLayer>) => void; inline?: boolean }) {
  const fillMode: ColorMode = sl.fillColorMode ?? (sl.color ? 'default' : 'off');
  const edgeMode: ColorMode = sl.edgeColorMode ?? (sl.edgeColor ? 'default' : 'off');
  const edgeState = edgeDisplayState(edgeMode, sl.showBorders !== false);
  const bgEnabled = sl.backgroundColorEnabled ?? (sl.backgroundColor != null);
  const label = (text: string) => <span style={{ fontSize: '0.62rem', color: '#777', fontWeight: 600 }}>{text}</span>;
  return (
    <div className={`d-flex flex-wrap align-items-center${inline ? '' : ' px-2 pb-1'}`} style={{ gap: '4px 10px' }} data-testid={`layer-colors-${sl.id}`} onClick={e => e.stopPropagation()}>
      <span className="d-inline-flex align-items-center gap-1">
        {label('Fill')}
        <ColorPicker value={rgbStringToHex(sl.color ?? '136 136 136')} onChange={hex => onUpdateLayerProps(sl.id, { color: hexToRgbString(hex) })} size={14}
          transparent={fillMode === 'off'} title="Fill colour (click to pick)" style={{ borderRadius: '50%', border: '1px solid #ccc' }} />
        <SegGroup testId={`layer-fill-${sl.id}`} options={fillEdgeOptions('fill')} value={fillMode} onPick={v => onUpdateLayerProps(sl.id, { fillColorMode: v })} />
      </span>
      <span className="d-inline-flex align-items-center gap-1">
        {label('Edge')}
        <ColorPicker value={rgbStringToHex(sl.edgeColor ?? '0 0 0')} onChange={hex => onUpdateLayerProps(sl.id, { edgeColor: hexToRgbString(hex) })} size={14}
          transparent={edgeState === 'off' || edgeState === 'hidden'} title="Edge colour (click to pick)" style={{ borderRadius: '50%', border: '1px solid #ccc' }} />
        <SegGroup testId={`layer-edge-${sl.id}`} options={EDGE_OPTIONS} value={edgeState} onPick={v => onUpdateLayerProps(sl.id, edgeDisplayStateToProps(v))} />
      </span>
      <span className="d-inline-flex align-items-center gap-1">
        {label('Bg')}
        <ColorPicker value={rgbStringToHex(sl.backgroundColor ?? '255 255 255')} onChange={hex => onUpdateLayerProps(sl.id, { backgroundColor: hexToRgbString(hex) })} size={14}
          transparent={!bgEnabled} title="Background colour (click to pick)" style={{ borderRadius: 2, border: '1px solid #ccc' }} />
        <SegGroup testId={`layer-bg-${sl.id}`} options={BACKGROUND_OPTIONS} value={bgEnabled ? 'on' : 'off'} onPick={v => onUpdateLayerProps(sl.id, { backgroundColorEnabled: v === 'on' })} />
      </span>
    </div>
  );
}

interface Props {
  layers: UnifiedLayer[];
  /** Shape count per shapes-layer id, shown next to inactive shapes layers -- see the row's own
   *  comment for why only inactive ones. Keyed by layer id; a layer with zero shapes (or an
   *  image layer, irrelevant here) simply has no entry, defaulted to 0 at render time. */
  shapeCountByLayerId: Record<string, number>;
  activeId: string;
  /** True when every layer but the active one is hidden ("isolated"/"solo" state). */
  othersHidden: boolean;
  onSetActive: (id: string) => void;
  onAddShapesLayer: () => void;
  onAddImageLayer: () => void;
  onAddFontLayer: () => void;
  onAddHeightMapLayer: () => void;
  onEditHeightMapLayer: (id: string) => void;
  onRemoveLayer: (id: string) => void;
  onDuplicateLayer: (id: string) => void;
  onToggleAllVisibility: () => void;
  onUpdateLayerProps: (id: string, props: Partial<UnifiedLayer>) => void;
  onExportLayer: (layer: UnifiedLayer, format: 'png' | 'jpg') => void;
  /** Combines every visible image layer (order + opacity) into one exported image. */
  onExportCombinedLayers?: (format: 'png' | 'jpg') => void;
  onMoveLayer: (id: string, dir: 'up' | 'down') => void;
  /** The panel is maximized: the layers show as a table. */
  maximized?: boolean;
}

export default function UnifiedLayersPanel({
  layers, shapeCountByLayerId, activeId, othersHidden,
  onSetActive, onAddShapesLayer, onAddImageLayer, onAddFontLayer, onAddHeightMapLayer, onEditHeightMapLayer,
  onRemoveLayer, onDuplicateLayer, onToggleAllVisibility,
  onUpdateLayerProps, onExportLayer, onExportCombinedLayers, onMoveLayer, maximized = false,
}: Props) {
  const [forceList, setForceList] = useState(false);
  const showTable = maximized && !forceList;
  const [editingId, setEditingId]     = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  // Displayed order: reversed (top layer = foreground = last in array)
  const displayed = [...layers].reverse();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>

      {/* ── Header ── */}
      <div className="d-flex justify-content-between align-items-center px-2 py-1 border-bottom"
        style={{ flexShrink: 0 }}>
        {/* No "Layers" heading here -- the containing `FloatingPanel`'s own title bar already
            reads "Layers" (see P_Shapes.tsx's `openPanel('layers', {title: 'Layers'})`); repeating
            it here would just be a second, redundant title stacked under the first one. */}
        <span className="badge bg-secondary" style={{ fontSize: '0.65rem' }}>{layers.length} layer{layers.length === 1 ? '' : 's'}</span>
        {maximized && (
          <PanelChoice value={showTable ? 'table' : 'list'} onChange={v => setForceList(v === 'list')}
            options={[
              { value: 'table' as const, title: 'Table', hint: 'Every property of each layer.', icon: <MdTableRows /> },
              { value: 'list' as const, title: 'List', hint: 'The compact list.', icon: <MdViewList /> },
            ]} />
        )}
        <div className="d-flex align-items-center gap-1">
          {/* Add layer dropdown. BUG FIX (direct catch: "the dropdown menu for add layer [is] cut
              off by how large the layers panel is"): this used to be a hand-rolled `position:
              absolute` div -- clipped to the panel's own `overflow: hidden`/`auto` bounds
              (`FloatingPanel.tsx`) the instant the panel was too short for it to fit below the
              button. Radix's `DropdownMenu` (already used elsewhere for this exact reason, see its
              own doc comment) portals the menu to `document.body` and does its own collision-aware
              flip/shift positioning, so it floats freely above the panel regardless of the panel's
              height -- no larger default panel height needed. Also fixes a real pre-existing gap
              this replaces for free: neither dropdown had any outside-click-to-close handling at
              all before. */}
          <DropdownMenu trigger={
            <GlassButton size="sm" variant="outline-secondary" style={{ padding: '1px 6px', lineHeight: 1, fontSize: '0.72rem' }}>
              + Add ▾
            </GlassButton>
          }>
            {/* BUG FIX (found live while debugging the new Height Map layer's edit panel: its
                freshly-created layer's own `id` came back as the literal string
                "[object CustomEvent]"): Radix's real `DropdownMenu.Item` fires `onSelect` with a
                genuine `Event` argument at runtime, despite this app's own `DropdownMenuItem`
                wrapper (`components/ui/DropdownMenu.tsx`) typing it as `() => void` -- passing
                `onAddXLayer` straight through let that event leak in as `addXLayer`'s own optional
                `explicitId?: string` first parameter (`?? uid()` only guards null/undefined, not
                a truthy non-string object), so EVERY layer added from this menu -- shapes, image,
                font, not just height-map -- was getting the stringified event object as its real
                id instead of a real generated uid. Wrapping in a plain `() => onAddXLayer()`
                discards Radix's argument the same way a native `<button onClick>` would if this
                wrapper's own type were honest about receiving one. */}
            <DropdownMenuItem onSelect={() => onAddShapesLayer()}>
              <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><TbVectorTriangle /> Shapes Layer</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onAddImageLayer()}>
              <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><TbPhoto /> Image Layer</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onAddFontLayer()}>
              <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><TbTypography /> Font Layer</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onAddHeightMapLayer()}>
              <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><TbMountain /> Height Map Layer</span>
            </DropdownMenuItem>
          </DropdownMenu>

          {/* Isolate/restore toggle -- hides every layer but the active one, replacing the old
              plain hide-ALL (which hid the active layer too, making it indistinguishable from
              just not looking at the canvas). Disabled with a single layer, nothing to isolate. */}
          <GlassButton size="sm" variant="outline-secondary" disabled={layers.length <= 1}
            style={{ padding: '1px 6px', lineHeight: 1, fontSize: '0.72rem' }}
            onClick={onToggleAllVisibility}
            title={othersHidden ? 'Show all other layers' : 'Hide all other layers'}>
            {othersHidden
              ? <><FaEye size={10} /><span style={{ fontSize: '0.65rem', marginLeft: 2 }}>Others</span></>
              : <><FaEyeSlash size={10} /><span style={{ fontSize: '0.65rem', marginLeft: 2 }}>Others</span></>
            }
          </GlassButton>

          {/* Export combined layers dropdown -- same portal-based fix as Add above. */}
          {onExportCombinedLayers && (
            <DropdownMenu trigger={
              <GlassButton size="sm" variant="outline-secondary"
                style={{ padding: '1px 6px', lineHeight: 1, fontSize: '0.72rem' }}
                title="Export every visible image layer combined into one image">
                Export ▾
              </GlassButton>
            }>
              <DropdownMenuItem onSelect={() => onExportCombinedLayers('png')}>Combined PNG</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onExportCombinedLayers('jpg')}>Combined JPG</DropdownMenuItem>
            </DropdownMenu>
          )}
        </div>
      </div>

      {showTable && (
        <div className="shapes-table-wrap" data-testid="layers-table">
          <table className="shapes-table">
            <thead>
              <tr>
                <th>Name</th><th>Type</th><th className="num">Shapes</th><th>Details</th><th>Colours</th><th>Opacity</th><th className="actions-col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {displayed.map((layer, displayIdx) => {
                const origIdx = layers.length - 1 - displayIdx;
                const isActive = activeId === layer.id;
                const typeName = layer.kind === 'shapes' ? 'Shapes' : layer.kind === 'image' ? 'Image' : layer.kind === 'font' ? 'Font' : 'Height map';
                const typeIcon = layer.kind === 'image' ? <TbPhoto /> : layer.kind === 'font' ? <TbTypography /> : layer.kind === 'height-map' ? <TbMountain /> : <TbVectorTriangle />;
                const opacity = layer.kind === 'shapes' || layer.kind === 'image' ? ((layer as ShapesLayerMeta).opacity ?? 1) : null;
                const details = layer.kind === 'font' ? ((layer as import('./useUnifiedLayers').FontLayerMeta).baseFont?.sourceFamilyName ?? 'no base font')
                  : layer.kind === 'image' ? (layer as ImageLayerEntry).type : '';
                return (
                  <tr key={layer.id} data-testid={`layers-table-row-${layer.id}`} className={`${isActive ? 'selected' : ''} ${layer.visible ? '' : 'is-hidden'}`}
                    onClick={() => onSetActive(layer.id)}>
                    <td className="name-col">
                      {editingId === layer.id ? (
                        <Form.Control size="sm" autoFocus value={editingName} onChange={e => setEditingName(e.target.value)}
                          onBlur={() => { const name = editingName.trim() || layer.name; if (name !== layer.name) onUpdateLayerProps(layer.id, { name }); setEditingId(null); }}
                          onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }}
                          onClick={e => e.stopPropagation()} style={{ fontSize: '0.75rem', padding: '0 4px', height: '1.4rem' }} />
                      ) : (
                        <span className="shapes-table-name" title="Click to rename" style={{ fontWeight: isActive ? 700 : 600 }}
                          onClick={e => { e.stopPropagation(); setEditingId(layer.id); setEditingName(layer.name); }}>{layer.name}</span>
                      )}
                    </td>
                    <td><div className="shapes-table-type"><span className="shapes-table-typeicon">{typeIcon}</span>{typeName}</div></td>
                    <td className="num">{layer.kind === 'shapes' ? (shapeCountByLayerId[layer.id] ?? 0) : ''}</td>
                    <td className="shapes-table-sub">{details}</td>
                    <td onClick={e => e.stopPropagation()}>{layer.kind === 'shapes' && <LayerColorControls sl={layer as ShapesLayerMeta} onUpdateLayerProps={onUpdateLayerProps} />}</td>
                    <td onClick={e => e.stopPropagation()}>
                      {opacity !== null && (
                        <span className="d-flex align-items-center gap-1">
                          <Form.Range min={0} max={1} step={0.01} value={opacity} style={{ width: 90 }}
                            onChange={e => onUpdateLayerProps(layer.id, { opacity: parseFloat(e.target.value) })} />
                          <span style={{ width: '2.4rem', textAlign: 'right' }}>{Math.round(opacity * 100)}%</span>
                        </span>
                      )}
                    </td>
                    <td className="actions-col" onClick={e => e.stopPropagation()}>
                      <div className="shapes-table-actions">
                        <GlassButton size="sm" variant="outline-secondary" title={layer.visible ? 'Hide' : 'Show'} onClick={() => onUpdateLayerProps(layer.id, { visible: !layer.visible })}>
                          {layer.visible ? <FaEye size={11} /> : <FaEyeSlash size={11} />}
                        </GlassButton>
                        <GlassButton size="sm" variant="outline-secondary" title="Move up" hint="Towards the foreground." disabled={origIdx >= layers.length - 1} onClick={() => onMoveLayer(layer.id, 'up')}><FaArrowUp size={10} /></GlassButton>
                        <GlassButton size="sm" variant="outline-secondary" title="Move down" hint="Towards the background." disabled={origIdx <= 0} onClick={() => onMoveLayer(layer.id, 'down')}><FaArrowDown size={10} /></GlassButton>
                        {layer.kind === 'height-map' && (
                          <GlassButton size="sm" variant="outline-secondary" title="Edit height layers" onClick={() => onEditHeightMapLayer(layer.id)}><FaEdit size={11} /></GlassButton>
                        )}
                        <GlassButton size="sm" variant="outline-secondary" title="Duplicate" onClick={() => onDuplicateLayer(layer.id)}><FaCopy size={10} /></GlassButton>
                        <GlassButton size="sm" variant="outline-danger" title="Remove" onClick={() => onRemoveLayer(layer.id)}><FaTrash size={10} /></GlassButton>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Layer list ── */}
      {/* minHeight: 0 is required here, not just flex: 1 -- flex items default to min-height:
          auto (grow to fit content) even with flex: 1, so without this the list pushes past its
          allotted space instead of actually scrolling, hiding whatever's below the visible part. */}
      {!showTable && <div style={{ overflowY: 'auto', flex: 1, minHeight: 0 }}>
        {/* eslint-disable-next-line react-hooks/refs -- lastColorRef is read a couple of times
            below purely for display (last-used color swatch fallback), never mutated during
            render; this rule flags the whole map() body as one unit rather than the specific
            read sites, which is why the disable has to sit here instead of at those lines. */}
        {displayed.map((layer, displayIdx) => {
          const isActive = activeId === layer.id;
          const isImg = layer.kind === 'image';
          const isFont = layer.kind === 'font';
          const isShapes = layer.kind === 'shapes';
          const isHeightMap = layer.kind === 'height-map';
          // Index in the original (non-reversed) array
          const origIdx = layers.length - 1 - displayIdx;
          const canMoveUp   = origIdx < layers.length - 1;  // up in z-order = higher index = up in display
          const canMoveDown = origIdx > 0;

          return (
            <div key={layer.id}
              className={isActive ? '' : ''}
              style={{ borderBottom: '1px solid #e9ecef', cursor: 'pointer' }}
              onClick={() => onSetActive(layer.id)}>

              {/* ── Row ── */}
              <div className="d-flex align-items-center gap-1 px-1 py-1" style={{ minWidth: 0 }}>

                {/* Kind icon: a floating-panel button, lit for the active layer and unlit for the others, so it shows which layer is active; a click makes the layer active. */}
                <PanelButton look="icon" pressed={isActive} aria-label={`${layer.name}${isActive ? ' (active layer)' : ': make active'}`} data-testid={`layer-active-${layer.id}`}
                  title={isActive ? 'The active layer' : 'Make this the active layer'} style={{ flexShrink: 0 }}
                  onClick={e => { e.stopPropagation(); onSetActive(layer.id); }}>
                  {isImg ? <TbPhoto /> : isFont ? <TbTypography /> : isHeightMap ? <TbMountain /> : <TbVectorTriangle />}
                </PanelButton>

                {/* Name */}
                {editingId === layer.id ? (
                  <Form.Control size="sm" autoFocus
                    value={editingName}
                    onChange={e => setEditingName(e.target.value)}
                    onBlur={() => {
                      const name = editingName.trim() || layer.name;
                      if (name !== layer.name) onUpdateLayerProps(layer.id, { name });
                      setEditingId(null);
                    }}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }}
                    onClick={e => e.stopPropagation()}
                    style={{ fontSize: '0.75rem', padding: '0 4px', height: '1.4rem', flex: 1, minWidth: 0 }} />
                ) : (
                  <FitText baseSize="0.78rem" style={{ fontWeight: isActive ? 600 : 400 }}
                    title={`${layer.name}\nDouble-click to rename`} data-testid={`layer-name-${layer.id}`}
                    onDoubleClick={e => { e.stopPropagation(); setEditingId(layer.id); setEditingName(layer.name); }}>
                    {layer.name}
                  </FitText>
                )}

                {/* Image pixel size */}
                {isImg && (layer as ImageLayerEntry).pixels && (
                  <span style={{ fontSize: '0.58rem', color: '#bbb', flexShrink: 0, whiteSpace: 'nowrap' }}>
                    {(layer as ImageLayerEntry).pixels!.width}×{(layer as ImageLayerEntry).pixels!.height}
                  </span>
                )}

                {/* Shape count -- only shown for inactive shapes layers (roadmap ask): while a
                    layer is active its shapes are already visible in the Shapes List panel, so
                    the count would be redundant there; it's the OTHER layers, easy to lose track
                    of while not looking at them, that actually benefit from this. */}
                {isShapes && !isActive && (
                  <span style={{ fontSize: '0.58rem', color: '#bbb', flexShrink: 0, whiteSpace: 'nowrap' }}>
                    {shapeCountByLayerId[layer.id] ?? 0} shape{(shapeCountByLayerId[layer.id] ?? 0) === 1 ? '' : 's'}
                  </span>
                )}

                {/* Font layer: base font name + glyph count, mirrors the shape-count hint above. */}
                {isFont && !isActive && (
                  <span style={{ fontSize: '0.58rem', color: '#bbb', flexShrink: 0, whiteSpace: 'nowrap' }}>
                    {(layer as import('./useUnifiedLayers').FontLayerMeta).baseFont?.sourceFamilyName ?? 'no base font'}
                  </span>
                )}

                {/* ROADMAP (direct ask: "we want three now: edge color, fill color, background
                    color... toggle between whether that rule is enforced", then folded further:
                    "shape borders visible cant we integrate that into our border circle as the
                    third option?" -- the border-visibility toggle became a 4th position of the
                    EDGE swatch's own cycle instead of a separate button). See this file's own
                    top-of-file doc comment for the full interaction design (left-click cycles,
                    right-click picks a color). */}

                {/* Move up/down */}
                <GlassButton size="sm" variant="link"
                  style={{ padding: 0, color: canMoveUp ? '#555' : '#ccc', lineHeight: 1, flexShrink: 0 }}
                  title="Move up (towards foreground)"
                  disabled={!canMoveUp}
                  onClick={e => { e.stopPropagation(); onMoveLayer(layer.id, 'up'); }}>
                  <FaArrowUp size={9} />
                </GlassButton>
                <GlassButton size="sm" variant="link"
                  style={{ padding: 0, color: canMoveDown ? '#555' : '#ccc', lineHeight: 1, flexShrink: 0 }}
                  title="Move down (towards background)"
                  disabled={!canMoveDown}
                  onClick={e => { e.stopPropagation(); onMoveLayer(layer.id, 'down'); }}>
                  <FaArrowDown size={9} />
                </GlassButton>

                {/* Height Map layer: opens its own dedicated floating panel (same pattern Color
                    Fill's config already uses) instead of embedding the whole editor inline here
                    -- direct catch: "it seems that the height layer gets rendered into the layers
                    panel... all the controls are also in the layers panel", which is exactly what
                    the old inline-embed did (including its own redundant preview thumbnail,
                    fighting for attention with the real one now on the canvas). */}
                {isHeightMap && (
                  <GlassButton size="sm" variant="link" style={{ padding: 0, color: '#a16207', lineHeight: 1, flexShrink: 0 }}
                    title="Edit height layers" onClick={e => { e.stopPropagation(); onEditHeightMapLayer(layer.id); }}>
                    <TbMountain size={12} />
                  </GlassButton>
                )}

                {/* Duplicate */}
                <GlassButton size="sm" variant="link" style={{ padding: 0, color: '#888', lineHeight: 1, flexShrink: 0 }}
                  title="Duplicate" onClick={e => { e.stopPropagation(); onDuplicateLayer(layer.id); }}>
                  <FaCopy size={10} />
                </GlassButton>

                {/* Remove */}
                <GlassButton size="sm" variant="link" style={{ padding: 0, color: '#dc3545', lineHeight: 1, flexShrink: 0 }}
                  title="Remove" onClick={e => { e.stopPropagation(); onRemoveLayer(layer.id); }}>
                  <FaTrash size={10} />
                </GlassButton>

                {/* Collapse toggle */}
                <GlassButton size="sm" variant="link" style={{ padding: 0, color: '#555', lineHeight: 1, flexShrink: 0 }}
                  onClick={e => { e.stopPropagation(); onUpdateLayerProps(layer.id, { collapsed: !layer.collapsed }); }}>
                  {layer.collapsed ? '▸' : '▾'}
                </GlassButton>
              </div>

              {/* ── Second row (every layer, not only the active one): visibility, opacity slider, colour buttons ── */}
              {!layer.collapsed && (
                <div className="d-flex flex-wrap align-items-center gap-2 px-2 pb-1" onClick={e => e.stopPropagation()} data-testid={`layer-controls-${layer.id}`}>
                  <PanelButton look="icon" pressed={layer.visible} aria-label={layer.visible ? 'Hide layer' : 'Show layer'} title={layer.visible ? 'Hide' : 'Show'}
                    data-testid={`layer-visibility-${layer.id}`} style={{ flexShrink: 0 }}
                    onClick={() => onUpdateLayerProps(layer.id, { visible: !layer.visible })}>
                    {layer.visible ? <FaEye size={12} /> : <FaEyeSlash size={12} />}
                  </PanelButton>
                  {(isImg || isShapes) && (
                    <span className="d-inline-flex align-items-center gap-1" style={{ flex: '1 1 7rem', minWidth: '6rem' }}>
                      {/* a plain range input, so it takes the floating panels' slider style (glass-forms.css) rather than react-bootstrap's */}
                      <input type="range" min={0} max={1} step={0.01} aria-label="Layer opacity" data-testid={`layer-opacity-${layer.id}`}
                        value={isImg ? (layer as ImageLayerEntry).opacity : ((layer as ShapesLayerMeta).opacity ?? 1)}
                        onChange={e => onUpdateLayerProps(layer.id, { opacity: parseFloat(e.target.value) })}
                        style={{ flex: 1, width: 'auto', minWidth: 0 }} />
                      <span style={{ fontSize: '0.68rem', width: '2.3rem', textAlign: 'right', flexShrink: 0 }}>
                        {Math.round((isImg ? (layer as ImageLayerEntry).opacity : ((layer as ShapesLayerMeta).opacity ?? 1)) * 100)}%
                      </span>
                    </span>
                  )}
                  {isShapes && <LayerColorControls inline sl={layer as ShapesLayerMeta} onUpdateLayerProps={onUpdateLayerProps} />}
                </div>
              )}
            </div>
          );
        })}
      </div>}

    </div>
  );
}
