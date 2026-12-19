// One queue per repository for the git commands that make or delete a child’s branch (#2513). Every child’s branch is
// `postbox/<name>`, so all their reflogs sit in one folder, and git removes that folder when the last branch in it goes,
// while another command is about to write into it: `git worktree add -b` then fails with “unable to append to
// .git/logs/refs/heads/postbox/<name>”. Git doesn’t guard against it (a held lock file doesn’t cause it), so these
// commands run one at a time in a repository. It runs where the agents do: here, or in a host’s daemon.

/** The last command queued in each repository, until it ends. @type {Map<string, Promise<unknown>>} */
const tails = new Map();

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
