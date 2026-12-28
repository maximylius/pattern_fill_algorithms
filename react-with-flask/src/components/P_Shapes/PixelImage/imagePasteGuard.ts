/** Ctrl+V pastes the shapes on the app's own clipboard on keydown, while an image on the system clipboard arrives a moment later as a
 *  `paste` event. The paste event marks itself here so the shape paste (deferred one tick) can stand down. */
let lastImagePasteAt = -Infinity;
export const markImagePaste = () => { lastImagePasteAt = performance.now(); };
export const imagePasteJustHandled = () => performance.now() - lastImagePasteAt < 300;
