// Erasing a conversation’s threads, with their sessions and apps: what deleting a conversation does, and deleting its
// last agent (#320). Kept apart from server/runtime.mjs, which is at its size; it takes the runtime first. It reads the
// threads and sessions pending, as the deletes that call it do: one made behind a held commit is erased too.

import { dropKept } from './child-kept.mjs';
import { releaseErased } from './erased-files.mjs';
import { removeAside } from './review-folders.mjs';
import { dropSchedulesOf } from './scheduled-wakes.mjs';

/**
 * Erases these threads, their sessions and their apps, deepest first. `stopped` names sessions whose kept jobs were
 * stopped already, so none is signaled twice.
 * @param {any} rt  the Runtime  @param {string[]} ids  a conversation’s threads, itself first  @param {string} why
 * @param {string[]} [stopped]
 */
export function eraseThreads(rt, ids, why, stopped = []) {
  // What they hold is set aside before it’s removed, to read below which files they named (#2230).
  rt.store.emit('file.erase', { threads: ids });
  // Background jobs Postbox kept running for them would run on with no record (#129).
  const sessions = ids.flatMap((id) => rt.store.pending.thread(id)?.members ?? []).filter((sid) => !stopped.includes(sid));
  rt.remote?.dropJobs(sessions);
  rt.stopKeptJobs(sessions, why).catch((e) => console.error(`Postbox couldn’t stop the background jobs of a removed conversation: ${e.message}`));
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
  // A conversation’s root takes its room’s assets with it (#516 S3, the person’s choice of 2 November 2026); a topic or
  // side thread alone is never a room, so it takes none.
  for (const id of ids) if (!rt.store.pending.thread(id)?.parentId) rt.store.emit('asset.erase', { room: id, at: Date.now() });
  // And what its temporary agents left that git ignores (child-kept.mjs, #2594).
  for (const id of ids)
    if (!rt.store.pending.thread(id)?.parentId && rt.config?.workRoot)
      dropKept(rt.config.workRoot, id).catch((e) =>
        console.error(`Postbox couldn’t remove a deleted conversation’s kept files yet: ${e.message}. It tries again at the next start.`),
      );
  for (const id of [...ids].reverse()) rt.store.emit('remove', { kind: 'thread', id });
  releaseErased(rt.store).catch((e) =>
    console.error(`Postbox couldn’t release a deleted conversation’s files yet: ${e.message}. It finishes at the next start.`),
  );
  // Its reviews’ files were set aside before any of this (withReviewsAside), and go once the erase is on disk.
  removeAside(rt.store, ids).catch((e) =>
    console.error(
      `Postbox couldn’t remove a deleted conversation’s review files yet: ${e.message.replace(/\.$/, '')}. It finishes at the next Retry or start.`,
    ),
  );
}
