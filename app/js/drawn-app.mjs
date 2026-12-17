// The app an item’s node draws, and what of that app the node was drawn from, so the transcript can tell when a
// change to the app means drawing the item again.

import { viewing } from './app-viewing.mjs';

/** What of an app its item’s node shows. @param {any} app @param {any} [item] */
export const appSig = (app, item) => {
  const older = item?.block?.type === 'app' && viewing.has(app.id) && viewing.get(app.id) !== app.current;
  return JSON.stringify([
    app.current,
    app.versions?.length,
    older ? null : app.check?.status,
    older ? null : (app.check?.problems?.length ?? 0),
    app.retired?.at ?? null,
  ]);
};

/** The id of the app a block draws: an app’s own, or an app review’s (#857). @param {import('/shared/stored-types.mjs').Item} it */
export const drawnApp = (it) => {
  if (it.kind !== 'block' || !it.valid || !it.block) return null;
  if (it.block.type === 'app') return it.block.id;
  if (it.block.type === 'review' && it.block.format === 'app') return it.block.appId;
  return null;
};
