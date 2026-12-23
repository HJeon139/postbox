// How long the files a temporary agent left that git ignores are kept (#2594; designs/architecture/disk.md, “What a
// temporary agent leaves”): as long as its conversation. Its kept folder is named for its worktree, `<conversation>-<name>`,
// so a conversation’s go when it’s deleted, and a start clears those of conversations already gone. On this computer:
// a host keeps its own until the owner of that host clears them.

import { lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { worktreesRootFor } from './adapters/agent-worktree.mjs';

/** Where the kept folders are on this computer. @param {string} workRoot */
export const keptRoot = (workRoot) => join(worktreesRootFor(workRoot), 'children', 'kept');

/** Whether a kept folder is of the conversation `is` says it is of: its name is `<conversation>-<name>`. @param {string} name @param {(id: string) => boolean} is */
function ofConversation(name, is) {
  for (let at = name.indexOf('-'); at > 0; at = name.indexOf('-', at + 1)) if (is(name.slice(0, at))) return true;
  return false;
}

/** Removes the kept folders `goes` names. A link is removed, never followed. @param {string} workRoot @param {(name: string) => boolean} goes */
async function removeKept(workRoot, goes) {
  const root = keptRoot(workRoot);
  if (!(await lstat(root).catch(() => null))?.isDirectory()) return; // none yet, or a link Postbox didn’t make
  for (const name of await readdir(root)) if (goes(name)) await rm(join(root, name), { recursive: true, force: true });
}

/** A conversation is deleted: its temporary agents’ kept folders go with it. @param {string} workRoot @param {string} conversation */
export const dropKept = (workRoot, conversation) => removeKept(workRoot, (name) => ofConversation(name, (id) => id === conversation));

/**
 * As Postbox starts: kept folders of conversations that are gone, such as one deleted while it was closing, go. Read from
 * what’s written, so a conversation made behind a held commit keeps its own. Nothing when the store lost some of its log,
 * since a conversation it lost isn’t one the person deleted.
 * @param {import('./store.mjs').Store} store @param {string} workRoot
 */
export async function sweepKept(store, workRoot) {
  if (store.state.incomplete) return;
  await removeKept(workRoot, (name) => !ofConversation(name, (id) => Boolean(store.pending.thread(id))));
}
