// Checks what a comment points at and how long it runs (designs/developing.md, “Code comments”). A design section named in
// a comment or a doc is there, and so is a file named in a comment the app ships. And a change adds no comment
// past LIMIT words, and no note of the file code moved from: those already on main stay, and only come down.
//
//   node tools/lint-comments.mjs        what’s added since the base baseRefs gives (merge-base.mjs)
//   node tools/lint-comments.mjs REF    what’s added since REF

import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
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
// Files the agents’ own tools read in the person’s folders, and names that only look like files.
const NOT_OURS = new Set(['CLAUDE.md', 'CLAUDE.local.md', 'Next.js', 'Node.js']);

// A doc’s path and the titles after it: “One”, “Two” and “Three”.
const SECTION_REF = /((?:[\w.-]+\/)*[\w-]+\.md)`?\)?,?\s+(“[^”]+”(?:(?:,|,?\s+and)\s+“[^”]+”)*)/g;
const FILE_REF = /(?<![\w./*<>$}{-])((?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:mjs|cjs|js|css|html|md))\b/g;

// Words that say which file code came from, anywhere in a sentence: “the button moved from under it” names no file, and
// “a link moved from a.md to b.md” says where to as well, so those are behavior.
const HISTORY_NOTE =
  /\b((?:Moved|Split|Extracted|Lifted|Ported) (?:here |verbatim )*(?:out of|from) (?:[\w.()]+ in )?[`(]?[\w./-]+\.(?:mjs|cjs|js|css|html|md)\b)(?!`? to [`(]?[\w./-]+\.(?:mjs|cjs|js|css|html|md)\b)/gi;

/** @typedef {{ line: number, text: string }} Comment */
/** @typedef {{ file: string, line: number, message: string }} Finding */
/** @typedef {{ line: number, message: string }} Dead a dead reference, on this line of the text it’s in */

/**
 * A file’s comments, each with its markers removed. `//` lines are one comment until a line that isn’t one, a
 * blank line included, so a lint-allow excuses only the comment it’s in.
 * @param {string} src @returns {Comment[]}
 */
export function comments(src) {
  /** @type {(Comment & { end: number, lines: boolean })[]} */
  const found = [];
  for (const token of scan(src)) {
    if (token.kind !== 'comment') continue;
    const lines = token.text.startsWith('//');
    const last = found.at(-1);
    if (last?.lines && lines && /^\r?\n[ \t]*$/.test(src.slice(last.end, token.start))) {
      last.text += src.slice(last.end, token.start) + token.text;
      last.end = token.end;
    } else found.push({ line: token.line, text: token.text, end: token.end, lines });
  }
  return found.map(({ line, text }) => ({ line, text: text.replace(/^[ \t]*(?:\/\/|\/\*+|\*)/gm, '') }));
}

/** Whether a comment holds a `lint-allow` for the rule, with its reason on the same line. @param {string} text @param {string} rule */
const allows = (text, rule) => new RegExp(`lint-allow ${rule}:[ \\t]*\\S`).test(text);

/** How many words a comment holds, less JSDoc’s tags and `{types}`. @param {string} text */
export const wordCount = (text) => (proseOf(text).match(/[\p{L}\d]\S*/gu) ?? []).length;

/** A comment less JSDoc’s tags and `{types}`. @param {string} text */
function proseOf(text) {
  let prose = text.replace(/@\w+/g, ' ');
  // From the inside out, since a type can hold another.
  for (let was = ''; was !== prose; ) {
    was = prose;
    prose = prose.replace(/\{[^{}]*\}/g, ' ');
  }
  return prose;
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
  /** @type {Dead[]} */
  const dead = [];
  for (const found of text.matchAll(SECTION_REF)) {
    const [, path, titles] = found;
    const line = lineAt(text, found.index);
    const named = resolve([...docs.keys()], path.replace(/^(?:\.{1,2}\/)+/, ''));
    if (!named.length) dead.push({ line, message: `no file here is named ${path}` });
    else for (const title of missing(titles, named, docs)) dead.push({ line, message: `${path} doesn’t say “${title}”` });
  }
  return dead;
}

/**
 * The quoted titles that none of the named docs holds.
 * @param {string} titles @param {string[]} named @param {Map<string, string>} docs @returns {string[]}
 */
function missing(titles, named, docs) {
  const partsOf = (/** @type {string} */ title) => title.split('…').map((part) => plain(part).replace(/[.,]$/, ''));
  return [...titles.matchAll(/“([^”]+)”/g)]
    .map(([, title]) => title.replace(/\s+/g, ' '))
    .filter((title) => !named.some((doc) => partsOf(title).every((part) => docs.get(doc)?.includes(part))));
}

/** The source files and docs a comment names that aren’t here. @param {string} text @param {string[]} paths @returns {Dead[]} */
export function deadFiles(text, paths) {
  return [...text.matchAll(FILE_REF)]
    .filter(([, path]) => !NOT_OURS.has(path) && !resolve(paths, path).length)
    .map((found) => ({ line: lineAt(text, found.index), message: `no file here is named ${found[1]}` }));
}

// In a doc the allow is an HTML comment, and one quoted in backticks allows nothing.
const DOC_ALLOW = /(?<!`)<!-- lint-allow comment-ref:\s*(?!-->)\S/;

/**
 * A doc’s dead references, less those a DOC_ALLOW on their line or the line above allows.
 * @param {string} file @param {string} text @param {Map<string, string>} docs @returns {Finding[]}
 */
function deadInDoc(file, text, docs) {
  const lines = text.split('\n');
  return deadSections(text, docs)
    .filter(({ line }) => !DOC_ALLOW.test(lines.slice(Math.max(0, line - 2), line).join('\n')))
    .map((dead) => ({ file, ...dead }));
}

/** Every dead reference in the tree. @param {string[]} paths @param {(path: string) => string} read @returns {Finding[]} */
export function deadRefs(paths, read) {
  const docs = new Map(paths.filter((p) => p.endsWith('.md')).map((p) => [p, plain(read(p))]));
  return paths.flatMap((file) => {
    if (file.endsWith('.md')) return file === HISTORY ? [] : deadInDoc(file, read(file), docs);
    if (!CODE.test(file) || VENDORED.test(file)) return [];
    return comments(read(file))
      .filter(({ text }) => !allows(text, 'comment-ref'))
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
    .filter(({ text }) => !allows(text, 'comment-length'))
    .map(({ line, text }) => ({ path, line, words: wordCount(text), key: plain(proseOf(text)), added: true }))
    .filter(({ words }) => words > LIMIT);
}

/** @typedef {{ path: string, line: number, key: string, added: boolean }} Note */

/** A file’s notes of where code came from, less those allowed by a reason. @param {string} path @param {string} src @returns {Note[]} */
export function historyNotes(path, src) {
  return comments(src)
    .filter(({ text }) => !allows(text, 'comment-history'))
    .flatMap(({ line, text }) =>
      [...text.trim().replace(/\s+/g, ' ').matchAll(HISTORY_NOTE)].map(([, note]) => ({ path, line, key: note.replace(/[.,;:]$/, ''), added: true })),
    );
}

/**
 * How much of a comment an old one must hold, in pairs of words side by side, for it to be that one edited. No two of the
 * long comments here on 25 December 2026 shared a third.
 */
const SAME = 0.5;

/** A text’s words, two by two. @param {string} key */
const pairsOf = (key) => key.split(' ').map((word, i, words) => `${words[i - 1] ?? ''} ${word}`);

/** The share of this text’s word pairs that the other holds. @param {string} key @param {string} other */
export function shared(key, other) {
  const held = new Set(pairsOf(other));
  const pairs = pairsOf(key);
  return pairs.filter((pair) => held.has(pair)).length / pairs.length;
}

/**
 * The long comments a change has to answer for: each whose text the base doesn’t have, but one that’s an old comment
 * edited and no longer than it was. An old comment answers for one, in its own file first. So a long comment can move or
 * be cut down, and cutting one makes no room for another.
 * @param {Long[]} before @param {Long[]} now @returns {Long[]}
 */
export function grown(before, now) {
  const gone = excessHits(
    now,
    before.map((long) => ({ ...long, added: true })),
  );
  const fresh = excessHits(before, now);
  const pairs = fresh
    .flatMap((long) => gone.map((old) => ({ long, old, here: long.path === old.path, share: shared(long.key, old.key) })))
    .filter(({ long, old, share }) => long.words <= old.words && share >= SAME)
    .sort((x, y) => Number(y.here) - Number(x.here) || y.share - x.share);
  const answered = new Set();
  for (const { long, old } of pairs) {
    if (answered.has(long) || answered.has(old)) continue;
    answered.add(long).add(old);
  }
  return fresh.filter((long) => !answered.has(long));
}

/**
 * What the working tree’s comments add since the base: its long comments, and its notes of where code came from.
 * @param {string} top @param {(args: string[]) => string} git @param {string} at
 * @returns {{ long: Finding[], notes: Finding[] }}
 */
function added(top, git, at) {
  const listed = git(['diff', ...DIFF_OPTIONS, '--diff-filter=AMRD', '-z', '--name-status', at, '--', '*.mjs', '*.js', '*.cjs']);
  const files = changedFiles(listed).filter(({ path }) => !VENDORED.test(path));
  const was = files.filter(({ oldPath }) => oldPath).map(({ path, oldPath }) => ({ path, src: git(['show', `${at}:${oldPath}`]) }));
  const is = files.filter(({ path }) => isFile(join(top, path))).map(({ path }) => ({ path, src: readFileSync(join(top, path), 'utf8') }));
  const before = was.flatMap(({ path, src }) => longComments(path, src));
  const now = is.flatMap(({ path, src }) => longComments(path, src));
  const long = grown(before, now).map(({ path, line, words }) => ({
    file: path,
    line,
    message: `a comment of ${words} words, over the limit of ${LIMIT}, new or edited here`,
  }));
  const notesOf = (/** @type {{ path: string, src: string }[]} */ from) => from.flatMap(({ path, src }) => historyNotes(path, src));
  const notes = excessHits(notesOf(was), notesOf(is)).map(({ path, line, key }) => ({ file: path, line, message: `“${key}” is in git’s history` }));
  return { long, notes };
}

/** Whether a path git lists is a file here: it may be deleted, a submodule or a link to a folder. @param {string} path */
const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

/** Runs every check from the checkout’s top folder, prints what they found, and returns the exit code. */
function main() {
  const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const git = (/** @type {string[]} */ args) =>
    execFileSync('git', args, { cwd: top, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  // A file in conflict is listed once for each side.
  const listed = new Set(git(['ls-files', '-z']).split('\0'));
  const paths = [...listed].filter((path) => path && isFile(join(top, path)));
  if (!paths.length) throw new Error('git lists no files here, so nothing was checked');
  const dead = deadRefs(paths, (path) => readFileSync(join(top, path), 'utf8'));
  const candidates = baseRefs(process.argv[2], process.env);
  const base = mergeBase(git, candidates);
  const { at } = base;
  const skipped = at ? null : noBase('lint-comments', candidates.join(' or '), process.env);
  const { long, notes } = at ? added(top, git, at) : { long: [], notes: [] };
  const found = [...dead, ...long, ...notes];
  for (const { file, line, message } of found) console.log(`${file}:${line}: ${message}`);
  if (dead.length) console.log('\nPoint each reference at what’s there now, or delete it with the text it backed.');
  if (notes.length) console.log('\nDelete the note of where the code came from, and say what it does now.');
  if (long.length) {
    console.log(`\nA comment over ${LIMIT} words may move or get shorter, not grow or be added. Cut each one above: keep the constraint in a line, and`);
    console.log('move the reasoning to its design doc or delete it (designs/developing.md, “Code comments”).');
  }
  if (long.length || notes.length) console.log(comparedWith(base, process.env));
  if (skipped) console.log(skipped.message);
  // The count after the name is what the pre-commit hook reads to name this lint (#787).
  if (found.length) console.log(`\nlint-comments: ${found.length} problem${found.length === 1 ? '' : 's'}.`);
  else if (!skipped?.code) console.log('lint-comments: no problems.');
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
