import { useState } from 'react';
import { Button, Form } from 'react-bootstrap';
import { FaEye, FaEyeSlash, FaTrash, FaCopy } from 'react-icons/fa';
import type { ImageLayer } from '../../hooks/useImageLayers';

interface Props {
  layers: ImageLayer[];
  selectedId: string | null;
  onSelectLayer: (id: string) => void;
  onAddLayer: () => void;
  onRemoveLayer: (id: string) => void;
  onDuplicateLayer: (id: string) => void;
  onHideAllLayers: () => void;
  onUpdateLayerProps: (id: string, props: Partial<ImageLayer>) => void;
  onExportLayer: (layer: ImageLayer, format: 'png' | 'jpg') => void;
}

export default function ImageLayersPanel({
  layers, selectedId,
  onSelectLayer, onAddLayer, onRemoveLayer, onDuplicateLayer, onHideAllLayers,
  onUpdateLayerProps, onExportLayer,
}: Props) {
  const [editingNameId, setEditingNameId]       = useState<string | null>(null);
  const [editingNameValue, setEditingNameValue] = useState('');
  const [collapsed, setCollapsed] = useState(false);

  return (
    <div className="border rounded mb-2">
      {/* Header */}
      <div className="d-flex justify-content-between align-items-center px-2 py-1 border-bottom bg-white"
        style={{ cursor: 'pointer' }} onClick={() => setCollapsed(c => !c)}>
        <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
          Layers{' '}
          <span className="badge bg-secondary" style={{ fontSize: '0.6rem' }}>{layers.length}</span>
        </span>
        <div className="d-flex align-items-center gap-1" onClick={e => e.stopPropagation()}>
          <Button size="sm" variant="outline-secondary"
            style={{ padding: '1px 6px', lineHeight: 1, fontSize: '0.72rem' }}
            onClick={onAddLayer} title="Add layer">
            + Add
          </Button>
          <Button size="sm" variant="outline-secondary"
            style={{ padding: '1px 6px', lineHeight: 1, fontSize: '0.72rem' }}
            onClick={e => { e.stopPropagation(); onHideAllLayers(); }} title="Hide all layers">
            <FaEyeSlash size={10} />
          </Button>
          <span style={{ fontSize: '0.82rem', color: '#666', cursor: 'pointer' }}
            onClick={() => setCollapsed(c => !c)}>
            {collapsed ? '+' : '−'}
          </span>
        </div>
      </div>

      {/* Layer list */}
      {!collapsed && (
        <div>
          {[...layers].reverse().map(layer => {
            const isSelected = selectedId === layer.id;
            return (
              <div key={layer.id}
                className={`border-bottom ${isSelected ? 'bg-primary bg-opacity-10' : 'bg-white'}`}
                style={{ cursor: 'pointer' }}
                onClick={() => onSelectLayer(layer.id)}>

                {/* Layer header row */}
                <div className="d-flex align-items-center gap-1 px-2 py-1">
                  <Button size="sm" variant="link" style={{ padding: 0, color: '#777', lineHeight: 1 }}
                    onClick={e => { e.stopPropagation(); onUpdateLayerProps(layer.id, { visible: !layer.visible }); }}>
                    {layer.visible ? <FaEye size={12} /> : <FaEyeSlash size={12} />}
                  </Button>

                  {editingNameId === layer.id ? (
                    <Form.Control size="sm" autoFocus
                      value={editingNameValue}
                      onChange={e => setEditingNameValue(e.target.value)}
                      onBlur={() => {
                        const newName = editingNameValue.trim() || layer.name;
                        if (newName !== layer.name) onUpdateLayerProps(layer.id, { name: newName });
                        setEditingNameId(null);
                      }}
                      onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }}
                      onClick={e => e.stopPropagation()}
                      style={{ fontSize: '0.75rem', padding: '0 4px', height: '1.4rem', flex: 1, minWidth: 0 }} />
                  ) : (
                    <span
                      style={{ flex: 1, fontSize: '0.78rem', fontWeight: isSelected ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      title="Double-click to rename"
                      onDoubleClick={e => { e.stopPropagation(); setEditingNameId(layer.id); setEditingNameValue(layer.name); }}>
                      {layer.name}
                    </span>
                  )}

                  <span style={{ fontSize: '0.6rem', color: '#aaa', flexShrink: 0 }}>
                    {layer.type === '1d' ? '1D' : 'RGB'}
                  </span>
                  {layer.pixels && (
                    <span style={{ fontSize: '0.6rem', color: '#bbb', flexShrink: 0 }}>
                      {layer.pixels.width}×{layer.pixels.height}
                    </span>
                  )}

                  <Button size="sm" variant="link" style={{ padding: 0, color: '#888', lineHeight: 1 }}
                    title="Duplicate" onClick={e => { e.stopPropagation(); onDuplicateLayer(layer.id); }}>
                    <FaCopy size={10} />
                  </Button>
                  <Button size="sm" variant="link" style={{ padding: 0, color: '#dc3545', lineHeight: 1 }}
                    title="Remove" onClick={e => { e.stopPropagation(); onRemoveLayer(layer.id); }}>
                    <FaTrash size={10} />
                  </Button>
                  <Button size="sm" variant="link" style={{ padding: 0, color: '#555', lineHeight: 1 }}
                    onClick={e => { e.stopPropagation(); onUpdateLayerProps(layer.id, { collapsed: !layer.collapsed }); }}>
                    {layer.collapsed ? '▸' : '▾'}
                  </Button>
                </div>

                {/* Expanded layer controls */}
                {isSelected && !layer.collapsed && (
                  <div className="px-2 pb-2" onClick={e => e.stopPropagation()}>
                    {/* Opacity */}
                    <div className="d-flex align-items-center gap-1 mb-1">
                      <span style={{ fontSize: '0.68rem', color: '#666', width: '3rem', flexShrink: 0 }}>Opacity</span>
                      <Form.Range min={0} max={1} step={0.01} value={layer.opacity}
                        onChange={e => onUpdateLayerProps(layer.id, { opacity: parseFloat(e.target.value) })}
                        style={{ flex: 1 }} />
                      <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>
                        {Math.round(layer.opacity * 100)}%
                      </span>
                    </div>

                    {/* SVG size */}
                    <div className="d-flex align-items-center gap-1 mb-1">
                      <span style={{ fontSize: '0.68rem', color: '#666', width: '3rem', flexShrink: 0 }}>Size W</span>
                      <Form.Control size="sm" type="number" value={Math.round(layer.svgW)} step={100}
                        onChange={e => {
                          const w = Number(e.target.value) || layer.svgW;
                          const ratio = layer.svgH / layer.svgW;
                          onUpdateLayerProps(layer.id, { svgW: w, svgH: w * ratio });
                        }}
                        style={{ fontSize: '0.68rem', width: '5rem' }} />
                      <span style={{ fontSize: '0.68rem', color: '#999' }}>SVG units</span>
                    </div>

                    {/* Export */}
                    {layer.pixels && (
                      <div className="d-flex gap-1 mt-1">
                        <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', flex: 1 }}
                          onClick={() => onExportLayer(layer, 'png')}>Export PNG</Button>
                        <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', flex: 1 }}
                          onClick={() => onExportLayer(layer, 'jpg')}>Export JPG</Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
