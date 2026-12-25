// This module publishes transcript view state on the DOM as data-view-* attributes.

/** @typedef {import('./view-state.mjs').View} View */

/**
 * Writes the view’s state on the transcript for the UAT’s probe to read (#531): `data-view-mode`, `data-view-anchor`,
 * `data-view-offset` to 0.1 px and `data-view-moving`, changing only what changed. `data-view-moving` stays `to-end`
 * until the smooth jump to the end stops, so a reader that waits for the page to hold still doesn’t read while the
 * mode already says following (tools/page-still.mjs, #1238).
 * @param {View} v
 */
export function publish(v) {
  const reading = !v.stuck && v.anchor;
  const next = {
    viewMode: v.stuck ? 'following' : 'reading',
    viewAnchor: reading ? reading.key : '',
    viewOffset: reading ? String(Math.round((reading.shown ?? reading.at) * 10) / 10) : '',
    viewMoving: v.smoothing ? 'to-end' : '',
  };
  for (const [k, value] of Object.entries(next)) if (v.el.dataset[k] !== value) v.el.dataset[k] = value;
}
