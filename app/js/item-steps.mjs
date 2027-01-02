// Alt+↑/↓ on a transcript item, in a room the window holds (#866’s W5): by the conversation’s items, not by what’s
// mounted, so it reaches an item the window hasn’t mounted or the page hasn’t loaded yet. An item that draws nothing is
// stepped over (#1911). A press whose load lands after the person went on moves nothing (person-acts.mjs). Home and End: window-keys.mjs.

import { itemsOf, placeIn } from './client.mjs';
import { grow, loadsDone, more } from './open-threads.mjs';
import { acts } from './person-acts.mjs';
import { drawsNothing } from './speaker-line.mjs';
import { jumpTo } from './view-jump.mjs';
import { mountFor } from './window-live.mjs';

/**
 * The id of the next item that draws `step` from item `id`, loading past an edge of what’s loaded; null at the
 * conversation’s end, or when the load brought nothing. @param {string} threadId @param {string} id @param {1 | -1} step
 * @returns {Promise<string | null>}
 */
async function nextId(threadId, id, step) {
  for (;;) {
    const list = itemsOf(threadId);
    const at = placeIn(threadId, id);
    if (at < 0) return null;
    for (let j = at + step; j >= 0 && j < list.length; j += step) if (!drawsNothing(list[j], threadId)) return list[j].id;
    const side = step < 0 ? 'before' : 'after';
    if (!more(threadId, side)) return null;
    // Asked for here, or already on its way for the window (grow doesn’t wait for that one).
    await grow(threadId, side);
    await loadsDone(threadId);
    if (itemsOf(threadId).length === list.length) return null;
  }
}

/** The item with this id in the transcript, mounted first if the window holds it off the page. @param {HTMLElement} main @param {string} id */
const nodeOf = (main, id) => mountFor(id) ?? /** @type {HTMLElement | null} */ (main.querySelector(`:scope > [data-key="${CSS.escape(id)}"]`));

/** Focuses an item and brings it into view, as Alt+↑/↓ does on the page. @param {HTMLElement | null} node */
function land(node) {
  if (!node) return;
  node.focus({ preventScroll: true });
  jumpTo(node, 'nearest');
}

/**
 * Alt+↑ or Alt+↓ from an item of a transcript the window holds: to the previous or next item that draws.
 * @param {HTMLElement} from  the focused item @param {boolean} down
 */
export async function stepItem(from, down) {
  const main = /** @type {HTMLElement} */ (from.parentElement);
  const pressed = acts();
  const id = await nextId(main.dataset.thread ?? '', from.dataset.key ?? '', down ? 1 : -1);
  if (id && acts() === pressed) land(nodeOf(main, id));
}
