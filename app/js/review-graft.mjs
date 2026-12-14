// What keeps part of a review’s block on the page while the rest of it is drawn anew around it: an app’s frame
// (review-app.mjs), or the box of a review full screen (review-full.mjs). Moved from review-app.mjs.

/** An item’s block on the page, when a rerender kept the one that was there: a newer render’s handlers find it here.
 * Held weakly so leaving a room lets its detached block and layer go. @type {Map<string, WeakRef<HTMLElement>>} */
export const onPage = new Map();
/** Keeps an item’s block on the page the one its later renders’ handlers find. @param {string} itemId @param {HTMLElement} block */
export const keepOnPage = (itemId, block) => void onPage.set(itemId, new WeakRef(block));

/** Gives old the attributes of next, and no others. @param {Element} old @param {Element} next */
export function copyAttributes(old, next) {
  for (const a of [...old.attributes]) if (!next.hasAttribute(a.name)) old.removeAttribute(a.name);
  // lint-allow dom: the names and values are copied from the block Postbox’s own render just built with h(), never from agent data.
  for (const a of [...next.attributes]) old.setAttribute(a.name, a.value);
}

/**
 * Makes old look like new, keeping keep where new has slot: on the way down to it, each element takes new’s attributes
 * and its other children. Only the elements around it are rebuilt; keep, an app’s element or the box of a review full
 * screen (review-full.mjs), stays where it is.
 * @param {Element} old @param {Element} next @param {Element} keep @param {Element} slot
 */
export function graft(old, next, keep, slot) {
  if (next === slot) return;
  const oldWay = [...old.children].find((c) => c.contains(keep));
  const newWay = [...next.children].find((c) => c.contains(slot));
  if (!oldWay || !newWay) throw new Error('The review’s block changed shape around its app.');
  copyAttributes(old, next);
  const kids = [...next.childNodes];
  const at = kids.indexOf(newWay);
  for (const c of [...old.childNodes]) if (c !== oldWay) c.remove();
  oldWay.before(...kids.slice(0, at));
  oldWay.after(...kids.slice(at + 1));
  graft(oldWay, newWay, keep, slot);
}
