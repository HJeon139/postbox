// `- repo: main` with --issue <n> (#1613): the run’s workspace is this repository, with the issue in ISSUE.md, so a team
// works on a real issue of Postbox’s in place of a small made-up project, and what it makes can become a pull request.
// The workspace has main’s history and no remote, and the sandbox (`- outside: none`, which such a scenario needs)
// keeps its agents out of the other checkouts on this computer and the person’s own Postbox.

import { spawnSync } from 'node:child_process';
import { appendFileSync, constants, cpSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { escapeRegExp } from '../../shared/regex.mjs';

const ROOT = join(import.meta.dirname, '..', '..');

/** @param {string} command @param {string} cwd @param {string[]} args @returns {string} */
function ask(command, cwd, args) {
  const out = spawnSync(command, args, { cwd, encoding: 'utf8' });
  if (out.status !== 0) throw new Error(`${command} ${args[0]} failed in ${cwd}: ${(out.stderr ?? String(out.error)).trim().slice(-300)}`);
  return out.stdout;
}
const git = (/** @type {string} */ cwd, /** @type {string[]} */ args) => ask('git', cwd, args);

/** Whether a scenario’s workspace is this repository. @param {string|undefined} spec @param {string|undefined} outside */
export function repoOf(spec, outside) {
  if (spec === undefined) return false;
  if (spec.trim() !== 'main') throw new Error(`- repo takes “main”, not “${spec.trim()}”.`);
  if (outside !== 'none') throw new Error('- repo needs `- outside: none`, which keeps its agents out of your own checkouts and off GitHub.');
  return true;
}

/** The scenario with the issue its team works on (--issue), which a room on this repository needs and no other takes. @param {any} scenario @param {string|undefined} spec */
export function onIssue(scenario, spec) {
  if (!scenario.repo && spec === undefined) return scenario;
  if (!scenario.repo) throw new Error('--issue is for a scenario with `- repo: main`.');
  if (!/^[1-9]\d*$/.test(spec ?? ''))
    throw new Error(`This scenario’s team works on an issue: name it with --issue, such as --issue 474, not “${spec ?? ''}”.`);
  return { ...scenario, issue: Number(spec) };
}

/** An issue as a file: its title, its text and its comments, oldest first. @param {{ number: number, title: string, body: string, comments: { body: string }[] }} issue */
export const issueText = ({ number, title, body, comments }) =>
  [`# #${number} ${title}`, body.trim(), ...comments.map((c, i) => `## Comment ${i + 1}\n\n${c.body.trim()}`)].join('\n\n').concat('\n');

const readIssue = (/** @type {number} */ n) => JSON.parse(ask('gh', ROOT, ['issue', 'view', String(n), '--json', 'number,title,body,comments']));

/**
 * Puts the repository’s main into an empty workspace repository, with the issue in ISSUE.md and the packages this
 * checkout has beside it. Git ignores both. The packages are linked, so the run’s folder keeps the agents’ work and not
 * 500 MB of packages.
 * @param {string} workspace @param {number} issue @param {string} [root] @param {(issue: number) => any} [read]
 */
export function seedRepo(workspace, issue, root = ROOT, read = readIssue) {
  writeFileSync(join(workspace, 'ISSUE.md'), issueText(read(issue)));
  git(workspace, ['fetch', '-q', '--no-tags', root, 'refs/remotes/origin/main']);
  git(workspace, ['checkout', '-q', '-B', 'main', 'FETCH_HEAD']);
  git(workspace, ['update-ref', 'refs/remotes/origin/main', 'FETCH_HEAD']); // what the project’s lints compare a change with
  const packages = join(dirname(workspace), 'node_modules');
  cpSync(join(root, 'node_modules'), packages, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
  symlinkSync(packages, join(workspace, 'node_modules'));
  appendFileSync(join(workspace, '.git', 'info', 'exclude'), '/node_modules\n/ISSUE.md\n');
}

/** What Postbox’s own tests need and a sandbox refuses: ps, which macOS runs with its owner’s rights, and a name’s lookup. */
const FOR_OUR_TESTS = ['(allow process-exec (literal "/bin/ps") (with no-sandbox))', '(allow network-outbound (literal "/private/var/run/mDNSResponder"))'];

/**
 * What each backend’s CLI writes in the person’s home in a turn and to resume one, as patterns under it, found by
 * running it with nothing else open: its sessions, what it keeps them by, and its sign-in, which it may renew. Claude
 * Code’s sign-in is in the keychain, and its sessions are in a folder named for the workspace’s. Codex’s are in databases
 * its other sessions use too, and it resumes none unless it can write the one of what it remembers.
 * @type {Record<string, string[]>}
 */
const CLI_WRITES = {
  'claude-code': ['[.]claude/projects/[^/]*-postbox-uat-workspace-[^/]*(/|$)'],
  codex: [
    '[.]codex/(sessions|thread-writer-locks)(/|$)',
    '[.]codex/(goals|logs|memories|queue|state|thread_history)_[0-9]+[.]sqlite(-shm|-wal|-journal)?$',
    '[.]codex/(installation_id|auth[.]json|auth[.]json[.]lock|auth[.]lock)$',
  ],
  'antigravity-cli': ['[.]gemini/antigravity-cli/(brain|conversations|log)(/|$)', '[.]gemini/antigravity-cli/antigravity-oauth-token$'],
};

/**
 * The sandbox’s rules for such a room, after its others: the last rule that matches a path holds. Closed first, then
 * opened by name, so a folder nobody thought of is closed:
 * - The person’s home can’t be written, but for what the CLIs this room runs on must write there (CLI_WRITES).
 * - Every checkout and the person’s own Postbox can’t be read either, the other runs’ folders among them.
 * - Open are this run’s folder, and, to reading, the parts of the run’s own checkout a CLI loads Postbox’s skills from.
 * @param {string} dir  this run’s folder
 * @param {Iterable<string>} backends  the backends its agents run on
 * @param {{ root?: string, home?: string, list?: string }} [o]  list: git’s list of the checkouts, the main clone first
 */
export function closedTo(dir, backends, { root = ROOT, home = homedir(), list = git(root, ['worktree', 'list', '--porcelain']) } = {}) {
  const checkouts = [...list.matchAll(/^worktree (.*)$/gm)].map((m) => m[1]);
  const rule = (/** @type {string} */ verb, /** @type {string} */ what, /** @type {string[]} */ paths, kind = 'subpath') =>
    `(${verb} ${what} ${paths.map((p) => `(${kind} ${JSON.stringify(p)})`).join(' ')})`;
  return [
    ...FOR_OUR_TESTS,
    rule('deny', 'file-write*', [home]),
    ...[...backends].flatMap((b) => CLI_WRITES[b] ?? []).map((w) => `(allow file-write* (regex #"^${escapeRegExp(home)}/${w}"))`),
    rule('deny', 'file-read* file-write*', [...checkouts, join(home, '.postbox')]),
    // A path’s folders are looked up on the way to it.
    rule('allow', 'file-read-metadata', above(dir).concat(above(root)), 'literal'),
    rule('allow', 'file-read* file-write*', [dir]),
    rule(
      'allow',
      'file-read*',
      ['app', 'server', 'shared', 'tools'].map((d) => join(root, d)),
    ),
  ].join('\n');
}

/** Every folder above a path, and the path. @param {string} path @returns {string[]} */
const above = (path) => (dirname(path) === path ? [path] : [...above(dirname(path)), path]);
