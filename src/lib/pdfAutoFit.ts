/** Sizing for text boxes that follow their text (`PdfAnnotation.autoFit`). */

/** Horizontal space around the text: px-1.5 padding (12px), 2px borders (4px) and room for the caret (4px). */
export const AUTO_FIT_CHROME_X = 20;
/** Vertical space around the text: py-1 padding (8px) and 2px borders (4px). */
const AUTO_FIT_CHROME_Y = 12;
const AUTO_FIT_MIN_WIDTH_PX = 40;

export type AutoFitSize = { width: number; height: number };

/**
 * Size, in page percentages, that fits measured content inside a box placed at `x`.
 * Width never runs past the page's right edge; text wraps there instead.
 */
export function computeAutoFitSize(
  content: { width: number; height: number },
  page: { width: number; height: number },
  position: { x: number; y: number },
): AutoFitSize {
  const maxWidthPx = Math.max(AUTO_FIT_MIN_WIDTH_PX, ((100 - position.x) / 100) * page.width);
  const widthPx = Math.min(maxWidthPx, Math.max(AUTO_FIT_MIN_WIDTH_PX, content.width + AUTO_FIT_CHROME_X));
  const heightPx = content.height + AUTO_FIT_CHROME_Y;
  return {
    width: (widthPx / page.width) * 100,
    height: Math.min(100 - position.y, (heightPx / page.height) * 100),
  };
}
