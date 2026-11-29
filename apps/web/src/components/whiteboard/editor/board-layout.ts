/** Below this width a board uses its phone layout (folded dock, zoom on top). */
export const COMPACT_WIDTH = 640;

/**
 * The same on a touch screen, where every dock button and chevron is 44px:
 * the full dock (about 750px with the AI menu) beside the zoom bar needs
 * about this much room, so a tablet in portrait gets the folded dock rather
 * than one that runs off the screen.
 */
export const COARSE_COMPACT_WIDTH = 1040;

/** Whether a board this wide shows the compact (phone and tablet) layout. */
export function isCompactBoard(width: number, coarsePointer: boolean): boolean {
  if (!(width > 0)) return false;
  return width < (coarsePointer ? COARSE_COMPACT_WIDTH : COMPACT_WIDTH);
}
