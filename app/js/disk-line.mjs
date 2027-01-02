// How much disk Postbox uses and how much is free, among what this computer has in Settings › Backends (#2230; the
// owner, 1 January 2027: a line, no warning). Measured as the tab opens (GET /api/settings/disk): the server counts
// the data folder in a worker and keeps the count a minute (server/disk-use.mjs).

import { formatBytes } from '/shared/work.mjs';
import { api } from './client.mjs';
import { h } from './dom.mjs';

/** The line’s words. @param {{ used: number, free: number, partial: boolean }} disk */
export const diskText = ({ used, free, partial }) => `Postbox uses ${partial ? 'over ' : ''}${formatBytes(used)} · ${formatBytes(free)} free`;

/** The line’s term and its value, filled in when the server answers. */
export function diskLine() {
  const value = h('dd', { dataset: { disk: '' } }, 'Measuring…');
  api('/api/settings/disk', undefined, 'GET').then(
    (/** @type {any} */ disk) => {
      value.textContent = diskText(disk);
    },
    (/** @type {any} */ e) => {
      value.textContent = `Couldn’t measure it: ${e?.message ?? 'the server didn’t answer'}`;
    },
  );
  return [h('dt', 'Disk'), value];
}
