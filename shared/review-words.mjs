// Words about a review’s reviewers that agents and the page both read (#2221, designs/review-state.md).

import { failedForYou } from './needs.mjs';

/**
 * “critic, perf and the person”; past `most`, “critic, perf and 2 others”. @param {string[]} names @param {number} [most]
 */
export function namesOf(names, most = names.length) {
  const said = names.length > most ? [...names.slice(0, most), `${names.length - most} other${names.length - most === 1 ? '' : 's'}`] : names;
  return said.length < 2 ? (said[0] ?? '') : `${said.slice(0, -1).join(', ')} and ${said.at(-1)}`;
}

/**
 * Why an agent that’s asked can’t start, as what follows its name, or nothing: its ask waits in its inbox until it
 * recovers (server/delivery.mjs, canStart). @param {any} se  its session @param {number} [now]
 */
export function cantStart(se, now = Date.now()) {
  if (se?.quota && !(typeof se.quota.until === 'number' && se.quota.until <= now)) return 'is out of quota';
  return failedForYou(se) ? 'can’t start: its last turn failed' : '';
}
