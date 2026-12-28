import type { ReactNode } from 'react';
import { Tip } from '../../ui/Tooltip';
import GlassBadge from './GlassBadge';

export interface GlassParamRowProps {
    disabled?: boolean;
    /** `align-items` for the row -- 'center' (default, most rows) or 'start' (rows with a
     *  multi-line label, e.g. one with a type badge stacked underneath it). */
    align?: 'center' | 'start';
    /** No inner padding/gap-managed columns -- renders `children` as the row's only content,
     *  still zebra-striped/disabled-dimmed like any other row. For rows with no separate label
     *  column (e.g. the wiggle params' own full-width custom layout). */
    bare?: boolean;
    children: ReactNode;
}

/** The ONE shared row wrapper every label+input pairing in the SmartShape forms renders through
 *  (direct ask: "easily visible to which row an input belongs" + "reuse logic across similar type
 *  inputs") -- zebra-striped via plain CSS `:nth-child` (glass-forms.css's `.glass-param-row`), so
 *  adjacent rows stay visually distinct with no per-call-site index bookkeeping (replaces the old
 *  `i % 2 === 0 ? '#eee' : 'transparent'` inline pattern SmartShapeForm.tsx used to hand-roll). */
export function GlassParamRow({ disabled, align = 'center', bare, children }: GlassParamRowProps) {
    return (
        <div
            className="glass-param-row"
            data-disabled={disabled || undefined}
            style={{ alignItems: align === 'start' ? 'flex-start' : 'center', ...(bare ? { display: 'block' } : {}) }}
        >
            {children}
        </div>
    );
}

export interface GlassParamLabelProps {
    text: string;
    description?: string;
    badge?: string;
    disabled?: boolean;
    /** Puts the badge on its own line below the text instead of inline after it -- matches
     *  SmartShapeForm.tsx's own param-row label layout (as opposed to ParameterRenderer's single-
     *  line version). */
    stacked?: boolean;
}

/** Glass-styled replacement for ParameterRenderer.tsx's `TooltipLabel` -- same "has a
 *  description -> dotted underline + help cursor + tooltip" convention, `Tip` (Radix, already
 *  Bootstrap-free) instead of react-bootstrap's `OverlayTrigger`/`Tooltip`, `GlassBadge` instead
 *  of react-bootstrap's `Badge`. */
export function GlassParamLabel({ text, description, badge, disabled, stacked }: GlassParamLabelProps) {
    const label = (
        <span
            className="glass-param-row-label"
            data-has-description={description ? 'true' : undefined}
            style={{ opacity: disabled ? 0.5 : 1, display: stacked ? 'block' : undefined }}
            title={description ? undefined : text}
        >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block' }}>{text}</span>
            {badge && <GlassBadge style={{ marginTop: stacked ? '3px' : 0, marginLeft: stacked ? 0 : '3px' }}>{badge}</GlassBadge>}
        </span>
    );
    return description ? <Tip content={description}>{label}</Tip> : label;
}

export default GlassParamRow;
