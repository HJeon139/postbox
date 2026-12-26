// A control that saves as it’s turned (#2794): Appearance’s mode and “Suggest my next reply”, a room’s stand-in and a
// host’s keep-up-to-date. Each sends its one field. Refused, it goes back to what’s stored wherever the page shows it
// for the same item now, and the refusal says why: under it where it has a line for that, else in a toast naming the
// item, so it never shows under another item’s control (designs/architecture/front-end.md, “What a Settings form
// started from”).

import { toast } from './ui.mjs';

/**
 * Handles a refusal of a control’s save.
 * @template T @param {Promise<T>} request  the save
 * @param {{ putBack: () => void, title: string, said?: (why: string) => boolean }} how
 *   putBack: sets the item’s control, where the page shows it now, to what’s stored; title: the toast’s, naming the
 *   item; said: shows the refusal under the item’s control, and says whether it could
 * @returns {Promise<T | undefined>}
 */
export const switchSaved = (request, { putBack, title, said = () => false }) =>
  request.catch((e) => {
    const why = [e?.message, e?.next].filter(Boolean).join(' ');
    putBack();
    if (!said(why)) toast({ title, text: why, level: 'blocking' });
    return undefined;
  });
