import type { ReactNode } from 'react';

export interface TabStripEntry {
    id: string;
    label: string;
    icon: string;
    breadcrumb: ReactNode;
}

interface TabStripProps {
    tabs: TabStripEntry[];
    activeTab: string;
    onSelectTab: (id: string) => void;
}

/** The right-panel tab strip (icon+label buttons, active tab underlined) plus the breadcrumb-style
 *  info line right below it -- shared shape between the two near-identical `nav nav-tabs` blocks
 *  P_Shapes.tsx used to have inline (the ordinary shapes-editor tabs, and the image-editor tabs),
 *  differing only in the tab list/labels and which breadcrumb text goes with which tab. Extracted
 *  as a small dedup, not a behavior change -- every className/style value here is copied verbatim
 *  from both call sites (which were already byte-identical). */
export default function TabStrip({ tabs, activeTab, onSelectTab }: TabStripProps) {
    const active = tabs.find(t => t.id === activeTab);
    return (
        <div className="bg-white border-bottom">
            <ul className="nav nav-tabs nav-fill border-0" style={{ fontSize: '0.65rem', fontWeight: '700' }}>
                {tabs.map((tab) => (
                    <li className="nav-item" key={tab.id}>
                        <button
                            className={`nav-link py-2 rounded-0 border-0 d-flex flex-column align-items-center ${activeTab === tab.id ? 'active border-bottom border-primary border-3' : 'text-muted opacity-75'}`}
                            onClick={() => onSelectTab(tab.id)}
                        >
                            <i className={`bi ${tab.icon} mb-1`} style={{ fontSize: '1rem' }}></i>
                            <span>{tab.label}</span>
                        </button>
                    </li>
                ))}
            </ul>
            <div className="px-2 py-1 bg-light border-bottom d-flex align-items-center justify-content-center text-muted" style={{ fontSize: '0.55rem', letterSpacing: '0.5px' }}>
                {active?.breadcrumb}
            </div>
        </div>
    );
}
