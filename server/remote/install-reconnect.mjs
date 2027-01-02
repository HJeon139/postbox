// Install this Postbox and reconnect (#732; designs/architecture/remote-hosts.md, “Keeping a host up to date”): the
// person’s click on a reply whose turn failed because this Postbox’s version isn’t on its host, after the install
// confirm. It installs as Settings › Hosts’ Install… does, which reconnects, then Retries the reply, so its messages go
// once more, labeled as sent again; a Retry refused or failed then still answers the install as done. A failed install
// stays on the reply as its kind, in Postbox’s own words (install-refusal.mjs), and goes no further.

import { offersInstall } from '../../shared/install-offer.mjs';
import { answeredAlready, httpError } from '../helpers.mjs';
import { refusalOf } from './install-refusal.mjs';

/** The installs under way from a reply, by runtime and reply, which a second click joins: one install per reply. */
const underWay = /** @type {WeakMap<object, Map<string, Promise<any>>>} */ (new WeakMap());

/**
 * Installs this Postbox on the failed reply’s host, then retries the reply. Only a reply the runtime recorded as failed
 * there as not installed is taken (shared/install-offer.mjs); the host is the one recorded, never one the page names.
 * A click while one from the same reply is under way (a second tab) gets that one’s answer, and a reply is installed
 * from once. @param {any} rt @param {string} threadId @param {string} itemId
 */
export function installAndRetry(rt, threadId, itemId) {
  const key = `${threadId}/${itemId}`;
  let mine = underWay.get(rt);
  if (!mine) underWay.set(rt, (mine = new Map()));
  const joined = mine.get(key);
  if (joined) return joined;
  const going = installOnce(rt, threadId, itemId).finally(() => mine.delete(key));
  mine.set(key, going);
  return going;
}

/** installAndRetry’s one install. @param {any} rt @param {string} threadId @param {string} itemId */
async function installOnce(rt, threadId, itemId) {
  const it = rt.store.item(threadId, itemId);
  if (!it) throw httpError(404, 'That reply isn’t in this conversation any more.');
  // As written, so a retry or an install still held behind a commit counts.
  const now = rt.store.pending.item(threadId, itemId) ?? it;
  // Retried already: its Retry, or a click in another tab.
  if (now.status === 'retried') throw answeredAlready('That reply was already retried.');
  if (now.remote?.install?.installedAt) throw httpError(409, 'Postbox was already installed from this reply. Retry sends its messages again.');
  if (!offersInstall(it))
    throw httpError(409, 'This reply didn’t fail because this Postbox isn’t installed on its host, so there’s nothing to install for it.');
  const { hostId } = it.remote;
  let result;
  try {
    result = await rt.installHost(hostId);
  } catch (e) {
    note(rt, threadId, itemId, refusalOf(e));
    throw e;
  }
  note(rt, threadId, itemId, { installedAt: Date.now() });
  try {
    await rt.retry(threadId, itemId);
  } catch (e) {
    // Installed all the same, and recorded so: Retry refused it, most often since the person’s Retry or another tab sent
    // it meanwhile, in words for the person. Any other error can name a path here, so it goes to the log alone.
    if (/** @type {any} */ (e)?.status) return { ...result, retried: false, notRetried: String(/** @type {any} */ (e).message) };
    console.error(`Postbox installed from a reply, then couldn’t retry it: ${/** @type {any} */ (e)?.stack ?? e}`);
    return { ...result, retried: false, notRetried: 'Postbox couldn’t send the reply again from here. Press Retry to send it.' };
  }
  return { ...result, retried: true };
}

/**
 * How the install went, on the reply: the failure’s kind and Postbox’s sentences for it, or when it installed. The
 * installer’s own words go only to the page that clicked, in the route’s answer.
 * @param {any} rt @param {string} threadId @param {string} itemId @param {Record<string, any>} install
 */
function note(rt, threadId, itemId, install) {
  // As written, so a patch still held behind a commit isn’t lost (designs/architecture/store.md, “The pending read”).
  const it = rt.store.pending.item(threadId, itemId);
  if (it) rt.threads.patchItem(threadId, itemId, { remote: { ...it.remote, install } });
}
