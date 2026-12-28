import { TbBolt, TbListNumbers } from 'react-icons/tb';
import { Tip } from '../../ui/Tooltip';

/** The small white chip with pink icon(s) that appears under the right edge of a focused input: "Add Dynamic" (bolt) and, for list inputs,
 *  "Add Sequence". Icon only (hover for the name), so it covers next to nothing of the row below. Place it inside a `position: relative`
 *  wrapper around the input. `onMouseDown` preventDefault keeps the input focused, so the chip does not vanish before the click lands. */
export default function AddDynamicChip({ onDynamic, onSequence }: { onDynamic: () => void; onSequence?: () => void }) {
    const btn = (label: string, testid: string, onClick: () => void, icon: React.ReactNode) => (
        <Tip content={<span style={{ fontSize: '0.72rem' }}>{label}</span>}>
            <button type="button" aria-label={label} data-testid={testid}
                onMouseDown={e => e.preventDefault()}
                onClick={onClick}
                style={{ background: 'none', border: 'none', padding: '1px 3px', lineHeight: 1, cursor: 'pointer', color: '#be185d', fontSize: '0.95rem', display: 'flex' }}>
                {icon}
            </button>
        </Tip>
    );
    return (
        <div style={{
            position: 'absolute', right: 0, top: '100%', marginTop: 2, zIndex: 1050,
            display: 'flex', gap: 1, padding: '1px 2px',
            background: 'white', border: '1px solid #dee2e6', borderRadius: 4, boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
        }}>
            {onSequence && btn('Add Sequence', 'add-sequence-chip', onSequence, <TbListNumbers />)}
            {btn('Add Dynamic', 'add-dynamic-chip', onDynamic, <TbBolt />)}
        </div>
    );
}
