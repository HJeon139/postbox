// The page’s settings (PUT /api/settings): what the person chose that holds for all of Postbox, such as light or dark,
// how many temporary agents start at once on this computer (#2576), and whether the composer suggests the person’s
// next reply (#2604).

import { checkHelpersAtOnce, RANGES } from '../shared/remote-settings.mjs';
import { httpError } from './helpers.mjs';

/**
 * Saves the settings a request names, and answers with them and the event’s seq when the emit was numbered (omitted
 * while held behind a commit), so a page can tell whether its stream has already moved past a numbered answer (#2725).
 * @param {any} store @param {any} body
 */
export function saveSettings(store, body) {
  const patch = {};
  if ('theme' in body) patch.theme = ['system', 'light', 'dark'].includes(body.theme) ? body.theme : 'system';
  if ('helpersAtOnce' in body) {
    const r = checkHelpersAtOnce(body.helpersAtOnce);
    if (!r.ok) throw httpError(422, `Temporary agents at work at once is a whole number, ${RANGES.helpersAtOnce.range}. Nothing was saved.`);
    patch.helpersAtOnce = r.value;
  }
  if ('suggestions' in body) {
    if (typeof body.suggestions !== 'boolean') throw httpError(422, 'Suggestions are on or off: true or false. Nothing was saved.');
    patch.suggestions = body.suggestions;
  }
  const ev = store.emit('settings', patch);
  return { ...store.state.settings, ...patch, ...(typeof ev?.seq === 'number' ? { seq: ev.seq } : {}) };
}
