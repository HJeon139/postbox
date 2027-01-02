// A background period: what a Claude Code process writes while only its background work runs, between its turns
// (designs/architecture/background-processes.md, “Writes between turns”). Its items carry the id of the turn whose
// period it is, with this suffix, so the room draws them under a sender line of their own.

const SUFFIX = ':bg';

/** The id of the background period that opens when this turn settles. @param {string} turnId */
export const periodId = (turnId) => `${turnId}${SUFFIX}`;

/** Whether an item’s turn id is a background period’s. @param {unknown} turnId */
export const fromBackground = (turnId) => typeof turnId === 'string' && turnId.endsWith(SUFFIX);
