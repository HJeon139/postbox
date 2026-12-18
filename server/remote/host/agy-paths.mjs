// Where an Antigravity file call’s paths lead, for its PreToolUse hook (agy-hook.mjs). Moved from agy-hook.mjs, which
// is at its size ceiling (designs/architecture/code-size.md, “Module and function size”).

import { lstatSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';

/**
 * Resolves a path as the file system does, one segment at a time through the real path of each one that exists, so
 * symlinks can’t escape a folder, and a .. after a link climbs from where the link leads, not lexically (#1074). The
 * part that doesn’t exist yet is kept as written. Only the path agy names is trimmed, and a blank one names nothing.
 */
export function realTarget(rawPath, baseDir = process.cwd()) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return null;
  return walk(rawPath.trim(), baseDir, { followed: 0 });
}

/**
 * Walks a path exactly as written, spaces included, since a link’s target is never trimmed by the file system (#1134).
 * @param {string} path @param {string} baseDir @param {{ followed: number }} links counted for the whole path
 */
function walk(path, baseDir, links) {
  let cur = realOr(isAbsolute(path) ? parse(path).root : resolve(baseDir), links);
  for (const segment of path.split(sep)) {
    if (links.followed > MAX_LINKS) break; // gave up: the kernel fails the whole path, so nothing after it counts
    if (!segment || segment === '.') continue;
    cur = segment === '..' ? dirname(cur) : realOr(join(cur, segment), links);
  }
  return cur;
}

/** How many links one path may follow before the walk gives up. Like the kernel’s own limit, it counts the whole path (#1134). */
const MAX_LINKS = 40;

/**
 * A path’s real path. One that doesn’t exist yet, as a file about to be written, is kept as written, unless it is a
 * link whose target doesn’t exist: then it’s where the link leads, since a write through it creates that target, wherever
 * it points (#1134). A chain of such links is followed to its end; past MAX_LINKS, as a loop goes, it gives up as the
 * outside path “/”, so it asks.
 * @param {string} p @param {{ followed: number }} links
 */
function realOr(p, links) {
  try {
    // The native call, as the kernel resolves it: JavaScript’s realpathSync reads a link target’s .. lexically, so a
    // link to sub/../f, with sub a link elsewhere, read as the folder’s own f (#1215). It also gives the case on disk.
    return realpathSync.native(p);
  } catch {
    let link;
    try {
      link = lstatSync(p).isSymbolicLink() ? readlinkSync(p) : null;
    } catch {
      link = null;
    }
    if (link === null) return p; // doesn’t exist yet, and isn’t a link: nothing to follow
    links.followed += 1;
    if (links.followed > MAX_LINKS) return parse(p).root;
    // The target is walked as any path is, so a link on its way is followed too; p’s own folder is already real.
    return walk(link, dirname(p), links);
  }
}

export const inside = (target, dir) => Boolean(target && dir && (target === dir || target.startsWith(`${dir}${sep}`)));
/** agy’s names for a file tool’s paths (recorded: read_file’s Path, view_file’s AbsolutePath, write_to_file’s TargetFile). */
export const PATH_FIELDS = Object.freeze(['Path', 'TargetFile', 'AbsolutePath', 'DirectoryPath', 'SearchPath', 'SearchDirectory']);

/**
 * Every path a file call names, in PATH_FIELDS’ order: one call can name two, as { Path, SearchPath }, and each is
 * judged (#1074). A blank one names nothing; a value that isn’t a string is kept, so the call is judged unreadable.
 * @param {any} args @returns {unknown[]}
 */
export function pathArgs(args) {
  const named = (/** @type {unknown} */ v) => v !== undefined && v !== null;
  const blank = (/** @type {unknown} */ v) => typeof v === 'string' && !v.trim();
  return PATH_FIELDS.map((k) => args?.[k]).filter((v) => named(v) && !blank(v));
}

/**
 * A path as a card names it: its . segments and doubled separators dropped, which never change where it leads, so a
 * run of ./ can’t push the call’s other paths off the card (#1074). Its .. stay: after a link, one climbs from where
 * the link leads (realTarget), so dropping one with the segment before it could name another place.
 * @param {string} raw
 */
export function tidyPath(raw) {
  const p = raw.trim();
  const root = isAbsolute(p) ? parse(p).root : '';
  const kept = p
    .slice(root.length)
    .split(sep)
    .filter((s) => s && s !== '.');
  const trailing = kept.length && p.endsWith(sep) ? sep : '';
  return `${root}${kept.join(sep)}${trailing}` || '.';
}

/** A ~ path’s home: ~ alone, or ~ and a name, as ~root/.ssh names root’s, whose home Postbox can’t know (#1074). */
const TILDE = /^~[^\\/]*/;
/** Whether a path starts at another person’s home by name, as ~root/.ssh does: ~ and a name, not ~ or ~/. */
const othersHome = (/** @type {string} */ p) => (TILDE.exec(p.trim())?.[0].length ?? 0) > 1;

/**
 * The places a path may name, absolute but with its .. kept for realTarget: from cwd, and for one that starts with ~,
 * from home too, since whether agy expands ~ is unproved (#1074). A ~user path is read from this home as well, as it
 * may name it, so one protected there is refused. A call is allowed only when every one is, and refused when any is
 * protected.
 * @param {string} raw @param {string} cwd @param {string} home
 */
export function readingsOf(raw, cwd, home) {
  const p = raw.trim();
  const fromCwd = isAbsolute(p) ? p : `${cwd}${sep}${p}`;
  const tilde = TILDE.exec(p);
  return tilde ? [fromCwd, `${home}${p.slice(tilde[0].length)}`] : [fromCwd];
}

/**
 * Where one absolute reading of a path really leads, both ways a .. may be read: as the file system climbs from where a
 * link leads (realTarget), and as text first (resolve), since whether agy normalizes a path before using it is as
 * unproved as ~ (#1074). Every guard that turns a path into inside, in .git or protected reads both, here.
 * @param {string} at @returns {string[]}
 */
export const realReadings = (at) => [realTarget(at, '/'), realTarget(resolve(at), '/')].filter((r) => r !== null);

/**
 * Whether a path leads into one of the folders, by its real path, every way it may be read (readingsOf, realReadings).
 * A ~user path never does: its home could be anywhere, so it asks, as Auto’s routine commands refuse one (agy-auto.mjs,
 * staysIn).
 * @param {string} raw @param {string[]} dirs @param {{ cwd: string, home: string }} where
 */
export const leadsInto = (raw, dirs, { cwd, home }) =>
  !othersHome(raw) &&
  readingsOf(raw, cwd, home).every((at) => {
    const reals = realReadings(at);
    return reals.length === 2 && reals.every((real) => dirs.some((d) => inside(real, d)));
  });

/**
 * Whether a path points at Postbox’s plugin, its hook script or the code it runs (hookCode), or
 * ~/.gemini/antigravity-cli (directly or via symlink).
 * Compared without case: macOS’s file system ignores it, so .AGENTS/plugins is .agents/plugins there (#423’s review).
 * The agent’s own notes, agy’s brain/<its conversation>/, aren’t: a command may already write there, and a helper was
 * refused a note in its scratch folder. What agy generates there itself still is.
 * @param {unknown} rawPath @param {{ cwd?: string, scriptPath: string, home?: string, notes?: string | null }} where  scriptPath: the hook’s
 *   (agy-hook.mjs’s HOOK_SCRIPT); notes: the agent’s own notes folder (notesOf)
 */
export function isProtectedPath(rawPath, { cwd = process.cwd(), scriptPath, home = homedir(), notes = null }) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return true;
  return readingsOf(rawPath, cwd, home).some((at) => protectedAt(at, { scriptPath, home, notes }));
}

/**
 * The agent’s own notes folder, agy’s brain/<conversation>/, by the id agy gave the hook, or null for one that isn’t a plain name.
 * @param {string} home @param {unknown} conversation
 */
export const notesOf = (home, conversation) =>
  typeof conversation === 'string' && /^[\w-]+$/.test(conversation) ? resolve(home, '.gemini', 'antigravity-cli', 'brain', conversation) : null;

/** Whether a path, as written and everywhere it leads, is in the agent’s notes and not in what agy generates there. */
function ownNote(abs, reals, notes) {
  if (!notes) return false;
  const dir = notes.toLowerCase();
  const real = (realTarget(notes, '/') ?? notes).toLowerCase();
  // Only the folder itself, really in agy’s brain folder under its own name: one that leads elsewhere, to the brain folder
  // or to another conversation’s, is no notes of its own.
  const brain = dirname(notes);
  if (real !== join(realTarget(brain, '/') ?? brain, basename(notes)).toLowerCase()) return false;
  const generated = (/** @type {string} */ p, /** @type {string} */ d) => inside(p, join(d, '.system_generated'));
  return inside(abs, dir) && !generated(abs, dir) && reals.every((r) => inside(r, real) && !generated(r, real));
}

/**
 * The folders of Postbox’s code the hook runs, lowercased: the server/ its script is in (server/remote/host/), and
 * shared/ beside it. The
 * hook imports nearly all of both, and one write that breaks an import makes it print nothing, which agy takes as
 * allowed (PR #1515’s second review). A script elsewhere, as tests pass, has none.
 * @param {string} realScript  lowercased
 */
function hookCode(realScript) {
  const server = dirname(dirname(dirname(realScript)));
  return basename(server) === 'server' ? [server, join(dirname(server), 'shared')] : [];
}

/** Whether one absolute path, as written or where it leads, is one isProtectedPath protects. */
function protectedAt(at, { scriptPath, home, notes }) {
  const abs = resolve(at).toLowerCase();
  // Where it really leads, both ways a .. may be read (realReadings): either one protected protects the path.
  const reals = realReadings(at).map((r) => r.toLowerCase());
  const pluginRe = /(?:^|[\\/])\.agents(?:[\\/]plugins(?:[\\/]|$)|$)/;
  if (pluginRe.test(abs) || reals.some((r) => pluginRe.test(r))) return true;
  const realScript = (realTarget(scriptPath, '/') ?? resolve(scriptPath)).toLowerCase();
  if (abs === resolve(scriptPath).toLowerCase() || reals.includes(realScript)) return true;
  if (hookCode(realScript).some((dir) => inside(abs, dir) || reals.some((r) => inside(r, dir)))) return true;
  if (ownNote(abs, reals, notes)) return false;
  const agyDir = resolve(home, '.gemini', 'antigravity-cli');
  const realAgyDir = (realTarget(agyDir, '/') ?? agyDir).toLowerCase();
  return inside(abs, agyDir.toLowerCase()) || reals.some((r) => inside(r, realAgyDir));
}

/**
 * The folder a command runs in, whole: the one its `Cwd` names, read from `cwd`, or `cwd` when it names none. Null, and
 * the command asks, when that can’t be told: a `Cwd` that isn’t text, or isn’t a folder that’s there by that very path
 * (whether agy expands ~ or trims is unproved), or a terminal opened before.
 * @param {any} args  run_command’s @param {string} cwd @returns {string | null}
 */
export function commandFolder(args, cwd) {
  if (args?.RequestedTerminalID) return null;
  const folder = args?.Cwd;
  if (folder === undefined || folder === '') return cwd;
  if (typeof folder !== 'string' || folder !== folder.trim() || folder.startsWith('~')) return null;
  const at = isAbsolute(folder) ? folder : `${cwd}${sep}${folder}`;
  return statSync(at, { throwIfNoEntry: false })?.isDirectory() ? at : null;
}

/** A name without its case, every letter that folds to another read as it. @param {string} k */
const folded = (k) => k.toUpperCase().toLowerCase();
/** The parameters the hook decides by, as agy’s schemas spell them, by their folded name. */
const DECIDED_BY = new Map([...PATH_FIELDS, 'CommandLine', 'Cwd', 'ServerName', 'ToolName'].map((k) => [folded(k), k]));

/**
 * The parameter of a call that can’t be told from another, or null: one given twice in two spellings, or one the hook
 * decides by that isn’t spelled as agy’s schema spells it. What agy would read isn’t Postbox’s to guess.
 * @param {any} args @param {boolean} [decided]  whether the hook decides this tool’s calls by those names
 * @returns {string | null}
 */
export function unclearName(args, decided = true) {
  const seen = new Set();
  for (const k of Object.keys(args ?? {})) {
    const name = folded(k);
    if (seen.has(name) || (decided && DECIDED_BY.has(name) && DECIDED_BY.get(name) !== k)) return k;
    seen.add(name);
  }
  return null;
}
