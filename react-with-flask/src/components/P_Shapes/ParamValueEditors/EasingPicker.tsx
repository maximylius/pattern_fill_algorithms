import { useState, useEffect, useCallback, useRef } from 'react';
import { Tip } from '../../ui/Tooltip';
import { GlassSelect, GlassInput } from '../GlassForm/GlassInput';
import { GlassParamRow } from '../GlassForm/GlassParamRow';

type ParamInfo = { default: number | null; type: string };
type FuncDefaults = Record<string, ParamInfo>;
type AllDefaults = Record<string, FuncDefaults>;

export type EasingState = {
  func_name: string;
  args: Record<string, number | string>;
  values: number[];
};

// These params are shown as inputs but do NOT trigger a backend re-fetch when changed
const NO_REFETCH = new Set(['progress', 'lowerbound', 'upperbound']);

interface Props {
  onChange?: (state: EasingState) => void;
}

export default function EasingPicker({ onChange }: Props) {
  const [allDefaults, setAllDefaults] = useState<AllDefaults | null>(null);
  const [descriptions, setDescriptions] = useState<Record<string, string>>({});
  const [state, setState] = useState<EasingState>({
    func_name: 'linear_transformer',
    args: {},
    values: [],
  });
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; });

  const fetchValues = useCallback((func_name: string, args: Record<string, number | string>) => {
    const kwargs: Record<string, number | string> = {};
    for (const [k, v] of Object.entries(args)) {
      if (k !== 'progress') kwargs[k] = v;
    }
    fetch('/api/progress-easing/values', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ func_name, kwargs }),
    })
      .then(r => r.json())
      .then(data => {
        const newState: EasingState = { func_name, args, values: data.values };
        setState(newState);
        onChangeRef.current?.(newState);
      });
  }, []);

  // Descriptions are cosmetic (tooltip text) -- fetch independently so a failure here never
  // blocks the picker itself from working.
  useEffect(() => {
    fetch('/api/load-interface/progress-easing/descriptions')
      .then(r => r.json())
      .then(setDescriptions)
      .catch(() => {});
  }, []);

  // Fetch defaults at mount; initialize with linear_transformer defaults
  useEffect(() => {
    fetch('/api/load-interface/progress-easing/defaults')
      .then(r => r.json())
      .then((data: AllDefaults) => {
        setAllDefaults(data);
        const params = data['linear_transformer'] ?? {};
        const initArgs: Record<string, number | string> = {};
        for (const [k, info] of Object.entries(params)) {
          if (k !== 'progress' && info.default !== null) initArgs[k] = info.default!;
        }
        fetchValues('linear_transformer', initArgs);
      });
  }, [fetchValues]);

  const handleFuncChange = (newName: string) => {
    if (!allDefaults) return;
    const params = allDefaults[newName] ?? {};
    const newArgs: Record<string, number | string> = {};
    for (const [k, info] of Object.entries(params)) {
      if (k !== 'progress' && info.default !== null) newArgs[k] = info.default!;
    }
    fetchValues(newName, newArgs);
  };

  const handleArgChange = (key: string, rawVal: string) => {
    const num = Number(rawVal);
    const val = rawVal === '' ? '' : isNaN(num) ? rawVal : num;
    const newArgs = { ...state.args, [key]: val };
    if (NO_REFETCH.has(key)) {
      const newState = { ...state, args: newArgs };
      setState(newState);
      onChangeRef.current?.(newState);
    } else {
      fetchValues(state.func_name, newArgs);
    }
  };

  const plotSvg = (() => {
    const vals = state.values;
    if (!vals || vals.length < 2) return null;
    const W = 200, H = 60, pad = 4;
    const minV = Math.min(...vals), maxV = Math.max(...vals);
    const range = maxV - minV || 1;
    const pts = vals
      .map((v, i) => {
        const x = pad + (i / (vals.length - 1)) * (W - 2 * pad);
        const y = H - pad - ((v - minV) / range) * (H - 2 * pad);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    return (
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ background: '#f8f9fa', borderRadius: 4 }}>
        <polyline points={pts} fill="none" stroke="#0d6efd" strokeWidth="1.5" />
      </svg>
    );
  })();

  if (!allDefaults) return <div className="text-muted small">Loading easing functions…</div>;

  const funcNames = Object.keys(allDefaults);
  const inputParams = Object.entries(allDefaults[state.func_name] ?? {}).filter(
    ([k]) => k !== 'progress'
  );

  const selectEl = (
    <GlassSelect
      size="sm"
      value={state.func_name}
      onChange={e => handleFuncChange(e.target.value)}
      className="mb-2"
    >
      {funcNames.map(name => (
        <option key={name} value={name} title={descriptions[name] || undefined}>{name}</option>
      ))}
    </GlassSelect>
  );

  return (
    <div>
      {descriptions[state.func_name] ? (
        <Tip content={<span style={{ whiteSpace: 'pre-line' }}>{descriptions[state.func_name]}</span>}>
          {selectEl}
        </Tip>
      ) : selectEl}

      {inputParams.map(([key, info]) => (
        <GlassParamRow key={key}>
          <span className="glass-param-row-label text-nowrap" style={{ minWidth: 90, fontSize: '0.8em' }}>
            {key}
          </span>
          <div className="glass-param-row-control">
            <GlassInput
              size="sm"
              type="number"
              step="any"
              value={String(state.args[key] ?? (info.default ?? ''))}
              onChange={e => handleArgChange(key, e.target.value)}
            />
          </div>
        </GlassParamRow>
      ))}

      <div className="mt-2">{plotSvg}</div>
    </div>
  );
}
