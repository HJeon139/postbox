// The room’s registry of branches, read from the work ledger (#718): each agent’s commits by branch and folder, which
// commit is the newest recorded on a branch, and which unpushed work is over a day old. The Work view’s version-control
// list shows it, so nothing is recorded twice and nothing new waits on the person.

/** How old an unpushed commit may be before the list says so. */
export const LOCAL_ONLY_MS = 24 * 60 * 60 * 1000;

/**
 * The git observations are current when available. Recorded worktree and rewrite information survives an unavailable
 * checkout. Older entries use their command folder only to group records that can’t be placed more precisely.
 * @param {any} commit @param {any} [git] @param {number} [now]
 */
export function commitStatus(commit, git, now = Date.now()) {
  const observed = git?.commits?.[commit.id];
  const pushed = observed?.pushed;
  // Git’s answer now, when it has one: a commit that left its branch can be back on one.
  const left = Boolean(observed?.left || (typeof pushed !== 'boolean' && commit.left));
  return {
    worktree: observed?.worktree ?? commit.worktree ?? null,
    left,
    pushed,
    localOnly: localOnly(pushed, commit.at, now),
  };
}

/**
 * The recorded commits that aren’t work left on this computer, though git finds them on no remote now: one that left its
 * named branch for a newer one there (amended, rebased, squashed), and one whose branch was pushed after it was made (merged,
 * and its branch deleted). A commit that left with nothing newer in its place is work that could be lost.
 * @param {any[]} entries @param {any} [git] @returns {Set<string>}
 */
export function settledIds(entries, git) {
  const branchOf = (/** @type {any} */ e) => JSON.stringify([e.handle, e.host?.id, e.branch]);
  /** @type {Map<string, number>} */ const kept = new Map();
  /** @type {Map<string, number>} */ const sent = new Map();
  const sentBy = new Set();
  for (const e of entries) {
    const key = branchOf(e);
    if (e.kind === 'push' && e.branch) {
      sent.set(key, Math.max(sent.get(key) ?? 0, e.at ?? 0));
      sentBy.add(JSON.stringify([key, e.commandId]));
    } else if (e.kind === 'commit' && !commitStatus(e, git).left) kept.set(key, Math.max(kept.get(key) ?? 0, e.at ?? 0));
  }
  const settled = (/** @type {any} */ c) => {
    const key = branchOf(c);
    const at = c.at ?? 0;
    if ((sent.get(key) ?? -1) >= at || sentBy.has(JSON.stringify([key, c.commandId]))) return true;
    // Detached heads share the empty branch name, so a later detached commit is other work, never this one rewritten.
    return Boolean(c.branch) && commitStatus(c, git).left && (kept.get(key) ?? -1) >= at;
  };
  return new Set(entries.filter((e) => e.kind === 'commit' && settled(e)).map((e) => e.id));
}

/** The room’s recorded branches, grouped by agent, host and Git’s checkout root. @param {any[]} entries */
export function recordedBranches(entries, git, now) {
  /** @type {Map<string, { commit: any, status: ReturnType<typeof commitStatus>, head: any, oldLocalOnly: number }>} */
  const branches = new Map();
  const settled = settledIds(entries, git);
  for (const commit of entries) {
    if (commit.kind !== 'commit') continue;
    const status = commitStatus(commit, git, now);
    const key = JSON.stringify([commit.handle, commit.host?.id, status.worktree ?? commit.cwd, commit.branch]);
    const row = branches.get(key) ?? { commit, status, head: null, oldLocalOnly: 0 };
    if ((commit.at ?? 0) >= (row.commit.at ?? 0)) {
      row.commit = commit;
      row.status = status;
    }
    if (!status.left && (!row.head || (commit.at ?? 0) >= (row.head.at ?? 0))) row.head = commit;
    if (status.localOnly && !settled.has(commit.id)) row.oldLocalOnly++;
    branches.set(key, row);
  }
  return [...branches.values()];
}

/** The ids of the newest recorded commits still on a branch, across the whole room. @param {any[]} entries */
export function headIds(entries, git, now = Date.now()) {
  return new Set(
    recordedBranches(entries, git, now)
      .filter(({ head }) => head?.branch)
      .map(({ head }) => head.id),
  );
}

/**
 * Whether a commit is over a day old and git finds it unpushed now (the ledger doesn’t know since when: a pushed commit can become unpushed). Git said it isn’t pushed (`pushed === false`); with no answer
 * (null or undefined), the list can’t say.
 * @param {boolean | null | undefined} pushed @param {number | undefined} at @param {number} now
 */
export const localOnly = (pushed, at, now) => pushed === false && typeof at === 'number' && now - at > LOCAL_ONLY_MS;
