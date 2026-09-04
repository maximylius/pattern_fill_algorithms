import RadialMinMaxSlider from './RadialMinMaxSlider';
import { DEFAULT_UNICODE_ORDER, unicodeToChar } from './glyphCharacterSet';

interface PairRuleGridProps {
  pairCandidateUnicode: number | null;
  onSelectPairCandidate: (unicode: number | null) => void;
  dx: number;
  dy: number;
  dxRandomization: { min: number; max: number };
  dyRandomization: { min: number; max: number };
  onChangeDxRandomization: (min: number, max: number) => void;
  onChangeDyRandomization: (min: number, max: number) => void;
}

const BTN = 34;
const RANGE = 500;
// ROADMAP: "the overflow is hidden and you have to scroll, but they should all be visible at
// once" -- 6 columns (was 4) fits the full ~147-glyph candidate list within the available height
// (CELL_SIZE=1000 SVG units in the parent foreignObject) with no internal scrollbar needed.
const COLUMNS = 6;

/** Pair-candidate picker: a compact list of small per-glyph buttons, to the right of the focused
 *  glyph's big box. Clicking one selects that candidate as the current pairing partner -- FontGrid.tsx
 *  then renders that candidate's watermark directly INSIDE the big box, appended after the focused
 *  glyph at the pair's dx/dy, tinted to read as secondary/"behind" the focused glyph. Corrected
 *  design (was previously a grid of ~147 tiny preview thumbnails; the actual ask was one big live
 *  preview reusing the already-large focused-glyph box, picked via small buttons, not a second
 *  small grid). This component itself is just the picker list + the randomization-range widgets;
 *  the dx/dy sliders and the in-box candidate rendering live directly in FontGrid.tsx (they need
 *  the cell's own baseline/scale, already computed there). */
export default function PairRuleGrid({
  pairCandidateUnicode, onSelectPairCandidate, dx, dy, dxRandomization, dyRandomization,
  onChangeDxRandomization, onChangeDyRandomization,
}: PairRuleGridProps) {
  return (
    <div style={{ fontFamily: 'sans-serif', width: COLUMNS * (BTN + 3) + 10 }}
      // ROADMAP: "any click within it will not be considered a click on the neighbouring glyph
      // box" -- belt-and-suspenders on top of the render-order fix in FontGrid.tsx (this picker
      // now paints on top of every cell regardless of overlap): also stop the click from bubbling
      // any further, in case something else up the tree ever listens for it.
      onClick={e => e.stopPropagation()}>
      <div style={{ fontSize: 10, color: '#888', marginBottom: 4 }}>Pair with…</div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${COLUMNS}, ${BTN}px)`, gap: 3 }}>
        {DEFAULT_UNICODE_ORDER.map(u => (
          <button key={u} type="button"
            onClick={() => onSelectPairCandidate(pairCandidateUnicode === u ? null : u)}
            style={{
              width: BTN, height: BTN, fontSize: 15, padding: 0, cursor: 'pointer',
              background: pairCandidateUnicode === u ? '#6f42c1' : '#f8f9fa',
              color: pairCandidateUnicode === u ? '#fff' : '#333',
              border: '1px solid #ccc', borderRadius: 4,
            }}>
            {unicodeToChar(u)}
          </button>
        ))}
      </div>
      {pairCandidateUnicode != null && (
        <div style={{ display: 'flex', gap: 8, marginTop: 6, alignItems: 'center', justifyContent: 'center' }}>
          {/* ROADMAP: "there are two circles below it for dx and dy range -- i dont know what they
              are supposed to mean or do, they dont seem interactable" -- they ARE interactive
              (drag the upper arc for max, the lower arc for min, see RadialMinMaxSlider's own doc
              comment), but nothing on-screen said so and a bare circle gives no affordance that
              it's draggable at all. Given a real frame (so it doesn't read as decorative) and an
              explicit one-line usage hint under the existing "dx range"/"dy range" caption. */}
          <div style={{ textAlign: 'center', border: '1px solid #ddd', borderRadius: 6, padding: 4 }}>
            <RadialMinMaxSlider size={64} range={RANGE} value={dx} min={dxRandomization.min} max={dxRandomization.max}
              onChangeMin={min => onChangeDxRandomization(min, dxRandomization.max)}
              onChangeMax={max => onChangeDxRandomization(dxRandomization.min, max)} />
            <div style={{ fontSize: 8, color: '#888' }}>dx range</div>
            <div style={{ fontSize: 7, color: '#aaa' }}>drag top=max, bottom=min</div>
          </div>
          <div style={{ textAlign: 'center', border: '1px solid #ddd', borderRadius: 6, padding: 4 }}>
            <RadialMinMaxSlider size={64} range={RANGE} value={dy} min={dyRandomization.min} max={dyRandomization.max}
              onChangeMin={min => onChangeDyRandomization(min, dyRandomization.max)}
              onChangeMax={max => onChangeDyRandomization(dyRandomization.min, max)} />
            <div style={{ fontSize: 8, color: '#888' }}>dy range</div>
            <div style={{ fontSize: 7, color: '#aaa' }}>drag top=max, bottom=min</div>
          </div>
        </div>
      )}
    </div>
  );
}
