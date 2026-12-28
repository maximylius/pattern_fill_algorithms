import { useState } from 'react';
import { Form } from 'react-bootstrap';
import { GlassButton } from '../GlassForm/GlassButton';
import { useEditorStore } from '../../../stores/editorStore';
import ColorSwatchPicker from '../../ColorSwatchPicker';

interface ColorPickerProps {
  /** Current color, as a hex string (e.g. '#ff0000'). */
  value: string;
  onChange: (hex: string) => void;
  /** Swatch button size -- callers currently use anything from ~1.3rem to ~2rem, matching the
   *  raw `<input type="color">` sizes this replaces. Defaults to a common in-between size. */
  size?: number;
  style?: React.CSSProperties;
  title?: string;
  disabled?: boolean;
  /** ROADMAP (direct ask: "when the face color or edge color is set to clear... it shall display
   *  this grey white checkerboard pattern that stands for transparent"): passthrough to
   *  `ColorSwatchPicker` -- see its own doc comment. */
  transparent?: boolean;
  /** Passthrough to `ColorSwatchPicker` -- see its own doc comment. */
  openOnContextMenu?: boolean;
  onSwatchClick?: () => void;
  swatchContent?: React.ReactNode;
}

/** Shared color-picking control (ROADMAP: project-level color palette, Phase 1 of the color/
 *  optimization architecture). Replaces the raw `<input type="color">` previously hand-rolled in
 *  ~8 places across LayerList/SidePanel/Toolbar/PixelImage/ParamValueEditors/LatticePattern --
 *  see this file's git history / ROADMAP entry for the call-site list.
 *
 *  A context-free UI atom (no smart-shape-parameter coupling), hence `InputFields` rather than
 *  `ParamValueEditors` (which is specifically the Randomizer/Reactive/Calc value-editor cluster).
 *
 *  The swatch-button + popover shell itself lives in `components/ColorSwatchPicker.tsx` (shared
 *  across pages, e.g. the 3D editor's material/light color pickers use it directly with no
 *  palette); this component adds the project palette (`useEditorStore`'s `paletteColors`) as a
 *  row of one-click swatches plus a lightweight management list (add current color, rename,
 *  reorder, remove) on top of that shell.
 *
 *  Deliberately NOT a live reference: clicking a palette swatch copies its hex value in as a
 *  plain color at that moment -- renaming or recoloring the palette entry later does NOT
 *  retroactively change anything that already picked it. This is a convenience shortcut, not a
 *  binding/dependency (unlike e.g. the Channels registry). */
export default function ColorPicker({ value, onChange, size = 24, style, title, disabled, transparent, openOnContextMenu, onSwatchClick, swatchContent }: ColorPickerProps) {
  const paletteColors = useEditorStore(s => s.paletteColors);
  const setPaletteColors = useEditorStore(s => s.setPaletteColors);
  const [manageOpen, setManageOpen] = useState(false);

  const addCurrentToPalette = () => {
    setPaletteColors(prev => [...prev, { id: crypto.randomUUID(), hex: value }]);
  };
  const renameColor = (id: string, name: string) => {
    setPaletteColors(prev => prev.map(c => (c.id === id ? { ...c, name } : c)));
  };
  const removeColor = (id: string) => {
    setPaletteColors(prev => prev.filter(c => c.id !== id));
  };
  const moveColor = (index: number, dir: -1 | 1) => {
    setPaletteColors(prev => {
      const next = [...prev];
      const j = index + dir;
      if (j < 0 || j >= next.length) return prev;
      [next[index], next[j]] = [next[j], next[index]];
      return next;
    });
  };

  return (
    <ColorSwatchPicker
      value={value}
      onChange={onChange}
      size={size}
      style={style}
      title={title}
      disabled={disabled}
      transparent={transparent}
      openOnContextMenu={openOnContextMenu}
      onSwatchClick={onSwatchClick}
      swatchContent={swatchContent}
      topRowExtra={() => (
        <GlassButton size="sm" variant="outline-secondary" style={{ fontSize: '0.65rem', padding: '2px 6px' }} onClick={addCurrentToPalette}>
          + Palette
        </GlassButton>
      )}
    >
      {({ close }) => (
        <>
          {paletteColors.length > 0 && (
            <div className="d-flex flex-wrap gap-1 mb-2">
              {paletteColors.map(c => (
                <button
                  key={c.id}
                  type="button"
                  title={c.name ? `${c.name} (${c.hex})` : c.hex}
                  onClick={() => { onChange(c.hex); close(); }}
                  style={{
                    width: '1.3rem', height: '1.3rem', padding: 0, border: '1px solid #bbb',
                    borderRadius: 3, cursor: 'pointer', background: c.hex,
                  }}
                />
              ))}
            </div>
          )}

          <div style={{ borderTop: '1px solid #eee', paddingTop: 4 }}>
            <button
              type="button"
              onClick={() => setManageOpen(o => !o)}
              style={{
                background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                color: '#555', fontSize: '0.68rem', textDecoration: 'underline',
              }}
            >
              {manageOpen ? 'Hide palette manager' : 'Manage palette'}
            </button>
            {manageOpen && (
              <div className="d-flex flex-column gap-1 mt-1" style={{ maxHeight: '10rem', overflowY: 'auto' }}>
                {paletteColors.length === 0 && (
                  <span style={{ color: '#999' }}>No palette colors yet.</span>
                )}
                {paletteColors.map((c, i) => (
                  <div key={c.id} className="d-flex align-items-center gap-1">
                    <span style={{
                      width: '0.9rem', height: '0.9rem', borderRadius: 2, background: c.hex,
                      border: '1px solid #bbb', flexShrink: 0,
                    }}
                    />
                    <Form.Control
                      size="sm"
                      value={c.name ?? ''}
                      placeholder={c.hex}
                      onChange={e => renameColor(c.id, e.target.value)}
                      style={{ fontSize: '0.68rem', padding: '1px 4px', height: '1.4rem' }}
                    />
                    <GlassButton size="sm" variant="link" disabled={i === 0} onClick={() => moveColor(i, -1)}
                      style={{ padding: '0 3px', lineHeight: 1 }}>
                      &#8593;
                    </GlassButton>
                    <GlassButton size="sm" variant="link" disabled={i === paletteColors.length - 1} onClick={() => moveColor(i, 1)}
                      style={{ padding: '0 3px', lineHeight: 1 }}>
                      &#8595;
                    </GlassButton>
                    <GlassButton size="sm" variant="link" onClick={() => removeColor(c.id)}
                      style={{ padding: '0 3px', lineHeight: 1, color: '#dc3545' }}>
                      &times;
                    </GlassButton>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </ColorSwatchPicker>
  );
}
