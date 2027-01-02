// The low-cost model an agent asks for as `small` (designs/architecture/child-sessions.md, “What an agent sees”), read
// from the models its harness lists as the child starts, never a fixed id: models come and go.

import { familyModel } from './model-family.mjs';

/** The low-cost families, as a model’s id names them. */
const FAMILIES = ['haiku', 'luna', 'hydrogen'];

/**
 * The newest model of a low-cost family that the harness lists now, or null when it lists none, or can’t list. Any of
 * them, as the owner named them together. @param {any} rt @param {string} backend @param {any} parent  its persona
 * @returns {Promise<string | null>}
 */
export const smallModel = (rt, backend, parent) => familyModel(rt, backend, parent, [FAMILIES], 'low');
