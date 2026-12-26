// The room’s recorded worktrees and branches, read by agents from the same ledger as Work (#718).

import { cutText } from '../shared/text-parts.mjs';
import { commitStatus, recordedBranches } from '../shared/work-local-only.mjs';
import { publicWork } from './public-state.mjs';

const WORKTREE_PAGE = 20;

/**
 * A bounded view of the calling thread’s conversation, including its side and topic threads.
 * @param {import('./work-service.mjs').Work} work @param {string} threadId @param {any} args
 */
export async function readWorktrees(work, threadId, args) {
  const skip = args?.skip ?? 0;
  if (!Number.isSafeInteger(skip) || skip < 0) return { ok: false, message: 'Use a nonnegative integer for skip.' };
  const room = work.threads.lineage(threadId).at(-1);
  if (!room) return { ok: false, message: 'This conversation’s work isn’t available.' };
  const git = await work.workGit(room);
  const state = work.store.state;
  if (!Object.hasOwn(state.threads, room)) return { ok: false, message: 'This conversation’s work isn’t available.' };
  const entries = publicWork(state, room) ?? [];
  const now = Date.now();
  const groups = recordedBranches(entries, git, now).sort((a, b) => (b.commit.at ?? 0) - (a.commit.at ?? 0));
  const worktrees = groups.slice(skip, skip + WORKTREE_PAGE).map(({ commit, status, head, oldLocalOnly }) => ({
    agent: commit.handle,
    host: commit.host ?? null,
    worktree: status.worktree ? cutText(status.worktree, 1000) : null,
    folder: !status.worktree && commit.cwd ? cutText(commit.cwd, 1000) : null,
    branch: commit.branch || null,
    newestRecorded: head ? { sha: head.sha, pushed: commitStatus(head, git, now).pushed ?? null } : null,
    newestRewritten: status.left ? commit.sha : null,
    oldLocalOnly,
  }));
  const nextSkip = skip + worktrees.length;
  return { ok: true, results: { worktrees, total: groups.length, nextSkip: nextSkip < groups.length ? nextSkip : null } };
}
