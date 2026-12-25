// The queue children’s branch changes wait in (server/remote/host/repo-queue.mjs, #2513): one command at a time in a
// repository, in the order they came, a failure never blocking the next, and nothing kept once the queue is empty.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { busyRepos, inRepoQueue, queueOf } from '../server/remote/host/repo-queue.mjs';

/** A promise and the function that settles it. */
function gate() {
  /** @type {() => void} */
  let open = () => {};
  const shut = new Promise((done) => {
    open = () => done(undefined);
  });
  return { shut, open };
}

/** Lets every queued callback that can run, run. */
const settle = () => new Promise((done) => setImmediate(done));

test('a command that throws, at once or later, doesn’t stop the next one in its repository', async () => {
  const later = inRepoQueue('/r', async () => {
    await settle();
    throw new Error('async');
  });
  const atOnce = inRepoQueue('/r', () => {
    throw new Error('sync');
  });
  const next = inRepoQueue('/r', async () => 'ran');
  await assert.rejects(later, { message: 'async' });
  await assert.rejects(atOnce, { message: 'sync' });
  assert.equal(await next, 'ran');
});

test('commands in one repository run one at a time, in the order they came, even one queued while another runs', async () => {
  const order = /** @type {string[]} */ ([]);
  let running = 0;
  const step = (/** @type {string} */ name, /** @type {Promise<unknown>} */ until) => async () => {
    running += 1;
    order.push(`${name} began${running > 1 ? ' while another ran' : ''}`);
    await until;
    running -= 1;
  };
  const [a, b] = [gate(), gate()];
  const first = inRepoQueue('/r', step('a', a.shut));
  const second = inRepoQueue('/r', step('b', b.shut));
  a.open();
  await first;
  await settle();
  // Queued once the first has ended and left the queue, while the second still runs: it waits for the second.
  const third = inRepoQueue('/r', step('c', Promise.resolve()));
  await settle();
  b.open();
  await Promise.all([second, third]);
  assert.deepEqual(order, ['a began', 'b began', 'c began']);
});

test('another repository’s commands don’t wait', async () => {
  const held = gate();
  const here = inRepoQueue('/one', () => held.shut);
  assert.equal(await inRepoQueue('/two', async () => 'ran'), 'ran');
  held.open();
  await here;
});

test('once every command has ended, the queue keeps nothing', async () => {
  const held = gate();
  const all = [inRepoQueue('/a', () => held.shut), inRepoQueue('/a', async () => {}), inRepoQueue('/b', async () => {})];
  await settle();
  assert.equal(busyRepos(), 1, 'the repository still at work');
  held.open();
  await Promise.all(all);
  await settle();
  assert.equal(busyRepos(), 0);
});

test('queueOf uses git’s absolute common dir and falls back to the repository path when git can’t answer', async () => {
  const okGit = /** @type {any} */ (async () => ({ code: 0, stdout: '/real/repo/.git\n', stderr: '' }));
  const badGit = /** @type {any} */ (async () => ({ code: 128, stdout: '', stderr: 'not a repo' }));
  assert.equal(await queueOf(okGit, '/linked/wt'), '/real/repo/.git');
  assert.equal(await queueOf(badGit, '/linked/wt'), '/linked/wt');
});
