// The transcript window’s sizes (#866), shared by window.mjs and window-shrink.mjs, and the size of a load of items,
// which the window asks for by (window-extend.mjs) and open-threads.mjs loads by.

/**
 * The fewest and most items a conversation mounts when it opens. The page’s size is bounded by elements too, which can
 * stop a range short of either (window-cost.mjs).
 */
export const FLOOR = 40;
export const CEILING = 240;
/** How far past the view, in view heights, the range reaches on each side. */
export const MARGIN = 2;
/** The fewest items a growth mounts at once. */
export const CHUNK = 10;
/** How many items a load asks for: about what the transcript window mounts as it opens. */
export const PAGE = 200;
