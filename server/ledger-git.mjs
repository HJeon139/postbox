// The work ledger’s git reading (#132): commits with their files, and where each file and commit stands now. Its git
// commands run read-only, without git’s optional locks, so an agent’s own git never waits on Postbox; runGit, its
// runner, also makes Antigravity agents’ worktrees (agent-worktree.mjs, #1709). Moved from server/ledger.mjs, whose
// Ledger keeps a method that delegates to each function here.

import { execFile } from 'node:child_process';
import { dirname, relative, resolve, sep } from 'node:path';
import { cutText } from '../shared/text-parts.mjs';
import { lasting } from '../shared/work.mjs';
import { newId } from './store.mjs';

export const clip = (s, n) => {
  const t = String(s ?? '');
  return t.length > n ? `${cutText(t, n - 1)}…` : t;
};
/** Git’s state is asked for at most this many files per view; the rest show as uncommitted. */
const GIT_FILES = 300;

// Settings that make git run a command, set off for every read here: a repository’s own config can name one, and an
// agent that may only edit files can write that config (#351). Pagers and editors need a terminal, which execFile
// doesn’t give.
const NO_COMMANDS = [
  ['core.fsmonitor', 'false'],
  ['core.hooksPath', '/dev/null'],
  ['diff.external', ''],
  ['log.showSignature', 'false'],
  // No git started inside a repository nested in the folder, whose own config the folder’s writer controls.
  ['diff.ignoreSubmodules', 'all'],
];
/** The subcommands that can run a diff driver or a textconv, which these flags turn off. */
const DIFFS = new Set(['show', 'log', 'diff']);
/**
 * The subcommands that read a nested repository’s state by starting git inside it. The flag, unlike the config above,
 * wins over a `submodule.<name>.ignore` in the folder’s own .gitmodules.
 */
const SUBMODULE_READS = new Set(['status', 'diff']);
/** Pure ref and object-id reads that never inspect blobs or run content filters (#2115). */
const REF_ONLY = new Set(['rev-parse', 'symbolic-ref', 'for-each-ref', 'branch', 'rev-list']);

/** One git process, as execFile runs it; tests pass a fake. */
function gitOnce(exec, cwd, args, env, timeoutMs) {
  return new Promise((done) => {
    try {
      exec('git', args, { cwd, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, env }, (err, stdout, stderr) => {
        const code = err ? (typeof (/** @type {any} */ (err).code) === 'number' ? /** @type {any} */ (err).code : 1) : 0;
        done({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      });
    } catch (e) {
      done({ code: 127, stdout: '', stderr: e.message });
    }
  });
}

/**
 * Runs git with an argument array, never through a shell. GIT_OPTIONAL_LOCKS=0 keeps `git status` from taking the
 * index lock, so an agent committing at the same moment doesn’t fail on Postbox’s account. Every command a
 * repository’s config could have git run is set off (NO_COMMANDS), through git’s environment config, which wins over
 * the repository’s and takes any key as it is; that includes each content filter the repository names, so a read
 * that hashes a file doesn’t run one. index, when given, is the index file git reads and writes (GIT_INDEX_FILE), in
 * place of the repository’s own (#1844). env sets git’s environment over Postbox’s own, such as the identity of a commit
 * Postbox makes, which nothing in the repository’s config or Postbox’s environment then outranks (#1932); it can’t
 * override the keys set here.
 * @param {string} cwd @param {string[]} args
 * @param {{ timeoutMs?: number, exec?: typeof execFile, index?: string, env?: Record<string, string> }} [opts]
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
export async function runGit(cwd, args, { timeoutMs = 10000, exec = execFile, index, env = {} } = {}) {
  // env over Postbox’s own environment, but under the keys that keep git safe, which no caller turns off.
  const base = { ...process.env, ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', ...(index ? { GIT_INDEX_FILE: index } : {}) };
  const withConfig = (pairs) => ({
    ...base,
    GIT_CONFIG_COUNT: String(pairs.length),
    ...Object.fromEntries(
      pairs.flatMap(([k, v], i) => [
        [`GIT_CONFIG_KEY_${i}`, k],
        [`GIT_CONFIG_VALUE_${i}`, v],
      ]),
    ),
  });
  const [sub, ...rest] = args;
  let off = [];
  if (!REF_ONLY.has(sub)) {
    const named = await gitOnce(exec, cwd, ['config', '--null', '--name-only', '--get-regexp', '^filter\\.'], withConfig(NO_COMMANDS), timeoutMs);
    // A key is filter.<name>.<setting>; the name may hold dots.
    const filters = new Set(
      named.stdout.split('\0').flatMap((k) => (k.startsWith('filter.') && k.lastIndexOf('.') > 6 ? [k.slice(7, k.lastIndexOf('.'))] : [])),
    );
    off = [...filters]
      .flatMap((f) => ['clean', 'smudge', 'process'].map((k) => [`filter.${f}.${k}`, '']))
      .concat([...filters].map((f) => [`filter.${f}.required`, 'false']));
  }
  const flags = [...(DIFFS.has(sub) ? ['--no-ext-diff', '--no-textconv'] : []), ...(SUBMODULE_READS.has(sub) ? ['--ignore-submodules=all'] : [])];
  const argv = flags.length ? [sub, ...flags, ...rest] : args;
  return gitOnce(exec, cwd, argv, withConfig([...NO_COMMANDS, ...off]), timeoutMs);
}

/**
 * A commit’s sha as git abbreviates or prints it, SHA-1 (40) or SHA-256 (64). Anything else is refused before it becomes
 * git’s argument (#351).
 */
const SHA = /^[0-9a-f]{7,64}$/;

/**
 * One `push` entry for each push a command made (#978), on the first branch it sent to, else namedBranch: the one
 * Claude Code’s gitOperation or the commit named. O(pushes).
 * @param {import('../shared/git-push.mjs').Push[]} pushes
 */
export function recordPushes(ledger, turn, cmdId, pushes, namedBranch, cwd) {
  for (const p of pushes) {
    const branch = p.branch || namedBranch;
    const remote = p.remote ? clip(p.remote, 300) : null;
    const entry = { kind: 'push', id: newId('wp'), commandId: cmdId, branch: clip(branch, 200), remote, refs: p.refs.slice(0, 20), cwd };
    ledger.add(turn.work.convId, ledger.base(turn, entry));
  }
}

/** The pushes git reported as sent by a command that then failed or was stopped: no others, and no named branch. */
export function recordLandedPushes(ledger, turn, cmdId, pushes, cwd) {
  recordPushes(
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
  if (!SHA.test(sha)) return;
  const w = turn.work;
  const entry = ledger.add(
    w.convId,
    ledger.base(turn, { kind: 'commit', id: newId('wk'), commandId: cmdId, sha, branch, cwd, message: clip(message, 300), files: [], added: 0, deleted: 0 }),
  );
  // A host’s repository isn’t here (#120): its files and lines stay unknown, rather than asking git here about that path.
  if (!cwd || w.host) return;
  const r = await ledger.git(cwd, ['show', '--no-color', '--no-renames', '--numstat', '--format=%H%x1f%s', sha]);
  if (r.code !== 0) return;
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
  ledger.patch(w.convId, entry.id, {
    sha: /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(full) ? full : sha,
    message: clip(subject || message, 300),
    files: files.slice(0, 500),
    added: files.reduce((n, f) => n + f.added, 0),
    deleted: files.reduce((n, f) => n + f.deleted, 0),
  });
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
  if (!SHA.test(sha)) return false;
  const key = `${root}:${sha}`;
  if (ledger.pushedCache.has(key)) return true;
  const r = await ledger.git(root, ['branch', '-r', '--contains', sha]);
  const yes = r.code === 0 && r.stdout.trim().length > 0;
  if (yes) ledger.pushedCache.add(key);
  return yes;
}

/**
 * Where each file and commit stands now: { files: { [id]: { state, commit?, untracked? } }, commits: { [id]: { pushed } },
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
  for (const c of commits) {
    const root = c.cwd && !c.host ? await ledger.rootOf(c.cwd) : null;
    if (root && !byRoot.has(root)) byRoot.set(root, []);
  }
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
  for (const c of commits) {
    // Git here can’t say whether a host’s commit is on a remote (#120): null, so the view doesn’t guess.
    if (c.host) {
      out.commits[c.id] = { pushed: null };
      continue;
    }
    const root = c.cwd ? await ledger.rootOf(c.cwd) : null;
    out.commits[c.id] = { pushed: root ? await ledger.pushed(root, c.sha) : false };
  }
  return out;
}
