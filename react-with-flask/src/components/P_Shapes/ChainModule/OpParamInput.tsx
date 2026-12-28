import { Tip, TipText } from '../../ui/Tooltip';
import React, { useState, useRef, useEffect } from 'react';
import { Form } from 'react-bootstrap';
import { type ParamMode, isRandomizerValue } from '../../../parameterHelpers';
import { type RandomizersData } from '../SmartShape/SmartShapeForm';
import ParamEditorModal from '../ParamValueEditors/ParamEditorModal';
import { isCalculationValue } from '../../../calcHelpers';
import { TooltipLabel } from '../SmartShape/ParameterRenderer';
import { useHeightLayerRegistry } from '../../../stores/heightLayerRegistry';
import { OpParam, OpParamValue } from './chainTypes';
import { OPERATIONS } from './chainOperations';

// ---------------------------------------------------------------------------
// Per-param input renderer
// ---------------------------------------------------------------------------

export function OpParamInput({ p, value, onChange, mode, onModeChange, randomizersData, moduleName, instanceId }: {
  p: OpParam;
  value: OpParamValue | undefined;
  onChange: (v: OpParamValue) => void;
  mode?: ParamMode;
  onModeChange?: (m: ParamMode, v?: OpParamValue) => void;
  randomizersData?: RandomizersData;
  moduleName?: string;
  /** ROADMAP (DOM classname/id convention, still-open item -- "ChainModulesPanel.tsx's own
   *  op-param forms"): the op INSTANCE's own id (`op.id`), not the op TYPE label (`moduleName`,
   *  shared by every instance of e.g. "Union") -- needed so two ops of the same type in the same
   *  chain get distinct DOM ids for their same-named params, not colliding duplicates. */
  instanceId?: string;
}) {
  const domId = `param-${instanceId ?? 'op'}-${p.name}`;
  const label = p.label ?? p.name;
  const [modalShow, setModalShow] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const prevModeRef = React.useRef(mode);

  React.useEffect(() => {
    if ((mode === 'random' || mode === 'reactive' || mode === 'calc') && prevModeRef.current === 'static') {
      setModalShow(true);
    }
    prevModeRef.current = mode;
  }, [mode]);

  React.useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node))
        setFocused(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Hooks must run unconditionally on every render -- called here regardless of `p.type` (cheap,
  // the registry is a small already-in-memory zustand store, not a fetch).
  const heightLayers = useHeightLayerRegistry(s => s.layers);

  const staticInput = () => {
    // Special-cased by NAME, not by a dedicated `OpParam` type variant (see this param's own
    // definition comment in ChainModulesPanel.tsx's OPERATIONS list for why: a new discriminated-
    // union member here pushed TypeScript's own complexity limit past its threshold everywhere
    // `OpParam` is consumed). A dynamic Height Map layer picker instead of the plain text box the
    // declared `type: 'text'` would otherwise render.
    if (p.name === 'height_map_layer_id') {
      return (
        <Form.Select size="sm" id={domId} data-testid={domId}
          value={(value as string) ?? p.default}
          onChange={e => onChange(e.target.value)}
          style={{ fontSize: '0.73rem', padding: '1px 4px', minWidth: '9rem' }}>
          <option value="">— none —</option>
          {heightLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </Form.Select>
      );
    }
    if (p.type === 'enum') {
      return (
        <Form.Select size="sm" id={domId} data-testid={domId}
          value={(value as string) ?? p.default}
          onChange={e => onChange(e.target.value)}
          style={{ fontSize: '0.73rem', padding: '1px 4px', minWidth: '5.5rem' }}>
          {p.options.map(o => <option key={o} value={o}>{o}</option>)}
        </Form.Select>
      );
    }
    if (p.type === 'bool') {
      return (
        <Form.Check type="switch" id={domId} data-testid={domId}
          checked={(value as boolean) ?? p.default}
          onChange={e => onChange(e.target.checked)}
          style={{ fontSize: '0.73rem' }} />
      );
    }
    if (p.type === 'text') {
      return (
        <Form.Control size="sm" type="text" id={domId} data-testid={domId}
          placeholder={p.placeholder}
          style={{ width: p.width ?? '7rem', fontSize: '0.73rem', fontFamily: 'monospace' }}
          value={(value as string) ?? p.default}
          onChange={e => onChange(e.target.value)} />
      );
    }
    return (
      <Form.Control size="sm" type="number" id={domId} data-testid={domId}
        step={p.step ?? 'any'}
        style={{ width: p.width ?? '4.5rem', fontSize: '0.73rem' }}
        value={(value as number) ?? p.default}
        onChange={e => {
          const v = e.target.value;
          if (v === '') { onChange(p.default); return; }
          // Ignore intermediate invalid states ('-' alone, trailing '.', etc.) instead of
          // committing NaN -- committing it would render back as an empty/reset field and
          // silently swallow the next keystroke, making negative numbers untypeable.
          const n = parseFloat(v);
          if (!isNaN(n)) onChange(n);
        }} />
    );
  };

  const isNonStatic = mode === 'random' || mode === 'reactive' || mode === 'calc';
  const pillColor   = mode === 'reactive' ? '#0f766e' : mode === 'calc' ? '#b45309' : '#7c3aed';
  const pillLabel   = mode === 'reactive' ? 'Rx' : mode === 'calc' ? 'Calc' : 'Rndm';
  const canUseRandom = mode !== undefined && onModeChange && randomizersData;

  return (
    <div className="d-flex flex-column align-items-start" style={{ flexShrink: 0 }}>
      {p.description ? (
        <span style={{ fontSize: '0.6rem', color: 'rgba(0,0,0,0.47)', lineHeight: 1, marginBottom: '2px' }}>
          <TooltipLabel text={label} description={p.description} />
        </span>
      ) : (
        <span style={{ fontSize: '0.6rem', color: 'rgba(0,0,0,0.47)', lineHeight: 1, marginBottom: '2px' }}>{label}</span>
      )}

      {isNonStatic ? (
        <>
          <div className="d-flex align-items-center gap-1 border rounded px-1"
            style={{ background: '#fff', minHeight: '1.6rem', fontSize: '0.72rem', fontFamily: 'monospace', cursor: 'pointer' }}
            onClick={() => setModalShow(true)}>
            <span style={{ color: pillColor }}>{pillLabel}</span>
            <Tip content={<TipText title="Use a fixed value">Drops the binding and keeps a plain value.</TipText>}><button onMouseDown={e => { e.preventDefault(); e.stopPropagation(); onModeChange?.('static'); }}
              style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'rgba(0,0,0,0.47)', fontSize: '0.7rem', lineHeight: 1, marginLeft: '2px' }}>
              ×
            </button></Tip>
          </div>
          {randomizersData && (
            <ParamEditorModal
              show={modalShow}
              onHide={() => setModalShow(false)}
              onCommit={v => { onModeChange?.(isCalculationValue(v) ? 'calc' : isRandomizerValue(v) ? 'random' : 'reactive', v as OpParamValue); }}
              value={value}
              initialTab={mode === 'random' ? 'rand' : mode === 'reactive' ? 'reactive' : 'calc'}
              randomizersData={randomizersData}
              paramName={p.name}
              moduleName={moduleName}
            />
          )}
        </>
      ) : (
        <div ref={canUseRandom ? containerRef : undefined}
          style={{ position: 'relative' }}
          onFocus={canUseRandom ? () => setFocused(true) : undefined}>
          {staticInput()}
          {canUseRandom && focused && (
            <div style={{
              position: 'absolute', left: 0, right: 0, zIndex: 1050,
              background: 'white', border: '1px solid #dee2e6', borderRadius: '4px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.15)', marginTop: '2px',
            }}>
              {Object.keys(randomizersData!).length > 0 && (
                <button
                  onMouseDown={e => { e.preventDefault(); onModeChange!('random'); setFocused(false); setModalShow(true); }}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '4px 8px', background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.73rem', color: '#7c3aed' }}>
                  Rndm
                </button>
              )}
              <button
                onMouseDown={e => { e.preventDefault(); onModeChange!('reactive'); setFocused(false); setModalShow(true); }}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '4px 8px', background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.73rem', color: '#0f766e' }}>
                Reactive
              </button>
              <button
                onMouseDown={e => { e.preventDefault(); onModeChange!('calc'); setFocused(false); setModalShow(true); }}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '4px 8px', background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.73rem', color: '#b45309' }}>
                Calc
              </button>
            </div>
          )}
          {canUseRandom && modalShow && (
            <ParamEditorModal
              show={modalShow}
              onHide={() => setModalShow(false)}
              onCommit={v => { onModeChange?.(isCalculationValue(v) ? 'calc' : isRandomizerValue(v) ? 'random' : 'reactive', v as OpParamValue); }}
              value={value}
              randomizersData={randomizersData!}
              paramName={p.name}
              moduleName={moduleName}
            />
          )}
        </div>
      )}
    </div>
  );
}
