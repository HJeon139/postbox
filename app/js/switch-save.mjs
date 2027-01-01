// A control that saves as it’s turned (#2794): Appearance’s mode and “Suggest my next reply”, a room’s stand-in and a
// host’s keep-up-to-date. Each sends its one field. Refused, or its answer lost, it goes back to what the page holds
// as stored, and says why: under it where it can, else in a toast naming the item. Each follows the stream, moving
// only when the stored value changes (designs/architecture/front-end.md, “What a Settings form started from”).

import { toast } from './ui.mjs';

/** What a control says when its save’s answer was lost: the server may have stored it, or not. */
const LOST = 'Postbox didn’t answer, so the change may have been saved. If it was, this page shows it once it hears of it.';

/**
 * Handles a refusal of a control’s save, or the loss of its answer.
 * @template T @param {Promise<T>} request  the save
 * @param {{ putBack: () => void, title: string, said?: (why: string) => boolean }} how
 *   putBack: sets the item’s control, where the page shows it now, to what the page holds as stored; title: the
 *   toast’s, naming the item; said: shows the refusal or the loss under the item’s control, and says whether it could
 * @returns {Promise<T | undefined>}
 */
export const switchSaved = (request, { putBack, title, said = () => false }) =>
  request.catch((e) => {
    // Without a status the server never answered: it may have stored the change, or never had it.
    const refused = Boolean(e?.status) || e?.code === 'kept';
    const why = refused ? [e?.message, e?.next].filter(Boolean).join(' ') : LOST;
    putBack();
    if (!said(why)) toast({ title, text: why, level: 'blocking' });
    return undefined;
  });

/**
 * Sets a control to the stored value (now) when that changed since the control last showed what’s stored
 * (el.dataset.stored, set as it’s drawn), or when forced, as a refusal puts it back: another change heard while the
 * person’s click is on its way leaves what the click shows (#2805, #2808).
 * @param {HTMLElement | null | undefined} el @param {string} now @param {(el: HTMLElement) => void} set @param {boolean} [force]
 */
export const showStored = (el, now, set, force = false) => {
  if (!el || (!force && el.dataset.stored === now)) return;
  el.dataset.stored = now;
  set(el);
};
