// A control that saves as it’s turned (#2794): Appearance’s mode and “Suggest my next reply”, a room’s stand-in and a
// host’s keep-up-to-date. Each sends its one field. Refused, it goes back to what’s stored wherever the page shows it
// for the same item now, and says why: under it where it has a line for that, else in a toast naming the item, never
// under another item’s control. Its answer lost, it stays as turned and says it may have been saved
// (designs/architecture/front-end.md, “What a Settings form started from”).

import { toast } from './ui.mjs';

/** What a control says when its save’s answer was lost: the server may have stored it, or not. */
const LOST = 'Postbox didn’t answer, so the change may have been saved. Reload the page to see what’s stored.';

/**
 * Handles a refusal of a control’s save, or the loss of its answer.
 * @template T @param {Promise<T>} request  the save
 * @param {{ putBack: () => void, title: string, said?: (why: string) => boolean }} how
 *   putBack: sets the item’s control, where the page shows it now, to what’s stored; title: the toast’s, naming the
 *   item; said: shows the refusal or the loss under the item’s control, and says whether it could
 * @returns {Promise<T | undefined>}
 */
export const switchSaved = (request, { putBack, title, said = () => false }) =>
  request.catch((e) => {
    // Without a status the server never answered: it may have stored the change, so the control stays as turned.
    const refused = Boolean(e?.status) || e?.code === 'kept';
    const why = refused ? [e?.message, e?.next].filter(Boolean).join(' ') : LOST;
    if (refused) putBack();
    if (!said(why)) toast({ title, text: why, level: 'blocking' });
    return undefined;
  });
