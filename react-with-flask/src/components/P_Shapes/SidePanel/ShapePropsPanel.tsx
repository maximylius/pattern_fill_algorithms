import { Tip, TipText } from '../../ui/Tooltip';
import { useState, useEffect, memo } from 'react';
import { Form, InputGroup } from 'react-bootstrap';
import { GlassButton } from '../GlassForm/GlassButton';
import { FaCopy, FaCut, FaCrosshairs } from 'react-icons/fa';
import { GiRollingDices } from 'react-icons/gi';
import SmartShapeForm, { type SmartShapesData, type RandomizersData, type ShapeParams, type OffsetMarker, type CutMarker, type RingMarker, type AddMarker } from '../SmartShape/SmartShapeForm';
import SavedPatternForm, { SAVED_PATTERN_SHAPE } from '../LatticePattern/SavedPatternForm';
import { normalizeLinePenOptions, type LinePenOptions, type LineStyleOptions } from '../utils/line-polygon';
import { JoystickSlider } from '../utils/JoystickSlider';
import { COLORMAPS } from '../utils/colormaps';
import type { Point, ShapeStyleOverride, ShapeGrouping, GroupColorRule, HierarchicalGroupColorRule } from '../../../types';
import { isRandomizerValue } from '../../../parameterHelpers';
import type { LayerOption } from '../../../reactiveHelpers';
import type { ImageLayerOption } from '../LatticePattern/CreatePatternPanel';
import { GroupColorRuleSection } from '../ParamValueEditors/GroupColorRuleSection';
import ColorPicker from '../InputFields/ColorPicker';
import { useEditorStore } from '../../../stores/editorStore';
import { channelIdsUsedByShape } from '../Channels/channelDependents';
import { KIND_COLOR } from '../Channels/ChannelsPanel';
import { ChannelsUsedSection } from './ChannelsUsedSection';
import { isRerollMeaningful } from './shapePropsHelpers';

// GroupColorBindingRow / GroupColorRuleSection now live in
// ParamValueEditors/GroupColorRuleSection.tsx -- shared with SmartShapeForm.tsx's pre-insert
// color configuration (see that file's own doc comment for why this was extracted).

type RotCenterMode = 'shape' | 'group' | 'origin' | 'custom' | 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';
type TransformOrigin = 'center' | 'centroid' | 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right' | 'custom';

interface ShapePropsPanelProps {
  selectedCount: number;
  onCopy: () => void;
  onCut: () => void;
  onRotate: (angleDeg: number) => void;
  onScale: (xfact: number, yfact: number, origin: TransformOrigin | [number, number]) => void;
  onSkew: (xs: number, ys: number, origin: TransformOrigin | [number, number]) => void;
  /** Mirror across an axis at `angleDeg` (90 = vertical) through the origin: 'center' (each shape), 'group' or a point. */
  onMirror: (angleDeg: number, origin: string | [number, number]) => void;
  onBuffer: (distance: number) => void;
  onSimplify: (tolerance: number) => void;
  onSkeleton: (kwargs: { progress: number; hole_bias: number; join_style: number; mitre_limit: number; resolution: number; simplify_tolerance: number; dist_factor: number }) => void;
  onRemoveCollinear: (kwargs: { tolerance: number }) => void;
  onDensifyPolygon: (kwargs: { points_per_segment: number }) => void;
  onDensifySmart: (kwargs: { iterations: number; curvature_influence: number; sharp_corner_threshold: number }) => void;
  hasSmartInSelection?: boolean;
  /** Combine Path's simpler alternative (ROADMAP): toggle selected polygon(s) <->
   *  Vector Path(s) in place. True when at least one selected shape is eligible (single-ring,
   *  hole-free dumb-shape or line-shape) -- see convertPathPolygonEligible's own comment in
   *  P_Shapes.tsx for exactly what's excluded and why. */
  canConvertPathPolygon?: boolean;
  /** Label direction for the button -- based on the FIRST selected shape's current isLine state,
   *  matching how the underlying conversion also keys off each shape's own current state (a
   *  mixed selection of polygons and paths all get flipped to their own opposite, this is purely
   *  a UI label hint). */
  convertPathPolygonToLine?: boolean;
  onConvertPathPolygon?: () => void;
  /** True when the single selected shape is eligible for "Convert to Smart Ngon" (ROADMAP) --
   *  a single-ring, hole-free, non-line dumb/simple shape. */
  canConvertToSmartNgon?: boolean;
  onConvertToSmartNgon?: () => void;
  rotCenterMode: RotCenterMode;
  setRotCenterMode: (mode: RotCenterMode) => void;
  customRotCenter: [number, number];
  setCustomRotCenter: (center: [number, number]) => void;
  pickingRotCenter: boolean;
  onStartPickCenter: () => void;
  onDeselect: () => void;
  selectedSmartOrigin?: { shapeName: string; args: Record<string, unknown>; presetId?: string };
  selectedLineOrigin?: { lineParams: Record<string, unknown>; skeleton?: { path: Point[]; timestamps: number[] } };
  /** Cheap live-preview while dragging a slider -- replots the shape, no undo entry. */
  onPreviewLineParams?: (params: LinePenOptions) => void;
  /** Commits the current drag session as a single undo entry, and applies the same
   *  buffer(0)/smoothing cleanup the original draw-a-line flow applies. Call on drag end. */
  onCommitLineParams?: (params: LinePenOptions) => void;
  onReroll?: () => void;
  /** Phase 4 (per-polygon color/optimization architecture) -- true when the single selected shape
   *  has `grouping` set (a group-capable-generator smart shape; grouping is present regardless of
   *  its `meld` setting since the design correction, post-Phase-4). Surfaces the "Explode" button
   *  alongside Re-roll. */
  canExplode?: boolean;
  onExplode?: () => void;
  /** Phase 5 (per-polygon color/optimization architecture) -- same gate as `canExplode`
   *  (single selection, `shapes[id].grouping` set): the shape's current grouping (for listing
   *  distinct group keys) plus its current color rule/resolved snapshot (if any), and a callback
   *  to persist an updated rule. Only Static (plain hex, no channel) is editable from this first
   *  UI slice -- the data model (`GroupColorRule`) supports any ChannelBinding kind already, a
   *  richer per-key channel picker is a follow-up. */
  selectedGrouping?: ShapeGrouping;
  selectedGroupColorRule?: HierarchicalGroupColorRule;
  onApplyGroupColorRule?: (rule: HierarchicalGroupColorRule) => void;
  /** Layer options for the per-group-key binding editor's Reactive channel picker (same shape
   *  `SmartShapeForm`/`ChannelParamEditorModal` already take) -- optional since Reactive supports
   *  non-layer `rel`s too (e.g. 'pixel'), so an empty/omitted list still leaves Reactive usable. */
  groupColorImageLayers?: ImageLayerOption[];
  groupColorShapeLayers?: LayerOption[];
  isTextShape?: boolean;
  onEditText?: () => void;
  /** True when the single selected shape's origin is a module (ShapeModule chain) — lets us
   *  surface a way back into the module editor, since bbox/rotate/skew handle drags on a module
   *  shape already chain their op onto the module definition (rebuildModuleShapeWithOp) but there
   *  was previously no way to reopen the chain editor to see/confirm that (selecting a module
   *  shape landed on this same generic props panel, same as a dumb shape). */
  isModuleShape?: boolean;
  onEditModule?: () => void;
  onUpdateSmartShape?: (polygons: number[][][][], dumb?: boolean, shapeName?: string, args?: Record<string, unknown>, grouping?: ShapeGrouping, groupColorRule?: GroupColorRule, resolvedColors?: Record<string, string>, presetId?: string, asCopy?: boolean) => void;
  onPreviewSmartUpdate?: (polygons: number[][][][], colors?: (string | undefined)[]) => void;
  preloadedShapesData?: SmartShapesData;
  preloadedRandomizersData?: RandomizersData;
  preloadedWiggleDefaults?: ShapeParams;
  /** Click-to-set-on-canvas for pivot/offset points (anchor, vanishing_point, concentric_offset,
   *  rotation_origin/scale_origin/skew_origin) -- ROADMAP: "the pivot point group is missing the
   *  pick option when adjusting an existing shape" was this prop simply never being threaded
   *  through to the "update" mode SmartShapeForm below (the "insert" mode one in P_Shapes.tsx
   *  already gets it). */
  onStartAnchorPick?: (callback: (x: number, y: number) => void) => void;
  onCancelAnchorPick?: () => void;
  /** The currently-selected shape's own committed `positionOffset` -- pure passthrough to the
   *  embedded SmartShapeForm below, which needs it to correct the anchor-pick click math for a
   *  shape whose on-screen position is translated away from its raw generation-space coordinates
   *  (see SmartShapeForm.tsx's own doc on this field / withMarkerPositionOffset). */
  positionOffset?: { x: number; y: number };
  onOffsetMarkersChange?: (markers: OffsetMarker[] | null) => void;
  onCutMarkersChange?: (markers: CutMarker[] | null) => void;
  onRingMarkersChange?: (markers: RingMarker[] | null) => void;
  onAddMarkersChange?: (markers: AddMarker[] | null) => void;
  /** Apply a Style-section patch to the current selection (ROADMAP 2.20). A key set to a value
   *  overrides that field on every selected shape; a key explicitly set to `undefined` clears the
   *  override for that field, letting it fall back to the layer default again. */
  onApplyStyle?: (patch: Partial<ShapeStyleOverride>) => void;
  /** ROADMAP 45: "apply to future dumb/smart/module shapes" -- called alongside `onApplyStyle`
   *  whenever one or more of the "apply to future" checkboxes below are checked, merging the same
   *  patch into that shape-class's persistent default (applied to every NEW shape of that class
   *  from then on, see `useCreateShapes.ts`). Selection-only edits (the checkboxes left unchecked,
   *  the default today) never call this. */
  onSetFutureStyleDefault?: (classes: Array<'dumb' | 'smart' | 'module'>, patch: Partial<ShapeStyleOverride>) => void;
  /** Current style override of the selected shape -- only populated for a single-shape selection
   *  (multi-selection shows blank fields, matching how Rotate/Scale/etc. don't preload either). */
  selectedStyleOverride?: ShapeStyleOverride;
  /** ROADMAP "Background Element" -- toggles `isBackground` on every selected shape (makes them
   *  non-interactable: click/hover on the canvas passes through them). `isBackgroundChecked` is
   *  only meaningful/shown when at least one shape is selected; mixed selections show unchecked
   *  (same "don't preload for multi-selection" convention as the style override above). */
  isBackgroundChecked?: boolean;
  onToggleBackground?: (checked: boolean) => void;
  /** ROADMAP: "each shape shall keep track of its creation date and last modified date" -- only
   *  populated for a single-shape selection, same "don't preload for multi-selection" convention
   *  as selectedStyleOverride above. `updatedAt` isn't tracked on every possible edit yet (see
   *  ShapeRecord's own doc comment in types.ts) -- absent/undefined just means "not yet touched
   *  by one of the currently-instrumented commit points," not "never modified." */
  selectedCreatedAt?: string;
  selectedUpdatedAt?: string;
}

function ShapePropsPanel({
  selectedCount,
  onCopy,
  onCut,
  onRotate,
  onScale,
  onSkew,
  onMirror,
  onBuffer,
  onSimplify,
  onSkeleton,
  onRemoveCollinear,
  onDensifyPolygon,
  onDensifySmart,
  hasSmartInSelection,
  canConvertPathPolygon,
  convertPathPolygonToLine,
  onConvertPathPolygon,
  canConvertToSmartNgon,
  onConvertToSmartNgon,
  rotCenterMode,
  setRotCenterMode,
  customRotCenter,
  setCustomRotCenter,
  pickingRotCenter,
  onStartPickCenter,
  onDeselect,
  selectedSmartOrigin,
  selectedLineOrigin,
  onPreviewLineParams,
  onCommitLineParams,
  onReroll,
  canExplode,
  onExplode,
  selectedGrouping,
  selectedGroupColorRule,
  onApplyGroupColorRule,
  groupColorImageLayers,
  groupColorShapeLayers,
  isTextShape,
  onEditText,
  isModuleShape,
  onEditModule,
  onUpdateSmartShape,
  onPreviewSmartUpdate,
  preloadedShapesData,
  preloadedRandomizersData,
  preloadedWiggleDefaults,
  onStartAnchorPick,
  onCancelAnchorPick,
  positionOffset,
  onOffsetMarkersChange,
  onCutMarkersChange,
  onRingMarkersChange,
  onAddMarkersChange,
  onApplyStyle,
  onSetFutureStyleDefault,
  selectedStyleOverride,
  isBackgroundChecked,
  onToggleBackground,
  selectedCreatedAt,
  selectedUpdatedAt,
}: ShapePropsPanelProps) {
  const [styleExpanded, setStyleExpanded] = useState(false);
  // ROADMAP 45: "apply to future dumb/smart/module shapes" checkboxes -- unchecked (selection-
  // only, current/default behavior) unless the user explicitly opts in.
  const [applyFutureDumb, setApplyFutureDumb] = useState(false);
  const [applyFutureSmart, setApplyFutureSmart] = useState(false);
  const [applyFutureModule, setApplyFutureModule] = useState(false);
  const [editSmartExpanded, setEditSmartExpanded] = useState(false);
  const [editLineExpanded, setEditLineExpanded] = useState(false);
  const [lineDraft, setLineDraft] = useState<LinePenOptions | null>(null);
  useEffect(() => {
    setLineDraft(selectedLineOrigin ? normalizeLinePenOptions(selectedLineOrigin.lineParams) : null);
    // Auto-expand on selecting a draw-line shape (roadmap: "when selecting a draw-line it shall
    // open the props panel and by default have the line section expanded"). Keyed on
    // selectedLineOrigin?.skeleton, not the whole selectedLineOrigin object -- the parent builds
    // that object fresh via an inline IIFE every render, so depending on it directly would
    // re-force this open on every unrelated re-render, fighting a manual collapse; .skeleton is
    // already used as the stable "did the actual line selection change" signal just above.
    if (selectedLineOrigin) setEditLineExpanded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLineOrigin?.skeleton]);
  useEffect(() => {
    // Same idea for smart shapes/modules (roadmap: "same with smart shapes and modules") --
    // shapeName is the closest stable-ish identity signal available (no shape id prop is passed
    // down to this component); re-selecting a different shape of the identical type won't
    // re-trigger this, an accepted minor gap given no id is available to compare instead.
    if (selectedSmartOrigin) setEditSmartExpanded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSmartOrigin?.shapeName]);
  const [rotateAngle, setRotateAngle] = useState(45);
  const [scaleX, setScaleX] = useState(1);
  const [scaleY, setScaleY] = useState(1);
  const [skewX, setSkewX] = useState(0);
  const [skewY, setSkewY] = useState(0);
  const [scaleOrigin, setScaleOrigin] = useState<TransformOrigin>('center');
  const [skewOrigin, setSkewOrigin] = useState<TransformOrigin>('center');
  const [mirrorAngle, setMirrorAngle] = useState(90);
  const [mirrorOrigin, setMirrorOrigin] = useState<'center' | 'group' | 'custom'>('center');
  const [bufferDist, setBufferDist] = useState(10);
  const [simplifyTol, setSimplifyTol] = useState(5);
  const [shapeModExpanded, setShapeModExpanded] = useState(false);
  const [colorExpanded, setColorExpanded] = useState(false);
  const [skelProgress, setSkelProgress] = useState(0.01);
  const [skelHoleBias, setSkelHoleBias] = useState(1.0);
  const [skelJoinStyle, setSkelJoinStyle] = useState(2);
  const [skelMitreLimit, setSkelMitreLimit] = useState(5.0);
  const [skelResolution, setSkelResolution] = useState(16);
  const [skelSimplifyTol, setSkelSimplifyTol] = useState(0.001);
  const [skelDistFactor, setSkelDistFactor] = useState(0.9999);
  const [rcpTolerance, setRcpTolerance] = useState(1e-9);
  const [dpPPS, setDpPPS] = useState(1);
  const [dsIterations, setDsIterations] = useState(3);
  const [dsCurvature, setDsCurvature] = useState(0.5);
  const [dsThreshold, setDsThreshold] = useState(45.0);

  const labelStyle = { width: '4.5rem', flexShrink: 0, color: 'rgba(0,0,0,0.67)', fontSize: '0.78rem' } as const;
  const applyBtn = (onClick: () => void) => (
    <GlassButton size="sm" variant="outline-primary" onClick={onClick}
      style={{ flexShrink: 0, fontSize: '0.72rem', padding: '1px 6px', lineHeight: 1.6 }}>
      Apply
    </GlassButton>
  );

  return (
    <>
      {/* Header */}
      <div className="d-flex justify-content-between align-items-center mb-2">
        <div className="d-flex gap-1">
          <GlassButton variant="outline-secondary" size="sm" onClick={onCopy}
            title="Copy (Ctrl/Cmd+C)" style={{ padding: '2px 7px' }}>
            <FaCopy style={{ fontSize: '0.8rem' }} />
          </GlassButton>
          <GlassButton variant="outline-secondary" size="sm" onClick={onCut}
            title="Cut (Ctrl/Cmd+X)" style={{ padding: '2px 7px' }}>
            <FaCut style={{ fontSize: '0.8rem' }} />
          </GlassButton>
        </div>
      </div>

      {selectedSmartOrigin && (() => {
        const rerollMeaningful = isRerollMeaningful(selectedSmartOrigin.args);
        const seeded = selectedSmartOrigin.args.seed !== null && selectedSmartOrigin.args.seed !== undefined;
        return (
      <div className="d-flex align-items-center gap-1 mb-2 pb-2 border-bottom">
        <GiRollingDices style={{ color: 'rgba(0,0,0,0.47)', fontSize: '1rem', flexShrink: 0 }} />
        <span style={{ flex: 1, fontSize: '0.72rem', color: 'rgba(0,0,0,0.67)' }}>
          <span style={{ fontWeight: 600 }}>{selectedSmartOrigin.shapeName}</span>
        </span>
        <GlassButton size="sm" variant="outline-primary" onClick={onReroll} disabled={!rerollMeaningful}
          style={{ fontSize: '0.72rem', padding: '1px 8px', lineHeight: 1.6, flexShrink: 0 }}
          title={seeded
            ? 'A seed is set — re-roll would reproduce the exact same result, so it\'s disabled'
            : rerollMeaningful ? 'Re-generate with new random values' : 'No randomizer/wiggle values to re-roll'}>
          <GiRollingDices style={{ marginRight: '3px' }} />Re-roll
        </GlassButton>
        {canExplode && (
          <GlassButton size="sm" variant="outline-secondary" onClick={onExplode}
            style={{ fontSize: '0.72rem', padding: '1px 8px', lineHeight: 1.6, flexShrink: 0 }}
            title="Split this shape's structural parts into separate leaf shapes, one per group (Phase 4: per-polygon color/optimization architecture)">
            Explode
          </GlassButton>
        )}
      </div>
        );
      })()}
      {/* More — collapsible */}
      <div className="border-top mt-1">
        <div className="d-flex align-items-center gap-1 pt-1" style={{ cursor: 'pointer' }}
          onClick={() => setShapeModExpanded(x => !x)}>
          <Tip side="top" content={<TipText title="Shape modifications">Rotate, scale, skew, buffer, simplify and other operations on the selection.</TipText>}><span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.6)', fontWeight: 600 }}>{shapeModExpanded ? 'Hide' : 'Show'} Shape Modifications</span></Tip>
          <span style={{ fontSize: '0.7rem', color: 'rgba(0,0,0,0.33)', marginLeft: 'auto' }}>{shapeModExpanded ? '−' : '+'}</span>
        </div>
        {shapeModExpanded && (
          
          <>
            {/* Rotate/Scale/Skew/Buffer — raw geometry transforms via backend ops, redundant with (and
                not synced to) a smart shape's own Transform section args, which regenerates the shape
                from scratch with the new rotation/scale_x/scale_y/skew_x/skew_y/buffer values instead
                of just mutating rendered geometry. Hidden entirely when a single smart shape is
                selected, per feedback ("we dont need any of this though") — still shown for dumb
                shapes and multi-selections, where there's no args-based equivalent. */}
            {!selectedSmartOrigin && (<>
            {/* Rotate */}
            <div className="d-flex align-items-center gap-1 mb-1">
              <span style={labelStyle}>Rotate</span>
              <InputGroup size="sm" style={{ flex: 1 }}>
                <Form.Control type="number" value={rotateAngle} step="1"
                  onChange={e => setRotateAngle(parseFloat(e.target.value) || 0)}
                  style={{ fontSize: '0.75rem' }} />
                <InputGroup.Text style={{ fontSize: '0.7rem' }}>°</InputGroup.Text>
              </InputGroup>
              <Form.Select size="sm" value={rotCenterMode} onChange={e => setRotCenterMode(e.target.value as RotCenterMode)}
                style={{ fontSize: '0.72rem', width: '3.5rem', flexShrink: 0, minWidth: 0 }}>
                <option value="shape">Centroid</option>
                {selectedCount > 1 && <option value="group">Group ctr</option>}
                <option value="origin">Origin</option>
                <option value="custom">Custom</option>
                <option value="bottom-left">Bot-L</option>
                <option value="bottom-right">Bot-R</option>
                <option value="top-left">Top-L</option>
                <option value="top-right">Top-R</option>
              </Form.Select>
              {applyBtn(() => onRotate(rotateAngle))}
            </div>
            {rotCenterMode === 'custom' && (
              <div className="d-flex align-items-center gap-1 mb-1 ms-1">
                <span style={{ ...labelStyle, width: '3rem', fontSize: '0.7rem', color: 'rgba(0,0,0,0.47)' }}>Center</span>
                <InputGroup size="sm" style={{ flex: 1 }}>
                  <InputGroup.Text style={{ fontSize: '0.65rem', padding: '1px 4px' }}>x</InputGroup.Text>
                  <Form.Control type="number" value={customRotCenter[0]} step="any"
                    onChange={e => setCustomRotCenter([parseFloat(e.target.value) || 0, customRotCenter[1]])}
                    style={{ fontSize: '0.75rem' }} />
                </InputGroup>
                <InputGroup size="sm" style={{ flex: 1 }}>
                  <InputGroup.Text style={{ fontSize: '0.65rem', padding: '1px 4px' }}>y</InputGroup.Text>
                  <Form.Control type="number" value={customRotCenter[1]} step="any"
                    onChange={e => setCustomRotCenter([customRotCenter[0], parseFloat(e.target.value) || 0])}
                    style={{ fontSize: '0.75rem' }} />
                </InputGroup>
                <GlassButton size="sm" variant={pickingRotCenter ? 'primary' : 'outline-secondary'}
                  onClick={onStartPickCenter} title="Click a point on the canvas"
                  style={{ flexShrink: 0, padding: '1px 6px' }}>
                  <FaCrosshairs style={{ fontSize: '0.8rem' }} />
                </GlassButton>
              </div>
            )}

            {/* Scale */}
            <div className="d-flex align-items-center gap-1 mb-1">
              <span style={labelStyle}>Scale</span>
              <div className="d-flex gap-1" style={{ flex: 1 }}>
                <InputGroup size="sm">
                  <InputGroup.Text style={{ fontSize: '0.65rem', padding: '1px 4px' }}>x</InputGroup.Text>
                  <Form.Control type="number" value={scaleX} step="0.1"
                    onChange={e => setScaleX(parseFloat(e.target.value) || 1)}
                    style={{ fontSize: '0.75rem' }} />
                </InputGroup>
                <InputGroup size="sm">
                  <InputGroup.Text style={{ fontSize: '0.65rem', padding: '1px 4px' }}>y</InputGroup.Text>
                  <Form.Control type="number" value={scaleY} step="0.1"
                    onChange={e => setScaleY(parseFloat(e.target.value) || 1)}
                    style={{ fontSize: '0.75rem' }} />
                </InputGroup>
              </div>
              <Form.Select size="sm" value={scaleOrigin} onChange={e => setScaleOrigin(e.target.value as TransformOrigin)}
                style={{ fontSize: '0.72rem', width: '3.5rem', flexShrink: 0, minWidth: 0 }}>
                <option value="center">Center</option>
                <option value="centroid">Centroid</option>
                <option value="custom">Custom</option>
                <option value="bottom-left">Bot-L</option>
                <option value="bottom-right">Bot-R</option>
                <option value="top-left">Top-L</option>
                <option value="top-right">Top-R</option>
              </Form.Select>
              {applyBtn(() => onScale(scaleX, scaleY, scaleOrigin === 'custom' ? customRotCenter : scaleOrigin))}
            </div>
            {scaleOrigin === 'custom' && (
              <div className="d-flex align-items-center gap-1 mb-1 ms-1">
                <span style={{ ...labelStyle, width: '3rem', fontSize: '0.7rem', color: 'rgba(0,0,0,0.47)' }}>Center</span>
                <InputGroup size="sm" style={{ flex: 1 }}>
                  <InputGroup.Text style={{ fontSize: '0.65rem', padding: '1px 4px' }}>x</InputGroup.Text>
                  <Form.Control type="number" value={customRotCenter[0]} step="any"
                    onChange={e => setCustomRotCenter([parseFloat(e.target.value) || 0, customRotCenter[1]])}
                    style={{ fontSize: '0.75rem' }} />
                </InputGroup>
                <InputGroup size="sm" style={{ flex: 1 }}>
                  <InputGroup.Text style={{ fontSize: '0.65rem', padding: '1px 4px' }}>y</InputGroup.Text>
                  <Form.Control type="number" value={customRotCenter[1]} step="any"
                    onChange={e => setCustomRotCenter([customRotCenter[0], parseFloat(e.target.value) || 0])}
                    style={{ fontSize: '0.75rem' }} />
                </InputGroup>
                <GlassButton size="sm" variant={pickingRotCenter ? 'primary' : 'outline-secondary'}
                  onClick={onStartPickCenter} title="Click a point on the canvas"
                  style={{ flexShrink: 0, padding: '1px 6px' }}>
                  <FaCrosshairs style={{ fontSize: '0.8rem' }} />
                </GlassButton>
              </div>
            )}

            {/* Skew */}
            <div className="d-flex align-items-center gap-1 mb-1">
              <span style={labelStyle}>Skew</span>
              <div className="d-flex gap-1" style={{ flex: 1 }}>
                <InputGroup size="sm">
                  <InputGroup.Text style={{ fontSize: '0.65rem', padding: '1px 4px' }}>x</InputGroup.Text>
                  <Form.Control type="number" value={skewX} step="1"
                    onChange={e => setSkewX(parseFloat(e.target.value) || 0)}
                    style={{ fontSize: '0.75rem' }} />
                  <InputGroup.Text style={{ fontSize: '0.7rem' }}>°</InputGroup.Text>
                </InputGroup>
                <InputGroup size="sm">
                  <InputGroup.Text style={{ fontSize: '0.65rem', padding: '1px 4px' }}>y</InputGroup.Text>
                  <Form.Control type="number" value={skewY} step="1"
                    onChange={e => setSkewY(parseFloat(e.target.value) || 0)}
                    style={{ fontSize: '0.75rem' }} />
                  <InputGroup.Text style={{ fontSize: '0.7rem' }}>°</InputGroup.Text>
                </InputGroup>
              </div>
              <Form.Select size="sm" value={skewOrigin} onChange={e => setSkewOrigin(e.target.value as TransformOrigin)}
                style={{ fontSize: '0.72rem', width: '3.5rem', flexShrink: 0, minWidth: 0 }}>
                <option value="center">Center</option>
                <option value="centroid">Centroid</option>
                <option value="custom">Custom</option>
                <option value="bottom-left">Bot-L</option>
                <option value="bottom-right">Bot-R</option>
                <option value="top-left">Top-L</option>
                <option value="top-right">Top-R</option>
              </Form.Select>
              {applyBtn(() => onSkew(skewX, skewY, skewOrigin === 'custom' ? customRotCenter : skewOrigin))}
            </div>
            {skewOrigin === 'custom' && (
              <div className="d-flex align-items-center gap-1 mb-1 ms-1">
                <span style={{ ...labelStyle, width: '3rem', fontSize: '0.7rem', color: 'rgba(0,0,0,0.47)' }}>Center</span>
                <InputGroup size="sm" style={{ flex: 1 }}>
                  <InputGroup.Text style={{ fontSize: '0.65rem', padding: '1px 4px' }}>x</InputGroup.Text>
                  <Form.Control type="number" value={customRotCenter[0]} step="any"
                    onChange={e => setCustomRotCenter([parseFloat(e.target.value) || 0, customRotCenter[1]])}
                    style={{ fontSize: '0.75rem' }} />
                </InputGroup>
                <InputGroup size="sm" style={{ flex: 1 }}>
                  <InputGroup.Text style={{ fontSize: '0.65rem', padding: '1px 4px' }}>y</InputGroup.Text>
                  <Form.Control type="number" value={customRotCenter[1]} step="any"
                    onChange={e => setCustomRotCenter([customRotCenter[0], parseFloat(e.target.value) || 0])}
                    style={{ fontSize: '0.75rem' }} />
                </InputGroup>
                <GlassButton size="sm" variant={pickingRotCenter ? 'primary' : 'outline-secondary'}
                  onClick={onStartPickCenter} title="Click a point on the canvas"
                  style={{ flexShrink: 0, padding: '1px 6px' }}>
                  <FaCrosshairs style={{ fontSize: '0.8rem' }} />
                </GlassButton>
              </div>
            )}

            {/* Mirror: across an axis at an angle (90 = vertical axis, a left-right flip; 0 = horizontal axis). */}
            <div className="d-flex align-items-center gap-1 mb-1">
              <span style={labelStyle}>Mirror</span>
              <InputGroup size="sm" style={{ flex: 1 }}>
                <InputGroup.Text style={{ fontSize: '0.65rem', padding: '1px 4px' }} title="Angle of the mirror axis from the x axis: 90 is vertical (left-right flip), 0 horizontal (up-down flip)">axis</InputGroup.Text>
                <Form.Control type="number" value={mirrorAngle} step="1"
                  onChange={e => setMirrorAngle(parseFloat(e.target.value) || 0)}
                  style={{ fontSize: '0.75rem' }} />
                <InputGroup.Text style={{ fontSize: '0.7rem' }}>°</InputGroup.Text>
              </InputGroup>
              <Form.Select size="sm" value={mirrorOrigin} onChange={e => setMirrorOrigin(e.target.value as 'center' | 'group' | 'custom')}
                style={{ fontSize: '0.72rem', width: '3.5rem', flexShrink: 0, minWidth: 0 }}>
                <option value="center">Center</option>
                {selectedCount > 1 && <option value="group">Group ctr</option>}
                <option value="custom">Custom</option>
              </Form.Select>
              {applyBtn(() => onMirror(mirrorAngle, mirrorOrigin === 'custom' ? customRotCenter : mirrorOrigin))}
            </div>
            {mirrorOrigin === 'custom' && (
              <div className="d-flex align-items-center gap-1 mb-1 ms-1">
                <span style={{ ...labelStyle, width: '3rem', fontSize: '0.7rem', color: 'rgba(0,0,0,0.47)' }}>Through</span>
                <InputGroup size="sm" style={{ flex: 1 }}>
                  <InputGroup.Text style={{ fontSize: '0.65rem', padding: '1px 4px' }}>x</InputGroup.Text>
                  <Form.Control type="number" value={customRotCenter[0]} step="any"
                    onChange={e => setCustomRotCenter([parseFloat(e.target.value) || 0, customRotCenter[1]])}
                    style={{ fontSize: '0.75rem' }} />
                </InputGroup>
                <InputGroup size="sm" style={{ flex: 1 }}>
                  <InputGroup.Text style={{ fontSize: '0.65rem', padding: '1px 4px' }}>y</InputGroup.Text>
                  <Form.Control type="number" value={customRotCenter[1]} step="any"
                    onChange={e => setCustomRotCenter([customRotCenter[0], parseFloat(e.target.value) || 0])}
                    style={{ fontSize: '0.75rem' }} />
                </InputGroup>
              </div>
            )}

            {/* Buffer */}
            <div className="d-flex align-items-center gap-1 mb-1">
              <span style={labelStyle}>Buffer</span>
              <InputGroup size="sm" style={{ flex: 1 }}>
                <Form.Control type="number" value={bufferDist} step="any"
                  onChange={e => setBufferDist(parseFloat(e.target.value) || 0)}
                  style={{ fontSize: '0.75rem' }} />
              </InputGroup>
              {applyBtn(() => onBuffer(bufferDist))}
            </div>
            </>)}


            {/* Simplify */}
            <div className="d-flex align-items-center gap-1 mb-2">
              <span style={{ ...labelStyle, fontSize: '0.7rem' }}>Simplify</span>
              <InputGroup size="sm" style={{ flex: 1 }}>
                <Form.Control type="number" value={simplifyTol} step="any" min="0"
                  onChange={e => setSimplifyTol(parseFloat(e.target.value) || 0)}
                  style={{ fontSize: '0.75rem' }} />
              </InputGroup>
              {applyBtn(() => onSimplify(simplifyTol))}
            </div>
            <div className="mb-1 pt-1"><span style={{ ...labelStyle, fontSize: '0.7rem', fontWeight: 600 }}>Skeleton</span></div>
            {/* Row 1: progress, hole_bias, join_style */}
            <div className="d-flex align-items-center gap-1 mb-1">
              <InputGroup size="sm" style={{ flex: 1 }}>
                <InputGroup.Text style={{ fontSize: '0.6rem', padding: '1px 3px' }} title="progress (0–1)">prog</InputGroup.Text>
                <Form.Control type="number" value={skelProgress} step="0.01" min="0.001" max="0.999"
                  onChange={e => setSkelProgress(parseFloat(e.target.value) || 0.01)}
                  style={{ fontSize: '0.72rem' }} />
              </InputGroup>
              <InputGroup size="sm" style={{ flex: 1 }}>
                <InputGroup.Text style={{ fontSize: '0.6rem', padding: '1px 3px' }} title="hole_bias">hole</InputGroup.Text>
                <Form.Control type="number" value={skelHoleBias} step="0.1" min="0"
                  onChange={e => setSkelHoleBias(parseFloat(e.target.value) || 1)}
                  style={{ fontSize: '0.72rem' }} />
              </InputGroup>
              <InputGroup size="sm" style={{ flex: 1 }}>
                <InputGroup.Text style={{ fontSize: '0.6rem', padding: '1px 3px' }} title="join_style (1=round 2=mitre 3=bevel)">join</InputGroup.Text>
                <Form.Control type="number" value={skelJoinStyle} step="1" min="1" max="3"
                  onChange={e => setSkelJoinStyle(parseInt(e.target.value) || 2)}
                  style={{ fontSize: '0.72rem' }} />
              </InputGroup>
            </div>
            {/* Row 2: mitre_limit, resolution, simplify_tolerance, dist_factor */}
            <div className="d-flex align-items-center gap-1 mb-1">
              <InputGroup size="sm" style={{ flex: 1 }}>
                <InputGroup.Text style={{ fontSize: '0.6rem', padding: '1px 3px' }} title="mitre_limit">mtre</InputGroup.Text>
                <Form.Control type="number" value={skelMitreLimit} step="0.5" min="1"
                  onChange={e => setSkelMitreLimit(parseFloat(e.target.value) || 5)}
                  style={{ fontSize: '0.72rem' }} />
              </InputGroup>
              <InputGroup size="sm" style={{ flex: 1 }}>
                <InputGroup.Text style={{ fontSize: '0.6rem', padding: '1px 3px' }} title="resolution">res</InputGroup.Text>
                <Form.Control type="number" value={skelResolution} step="4" min="4"
                  onChange={e => setSkelResolution(parseInt(e.target.value) || 16)}
                  style={{ fontSize: '0.72rem' }} />
              </InputGroup>
              <InputGroup size="sm" style={{ flex: 1 }}>
                <InputGroup.Text style={{ fontSize: '0.6rem', padding: '1px 3px' }} title="simplify_tolerance">simp</InputGroup.Text>
                <Form.Control type="number" value={skelSimplifyTol} step="0.001" min="0"
                  onChange={e => setSkelSimplifyTol(parseFloat(e.target.value) || 0.001)}
                  style={{ fontSize: '0.72rem' }} />
              </InputGroup>
              <InputGroup size="sm" style={{ flex: 1 }}>
                <InputGroup.Text style={{ fontSize: '0.6rem', padding: '1px 3px' }} title="dist_factor">dist</InputGroup.Text>
                <Form.Control type="number" value={skelDistFactor} step="0.001" min="0.5" max="1"
                  onChange={e => setSkelDistFactor(parseFloat(e.target.value) || 0.9999)}
                  style={{ fontSize: '0.72rem' }} />
              </InputGroup>
            </div>
            <div className="mb-1">
              <GlassButton size="sm" variant="outline-primary"
                onClick={() => onSkeleton({ progress: skelProgress, hole_bias: skelHoleBias, join_style: skelJoinStyle, mitre_limit: skelMitreLimit, resolution: skelResolution, simplify_tolerance: skelSimplifyTol, dist_factor: skelDistFactor })}
                style={{ fontSize: '0.72rem', padding: '1px 6px', lineHeight: 1.6 }}>
                Add skeleton
              </GlassButton>
            </div>

            {/* remove_collinear_points */}
            <div className="d-flex align-items-center gap-1 mb-1 border-top pt-1">
              <span style={{ ...labelStyle, fontSize: '0.7rem' }}>Rm. collinear</span>
              <InputGroup size="sm" style={{ flex: 1 }}>
                <InputGroup.Text style={{ fontSize: '0.6rem', padding: '1px 3px' }} title="tolerance">tol</InputGroup.Text>
                <Form.Control type="number" value={rcpTolerance} step="1e-9" min="0"
                  onChange={e => setRcpTolerance(parseFloat(e.target.value) || 1e-9)}
                  style={{ fontSize: '0.72rem' }} />
              </InputGroup>
              {applyBtn(() => onRemoveCollinear({ tolerance: rcpTolerance }))}
            </div>
            {/* densify_polygon */}
            <div className="d-flex align-items-center gap-1 mb-1">
              <span style={{ ...labelStyle, fontSize: '0.7rem' }}>Densify</span>
              <InputGroup size="sm" style={{ flex: 1 }}>
                <InputGroup.Text style={{ fontSize: '0.6rem', padding: '1px 3px' }} title="points_per_segment">pts</InputGroup.Text>
                <Form.Control type="number" value={dpPPS} step="1" min="1"
                  onChange={e => setDpPPS(parseInt(e.target.value) || 1)}
                  style={{ fontSize: '0.72rem' }} />
              </InputGroup>
              {applyBtn(() => onDensifyPolygon({ points_per_segment: dpPPS }))}
            </div>
            {/* densify_smart */}
            <div className="d-flex align-items-center gap-1 mb-1">
              <span style={{ ...labelStyle, fontSize: '0.7rem' }}>Densify smart</span>
              <div className="d-flex gap-1 flex-wrap" style={{ flex: 1 }}>
                <InputGroup size="sm" style={{ flex: 1, minWidth: '3.5rem' }}>
                  <InputGroup.Text style={{ fontSize: '0.6rem', padding: '1px 3px' }} title="iterations">iter</InputGroup.Text>
                  <Form.Control type="number" value={dsIterations} step="1" min="1"
                    onChange={e => setDsIterations(parseInt(e.target.value) || 3)}
                    style={{ fontSize: '0.72rem' }} />
                </InputGroup>
                <InputGroup size="sm" style={{ flex: 1, minWidth: '3.5rem' }}>
                  <InputGroup.Text style={{ fontSize: '0.6rem', padding: '1px 3px' }} title="curvature_influence (0–1)">curv</InputGroup.Text>
                  <Form.Control type="number" value={dsCurvature} step="0.1" min="0" max="1"
                    onChange={e => setDsCurvature(parseFloat(e.target.value) || 0.5)}
                    style={{ fontSize: '0.72rem' }} />
                </InputGroup>
                <InputGroup size="sm" style={{ flex: 1, minWidth: '3.5rem' }}>
                  <InputGroup.Text style={{ fontSize: '0.6rem', padding: '1px 3px' }} title="sharp_corner_threshold (°)">thr</InputGroup.Text>
                  <Form.Control type="number" value={dsThreshold} step="5" min="0" max="180"
                    onChange={e => setDsThreshold(parseFloat(e.target.value) || 45)}
                    style={{ fontSize: '0.72rem' }} />
                </InputGroup>
              </div>
              {applyBtn(() => onDensifySmart({ iterations: dsIterations, curvature_influence: dsCurvature, sharp_corner_threshold: dsThreshold }))}
            </div>
          </>
        )}
      </div>
      
      {/* Ungrouped-shape color fix: the color section only needs SOME grouping to key off (real
          or the implicit single-group fallback), not real structural grouping like Explode does —
          decoupled from `canExplode` so a plain/ungrouped shape still gets live channel-driven
          color, per types.ts's `IMPLICIT_SINGLE_GROUP`/`getEffectiveGrouping`. */}
      <div className="border-top mt-1">
        <div className="d-flex align-items-center gap-1 pt-1" style={{ cursor: 'pointer' }}
          onClick={() => setColorExpanded(x => !x)}>
          <Tip side="top" content={<TipText title="Color settings">Fill and border colour of the selection.</TipText>}><span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.6)', fontWeight: 600 }}>{colorExpanded ? 'Hide' : 'Show'} Color Settings</span></Tip>
          <span style={{ fontSize: '0.7rem', color: 'rgba(0,0,0,0.33)', marginLeft: 'auto' }}>{colorExpanded ? '−' : '+'}</span>
        </div>
        {colorExpanded && selectedGrouping && onApplyGroupColorRule && (
          <GroupColorRuleSection
            grouping={selectedGrouping}
            rule={selectedGroupColorRule}
            onApply={onApplyGroupColorRule}
            randomizersData={preloadedRandomizersData}
            imageLayers={groupColorImageLayers}
            shapeLayers={groupColorShapeLayers}
          />
        )}
      </div>
      
      {selectedSmartOrigin && <ChannelsUsedSection origin={selectedSmartOrigin} />}
      
      {/* Style — collapsible, whenever at least one shape is selected (ROADMAP 2.20). Explicit
          override wins; a field left unset falls through to the layer's default CSS-variable
          color, applied via applyShapeStyleOverride() as inline style on the shape's own node.
          Only reflects the SINGLE selection's current values (selectedStyleOverride is undefined
          for multi-select, matching how Rotate/Scale/etc. don't preload for multi-select either)
          but Apply always affects every currently-selected shape. */}
      {selectedCount > 0 && onApplyStyle && (
        <div className="border-top mt-2 pt-1">
          <div className="d-flex align-items-center gap-1" style={{ cursor: 'pointer' }}
            onClick={() => setStyleExpanded(x => !x)}>
            <Tip side="top" content={<TipText title="Style">Line and fill style of the selection.</TipText>}><span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.6)', fontWeight: 600 }}>Style</span></Tip>
            <span style={{ fontSize: '0.7rem', color: 'rgba(0,0,0,0.33)', marginLeft: 'auto' }}>{styleExpanded ? '−' : '+'}</span>
          </div>
          {styleExpanded && (() => {
            const ov = selectedStyleOverride ?? {};
            const set = (patch: Partial<ShapeStyleOverride>) => {
              onApplyStyle(patch);
              const futureClasses: Array<'dumb' | 'smart' | 'module'> = [
                ...(applyFutureDumb ? ['dumb' as const] : []),
                ...(applyFutureSmart ? ['smart' as const] : []),
                ...(applyFutureModule ? ['module' as const] : []),
              ];
              if (futureClasses.length > 0) onSetFutureStyleDefault?.(futureClasses, patch);
            };
            const rowStyle = { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' } as const;
            const labelSty = { width: '4.5rem', flexShrink: 0, color: 'rgba(0,0,0,0.67)', fontSize: '0.72rem' } as const;
            return (
              <div className="mt-1">
                {onSetFutureStyleDefault && (
                  <div className="d-flex gap-2 mb-2 pb-1 border-bottom" style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.47)' }}>
                    <span style={{ flexShrink: 0 }}>Apply to future:</span>
                    <Form.Check inline type="checkbox" id="future-dumb" label="Dumb" checked={applyFutureDumb}
                      onChange={e => setApplyFutureDumb(e.target.checked)} style={{ fontSize: '0.65rem', margin: 0 }} />
                    <Form.Check inline type="checkbox" id="future-smart" label="Smart" checked={applyFutureSmart}
                      onChange={e => setApplyFutureSmart(e.target.checked)} style={{ fontSize: '0.65rem', margin: 0 }} />
                    <Form.Check inline type="checkbox" id="future-module" label="Module" checked={applyFutureModule}
                      onChange={e => setApplyFutureModule(e.target.checked)} style={{ fontSize: '0.65rem', margin: 0 }} />
                  </div>
                )}
                <div style={rowStyle}>
                  <span style={labelSty}>Fill</span>
                  <ColorPicker value={ov.color && ov.color !== 'transparent' ? ov.color : '#000000'} size={26}
                    onChange={hex => set({ color: hex })} />
                  {/* "None" sets an explicit 'transparent' fill (distinct from "Clear", which
                      removes the override entirely and falls back to the layer default) --
                      matches the postponed-roadmap "Color Fill tool" ask that both fill and
                      border be independently settable to None = transparent. */}
                  <GlassButton size="sm" variant={ov.color === 'transparent' ? 'secondary' : 'outline-secondary'}
                    style={{ padding: '0 6px', fontSize: '0.65rem' }}
                    title="No fill" hint="Sets an explicit transparent fill." onClick={() => set({ color: 'transparent' })}>None</GlassButton>
                  <GlassButton size="sm" variant="link" disabled={ov.color === undefined}
                    style={{ padding: '0 4px', fontSize: '0.65rem' }}
                    onClick={() => set({ color: undefined })}>Clear</GlassButton>
                </div>
                <div style={rowStyle}>
                  {/* ROADMAP 45: cmap rendering -- wins over Fill above when set (see
                      _applyStyleToNode's own comment in svg_shape.ts). */}
                  <span style={labelSty}>Colormap</span>
                  <Form.Select size="sm" value={ov.cmap ?? ''}
                    onChange={e => set({ cmap: e.target.value === '' ? undefined : e.target.value })}
                    style={{ fontSize: '0.72rem' }}>
                    <option value="">none (use Fill)</option>
                    {COLORMAPS.map(({ name, label }) => <option key={name} value={name}>{label}</option>)}
                  </Form.Select>
                </div>
                <div style={rowStyle}>
                  <span style={labelSty}>Edge</span>
                  <input type="color" value={ov.edgecolor && ov.edgecolor !== 'transparent' ? ov.edgecolor : '#000000'}
                    onChange={e => set({ edgecolor: e.target.value })}
                    style={{ width: '1.8rem', height: '1.5rem', padding: 0, border: 'none', cursor: 'pointer', borderRadius: '2px' }} />
                  <GlassButton size="sm" variant={ov.edgecolor === 'transparent' ? 'secondary' : 'outline-secondary'}
                    style={{ padding: '0 6px', fontSize: '0.65rem' }}
                    title="No border" hint="Sets an explicit transparent border." onClick={() => set({ edgecolor: 'transparent' })}>None</GlassButton>
                  <GlassButton size="sm" variant="link" disabled={ov.edgecolor === undefined}
                    style={{ padding: '0 4px', fontSize: '0.65rem' }}
                    onClick={() => set({ edgecolor: undefined })}>Clear</GlassButton>
                </div>
                <div style={rowStyle}>
                  <span style={labelSty}>Line width</span>
                  <Form.Control size="sm" type="number" min={0} step={0.5}
                    placeholder="default"
                    value={ov.linewidth ?? ''}
                    onChange={e => set({ linewidth: e.target.value === '' ? undefined : parseFloat(e.target.value) })}
                    style={{ fontSize: '0.72rem' }} />
                </div>
                <div style={rowStyle}>
                  <span style={labelSty}>Line style</span>
                  <Form.Select size="sm" value={ov.linestyle ?? ''}
                    onChange={e => set({ linestyle: e.target.value === '' ? undefined : e.target.value as ShapeStyleOverride['linestyle'] })}
                    style={{ fontSize: '0.72rem' }}>
                    <option value="">default</option>
                    <option value="solid">solid</option>
                    <option value="dashed">dashed</option>
                    <option value="dotted">dotted</option>
                  </Form.Select>
                </div>
                <div style={rowStyle}>
                  <span style={labelSty}>Opacity</span>
                  <Form.Range min={0} max={1} step={0.05}
                    value={ov.opacity ?? 1}
                    onChange={e => set({ opacity: parseFloat(e.target.value) })}
                    style={{ flex: 1 }} />
                  <span style={{ fontSize: '0.65rem', width: '2.2rem', textAlign: 'right' }}>
                    {ov.opacity === undefined ? 'default' : `${Math.round(ov.opacity * 100)}%`}
                  </span>
                </div>
                <GlassButton size="sm" variant="outline-secondary" className="w-100 mt-1"
                  disabled={Object.keys(ov).length === 0}
                  style={{ fontSize: '0.7rem' }}
                  onClick={() => set({ color: undefined, cmap: undefined, edgecolor: undefined, linewidth: undefined, linestyle: undefined, opacity: undefined })}>
                  Clear All Overrides
                </GlassButton>
              </div>
            );
          })()}
        </div>
      )}

      {/* Edit Text — only when a text shape is selected */}
      {isTextShape && (
        <div className="border-top mt-2 pt-2">
          <GlassButton size="sm" variant="outline-secondary" onClick={onEditText}
            style={{ fontSize: '0.78rem', padding: '2px 10px', width: '100%' }}>
            Edit Text
          </GlassButton>
        </div>
      )}

      {/* Edit Module — only when a module (chain) shape is selected. Handle drags (bbox/rotate/
          skew) already chain their op onto the module definition on commit -- this just gives a
          way back into ChainModulesPanel to see/confirm the chain, matching Edit Text's pattern. */}
      {isModuleShape && (
        <div className="border-top mt-2 pt-2">
          <GlassButton size="sm" variant="outline-secondary" onClick={onEditModule}
            style={{ fontSize: '0.78rem', padding: '2px 10px', width: '100%' }}>
            Edit Module Chain
          </GlassButton>
        </div>
      )}

      {/* Edit Smart Shape — collapsible, only when a smart shape is selected */}
      {selectedSmartOrigin && (
        <div className="border-top mt-2 pt-1">
          <div className="d-flex align-items-center gap-1" style={{ cursor: 'pointer' }}
            onClick={() => setEditSmartExpanded(x => !x)}>
            <Tip side="top" content={<TipText title="Edit smart shape">Change the parameters this shape was generated from.</TipText>}><span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.6)', fontWeight: 600 }}>Edit Smart Shape</span></Tip>
            <span style={{ fontSize: '0.7rem', color: 'rgba(0,0,0,0.33)', marginLeft: 'auto' }}>{editSmartExpanded ? '−' : '+'}</span>
          </div>
          {editSmartExpanded && (
            <div className="mt-1">
              {selectedSmartOrigin.shapeName === SAVED_PATTERN_SHAPE ? (
                <SavedPatternForm
                  key={`saved-pattern:${String(selectedSmartOrigin.args?.['pattern_id'] ?? '')}`}
                  mode="update"
                  initialArgs={selectedSmartOrigin.args}
                  onPreviewUpdate={polys => { if (polys) onPreviewSmartUpdate?.(polys); }}
                  onCommit={(polygons, _label, args) => onUpdateSmartShape?.(polygons, false, SAVED_PATTERN_SHAPE, args)}
                />
              ) : (
              <SmartShapeForm
                key={`${selectedSmartOrigin.shapeName}:${selectedSmartOrigin.presetId ?? ''}`}
                mode="update"
                initialShapeName={selectedSmartOrigin.shapeName}
                initialArgs={selectedSmartOrigin.args}
                initialPresetId={selectedSmartOrigin.presetId}
                onPreviewUpdate={onPreviewSmartUpdate ?? (() => {})}
                onInsert={(polygons, _label, dumb, shapeName, args, _keepPartsSeparate, grouping, groupColorRule, resolvedColors, presetId, asCopy) =>
                  onUpdateSmartShape?.(polygons, dumb, shapeName, args, grouping, groupColorRule, resolvedColors, presetId, asCopy)
                }
                preloadedShapesData={preloadedShapesData}
                preloadedRandomizersData={preloadedRandomizersData}
                preloadedWiggleDefaults={preloadedWiggleDefaults}
                onStartAnchorPick={onStartAnchorPick}
                onCancelAnchorPick={onCancelAnchorPick}
                positionOffset={positionOffset}
                onOffsetMarkersChange={onOffsetMarkersChange}
                onCutMarkersChange={onCutMarkersChange}
                onRingMarkersChange={onRingMarkersChange}
                onAddMarkersChange={onAddMarkersChange}
                imageLayers={groupColorImageLayers}
                shapeLayers={groupColorShapeLayers}
              />
              )}
            </div>
          )}
        </div>
      )}

      {/* Edit Line — collapsible, only when a single draw-line shape is selected. Every slider
          live-previews on each tick (onPreviewLineParams, no undo) and commits once as a single
          undo entry when the drag ends (onCommitLineParams, on mouseUp/blur) -- matches how
          bbox-handle resize/rotate batches its own drag into one undo entry. */}
      {selectedLineOrigin && lineDraft && (() => {
        const commit = () => onCommitLineParams?.(lineDraft);
        const preview = (patch: Partial<LinePenOptions>) => {
          const next = { ...lineDraft, ...patch };
          setLineDraft(next);
          onPreviewLineParams?.(next);
        };
        // For range inputs: live-preview on every tick, commit on release. For discrete controls
        // (select/checkbox) there's no drag session -- commit immediately.
        const commitPatch = (patch: Partial<LinePenOptions>) => {
          const next = { ...lineDraft, ...patch };
          setLineDraft(next);
          onCommitLineParams?.(next);
        };
        return (
        <div className="border-top mt-2 pt-1">
          <div className="d-flex align-items-center gap-1" style={{ cursor: 'pointer' }}
            onClick={() => setEditLineExpanded(x => !x)}>
            <span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.6)', fontWeight: 600 }}>Edit Line</span>
            <span style={{ fontSize: '0.7rem', color: 'rgba(0,0,0,0.33)', marginLeft: 'auto' }}>{editLineExpanded ? '−' : '+'}</span>
          </div>
          {editLineExpanded && (
            <div className="mt-1 d-flex flex-column gap-2">
              <div>
                <JoystickSlider
                  label="Width (px)"
                  unit="px"
                  value={lineDraft.penScaleX}
                  min={0.1}
                  max={5000}
                  onChange={v => preview({ penScaleX: v })}
                  onCommit={commit}
                />
              </div>
              <div>
                <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0 }}>Y Scale: {Math.round(lineDraft.penScaleYPercent)}% of width</label>
                <input type="range" min="1" max="300" step="1" value={Math.round(lineDraft.penScaleYPercent)}
                  onChange={e => preview({ penScaleYPercent: Number(e.target.value) })}
                  onMouseUp={commit} onTouchEnd={commit}
                  style={{ width: '100%' }} />
              </div>
              <div>
                <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0 }}>Tip Shape</label>
                <select value={lineDraft.tipShape !== 'custom' ? lineDraft.tipShape : 'circle'}
                  onChange={e => commitPatch({ tipShape: e.target.value as LinePenOptions['tipShape'], tipShapePoints: undefined, tipShapeLabel: undefined })}
                  style={{ fontSize: '0.75rem', width: '100%', padding: '2px 4px', border: '1px solid #ced4da', borderRadius: '3px' }}>
                  <option value="circle">● Circle</option>
                  <option value="square">■ Square</option>
                  <option value="star">★ Star</option>
                </select>
              </div>
              <div>
                <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0 }}>Angle</label>
                <input type="range" min="0" max="360" value={lineDraft.tipAngle}
                  onChange={e => preview({ tipAngle: Number(e.target.value) })}
                  onMouseUp={commit} onTouchEnd={commit}
                  style={{ width: '100%' }} />
                <div style={{ fontSize: '0.72rem', textAlign: 'center' }}>{lineDraft.tipAngle}°</div>
              </div>
              <div>
                <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0 }}>Pressure Dynamics: {lineDraft.pressureDynamics.toFixed(2)}</label>
                <input type="range" min="0" max="3" step="0.01" value={lineDraft.pressureDynamics}
                  onChange={e => preview({ pressureDynamics: Number(e.target.value) })}
                  onMouseUp={commit} onTouchEnd={commit}
                  style={{ width: '100%' }} />
              </div>
              <div>
                <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0 }}>Taper Start: {lineDraft.taperStart.toFixed(2)}</label>
                <input type="range" min="0" max="1" step="0.01" value={lineDraft.taperStart}
                  onChange={e => preview({ taperStart: Number(e.target.value) })}
                  onMouseUp={commit} onTouchEnd={commit}
                  style={{ width: '100%' }} />
              </div>
              <div>
                <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0 }}>Taper End: {lineDraft.taperEnd.toFixed(2)}</label>
                <input type="range" min="0" max="1" step="0.01" value={lineDraft.taperEnd}
                  onChange={e => preview({ taperEnd: Number(e.target.value) })}
                  onMouseUp={commit} onTouchEnd={commit}
                  style={{ width: '100%' }} />
              </div>
              {/* ROADMAP: "every shape shall be smooth" -- the opt-in/opt-out toggle is removed;
                  smoothing always runs (a Closing Radius of 0 is the equivalent of the old "off"
                  state for anyone who wants raw geometry). */}
              <div className="pt-1 border-top">
                <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0 }}>Closing Simplify: {lineDraft.smoothSimplifyTolerance}</label>
                <input type="range" min="0" max="20" step="0.5" value={lineDraft.smoothSimplifyTolerance}
                  onChange={e => preview({ smoothSimplifyTolerance: Number(e.target.value) })}
                  onMouseUp={commit} onTouchEnd={commit}
                  style={{ width: '100%' }} />
              </div>
              <div>
                <JoystickSlider
                  label="Morph. Filter"
                  unit="px"
                  value={lineDraft.smoothBufferDistance}
                  min={0}
                  max={30}
                  onChange={v => preview({ smoothBufferDistance: v })}
                  onCommit={commit}
                />
              </div>
              <div className="pt-1 border-top">
                <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0 }}>Line Style</label>
                <select value={lineDraft.lineStyle?.type || 'solid'}
                  onChange={e => commitPatch({
                    lineStyle: { ...lineDraft.lineStyle, type: e.target.value as LineStyleOptions['type'] }
                  })}
                  style={{ fontSize: '0.75rem', width: '100%', padding: '2px 4px', border: '1px solid #ced4da', borderRadius: '3px' }}>
                  <option value="solid">Solid</option>
                  <option value="dashed">Dashed</option>
                  <option value="dotted">Dotted</option>
                  <option value="dashed-dotted">Dashed-Dotted</option>
                  <option value="custom">Custom</option>
                </select>
              </div>

              {lineDraft.lineStyle?.type !== 'solid' && (
                <div className="d-flex flex-column gap-1">
                  <label style={{ margin: 0, fontSize: '0.72rem' }}>Pattern Scale: {lineDraft.lineStyle?.totalPatternLength ?? 10}</label>
                  <input type="range" min="1" max="1000" step="1"
                    value={lineDraft.lineStyle?.totalPatternLength ?? 10}
                    onChange={e => preview({
                      lineStyle: { ...lineDraft.lineStyle!, totalPatternLength: Number(e.target.value) }
                    })}
                    onMouseUp={commit} onTouchEnd={commit}
                    style={{ width: '100%' }} />

                  {lineDraft.lineStyle?.type === 'custom' && (
                    <div className="d-flex flex-column gap-1 mt-1 p-1" style={{ border: '1px solid #444', borderRadius: '4px' }}>
                      <span style={{ fontSize: '0.65rem', fontWeight: 'bold', color: 'rgba(0,0,0,0.33)' }}>CUSTOM ELEMENTS</span>
                      {lineDraft.lineStyle.customElements?.map((el, idx) => (
                        <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', paddingBottom: '6px', borderBottom: '1px solid #333' }}>
                          <div className="d-flex flex-column">
                            <label style={{ fontSize: '0.6rem' }}>Len</label>
                            <input type="number" style={{ fontSize: '0.7rem' }} value={el.length} onChange={e => {
                              const newElems = [...lineDraft.lineStyle.customElements];
                              newElems[idx] = { ...newElems[idx], length: Number(e.target.value) };
                              commitPatch({ lineStyle: { ...lineDraft.lineStyle!, customElements: newElems } });
                            }} />
                          </div>
                          <div className="d-flex flex-column">
                            <label style={{ fontSize: '0.6rem' }}>Gap</label>
                            <input type="number" style={{ fontSize: '0.7rem' }} value={el.space_after} onChange={e => {
                              const newElems = [...lineDraft.lineStyle.customElements];
                              newElems[idx] = { ...newElems[idx], space_after: Number(e.target.value) };
                              commitPatch({ lineStyle: { ...lineDraft.lineStyle!, customElements: newElems } });
                            }} />
                          </div>
                          <div className="d-flex flex-column">
                            <label style={{ fontSize: '0.6rem' }}>R-Start</label>
                            <input type="range" min="0" max="1" step="0.1" value={el.round_start} onChange={e => {
                              const newElems = [...lineDraft.lineStyle.customElements];
                              newElems[idx] = { ...newElems[idx], round_start: Number(e.target.value) };
                              preview({ lineStyle: { ...lineDraft.lineStyle!, customElements: newElems } });
                            }} onMouseUp={commit} onTouchEnd={commit} />
                          </div>
                          <div className="d-flex flex-column">
                            <label style={{ fontSize: '0.6rem' }}>R-End</label>
                            <input type="range" min="0" max="1" step="0.1" value={el.round_end} onChange={e => {
                              const newElems = [...lineDraft.lineStyle.customElements];
                              newElems[idx] = { ...newElems[idx], round_end: Number(e.target.value) };
                              preview({ lineStyle: { ...lineDraft.lineStyle!, customElements: newElems } });
                            }} onMouseUp={commit} onTouchEnd={commit} />
                          </div>
                          <button type="button"
                            style={{ fontSize: '0.65rem', padding: '2px', cursor: 'pointer', gridColumn: '1 / -1' }}
                            onClick={() => {
                              const newElems = lineDraft.lineStyle.customElements.filter((_, i) => i !== idx);
                              commitPatch({ lineStyle: { ...lineDraft.lineStyle!, customElements: newElems } });
                            }}>Remove</button>
                        </div>
                      ))}
                      <button
                        type="button"
                        style={{ fontSize: '0.65rem', padding: '2px', cursor: 'pointer' }}
                        onClick={() => {
                          const newElems = [...(lineDraft.lineStyle.customElements || []), { length: 100, round_start: 0, round_end: 0, space_after: 50 }];
                          commitPatch({ lineStyle: { ...lineDraft.lineStyle!, customElements: newElems } });
                        }}
                      >+ Add Element</button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        );
      })()}
      {selectedCount === 1 && (selectedCreatedAt || selectedUpdatedAt) && (
        <div className="text-muted mb-2" style={{ fontSize: '0.68rem' }}>
          {selectedCreatedAt && <span>Created: {new Date(selectedCreatedAt).toLocaleString()}</span>}
          {selectedCreatedAt && selectedUpdatedAt && <span> · </span>}
          {selectedUpdatedAt && <span>Modified: {new Date(selectedUpdatedAt).toLocaleString()}</span>}
        </div>
      )}

      {onToggleBackground && (
        <div className="d-flex gap-1 mb-2 pb-2 border-bottom">
          <GlassButton size="sm" variant={isBackgroundChecked ? "outline-warning" : "outline-secondary"} onClick={e => onToggleBackground(!isBackgroundChecked)}
              title="Replace the selected smart shape(s) with plain dumb shapes (same geometry, no longer re-editable)"
              style={{ flex: 1, fontSize: '0.72rem', padding: '2px 6px' }}>
              {!isBackgroundChecked ? "Convert Background Element" : "Move from Background to Foreground"}
            </GlassButton>
        </div>
      )}

      {canConvertPathPolygon && onConvertPathPolygon && (
        <div className="d-flex gap-1 mb-2 pb-2 border-bottom">
          <GlassButton size="sm" variant="outline-secondary" onClick={onConvertPathPolygon}
            title={convertPathPolygonToLine
              ? 'Open the selected polygon(s) into an unclosed Vector Path (drops any holes)'
              : 'Close the selected Vector Path(s) into a filled polygon'}
            style={{ flex: 1, fontSize: '0.72rem', padding: '2px 6px' }}>
            {convertPathPolygonToLine ? 'Convert to Vector Path' : 'Convert to Polygon'}
          </GlassButton>
        </div>
      )}

      {canConvertToSmartNgon && onConvertToSmartNgon && (
        <div className="d-flex gap-1 mb-2 pb-2 border-bottom">
          <GlassButton size="sm" variant="outline-secondary" onClick={onConvertToSmartNgon}
            title="Infer a Smart Ngon (side lengths + interior angles) that exactly reproduces this polygon's shape, position, and rotation -- editable afterward like any other smart shape."
            style={{ flex: 1, fontSize: '0.72rem', padding: '2px 6px' }}>
            Convert to Smart Ngon
          </GlassButton>
        </div>
      )}
    </>
  );
}

export default memo(ShapePropsPanel);
