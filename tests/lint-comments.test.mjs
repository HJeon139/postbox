// tools/lint-comments.mjs: references that name nothing here, and comments past the length limit. Its runs against real
// git are in tests/process/lint-comments.test.mjs.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comments, deadRefs, grown, historyNotes, LIMIT, longComments, wordCount } from '../tools/lint-comments.mjs';

const DOC = '# Stops\n\n## How a **stop** works\n\n- A stop that’s late waits for `exit`.\n';

/** The findings for a server file holding src, beside the doc, as “line message”. */
function dead(/** @type {string} */ src, path = 'server/x.mjs') {
  const tree = new Map([
    ['designs/architecture/stops.md', DOC],
    ['server/stop.mjs', ''],
    [path, src],
  ]);
  return deadRefs([...tree.keys()], (p) => tree.get(p) ?? '').map(({ line, message }) => `${line} ${message}`);
}
const words = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');

test('lint-comments: a section reference passes on a heading or on words in the doc, wrapped, shortened or marked up', () => {
  assert.deepEqual(dead('// Late (designs/architecture/stops.md, “How a stop works”).\n'), []);
  assert.deepEqual(dead("// Late (stops.md, “A stop that's late”).\n"), [], 'either apostrophe');
  assert.deepEqual(dead('// Late (stops.md, “A stop\n// that’s late … for exit”).\n'), []);
});

test('lint-comments: a section reference fails on words the doc doesn’t hold and on a doc that isn’t here, at its line', () => {
  assert.deepEqual(dead('const a = 1;\n// One line.\n\n// See stops.md, “How a pause works”.\n'), ['4 stops.md doesn’t say “How a pause works”']);
  assert.deepEqual(dead('/**\n * See gone.md, “How a stop works”.\n */\n'), ['2 no file here is named gone.md']);
});

test('lint-comments: each title after a doc is checked, joined by a comma or an “and”', () => {
  assert.deepEqual(dead('// stops.md, “How a stop works” and “Gone”.\n'), ['1 stops.md doesn’t say “Gone”']);
  assert.deepEqual(dead('// stops.md, “Gone”, “How a stop\n// works”, and “Away”.\n'), ['1 stops.md doesn’t say “Gone”', '1 stops.md doesn’t say “Away”']);
});

test('lint-comments: a reason on its line or the line above allows a doc’s dead reference', () => {
  const doc = (/** @type {string} */ text) => dead(text, 'designs/y.md').length;
  assert.equal(doc('See stops.md, “Gone”. <!-- lint-allow comment-ref: on another branch -->\n'), 0);
  assert.equal(doc('<!-- lint-allow comment-ref: on another branch -->\nSee stops.md, “Gone”.\n'), 0);
  assert.equal(doc('<!-- lint-allow comment-ref: on another branch -->\n\nSee stops.md, “Gone”.\n'), 1);
  assert.equal(doc('See stops.md, “Gone”. <!-- lint-allow comment-ref: -->\n'), 1, 'no reason');
  assert.equal(doc('It carries `lint-allow comment-ref:` and why (stops.md, “Gone”).\n'), 1, 'a doc that only describes it');
  assert.equal(doc('It carries `<!-- lint-allow comment-ref: why -->` (stops.md, “Gone”).\n'), 1, 'a doc that quotes the whole form');
});

test('lint-comments: a doc’s own references are checked too, and the changelog’s aren’t', () => {
  assert.deepEqual(dead('Text.\n\nSee `stops.md`, “Gone”.\n', 'designs/y.md'), ['3 stops.md doesn’t say “Gone”']);
  assert.deepEqual(dead('See stops.md, “Gone”.\n', 'CHANGELOG.md'), []);
});

test('lint-comments: a file a shipped comment names must be here, but not one in a test, a string or CLAUDE.md', () => {
  assert.deepEqual(dead('// Moved to server/gone.mjs.\n'), ['1 no file here is named server/gone.mjs']);
  assert.deepEqual(dead('// Styled in app/gone.css and app/gone.js.\n').length, 2);
  assert.deepEqual(dead('// Tested in tests/gone.test.mjs, beside stop.mjs.\n'), ['1 no file here is named tests/gone.test.mjs']);
  assert.deepEqual(dead('// Runs `rm *.mjs`, https://example.com/a.js and {name}.md under Node.js.\n'), []);
  assert.deepEqual(dead('// See stop.mjs, and the person’s CLAUDE.md.\n'), []);
  assert.deepEqual(dead('// Moved to server/gone.mjs.\n', 'tests/x.test.mjs'), []);
  assert.deepEqual(dead('const a = "server/gone.mjs";\n'), []);
});

test('lint-comments: a reason allows a dead reference, and an empty one doesn’t', () => {
  assert.deepEqual(dead('// Reads the person’s gone.md. lint-allow comment-ref: a file in their folder\n'), []);
  assert.equal(dead('// Reads the person’s gone.md. lint-allow comment-ref:\n').length, 1);
  assert.equal(dead('// Reads the person’s gone.md. lint-allow comment-ref:\n// Then it goes on.\n').length, 1, 'the next line isn’t its reason');
});

test('lint-comments: `//` lines are one comment, and a blank line, code or a JSDoc comment ends it', () => {
  assert.equal(comments('// a\n//\n  // b\r\n// c\n').length, 1);
  assert.equal(comments('// a\n\n// b\n').length, 2);
  assert.equal(comments('// a\nf();\n// b\n').length, 2);
  assert.equal(comments('// a\n/** b */\n').length, 2);
});

test('lint-comments: JSDoc’s tags and types aren’t words, and its descriptions are', () => {
  assert.equal(wordCount(' Stops it.\n @param {{ a: { b: string } }} opts what to stop\n @returns {boolean}'), 6);
});

test('lint-comments: a comment at the limit passes, one past it is long, and a reason allows it', () => {
  assert.equal(longComments('a.mjs', `// ${words(LIMIT)}\n`).length, 0);
  assert.equal(longComments('a.mjs', `// ${words(LIMIT + 1)}\n`).length, 1);
  assert.equal(longComments('a.mjs', `// ${words(LIMIT + 1)}\n// lint-allow comment-length: a table of codes\n`).length, 0);
  assert.equal(longComments('a.mjs', `// ${words(LIMIT + 1)}\n// lint-allow comment-length:\n`).length, 1);
  assert.equal(longComments('a.mjs', `// lint-allow comment-length: a table\n\n// ${words(LIMIT + 1)}\n`).length, 1, 'not its neighbor');
  assert.equal(longComments('a.mjs', `// ${words(60)}\n\n// ${words(60)}\n`).length, 0, 'two short ones');
});

test('lint-comments: words saying where code came from are a history note, and ones about behavior aren’t', () => {
  const notes = (/** @type {string} */ text) => historyNotes('a.mjs', text).map(({ key }) => key);
  assert.deepEqual(notes('// How a cell shows. Moved out of\n// app/js/blocks.mjs, at its ceiling.\n'), ['Moved out of app/js/blocks.mjs']);
  assert.deepEqual(notes('/** Split from x.mjs. */\n'), ['Split from x.mjs']);
  assert.deepEqual(notes('/** Extracted from the reply’s text. Lifted from a.mjs. Ported from b.js. */\n'), ['Lifted from a.mjs', 'Ported from b.js']);
  assert.deepEqual(notes('// The renderer, moved out of a.mjs. b.mjs calls it.\n'), ['moved out of a.mjs'], 'mid-sentence');
  assert.deepEqual(notes('// The renderer, moved out of a.mjs to keep it small.\n'), ['moved out of a.mjs'], '“to” with no file after it');
  assert.deepEqual(notes('// The foot (split from a.mjs, at its ceiling): the bar.\n'), ['split from a.mjs'], 'in parentheses');
  assert.deepEqual(notes('// What it says. jobRows moved from\n// app/js/a.mjs.\n'), ['moved from app/js/a.mjs'], 'after its subject');
  assert.deepEqual(notes('// The section, moved out of open() in a.mjs.\n'), ['moved out of open() in a.mjs'], 'with the function it was in');
  assert.deepEqual(notes('// The page follows a file moved from a.mjs to b.mjs, and one removed from c.mjs.\n'), [], 'what a file does');
  assert.deepEqual(notes('// The button moved from under the pointer. A file moved out of the folder is gone.\n'), []);
  assert.deepEqual(notes('// Moved from x.mjs. lint-allow comment-history: its tests name the old path\n'), []);
});

test('lint-comments: a long comment may move or be cut, but not grow, be copied or be added', () => {
  const long = (/** @type {string} */ path, /** @type {number} */ n) => longComments(path, `// ${words(n)}\n`);
  const old = long('a.mjs', 150);
  assert.deepEqual(grown(old, long('b.mjs', 150)), [], 'moved');
  assert.deepEqual(grown(old, long('a.mjs', 149)), [], 'cut, though still long');
  assert.deepEqual(
    grown(old, long('a.mjs', 151)).map(({ words: n }) => n),
    [151],
    'grown',
  );
  assert.deepEqual(
    grown(old, [...old, ...long('b.mjs', 150)]).map(({ path }) => path),
    ['b.mjs'],
    'copied',
  );
  assert.deepEqual(
    grown(old, [...long('a.mjs', 140), ...long('b.mjs', 130)]).map(({ path }) => path),
    ['b.mjs'],
    'the one that shrank isn’t named',
  );
  const moved = [...long('a.mjs', 140), ...long('b.mjs', 150)];
  assert.deepEqual(
    grown(old, moved).map(({ path }) => path),
    ['a.mjs'],
    'a run that fails names one, even where only moved words raised a file’s total',
  );
  const typed = (/** @type {string} */ type) => longComments('a.mjs', `/** ${words(150)} @param {${type}} a */\n`);
  assert.deepEqual(
    grown(typed('string'), [...typed('number'), ...long('a.mjs', 130)]).map(({ words: n }) => n),
    [130],
    'a new type isn’t new words',
  );
  assert.deepEqual(
    grown([], old).map(({ path }) => path),
    ['a.mjs'],
    'added',
  );
});

test('lint-comments: a comment that got shorter makes no room for a new long one', () => {
  const text = (/** @type {string} */ word, /** @type {number} */ n) => Array.from({ length: n }, (_, i) => `${word}${i}`).join(' ');
  const long = (/** @type {string} */ path, /** @type {string} */ words) => longComments(path, `// ${words}\n`);
  const paths = (/** @type {{ path: string }[]} */ found) => found.map(({ path }) => path);
  const old = long('a.mjs', text('old', 300));
  assert.deepEqual(paths(grown(old, long('b.mjs', text('new', 120)))), ['b.mjs'], 'one deleted, another added');
  assert.deepEqual(paths(grown(old, [...long('a.mjs', text('old', 150)), ...long('b.mjs', text('new', 120))])), ['b.mjs'], 'one cut, another added');
  assert.deepEqual(paths(grown(old, [...long('a.mjs', text('old', 150)), ...long('b.mjs', text('old', 140))])), ['b.mjs'], 'one copied as it was cut');
  assert.deepEqual(grown(old, long('b.mjs', `${text('new', 40)} ${text('old', 200)}`)), [], 'moved, cut and partly reworded');
});
