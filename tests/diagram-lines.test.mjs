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
