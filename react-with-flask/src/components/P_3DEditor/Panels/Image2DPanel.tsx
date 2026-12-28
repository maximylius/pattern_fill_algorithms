import { useRef, useState } from 'react';
import { Button } from '../../ui/Button';
import { FormSelect } from '../../ui/FormControl';
import { useScene3DStore } from '../store/scene3DStore';
import { useImageLayerRegistry } from '../../../stores/imageLayerRegistry';
import type { Image2DObject } from '../types';

export default function Image2DPanel({ object }: { object: Image2DObject }) {
  const updateImage2D = useScene3DStore(s => s.updateImage2D);
  const imageLayers = useImageLayerRegistry(s => s.layers);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pickedLayerId, setPickedLayerId] = useState('');

  return (
    <div style={{ padding: '0 0.25rem' }} id="image2d-panel">
      <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem' }}>
        <Button size="sm" variant="outline-secondary" onClick={() => fileInputRef.current?.click()}>
          {object.imageUrl ? 'Replace image' : 'Upload image'}
        </Button>
        {(object.imageUrl || object.imageLayerId) && (
          <Button size="sm" variant="outline-danger" onClick={() => updateImage2D(object.id, { imageUrl: undefined, imageLayerId: undefined })}>
            Clear
          </Button>
        )}
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={e => {
          const file = e.target.files?.[0];
          if (file) updateImage2D(object.id, { imageUrl: URL.createObjectURL(file), imageLayerId: undefined });
          e.target.value = '';
        }}
      />

      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
        <FormSelect size="sm" style={{ maxWidth: 180 }} value={pickedLayerId} onChange={e => setPickedLayerId(e.target.value)}>
          <option value="">— pick a 2D image layer —</option>
          {imageLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </FormSelect>
        <Button
          size="sm"
          variant="outline-secondary"
          disabled={!pickedLayerId}
          onClick={() => updateImage2D(object.id, { imageLayerId: pickedLayerId, imageUrl: undefined })}
        >
          Use this layer
        </Button>
      </div>
      {imageLayers.length === 0 && (
        <div style={{ color: '#6c757d', fontSize: '0.875em', marginBottom: '0.5rem' }}>No 2D image layers found yet -- open the Editor page and add an image layer there first.</div>
      )}
      {object.imageLayerId && (
        <div style={{ color: '#6c757d', fontSize: '0.875em', marginBottom: '0.5rem' }}>
          Showing the live "{imageLayers.find(l => l.id === object.imageLayerId)?.name ?? object.imageLayerId}" layer —
          editing its pixels in the 2D editor updates this automatically.
        </div>
      )}

      <div style={{ color: '#6c757d', fontSize: '0.7rem' }}>
        A flat plane textured with the picture, positioned/rotated/scaled like any other object
        (use the Transform panel above) -- not projected onto anything else's surface. For that,
        use a Projector or the Material panel's "Projected Image" instead.
      </div>
    </div>
  );
}
