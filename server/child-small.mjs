// The low-cost model an agent asks for as `small` (designs/architecture/child-sessions.md, “What an agent sees”).

import { tierModel } from './model-tiers.mjs';

/**
 * The low tier’s model (model-tiers.mjs), or null when the harness lists none, or can’t list.
 * @param {any} rt @param {string} backend @param {any} parent  its persona @returns {Promise<string | null>}
 */
export const smallModel = (rt, backend, parent) => tierModel(rt, backend, parent, 'low', 'low');
