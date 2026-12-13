// What the person has typed or picked in an open block and not yet sent: its draft, kept by the block's item id, so a
// redraw (a revision, a resync) keeps it. Split out of app/js/blocks.mjs.

export const drafts = new Map(); // item id → local, unsent input
/** What each choice and form held as it was first drawn (wordsIn). @type {Map<string, string>} */
const started = new Map();
export const draft = (id, init) => {
  if (!drafts.has(id)) {
    drafts.set(id, init());
    started.set(id, wordsIn(drafts.get(id)));
  }
  return drafts.get(id);
};
/** What’s picked or filled in a choice or a form, to compare with how it started (unsent.mjs). @param {any} d */
export const wordsIn = (d) => JSON.stringify([[...(d.selected ?? [])].sort(), d.otherOn ? d.other?.trim() : '', d.values]);
/** @param {string} id */
export const startedAs = (id) => started.get(id);
