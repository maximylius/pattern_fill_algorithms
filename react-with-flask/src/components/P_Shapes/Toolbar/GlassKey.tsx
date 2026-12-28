import { forwardRef, useCallback, useEffect, useId, useRef } from 'react';
import { registerGlassButton, unregisterGlassButton } from '../FloatingPanels/GlassButtonRefraction';

/** Glass key shared by all toolbar/header/footer buttons: outer `.glass-button-socket` (click
 *  target, holds the backdrop-filter) around an inner `.glass-indented-button` cap.
 *  `forwardRef` + `...rest` spreading are required: `Tip`'s Radix `Trigger asChild` injects a ref
 *  and hover/focus handlers, and ignoring them breaks tooltips. */
export interface GlassKeyProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'color' | 'size'> {
    active?: boolean;
    /** Colors live in `glass.css`, keyed off `.is-active`/`.variant-*`; this only selects the state. */
    disabled?: boolean;
    passive?: boolean;
    variant?: 'green' | 'red';
    /** Non-toggle action icons that want the active blue tint (adds `.accent`). */
    accent?: boolean;
    /** Overrides the `.is-active` glow color; an `"r, g, b"` triplet, e.g. `"40, 200, 100"`. */
    glowRgb?: string;
    /** `false` keeps the pressed-in look without the glow ring. */
    glow?: boolean;
    /** Socket size; defaults to the standard 2.25rem square. */
    size?: string;
    socketStyle?: React.CSSProperties;
    /** Position in an adjacent row (-h) or column (-v) of keys; applied to both socket and cap so
     *  the group reads as one recessed unit. Omit for a standalone button. */
    group?: 'first-h' | 'middle-h' | 'last-h' | 'first-v' | 'middle-v' | 'last-v';
}

const BUTTON_CORNER_RADIUS_PX = 6;

export const GlassKey = forwardRef<HTMLButtonElement, GlassKeyProps>(function GlassKey({
    id, active, disabled, passive, onClick, variant, accent, glowRgb, glow = true, size = '2.25rem', style, socketStyle, className, group, children, ...rest
}, forwardedRef) {
    const groupClass = group ? ` grp-${group}` : '';
    const reactId = useId().replace(/[^A-Za-z0-9_-]/g, '_');
    const glassId = id ?? reactId;
    const capRef = useRef<HTMLButtonElement>(null);

    // Must be stable: an unstable inline ref makes Radix's composeRefs re-run on every render
    // ("Maximum update depth exceeded" under <Tip>).
    const setCapRef = useCallback((node: HTMLButtonElement | null) => {
        capRef.current = node;
        if (typeof forwardedRef === 'function') forwardedRef(node);
        else if (forwardedRef) forwardedRef.current = node;
    }, [forwardedRef]);

    useEffect(() => {
        const el = capRef.current;
        if (!el) return;
        registerGlassButton(glassId, el, BUTTON_CORNER_RADIUS_PX);
        return () => unregisterGlassButton(glassId);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [glassId]);

    return (
        <div
            className={`glass-button-socket${active ? ' is-active' : ''}${groupClass}`}
            style={{
                width: size, height: size, flexShrink: 0,
                ['--glass-btn-filter-up' as string]: `url(#glass-btn-refraction-${glassId}-up)`,
                ['--glass-btn-filter-down' as string]: `url(#glass-btn-refraction-${glassId}-down)`,
                ...(glowRgb ? { ['--glass-btn-glow-rgb' as string]: glowRgb } : null),
                ...socketStyle,
            }}
        >
            <button
                ref={setCapRef}
                type="button" id={id} data-testid={rest['data-testid' as keyof typeof rest] ?? id}
                className={`glass-indented-button${active ? ' is-active' : ''}${!glow ? ' no-glow' : ''}${variant ? ` variant-${variant}` : ''}${accent ? ' accent' : ''}${groupClass}${className ? ` ${className}` : ''}`}
                style={{
                    width: '100%', height: '100%',
                    fontSize: '1.15rem',
                    opacity: disabled || passive ? 0.35 : 1,
                    pointerEvents: disabled ? 'none' : 'auto',
                    ...style,
                }}
                {...rest}
                // Not the native `disabled` attribute (breaks Radix Tooltip trigger forwarding).
                // After `{...rest}` so it overrides the onClick Radix's asChild clone injects.
                onClick={disabled ? undefined : onClick}
            >{children}</button>
        </div>
    );
});

export default GlassKey;
