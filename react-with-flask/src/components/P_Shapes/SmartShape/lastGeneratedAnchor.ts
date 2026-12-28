/** The anchor point (the backend's `anchorPoint`: where `anchor_x` / `anchor_y` put the shape's logical centre, in the frame of the returned polygons) of the most
 *  recent preview result. SmartShapeForm hands polygons to `insertSmartShape` / `updateSmartShape` through a long positional `onInsert` chain; this travels
 *  alongside them, set when a result arrives and read by the commit that uses that result. `undefined` when the generator reports none. */
let lastAnchor: { x: number; y: number } | undefined;

export const setLastGeneratedAnchor = (p: { x: number; y: number } | undefined) => { lastAnchor = p; };
export const getLastGeneratedAnchor = () => lastAnchor;
