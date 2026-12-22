// The page’s settings (PUT /api/settings): what the person chose that holds for all of Postbox, such as light or dark,
// and how many temporary agents start at once on this computer (#2576).

import { checkHelpersAtOnce, RANGES } from '../shared/remote-settings.mjs';
import { httpError } from './helpers.mjs';

/**
 * Saves the settings a request names, and answers with all of them.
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
  store.emit('settings', patch);
  return store.state.settings;
}
