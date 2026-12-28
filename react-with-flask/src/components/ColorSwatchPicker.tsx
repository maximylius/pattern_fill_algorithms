import { useEffect, useRef, useState } from 'react';

/** ROADMAP (direct ask: "when the face color or edge color is set to clear... it shall display
 *  this grey white checkerboard pattern that stands for transparent... this style shall also be
 *  as an option for the color fill tool"): the standard grey/white checkerboard, exported so any
 *  plain "None"/"transparent" indicator elsewhere (e.g. `CanvasHeaderTools.tsx`'s Color Fill
 *  popover) can reuse the exact same look instead of a text label or a re-typed gradient. */
export const CHECKERBOARD_STYLE: React.CSSProperties = {
  backgroundImage:
    'linear-gradient(45deg, #bbb 25%, transparent 25%), linear-gradient(-45deg, #bbb 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #bbb 75%), linear-gradient(-45deg, transparent 75%, #bbb 75%)',
  backgroundSize: '8px 8px',
  backgroundPosition: '0 0, 0 4px, 4px -4px, -4px 0px',
  backgroundColor: '#fff',
};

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
  /** ROADMAP (direct ask: "when the face color or edge color is set to clear... it shall display
   *  this grey white checkerboard pattern that stands for transparent... this style shall also be
   *  as an option for the color fill tool"): shows the standard grey/white checkerboard instead of
   *  a flat `value` swatch -- for a "cleared"/"none" color state, not a real transparent value
   *  `value` itself could ever encode (it's always a plain opaque hex). The picker underneath is
   *  unaffected -- clicking still opens the normal popover to pick a real color. */
  transparent?: boolean;
  /** ROADMAP (direct ask, layer color-mode redesign: "right click then" for opening the picker,
   *  since left-click needed to drive a separate cycle action instead): when true, the popover
   *  opens on RIGHT-click (contextmenu) instead of left-click, freeing up left-click for the
   *  caller's own action via `onSwatchClick` -- in the default (false) mode left-click already
   *  means "open popover", so there's nothing else for it to do. */
  openOnContextMenu?: boolean;
  /** Left-click handler when `openOnContextMenu` is true. Ignored otherwise. */
  onSwatchClick?: () => void;
  /** ROADMAP (direct ask: fold the layers list's separate border-visibility toggle button INTO
   *  the edge-color swatch itself, as a 4th cycle position -- "cant we integrate that into our
   *  border circle as the third option?"): optional icon/content rendered INSIDE the swatch
   *  button itself, layered over its background -- e.g. a "no border" glyph for that 4th state,
   *  which isn't just "no layer color" (transparent) but "no border at all, full stop". */
  swatchContent?: React.ReactNode;
}

/** Shared swatch-button + popover shell used by every color input across the app, factored out so
 *  `P_Shapes/InputFields/ColorPicker.tsx` (adds a project color palette on top) and the 3D editor's
 *  material/light color pickers render with one consistent look-and-feel instead of each having
 *  its own hand-rolled `<input type="color">` styling. Handles the swatch, the popover's open/close
 *  state, and close-on-outside-click; callers own everything palette-related via `children`. */
export default function ColorSwatchPicker({ value, onChange, size = 24, style, title, disabled, topRowExtra, children, transparent, openOnContextMenu, onSwatchClick, swatchContent }: ColorSwatchPickerProps) {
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
        onClick={openOnContextMenu ? onSwatchClick : () => setOpen(o => !o)}
        onContextMenu={openOnContextMenu ? (e) => { e.preventDefault(); setOpen(o => !o); } : undefined}
        style={{
          width: size, height: size * 0.85, padding: 1, border: '1px solid #ccc', borderRadius: 3,
          cursor: disabled ? 'default' : 'pointer', flexShrink: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          ...(transparent ? CHECKERBOARD_STYLE : { background: value }),
          ...style,
        }}
      >
        {swatchContent}
      </button>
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
