import { useEffect, useRef, useState } from 'react';

interface ColorSwatchPickerProps {
  /** Current color, as a hex string (e.g. '#ff0000'). */
  value: string;
  onChange: (hex: string) => void;
  /** Swatch button size -- callers currently use anything from ~1.3rem to ~2rem, matching the
   *  raw `<input type="color">` sizes this replaces. Defaults to a common in-between size. */
  size?: number;
  style?: React.CSSProperties;
  title?: string;
  disabled?: boolean;
  /** Extra content rendered inline next to the native color input, in its own top row (e.g. an
   *  "+ Palette" button). */
  topRowExtra?: (helpers: { close: () => void }) => React.ReactNode;
  /** Extra content rendered inside the popover below the native color input row (e.g. a palette
   *  swatch row). Receives `close` so a click inside (picking a palette color, say) can dismiss
   *  the popover the same way picking via the native input does. */
  children?: (helpers: { close: () => void }) => React.ReactNode;
}

/** Shared swatch-button + popover shell used by every color input across the app, factored out so
 *  `P_Shapes/InputFields/ColorPicker.tsx` (adds a project color palette on top) and the 3D editor's
 *  material/light color pickers render with one consistent look-and-feel instead of each having
 *  its own hand-rolled `<input type="color">` styling. Handles the swatch, the popover's open/close
 *  state, and close-on-outside-click; callers own everything palette-related via `children`. */
export default function ColorSwatchPicker({ value, onChange, size = 24, style, title, disabled, topRowExtra, children }: ColorSwatchPickerProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  return (
    <div ref={rootRef} style={{ position: 'relative', display: 'inline-block' }}>
      <button
        type="button"
        title={title ?? value}
        disabled={disabled}
        onClick={() => setOpen(o => !o)}
        style={{
          width: size, height: size * 0.85, padding: 1, border: '1px solid #ccc', borderRadius: 3,
          cursor: disabled ? 'default' : 'pointer', background: value, flexShrink: 0, ...style,
        }}
      />
      {open && (
        <div
          style={{
            position: 'absolute', top: '100%', left: 0, zIndex: 1000, marginTop: 4,
            background: '#fff', border: '1px solid #ccc', borderRadius: 4, padding: '8px',
            boxShadow: '0 2px 8px rgba(0,0,0,0.15)', width: '13rem', fontSize: '0.72rem',
          }}
        >
          <div className="d-flex align-items-center gap-2 mb-2">
            <input
              type="color"
              value={value}
              onChange={e => onChange(e.target.value)}
              style={{ width: '2rem', height: '1.6rem', padding: 0, border: 'none', cursor: 'pointer', borderRadius: '2px' }}
            />
            {topRowExtra?.({ close: () => setOpen(false) })}
          </div>
          {children?.({ close: () => setOpen(false) })}
        </div>
      )}
    </div>
  );
}
