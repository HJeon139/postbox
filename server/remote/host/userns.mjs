// Ubuntu’s AppArmor restriction stays on after an executable gets its own userns grant (#2888).
import { promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import { usernsAdvice } from '../../../shared/host-userns.mjs';

const RESTRICTION = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns';
const PROFILES = '/etc/apparmor.d';

/**
 * @typedef {{ platform?: string, arch?: string, readFile?: (path: string) => Promise<string>, realpath?: (path: string) => Promise<string> }} UsernsProbe
 * @typedef {(path: string) => Promise<boolean>} IsExecutable
 * @typedef {(dir: string) => Promise<string[]>} ListDir
 */

/**
 * Recognize simple, exact-path grants like Ubuntu’s example. The daemon can read policy files without
 * administrator rights, but cannot tell whether the kernel has loaded them.
 * @param {ListDir} listDir @param {(path: string) => Promise<string>} readFile
 */
async function profilePaths(listDir, readFile) {
  /** @type {Set<string>} */
  const paths = new Set();
  const files = await listDir(PROFILES).catch(() => []);
  const disabled = new Set(await listDir(`${PROFILES}/disable`).catch(() => []));
  for (const name of files) {
    if (!/bwrap|bubblewrap|codex|agy|antigravity|userns/i.test(name) || disabled.has(name)) continue;
    if (/^\.|~$|\.(?:disabled|bak|dpkg-\w+)$/.test(name)) continue;
    const text = await readFile(`${PROFILES}/${name}`).catch(() => '');
    const grants = /^\s*(?:profile\s+[\w.-]+\s+)?("?)(\/[\w.@+/-]+)\1\s+flags=\(unconfined\)\s*\{\s*userns,\s*\}/gm;
    for (const grant of text.replace(/#.*/g, '').matchAll(grants)) paths.add(grant[2]);
  }
  return paths;
}

/** Codex’s native and npm packages (see “Finding programs”). @param {string} exe @param {string} arch */
function bundledPaths(exe, arch) {
  if (!exe) return [];
  const bin = dirname(exe);
  const root = dirname(bin);
  if (exe.endsWith('/bin/codex.js') && (arch === 'x64' || arch === 'arm64')) {
    const platform = arch === 'x64' ? 'x86_64' : 'aarch64';
    const resource = `vendor/${platform}-unknown-linux-musl/codex-resources/bwrap`;
    const pkg = `@openai/codex-linux-${arch}`;
    return [join(root, 'node_modules', pkg, resource), join(root, '../..', pkg, resource), join(root, resource)];
  }
  return [join(bin, 'codex-resources/bwrap'), join(root, 'codex-resources/bwrap'), join(bin, 'bwrap')];
}

/** @param {string[]} paths @param {IsExecutable} isExecutable */
async function firstExecutable(paths, isExecutable) {
  for (const path of paths) if (await isExecutable(path)) return path;
  return null;
}

/** @param {string} code */
function problem(code) {
  const advice = usernsAdvice(code);
  if (!advice) throw new Error(`Unknown user namespace problem “${code}”.`);
  return { code, message: advice.reason };
}

/**
 * @param {import('./programs.mjs').HarnessFound[]} harnesses @param {string[]} folders
 * @param {ListDir} listDir @param {IsExecutable} isExecutable @param {UsernsProbe} [probe]
 * @returns {Promise<import('./programs.mjs').Problem[]>}
 */
export async function usernsProblems(
  harnesses,
  folders,
  listDir,
  isExecutable,
  { platform = process.platform, arch = process.arch, readFile = (p) => fs.readFile(p, 'utf8'), realpath = fs.realpath } = {},
) {
  if (platform !== 'linux') return [];
  const codex = harnesses.find((h) => h.name === 'codex')?.path;
  const agy = harnesses.find((h) => h.name === 'antigravity-cli')?.path;
  if (!codex && !agy) return [];
  if ((await readFile(RESTRICTION).catch(() => '')).trim() !== '1') return [];
  const grants = await profilePaths(listDir, readFile);
  const resolve = (path) => realpath(path).catch(() => '');
  const covered = async (paths) => {
    if (!grants.size) return false;
    const path = await firstExecutable(paths, isExecutable);
    return path !== null && grants.has(await resolve(path));
  };
  const problems = [];
  if (codex) {
    const system = folders.map((dir) => join(dir, 'bwrap'));
    if (!(await covered(system)) && !(await covered(bundledPaths(await resolve(codex), arch)))) problems.push(problem('userns-codex'));
  }
  if (agy && !grants.has(await resolve(agy))) problems.push(problem('userns-antigravity'));
  return problems;
}
