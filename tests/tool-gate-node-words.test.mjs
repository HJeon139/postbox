// While the event log can’t be written, a tool is refused in Postbox’s words and the error’s code (#732), never Node’s
// message, which names the data folder’s place on this computer. The cause comes from a real store whose folder is
// read-only, so its first segment can’t open.

import assert from 'node:assert/strict';
import { chmod } from 'node:fs/promises';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { Store } from '../server/store.mjs';
import { unsaved } from '../server/tool-gate.mjs';
import * as arrange from './arrange.mjs';
import { settle, setup, sleep } from './side-threads-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

const asRoot = process.getuid?.() === 0; // root writes in a read-only folder
const WORDS = /^Postbox can’t write its event log \(EACCES\)\. Reads go on; changes aren’t saved until Retry or a restart\.$/;

/** A store on disk whose folder turned read-only before its first write, closed to writes by that write’s failure. */
async function failedStore() {
  const dir = tempDir('pb-tool-gate-words-');
  const store = await new Store(dir).load();
  await chmod(dir, 0o500);
  try {
    store.emit('project', { id: 'p1', name: 'P', folder: null });
    await store.flush().catch(() => {});
  } finally {
    await chmod(dir, 0o700);
  }
  assert.equal(store.writable, false, 'the write failed and closed the store');
  return { dir, store };
}

test('#732: a writing tool refused while the log can’t be written says so by the code, not the data folder’s place', { skip: asRoot }, async () => {
  const failed = await failedStore();
  const { store, rt, adapter, t, alpha } = setup();
  let release = () => {};
  adapter.next.push(async () => new Promise((r) => (release = () => r(undefined))));
  rt.sendMessage(t.id, { text: '@alpha wait' });
  await sleep(5);
  const token = arrange.turnToken(rt, alpha.id);
  // The gate itself, with the real store’s cause: fail()’s own stop of the runtime is the outage spec’s.
  store.writable = false;
  store.cause = failed.store.cause;
  const out = await handleMcp(
    rt,
    alpha.id,
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'define_term', arguments: { term: 'W', definition: 'D' } } },
    token,
  );
  const text = out.result.content[0].text;
  assert.equal(out.result.isError, true);
  assert.ok(!text.includes(failed.dir), `no path of this computer: ${text}`);
  assert.match(text, WORDS);
  store.writable = true;
  store.cause = null;
  release();
  await settle(rt);
  await failed.store.close().catch(() => {});
});

test('#732: a write whose save can’t be confirmed says so by the code, not the data folder’s place', { skip: asRoot }, async () => {
  const failed = await failedStore();
  const said = await unsaved({ store: failed.store }, 'define_term', {});
  assert.ok(said, 'the agent is told');
  assert.ok(!said.includes(failed.dir), `no path of this computer: ${said}`);
  assert.match(
    said,
    /^Postbox couldn’t make sure this call’s change was saved, so check that it’s there before you count on it\. Postbox can’t write its event log \(EACCES\)\. Reads go on/,
  );
  await failed.store.close().catch(() => {});
});
