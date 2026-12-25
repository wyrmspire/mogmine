// When a swipe on an EYE picture set must not be saved as an answer (docs/47).

/** A drag that starts on one of these is someone using the control (moving
 *  the text cursor, selecting words, tapping an option), never an answer. */
export const EYE_SWIPE_IGNORE_SELECTOR =
  "input, textarea, select, button, label, a, [contenteditable]";

/** Page zoom above this means a sideways drag is panning the picture. */
export const EYE_SWIPE_MAX_ZOOM = 1.05;

/** Why a clear swipe must not be saved right now, or null when it may be.
 *  A swipe saves only yes or no, so it never answers over typed words. */
export function eyeSwipeHold(now: {
  saving: boolean;
  freeText: string;
  explanation: string;
  zoom: number;
}): "saving" | "typed" | "zoomed" | null {
  if (now.saving) return "saving";
  if (now.zoom > EYE_SWIPE_MAX_ZOOM) return "zoomed";
  if (now.freeText.trim() || now.explanation.trim()) return "typed";
  return null;
}
