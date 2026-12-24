// Publishes transcript view state on the DOM as data-view-* attributes.

/** @typedef {import('./view-state.mjs').View} View */

/**
 * Publishes view state on the transcript for probes (`data-view-mode`, `-anchor`, `-offset` to 0.1 px, `-moving`,
 * #531), updating only changed attributes. `data-view-moving="to-end"` stays set until smooth scrolling ends so
 * quiescence waiters don’t read early while mode is already `following` (tools/page-still.mjs, #1238).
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
