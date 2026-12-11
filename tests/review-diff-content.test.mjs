// A review’s content is the whole current text, never a diff of it (#2225): Postbox draws the diff from previous to
// content itself, so show_block and update_block refuse a unified diff given as content, and say what to send.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { hostShowRefusal, hostUpdateRefusal } from '../shared/block-updates.mjs';
import * as arrange from './arrange.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** An adapter that runs one scripted step per turn and keeps what each tool call returned. */
class ScriptedAdapter {
  name = 'mock';
  next = [];
  results = [];
  async folderFor() {
    return null;
  }
  fork() {}
  async deliver(_session, _message, ctx) {
    const step = this.next.shift();
    if (step) this.results.push(await step(ctx));
  }
}

/** @researcher, who shows each block in a turn of its own. @param {Record<string, any>[]} calls  [tool, args] pairs */
async function run(calls) {
  const store = new Store(null);
  const adapter = new ScriptedAdapter();
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(adapter),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const p = rt.createPersona({ handle: 'researcher' });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [p.id] });
  const s = arrange.agentIn(rt, t.id, 'researcher');
  for (const [tool, args] of calls) {
    adapter.next.push((c) => c.tools[tool](args));
    rt.sendMessage(t.id, { text: '@researcher go' });
    for (let i = 0; i < 100 && arrange.liveTurns(rt); i++) await sleep(5);
    await sleep(5);
  }
  const blocks = store.pending.items(t.id).filter((x) => x.kind === 'block');
  return { results: adapter.results, blocks, s };
}

const DIFF = ['--- a/plan.md', '+++ b/plan.md', '@@ -1,3 +1,4 @@', ' # Plan', '-We ship Monday.', '+We ship Tuesday.', '+', '+Then we test.'].join('\n');
const PLAN = ['# Plan', '', 'We ship Tuesday.', '', 'Then we test.'].join('\n');
const review = (fields) => ({ id: 'plan', type: 'review', version: 1, title: 'plan.md', fallback: 'The plan', ...fields });

for (const format of ['code', 'markdown'])
  test(`show_block refuses a ${format} review whose content is a diff, and says to send the whole text`, async () => {
    const { results, blocks } = await run([['show_block', { block: review({ format, content: DIFF }) }]]);
    assert.equal(results[0].ok, false);
    assert.match(results[0].message, /content is a diff/);
    assert.match(results[0].message, /whole current text/);
    assert.match(results[0].message, /previous/);
    assert.match(results[0].message, /wasn’t shown/);
    assert.equal(blocks.length, 0, 'nothing is shown');
  });

test('update_block refuses a diff as a review’s new content, and the draft stays', async () => {
  const { results, blocks } = await run([
    ['show_block', { block: review({ format: 'markdown', content: PLAN }) }],
    ['update_block', { block: review({ format: 'markdown', content: DIFF }) }],
  ]);
  assert.equal(results[0].ok, true);
  assert.equal(results[1].ok, false);
  assert.match(results[1].message, /content is a diff/);
  assert.match(results[1].message, /wasn’t applied/);
  assert.equal(blocks[0].block.content, PLAN);
});

test('the whole text with the old one as previous is the way to show changes', async () => {
  const { results, blocks } = await run([
    ['show_block', { block: review({ format: 'markdown', content: '# Plan\n\nWe ship Monday.' }) }],
    ['update_block', { block: review({ format: 'markdown', content: PLAN, previous: '# Plan\n\nWe ship Monday.' }) }],
  ]);
  assert.deepEqual(
    results.map((r) => r.ok),
    [true, true],
  );
  assert.equal(blocks[0].block.content, PLAN);
});

test('a code review of a patch file itself still shows', async () => {
  const { results } = await run([
    ['show_block', { block: review({ id: 'a', format: 'code', language: 'diff', content: DIFF }) }],
    ['show_block', { block: review({ id: 'b', format: 'code', filename: 'fix.patch', content: DIFF }) }],
  ]);
  assert.deepEqual(
    results.map((r) => r.ok),
    [true, true],
  );
});

test('a Markdown review that quotes a diff in a code fence still shows', async () => {
  const content = ['# The change', '', '```diff', DIFF, '```', '', 'Approve it?'].join('\n');
  const { results } = await run([['show_block', { block: review({ format: 'markdown', content }) }]]);
  assert.equal(results[0].ok, true);
});

test('a remote host refuses a diff as a review’s content in the call, in Postbox’s words', () => {
  const shown = hostShowRefusal(review({ format: 'code', content: DIFF }));
  assert.match(String(shown), /content is a diff.*wasn’t shown/s);
  const updated = hostUpdateRefusal(review({ format: 'markdown', content: DIFF }));
  assert.match(String(updated), /content is a diff.*wasn’t applied/s);
  assert.equal(hostShowRefusal(review({ format: 'code', filename: 'fix.patch', content: DIFF })), null);
});
