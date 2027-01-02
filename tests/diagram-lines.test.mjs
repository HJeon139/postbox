// #2975: Mermaid numbers lines after it drops front matter, directives and comments, so its line is mapped back to the
// source’s (server/diagram-lines.mjs), and nothing is named when no one source line is it. Each case’s Mermaid line is
// the one the bundled parser gave for it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sourceLine } from '../server/diagram-lines.mjs';

test('a line below front matter, directives, comments and blank lines is the source’s own line', () => {
  assert.equal(sourceLine('flowchart TD\nA --> B\nB -->', 3), 3);
  assert.equal(sourceLine('---\ntitle: Flow\n---\nflowchart TD\nA --> B\nB -->', 3), 6);
  assert.equal(sourceLine('---\ntitle: Flow\n---\n\n\nflowchart TD\nA --> B\nB -->', 3), 8);
  assert.equal(sourceLine('%%{init: {\n "theme": "dark"\n}}%%\nflowchart TD\nA --> B\nB -->', 3), 6);
  assert.equal(sourceLine('%%{init: {}}%% flowchart TD\nA --> B\nB -->', 3), 3);
  assert.equal(sourceLine('flowchart TD\n%% a note\n\n  %% another\nA --> B\nB -->', 3), 6);
  assert.equal(sourceLine('flowchart TD\r\n%% a note\r\nA --> B', 2), 3);
});

test('a line past the end, or made of several source lines, is none', () => {
  assert.equal(sourceLine('flowchart TD\nA --> B', 3), null);
  assert.equal(sourceLine('flowchart TD\nA %%{init: {\n}}%% --> B', 2), null);
  assert.equal(sourceLine('flowchart TD\rA --> B', 2), null);
});

test('a long diagram maps in one pass, a line past 9,999 keeps its number, and a huge one with comments names none', async () => {
  const { brokenAt } = await import('../server/diagram-said.mjs');
  let commented = 'flowchart TD\n';
  for (let i = 0; i < 4000; i++) commented += `%% note ${i}\nA${i} --> B${i}\n`;
  commented += 'B -->';
  let started = performance.now();
  assert.equal(sourceLine(commented, 4002), 8002);
  assert.ok(performance.now() - started < 200, 'each cut is linear in the source, not in its matches');
  let plain = 'flowchart TD\n';
  for (let i = 0; i < 12000; i++) plain += `A${i} --> B${i}\n`;
  plain += 'B -->';
  assert.match(brokenAt(plain, { message: 'Parse error', line: 12002 }).line, /^, line 12002 \(“B -->”\)$/);
  const blank = `flowchart TD\n%% a note\n${'\n'.repeat(150000)}B -->`;
  started = performance.now();
  assert.equal(sourceLine(blank, 3), null);
  assert.equal(sourceLine(`flowchart TD${'\n'.repeat(150000)}B -->`, 150001), 150001);
  assert.ok(performance.now() - started < 500, 'a run of blank lines doesn’t hold the server');
});
