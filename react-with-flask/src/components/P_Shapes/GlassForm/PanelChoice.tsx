import type { ReactNode } from 'react';
import { Tip, TipText } from '../../ui/Tooltip';
import { PanelButton } from './PanelButton';

export interface PanelChoiceOption<T> {
    value: T;
    /** Shown in the key when there is no icon. */
    label?: ReactNode;
    icon?: ReactNode;
    /** Tooltip title and accessible name. */
    title: string;
    /** One sentence for the tooltip. */
    hint?: string;
    testId?: string;
    /** DOM id of the key, where something looks it up by id. */
    id?: string;
}

/** An either/or choice in a floating panel: the attribute name and one joined group of panel keys on the same row, the
 *  chosen key lit. Without a `label` the group takes the whole row. */
export function PanelChoice<T extends string | number | boolean>({ label, options, value, onChange, labelWidth = '6.5rem' }: {
    label?: string;
    options: PanelChoiceOption<T>[];
    value: T;
    onChange: (value: T) => void;
    /** Keeps the groups of stacked rows aligned. */
    labelWidth?: string;
}) {
    return (
        <div className="panel-choice">
            {label && <span className="panel-choice-label" style={{ width: labelWidth }}>{label}</span>}
            <div className="panel-key-group panel-choice-group">
                {options.map(o => (
                    <Tip key={String(o.value)} side="top" content={<TipText title={o.title}>{o.hint}</TipText>}>
                        <PanelButton id={o.id} aria-label={o.title} data-testid={o.testId} pressed={o.value === value}
                            onClick={() => onChange(o.value)}
                            style={o.icon ? { flex: '1 1 0', fontSize: '1rem', padding: '0 6px' } : { flex: '1 1 auto', fontSize: '0.7rem', padding: '0 6px' }}>
                            {o.icon ?? o.label}
                        </PanelButton>
                    </Tip>
                ))}
            </div>
        </div>
    );
}

export default PanelChoice;
