import { Tip, TipText } from '../../ui/Tooltip';
import { MdChevronRight, MdRestartAlt } from 'react-icons/md';

// Shared collapse/expand chevron: grey when collapsed, accent blue when open (as `.glass-switch`).
export function AccordionChevron({ open, onClick, testId }: { open: boolean; onClick?: () => void; testId?: string }) {
    return (
        <MdChevronRight
            onClick={onClick}
            data-testid={testId}
            size={14}
            style={{
                cursor: 'pointer',
                flexShrink: 0,
                color: open ? 'rgb(var(--glass-accent-rgb))' : 'var(--glass-icon-grey)',
                transform: open ? 'rotate(90deg)' : 'none',
                transition: 'transform 0.15s ease, color 0.15s ease',
            }}
        />
    );
}

// ---------------------------------------------------------------------------
// AccordionSection — header+body shell; open state lives in the parent's Set<string>. Adds the
// "non-default while collapsed" dot and optional greyed-out + tooltip.
// ---------------------------------------------------------------------------
const SECTION_HINTS: Record<string, string> = {
    'Base Properties': "The shape's main parameters.",
    'Advanced': 'Settings that rarely need changing.',
    'Transform': 'Rotate, scale, skew and move the shape, step by step.',
    'Color': 'How the parts of the shape are coloured.',
    'Rings': 'Concentric rings inside the shape.',
    'Cuts': 'Parallel cuts through the shape.',
    'Randomness': 'Seed and wiggle: random variation of the shape.',
};

export function AccordionSection({ title, testId, open, onToggle, hasNonDefault, greyedOutTooltip, onRestoreDefault, icon, headerActions, description, children }: {
    title: string;
    testId: string;
    open: boolean;
    onToggle: () => void;
    hasNonDefault: boolean;
    /** Renders the section at reduced opacity with a header tooltip; CSS-only, inputs stay interactive. */
    greyedOutTooltip?: string;
    /** Resets this section's params to default (size params to the zoom-coupled default when that
     *  toggle is on; see restoreSectionDefaults). Omit for sections with nothing to reset. */
    onRestoreDefault?: () => void;
    /** Tooltip text of the title (a default exists for the standard section names). */
    description?: string;
    /** Optional glyph between chevron and title. */
    icon?: React.ReactNode;
    /** Extra header actions, rendered before the restore icon. */
    headerActions?: React.ReactNode;
    children: React.ReactNode;
}) {
    const header = (
        <div className="glass-accordion-header"
            data-testid={`smart-shape-section-${testId}-header`}
            onClick={onToggle}>
            <AccordionChevron open={open} />
            {icon && <span style={{ display: 'inline-flex', color: 'var(--glass-icon-grey)', flexShrink: 0 }}>{icon}</span>}
            <Tip side="top" content={<TipText title={title}>{description ?? SECTION_HINTS[title]}</TipText>}>
                <span style={{ fontSize: '0.72rem', color: 'var(--glass-form-text)', fontWeight: 600 }}>{title}</span>
            </Tip>
            {!open && hasNonDefault && (
                <span data-testid={`smart-shape-section-${testId}-badge`}
                    style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'rgb(var(--glass-accent-rgb))', display: 'inline-block' }} />
            )}
            {/* Exactly ONE `marginLeft: 'auto'`, on the first of headerActions/restore, pushes the
                whole trailing group right. */}
            {headerActions && (
                <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center' }}
                    onClick={e => e.stopPropagation()}>
                    {headerActions}
                </span>
            )}
            {onRestoreDefault && (
                // Shares `hasNonDefault` with the badge dot so "inactive" and "no badge" agree.
                <button type="button"
                    className="glass-icon-btn"
                    data-testid={`smart-shape-section-${testId}-restore`}
                    title="Restore default"
                    disabled={!hasNonDefault}
                    onClick={e => { e.stopPropagation(); onRestoreDefault(); }}
                    style={{ marginLeft: headerActions ? undefined : 'auto', padding: '2px', opacity: hasNonDefault ? undefined : 0.35, cursor: hasNonDefault ? undefined : 'default' }}>
                    <MdRestartAlt size={13} />
                </button>
            )}
        </div>
    );
    return (
        <div className="mt-1" data-testid={`smart-shape-section-${testId}`}
            style={greyedOutTooltip ? { opacity: 0.5 } : undefined}
            title={greyedOutTooltip}>
            {header}
            {open && <div className="glass-accordion-body mt-1">{children}</div>}
        </div>
    );
}
