// An agent hears that its tool call went through only once what the call wrote is on disk (server/tool-gate.mjs,
// unsaved; designs/architecture/store.md, “Commits, recovery and the writer”). Answered as memory changed, a write that
// then failed left the agent sure of a change that Retry no longer had.

import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { test } from 'node:test';
import { handleMcp } from '../server/mcp.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { eio } from './outage-log.mjs';
import { rig, running, until } from './remote-turns-helpers.mjs';
import { held, settle, setup, sleep } from './side-threads-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A store on disk whose log can be made to fail, or to wait: each write or sync of it runs disk.before first. */
async function onDisk() {
  const disk = { before: async () => {}, syncs: 0 };
  const open = async (/** @type {any[]} */ ...args) => {
    const file = /** @type {any} */ (await /** @type {any} */ (fs.open)(...args));
    if (!/events-\d+\.jsonl$/.test(String(args[0]))) return file;
    for (const op of ['write', 'writev', 'appendFile', 'writeFile', 'sync', 'datasync']) {
      const real = file[op].bind(file);
      file[op] = async (/** @type {any[]} */ ...given) => {
        await disk.before();
        if (op.endsWith('sync')) disk.syncs++;
        return real(...given);
      };
    }
    return file;
  };
  const store = await new Store(tempDir('pb-tool-saved-'), { io: /** @type {any} */ ({ ...fs, open }) }).load();
  return { disk, store };
}

const REVIEW = { id: 'plan', type: 'review', version: 1, title: 'Plan', fallback: 'The plan', format: 'markdown', content: '# Plan\n\nIndex first.' };

/** A room on that store where alpha’s turn is running, and its calls over MCP. */
async function room() {
  const { disk, store } = await onDisk();
  const r = setup(store);
  const turn = held();
  r.adapter.next.push(turn.step);
  r.rt.sendMessage(r.t.id, { text: '@alpha go' });
  // Its words are written a moment after they’re said: from here on only its calls write.
  await until(() => store.items(r.t.id).some((/** @type {any} */ it) => it.kind === 'agent' && it.text === 'working on it'), 'its words');
  const token = arrange.turnToken(r.rt, r.alpha.id);
  const call = async (/** @type {string} */ name, /** @type {any} */ args) => {
    const { result } = /** @type {any} */ (
      await handleMcp(r.rt, r.alpha.id, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, token)
    );
    return { isError: result.isError, text: result.content[0].text };
  };
  await store.flush();
  const end = async () => {
    turn.release();
    await settle(r.rt);
    await store.close();
  };
  return { ...r, disk, call, end };
}

const fails = async () => {
  throw eio();
};

test('a call whose change can’t be written is told so, not that it went through, and Retry has none of it', async () => {
  const { store, rt, t, beta, disk, call, end } = await room();
  const review = arrange.post(rt, t.id, { kind: 'block', valid: true, sessionId: beta.id, handle: 'beta', block: REVIEW });
  await store.flush();
  disk.before = fails;
  const answer = await call('review_block', { blockId: review.id, comments: [{ line: 3, text: 'Why first?' }] });
  assert.equal(answer.isError, true, answer.text);
  assert.match(answer.text, /couldn’t make sure.*saved.*EIO/s);
  assert.doesNotMatch(answer.text, /Added 1 comment/);
  disk.before = async () => {};
  await store.reload();
  assert.equal(store.item(t.id, review.id).block.threads, undefined, 'the comment never reached the disk');
  await end();
});

test('a call waits for its change to be on disk before it’s answered', async () => {
  const { store, t, disk, call, end } = await room();
  let write = () => {};
  const gate = new Promise((ok) => {
    write = () => ok(undefined);
  });
  disk.before = async () => void (await gate);
  let answered = false;
  const answer = call('define_term', { term: 'W', definition: 'D' }).finally(() => {
    answered = true;
  });
  await sleep(30);
  assert.ok(Object.keys(store.state.glossary[t.id] ?? {}).length, 'the page has it meanwhile');
  assert.equal(answered, false);
  write();
  assert.equal((await answer).isError, false);
  await end();
});

test('calls made at once share a sync, and each still has its change on disk when it’s answered', async () => {
  const { store, t, disk, call, end } = await room();
  const before = disk.syncs;
  const terms = Array.from({ length: 20 }, (_v, i) => `T${i}`);
  await Promise.all(terms.map(async (term) => assert.equal((await call('define_term', { term, definition: 'D' })).isError, false)));
  assert.ok(disk.syncs - before <= 3, `${disk.syncs - before} syncs for 20 calls`);
  disk.before = fails;
  const lost = await Promise.all(['U1', 'U2'].map((term) => call('define_term', { term, definition: 'D' })));
  assert.deepEqual(
    lost.map((a) => a.isError),
    [true, true],
  );
  disk.before = async () => {};
  await store.reload();
  const kept = JSON.stringify(store.state.glossary[t.id]);
  assert.deepEqual([terms.every((term) => kept.includes(`"${term}"`)), kept.includes('"U1"')], [true, false]);
  await end();
});

test('a call that reads, is refused, or changes nothing waits for no disk', async () => {
  const { rt, t, alpha, disk, call, end } = await room();
  arrange.post(rt, t.id, { kind: 'block', valid: true, sessionId: alpha.id, handle: 'alpha', block: REVIEW });
  await call('update_block', { block: REVIEW }); // the first says whom the review waits on
  const before = disk.syncs;
  assert.equal((await call('read_conversation', {})).isError, false);
  assert.equal((await call('update_block', { block: { ...REVIEW, id: 'nope' } })).isError, true);
  const same = await call('update_block', { block: REVIEW });
  assert.deepEqual([same.isError, /Nothing in plan changed/.test(same.text)], [false, true], same.text);
  assert.equal(disk.syncs, before);
  await end();
});

test('a host’s call is answered once its change, and the reply kept for a repeat, are on disk; one that can’t be isn’t', async () => {
  const { disk, store } = await onDisk();
  // Its turn’s words are written too, at a moment of their own: only the term’s write has to be on disk.
  let term = Number.POSITIVE_INFINITY;
  store.subscribe((/** @type {any} */ e) => {
    if (e.type === 'glossary') term = Math.min(term, e.seq);
  });
  const r = rig({ store });
  const turn = await running(r);
  const replies = (/** @type {string} */ id) => r.link.sent.filter((/** @type {any} */ m) => m.type === 'reply' && m.id === id);
  const saved = r.d.tool(turn, 'define_term', { term: 'A', definition: 'one' });
  await until(() => replies(saved).length === 1, 'the reply');
  assert.equal(replies(saved)[0].ok, true);
  assert.ok(store.savedThrough >= term, 'the term it wrote is synced');
  await store.flush();
  disk.before = fails;
  const lost = r.d.tool(turn, 'define_term', { term: 'B', definition: 'two' });
  await until(() => !store.writable, 'the store to close');
  await sleep(20);
  // Its agent heard “sent” when the host took it: unanswered, the host sends it again.
  assert.deepEqual(replies(lost), []);
  disk.before = async () => {};
  await store.reload();
  const terms = JSON.stringify(store.state.glossary);
  assert.deepEqual([terms.includes('one'), terms.includes('two')], [true, false]);
  r.rt.remote.close();
  await store.close();
});
