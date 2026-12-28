import { useState } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import { channelIdsUsedByShape } from '../Channels/channelDependents';
import { KIND_COLOR } from '../Channels/ChannelsPanel';

/** ROADMAP #41: per-shape "channels used by this shape" collapsed section -- the reverse of
 *  ChannelsPanel's own per-channel "used by N shapes" dependency check. Hovering a row reuses the
 *  exact same `hoveredChannelId` highlight mechanism ChannelsPanel's own rows already drive. */
export function ChannelsUsedSection({ origin }: { origin?: { args: Record<string, unknown> } }) {
  const channels = useEditorStore(s => s.channels);
  const setHoveredChannelId = useEditorStore(s => s.setHoveredChannelId);
  const [expanded, setExpanded] = useState(false);
  const ids = channelIdsUsedByShape(origin);
  if (ids.length === 0) return null;
  return (
    <div className="mb-2">
      <div style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
        onClick={() => setExpanded(x => !x)}>
        <span style={{ display: 'inline-block', transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s', fontSize: '0.65rem' }}>▶</span>
        <span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.6)', fontWeight: 600 }}>Channels used ({ids.length})</span>
      </div>
      {expanded && (
        <div className="d-flex flex-column gap-1 mt-1" style={{ paddingLeft: '0.9rem' }}>
          {ids.map(id => {
            const ch = channels[id];
            if (!ch) return (
              <div key={id} className="text-muted" style={{ fontSize: '0.68rem' }}>(deleted channel)</div>
            );
            return (
              <div key={id} style={{ fontSize: '0.7rem', display: 'flex', alignItems: 'center', gap: '5px', cursor: 'default' }}
                onMouseEnter={() => setHoveredChannelId(id)} onMouseLeave={() => setHoveredChannelId(null)}>
                <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: KIND_COLOR[ch.kind], flexShrink: 0 }} />
                <span>{ch.name}</span>
                <span className="text-muted">({ch.kind})</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
