import * as RadixTooltip from '@radix-ui/react-tooltip';
import { cloneElement, useEffect, useRef, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import '../../styles/ui.css';

/** ROADMAP (Bootstrap removal, Phase 0): replaces `react-bootstrap`'s
 *  `<OverlayTrigger placement="..." overlay={<Tooltip>...</Tooltip>}><Trigger/></OverlayTrigger>`
 *  pairing (the most common one app-wide). Radix supplies the actually-nontrivial part (collision
 *  detection so the tooltip doesn't clip off-screen near an edge, correct hover/focus-delay
 *  timing, portal rendering above everything else) -- `ui.css` supplies 100% of the visual look.
 *  `asChild` on `Trigger` means this adds ZERO extra DOM wrapper around the child, same as
 *  `OverlayTrigger` did -- callers pass exactly one child element (a button, usually). */
export interface TipProps {
    content: ReactNode;
    side?: 'top' | 'right' | 'bottom' | 'left';
    children: ReactElement;
    /** Override the hover delay (300ms on the canvas chrome, 1s inside a floating panel) -- e.g. a longer delay for an
     *  explanatory tip that shouldn't interrupt a quick hover-and-drag (bbox corner-resize's shift-to-lock hint). */
    delayDuration?: number;
}

const CHROME_TIP_DELAY_MS = 300;
const PANEL_TIP_DELAY_MS = 1000;

export function Tip({ content, side = 'top', children, delayDuration }: TipProps) {
    // The hover delay is run here rather than by Radix: 300ms on the canvas chrome, a second inside a floating panel.
    // Whether the trigger is in a panel is read from the DOM at the moment the pointer enters (panel content is partly
    // portaled in, so no React context could tell), and a Radix-side delay would already be fixed by then. Keyboard focus
    // still opens the tooltip straight away through Radix.
    const [open, setOpen] = useState(false);
    const timer = useRef<number | undefined>(undefined);
    const hovering = useRef(false);
    const clear = () => { if (timer.current !== undefined) { window.clearTimeout(timer.current); timer.current = undefined; } };
    useEffect(() => clear, []);
    type PointerHandler = (e: React.PointerEvent<HTMLElement>) => void;
    const original = children.props as { onPointerEnter?: PointerHandler; onPointerLeave?: PointerHandler };
    const trigger = cloneElement(children, {
        onPointerEnter: (e: React.PointerEvent<HTMLElement>) => {
            hovering.current = true;
            clear();
            const delay = delayDuration ?? ((e.currentTarget as Element).closest?.('.floating-panel') ? PANEL_TIP_DELAY_MS : CHROME_TIP_DELAY_MS);
            timer.current = window.setTimeout(() => setOpen(true), delay);
            original.onPointerEnter?.(e);
        },
        onPointerLeave: (e: React.PointerEvent<HTMLElement>) => {
            hovering.current = false;
            clear();
            setOpen(false);
            original.onPointerLeave?.(e);
        },
    } as Record<string, unknown>);
    return (
        <RadixTooltip.Root open={open} delayDuration={0}
            onOpenChange={next => {
                if (!next) { clear(); setOpen(false); }
                else if (!hovering.current) setOpen(true);   // focus; a hover opens through the timer above
            }}>
            <RadixTooltip.Trigger asChild>{trigger}</RadixTooltip.Trigger>
            <RadixTooltip.Portal>
                <RadixTooltip.Content className="ui-tooltip" side={side} sideOffset={6} collisionPadding={8}>
                    {content}
                    <RadixTooltip.Arrow className="ui-tooltip-arrow" />
                </RadixTooltip.Content>
            </RadixTooltip.Portal>
        </RadixTooltip.Root>
    );
}

/** The app's tooltip text format: a bold title, then (optionally) one short sentence on what it does or its state. */
export function TipText({ title, children }: { title: string; children?: ReactNode }) {
    return (
        <span style={{ fontSize: '0.75rem' }}>
            <strong>{title}</strong>
            {children != null && children !== false && <><br />{children}</>}
        </span>
    );
}

/** One shared provider per app (mount once near the root) -- Radix's own recommended pattern,
 *  controls the shared hover-delay behavior across every `Tip` instance. */
export const TooltipProvider = (props: React.ComponentProps<typeof RadixTooltip.Provider>) => (
    // No "skip the delay for the next tooltip": moving along a row of buttons waits each time.
    <RadixTooltip.Provider skipDelayDuration={0} {...props} />
);

export default Tip;
