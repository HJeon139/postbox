// Ubuntu’s AppArmor restriction stays on after an executable gets its own userns grant (#2888).
import { constants, promises as fs } from 'node:fs';
import { dirname, join } from 'node:path';
import { usernsAdvice } from '../../../shared/host-userns.mjs';

const RESTRICTION = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns';
const PROFILES = '/etc/apparmor.d';

/**
 * @typedef {{ platform?: string, arch?: string, readFile?: (path: string) => Promise<string>, realpath?: (path: string) => Promise<string> }} UsernsProbe
 * @typedef {(path: string) => Promise<boolean>} IsExecutable
 * @typedef {(dir: string) => Promise<string[]>} ListDir
 * @typedef {{paths: string[], names: RegExp, code: string, status: 'absent' | 'uncertain' | 'granted'}} Check
 */

// Ignore quoted delimiters, comments and includes. Only complete rules in the profile itself count.
/** @param {string} text */
function* profiles(text) {
  const tokens =
    /"(?:\\.|[^"\\\n])*"|#.*|\binclude\s+(?:if\s+exists\s+)?(?:<[^<>\n]+>|"[^"\n]+")|@\{[^{}\n]+\}(?:[^\s#",{}]|\{[^{}\s"#]*\})*|[^\s#",{}]+(?:\{[^{}\s"#]*\}[^\s#",{}]*)*|["{},]/g;
  let depth = 0;
  let header = [];
  let rule = [];
  let allow = false;
  let deny = false;
  for (const [token] of text.matchAll(tokens)) {
    if (token.startsWith('#') || /^include\s/.test(token)) continue;
    if (token === '{') {
      if (depth++ === 1) rule = [];
    } else if (token === '}' && depth) {
      if (--depth === 0) {
        yield { header, grants: allow && !deny };
        header = [];
        allow = false;
        deny = false;
      }
    } else if (!depth) {
      if (token === 'profile') header = [token];
      else if (token === ',' && header[0] === 'abi') header = [];
      else header.push(token);
    } else if (depth === 1 && token === ',') {
      const line = rule.join(' ');
      if (/^(?:audit )?(?:allow )?userns$/.test(line)) allow = true;
      if (/^(?:audit )?deny userns\b/.test(line)) deny = true;
      rule = [];
    } else if (depth === 1) rule.push(token);
  }
  if (header.length) yield { header, grants: false };
}

/** Match an AppArmor attachment glob (*, **, ?, {a,b}) against path without regex backtracking.
 * @param {string} glob @param {string} path @param {Set<number>} [from]
 * @returns {Set<number>}
 */
function matchGlob(glob, path, from = new Set([0])) {
  let at = from;
  for (const [token] of glob.matchAll(/\*+|\?|\{[^{}]*\}|[^*?{]+|\{/g)) {
    if (!at.size) break;
    const next = new Set();
    if (token === '?') {
      for (const i of at) if (i < path.length && path[i] !== '/') next.add(i + 1);
    } else if (token.startsWith('*')) {
      const stop = token.length > 1 ? '' : '/';
      for (const i of at) {
        for (let j = i; j <= path.length; j++) {
          if (next.has(j)) break;
          next.add(j);
          if (stop && path[j] === stop) break;
        }
      }
    } else if (token.startsWith('{') && token.endsWith('}')) {
      for (const part of token.slice(1, -1).split(',')) {
        for (const j of matchGlob(part, path, at)) next.add(j);
      }
    } else {
      for (const i of at) if (path.startsWith(token, i)) next.add(i + token.length);
    }
    at = next;
  }
  return at;
}

/** Only an exact attachment can clear the warning. An unclear profile still leaves the start to the harness.
 * @param {string[]} header @param {string} path
 */
function attachment(header, path) {
  const quoted = `"${path}"`;
  const index = header.findIndex((word) => word === path || word === quoted);
  if (index < 0) {
    const program = path.slice(path.lastIndexOf('/'));
    if (header[0] === 'profile' && header[1] === program.slice(1) && !header[2]?.includes('/')) return 'uncertain';
    const pattern = header.some((word) => {
      const raw = word.startsWith('"') && word.endsWith('"') ? word.slice(1, -1) : word;
      if (raw.includes('@{') && raw.endsWith(program)) return true;
      return raw.startsWith('/') && /[*?{]/.test(raw) && matchGlob(raw, path).has(path.length);
    });
    return pattern ? 'uncertain' : null;
  }
  if (index > 0 && (header[0] !== 'profile' || index > 2)) return 'uncertain';
  const tail = header.slice(index + 1).join(' ');
  if (!tail || /^(?:flags\s*=\s*)?\([^()]*\)$/.test(tail)) return 'exact';
  return 'uncertain';
}

const MAX_PROFILE = 128 * 1024;
const MAX_FILES = 512;

/** @param {string} path */
async function readPolicy(path) {
  if (path === RESTRICTION) return fs.readFile(path, 'utf8');
  const file = await fs.open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile()) return '';
    if (stat.size > MAX_PROFILE) throw new Error('Profile too large to inspect.');
    const { buffer, bytesRead } = await file.read(Buffer.alloc(stat.size + 1));
    if (bytesRead !== stat.size) throw new Error('Profile changed while reading.');
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    await file.close();
  }
}

/** @param {ListDir} listDir @param {(path: string) => Promise<string>} readFile
 * @param {Check[]} checks
 */
async function checkProfiles(listDir, readFile, checks) {
  const files = await listDir(PROFILES).catch(() => []);
  const disabled = new Set(await listDir(`${PROFILES}/disable`).catch(() => []));
  const backup = /^\.|\/|~$|\.(?:disabled|bak|old|orig|rej|dpkg-\w+|(?:rpm|pac)(?:new|save))$/;
  const enabled = files.filter((name) => !disabled.has(name) && !backup.test(name));
  const likely = (name) => checks.some((check) => check.names.test(name)) || /userns/i.test(name);
  enabled.sort((a, b) => Number(likely(b)) - Number(likely(a)));
  for (const name of enabled.slice(0, MAX_FILES)) {
    const text = await readFile(`${PROFILES}/${name}`).catch(() => null);
    if (text === null || text.length > MAX_PROFILE) {
      for (const check of checks) if (check.status === 'absent' && check.names.test(name)) check.status = 'uncertain';
      continue;
    }
    for (const { header, grants } of profiles(text)) {
      for (const check of checks) {
        if (check.status === 'granted') continue;
        const matches = check.paths.map((path) => attachment(header, path));
        if (grants && matches.includes('exact')) check.status = 'granted';
        else if (matches.some(Boolean)) check.status = 'uncertain';
      }
    }
    if (checks.every((check) => check.status === 'granted')) return;
  }
  if (enabled.length > MAX_FILES) {
    for (const check of checks) if (check.status === 'absent') check.status = 'uncertain';
  }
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
  { platform = process.platform, arch = process.arch, readFile = readPolicy, realpath = fs.realpath } = {},
) {
  if (platform !== 'linux') return [];
  const codex = harnesses.find((h) => h.name === 'codex')?.path;
  const agy = harnesses.find((h) => h.name === 'antigravity-cli')?.path;
  if (!codex && !agy) return [];
  if ((await readFile(RESTRICTION).catch(() => '')).trim() !== '1') return [];
  const resolve = (path) => realpath(path).catch(() => '');
  /** @type {Check[]} */
  const checks = [];
  if (codex) {
    const system = await firstExecutable(
      folders.map((dir) => join(dir, 'bwrap')),
      isExecutable,
    );
    const bundled = await firstExecutable(bundledPaths(await resolve(codex), arch), isExecutable);
    const paths = await Promise.all([system, bundled].filter(Boolean).map(resolve));
    checks.push({ code: 'userns-codex', names: /bwrap|bubblewrap|codex/i, paths: paths.filter(Boolean), status: 'absent' });
  }
  if (agy) checks.push({ code: 'userns-antigravity', names: /agy|antigravity/i, paths: [await resolve(agy)].filter(Boolean), status: 'absent' });
  const candidates = checks.filter((check) => check.paths.length);
  if (candidates.length) await checkProfiles(listDir, readFile, candidates);
  return checks.filter((check) => check.status !== 'granted').map(({ code, status }) => problem(status === 'uncertain' ? code + '-uncertain' : code));
}
