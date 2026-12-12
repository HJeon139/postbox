// Erasing a conversation’s threads, with their sessions and apps: what deleting a conversation does, and deleting its
// last agent (#320). Kept apart from server/runtime.mjs, which is at its size; it takes the runtime first. It reads the
// threads and sessions pending, as the deletes that call it do: one made behind a held commit is erased too.

import { setAside } from './review-folders.mjs';
import { dropSchedulesOf } from './scheduled-wakes.mjs';

/**
 * Erases these threads, their sessions and their apps, deepest first. `stopped` names sessions whose kept jobs were
 * stopped already, so none is signaled twice.
 * @param {any} rt  the Runtime  @param {string[]} ids  a conversation’s threads, itself first  @param {string} why
 * @param {string[]} [stopped]
 */
export function eraseThreads(rt, ids, why, stopped = []) {
  // Background jobs Postbox kept running for them would run on with no record (#129).
  rt.stopKeptJobs(
    ids.flatMap((id) => rt.store.pending.thread(id)?.members ?? []).filter((sid) => !stopped.includes(sid)),
    why,
  ).catch((e) => console.error(`Postbox couldn’t stop the background jobs of a removed conversation: ${e.message}`));
  for (const id of ids) {
    for (const sid of rt.store.pending.thread(id)?.members ?? []) {
      // A turn it still has, or a process that outlived its last turn (#1975), would run on for a session that’s gone.
      if (rt.turns?.has(sid) || rt.running?.executionOf(sid)) rt.stop(sid, { silent: true, by: 'you' });
      rt.stopMirrorFor(sid);
      dropSchedulesOf(rt, sid);
      rt.sessions.remove(sid);
    }
    for (const app of Object.values(rt.store.pending.apps())) if (app.threadId === id) rt.store.emit('remove', { kind: 'app', id: app.id });
  }
  // Its reviews’ files are set aside before the threads go, and removed once the erase is on disk.
  const removeReviews = setAside(rt.store, ids);
  // A conversation’s root takes its room’s assets with it (#516 S3, the person’s choice of 2 November 2026); a topic or
  // side thread alone is never a room, so it takes none.
  for (const id of ids) if (!rt.store.pending.thread(id)?.parentId) rt.store.emit('asset.erase', { room: id, at: Date.now() });
  for (const id of [...ids].reverse()) rt.store.emit('remove', { kind: 'thread', id });
  removeReviews().catch((e) =>
    console.error(
      `Postbox couldn’t remove a deleted conversation’s review files yet: ${e.message.replace(/\.$/, '')}. It finishes at the next Retry or start.`,
    ),
  );
}
