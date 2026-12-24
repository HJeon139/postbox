// One queue per repository for the git commands that add or remove a worktree or change a branch (#2513, #2500).
// Three git races share this folder layout: (1) every child and agent branch is `postbox/<name>`, so all their reflogs
// sit in one folder that git removes when the last branch in it goes, while a concurrent `git worktree add -b` fails
// with “unable to append to .git/logs/refs/heads/postbox/<name>”; (2) `git worktree remove` removes `.git/worktrees/`
// when the last linked worktree goes, while a concurrent `git worktree add` fails with “could not create directory of
// '.git/worktrees/<name>': No such file or directory”; and (3) concurrent `git worktree add` calls with no remove fail
// with “failed to read .git/worktrees/<other>/commondir”. Git doesn’t guard against any of the three (a held lock file
// doesn’t cause them), so these commands run one at a time in a repository. It runs where the agents do: here, or in a
// host’s daemon.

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
