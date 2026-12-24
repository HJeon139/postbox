// How Postbox runs git, here and on a host (the daemon’s bundle holds this folder): without git’s optional locks, and with
// every command a repository’s config could have it run set off. The work ledger reads with it (server/ledger-git.mjs,
// #132), and agents’ worktrees are made with it (agent-worktree.mjs, #1709; child-place.mjs, #1614).

import { execFile, spawn } from 'node:child_process';

/** How long git may take over a whole worktree: it writes, deletes or reads every file, which a large repository needs time for. */
export const WHOLE_TIMEOUT_MS = 5 * 60_000;
/** How long git may take for these arguments: adding or removing a worktree gets WHOLE_TIMEOUT_MS, anything else runGit’s own. @param {string[]} args */
export const gitTimeoutFor = (args) => (args.includes('worktree') && (args.includes('add') || args.includes('remove')) ? { timeoutMs: WHOLE_TIMEOUT_MS } : {});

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
/**
 * What else is set off for a command in a repository that holds what came from another computer (#2592;
 * designs/architecture/child-sessions.md, “On another computer”, the third security rule), whose config a child there
 * can write: no system or global config, no program its config names to sign a commit or list another repository’s
 * refs, no transport but a local file, so a URL its config rewrites reaches no other computer and runs no ssh, and no
 * housekeeping of git’s own.
 */
const FOREIGN_CONFIG = [
  ['commit.gpgSign', 'false'],
  ['tag.gpgSign', 'false'],
  // A fetch reads it only from the repository fetched into: a quarantine, whose config only Postbox writes, and a cache
  // that lends objects from elsewhere is refused (bundle-quarantine.mjs). Kept for every other command.
  ['core.alternateRefsCommand', ''],
  // No housekeeping a fetch or a commit starts on its own, and none in the background, where it would run outside the
  // repository’s queue: a cache’s is run in it, on purpose (child-bundle.mjs, prune).
  ['gc.auto', '0'],
  ['maintenance.auto', 'false'],
  ['gc.autoDetach', 'false'],
  ['maintenance.autoDetach', 'false'],
];
const FOREIGN_ENV = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_ALLOW_PROTOCOL: 'file' };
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
function gitOnce(exec, cwd, args, env, timeoutMs, program = 'git') {
  return new Promise((done) => {
    try {
      exec(program, args, { cwd, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, env }, (err, stdout, stderr) => {
        const code = err ? (typeof (/** @type {any} */ (err).code) === 'number' ? /** @type {any} */ (err).code : 1) : 0;
        done({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
      });
    } catch (e) {
      done({ code: 127, stdout: '', stderr: e.message });
    }
  });
}

/**
 * One git process whose output is read as it comes, a NUL-separated record at a time, so a list of every file in a
 * large tree never has to fit in memory or under a buffer’s limit. Its stdout isn’t kept. @param {string} program
 * @param {string} cwd @param {string[]} args @param {NodeJS.ProcessEnv} env @param {number} timeoutMs
 * @param {(record: string) => void} each @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
function gitEach(program, cwd, args, env, timeoutMs, each) {
  return new Promise((done, fail) => {
    const child = spawn(program, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    let rest = '';
    let stderr = '';
    /** @type {unknown} */
    let thrown = null;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (/** @type {string} */ d) => {
      const records = (rest + d).split('\0');
      rest = records.pop() ?? '';
      try {
        for (const r of records) each(r);
      } catch (e) {
        thrown = e;
        child.kill('SIGKILL');
      }
    });
    child.stderr.on('data', (d) => void (stderr = (stderr + d).slice(-64 * 1024)));
    child.on('error', (e) => {
      clearTimeout(timer);
      done({ code: 127, stdout: '', stderr: e.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (thrown) return fail(thrown);
      try {
        if (rest && code === 0) each(rest);
      } catch (e) {
        return fail(e);
      }
      done({ code: code ?? 1, stdout: '', stderr });
    });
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
 * override the keys set here. foreign runs it as in a repository that holds what came from another computer
 * (FOREIGN_CONFIG). program: git’s full path, as pinned (bundle-selftest.mjs). each: reads the output a NUL-separated
 * record at a time (gitEach), for a list as long as a tree.
 * @param {string} cwd @param {string[]} args
 * @param {{ timeoutMs?: number, exec?: typeof execFile, index?: string, env?: Record<string, string>, foreign?: boolean,
 *   program?: string, each?: (record: string) => void }} [opts]
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
export async function runGit(cwd, args, { timeoutMs = 10000, exec = execFile, index, env = {}, foreign = false, program = 'git', each } = {}) {
  // env over Postbox’s own environment, but under the keys that keep git safe, which no caller turns off.
  const base = {
    ...process.env,
    ...env,
    ...(foreign ? FOREIGN_ENV : {}),
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
    ...(index ? { GIT_INDEX_FILE: index } : {}),
  };
  const always = foreign ? [...NO_COMMANDS, ...FOREIGN_CONFIG] : NO_COMMANDS;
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
    const named = await gitOnce(exec, cwd, ['config', '--null', '--name-only', '--get-regexp', '^filter\\.'], withConfig(always), timeoutMs, program);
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
  const envOf = withConfig([...always, ...off]);
  return each ? gitEach(program, cwd, argv, envOf, timeoutMs, each) : gitOnce(exec, cwd, argv, envOf, timeoutMs, program);
}
