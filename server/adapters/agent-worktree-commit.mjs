// The commit at the end of an Antigravity turn in an agent’s own worktree (#1709): what the turn left, on its branch,
// for the person to merge (the person’s decision of 26 November 2026), in the project’s repository and in each of its
// submodules’ (#1856).

import { access, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { withIndexCopy } from '../remote/host/agent-index-copy.mjs';
import { gitTimeoutFor, runGit } from '../remote/host/git-run.mjs';
import { gitlinksAt } from './agent-submodules.mjs';
import { branchFor, sharedFolder, worktreesRootFor } from './agent-worktree.mjs';

/** @typedef {import('./agent-worktree.mjs').Git} Git */

/** git as Postbox runs it (git-run.mjs): an argument array, the repository’s hooks and filters off. @type {Git} */
const defaultGit = (cwd, args, o) => runGit(cwd, args, { ...gitTimeoutFor(args), ...o });

/** Whether a path is there. @param {string} path */
const exists = (path) =>
  access(path).then(
    () => true,
    () => false,
  );

/** A commit’s name as git prints it in full, SHA-1 or SHA-256: nothing else becomes git’s argument. */
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** @typedef {{ top: string, admin: string }} Place  a worktree’s top folder, and its record in the repository it’s of */

/**
 * git pinned to a worktree: run in its record, with that record and the worktree named outright, so nothing in the
 * agent’s folders decides where git works. With index, on that index file in place of the worktree’s own (#1844); with
 * env, under that environment for one command (#1932).
 * @param {Git} git @param {Place} place @param {string} [index]
 */
const pin =
  (git, place, index) =>
  (/** @type {string[]} */ args, /** @type {Record<string, string> | undefined} */ env = undefined) =>
    git(
      place.admin,
      ['--git-dir', place.admin, '--work-tree', place.top, ...args],
      index || env ? { ...(index ? { index } : {}), ...(env ? { env } : {}) } : undefined,
    );

/**
 * Commits what a turn left in an agent’s own worktree, on its branch, so its work reaches the person and the other
 * agents as a commit whether or not it could commit itself (#1709, the person’s decision of 26 November 2026: an agent
 * without Shell would otherwise need a card for every `git commit`). Through runGit, so the repository’s hooks don’t
 * run, and unsigned. The agent is its author, and Postbox its committer, for this commit only.
 *
 * Only in the worktree Postbox made, on the agent’s own branch: git runs in that worktree’s record in the project’s
 * repository, found from the repository itself, with that record and the worktree named outright, never found through
 * anything in the agent’s folders. Nothing for a turn that starts outside a worktree, one that changed nothing, one on
 * another branch or none, or a worktree whose record sets core.worktree.
 *
 * What the turn left in a submodule Postbox put there (agent-submodules.mjs, #1856) is committed first, the same way,
 * in the record the person’s submodule repository keeps, on the branch of the same name there; the project’s commit
 * then names that commit. A submodule left uncommitted (on another branch, half done) says why in the log, and the
 * project’s commit goes on without it. Returns whether it committed in the project’s repository.
 * @param {string} cwd @param {{ id?: string, handle: string }} persona
 * @param {{ id?: string, folder?: string|null } | null | undefined} project @param {string} workRoot
 * @param {{ git?: Git, log?: (line: string) => void, onRefuse?: (r: { where: string, why: string }) => void }} [o]
 */
export async function commitTurn(cwd, persona, project, workRoot, { git = defaultGit, log = (l) => console.error(l), onRefuse } = {}) {
  if (!project?.folder || sharedFolder(cwd, project, workRoot)) return false;
  const refuse = (/** @type {string} */ why, where = cwd) => {
    log(`Postbox didn’t commit @${persona.handle}’s work in ${where}: ${why}, so it stays uncommitted.`);
    onRefuse?.({ where, why });
    return false;
  };
  const place = await recordOf(git, cwd, project.folder, workRoot);
  if (!place) return refuse('its worktree isn’t one the project’s repository lists');
  const turn = { branch: branchFor(persona, project), handle: persona.handle };
  const repo = (await git(project.folder, ['rev-parse', '--show-toplevel'])).stdout.trim();
  /** Each submodule Postbox put there: the commit to name for it now, or null to leave the project’s as it is. @type {Map<string, string|null>} */
  const subs = new Map();
  for (const link of (await gitlinks(pin(git, place))) ?? []) {
    const sub = await recordAt(git, join(place.top, link.path), join(repo, link.path));
    if (!sub) continue;
    const done = await commitIn(git, sub, { ...turn, theirs: join(repo, link.path), nested: true });
    if ('why' in done) refuse(done.why, sub.top);
    subs.set(link.path, await movedOn(pin(git, sub), link.sha));
  }
  const done = await commitIn(git, place, { ...turn, theirs: repo, subs });
  return 'why' in done ? refuse(done.why) : done.committed;
}

/**
 * Runs commitTurn and, when anything stayed uncommitted because Postbox couldn’t commit it, tells both the person (a
 * failed step in the room) and the agent (a notice that wakes it, so it doesn’t assume its branch holds the work).
 * Tells each once for the same refusal, and again only when the folder or reason changes, or once nothing is refused in
 * between (committed or cleaned up). Marks the step `postbox: true` so it doesn’t count as the agent’s own work (#1591).
 * @param {string} cwd
 * @param {{ persona: { id?: string, handle: string }, project?: { id?: string, folder?: string|null } | null, state?: Record<string, any>, saveState?: (patch: Record<string, any>) => void, activity?: (step: any) => void, uncommittedWork?: (refused: { where: string, why: string }[], o: { branch: string }) => void }} ctx
 * @param {string} workRoot @param {{ git?: Git, log?: (line: string) => void }} [o]
 */
export async function commitTurnAndReport(cwd, ctx, workRoot, o = {}) {
  /** @type {{ where: string, why: string }[]} */
  const refused = [];
  const committed = await commitTurn(cwd, ctx.persona, ctx.project, workRoot, { ...o, onRefuse: (r) => refused.push(r) });
  if (!refused.length) {
    if (ctx.state?.uncommittedRefused) {
      ctx.saveState?.({ uncommittedRefused: null });
      ctx.state.uncommittedRefused = null;
    }
    return committed;
  }
  const key = JSON.stringify(refused.map((r) => [r.where, r.why]));
  if (key === ctx.state?.uncommittedRefused) return committed;
  ctx.saveState?.({ uncommittedRefused: key });
  if (ctx.state) ctx.state.uncommittedRefused = key;
  const branch = branchFor(ctx.persona, ctx.project ?? {});
  const reasons = refused.map((r) => `${r.where}: ${r.why}`).join('; ');
  ctx.activity?.({
    id: 'postbox-uncommitted-work',
    label: 'Postbox didn’t commit this turn’s work',
    state: 'failed',
    ms: 0,
    postbox: true,
    detail: `Postbox didn’t commit @${ctx.persona.handle}’s work (${reasons}), so it stays uncommitted on disk and isn’t on branch ${branch}.`,
  });
  ctx.uncommittedWork?.(refused, { branch });
  return committed;
}

/**
 * The commit a submodule is at now, when it’s one the project’s commit should name: a new one that follows the one
 * the worktree’s index names. Null when it hasn’t moved, and when it’s behind or beside that commit, as after the
 * agent merged a branch that moved the submodule on: naming where it stands would take the project’s back.
 * @param {(args: string[]) => ReturnType<Git>} g  git pinned to the submodule @param {string} named
 */
async function movedOn(g, named) {
  const head = (await g(['rev-parse', '--verify', '--quiet', 'HEAD'])).stdout.trim();
  if (!SHA.test(head) || head === named) return null;
  return (await g(['merge-base', '--is-ancestor', named, head])).code === 0 ? head : null;
}

/**
 * @typedef {{ branch: string, handle: string, theirs: string, subs?: Map<string, string|null>, nested?: boolean }} Turn
 *   theirs: the person’s checkout of the same repository; subs: the submodules already committed (commitTurn);
 *   nested: it’s a submodule’s worktree
 */

/**
 * Commits what’s uncommitted in one worktree, on the agent’s branch, from a copy of its index in a folder of Postbox’s
 * own outside the agent’s folders, under git’s lock on the worktree’s own index (agent-index-copy.mjs, #1844). A
 * process the agent left running can’t stage in the worktree’s index while the lock is held, and a gitlink it staged
 * before the copy is checked there like any other; nothing reaches the copy but what was in the index when the lock
 * was taken. Once committed, the copy, which the commit left matching the new commit, becomes the worktree’s index.
 * Returns whether it committed, or why it didn’t when that’s worth the log.
 * @param {Git} git @param {Place} place @param {Turn} turn
 * @returns {Promise<{ committed: boolean } | { why: string }>}
 */
async function commitIn(git, place, turn) {
  const dir = await mkdtemp(join(tmpdir(), 'postbox-commit-')).catch(() => null);
  if (!dir) return { why: 'Postbox couldn’t make a folder for its copy of the index' };
  try {
    const r = await withIndexCopy(place.admin, dir, (index) => commitFrom(git, place, index, turn));
    // This folder is new each turn: naming it would make the same refusal look like a new one, told again every turn.
    return 'why' in r ? { why: r.why.replaceAll(dir, 'Postbox’s temporary folder') } : r;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * commitIn’s commit, every step on the index file named, which only Postbox writes.
 * @param {Git} git @param {Place} place @param {string} index @param {Turn} turn
 * @returns {Promise<{ committed: boolean } | { why: string }>}
 */
async function commitFrom(git, place, index, { branch, handle, theirs, subs = new Map(), nested = false }) {
  const g = pin(git, place, index);
  if (await namesAnotherFolder(g, nested)) return { why: 'its worktree’s record names another folder to work in' };
  // Every untracked file, whatever status.showUntrackedFiles says, or a turn that only made files commits nothing.
  // Unquoted (-z), so a new nested repository shows as a folder whatever its name. A repository nested in the worktree
  // that the index holds (a gitlink) is read by starting git inside it, under the config the agent wrote; the flag
  // stops that, as git’s config can’t once the agent’s .gitmodules asks for it.
  const changed = await g(['status', '--porcelain', '-z', '--ignore-submodules=all', '--untracked-files=all']);
  const entries = changed.stdout.split('\0').filter(Boolean);
  if (changed.code !== 0) return { committed: false };
  // Adding a gitlink starts git inside it too, and add takes no such flag, so the copy of the index is read just
  // before: every gitlink in it is kept out of the add, and one that’s neither a submodule Postbox put there nor one
  // of the project’s own is refused. Nothing written to the worktree’s own index after the copy reaches it, and git
  // refuses to write it at all while Postbox holds its lock (#1844).
  const links = await gitlinks(g);
  const turned = (links ?? []).filter((l) => subs.get(l.path) && subs.get(l.path) !== l.sha);
  if (entries.length === 0 && turned.length === 0) return { committed: false };
  const head = await g(['symbolic-ref', '-q', 'HEAD']);
  if (head.stdout.trim() !== `refs/heads/${branch}`) return { why: 'it isn’t on its own branch' };
  // A conflict, or a merge, rebase or cherry-pick the agent left half done, would be committed as resolved, markers
  // and all. A conflict shows in the status itself, whatever left it (a stash pop leaves no file to see it by).
  const conflicted = entries.some((l) => /^(?:DD|AU|UD|UA|DU|AA|UU) /.test(l));
  const midway = (await inProgress(g, place.admin)) ?? (conflicted ? 'conflict' : null);
  if (midway) return { why: `a ${midway} is in progress there` };
  if (entries.some((l) => l.startsWith('?? ') && l.endsWith('/'))) return { why: 'it holds a repository of its own' };
  const others = (links ?? []).filter((l) => !subs.has(l.path)).map((l) => l.path);
  // By name, not by count, so a path git read as a pattern (one the agent named `vendor/*`) can’t pass as the
  // person’s own `vendor/lib`.
  const own = new Set(links ? (await gitlinksAt(git, theirs, others)).map((l) => l.path) : []);
  if (!links || !others.every((path) => own.has(path))) return { why: 'it holds a repository of its own' };
  const named = turned.map((l) => ({ path: l.path, sha: /** @type {string} */ (subs.get(l.path)) }));
  const staged = await stage(g, links, named);
  if (staged.code !== 0) return refused(staged);
  // A repository made in the worktree after the status, which the add took as a gitlink (#1844).
  const after = await gitlinks(g);
  if (!after || after.some((l) => !links.some((k) => k.path === l.path))) return { why: 'it holds a repository of its own' };
  return record(g, handle, branch);
}

/** Why git’s command failed, for the log: its last line of errors. @param {{ code: number, stderr: string }} r */
const refused = (r) => ({ why: `git refused (${r.stderr.trim().split('\n').at(-1) || `it exited with ${r.code}`})` });

/**
 * Stages everything but the gitlinks, and names each submodule’s new commit. Each gitlink is kept out of the add by
 * name: adding one starts git inside it, under whatever config its folder holds.
 * @param {(args: string[]) => ReturnType<Git>} g  git pinned to the worktree
 * @param {{ path: string }[]} links @param {{ path: string, sha: string }[]} turned
 */
async function stage(g, links, turned) {
  const kept = links.map((l) => `:(top,exclude,literal)${l.path}`);
  let last = await g(kept.length ? ['add', '-A', '--', ':(top)', ...kept] : ['add', '-A']);
  for (const t of turned) if (last.code === 0) last = await g(['update-index', '--cacheinfo', `160000,${t.sha},${t.path}`]);
  return last;
}

/**
 * Makes the commit of what’s staged, as Postbox, for the agent, without moving its branch: land moves it, once the
 * commit’s index is the worktree’s (agent-index-copy.mjs, #1932). From the old tip to the new
 * one only, so a commit the agent made meanwhile is never overwritten.
 * @param {(args: string[], env?: Record<string, string>) => ReturnType<Git>} g  git pinned to the worktree
 * @param {string} handle @param {string} branch
 * @returns {Promise<import('../remote/host/agent-index-copy.mjs').Made>}
 */
async function record(g, handle, branch) {
  // The agent as author and Postbox as committer, through git’s environment, which outranks the repository’s config and
  // any GIT_AUTHOR_* or GIT_COMMITTER_* Postbox itself runs with (the integrator’s review of #2026). Unsigned: signing
  // would run gpg.program, a program from the repository’s or the person’s config, and could wait on a passphrase.
  // Plumbing runs no hooks and no automatic maintenance.
  const identity = {
    GIT_AUTHOR_NAME: `@${handle}`,
    GIT_AUTHOR_EMAIL: `${handle}@postbox.invalid`,
    GIT_COMMITTER_NAME: 'Postbox',
    GIT_COMMITTER_EMAIL: 'postbox@postbox.invalid',
  };
  const message = `@${handle}’s work at the end of a turn`;
  const tree = await g(['write-tree']);
  if (tree.code !== 0) return refused(tree);
  const tip = (await g(['rev-parse', '--verify', '--quiet', 'HEAD'])).stdout.trim();
  // Nothing left to commit, as git commit would refuse: a file the status listed was put back or removed before the add.
  const headTree = SHA.test(tip) ? (await g(['rev-parse', '--verify', '--quiet', `${tip}^{tree}`])).stdout.trim() : '';
  if (headTree && headTree === tree.stdout.trim()) return { committed: false };
  const parent = SHA.test(tip) ? ['-p', tip] : [];
  const made = await g(['-c', 'commit.gpgSign=false', 'commit-tree', tree.stdout.trim(), ...parent, '-m', message], identity);
  const sha = made.stdout.trim();
  if (made.code !== 0 || !SHA.test(sha)) return refused(made);
  return {
    committed: true,
    land: async () => {
      // An empty old value: the branch must not exist yet, for a first commit.
      const moved = await g(['update-ref', '-m', message, `refs/heads/${branch}`, sha, SHA.test(tip) ? tip : '']);
      return moved.code === 0 ? { committed: true } : refused(moved);
    },
  };
}

/**
 * Whether the worktree’s record names another folder to work in (core.worktree). A submodule’s repository always
 * names the person’s checkout of it, in the config all its worktrees share, which the --work-tree given outright
 * overrides: there, only a setting of this worktree’s own counts.
 * @param {(args: string[]) => ReturnType<Git>} g @param {boolean} nested
 */
async function namesAnotherFolder(g, nested) {
  if (!nested) return (await g(['config', '--get', 'core.worktree'])).code === 0;
  const set = await g(['config', '--show-scope', '--get-all', 'core.worktree']);
  return set.stdout.split('\n').some((l) => l.trim() && !l.startsWith('local\t'));
}

/**
 * The repositories the worktree’s index holds (gitlinks), each with the commit it names, or null when the index can’t
 * be read. @param {(args: string[]) => ReturnType<Git>} g
 * @returns {Promise<{ path: string, sha: string }[] | null>}
 */
async function gitlinks(g) {
  const tracked = await g(['ls-files', '--stage', '-z']);
  if (tracked.code !== 0) return null;
  return tracked.stdout.split('\0').flatMap((entry) => {
    const m = /^160000 ([0-9a-f]+) \d\t([\s\S]+)$/.exec(entry);
    return m ? [{ path: m[2], sha: m[1] }] : [];
  });
}

/**
 * The worktree holding cwd, at its top under Postbox’s worktrees folder, and its record in the project’s repository.
 * @param {Git} git @param {string} cwd @param {string} folder @param {string} workRoot
 * @returns {Promise<Place | null>}
 */
async function recordOf(git, cwd, folder, workRoot) {
  const root = resolve(worktreesRootFor(workRoot));
  const [project, entry] = relative(root, resolve(cwd)).split(sep);
  if (!project || !entry || project === '..') return null;
  const top = await realpath(join(root, project, entry)).catch(() => null);
  return top ? recordAt(git, top, folder) : null;
}

/**
 * The record a repository keeps of the worktree at top: the folder under that repository’s worktrees whose gitdir
 * names it. From the person’s checkout of the repository (theirs), outside the agent’s folders. Null when there’s
 * none, when theirs isn’t there, and when a link stands on the way to top, which the agent could have put there.
 * @param {Git} git @param {string} top @param {string} theirs
 * @returns {Promise<Place | null>}
 */
async function recordAt(git, top, theirs) {
  if ((await realpath(top).catch(() => null)) !== top) return null;
  const common = await git(theirs, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (common.code !== 0) return null;
  const records = join(common.stdout.trim(), 'worktrees');
  for (const name of await readdir(records).catch(() => [])) {
    const gitdir = await readFile(join(records, name, 'gitdir'), 'utf8').catch(() => '');
    // Relative to the record, when git writes relative paths (worktree.useRelativePaths).
    if (gitdir.trim() && resolve(join(records, name), gitdir.trim()) === join(top, '.git')) return { top, admin: join(records, name) };
  }
  return null;
}

/** What git leaves half done in a worktree, by the file it keeps while it’s under way. */
const MIDWAY = {
  MERGE_HEAD: 'merge',
  // All a `git merge --squash --autostash` in conflict leaves: what the agent hadn’t committed, until git commit puts it back.
  MERGE_AUTOSTASH: 'merge',
  CHERRY_PICK_HEAD: 'cherry-pick',
  REVERT_HEAD: 'revert',
  'rebase-merge': 'rebase',
  'rebase-apply': 'rebase or am',
  BISECT_START: 'bisect',
};

/**
 * Which operation is half done in the worktree, or null. @param {(args: string[]) => ReturnType<Git>} git  git pinned
 * to the worktree @param {string} cwd  where it runs, which a relative --git-path is from
 */
export async function inProgress(git, cwd) {
  const names = Object.keys(MIDWAY);
  const paths = await git(['rev-parse', ...names.flatMap((n) => ['--git-path', n])]);
  if (paths.code !== 0) return 'git operation';
  const lines = paths.stdout.split('\n');
  for (const [i, name] of names.entries()) if (lines[i] && (await exists(resolve(cwd, lines[i])))) return MIDWAY[/** @type {keyof typeof MIDWAY} */ (name)];
  return null;
}
