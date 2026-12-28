import { useState, useEffect, useRef } from 'react';
import { SimpleInput } from './ParameterRenderer';
import { isRandomizerValue, pickBestRandomizer, type ParamInfo, type RandomizerValue, type RandomizersData } from '../../../parameterHelpers';
import { computeDefaultSize } from './smartShapeFormHelpers';
import { ChoiceTokens } from '../GlassForm/ChoiceTokens';

// ---------------------------------------------------------------------------
// RandomizerPicker — searchable list of randomizer classes + sub-param form
// ---------------------------------------------------------------------------
export function RandomizerPicker({ value, onChange, randomizersData, parentParamType, parentDefaultValue, parentParamName, parentElementOptions }: {
    value: unknown;
    onChange: (v: unknown) => void;
    randomizersData: RandomizersData;
    parentParamType?: string;
    parentDefaultValue?: unknown;
    parentParamName?: string;
    /** The parameter's fixed set of choices, if it is a choice input: the choice randomizer is picked and starts with all of them. */
    parentElementOptions?: unknown[];
}) {
    const rv = isRandomizerValue(value) ? value : null;
    const currentType = rv?.__type__ ?? '';
    const allTypes = Object.keys(randomizersData);
    const [search, setSearch] = useState('');
    const [open, setOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node))
                setOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    const parentParamInfo: ParamInfo | undefined = parentParamType !== undefined
        ? { name: parentParamName ?? '', type: parentParamType, default: parentDefaultValue, element_options: parentElementOptions } as ParamInfo
        : undefined;

    const selectType = (typeName: string) => {
        const params = randomizersData[typeName] ?? [];
        const init: RandomizerValue = { __type__: typeName };
        const defSize = computeDefaultSize(parentParamName ?? '', parentParamInfo);
        // Seed low/high from the parent's default (0.5x-1x of it) rather than generic defaults.
        const parentNum = (parentParamType === 'int' || parentParamType === 'float') && typeof parentDefaultValue === 'number'
            ? parentDefaultValue : null;
        const hasLowHigh = params.some(pp => pp.name === 'low') && params.some(pp => pp.name === 'high');
        const isIntParent = parentParamType === 'int';
        const roundIfInt = (v: number) => isIntParent ? Math.round(v) : v;
        for (const p of params) {
            if ((p.name === 'n' || p.name === 'n_steps') && parentParamType === 'list' && Array.isArray(parentDefaultValue)) {
                init[p.name] = (parentDefaultValue as unknown[]).length;
            } else if (p.name === 'size') {
                init[p.name] = defSize;
            } else if (p.name === 'choices' && (parentParamInfo?.element_options?.length ?? 0) > 0) {
                init[p.name] = parentParamInfo!.element_options;
            } else if (p.name === 'low' && hasLowHigh && parentNum !== null) {
                init[p.name] = roundIfInt(Math.min(parentNum * 0.5, parentNum));
            } else if (p.name === 'high' && hasLowHigh && parentNum !== null) {
                init[p.name] = roundIfInt(Math.max(parentNum * 0.5, parentNum));
            } else {
                init[p.name] = p.default ?? null;
            }
        }
        onChange(init);
        setOpen(false);
        setSearch('');
    };

    // Auto-select best-fit type on mount if nothing is selected
    useEffect(() => {
        if (!currentType && allTypes.length > 0) {
            selectType(pickBestRandomizer(parentParamInfo, allTypes));
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [allTypes.length]);

    const updateParam = (key: string, val: unknown) => {
        onChange({ ...(rv ?? { __type__: currentType }), [key]: val });
    };

    const randParams = currentType ? (randomizersData[currentType] ?? []) : [];
    const stripped = (t: string) => t.replace(/^Randomizer/, '').replace(/^Rand/, '');
    const filtered = search
        ? allTypes.filter(t => stripped(t).toLowerCase().includes(search.toLowerCase()))
        : allTypes;

    return (
        <div>
            {/* Type selector */}
            <div ref={containerRef} className="position-relative mb-1">
                <input
                type="text"
                className="custom-input glass-element text-xs"
                value={open ? search : stripped(currentType)}
                placeholder="Select randomizer…"
                onFocus={() => {
                    setSearch('');
                    setOpen(true);
                }}
                onChange={(e) => setSearch(e.target.value)}
                />
                {open && (
                    <div className="border rounded shadow"
                        style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 300, maxHeight: '150px', overflowY: 'auto', background: '#fff' }}>
                        <div className="px-2 pt-1" style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.47)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                            Randomizers
                        </div>
                        {filtered.map(t => (
                            <div key={t}
                                className={`px-2 py-1 ${t === currentType ? 'bg-primary text-white' : ''}`}
                                style={{ cursor: 'pointer', fontSize: '0.78rem' }}
                                onMouseDown={() => selectType(t)}>
                                {stripped(t)}
                            </div>
                        ))}
                        <div className="px-2 pt-1 border-top mt-1" style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.47)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                            Custom
                        </div>
                        <div className="px-2 py-1 text-muted" style={{ fontSize: '0.75rem' }}>None defined</div>
                    </div>
                )}
            </div>
            {/* Sub-form */}
            {currentType && randParams.length > 0 && (
                <div className="ms-1 border-start ps-2">
                    {randParams.map(p => {
                        if ((p.name === 'n' || p.name === 'n_steps') && parentParamType !== 'list') return null;
                        // Hide size for single-value params (only list types can produce multiple values)
                        if (p.name === 'size' && parentParamType !== 'list') return null;
                        return (
                            <div key={p.name} className="d-flex align-items-center gap-1 mb-1">
                                <span style={{ minWidth: '3.5rem', fontSize: '0.7rem', color: 'rgba(0,0,0,0.67)' }}>{p.name}</span>
                                {p.name === 'choices'
                                    ? <div style={{ flex: 1, minWidth: 0 }}><ChoiceTokens value={rv?.[p.name] ?? p.default} options={parentElementOptions} onChange={v => updateParam(p.name, v)} testId="randomizer-choices" /></div>
                                    : <SimpleInput info={p} val={rv?.[p.name] ?? p.default} onChange={v => updateParam(p.name, v)} />}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
