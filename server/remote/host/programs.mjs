// Finding the programs a host runs (#120): node for the runners, the configured nodePath if it runs, else the daemon’s
// own; git for a temporary agent’s move (gitTooOld); and each harness’s CLI, at its configured path and only there,
// else on the login shell’s PATH (login-path.mjs), the daemon’s own, then the folders each CLI’s documented installer
// uses (designs/architecture/remote-hosts.md, “The daemon”). A configured node and each CLI found are asked
// `--version`, from an argument array with a time limit, so the laptop can refuse a `claude` too old for its MCP
// timeout behavior.

import { execFile as nodeExecFile } from 'node:child_process';
import { constants, promises as fsp } from 'node:fs';
import { versionIn } from '../../../shared/cli-version.mjs';
import { checkHostPath } from '../../../shared/remote-settings.mjs';
import { cutText } from '../../../shared/text-parts.mjs';
import { GIT_FLOOR, gitVersionIn, meetsGitFloor } from './bundle-checks.mjs';
import { mergePath } from './login-path.mjs';

/** The oldest Node a runner runs on (the design’s “Finding programs”). */
export const NODE_MAJOR = 22;
/** How long `--version` may take. A CLI’s first run can unpack itself, so it’s generous. */
export const VERSION_TIMEOUT_MS = 10_000;
/** welcome.harnesses[].looked holds at most this many (REMOTE_LIMITS.looked). */
const LOOKED_MAX = 32;

/** Each harness’s program name and the setting that names its path, or null for one only looked for. */
export const HARNESS_PROGRAMS = Object.freeze({
  'claude-code': { program: 'claude', setting: 'claudePath' },
  'kiro-cli': { program: 'kiro-cli', setting: 'kiroPath' },
  codex: { program: 'codex', setting: 'codexPath' },
  'antigravity-cli': { program: 'agy', setting: null },
});

/**
 * @typedef {{ name: string, path: string | null, version: string | null, looked: string[], fromLogin?: number }} HarnessFound
 * @typedef {{ code: string, message: string }} Problem
 * @typedef {{ node: { path: string, version: string }, harnesses: HarnessFound[], problems: Problem[] }} Programs
 * @typedef {(file: string, args: string[], opts: { timeout: number, maxBuffer: number, env?: NodeJS.ProcessEnv },
 *   cb: (err: Error | null, stdout: string, stderr: string) => void) => unknown} ExecFile
 */

/**
 * The folders to look in for a harness, in order: the daemon’s PATH, then the documented install folders.
 * @param {string} home @param {string | undefined} pathVar @param {(dir: string) => Promise<string[]>} listDir
 */
export async function searchFolders(home, pathVar, listDir) {
  const h = home === '/' ? '' : home;
  /** Each Node version’s bin folder under a version manager, newest first. @param {string} dir @param {string} [sub] */
  const versions = async (dir, sub = 'bin') => {
    const names = await listDir(dir).catch(() => []);
    return names
      .filter((n) => /^v?\d+(\.\d+)*$/.test(n))
      .sort((a, b) => compareVersions(b, a))
      .map((n) => `${dir}/${n}/${sub}`);
  };
  const dirs = [
    ...(pathVar ?? '').split(':').filter((d) => d.startsWith('/')),
    `${h}/.local/bin`,
    `${h}/.npm-global/bin`,
    `${h}/.claude/local`,
    ...(await versions(`${h}/.nvm/versions/node`)),
    ...(await versions(`${h}/.local/share/mise/installs/node`)),
    `${h}/.volta/bin`,
    `${h}/.cargo/bin`,
    '/usr/local/bin',
    '/usr/bin',
    '/home/linuxbrew/.linuxbrew/bin',
  ];
  return hostFolders(dirs);
}

/** The folders, without a / at their end, that are host paths, once each. @param {string[]} dirs */
function hostFolders(dirs) {
  return [...new Set(dirs.map((d) => d.replace(/\/+$/, '')).filter((d) => d && checkHostPath(d, 'folder').ok))];
}

/** Compares dotted versions, numerically, ignoring a leading v. @param {string} a @param {string} b */
export function compareVersions(a, b) {
  const pa = a.replace(/^v/, '').split('.').map(Number);
  const pb = b.replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/**
 * Finds node and the harnesses.
 * @param {{ home: string, settings: Record<string, any>, env?: NodeJS.ProcessEnv, execFile?: ExecFile,
 *   isExecutable?: (path: string) => Promise<boolean>, listDir?: (dir: string) => Promise<string[]>,
 *   execPath?: string, nodeVersion?: string, loginPath?: string[] }} opts
 *   execPath and nodeVersion: the Node running the daemon, which runs the runners unless nodePath says otherwise.
 *   loginPath: the login shell’s PATH entries, looked in first, and on the PATH each `--version` runs with, since a
 *   CLI npm installed runs node from its PATH.
 * @returns {Promise<Programs>}
 */
export async function findPrograms({
  home,
  settings,
  env = process.env,
  execFile = /** @type {ExecFile} */ (/** @type {unknown} */ (nodeExecFile)),
  isExecutable = defaultIsExecutable,
  listDir = (dir) => fsp.readdir(dir),
  execPath = process.execPath,
  nodeVersion = process.version,
  loginPath = [],
}) {
  /** @type {Problem[]} */
  const problems = [];
  const runEnv = loginPath.length ? { ...env, PATH: mergePath(loginPath, env.PATH) } : env;
  const version = (path) =>
    new Promise((resolve) => {
      try {
        execFile(path, ['--version'], { timeout: VERSION_TIMEOUT_MS, maxBuffer: 64 * 1024, env: runEnv }, (err, stdout) =>
          resolve(err ? { error: err.message } : { version: versionIn(String(stdout)) }),
        );
      } catch (e) {
        resolve({ error: e.message });
      }
    });

  // Node: the configured one, else the one running this daemon.
  let node = { path: execPath, version: nodeVersion };
  if (settings.nodePath) {
    const r = /** @type {{ version?: string | null, error?: string }} */ (
      (await isExecutable(settings.nodePath)) ? await version(settings.nodePath) : { error: 'it isn’t an executable file' }
    );
    if (r.version) node = { path: settings.nodePath, version: r.version };
    else
      problems.push({
        code: 'no-node',
        message: `The node at ${settings.nodePath} (nodePath) can’t run: ${r.error ?? 'it printed no version'}. Using ${execPath}.`,
      });
  }
  const major = Number(/^v?(\d+)/.exec(node.version)?.[1] ?? 0);
  if (major < NODE_MAJOR)
    problems.push({
      code: 'old-node',
      message: `Node ${node.version} at ${node.path} is older than ${NODE_MAJOR}, which Postbox’s runners need. Install Node ${NODE_MAJOR} or later, or set nodePath.`,
    });

  const gitProblem = gitTooOld(await version('git'));
  if (gitProblem) problems.push(gitProblem);
  const login = hostFolders(loginPath);
  const folders = hostFolders([...login, ...(await searchFolders(home, env.PATH, listDir))]);
  const harnesses = await Promise.all(
    Object.entries(HARNESS_PROGRAMS).map(async ([name, { program, setting }]) => {
      const configured = setting && settings[setting];
      const candidates = configured ? [configured] : folders.map((d) => `${d}/${program}`);
      /** @type {string[]} */
      const looked = [];
      // The login shell’s folders come first, so the first of looked are theirs.
      const fromLogin = () => (configured ? 0 : Math.min(looked.length, login.length));
      for (const path of candidates) {
        if (looked.length < LOOKED_MAX) looked.push(path);
        if (!(await isExecutable(path))) continue;
        const r = /** @type {{ version?: string | null, error?: string }} */ (await version(path));
        if (r.error) problems.push({ code: 'version-failed', message: `${path} --version failed: ${cutText(r.error, 500)}` });
        return { name, path, version: r.version ?? null, looked, fromLogin: fromLogin() };
      }
      if (configured) problems.push({ code: 'not-found', message: `${configured} (${setting}) isn’t an executable file on this host.` });
      return { name, path: null, version: null, looked, fromLogin: fromLogin() };
    }),
  );
  return { node, harnesses, problems: problems.slice(0, 32) };
}

/**
 * Why a temporary agent can’t move between this host and another computer, or null (#2689): its git is under the floor
 * a bundle’s checks need (GIT_FLOOR), which a start would refuse only once an agent tried it. Ubuntu 24.04 LTS ships 2.43.
 * Only the version goes in it, never what git printed besides or an error’s text, which can name a path.
 * @param {{ version?: string | null, error?: string }} git  what `git --version` said
 * @returns {Problem | null}
 */
export function gitTooOld(git) {
  const floor = GIT_FLOOR.join('.');
  const version = gitVersionIn(git.version);
  const cant = `a temporary agent can move between this host and another computer only with git ${floor} or newer`;
  const what = 'Install a newer git on the host. On Ubuntu, the git-core PPA has one: `sudo add-apt-repository ppa:git-core/ppa`, then `sudo apt install git`.';
  if (!version) return { code: 'old-git', message: `git didn’t run on this host, and ${cant}. ${what}` };
  if (meetsGitFloor(version)) return null;
  return { code: 'old-git', message: `This host’s git is ${version}; ${cant}. ${what}` };
}

/** A regular file this user may run. @param {string} path */
async function defaultIsExecutable(path) {
  try {
    const st = await fsp.stat(path);
    if (!st.isFile()) return false;
    await fsp.access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
