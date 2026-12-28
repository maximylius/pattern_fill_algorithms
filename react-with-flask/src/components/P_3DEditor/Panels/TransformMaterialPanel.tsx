import { useState } from 'react';
import type { ReactNode } from 'react';
import { MdExpandMore, MdChevronRight } from 'react-icons/md';
import { useScene3DStore } from '../store/scene3DStore';
import TransformNumericPanel from './TransformNumericPanel';
import MaterialPanel from './MaterialPanel';
import WaterPanel from './WaterPanel';
import Image2DPanel from './Image2DPanel';
import BlanketPanel from './BlanketPanel';

/** An accordion section: a header that folds its body; open by default. */
function Section({ title, testId, children }: { title: string; testId: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <div style={{ borderBottom: '1px solid rgba(0,0,0,0.08)', paddingBottom: open ? 8 : 0, marginBottom: 6 }} data-testid={`${testId}-section`}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} data-testid={`${testId}-header`}
        style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%', background: 'none', border: 0, padding: '4px 0', fontSize: '0.8rem', fontWeight: 700, textAlign: 'left', cursor: 'pointer' }}>
        {open ? <MdExpandMore /> : <MdChevronRight />}{title}
      </button>
      {open && <div style={{ paddingTop: 2 }}>{children}</div>}
    </div>
  );
}

/** What belongs to the kind of the selected object, below Material (the same sections the old right-hand panel stacked there). */
function KindSection() {
  const object = useScene3DStore(s => s.objects.find(o => o.id === s.selectedObjectId));
  if (!object) return null;
  if (object.kind === 'water') return <Section title="Water" testId="tm-water"><WaterPanel object={object} /></Section>;
  if (object.kind === 'image2d') return <Section title="Image" testId="tm-image"><Image2DPanel object={object} /></Section>;
  if (object.kind === 'blanket') return <Section title="Blanket" testId="tm-blanket"><BlanketPanel object={object} /></Section>;
  return null;
}

/** Transform and Material as one panel (accordion, both sections open by default). It opens when a shape is selected (see Panels3DHost). */
export default function TransformMaterialPanel() {
  const selected = useScene3DStore(s => s.selectedObjectId);
  if (!selected) {
    return <div style={{ color: '#6c757d', fontSize: '0.85em', padding: '0.25rem' }} data-testid="tm-empty">Select a shape to edit its transform and material.</div>;
  }
  return (
    <div data-testid="transform-material-panel">
      <Section title="Transform" testId="tm-transform"><TransformNumericPanel /></Section>
      <Section title="Material" testId="tm-material"><MaterialPanel /></Section>
      <KindSection />
    </div>
  );
}
