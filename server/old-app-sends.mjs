// Closes, at startup, the `appsend` cards a data folder from before #1488 still has open, so an old folder loads
// without them raising a need.

const KIND = 'appsend';

/** @param {any} rt */
export function closeOldSendCards(rt) {
  for (const [threadId, list] of Object.entries(rt.s.items))
    for (const it of list) {
      if (it.kind !== KIND || (it.status !== 'open' && typeof it.text === 'string')) continue;
      const n = Array.isArray(it.events) ? it.events.length : 1;
      const text = `${it.title ?? 'An app'} asked to send ${n === 1 ? '1 message' : `${n} messages`} for you, in an older Postbox. Nothing waits on it.`;
      rt.threads.patchItem(threadId, it.id, { ...(it.status === 'open' ? { status: 'declined' } : {}), text });
    }
}
