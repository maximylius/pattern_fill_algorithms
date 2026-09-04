import { Button, Form } from 'react-bootstrap';
import { FaTimes } from 'react-icons/fa';
import type { FontLayerMeta } from '../P_Shapes/LayerList/useUnifiedLayers';
import type { ShapeLayerOption } from '../P_Shapes/LatticePattern/CreatePatternPanel';

interface LinkedLayersPanelProps {
  fontLayer: FontLayerMeta;
  shapesLayerOptions: ShapeLayerOption[];
  onLink: (layerId: string) => void;
  onUnlink: (layerId: string) => void;
  onCreateAndLink: () => void;
}

/** Linked input layers (FONT_CREATOR.md discussion: "a font layer can have 0 or more input
 *  layers -- all shapes imported to the font layer will be linked here and can be created here as
 *  well"). Reuses the existing `shapesLayerOptions` selector (useShapesDerivedData.ts) -- the same
 *  one CreatePatternPanel.tsx's `output_layers` picker already uses -- rather than a new one.
 *  Shapes on a linked layer are referenceable as module leaves from any glyph variant on this font
 *  layer (existing cross-layer leaf-id resolution, no new plumbing); "what's linked is what's
 *  saved" -- buildProjectSnapshot already serializes each linked layer whole. */
export default function LinkedLayersPanel({ fontLayer, shapesLayerOptions, onLink, onUnlink, onCreateAndLink }: LinkedLayersPanelProps) {
  const linkedSet = new Set(fontLayer.linkedInputLayerIds);
  const unlinkedOptions = shapesLayerOptions.filter(o => !linkedSet.has(o.id));

  return (
    <div style={{ padding: '0.5rem', borderBottom: '1px solid #e9ecef' }}>
      <small className="text-muted fw-semibold d-block mb-1">
        Linked input layers ({fontLayer.linkedInputLayerIds.length})
      </small>
      {fontLayer.linkedInputLayerIds.map(id => {
        const opt = shapesLayerOptions.find(o => o.id === id);
        return (
          <div key={id} className="d-flex align-items-center gap-1 mb-1" style={{ fontSize: '0.72rem' }}>
            <span style={{ width: 10, height: 10, borderRadius: '50%', background: opt?.color ? `rgb(${opt.color.replace(/ /g, ',')})` : '#ccc', flexShrink: 0 }} />
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {opt?.name ?? id}
            </span>
            <Button size="sm" variant="link" style={{ padding: 0, color: '#888' }} onClick={() => onUnlink(id)}>
              <FaTimes size={10} />
            </Button>
          </div>
        );
      })}
      <div className="d-flex gap-1">
        <Form.Select size="sm" style={{ fontSize: '0.7rem' }} value=""
          onChange={e => { if (e.target.value) onLink(e.target.value); }}
          disabled={unlinkedOptions.length === 0}>
          <option value="">{unlinkedOptions.length === 0 ? 'no more layers' : 'Link existing layer…'}</option>
          {unlinkedOptions.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
        </Form.Select>
        <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', flexShrink: 0 }} onClick={onCreateAndLink}>
          + New
        </Button>
      </div>
    </div>
  );
}
