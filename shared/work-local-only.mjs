// The room’s registry of branches, read from the work ledger (#718): each agent’s commits by branch and folder, which
// commit is the newest recorded on a branch, and which unpushed work is over a day old. The Work view’s version-control
// list shows it, so nothing is recorded twice and nothing new waits on the person.

/** How old an unpushed commit may be before the list says so. */
export const LOCAL_ONLY_MS = 24 * 60 * 60 * 1000;

/**
 * The ids of each branch’s newest recorded commit (the ledger sees only commits made in agents’ commands, so git’s own head
 * may be later), by agent and folder (two agents’ worktrees on one branch name are two
 * branches). A commit that left its branch has none.
 * @param {{ id: string, kind: string, handle?: string, cwd?: string, branch?: string, at?: number, left?: boolean }[]} entries
 */
export function headIds(entries) {
  /** @type {Map<string, { id: string, at: number }>} */ const newest = new Map();
  for (const c of entries) {
    if (c.kind !== 'commit' || !c.branch || c.left) continue;
    const key = JSON.stringify([c.handle, c.cwd, c.branch]);
    const at = c.at ?? 0;
    if (!newest.has(key) || at >= /** @type {any} */ (newest.get(key)).at) newest.set(key, { id: c.id, at });
  }
  return new Set([...newest.values()].map((n) => n.id));
}

/**
 * Whether a commit is over a day old and git finds it unpushed now (the ledger doesn’t know since when: a pushed commit can become unpushed). Git said it isn’t pushed (`pushed === false`); with no answer
 * (null or undefined), the list can’t say.
 * @param {boolean | null | undefined} pushed @param {number | undefined} at @param {number} now
 */
export const localOnly = (pushed, at, now) => pushed === false && typeof at === 'number' && now - at > LOCAL_ONLY_MS;
