// When a transfer between Postbox and a host fails for moving nothing (#2592; designs/architecture/child-sessions.md,
// “On another computer”): only the time its host is reachable counts, and a host that answers but takes nothing, or
// answers with more than the file has, fails it.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { sendFile } from '../../server/remote/transfers.mjs';
import { file, standInHost as host } from '../remote-stand-in-host.mjs';

/** A link that’s connected and answers every put with `answer(put)`, or nothing. @param {(m: any) => any} answer */
function answering(answer) {
  const l = Object.assign(new EventEmitter(), { connected: true });
  l.send = (/** @type {any} */ m) => {
    const a = answer(m);
    if (a) setImmediate(() => l.emit('message', a));
    return true;
  };
  return l;
}

/** Fails if `p` hasn’t settled in `ms`, so a transfer that never stops fails the test rather than hang it. @param {Promise<unknown>} p @param {number} ms */
const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`still going after ${ms} ms`)), ms))]);

test('#2592 a link that keeps dropping and coming back still fails a transfer that moves nothing while it’s up', async (t) => {
  const h = await host(t);
  const a = file(h.home, 'a.bin', 10);
  const silent = answering(() => null);
  let up = false;
  const flapping = {
    ...h.hosts,
    link: () => silent,
    ensureWelcome: async () => {
      up = !up;
      if (!up) throw Object.assign(new Error('ssh: connect to host dev-box: Connection refused'), { name: 'SshFailure' });
      return {};
    },
  };
  await assert.rejects(within(sendFile(flapping, 'h1', a, { stallMs: 100, againMs: 5, answerMs: 15 }), 3000), /Nothing moved/);
});

test('#2592 a host that answers but never takes the chunk fails the transfer in time', async (t) => {
  const h = await host(t);
  const a = file(h.home, 'a.bin', 10);
  const stuck = answering((m) => ({ type: 'file-took', transfer: m.transfer, offset: m.offset, next: 0 }));
  await assert.rejects(within(sendFile({ ...h.hosts, link: () => stuck }, 'h1', a, { stallMs: 60, againMs: 5, answerMs: 50 }), 3000), /Nothing moved/);
});

test('#2592 a host that says it holds more than the file has fails the transfer', async (t) => {
  const h = await host(t);
  const a = file(h.home, 'a.bin', 10);
  const over = answering((m) => ({ type: 'file-took', transfer: m.transfer, offset: m.offset, next: 11 }));
  await assert.rejects(sendFile({ ...h.hosts, link: () => over }, 'h1', a, { stallMs: 1000, againMs: 5, answerMs: 50 }), /holds more than the file has/);
});
