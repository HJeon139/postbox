// What a tool call’s answer carries when the call throws (#732): the words Postbox wrote for agents pass on as they are,
// and any other error, such as Node’s, whose message can name a path on this computer, is said by its code. Here and
// from a host (server/remote/turns-tools.mjs), so a new Node call under a tool can’t reach an agent in Node’s words.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { AgentFileError } from '../server/agent-files.mjs';
import { agentError } from '../server/error-words.mjs';
import { httpError } from '../server/helpers.mjs';
import { fromHost, setup } from './review-files-fixture.mjs';

/** A tool call whose files’ read fails with what `fail` throws, here and from a host. */
async function failing(fail) {
  const f = await setup();
  f.rt.assets.blockFiles = async () => fail(f);
  const args = { block: { id: 'c1', type: 'card', version: 1, fallback: 'A card.' } };
  const here = await f.call('show_block', args);
  const host = await fromHost(f, 'show_block', args);
  return { f, here, host };
}

/** A real Node error: a file that isn’t there, named by its whole path. @param {any} f */
const missing = (f) => readFile(join(f.root, 'not-there.txt'));

test('#732: a tool call that throws Node’s error is said by its code, not with a path of this computer', async () => {
  const { f, here, host } = await failing(missing);
  assert.equal(here.isError, true);
  assert.ok(!here.text.includes(f.root), `no path of this computer: ${here.text}`);
  assert.equal(here.text, 'Postbox couldn’t finish show_block: ENOENT. The server’s log has why; check what the call changed before you call it again.');
  assert.equal(host.ok, false);
  assert.ok(!host.text.includes(f.root), `none from a host either: ${host.text}`);
  assert.equal(host.text, here.text, 'a host’s call is answered as a local one');
});

test('#732: the words Postbox wrote for agents still pass on as they are', async () => {
  for (const e of [
    httpError(409, 'That block is answered already.'),
    agentError('The page drew an empty app.'),
    new AgentFileError('There’s no file at figs/a.png (files).', 'missing'),
  ]) {
    const { here, host } = await failing(() => Promise.reject(e));
    assert.equal(here.text, e.message);
    assert.equal(host.text, e.message);
  }
});

test('#732: an error Postbox didn’t word for agents is said by its code, or as having none', async () => {
  const { here } = await failing(() => Promise.reject(new Error('internal: the reducer saw /Users/someone/x')));
  assert.equal(here.text, 'Postbox couldn’t finish show_block. The server’s log has why; check what the call changed before you call it again.');
});
