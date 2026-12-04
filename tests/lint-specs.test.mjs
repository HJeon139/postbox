// tools/lint-specs.mjs (#2097): every browser spec calls failOnPageErrors, or a fixture that does, or says why not.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSpec, installers } from '../tools/lint-specs.mjs';

const FIXTURE = `import { failOnPageErrors } from './postbox.mjs';
export function plainHelper(page) {
  return page.title();
}
export function scriptedRoom(test, name) {
  test.beforeAll(async () => {});
  failOnPageErrors(test);
  return name;
}
export async function later() {}
`;
const names = installers([FIXTURE]);
const found = (/** @type {string} */ text) => checkSpec(text, 'tests/browser/x.spec.mjs', names).length;

test('#2097 an installer is failOnPageErrors, or the exported function of a helper that calls it', () => {
  assert.deepEqual([...names].sort(), ['failOnPageErrors', 'scriptedRoom']);
});

test('#2097 a spec that calls the check, or a fixture that installs it, passes', () => {
  assert.equal(found(`import { failOnPageErrors } from './postbox.mjs';\nfailOnPageErrors(test);\ntest('a', () => {});\n`), 0);
  assert.equal(found(`const live = scriptedRoom(test, 'live');\ntest('a', () => {});\n`), 0);
});

test('#2097 a spec that calls neither is a finding, and naming the check in a comment or a string isn’t a call', () => {
  assert.equal(found(`test('a', () => {});\n`), 1);
  assert.equal(found(`// failOnPageErrors(test) would go here\ntest('failOnPageErrors(test)', () => {});\n`), 1);
  assert.equal(found(`plainHelper(page);\ntest('a', () => {});\n`), 1, 'a helper that doesn’t install it doesn’t count');
});

test('#2097 a stated reason in the first 20 lines allows it; one with no reason, or further down, doesn’t', () => {
  assert.equal(found(`// lint-allow-file page-errors: it opens no page.\ntest('a', () => {});\n`), 0);
  assert.equal(found(`// lint-allow-file page-errors:\ntest('a', () => {});\n`), 1);
  assert.equal(found(`${'\n'.repeat(25)}// lint-allow-file page-errors: too far down.\ntest('a', () => {});\n`), 1);
  assert.equal(found(`// lint-allow page-errors: the line-level form says nothing of a file.\ntest('a', () => {});\n`), 1);
  assert.equal(found(`const said = 'lint-allow-file page-errors: in a string';\ntest('a', () => {});\n`), 1);
});
