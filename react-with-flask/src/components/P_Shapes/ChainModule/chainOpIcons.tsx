import React from 'react';
import { TbRotateClockwise2, TbTarget } from 'react-icons/tb';
import { MdOutlineOpenWith } from 'react-icons/md';

// Venn helper — two overlapping rects, viewBox 0 0 16 12
// left rect: x=0.5..9.5   right rect: x=6.5..15.5   overlap: x=6.5..9.5
export const V = ({ leftFill = false, rightFill = false, overlapFill = false, leftDash = false, rightDash = false }) => (
  <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
    <rect x="0.5" y="1.5" width="9" height="9" rx="1"
      fill={leftFill ? 'currentColor' : 'none'} fillOpacity={leftFill ? 0.4 : 1}
      stroke="currentColor" strokeWidth="1" strokeDasharray={leftDash ? '2 1.5' : undefined} />
    <rect x="6.5" y="1.5" width="9" height="9" rx="1"
      fill={rightFill ? 'currentColor' : 'none'} fillOpacity={rightFill ? 0.4 : 1}
      stroke="currentColor" strokeWidth="1" strokeDasharray={rightDash ? '2 1.5' : undefined} />
    {overlapFill && <rect x="6.5" y="1.5" width="3" height="9" fill="currentColor" fillOpacity="0.55" />}
  </svg>
);

// Icons for each operation value
export const OP_ICONS: Record<string, React.ReactNode> = {
  // Combine
  intersection:         <V overlapFill />,
  union:                <V leftFill rightFill />,
  difference_left:      <V leftFill rightDash />,
  difference_right:     <V rightFill leftDash />,
  symmetric_difference: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="0.5" y="1.5" width="9" height="9" rx="1" fill="none" stroke="currentColor" strokeWidth="1" />
      <rect x="6.5" y="1.5" width="9" height="9" rx="1" fill="none" stroke="currentColor" strokeWidth="1" />
      <rect x="0.5" y="1.5" width="6"   height="9" fill="currentColor" fillOpacity="0.4" />
      <rect x="9.5" y="1.5" width="6"   height="9" fill="currentColor" fillOpacity="0.4" />
    </svg>
  ),
  group: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="1" y="4" width="10" height="7.5" rx="1" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1" />
      <rect x="5" y="0.5" width="10" height="7.5" rx="1" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1" />
    </svg>
  ),
  bind_to_cell: <TbTarget style={{ fontSize: '1em', verticalAlign: 'middle' }} />,
  skeleton_of: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="0.5" y="0.5" width="15" height="11" rx="1" fill="none" stroke="currentColor" strokeWidth="0.8" strokeDasharray="2 1.5" />
      <line x1="8" y1="2" x2="8" y2="10" stroke="currentColor" strokeWidth="1.2" />
      <line x1="2" y1="6" x2="14" y2="6" stroke="currentColor" strokeWidth="1.2" />
      <line x1="2" y1="2.5" x2="8" y2="6" stroke="currentColor" strokeWidth="0.7" />
      <line x1="14" y1="2.5" x2="8" y2="6" stroke="currentColor" strokeWidth="0.7" />
      <line x1="2" y1="9.5" x2="8" y2="6" stroke="currentColor" strokeWidth="0.7" />
      <line x1="14" y1="9.5" x2="8" y2="6" stroke="currentColor" strokeWidth="0.7" />
    </svg>
  ),
  // Edit
  buffer: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="4" y="3" width="8" height="6" rx="0.5" fill="currentColor" fillOpacity="0.45" stroke="currentColor" strokeWidth="1" />
      <rect x="1" y="0.5" width="14" height="11" rx="1" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="2 1.5" />
    </svg>
  ),
  closing: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="1" y="2" width="5" height="8" rx="0.5" fill="currentColor" fillOpacity="0.45" stroke="currentColor" strokeWidth="1" />
      <rect x="10" y="2" width="5" height="8" rx="0.5" fill="currentColor" fillOpacity="0.45" stroke="currentColor" strokeWidth="1" />
      <rect x="6" y="4.5" width="4" height="3" fill="currentColor" fillOpacity="0.2" stroke="currentColor" strokeWidth="0.8" strokeDasharray="1.5 1" />
    </svg>
  ),
  opening: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="1" y="2" width="5" height="8" rx="2" fill="currentColor" fillOpacity="0.45" stroke="currentColor" strokeWidth="1" />
      <rect x="10" y="2" width="5" height="8" rx="2" fill="currentColor" fillOpacity="0.45" stroke="currentColor" strokeWidth="1" />
      <line x1="6" y1="6" x2="10" y2="6" stroke="currentColor" strokeWidth="0.8" strokeDasharray="1.5 1" opacity="0.5" />
    </svg>
  ),
  translate:   <MdOutlineOpenWith style={{ fontSize: '1em', verticalAlign: 'middle' }} />,
  rotate:      <TbRotateClockwise2 style={{ fontSize: '1em', verticalAlign: 'middle' }} />,
  scale: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="0.5" y="0.5" width="7"   height="5.5" rx="0.5" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1" />
      <rect x="4.5" y="4"   width="11"  height="7.5" rx="0.5" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="1" />
      <line x1="7.5" y1="6" x2="4.5" y2="4" stroke="currentColor" strokeWidth="0.9" strokeDasharray="1.5 1" />
    </svg>
  ),
  simplify: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <polyline points="1,9 3,4 5,7.5 7,3 9,6.5 11,2.5 15,6" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.35" />
      <line x1="1" y1="8.5" x2="15" y2="3.5" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  ),
  skew: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="1" y="1.5" width="10" height="9" rx="0.5" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="2 1.5" />
      <polygon points="4,10.5 8,1.5 15,1.5 11,10.5" fill="currentColor" fillOpacity="0.35" stroke="currentColor" strokeWidth="1" />
    </svg>
  ),
  warp_height_map: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <path d="M0.5,9 Q4,3 8,7 T15.5,4" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.4" />
      <rect x="3" y="3" width="8" height="6" rx="0.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 1" />
    </svg>
  ),
  generate_skeleton: (
    <svg viewBox="0 0 16 12" width="1.15em" height="0.9em" style={{ display: 'inline-block', verticalAlign: 'middle' }}>
      <rect x="0.5" y="0.5" width="15" height="11" rx="1" fill="currentColor" fillOpacity="0.1" stroke="currentColor" strokeWidth="0.8" />
      <line x1="8" y1="1.5" x2="8" y2="10.5" stroke="currentColor" strokeWidth="1.5" />
      <line x1="1.5" y1="6" x2="14.5" y2="6" stroke="currentColor" strokeWidth="1.5" />
      <line x1="3" y1="3"   x2="8" y2="6" stroke="currentColor" strokeWidth="0.8" />
      <line x1="13" y1="3"  x2="8" y2="6" stroke="currentColor" strokeWidth="0.8" />
      <line x1="3" y1="9"   x2="8" y2="6" stroke="currentColor" strokeWidth="0.8" />
      <line x1="13" y1="9"  x2="8" y2="6" stroke="currentColor" strokeWidth="0.8" />
    </svg>
  ),
};
