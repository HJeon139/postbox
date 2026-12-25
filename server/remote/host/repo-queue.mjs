// One queue per repository for git commands that add or remove a worktree or change a branch (#2513, #2500).
// Git doesn’t guard three races on this layout: deleting the last `postbox/<name>` branch removes its reflog folder,
// removing the last linked worktree deletes `.git/worktrees/`, and concurrent `worktree add` calls race on
// `.git/worktrees/<other>/commondir`. All three fail concurrent commands, so these run one at a time per repository,
// here or in a host’s daemon.

/** @typedef {import('../../adapters/agent-worktree.mjs').Git} Git */

/** The last command queued in each repository, until it ends. @type {Map<string, Promise<unknown>>} */
const tails = new Map();

/**
 * The queue a repository’s worktree and branch changes wait in: its common git dir, where `.git/worktrees/`, its
 * branches and their reflogs are. Each linked worktree of it has a top of its own, so keying by the top let children of
 * agents in two worktrees race (#2513). The top, where git can’t say. @param {Git} git @param {string} repo @returns {Promise<string>}
 */
export async function queueOf(git, repo) {
  const common = await git(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  return (common.code === 0 && common.stdout.trim()) || repo;
}

/**
 * Runs `task` after every earlier one for `repo` has ended, whether it succeeded or not, and answers as `task` does.
 * @template T
 * @param {string} repo the repository’s common git dir, which its linked worktrees share
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
export function inRepoQueue(repo, task) {
  const run = (tails.get(repo) ?? Promise.resolve()).then(task);
  const tail = run.catch(() => {}); // the caller gets the failure through `run`; the queue only waits for the end
  tails.set(repo, tail);
  tail.then(() => {
    if (tails.get(repo) === tail) tails.delete(repo);
  });
  return run;
}

/** How many repositories have a command queued or running: none once every one has ended, so the map doesn’t grow. */
export const busyRepos = () => tails.size;
