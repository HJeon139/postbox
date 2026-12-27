// What a turn committed, counted for the private review note (#2824, designs/architecture/child-sessions.md, “A
// private reminder after a commit”). A size Postbox couldn’t count adds nothing.
import { readCommit } from './ledger-git.mjs';

/** Lines added and deleted in a commit the ledger recorded: 0 when git couldn’t count them, as on a host. @param {any} c */
const counted = (c) => (c.added ?? 0) + (c.deleted ?? 0);

/**
 * Lines added and deleted in the commit Antigravity landed at the turn’s end, which the ledger doesn’t record, read as
 * the ledger reads its own. 0 on a host, whose repository isn’t on this computer, and when git can’t read it here.
 * @param {any} rt @param {any} w the turn’s work @param {string} sha
 */
async function landedLines(rt, w, sha) {
  const folder = w.folder ?? w.projectFolder;
  if (w.host || !folder) return 0;
  const read = await readCommit(rt.ledger.git, folder, sha);
  return read ? read.added + read.deleted : 0;
}

/** The lines Postbox counted in the turn’s commit. @param {any} rt @param {any} turn @param {any} commit */
export async function countedLines(rt, turn, commit) {
  return turn.autoCommit ? landedLines(rt, turn.work, commit.sha) : counted(commit);
}
