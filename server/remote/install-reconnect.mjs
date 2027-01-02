// Install this Postbox and reconnect (#732; designs/architecture/remote-hosts.md, “Keeping a host up to date”): the
// person’s click on a reply whose turn failed because this Postbox’s version isn’t on its host, after the install
// confirm. It installs as Settings › Hosts’ Install… does, which reconnects, then Retries the reply, so its messages go
// once more, labeled as sent again. A failed install stays on the reply with the installer’s reason, and goes no further.

import { offersInstall } from '../../shared/install-offer.mjs';
import { httpError } from '../helpers.mjs';

/**
 * Installs this Postbox on the failed reply’s host, then retries the reply. Only a reply the runtime recorded as failed
 * there as not installed is taken (shared/install-offer.mjs); the host is the one recorded, never one the page names.
 * @param {any} rt @param {string} threadId @param {string} itemId
 */
export async function installAndRetry(rt, threadId, itemId) {
  const it = rt.store.item(threadId, itemId);
  if (!it) throw httpError(404, 'That reply isn’t in this conversation any more.');
  if (!offersInstall(it))
    throw httpError(409, 'This reply didn’t fail because this Postbox isn’t installed on its host, so there’s nothing to install for it.');
  const { hostId } = it.remote;
  let result;
  try {
    result = await rt.installHost(hostId);
  } catch (e) {
    note(rt, threadId, itemId, { error: String(e?.message ?? e), next: e?.next ?? null });
    throw e;
  }
  note(rt, threadId, itemId, { installedAt: Date.now() });
  await rt.retry(threadId, itemId);
  return { ...result, retried: true };
}

/**
 * How the install went, on the reply: the installer’s reason and next step, or when it installed.
 * @param {any} rt @param {string} threadId @param {string} itemId @param {Record<string, any>} install
 */
function note(rt, threadId, itemId, install) {
  // As written, so a patch still held behind a commit isn’t lost (designs/architecture/store.md, “The pending read”).
  const it = rt.store.pending.item(threadId, itemId);
  if (it) rt.threads.patchItem(threadId, itemId, { remote: { ...it.remote, install } });
}
