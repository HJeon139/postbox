// Checks what a comment points at and how long it runs (designs/developing.md, “Code comments”). A reference to a design
// section, in a comment or a doc, names a doc and words that are there. A file named by a comment the app ships exists.
// And a change adds no words past LIMIT in one
// comment, and no note of where code moved from, which git keeps: those already on main stay, and only come down.
//
//   node tools/lint-comments.mjs        what’s added since origin/main and upstream/main, or origin/$BASE_REF when that is set
//   node tools/lint-comments.mjs REF    what’s added since REF

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DIFF_OPTIONS } from './diff-added-lines.mjs';
import { isEntry, scan } from './lint-lib.mjs';
import { changedFiles, excessHits } from './lint-ternary.mjs';
import { baseRefs, comparedWith, mergeBase, noBase } from './merge-base.mjs';

/** The most words one comment may hold. JSDoc’s tag names and types aren’t counted, since they state the interface. */
export const LIMIT = 100;

const CODE = /\.(mjs|js|cjs)$/;
const VENDORED = /^app\/kit\/vendor\//;
// Where a file named in a comment must exist. Tests and tools name fixtures, and the scripts they were ported from.
const SHIPPED = /^(server|shared|app)\//;
// Its entries say what was true at each release.
const HISTORY = 'CHANGELOG.md';
// Files the agents’ own tools read, in the person’s folders.
const NOT_OURS = new Set(['CLAUDE.md']);

const SECTION_REF = /((?:[\w.-]+\/)*[\w-]+\.md)`?\)?,?\s+“([^”]+)”/g;
const FILE_REF = /(?<![\w./*<>$}{-])((?:[\w-]+\/)*[\w-]+\.(?:mjs|md))\b/g;

// A sentence that says where code came from. Only one that starts so: “the button moved from under the pointer” is behavior.
const HISTORY_NOTE = /(?:^|[.!?:]\s+)((?:Moved|Split|Extracted|Lifted|Ported) (?:here |verbatim )*(?:out of|from) \S+)/g;

/** @typedef {{ line: number, text: string }} Comment */
/** @typedef {{ file: string, line: number, message: string }} Finding */
/** @typedef {{ line: number, message: string }} Dead a dead reference, on this line of the text it’s in */

/**
 * A file’s comments, each with its markers removed. `//` lines with only space between them are one comment, blank
 * lines included, so a long one can’t pass as several.
 * @param {string} src @returns {Comment[]}
 */
export function comments(src) {
  /** @type {(Comment & { end: number, lines: boolean })[]} */
  const found = [];
  for (const token of scan(src)) {
    if (token.kind !== 'comment') continue;
    const lines = token.text.startsWith('//');
    const last = found.at(-1);
    if (last?.lines && lines && src.slice(last.end, token.start).trim() === '') {
      last.text += src.slice(last.end, token.start) + token.text;
      last.end = token.end;
    } else found.push({ line: token.line, text: token.text, end: token.end, lines });
  }
  return found.map(({ line, text }) => ({ line, text: text.replace(/^[ \t]*(?:\/\/|\/\*+|\*)/gm, '') }));
}

/** How many words a comment holds, less JSDoc’s tags and `{types}`. @param {string} text */
export function wordCount(text) {
  let prose = text.replace(/@\w+/g, ' ');
  // From the inside out, since a type can hold another.
  for (let was = ''; was !== prose; ) {
    was = prose;
    prose = prose.replace(/\{[^{}]*\}/g, ' ');
  }
  return (prose.match(/[\p{L}\d]\S*/gu) ?? []).length;
}

/** Text as it’s compared: no Markdown marks, one space between words, any case and either apostrophe. @param {string} text */
const plain = (text) =>
  text
    .replace(/\]\([^)]*\)/g, '')
    .replace(/[`*_[\]]/g, '')
    .replace(/\s+/g, ' ')
    .replaceAll('’', "'")
    .trim()
    .toLowerCase();

/** The line of the text an index is on, from 1. @param {string} text @param {number} index */
const lineAt = (text, index) => text.slice(0, index).split('\n').length;

/** The paths that are this one, or end in it after a slash. @param {string[]} paths @param {string} path */
const resolve = (paths, path) => paths.filter((p) => p === path || p.endsWith(`/${path}`));

/**
 * The references to a doc’s section that name no doc here, or words that none of the docs by that name holds. A “…” in
 * the words stands for what was left out.
 * @param {string} text @param {Map<string, string>} docs each doc’s text, as plain() gives it
 * @returns {Dead[]}
 */
export function deadSections(text, docs) {
  const dead = [];
  for (const found of text.matchAll(SECTION_REF)) {
    const [, path, title] = found;
    const line = lineAt(text, found.index);
    const named = resolve([...docs.keys()], path.replace(/^(?:\.{1,2}\/)+/, ''));
    const parts = plain(title)
      .split('…')
      .map((part) => part.replace(/[.,]$/, '').trim());
    if (!named.length) dead.push({ line, message: `no file here is named ${path}` });
    else if (!named.some((doc) => parts.every((part) => docs.get(doc)?.includes(part)))) {
      dead.push({ line, message: `${path} doesn’t say “${title.replace(/\s+/g, ' ')}”` });
    }
  }
  return dead;
}

/** The .mjs and .md files a comment names that aren’t here. @param {string} text @param {string[]} paths @returns {Dead[]} */
export function deadFiles(text, paths) {
  return [...text.matchAll(FILE_REF)]
    .filter(([, path]) => !NOT_OURS.has(path) && !resolve(paths, path).length)
    .map((found) => ({ line: lineAt(text, found.index), message: `no file here is named ${found[1]}` }));
}

/** Every dead reference in the tree. @param {string[]} paths @param {(path: string) => string} read @returns {Finding[]} */
export function deadRefs(paths, read) {
  const docs = new Map(paths.filter((p) => p.endsWith('.md')).map((p) => [p, plain(read(p))]));
  return paths.flatMap((file) => {
    if (file.endsWith('.md')) return file === HISTORY ? [] : deadSections(read(file), docs).map((dead) => ({ file, ...dead }));
    if (!CODE.test(file) || VENDORED.test(file)) return [];
    return comments(read(file))
      .filter(({ text }) => !/lint-allow comment-ref:\s*\S/.test(text))
      .flatMap(({ line, text }) => {
        const dead = [...deadSections(text, docs), ...(SHIPPED.test(file) ? deadFiles(text, paths) : [])];
        // A missing doc is both a dead section and a dead file.
        const once = new Map(dead.map((found) => [`${found.line} ${found.message}`, found]));
        return [...once.values()].map((found) => ({ file, line: line + found.line - 1, message: found.message }));
      });
  });
}

/** @typedef {{ path: string, line: number, words: number, key: string, added: boolean }} Long */

/** A file’s comments over the limit, less those allowed by a reason. @param {string} path @param {string} src @returns {Long[]} */
export function longComments(path, src) {
  return comments(src)
    .filter(({ text }) => !/lint-allow comment-length:\s*\S/.test(text))
    .map(({ line, text }) => ({ path, line, words: wordCount(text), key: plain(text), added: true }))
    .filter(({ words }) => words > LIMIT);
}

/** @typedef {{ path: string, line: number, key: string, added: boolean }} Note */

/** A file’s notes of where code came from, less those allowed by a reason. @param {string} path @param {string} src @returns {Note[]} */
export function historyNotes(path, src) {
  return comments(src)
    .filter(({ text }) => !/lint-allow comment-history:\s*\S/.test(text))
    .flatMap(({ line, text }) =>
      [...text.trim().replace(/\s+/g, ' ').matchAll(HISTORY_NOTE)].map(([, note]) => ({ path, line, key: note.replace(/[.,;:]$/, ''), added: true })),
    );
}

/** How many words these comments hold past the limit, in all. @param {Long[]} found */
const past = (found) => found.reduce((sum, { words }) => sum + words - LIMIT, 0);

/**
 * The long comments a change has to answer for: none while the words past the limit, over every file it touches, are no
 * more than they were; else each one whose text the base doesn’t have. So a long comment can move or be cut down.
 * @param {Long[]} before @param {Long[]} now @returns {Long[]}
 */
export function grown(before, now) {
  return past(now) > past(before) ? excessHits(before, now) : [];
}

/**
 * What the working tree’s comments add since the base: its long comments, how many words past the limit they add, and
 * its notes of where code came from.
 * @param {string} top @param {(args: string[]) => string} git @param {string} at
 * @returns {{ long: Finding[], over: number, notes: Finding[] }}
 */
function added(top, git, at) {
  const listed = git(['diff', ...DIFF_OPTIONS, '--diff-filter=AMRD', '-z', '--name-status', at, '--', '*.mjs', '*.js', '*.cjs']);
  const files = changedFiles(listed).filter(({ path }) => !VENDORED.test(path));
  const was = files.filter(({ oldPath }) => oldPath).map(({ oldPath }) => ({ path: oldPath, src: git(['show', `${at}:${oldPath}`]) }));
  const is = files.filter(({ path }) => existsSync(join(top, path))).map(({ path }) => ({ path, src: readFileSync(join(top, path), 'utf8') }));
  const before = was.flatMap(({ path, src }) => longComments(path, src));
  const now = is.flatMap(({ path, src }) => longComments(path, src));
  const long = grown(before, now).map(({ path, line, words }) => ({
    file: path,
    line,
    message: `a comment of ${words} words, over the ${LIMIT} a new one may hold`,
  }));
  const notesOf = (/** @type {{ path: string, src: string }[]} */ from) => from.flatMap(({ path, src }) => historyNotes(path, src));
  const notes = excessHits(notesOf(was), notesOf(is)).map(({ path, line, key }) => ({ file: path, line, message: `“${key}” is in git’s history` }));
  return { long, over: past(now) - past(before), notes };
}

/** Runs every check from the checkout’s top folder, prints what they found, and returns the exit code. */
function main() {
  const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const git = (/** @type {string[]} */ args) =>
    execFileSync('git', args, { cwd: top, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  const paths = git(['ls-files', '-z'])
    .split('\0')
    .filter((path) => path && existsSync(join(top, path)));
  if (!paths.length) throw new Error('git lists no files here, so nothing was checked');
  const dead = deadRefs(paths, (path) => readFileSync(join(top, path), 'utf8'));
  const candidates = baseRefs(process.argv[2], process.env);
  const { at, refs } = mergeBase(git, candidates);
  const skipped = at ? null : noBase('lint-comments', candidates.join(' or '), process.env);
  const { long, over, notes } = at ? added(top, git, at) : { long: [], over: 0, notes: [] };
  const found = [...dead, ...long, ...notes];
  for (const { file, line, message } of found) console.log(`${file}:${line}: ${message}`);
  if (dead.length) console.log('\nPoint each reference at what’s there now, or delete it with the text it backed.');
  if (notes.length) console.log('\nDelete the note of where the code came from, and say what it does now.');
  if (long.length) {
    console.log(`\nThis change’s long comments run ${over} more words past the limit than before. Cut at least that many: keep the`);
    console.log('constraint in a line, and move the reasoning to its design doc or delete it (designs/developing.md, “Code comments”).');
  }
  if (long.length || notes.length) console.log(comparedWith(at, refs, process.env));
  if (skipped) console.log(skipped.message);
  // The count after the name is what the pre-commit hook reads to name this lint (#787).
  console.log(found.length ? `\nlint-comments: ${found.length} problem${found.length === 1 ? '' : 's'}.` : 'lint-comments: no problems.');
  return found.length ? 1 : (skipped?.code ?? 0);
}

// A git that fails is a failed lint, under lint-comments’ name, rather than a stack trace.
if (isEntry(import.meta.url, process.argv[1])) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`lint-comments: ${/** @type {Error} */ (error).message}`);
    process.exitCode = 1;
  }
}
