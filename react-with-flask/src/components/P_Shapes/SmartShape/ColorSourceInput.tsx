import ColorPicker from '../InputFields/ColorPicker';
import { PanelChoice } from '../GlassForm/PanelChoice';
import { PanelButton } from '../GlassForm/PanelButton';
import { GlassSelect } from '../GlassForm/GlassInput';
import type { LayerOption } from '../../../reactiveHelpers';

/** A colour source as the generators that follow an image take it: a '#rrggbb' string (that colour everywhere) or `{ image_layer: id }` (a colour IMAGE: what the
 *  layer holds at each place is the colour there). */
export type ColorSource = string | { image_layer: string };

const isImageSource = (v: unknown): v is { image_layer: string } => typeof v === 'object' && v !== null && 'image_layer' in v;

/** One colour source: our colour picker, or a pick of an image layer, switched by a two-way choice. */
export function ColorSourceInput({ value, onChange, imageLayers = [], fallback = '#000000' }: {
    value: unknown; onChange: (v: ColorSource) => void; imageLayers?: LayerOption[]; fallback?: string;
}) {
    const image = isImageSource(value);
    const hex = typeof value === 'string' && value ? value : fallback;
    return (
        <div className="d-flex align-items-center gap-1" style={{ minWidth: 0, width: '100%' }}>
            {image ? (
                <GlassSelect size="sm" value={value.image_layer} onChange={e => onChange({ image_layer: e.target.value })} style={{ flex: 1, minWidth: 0 }}>
                    {!imageLayers.some(l => l.id === value.image_layer) && <option value={value.image_layer}>{value.image_layer || 'pick an image layer'}</option>}
                    {imageLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </GlassSelect>
            ) : (
                <div style={{ flex: 1, minWidth: 0 }}><ColorPicker value={hex} onChange={onChange} title="Colour" /></div>
            )}
            <PanelChoice value={image ? 'image' : 'color'}
                onChange={k => onChange(k === 'image' ? { image_layer: imageLayers[0]?.id ?? '' } : hex)}
                options={[
                    { value: 'color' as const, title: 'Colour', label: 'Colour', hint: 'One colour.' },
                    { value: 'image' as const, title: 'Image', label: 'Image', hint: 'A colour image: the colour at each place is what the image layer holds there.' },
                ]} />
        </div>
    );
}

/** A list of colour sources (the colours / colour images a picture is made of): at least one is needed, so the last one cannot be removed. */
export function PaletteInput({ value, onChange, imageLayers = [] }: { value: unknown; onChange: (v: ColorSource[]) => void; imageLayers?: LayerOption[] }) {
    const entries: ColorSource[] = Array.isArray(value) && value.length > 0 ? value as ColorSource[] : ['#ff0000'];
    const set = (i: number, v: ColorSource) => onChange(entries.map((e, j) => (j === i ? v : e)));
    return (
        <div className="d-flex flex-column gap-1" style={{ minWidth: 0 }}>
            {entries.map((e, i) => (
                <div key={i} className="d-flex align-items-center gap-1">
                    <div style={{ flex: 1, minWidth: 0 }}><ColorSourceInput value={e} onChange={v => set(i, v)} imageLayers={imageLayers} fallback="#ff0000" /></div>
                    <PanelButton look="icon" aria-label="Remove this colour" disabled={entries.length <= 1} onClick={() => onChange(entries.filter((_, j) => j !== i))}>−</PanelButton>
                </div>
            ))}
            <PanelButton aria-label="Add a colour" onClick={() => onChange([...entries, '#0000ff'])}>+ Add colour</PanelButton>
        </div>
    );
}
