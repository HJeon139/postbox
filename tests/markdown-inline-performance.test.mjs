// Malformed link and image targets must not rescan the rest of the line from every opening parenthesis (#260).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rawHtmlProblems } from '../server/checks.mjs';
import { mapCodeSpans } from '../shared/code-spans.mjs';
import { inline } from '../shared/markdown-inline.mjs';
import { parseMentions } from '../shared/text.mjs';
import { assertLinear } from './growth.mjs';

test('forty thousand unclosed image targets render in linear time', async () => {
  assert.equal(inline('![a]('.repeat(40_000), {}), '![a]('.repeat(40_000));
  const render = (/** @type {number} */ n) => {
    const source = '![a]('.repeat(n);
    return () => inline(source, {});
  };
  await assertLinear('unclosed image targets', render, 4_000);
});

test('sixty-six thousand unclosed LaTeX math delimiters render in linear time', async () => {
  assert.equal(inline('\\(a'.repeat(66_667), {}), '(a'.repeat(66_667));
  const render = (/** @type {number} */ n) => {
    const source = '\\(a'.repeat(n);
    return () => inline(source, {});
  };
  await assertLinear('unclosed math delimiters', render, 6_667);
});

test('an escaped backslash before a LaTeX closer stays text, not a malformed formula', () => {
  assert.equal(inline(String.raw`\(a\\)`, {}), String.raw`(a\)`);
  assert.equal(inline(String.raw`\[a\\]`, {}), String.raw`[a\]`);
});

test('#1659 a line with a pipe over 80,000 spaces and a non-separator runs in linear time across mapCodeSpans, parseMentions and rawHtmlProblems', async () => {
  const of = (/** @type {number} */ spaces) => `@bob | \`code\`\n${' '.repeat(spaces)}x`;
  const source = of(80_000);
  assert.equal(mapCodeSpans(source, (c) => c).startsWith('@bob | code\n'), true);
  assert.deepEqual(parseMentions(source, ['bob']), ['bob']);
  assert.deepEqual(rawHtmlProblems(source), []);
  const read = (/** @type {number} */ spaces) => {
    const text = of(spaces);
    return () => {
      mapCodeSpans(text, (c) => c);
      parseMentions(text, ['bob']);
      rawHtmlProblems(text);
    };
  };
  await assertLinear('a pipe over a line of spaces', read, 8_000);
});
