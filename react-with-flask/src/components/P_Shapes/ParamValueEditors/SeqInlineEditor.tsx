import { useContext, useEffect, useRef, useState } from 'react';
import { ConfirmButton, CancelButton } from '../GlassForm/ConfirmCancelButtons';
import { GlassInput } from '../GlassForm/GlassInput';
import { GlassParamRow } from '../GlassForm/GlassParamRow';
import { InputWithRandom } from '../SmartShape/SmartShapeInputs';
import { ConfigStoreContext, generateConfigLabel } from '../../../configStoreHelpers';
import { flattenListItems, isChannelBoundValue, type ChannelBoundValue, type ParamInfo, type RandomizersData, type SeqItem } from '../../../parameterHelpers';

type Field = 'start' | 'stop' | 'num';
type Val = number | ChannelBoundValue;

const LABEL_STYLE = { fontSize: '0.72rem', color: 'rgba(0,0,0,0.67)', minWidth: '2.8rem' } as const;

/** "+ Add Sequence" (and editing a Seq chip), inline below the list field (no popup). Edits are LIVE: every change is pushed to the list
 *  right away (`onLiveChange`), so the shape previews the tentative sequence; Done keeps it, Cancel restores what was there before. start,
 *  stop and num are plain numbers that take "+ Add Dynamic" like any other field (a Dynamic value is expanded by the backend,
 *  `apply_classes`). */
export default function SeqInlineEditor({ initial, defaultRange, defaultNum, elementIsInt, randomizersData, moduleName, paramName, onCancel, onLiveChange, onDone }: {
    /** The item as it currently sits in the list. */
    initial: SeqItem;
    defaultRange: [number, number];
    defaultNum: number;
    elementIsInt?: boolean;
    randomizersData?: RandomizersData;
    moduleName?: string;
    paramName?: string;
    onCancel: () => void;
    onLiveChange: (item: SeqItem) => void;
    onDone: (item: SeqItem) => void;
}) {
    const configStore = useContext(ConfigStoreContext);
    const [vals, setVals] = useState<Record<Field, Val>>(() => ({
        start: initial?.start ?? defaultRange[0],
        stop: initial?.stop ?? defaultRange[1],
        num: initial?.num ?? defaultNum,
    }));
    const firstRun = useRef(true);
    useEffect(() => {
        if (firstRun.current) { firstRun.current = false; return; }
        onLiveChange({ ...initial, __seq__: true, start: vals.start, stop: vals.stop, num: vals.num });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [vals]);
    const set = (f: Field, v: Val) => setVals(prev => ({ ...prev, [f]: v }));

    const asNumber = (v: Val, fallback: number) => (typeof v === 'number' ? v : fallback);
    const preview = (() => {
        try {
            const dyn = (['start', 'stop', 'num'] as Field[]).some(f => typeof vals[f] !== 'number');
            if (dyn) return null;
            return flattenListItems([{ __seq__: true, start: vals.start, stop: vals.stop, num: vals.num }]);
        } catch { return []; }
    })();

    const done = () => {
        const clean: SeqItem = { __seq__: true, start: vals.start, stop: vals.stop, num: vals.num };
        const existingId = initial.__config_id__;
        if (existingId && configStore.configs.some(c => c.id === existingId)) {
            configStore.updateConfig(existingId, clean);
            onDone({ ...clean, __config_id__: existingId });
        } else {
            const id = configStore.addConfig(generateConfigLabel(moduleName ?? 'Config', paramName, configStore.configs), clean);
            onDone({ ...clean, __config_id__: id });
        }
    };

    const row = (f: Field) => {
        const v = vals[f];
        const isInt = f === 'num' || elementIsInt;
        const info: ParamInfo = { name: f, type: isInt ? 'int' : 'float', default: asNumber(v, f === 'num' ? defaultNum : defaultRange[f === 'start' ? 0 : 1]) };
        return (
            <GlassParamRow key={f}>
                <span className="glass-param-row-label" style={LABEL_STYLE}>{f}</span>
                <div className="glass-param-row-control">
                    <InputWithRandom paramKey={`${paramName ?? 'sequence'} ${f}`} param={info} value={v} onChange={nv => set(f, nv as Val)}
                        mode={isChannelBoundValue(v) ? 'channel' : 'static'} onModeChange={m => { if (m !== 'channel') set(f, info.default as number); }}
                        randomizersData={randomizersData ?? {}} moduleName={moduleName}>
                        <GlassInput size="sm" type="number" step={isInt ? 1 : 'any'} min={f === 'num' ? 1 : undefined}
                            id={`list-item-editor-seq-${f}`} data-testid={`list-item-editor-seq-${f}`} value={typeof v === 'number' ? v : 0}
                            onChange={e => {
                                const n = isInt ? parseInt(e.target.value) : parseFloat(e.target.value);
                                set(f, f === 'num' ? Math.max(1, n || 1) : (n || 0));
                            }}
                            style={{ fontSize: '0.75rem' }} />
                    </InputWithRandom>
                </div>
            </GlassParamRow>
        );
    };

    return (
        <div className="border rounded p-2 mb-2" style={{ background: 'rgba(0,0,0,0.02)' }} data-testid="seq-inline-editor">
            <div className="mb-1" style={{ fontSize: '0.85rem', fontWeight: 600 }}>{paramName ?? 'Value'} — Sequence</div>
            {(['start', 'stop', 'num'] as Field[]).map(row)}
            {preview && (
                <div style={{
                    fontSize: '0.68rem', color: 'rgba(0,0,0,0.6)', fontFamily: 'monospace',
                    background: '#f8f9fa', borderRadius: '4px', padding: '5px 8px',
                    overflowX: 'auto', whiteSpace: 'nowrap', lineHeight: 1.6,
                }}>
                    {`[${preview.map(v => typeof v === 'number' ? +v.toFixed(4) : String(v)).join(', ')}]`}
                </div>
            )}
            <div className="d-flex justify-content-end gap-1 mt-2">
                <CancelButton id="list-item-editor-cancel" testId="list-item-editor-cancel" title="Cancel" hint="Discard the changes to this sequence (restores what was there, or removes a new one)." onClick={onCancel} />
                <ConfirmButton id="list-item-editor-commit" testId="list-item-editor-commit" title="Keep the sequence" hint="Keep this sequence in the list." onClick={done} />
            </div>
        </div>
    );
}
