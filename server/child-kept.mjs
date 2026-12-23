// How long the files a temporary agent left that git ignores are kept (#2594; designs/architecture/disk.md, “What a
// temporary agent leaves”): as long as its conversation. Its kept folder is named for its worktree, `<conversation>-<name>`,
// so a conversation’s go when it’s deleted, here and on each host where one of its temporary agents kept files, and a
// start clears those here of conversations already gone.

import { join } from 'node:path';
import { worktreesRootFor } from './adapters/agent-worktree.mjs';
import { closeAt } from './child-places.mjs';
import { dropKeptIn, ofConversation, removeKept } from './remote/host/child-keep.mjs';
import { askPlace } from './remote/hosts-places.mjs';
import { hostOf } from './remote/placement.mjs';

/** Where the kept folders are on this computer. @param {string} workRoot */
export const keptRoot = (workRoot) => join(worktreesRootFor(workRoot), 'children', 'kept');

/** A conversation is deleted: its temporary agents’ kept folders on this computer go with it. @param {string} workRoot @param {string} conversation */
export const dropKept = (workRoot, conversation) => dropKeptIn(keptRoot(workRoot), conversation);

/**
 * A conversation is deleted: its kept folders go here, and on each host its record names (keptOn), whose daemon removes
 * its own. A host out of reach then keeps them, and says nothing. @param {any} rt @param {string} conversation
 * @param {string[]} hosts  where its temporary agents kept files, read before the conversation went
 */
export function dropKeptEverywhere(rt, conversation, hosts) {
  const said = (/** @type {Error} */ e) => console.error(`Postbox couldn’t remove a deleted conversation’s kept files yet: ${e.message}.`);
  if (rt.config?.workRoot) dropKept(rt.config.workRoot, conversation).catch(said);
  for (const hostId of hosts) askPlace(rt.remote.hosts, hostId, { do: 'forget-kept', conversation }).catch(said);
}

/**
 * Closes a temporary agent’s worktree where it is. On a host, its conversation’s record names the host first, whatever
 * comes of the close: one that fails partway, or a delete while it runs, still leaves files there for the delete to
 * clear, and a host with none answers the delete with nothing to do. @param {any} rt @param {any} se @param {any} persona
 * @param {string} message
 */
export function closeKeeping(rt, se, persona, message) {
  const hostId = hostOf(persona);
  if (hostId) keptOnHost(rt, se, hostId);
  return closeAt(rt, persona, message);
}

/** Where a closing temporary agent kept files on a host, on its conversation’s record, for the delete. @param {any} rt @param {any} se @param {string} hostId */
export function keptOnHost(rt, se, hostId) {
  const conv = rt.threads.conversationToWrite(se.threadId);
  rt.threads.patch(conv, (/** @type {any} */ t) => (t.keptOn?.includes(hostId) ? {} : { keptOn: [...(t.keptOn ?? []), hostId] }));
}

/**
 * As Postbox starts: kept folders of conversations that are gone, such as one deleted while it was closing, go. Read from
 * what’s written, so a conversation made behind a held commit keeps its own. Nothing when the store lost some of its log,
 * since a conversation it lost isn’t one the person deleted.
 * @param {import('./store.mjs').Store} store @param {string} workRoot
 */
export async function sweepKept(store, workRoot) {
  if (store.state.incomplete) return;
  await removeKept(keptRoot(workRoot), (name) => !ofConversation(name, (id) => Boolean(store.pending.thread(id))));
}
