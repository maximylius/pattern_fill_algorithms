import { useState } from 'react';
import { AccordionSection } from '../SmartShape/AccordionSection';

export const sectionStyle: React.CSSProperties = { padding: '2px 0' };

/** An accordion section like those of the Insert Shape panel; it keeps its own open state (open by default). */
export function PatternSection({ title, icon, description, headerActions, children }: { title: string; icon: React.ReactNode; description: string; headerActions?: React.ReactNode; children: React.ReactNode }) {
    const [open, setOpen] = useState(true);
    return (
        <AccordionSection title={title} testId={`pattern-${title.toLowerCase().replace(/\s+/g, '-')}`} icon={icon} description={description}
            open={open} onToggle={() => setOpen(o => !o)} hasNonDefault={false} headerActions={headerActions}>
            {children}
        </AccordionSection>
    );
}
