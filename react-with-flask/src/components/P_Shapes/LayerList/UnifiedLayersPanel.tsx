import { useState, useRef } from 'react';
import { Button, Form, Modal } from 'react-bootstrap';
import { FaEye, FaEyeSlash, FaTrash, FaCopy, FaArrowUp, FaArrowDown } from 'react-icons/fa';
import { TbPhoto, TbVectorTriangle, TbTypography } from 'react-icons/tb';
import type { UnifiedLayer, ImageLayerEntry, ShapesLayerMeta, ColorSource } from './useUnifiedLayers';
import { DEFAULT_COLOR_PRIORITY } from './useUnifiedLayers';
import ColorPicker from '../InputFields/ColorPicker';

const COLOR_SOURCE_LABEL: Record<ColorSource, string> = {
  groupRule: "This shape's own group color rule",
  individual: 'Individual shape color',
  layer: "This layer's color",
  type: 'Default shape-type color',
};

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
  onRemoveLayer: (id: string) => void;
  onDuplicateLayer: (id: string) => void;
  onToggleAllVisibility: () => void;
  onUpdateLayerProps: (id: string, props: Partial<UnifiedLayer>) => void;
  onExportLayer: (layer: UnifiedLayer, format: 'png' | 'jpg') => void;
  /** Combines every visible image layer (order + opacity) into one exported image. */
  onExportCombinedLayers?: (format: 'png' | 'jpg') => void;
  onMoveLayer: (id: string, dir: 'up' | 'down') => void;
}

export default function UnifiedLayersPanel({
  layers, shapeCountByLayerId, activeId, othersHidden,
  onSetActive, onAddShapesLayer, onAddImageLayer, onAddFontLayer,
  onRemoveLayer, onDuplicateLayer, onToggleAllVisibility,
  onUpdateLayerProps, onExportLayer, onExportCombinedLayers, onMoveLayer,
}: Props) {
  const [editingId, setEditingId]     = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addBtnRef = useRef<HTMLDivElement>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportBtnRef = useRef<HTMLDivElement>(null);
  // Remembers the last non-null color per layer so the swatch toggle can restore it
  const lastColorRef = useRef<Record<string, string>>({});
  // ROADMAP 45: right-click the layer color swatch to open the color/priority modal -- face
  // color, edge color, and which of individual/layer/type-default wins now all live here instead
  // of scattered across the layer row.
  const [colorModalLayerId, setColorModalLayerId] = useState<string | null>(null);
  const [priorityDragIdx, setPriorityDragIdx] = useState<number | null>(null);

  // Displayed order: reversed (top layer = foreground = last in array)
  const displayed = [...layers].reverse();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>

      {/* ── Header ── */}
      <div className="d-flex justify-content-between align-items-center px-2 py-1 border-bottom bg-white"
        style={{ flexShrink: 0 }}>
        <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
          Layers{' '}
          <span className="badge bg-secondary" style={{ fontSize: '0.6rem' }}>{layers.length}</span>
        </span>
        <div className="d-flex align-items-center gap-1">
          {/* Add layer dropdown */}
          <div ref={addBtnRef} style={{ position: 'relative' }}>
            <Button size="sm" variant="outline-secondary"
              style={{ padding: '1px 6px', lineHeight: 1, fontSize: '0.72rem' }}
              onClick={() => setAddMenuOpen(v => !v)}>
              + Add ▾
            </Button>
            {addMenuOpen && (
              <div style={{
                position: 'absolute', right: 0, top: '100%', zIndex: 1050,
                background: 'white', border: '1px solid #ccc', borderRadius: '4px',
                boxShadow: '0 2px 8px rgba(0,0,0,0.15)', minWidth: '150px', padding: '4px 0',
              }}>
                <button
                  style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%', padding: '5px 12px', border: 'none', background: 'none', cursor: 'pointer', fontSize: '0.8rem' }}
                  onClick={() => { onAddShapesLayer(); setAddMenuOpen(false); }}>
                  <TbVectorTriangle /> Shapes Layer
                </button>
                <button
                  style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%', padding: '5px 12px', border: 'none', background: 'none', cursor: 'pointer', fontSize: '0.8rem' }}
                  onClick={() => { onAddImageLayer(); setAddMenuOpen(false); }}>
                  <TbPhoto /> Image Layer
                </button>
                <button
                  style={{ display: 'flex', alignItems: 'center', gap: '8px', width: '100%', padding: '5px 12px', border: 'none', background: 'none', cursor: 'pointer', fontSize: '0.8rem' }}
                  onClick={() => { onAddFontLayer(); setAddMenuOpen(false); }}>
                  <TbTypography /> Font Layer
                </button>
              </div>
            )}
          </div>

          {/* Isolate/restore toggle -- hides every layer but the active one, replacing the old
              plain hide-ALL (which hid the active layer too, making it indistinguishable from
              just not looking at the canvas). Disabled with a single layer, nothing to isolate. */}
          <Button size="sm" variant="outline-secondary" disabled={layers.length <= 1}
            style={{ padding: '1px 6px', lineHeight: 1, fontSize: '0.72rem' }}
            onClick={onToggleAllVisibility}
            title={othersHidden ? 'Show all other layers' : 'Hide all other layers'}>
            {othersHidden
              ? <><FaEye size={10} /><span style={{ fontSize: '0.65rem', marginLeft: 2 }}>Others</span></>
              : <><FaEyeSlash size={10} /><span style={{ fontSize: '0.65rem', marginLeft: 2 }}>Others</span></>
            }
          </Button>

          {/* Export combined layers dropdown */}
          {onExportCombinedLayers && (
            <div ref={exportBtnRef} style={{ position: 'relative' }}>
              <Button size="sm" variant="outline-secondary"
                style={{ padding: '1px 6px', lineHeight: 1, fontSize: '0.72rem' }}
                title="Export every visible image layer combined into one image"
                onClick={() => setExportMenuOpen(v => !v)}>
                Export ▾
              </Button>
              {exportMenuOpen && (
                <div style={{
                  position: 'absolute', right: 0, top: '100%', zIndex: 1050,
                  background: 'white', border: '1px solid #ccc', borderRadius: '4px',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.15)', minWidth: '130px', padding: '4px 0',
                }}>
                  <button
                    style={{ display: 'block', width: '100%', padding: '5px 12px', border: 'none', background: 'none', cursor: 'pointer', fontSize: '0.8rem', textAlign: 'left' }}
                    onClick={() => { onExportCombinedLayers('png'); setExportMenuOpen(false); }}>
                    Combined PNG
                  </button>
                  <button
                    style={{ display: 'block', width: '100%', padding: '5px 12px', border: 'none', background: 'none', cursor: 'pointer', fontSize: '0.8rem', textAlign: 'left' }}
                    onClick={() => { onExportCombinedLayers('jpg'); setExportMenuOpen(false); }}>
                    Combined JPG
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Layer list ── */}
      {/* minHeight: 0 is required here, not just flex: 1 -- flex items default to min-height:
          auto (grow to fit content) even with flex: 1, so without this the list pushes past its
          allotted space instead of actually scrolling, hiding whatever's below the visible part. */}
      <div style={{ overflowY: 'auto', flex: 1, minHeight: 0 }}>
        {/* eslint-disable-next-line react-hooks/refs -- lastColorRef is read a couple of times
            below purely for display (last-used color swatch fallback), never mutated during
            render; this rule flags the whole map() body as one unit rather than the specific
            read sites, which is why the disable has to sit here instead of at those lines. */}
        {displayed.map((layer, displayIdx) => {
          const isActive = activeId === layer.id;
          const isImg = layer.kind === 'image';
          const isFont = layer.kind === 'font';
          const isShapes = layer.kind === 'shapes';
          // Index in the original (non-reversed) array
          const origIdx = layers.length - 1 - displayIdx;
          const canMoveUp   = origIdx < layers.length - 1;  // up in z-order = higher index = up in display
          const canMoveDown = origIdx > 0;

          return (
            <div key={layer.id}
              className={isActive ? 'bg-primary bg-opacity-10' : 'bg-white'}
              style={{ borderBottom: '1px solid #e9ecef', cursor: 'pointer' }}
              onClick={() => onSetActive(layer.id)}>

              {/* ── Row ── */}
              <div className="d-flex align-items-center gap-1 px-1 py-1" style={{ minWidth: 0 }}>

                {/* Kind icon */}
                <span style={{ fontSize: '0.85rem', color: isImg ? '#0d6efd' : isFont ? '#6f42c1' : '#198754', flexShrink: 0 }}>
                  {isImg ? <TbPhoto /> : isFont ? <TbTypography /> : <TbVectorTriangle />}
                </span>

                {/* Visibility */}
                <Button size="sm" variant="link" style={{ padding: 0, color: '#777', lineHeight: 1, flexShrink: 0 }}
                  onClick={e => { e.stopPropagation(); onUpdateLayerProps(layer.id, { visible: !layer.visible }); }}>
                  {layer.visible ? <FaEye size={11} /> : <FaEyeSlash size={11} />}
                </Button>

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
                  <span
                    style={{ flex: 1, fontSize: '0.78rem', fontWeight: isActive ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}
                    title="Double-click to rename"
                    onDoubleClick={e => { e.stopPropagation(); setEditingId(layer.id); setEditingName(layer.name); }}>
                    {layer.name}
                  </span>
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

                {/* Shapes layer color swatch — click to toggle color on/off, right-click for the
                    face/edge color + priority modal (ROADMAP 45). */}
                {isShapes && (() => {
                  const layerColor = (layer as ShapesLayerMeta).color;
                  const lastColor = lastColorRef.current[layer.id];
                  const displayColor = layerColor ?? lastColor ?? '136 136 136';
                  const isOn = !!layerColor;
                  return (
                    <span
                      title={isOn ? `Click to disable color (${layerColor}), right-click for more options` : 'Click to enable color, right-click for more options'}
                      onClick={e => {
                        e.stopPropagation();
                        if (isOn) {
                          lastColorRef.current[layer.id] = layerColor!;
                          onUpdateLayerProps(layer.id, { color: null });
                        } else {
                          onUpdateLayerProps(layer.id, { color: lastColor ?? '136 136 136' });
                        }
                      }}
                      onContextMenu={e => {
                        e.preventDefault();
                        e.stopPropagation();
                        setColorModalLayerId(layer.id);
                      }}
                      style={{
                        width: 12, height: 12, borderRadius: '50%', flexShrink: 0,
                        background: isOn ? `rgb(${displayColor.replace(/ /g, ',')})` : 'transparent',
                        border: `1.5px solid rgb(${displayColor.replace(/ /g, ',')})`,
                        display: 'inline-block',
                        cursor: 'pointer',
                      }}
                    />
                  );
                })()}

                {/* Move up/down */}
                <Button size="sm" variant="link"
                  style={{ padding: 0, color: canMoveUp ? '#555' : '#ccc', lineHeight: 1, flexShrink: 0 }}
                  title="Move up (towards foreground)"
                  disabled={!canMoveUp}
                  onClick={e => { e.stopPropagation(); onMoveLayer(layer.id, 'up'); }}>
                  <FaArrowUp size={9} />
                </Button>
                <Button size="sm" variant="link"
                  style={{ padding: 0, color: canMoveDown ? '#555' : '#ccc', lineHeight: 1, flexShrink: 0 }}
                  title="Move down (towards background)"
                  disabled={!canMoveDown}
                  onClick={e => { e.stopPropagation(); onMoveLayer(layer.id, 'down'); }}>
                  <FaArrowDown size={9} />
                </Button>

                {/* Duplicate */}
                <Button size="sm" variant="link" style={{ padding: 0, color: '#888', lineHeight: 1, flexShrink: 0 }}
                  title="Duplicate" onClick={e => { e.stopPropagation(); onDuplicateLayer(layer.id); }}>
                  <FaCopy size={10} />
                </Button>

                {/* Remove */}
                <Button size="sm" variant="link" style={{ padding: 0, color: '#dc3545', lineHeight: 1, flexShrink: 0 }}
                  title="Remove" onClick={e => { e.stopPropagation(); onRemoveLayer(layer.id); }}>
                  <FaTrash size={10} />
                </Button>

                {/* Collapse toggle */}
                <Button size="sm" variant="link" style={{ padding: 0, color: '#555', lineHeight: 1, flexShrink: 0 }}
                  onClick={e => { e.stopPropagation(); onUpdateLayerProps(layer.id, { collapsed: !layer.collapsed }); }}>
                  {layer.collapsed ? '▸' : '▾'}
                </Button>
              </div>

              {/* ── Expanded controls ── */}
              {isActive && !layer.collapsed && (
                <div className="px-2 pb-2" onClick={e => e.stopPropagation()}>
                  {isImg && (
                    <>
                      <div className="d-flex align-items-center gap-1 mb-1">
                        <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Opacity</span>
                        <Form.Range min={0} max={1} step={0.01}
                          value={(layer as ImageLayerEntry).opacity}
                          onChange={e => onUpdateLayerProps(layer.id, { opacity: parseFloat(e.target.value) })}
                          style={{ flex: 1 }} />
                        <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>
                          {Math.round((layer as ImageLayerEntry).opacity * 100)}%
                        </span>
                      </div>
                      {/* Rotation, SVG W, and Fit to Size moved to the image editor's own
                          "Image" tab (ImageLayerPanel.tsx) -- ROADMAP image-layer reorganization,
                          keeping this row to layer-list-wide properties (visibility/opacity)
                          shared with shapes layers, not image-specific placement. PNG/JPG export
                          buttons removed per feedback -- ImageLayerPanel.tsx's own "Save As"
                          section already covers export (with a real filename field), so this was
                          a redundant, less capable duplicate. */}
                    </>
                  )}
                  {isShapes && (
                    <>
                    {/* ROADMAP 45: the face-color picker moved into the right-click modal on the
                        swatch above (along with edge color + the color-priority setting) -- only
                        the opacity slider and the swatch itself stay in the layer row. */}
                    <div className="d-flex align-items-center gap-1 mb-1">
                      <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Opacity</span>
                      <Form.Range min={0} max={1} step={0.01}
                        value={(layer as ShapesLayerMeta).opacity ?? 1}
                        onChange={e => onUpdateLayerProps(layer.id, { opacity: parseFloat(e.target.value) })}
                        style={{ flex: 1 }} />
                      <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>
                        {Math.round(((layer as ShapesLayerMeta).opacity ?? 1) * 100)}%
                      </span>
                    </div>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* ROADMAP 45: face color, edge color, and color-priority modal -- opened by right-clicking
          a shapes-layer's color swatch above. */}
      {colorModalLayerId && (() => {
        const modalLayer = layers.find(l => l.id === colorModalLayerId) as ShapesLayerMeta | undefined;
        if (!modalLayer) return null;
        const faceHex = modalLayer.color ? rgbStringToHex(modalLayer.color) : rgbStringToHex(lastColorRef.current[modalLayer.id] ?? '136 136 136');
        const edgeHex = modalLayer.edgeColor ? rgbStringToHex(modalLayer.edgeColor) : '#000000';
        const priority: ColorSource[] = modalLayer.colorPriority ?? DEFAULT_COLOR_PRIORITY;
        const bgHex = modalLayer.backgroundColor ? rgbStringToHex(modalLayer.backgroundColor) : '#ffffff';
        const bgEnabled = !!modalLayer.backgroundColor;

        const sourceHasValue = (source: ColorSource): string => {
          if (source === 'layer') return modalLayer.color ? 'set' : 'not set';
          if (source === 'type') return 'always set (fallback)';
          if (source === 'individual') return 'depends on shape';
          return 'depends on shape'; // groupRule
        };

        const movePriority = (from: number, to: number) => {
          if (from === to) return;
          const next = [...priority];
          const [item] = next.splice(from, 1);
          next.splice(to, 0, item);
          onUpdateLayerProps(modalLayer.id, { colorPriority: next });
        };

        return (
          <Modal show onHide={() => setColorModalLayerId(null)} size="sm" centered>
            <Modal.Header closeButton>
              <Modal.Title style={{ fontSize: '1rem' }}>Layer Color — {modalLayer.name}</Modal.Title>
            </Modal.Header>
            <Modal.Body className="d-flex flex-column gap-3">
              <div className="d-flex align-items-center gap-2">
                <span style={{ fontSize: '0.8rem', width: '5rem', flexShrink: 0 }}>Face color</span>
                <ColorPicker value={faceHex} size={32}
                  onChange={hex => onUpdateLayerProps(modalLayer.id, { color: hexToRgbString(hex) })} />
                <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.72rem' }}
                  onClick={() => onUpdateLayerProps(modalLayer.id, { color: null })}>
                  Clear
                </Button>
              </div>
              <div className="d-flex align-items-center gap-2">
                <span style={{ fontSize: '0.8rem', width: '5rem', flexShrink: 0 }}>Edge color</span>
                <ColorPicker value={edgeHex} size={32}
                  onChange={hex => onUpdateLayerProps(modalLayer.id, { edgeColor: hexToRgbString(hex) })} />
                <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.72rem' }}
                  onClick={() => onUpdateLayerProps(modalLayer.id, { edgeColor: null })}>
                  Clear
                </Button>
              </div>
              <div>
                <div style={{ fontSize: '0.8rem', marginBottom: '0.3rem' }}>Which color wins? (drag to reorder)</div>
                <div className="d-flex flex-column gap-1">
                  {priority.map((source, idx) => (
                    <div
                      key={source}
                      draggable
                      onDragStart={() => setPriorityDragIdx(idx)}
                      onDragOver={e => e.preventDefault()}
                      onDrop={e => {
                        e.preventDefault();
                        if (priorityDragIdx === null) return;
                        movePriority(priorityDragIdx, idx);
                        setPriorityDragIdx(null);
                      }}
                      onDragEnd={() => setPriorityDragIdx(null)}
                      className="d-flex align-items-center gap-2 px-2 py-1"
                      style={{
                        fontSize: '0.75rem',
                        border: '1px solid #ccc',
                        borderRadius: '0.25rem',
                        background: priorityDragIdx === idx ? '#e9ecef' : '#f8f9fa',
                        cursor: 'grab',
                      }}
                    >
                      <span style={{ color: '#999', flexShrink: 0 }}>⠿</span>
                      <span style={{ width: '1.2rem', flexShrink: 0, color: '#888' }}>{idx + 1}.</span>
                      <span style={{ flex: 1 }}>{COLOR_SOURCE_LABEL[source]}</span>
                      <span className="text-muted" style={{ fontSize: '0.65rem', flexShrink: 0 }}>
                        {sourceHasValue(source)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="text-muted mt-1" style={{ fontSize: '0.68rem' }}>
                  For each shape, the topmost source in this list that actually has a color wins;
                  ties fall through to the next one down. "Default shape-type color" always has a
                  value, so it's the final fallback no matter where it sits in the order.
                </div>
              </div>
              <div>
                <div className="d-flex align-items-center gap-2">
                  <Form.Check
                    type="switch"
                    id={`layer-bg-toggle-${modalLayer.id}`}
                    checked={bgEnabled}
                    onChange={e => onUpdateLayerProps(modalLayer.id, {
                      backgroundColor: e.target.checked ? hexToRgbString(bgHex) : null,
                    })}
                    label={<span style={{ fontSize: '0.8rem' }}>Layer background</span>}
                  />
                </div>
                {bgEnabled && (
                  <div className="d-flex align-items-center gap-2 mt-1">
                    <ColorPicker value={bgHex} size={32}
                      onChange={hex => onUpdateLayerProps(modalLayer.id, { backgroundColor: hexToRgbString(hex) })} />
                    <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.72rem' }}
                      onClick={() => onUpdateLayerProps(modalLayer.id, { backgroundColor: null })}>
                      Clear
                    </Button>
                  </div>
                )}
              </div>
            </Modal.Body>
            <Modal.Footer>
              <Button variant="secondary" size="sm" onClick={() => setColorModalLayerId(null)}>Close</Button>
            </Modal.Footer>
          </Modal>
        );
      })()}
    </div>
  );
}
