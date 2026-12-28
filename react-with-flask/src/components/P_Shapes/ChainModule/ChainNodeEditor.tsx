import React from 'react';
import { GlassButton } from '../GlassForm/GlassButton';
import { type ParamMode } from '../../../parameterHelpers';
import { type RandomizersData } from '../SmartShape/SmartShapeForm';
import { defaultReactiveValue, REACTIVE_REL_LABELS } from '../../../reactiveHelpers';
import { defaultCalculationValue } from '../../../calcHelpers';
import { ChainNode, ChainNodeOp, OpParamValue, RandomizerValue } from './chainTypes';
import { OPERATIONS } from './chainOperations';
import { DEPTH_COLORS, buildOpLabel, newChainNodeOp, isOptionalSecondary } from './chainNodeHelpers';
import { ShapeSelector } from './ShapeSelector';
import { OpSelector } from './OpSelector';
import { OpParamInput } from './OpParamInput';

// ---------------------------------------------------------------------------
// Shared props passed down through recursive ChainNodeEditor
// ---------------------------------------------------------------------------

export type SharedEditorProps = {
  shapeEntries: { id: string; label: string; shapeClass?: string; icon?: React.ReactNode }[];
  randomizersData: RandomizersData;
  selectedShapeIds: string[];
  onStartPicking: (onPicked: (id: string | null) => void) => void;
  onHoverShape: (id: string | null) => void;
};

// ---------------------------------------------------------------------------
// ChainNodeEditor — recursive component
// ---------------------------------------------------------------------------

export function ChainNodeEditor({ node, onUpdate, depth, shared, optional = false }: {
  node: ChainNode;
  /** The shape field may stay empty (the secondary input of a union: alone, it merges the shape's own parts). */
  optional?: boolean;
  onUpdate: (n: ChainNode) => void;
  depth: number;
  shared: SharedEditorProps;
}) {
  const updateOp = (id: string, patch: Partial<ChainNodeOp>) =>
    onUpdate({ ...node, ops: node.ops.map(op => op.id === id ? { ...op, ...patch } : op) });

  const removeOp = (id: string) =>
    onUpdate({ ...node, ops: node.ops.filter(op => op.id !== id) });

  const addOp = () =>
    onUpdate({ ...node, ops: [...node.ops, newChainNodeOp()] });

  const handleModeChange = (opId: string, paramName: string, newMode: ParamMode, pDefault: number | string | boolean, precommittedValue?: unknown) => {
    const op = node.ops.find(o => o.id === opId);
    if (!op) return;
    const newModes = { ...op.paramModes, [paramName]: newMode };
    const newParams = { ...op.params };
    if (newMode === 'random') {
      if (precommittedValue !== undefined) {
        newParams[paramName] = precommittedValue as OpParamValue;
      } else {
        const firstType = Object.keys(shared.randomizersData)[0];
        if (firstType) {
          const rparams = (shared.randomizersData[firstType] as { name: string; default: unknown }[]) ?? [];
          const init: RandomizerValue = { __type__: firstType };
          for (const rp of rparams) init[rp.name] = rp.default ?? null;
          newParams[paramName] = init;
        }
      }
    } else if (newMode === 'reactive') {
      newParams[paramName] = (precommittedValue ?? defaultReactiveValue(Object.keys(REACTIVE_REL_LABELS)[0])) as OpParamValue;
    } else if (newMode === 'calc') {
      newParams[paramName] = (precommittedValue ?? defaultCalculationValue()) as OpParamValue;
    } else {
      newParams[paramName] = pDefault;
    }
    updateOp(opId, { paramModes: newModes, params: newParams });
  };

  const borderColor = DEPTH_COLORS[depth % DEPTH_COLORS.length];

  return (
    <div
      style={depth > 0 ? { borderLeft: `2px solid ${borderColor}`, paddingLeft: '6px' } : undefined}
    >
      {/* Shape selector — red border when empty (required input) */}
      <div className="mb-1">
        <ShapeSelector
          value={node.shapes}
          onChange={shapes => onUpdate({ ...node, shapes })}
          shapeEntries={shared.shapeEntries}
          selectedShapeIds={shared.selectedShapeIds}
          onStartPicking={shared.onStartPicking}
          onHoverShape={shared.onHoverShape}
          isInvalid={!optional && node.shapes.length === 0}
        />
      </div>

      {/* Operations */}
      {node.ops.map(op => {
        const opDef = op.operation ? OPERATIONS.find(o => o.value === op.operation) ?? null : null;
        const isCombine = opDef?.group === 'combine';

        if (op.collapsed) {
          return (
            <div key={op.id} className="d-flex align-items-center gap-1 mb-1">
              <span style={{ color: 'rgba(0,0,0,0.33)', fontSize: '0.85rem' }}>→</span>
              <GlassButton variant="outline-secondary" size="sm"
                style={{ padding: '1px 5px', lineHeight: 1, fontSize: '0.65rem', flexShrink: 0 }}
                onClick={() => updateOp(op.id, { collapsed: false })}>▸</GlassButton>
              <code style={{ fontSize: '0.72rem', color: '#444', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {buildOpLabel(op)}
              </code>
              <GlassButton variant="outline-danger" size="sm"
                style={{ padding: '1px 5px', lineHeight: 1, fontSize: '0.7rem', flexShrink: 0 }}
                title="Remove operation" onClick={() => removeOp(op.id)}>×</GlassButton>
            </div>
          );
        }

        return (
          <div key={op.id} className="mb-2">
            {/* Op selector row + params */}
            <div className="d-flex align-items-start gap-1">
              <span style={{ color: 'rgba(0,0,0,0.33)', fontSize: '0.85rem', paddingTop: '5px' }}>→</span>
              <div className="d-flex flex-column gap-1" style={{ flex: 1, minWidth: 0 }}>
                <OpSelector
                  value={op.operation}
                  onChange={v => updateOp(op.id, { operation: v, params: {}, paramModes: {} })}
                />
                {opDef?.params && opDef.params.length > 0 && (
                  <div className="d-flex flex-wrap gap-2 pt-1">
                    {opDef.params.map(p => (
                      <OpParamInput key={p.name} p={p}
                        value={op.params[p.name]}
                        onChange={v => updateOp(op.id, { params: { ...op.params, [p.name]: v } })}
                        mode={opDef.group === 'edit' ? (op.paramModes?.[p.name] ?? 'static') : undefined}
                        onModeChange={opDef.group === 'edit' ? ((m, v) => handleModeChange(op.id, p.name, m, p.default, v)) : undefined}
                        randomizersData={opDef.group === 'edit' ? shared.randomizersData : undefined}
                        moduleName={opDef.label}
                        instanceId={op.id}
                      />
                    ))}
                  </div>
                )}
              </div>
              <GlassButton variant="outline-secondary" size="sm"
                style={{ padding: '1px 5px', lineHeight: 1, fontSize: '0.65rem', flexShrink: 0, marginTop: '1px' }}
                title="Collapse"
                onClick={() => updateOp(op.id, { collapsed: true })}>▾</GlassButton>
              <GlassButton variant="outline-danger" size="sm"
                style={{ padding: '1px 5px', lineHeight: 1, fontSize: '0.7rem', flexShrink: 0, marginTop: '1px' }}
                title="Remove operation" onClick={() => removeOp(op.id)}>×</GlassButton>
            </div>

            {/* Secondary input — recursive, only for combine ops */}
            {isCombine && (
              <div style={{ marginLeft: '1rem', display: 'flex', alignItems: 'flex-start', gap: '3px', marginTop: '4px' }}>
                <span style={{ color: '#bbb', fontSize: '1.1rem', lineHeight: '2rem', flexShrink: 0 }}>(</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <ChainNodeEditor
                    node={op.secondaryInput}
                    optional={isOptionalSecondary(op)}
                    onUpdate={newSec => updateOp(op.id, { secondaryInput: newSec })}
                    depth={depth + 1}
                    shared={shared}
                  />
                </div>
                <span style={{ color: '#bbb', fontSize: '1.1rem', lineHeight: '2rem', flexShrink: 0 }}>)</span>
              </div>
            )}
          </div>
        );
      })}

      {/* Add Op */}
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ color: 'rgba(0,0,0,0.33)', fontSize: '0.85rem' }}>→</span>
        <GlassButton variant="outline-secondary" size="sm" title="Add operation" hint="Adds a step that combines or edits the shapes above." onClick={addOp}
          style={{ fontSize: '0.72rem', padding: '1px 8px', lineHeight: 1.6 }}>
          + Op
        </GlassButton>
      </div>
    </div>
  );
}
