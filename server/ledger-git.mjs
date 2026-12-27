// The work ledger’s git reading (#132): commits with their files, and where each file and commit stands now. Its git
// commands run read-only, without git’s optional locks, so an agent’s own git never waits on Postbox (runGit,
// remote/host/git-run.mjs). server/ledger.mjs’s Ledger keeps a method that delegates to each function here.

import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { OBJECT_ID } from '../shared/remote-protocol-observation.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { lasting } from '../shared/work.mjs';
import { gitWorktree, observeCommits } from './remote/host/git-observation.mjs';
import { runGit } from './remote/host/git-run.mjs';
import { newId } from './store.mjs';

export { runGit };

export const clip = (s, n) => {
  const t = String(s ?? '');
  return t.length > n ? `${cutText(t, n - 1)}…` : t;
};
/** Git’s state is asked for at most this many files per view; the rest show as uncommitted. */
const GIT_FILES = 300;

/** The repository a folder’s checkout belongs to (Git’s common folder), which all its worktrees share with their branches, or null. */
async function repositoryAt(ledger, cwd) {
  const r = await ledger.git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const repo = r.stdout.replace(/\n$/, '');
  return r.code === 0 && isAbsolute(repo) ? repo : null;
}

/** The repository of a turn’s folder. A host’s folder isn’t here, so it has none. */
async function repositoryOf(ledger, turn, cwd) {
  return cwd && !turn.work.host ? repositoryAt(ledger, cwd) : null;
}

/**
 * One `push` entry for each push a command made (#978), on the first branch it sent to, else namedBranch: the one
 * Claude Code’s gitOperation or the commit named, with its repository. O(pushes).
 * @param {import('../shared/git-push.mjs').Push[]} pushes
 */
export async function recordPushes(ledger, turn, cmdId, pushes, namedBranch, cwd) {
  const repo = pushes.length ? await repositoryOf(ledger, turn, cwd) : null;
  for (const p of pushes) {
    const branch = p.branch || namedBranch;
    const remote = p.remote ? clip(p.remote, 300) : null;
    const entry = {
      kind: 'push',
      id: newId('wp'),
      commandId: cmdId,
      branch: clip(branch, 200),
      remote,
      refs: p.refs.slice(0, 20),
      cwd,
      ...(repo ? { repo } : {}),
    };
    ledger.add(turn.work.convId, ledger.base(turn, entry));
  }
}

/** The pushes git reported as sent by a command that then failed or was stopped: no others, and no named branch. */
export function recordLandedPushes(ledger, turn, cmdId, pushes, cwd) {
  return recordPushes(
    ledger,
    turn,
    cmdId,
    pushes.filter((p) => p.refs.length > 0),
    '',
    cwd,
  );
}

/** A commit, with its files and lines from git, so they match `git show --numstat`. */
export async function recordCommit(ledger, turn, cmdId, { sha, branch }, cwd, message) {
  // A tool result’s gitOperation is the backend’s word, not git’s: a sha of --output=<file> would have git write a file.
  if (!OBJECT_ID.test(sha)) return;
  const w = turn.work;
  const entry = ledger.add(
    w.convId,
    ledger.base(turn, { kind: 'commit', id: newId('wk'), commandId: cmdId, sha, branch, cwd, message: clip(message, 300), files: [], added: 0, deleted: 0 }),
  );
  // Every commit the turn made, in the order recorded: the review note names the last and counts them all (#2824).
  (w.commits ??= []).push(entry.id);
  // A host’s repository isn’t here (#120): its files and lines stay unknown, rather than asking git here about that path.
  if (!cwd || w.host) return;
  const worktree = await gitWorktree(ledger.git, cwd);
  const repo = worktree && (await repositoryOf(ledger, turn, worktree));
  if (worktree) ledger.patch(w.convId, entry.id, { worktree, ...(repo ? { repo } : {}) });
  const read = await readCommit(ledger.git, cwd, sha);
  if (!read) return;
  ledger.patch(w.convId, entry.id, {
    sha: read.sha,
    message: clip(read.subject || message, 300),
    files: read.files.slice(0, 500),
    added: read.added,
    deleted: read.deleted,
  });
}

/**
 * A commit as `git show --numstat` gives it: its full name, subject, files, and lines added and deleted, a binary file
 * counting none. Null when git can’t read it in that folder.
 * @param {(cwd: string, args: string[]) => Promise<{ code: number|null, stdout: string }>} git @param {string} cwd @param {string} sha
 */
export async function readCommit(git, cwd, sha) {
  if (!OBJECT_ID.test(sha)) return null;
  const r = await git(cwd, ['show', '--no-color', '--no-renames', '--numstat', '--format=%H%x1f%s', sha]);
  if (r.code !== 0) return null;
  const [head, ...rest] = r.stdout.split('\n');
  const [full, subject] = head.split('\x1f');
  const files = rest
    .map((l) => /^(-|\d+)\t(-|\d+)\t(.+)$/.exec(l))
    .filter(Boolean)
    .map((m) => ({
      path: clip(m?.[3], 500),
      added: m?.[1] === '-' ? 0 : Number(m?.[1]),
      deleted: m?.[2] === '-' ? 0 : Number(m?.[2]),
      binary: m?.[1] === '-',
    }));
  return {
    sha: /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(full) ? full : sha,
    subject,
    files,
    added: files.reduce((n, f) => n + f.added, 0),
    deleted: files.reduce((n, f) => n + f.deleted, 0),
  };
}

/** The repository a folder is in (its top folder), or null. A folder with none is asked again after a minute. */
export async function rootOf(ledger, dir) {
  const hit = ledger.roots.get(dir);
  if (hit && (hit.root || ledger.now() - hit.at < 60000)) return hit.root;
  const r = await ledger.git(dir, ['rev-parse', '--show-toplevel']);
  const root = r.code === 0 && r.stdout.trim() ? resolve(r.stdout.trim()) : null;
  ledger.roots.set(dir, { root, at: ledger.now() });
  return root;
}
/** Whether git tracks a file: null outside a repository. */
export async function tracked(ledger, path) {
  const root = await ledger.rootOf(dirname(path));
  if (!root) return null;
  const r = await ledger.git(root, ['ls-files', '--error-unmatch', '--', relative(root, path)]);
  return r.code === 0;
}
export async function pushed(ledger, root, sha) {
  if (!OBJECT_ID.test(sha)) return false;
  const key = `${root}:${sha}`;
  if (ledger.pushedCache.has(key)) return true;
  const r = await ledger.git(root, ['branch', '-r', '--contains', sha]);
  const yes = r.code === 0 && r.stdout.trim().length > 0;
  if (yes) ledger.pushedCache.add(key);
  return yes;
}

/**
 * The states of commits in one checkout or repository. One seen on a remote isn’t asked about again: its branch there
 * is often deleted once it’s merged. The rest are asked together (#2823).
 * @param {any} ledger @param {string} root @param {string[]} shas @returns {Promise<(sha: string) => any>} each one’s state
 */
async function commitStates(ledger, root, shas) {
  const asked = shas.filter((sha) => !ledger.pushedCache.has(`${root}:${sha}`));
  const states = await observeCommits(ledger.git, root, asked);
  for (const [sha, state] of states) if (state.pushed) ledger.pushedCache.add(`${root}:${sha}`);
  const known = { pushed: true, worktree: root };
  return (/** @type {string} */ sha) => states.get(sha) ?? known;
}

/**
 * Each local commit’s state, read in its checkout. One whose checkout is gone or holds another, as a removed worktree’s,
 * a moved one’s, or a new repository made at its path, is read in the repository it recorded, which keeps the worktree’s
 * branches (#2823); without one, its state is unknown.
 * @param {any} ledger @param {any[]} commits @param {Map<string, any[]>} byRoot the checkouts whose files are read too
 */
async function localCommits(ledger, commits, byRoot) {
  /** @type {Record<string, any>} */ const out = {};
  const roots = new Map();
  const repos = new Map();
  /** @type {Map<string, any[]>} */ const asked = new Map();
  for (const c of commits) {
    const cwd = c.worktree ?? c.cwd;
    if (cwd && !roots.has(cwd)) roots.set(cwd, await gitWorktree(ledger.git, cwd));
    const observed = roots.get(cwd);
    if (c.repo && observed && !repos.has(observed)) repos.set(observed, await repositoryAt(ledger, observed));
    const another = c.worktree && (c.worktree !== observed || (c.repo && repos.get(observed) !== c.repo));
    const root = another ? null : observed;
    if (root && !byRoot.has(root)) byRoot.set(root, []);
    if (!root && c.repo && !repos.has(c.repo)) repos.set(c.repo, await repositoryAt(ledger, c.repo));
    // A repository that’s gone too is asked about once, not once for each commit it held.
    const where = root ?? (c.repo && repos.get(c.repo) === c.repo ? c.repo : null);
    if (!where) {
      out[c.id] = { pushed: null, ...(c.worktree ? { worktree: c.worktree } : {}) };
      continue;
    }
    const list = asked.get(where) ?? [];
    if (!list.length) asked.set(where, list);
    list.push(c);
  }
  for (const [where, list] of asked) {
    const states = await commitStates(
      ledger,
      where,
      list.map((c) => c.sha),
    );
    for (const c of list) out[c.id] = c.worktree ? { ...states(c.sha), worktree: c.worktree } : states(c.sha);
  }
  return out;
}

/**
 * Where each file and commit stands now: { files: { [id]: { state, commit?, untracked? } }, commits: { [id]: { pushed, left?, worktree? } },
 * repos: [{ root, branch, upstream }] }. state is uncommitted, committed, pushed, unchanged, ignored or none (not in git).
 */
export async function gitState(ledger, convId) {
  const entries = ledger.s.work?.[convId] ?? []; // the Work view's answer: published only (#601)
  const files = entries.filter((e) => e.kind === 'file');
  const commits = entries.filter((e) => e.kind === 'commit');
  /** @type {Record<string, any>} */
  const out = { files: {}, commits: {}, repos: [] };
  const byRoot = new Map();
  for (const f of files.slice(-GIT_FILES)) {
    if (!lasting(f)) {
      out.files[f.id] = { state: 'unchanged' };
      continue;
    }
    const root = await ledger.rootOf(dirname(f.path));
    if (!root) out.files[f.id] = { state: 'none' };
    else (byRoot.get(root) ?? byRoot.set(root, []).get(root)).push(f);
  }
  Object.assign(
    out.commits,
    await localCommits(
      ledger,
      commits.filter((c) => !c.host),
      byRoot,
    ),
  );
  Object.assign(out.commits, await ledger.remoteCommits(commits.filter((c) => c.host)));
  for (const [root, list] of byRoot) {
    const st = await ledger.git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
    const dirty = new Map();
    if (st.code === 0) {
      const parts = st.stdout.split('\0');
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (p.length < 4) continue;
        dirty.set(p.slice(3), p.slice(0, 2));
        if (p[0] === 'R' || p[0] === 'C') i++; // a rename’s old path follows
      }
    }
    const branch = (await ledger.git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim() || null;
    const up = await ledger.git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);
    out.repos.push({ root, branch, upstream: up.code === 0 ? up.stdout.trim() : null });
    for (const f of list) {
      const rel = relative(root, f.path).split(sep).join('/');
      const code = dirty.get(rel);
      if (code) {
        out.files[f.id] = { state: 'uncommitted', ...(code === '??' ? { untracked: true } : {}) };
        continue;
      }
      const last = (await ledger.git(root, ['log', '-1', '--format=%H', '--', rel])).stdout.trim();
      if (!last) {
        const ignored = (await ledger.git(root, ['check-ignore', '-q', '--', rel])).code === 0;
        out.files[f.id] = { state: ignored ? 'ignored' : f.after?.exists ? 'uncommitted' : 'unchanged' };
        continue;
      }
      out.files[f.id] = { state: (await ledger.pushed(root, last)) ? 'pushed' : 'committed', commit: last };
    }
  }
  return out;
}
