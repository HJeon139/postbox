// What the disk line in Settings › Backends says (#2230, app/js/disk-line.mjs, run in a vm context with fakes, as
// the page has it): the count, “over” when the count stopped short, and what went wrong when it couldn’t measure.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';
import { formatBytes } from '../shared/work.mjs';

/**
 * disk-line.mjs with `api` answering what `respond` gives, and `h` making plain objects with their text. `asked()` is
 * the answer the line was given, to wait for.
 */
async function diskLineWith(/** @type {() => Promise<unknown>} */ respond) {
  let source = await readFile(new URL('../app/js/disk-line.mjs', import.meta.url), 'utf8');
  source = source.replace(/^import .*;$/gm, '').replace(/\bexport /g, '');
  const h = (/** @type {string} */ tag, /** @type {any} */ props, /** @type {string[]} */ ...children) => ({
    tag,
    textContent: typeof props === 'string' ? props : children.join(''),
  });
  /** @type {Promise<unknown> | undefined} */
  let answer;
  const api = () => {
    answer = respond();
    return answer;
  };
  const context = vm.createContext({ formatBytes, h, api });
  const { diskText, diskLine } = vm.runInContext(`${source}\n({ diskText, diskLine })`, context);
  return { diskText, diskLine, asked: () => answer?.catch(() => {}) };
}

test('diskText says “over” what it counted when the count stopped at its limit, and not otherwise', async () => {
  const { diskText } = await diskLineWith(() => new Promise(() => {}));
  const disk = { used: 1_234_000_000, free: 48_000_000_000 };
  assert.equal(diskText({ ...disk, partial: true }), 'Postbox uses over 1.2 GB · 48.0 GB free');
  assert.equal(diskText({ ...disk, partial: false }), 'Postbox uses 1.2 GB · 48.0 GB free');
});

test('diskLine says what went wrong when the server couldn’t measure the data folder', async () => {
  const stopped = new Error('Measuring the data folder took over 15 seconds, so it was stopped.');
  const { diskLine, asked } = await diskLineWith(() => Promise.reject(stopped));
  const [term, value] = diskLine();
  assert.equal(term.textContent, 'Disk');
  assert.equal(value.textContent, 'Measuring…');
  await asked();
  assert.equal(value.textContent, 'Couldn’t measure it: Measuring the data folder took over 15 seconds, so it was stopped.');
});

test('diskLine says the server didn’t answer when the ask failed with no message', async () => {
  const { diskLine, asked } = await diskLineWith(() => Promise.reject(undefined));
  const [, value] = diskLine();
  await asked();
  assert.equal(value.textContent, 'Couldn’t measure it: the server didn’t answer');
});
